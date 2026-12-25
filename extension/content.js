(() => {
  if (globalThis.__slopShieldLoaded) return;
  globalThis.__slopShieldLoaded = true;
  const C = globalThis.SlopCore;
  const SCRIPT_VERSION = "1.4.2";
  const POST = 'article[data-testid="tweet"], [role="article"][data-testid="tweet"]';
  const AUTHOR = '[data-testid="User-Name"], [data-testid="UserName"]';
  const EMBEDDED = '[data-testid="tweetText"], [data-testid="quoteTweet"], [data-testid="card.wrapper"], [role="link"]:not(a)';
  let config = { enabled: false, mode: "collapse", handles: [] };
  let handles = new Set(), countryHandles = new Set(), timer, helper, lastUrl = location.href, refreshVersion = 0;
  const revealed = new WeakMap(), hiddenDisplay = new WeakMap();
  // Author facts from x-data.js (X's own feed data, read in the page context).
  const xFacts = new Map();
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.__slopShield !== "x-users" || !Array.isArray(data.users)) return;
    for (const user of data.users.slice(0, 500)) {
      if (typeof user?.handle !== "string" || !/^[a-z0-9_]{1,15}$/.test(user.handle)) continue;
      xFacts.delete(user.handle);
      xFacts.set(user.handle, { handle: user.handle, name: String(user.name || "").slice(0, 100), createdAt: String(user.createdAt || "").slice(0, 60), following: Number.isFinite(user.following) ? user.following : null, posts: Number.isFinite(user.posts) ? user.posts : null, defaultAvatar: user.defaultAvatar === true });
    }
    while (xFacts.size > 5000) xFacts.delete(xFacts.keys().next().value);
    queueScan();
  });
  const reported = new Set(), pendingActivity = [];
  let activityTimer;
  function reportActivity(handle, key, mode) {
    const event = `${key}:${mode ? "caught" : "seen"}`; // a post counts once, even if the mode changes
    if (reported.has(event)) return;
    reported.add(event);
    pendingActivity.push({ handle, hidden: mode === "hide", collapsed: mode === "collapse", highlighted: mode === "highlight" });
    if (!activityTimer) activityTimer = setTimeout(async () => {
      activityTimer = null;
      while (pendingActivity.length) await send({ type: "SEEN_ACCOUNTS", accounts: pendingActivity.splice(0, 100) }).catch(() => {});
    }, 1200);
  }
  const send = async message => {
    const response = await globalThis.SlopCore.runtimeSend(message);
    if (!response?.ok) throw new Error(response?.error || "Extension unavailable. Reload X to reconnect.");
    return response.data;
  };
  function linkPath(link) {
    try {
      const url = new URL(link.getAttribute("href"), location.origin);
      return url.protocol === "https:" && /^(www\.)?(x|twitter)\.com$/.test(url.hostname) ? url.pathname : "";
    } catch { return ""; }
  }
  function primaryNode(node, article) {
    if (node.closest(POST) !== article) return false;
    const embedded = node.closest(EMBEDDED);
    return !embedded || embedded === article || !article.contains(embedded);
  }
  function permalink(article) {
    for (const time of article.querySelectorAll("a[href] time")) {
      if (!primaryNode(time, article)) continue;
      const match = linkPath(time.closest("a")).match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)\/?$/i);
      if (match) return { handle: C.handle(match[1]), id: match[2] };
    }
    return null;
  }
  function author(article, post) {
    // Use the outer author header. A quoted post or a tagged user is not an author fallback.
    const name = [...article.querySelectorAll(AUTHOR)].find(node => primaryNode(node, article));
    if (!name) return post?.handle || null;
    const profileLinks = [...name.querySelectorAll("a[href]")].flatMap(link => {
      const match = linkPath(link).match(/^\/([a-z0-9_]{1,15})\/?$/i);
      return match ? [{ handle: C.handle(match[1]), text: link.textContent.trim().toLowerCase() }] : [];
    });
    const explicit = profileLinks.find(link => link.text === `@${link.handle}`);
    return explicit?.handle || profileLinks[0]?.handle || post?.handle || null;
  }
  function identity(article, handle, post) {
    return `${handle}:${post?.id || article.querySelector('[data-testid="tweetText"]')?.textContent || ""}`;
  }
  // X rewrites className on hover and re-render, wiping added classes. The
  // data attribute survives that and is what content.css keys off; the class
  // is kept for compatibility and re-added whenever X strips it.
  const STATES = ["collapsed", "hidden", "highlight"];
  function mark(article, state) {
    if (state) {
      if (article.getAttribute("data-slop-shield") !== state) article.setAttribute("data-slop-shield", state);
      for (const other of STATES) if (other !== state && article.classList.contains(`slop-shield-${other}`)) article.classList.remove(`slop-shield-${other}`);
      if (!article.classList.contains(`slop-shield-${state}`)) article.classList.add(`slop-shield-${state}`);
    } else {
      if (article.hasAttribute("data-slop-shield")) article.removeAttribute("data-slop-shield");
      for (const other of STATES) if (article.classList.contains(`slop-shield-${other}`)) article.classList.remove(`slop-shield-${other}`);
    }
  }
  function restore(article) {
    restoreDisplay(article);
    mark(article, "");
    article.querySelector(":scope > slop-shield-card")?.remove();
    article.querySelector(":scope > slop-shield-label")?.remove();
  }
  // Why a post matched: { kind: "list" | "country" | "rule", reasons? }.
  function whyText(handle, why, verb) {
    if (why?.kind === "rule") return `Account rule: ${why.reasons.join(", ")}.`;
    const country = (config.countryMatches || []).find(row => row.handle === handle);
    if (why?.kind === "country" && country) {
      const label = country.location ? `Account based in ${country.location}` : country.connectedVia ? `Connected via ${country.connectedVia}` : "a matching location";
      return `X shows “${label}”. ${verb} by your country rule.`;
    }
    return `Post ${verb.toLowerCase()} by your account list.`;
  }
  // Highlight mode: the post stays visible with a slim label saying why.
  function label(article, handle, key, why) {
    const reason = whyText(handle, why, "Highlighted");
    const existing = article.querySelector(":scope > slop-shield-label");
    if (existing?.dataset.identity === key && existing.dataset.reason === reason) return;
    existing?.remove();
    const host = document.createElement("slop-shield-label");
    host.dataset.identity = key; host.dataset.reason = reason;
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `:host{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 0;padding:5px 10px;border-radius:8px;background:rgba(244,165,42,.12);color:#f4b54a;font:600 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:default}svg{flex:none}span{flex:1;min-width:0}button{font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;border:0;background:none;color:#1d9bf0;padding:0;cursor:pointer}button:hover{text-decoration:underline}`;
    const text = document.createElement("span"); text.textContent = `Slop Shield · ${reason}`;
    const allow = document.createElement("button"); allow.type = "button"; allow.textContent = "Always allow";
    allow.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); send({ type: "ALLOW", handle, allowed: true }).then(refresh).catch(error => { text.textContent = error.message; }); });
    shadow.append(style);
    if (globalThis.SlopIcons) shadow.append(globalThis.SlopIcons.icon(why?.kind === "country" ? "globe" : why?.kind === "rule" ? "help" : "shield", 14));
    shadow.append(text, allow);
    if (why?.kind !== "rule" && !(config.autoBlockHandles || []).includes(handle)) {
      const block = document.createElement("button"); block.type = "button"; block.textContent = "Block";
      block.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); block.disabled = true; send({ type: "BLOCK_MATCH", handle }).then(() => { text.textContent = `Slop Shield · @${handle} added to the block queue.`; block.remove(); }, error => { text.textContent = error.message; block.disabled = false; }); });
      shadow.append(block);
    }
    host.addEventListener("click", event => event.stopPropagation());
    article.prepend(host);
  }
  function restoreDisplay(article) {
    const previous=hiddenDisplay.get(article);
    if(!previous)return;
    if(article.style.getPropertyValue("display")==="none" && article.style.getPropertyPriority("display")==="important") {
      if(previous.value)article.style.setProperty("display",previous.value,previous.priority);else article.style.removeProperty("display");
    }
    hiddenDisplay.delete(article);
  }
  function card(article, handle, key, why = { kind: "list" }) {
    const country = why.kind === "country" ? (config.countryMatches || []).find(row => row.handle === handle) : null;
    const reason = whyText(handle, why, "Collapsed");
    const existing = article.querySelector(":scope > slop-shield-card");
    const autoQueued = (config.autoBlockHandles || []).includes(handle);
    const action = `${config.countryAction || ""}:${autoQueued ? "auto" : "manual"}`;
    if (existing?.dataset.identity === key && existing.dataset.reason === reason && existing.dataset.action === action) return;
    existing?.remove();
    const host = document.createElement("slop-shield-card");
    host.dataset.identity = key;
    host.dataset.reason = reason;
    host.dataset.action = action;
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `:host{display:block;box-sizing:border-box;width:calc(100% + 32px);margin:0 -16px;padding:12px 16px;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:inherit;background:transparent;cursor:default;border-bottom:1px solid rgba(128,128,128,.25)}.row{display:flex;align-items:flex-start;gap:12px}.icon{width:40px;height:40px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(29,155,240,.12);color:#1d9bf0;font-size:22px}.body{flex:1;min-width:0}.kicker{display:block;font-size:11px;letter-spacing:.4px;color:#71767b;text-transform:uppercase}.title{display:block;font-size:15px;line-height:1.3;color:inherit;font-weight:700;margin-top:1px}.body p{margin:3px 0 9px;color:inherit;opacity:.75;font-size:14px}.actions{display:flex;flex-wrap:wrap;align-items:center;gap:14px}.actions button{font:600 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;border:0;background:none;color:#1d9bf0;padding:2px 0;cursor:pointer}.actions button:hover{text-decoration:underline}.status{display:block;font-size:12px;color:#71767b;margin-top:5px}.status:empty{display:none}`;
    const row = document.createElement("div"); row.className = "row";
    const icon = document.createElement("div"); icon.className = "icon"; icon.setAttribute("aria-hidden", "true");
    icon.append(globalThis.SlopIcons ? globalThis.SlopIcons.icon(country ? "globe" : why.kind === "rule" ? "help" : "shield", 20) : document.createTextNode("◇"));
    const body = document.createElement("div"); body.className = "body";
    const kicker = document.createElement("span"); kicker.className = "kicker"; kicker.textContent = "Slop Shield · filtered post";
    const title = document.createElement("strong"); title.className = "title"; title.textContent = `@${handle}`;
    const description = document.createElement("p"); description.textContent = reason;
    const actions = document.createElement("div"); actions.className = "actions";
    const status = document.createElement("small"); status.className = "status"; status.setAttribute("role", "status");
    function button(label, action) {
      const element = document.createElement("button"); element.type = "button"; element.textContent = label;
      element.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); Promise.resolve().then(action).catch(error => { status.textContent = error.message; }); });
      return element;
    }
    actions.append(
      button("Show post", () => { revealed.set(article, key); restore(article); }),
      button("Always allow", async () => { await send({ type: "ALLOW", handle, allowed: true }); await refresh(); }),
      button("View profile", () => { window.open(`https://x.com/${handle}`, "_blank", "noopener,noreferrer"); }));
    // Auto-block on: the rules queue this account. Off: offer a one-click block.
    // (Country rules set to "profile links" keep only the profile link.)
    if (autoQueued) status.textContent = "Queued for auto-block by your rules.";
    else if (why.kind !== "rule" && !(country && config.countryAction === "profile")) {
      const block = button(`Block @${handle}`, async () => {
        block.disabled = true;
        try {
          const job = await send({ type: "BLOCK_MATCH", handle });
          status.textContent = job?.status === "paused"
            ? "Added to the block queue, which is paused. Resume it from the dashboard."
            : "Added to the block queue. X opens in a new tab to confirm it; pause or stop from the dashboard.";
        }
        catch (error) { block.disabled = false; throw error; }
      });
      actions.append(block);
    }
    body.append(kicker, title, description, actions, status);
    row.append(icon, body);
    shadow.append(style, row);
    host.addEventListener("click", event => event.stopPropagation());
    article.append(host);
  }
  function scan(inspect = false) {
    const articles = [...document.querySelectorAll(POST)].filter(article => !article.parentElement?.closest(POST));
    const counts = { loadedPosts: articles.length, recognizedPosts: 0, matchingPosts: 0, hiddenPosts: 0, collapsedPosts: 0, highlightedPosts: 0, revealedPosts: 0 };
    const rules = config.accountRules || {}, rulesOn = Object.values(rules).some(rule => rule?.on), allowed = new Set(config.allowlist || []);
    for (const article of articles) {
      const post = permalink(article);
      const handle = author(article, post), key = handle && identity(article, handle, post);
      const listed = handles.has(handle);
      const rule = !listed && handle && config.enabled && rulesOn && !allowed.has(handle) ? C.ruleMatch(xFacts.get(handle) || { handle }, rules) : null;
      const matched = listed || Boolean(rule?.matched);
      const why = countryHandles.has(handle) ? { kind: "country" } : listed ? { kind: "list" } : rule?.matched ? { kind: "rule", reasons: rule.reasons } : null;
      const shownOnce = Boolean(handle && revealed.get(article) === key);
      if (handle) { counts.recognizedPosts++; watchVisibility(article, handle); }
      if (matched) counts.matchingPosts++;
      if (matched && shownOnce) counts.revealedPosts++;
      const mode = why?.kind === "country" ? config.countryMode || "hide" : why?.kind === "rule" ? config.ruleMode || "highlight" : config.mode;
      if (handle) reportActivity(handle, key, config.enabled && matched && !shownOnce ? mode : "");
      if (!config.enabled || !matched || shownOnce) { restore(article); continue; }
      if (mode === "hide") {
        const value = article.style.getPropertyValue("display");
        const priority = article.style.getPropertyPriority("display");
        if (value !== "none" || priority !== "important") {
          hiddenDisplay.set(article, { value, priority });
          article.style.setProperty("display", "none", "important");
        }
        article.querySelector(":scope > slop-shield-card")?.remove();
        article.querySelector(":scope > slop-shield-label")?.remove();
        mark(article, "hidden");
        if (!inspect || getComputedStyle(article).display === "none") counts.hiddenPosts++;
      } else if (mode === "highlight") {
        restoreDisplay(article);
        article.querySelector(":scope > slop-shield-card")?.remove();
        mark(article, "highlight");
        label(article, handle, key, why);
        counts.highlightedPosts++;
      } else {
        restoreDisplay(article);
        article.querySelector(":scope > slop-shield-label")?.remove();
        mark(article, "collapsed");
        card(article, handle, key, why);
        if (!inspect || [...article.children].every(child => child.matches("slop-shield-card") || getComputedStyle(child).display === "none")) counts.collapsedPosts++;
      }
    }
    return counts;
  }
  // Scan before the next paint so a re-rendered post is never drawn unfiltered.
  // The timeout covers background tabs, where animation frames do not run.
  let frame = null;
  // Lazy location checks: tell the extension which authors are on screen, so it
  // looks up only what the user actually scrolls to.
  const articleHandles = new WeakMap(), onScreen = new Set();
  let lastVisibleKey = "", lastVisibleAt = 0;
  const visibility = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
    for (const entry of entries) entry.isIntersecting ? onScreen.add(entry.target) : onScreen.delete(entry.target);
  }, { rootMargin: "150px 0px" }) : null;
  function watchVisibility(article, handle) {
    if (articleHandles.get(article) === handle) return;
    articleHandles.set(article, handle);
    if (visibility) visibility.observe(article); else onScreen.add(article);
  }
  function reportVisible() {
    if (document.hidden) return;
    const handles = new Set();
    for (const article of onScreen) {
      if (!article.isConnected) { onScreen.delete(article); continue; }
      const handle = articleHandles.get(article);
      if (handle) handles.add(handle);
    }
    // Routes like /home or /notifications look like handles; require the
    // profile header showing that @handle before treating it as an author.
    const profile = location.pathname.match(/^\/([a-z0-9_]{1,15})(?:\/(?:with_replies|media|likes|highlights|articles|about))?\/?$/i)?.[1];
    if (profile) {
      const header = document.querySelector('[data-testid="primaryColumn"] [data-testid="UserName"]');
      const shown = header && [...header.querySelectorAll("span")].some(span => span.textContent.trim().toLowerCase() === `@${profile.toLowerCase()}`);
      if (shown) { try { handles.add(C.handle(profile)); } catch {} }
    }
    if (!handles.size) return;
    const list = [...handles].slice(0, 100), key = list.sort().join(",");
    if (key === lastVisibleKey && Date.now() - lastVisibleAt < 30000) return;
    lastVisibleKey = key; lastVisibleAt = Date.now();
    send({ type: "VISIBLE_AUTHORS", handles: list }).catch(() => {});
  }
  setInterval(reportVisible, 2000);
  function queueScan() {
    if (timer) return;
    const run = () => {
      if (!timer) return;
      clearTimeout(timer); timer = null;
      if (frame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      frame = null;
      scan();
    };
    timer = setTimeout(run, 100);
    if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(run);
  }
  async function refresh() {
    const request = ++refreshVersion;
    const next = await send({ type: "GET_FILTER" });
    if (request !== refreshVersion) return;
    config = next;
    handles = new Set(config.handles);
    countryHandles = new Set((config.countryMatches || []).map(row => row.handle));
    queueScan();
  }
  async function waitFor(find, timeout = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = typeof find === "string" ? document.querySelector(find) : find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error("X’s controls could not be found. Use the profile’s ⋯ menu to block manually.");
  }
  const isVisible = element => Boolean(element && !element.hidden && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");
  // X labels both Block and Unblock with data-testid="block". Read the label,
  // and fall back to the menu shape because a blocked profile hides Mute.
  function blockMenuAction() {
    const menu = [...document.querySelectorAll('[role="menu"]')].find(isVisible);
    const element = menu && [...menu.querySelectorAll('[data-testid="block"], [data-testid="unblock"]')].find(isVisible);
    if (!element) return null;
    const label = `${element.getAttribute("aria-label") || ""} ${element.textContent || ""}`.trim();
    const unblockLabel = /\bunblock(?:ing)?\b/i.test(label), blockLabel = /\bblock\b/i.test(label);
    return { element, unblock: element.getAttribute("data-testid") === "unblock" || unblockLabel || (!blockLabel && !menu.querySelector('[data-testid="mute"]')) };
  }
  async function reviewPanel() {
    const job = await send({ type: "GET_REVIEW" });
    helper?.remove(); helper = null;
    if (!job) return;
    const handle = job.handles[job.index];
    if (location.pathname.toLowerCase().replace(/\/$/, "") !== `/${handle}`) return;
    helper = document.createElement("slop-shield-review");
    const shadow = helper.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `:host{position:fixed;right:24px;bottom:24px;z-index:2147483647;display:block;width:310px;max-width:calc(100vw - 48px);box-shadow:0 12px 60px #0008;border:1px solid #435332;border-radius:16px;background:#151b13;color:#f2f5ec;font:14px/1.5 system-ui,sans-serif;padding:22px;box-sizing:border-box}small{color:#b8ed6c;font-size:11px;font-weight:700;letter-spacing:1px}h3{margin:8px 0;font-size:20px}p{color:#b1b9a9;margin:8px 0 16px;font-size:12px}button{font:600 12px system-ui;padding:10px 12px;border-radius:8px;cursor:pointer;border:1px solid #3d4933;color:#d8e4ce;background:#202a1b;margin:0 7px 8px 0}button:first-of-type{color:#16200c;background:#b8ed6c;border-color:#b8ed6c}button:disabled{opacity:.5;cursor:wait}[role=status]{font-size:12px;color:#c1cbb7;min-height:18px}a{color:#b8ed6c}`;
    const label = document.createElement("small"); label.textContent = `SLOP SHIELD / REVIEW ${job.index + 1} OF ${job.handles.length}`;
    const title = document.createElement("h3"); title.textContent = `@${handle}`;
    const copy = document.createElement("p"); copy.textContent = "Open X’s block dialog, then confirm on X. Skip any account you want to keep. This helper never confirms a block for you.";
    const status = document.createElement("div"); status.setAttribute("role", "status");
    const open = document.createElement("button"); open.textContent = "Open block dialog";
    open.addEventListener("click", async () => {
      open.disabled = true;
      try {
        if (location.pathname.toLowerCase().replace(/\/$/, "") !== `/${handle}`) throw new Error("Navigate back to the selected profile first.");
        const menuButton = await waitFor('[data-testid="userActions"]');
        menuButton.click();
        const action = await waitFor(blockMenuAction);
        if (action.unblock) {
          menuButton.click();
          status.textContent = "This account is already blocked. Choose Next / skip.";
          return;
        }
        action.element.click();
        const confirm = await waitFor('[data-testid="confirmationSheetConfirm"]');
        if (/^\s*unblock\b/i.test(confirm.textContent || "")) {
          document.querySelector('[data-testid="confirmationSheetCancel"]')?.click();
          status.textContent = "X opened an Unblock dialog. This account is already blocked; choose Next / skip.";
          return;
        }
        status.textContent = "Confirm Block in X’s dialog, then choose Next account here.";
      } catch (error) { status.textContent = error.message; }
      finally { open.disabled = false; }
    });
    const next = document.createElement("button"); next.textContent = job.index + 1 === job.handles.length ? "Finish review" : "Next / skip →";
    next.addEventListener("click", async () => {
      if (document.querySelector('[data-testid="confirmationSheetConfirm"]')) { status.textContent = "Confirm or cancel X’s open dialog before continuing."; return; }
      next.disabled = true;
      try { const result = await send({ type: "NEXT_REVIEW" }); if (result?.done) helper?.remove(); }
      catch (error) { status.textContent = error.message; next.disabled = false; }
    });
    const close = document.createElement("button"); close.textContent = "Close";
    close.addEventListener("click", () => { send({ type: "END_REVIEW" }).then(() => helper?.remove()).catch(error => { status.textContent = error.message; }); });
    shadow.append(style, label, title, copy, open, next, close, status);
    document.documentElement.append(helper);
  }
  const observer = new MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (record.type === "attributes" && record.attributeName === "style") {
        return target?.matches(POST) && hiddenDisplay.has(target) &&
          (target.style.getPropertyValue("display") !== "none" || target.style.getPropertyPriority("display") !== "important");
      }
      // Our own card insertions are ignored, but a removed card means X re-rendered the post, so rescan.
      return target && !target.closest("slop-shield-card, slop-shield-review, slop-shield-badges, slop-shield-label") && (record.type !== "childList" || [...record.removedNodes].some(node => node.nodeType !== Node.ELEMENT_NODE || !node.matches("slop-shield-badges")) || [...record.addedNodes].some(node => node.nodeType !== Node.ELEMENT_NODE || !node.matches("slop-shield-card, slop-shield-review, slop-shield-badges, slop-shield-label")));
    })) queueScan();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["href", "style"] });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "FILTER_CHANGED") refresh().catch(() => {});
    if (message.type === "GET_FILTER_DIAGNOSTICS") {
      refresh().then(() => {
        const counts = scan(true);
        respond({ version: SCRIPT_VERSION, enabled: config.enabled, countryMode: config.countryMode || "hide", ruleHandles: handles.size, ...counts });
      }, error => respond({ version: SCRIPT_VERSION, error: error.message }));
      return true;
    }
  });
  setInterval(() => {
    if (lastUrl !== location.href) { lastUrl = location.href; queueScan(); reviewPanel().catch(() => {}); }
  }, 1000);
  refresh().catch(() => {});
  reviewPanel().catch(() => {});
})();
