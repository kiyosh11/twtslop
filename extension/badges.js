/* Author badges: region (from X's About this account data), list membership,
   X's own "Automated" label, and a clearly marked "maybe AI?" guess computed
   only from post text shown on this page. Guesses are never stored or shared. */
(() => {
  if (globalThis.__slopBadgesLoaded) return;
  globalThis.__slopBadgesLoaded = true;
  const C = globalThis.SlopCore;
  const POST = 'article[data-testid="tweet"]';
  const EMBEDDED = '[data-testid="quoteTweet"], [data-testid="card.wrapper"], [role="link"]:not(a)';
  const OWN = "slop-shield-badges, slop-shield-card, slop-shield-review, slop-shield-auto, slop-shield-country-prompt";
  const facts = new Map();          // handle -> badge facts from the extension (or null when none)
  const requested = new Map();      // handle -> time last requested
  const guesses = new Map();        // handle -> { posts: Map(postKey -> {score, reasons}) }
  const automatedSent = new Set();
  const read = new Set();           // posts whose text was already looked at (bounded)
  const flagSvg = new Map();        // country code -> SVG text ("" when unavailable)
  const I = globalThis.SlopIcons;
  let enabled = true, frame = null, timer = null, fetchTimer = null;

  async function send(message) {
    const response = await globalThis.SlopCore.runtimeSend(message);
    if (!response?.ok) throw new Error(response?.error || "Extension unavailable.");
    return response.data;
  }
  const safeHandle = value => { try { return C.handle(value); } catch { return ""; } };
  function primary(node, article) {
    if (node.closest(POST) !== article) return false;
    const embedded = node.closest(EMBEDDED);
    return !embedded || !article.contains(embedded);
  }
  function linkHandle(link) {
    try {
      const url = new URL(link.getAttribute("href"), location.origin);
      if (!/^(www\.)?(x|twitter)\.com$/.test(url.hostname)) return "";
      const match = url.pathname.match(/^\/([a-z0-9_]{1,15})\/?$/i);
      return match ? safeHandle(match[1]) : "";
    } catch { return ""; }
  }
  function nameHandle(nameNode) {
    const links = [...nameNode.querySelectorAll("a[href]")].map(link => ({ handle: linkHandle(link), text: link.textContent.trim().toLowerCase() })).filter(link => link.handle);
    return (links.find(link => link.text === `@${link.handle}`) || links[0])?.handle || "";
  }
  function profileHandle() {
    const match = location.pathname.match(/^\/([a-z0-9_]{1,15})(?:\/(?:with_replies|media|likes|highlights|articles|about))?\/?$/i);
    return match ? safeHandle(match[1]) : "";
  }

  // ---- "maybe AI?" guess: simple, explainable tells. Deliberately conservative.
  const PHRASES = [
    [/\bdelv(e|es|ing)\b/i, "“delve”"], [/\bgame[- ]?changer\b/i, "“game-changer”"], [/\bin today['’]s (fast[- ]paced|digital|world)/i, "“in today’s …”"],
    [/\blet['’]s dive (in|into)\b|\bdive deep\b/i, "“let’s dive in”"], [/\bhere['’]s (the thing|why|how|what)\b/i, "“here’s why/how”"],
    [/\b(unlock|unleash|supercharge|elevate)\s+(your|the)\b/i, "hype verbs (unlock/unleash/elevate)"], [/\bharness(ing)? the power\b/i, "“harness the power”"],
    [/\bit['’]s not just\b.{0,60}\bit['’]s\b/i, "“it’s not just X, it’s Y”"], [/\ba testament to\b/i, "“a testament to”"], [/\bnavigat(e|ing) the (complex|ever)/i, "“navigate the …”"],
    [/\b(ever[- ]evolving|rapidly evolving) landscape\b|\blandscape of\b/i, "“evolving landscape”"], [/\bseamless(ly)?\b/i, "“seamless”"], [/\brevolutioniz/i, "“revolutionize”"],
    [/\bnobody is talking about\b|\bmost people (don['’]t|won['’]t)\b/i, "engagement hook"], [/\b(bookmark|save) this\b/i, "“bookmark this”"], [/\byou['’]re not ready\b/i, "“you’re not ready”"],
    [/\bin conclusion\b|\bin summary\b/i, "essay wrap-up"], [/\bmoreover\b|\bfurthermore\b/i, "formal connectors"]
  ];
  function scorePost(text) {
    let score = 0; const reasons = [];
    const dashes = (text.match(/—/g) || []).length;
    if (dashes >= 2) { score += 1; reasons.push("heavy em-dash use"); }
    let phraseHits = 0;
    for (const [pattern, label] of PHRASES) if (pattern.test(text) && phraseHits < 3) { phraseHits++; score += 1; reasons.push(label); }
    const lines = text.split(/\n+/).map(line => line.trim()).filter(Boolean);
    const bullets = lines.filter(line => /^(\p{Extended_Pictographic}|[→•▪✓✔➤👉-])/u.test(line)).length;
    if (bullets >= 3) { score += 1.5; reasons.push("emoji/arrow bullet lists"); }
    if (/(^|\n)\s*1\/\s*$|🧵/m.test(text)) { score += 0.5; reasons.push("thread template"); }
    return { score, reasons };
  }
  function addGuess(handle, key, text) {
    if (!text || text.length < 60) return;
    const entry = guesses.get(handle) || { posts: new Map() };
    if (!entry.posts.has(key)) entry.posts.set(key, scorePost(text));
    if (entry.posts.size > 40) entry.posts.delete(entry.posts.keys().next().value);
    guesses.set(handle, entry);
  }
  function guessFor(handle) {
    const entry = guesses.get(handle);
    if (!entry || entry.posts.size < 2) return null;
    const rows = [...entry.posts.values()];
    const average = rows.reduce((sum, row) => sum + row.score, 0) / rows.length;
    const flagged = rows.filter(row => row.score >= 2).length;
    if (average < 1.5 || flagged < 2) return null;
    const counts = new Map();
    for (const row of rows) for (const reason of row.reasons) counts.set(reason, (counts.get(reason) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([reason]) => reason);
    return { posts: rows.length, flagged, reasons: top };
  }

  // ---- Rendering
  const flagCode = code => /^[A-Z]{2}$/.test(code || "") ? code : "";
  const CATEGORY = { "ai-slop": ["AI · listed", "ai", "sparkles"], "engagement-bait": ["Bait · listed", "warn", "ban"], spam: ["Spam · listed", "warn", "ban"], other: ["Listed", "muted", "list"] };
  function badgesFor(handle, onProfile = false) {
    const info = facts.get(handle), guess = guessFor(handle), list = [];
    if (onProfile) list.push(info?.allowed
      ? { icon: "heart", text: "Allowed", kind: "allowed toggle", title: "On your allowlist: never hidden, collapsed or auto-blocked. Click to remove.", allow: false }
      : { icon: "heart", text: "Allow", kind: "muted toggle", title: "Add to your allowlist: skips hiding, collapsing and auto-block.", allow: true });
    else if (info?.allowed) list.push({ icon: "heart", text: "Allowed", kind: "allowed", title: "On your allowlist: never hidden, collapsed or auto-blocked." });
    if (info?.location) list.push({ icon: "globe", flag: flagCode(info.countryCode), text: `${info.location}${info.inaccurate ? "?" : ""}`, kind: "region", title: `X: Account based in ${info.location}${info.inaccurate ? " (X says this may not be accurate)" : ""}` });
    if (info?.connectedViaCountry && info.connectedViaCountry !== info.location) list.push({ icon: "phone", text: info.connectedViaCountry, kind: "region", title: `X: Connected via ${info.connectedVia}` });
    if (info?.automated) list.push({ icon: "bot", text: "Automated", kind: "ai", title: "X labels this account as automated." });
    if (info?.category && CATEGORY[info.category]) list.push({ icon: CATEGORY[info.category][2], text: CATEGORY[info.category][0], kind: CATEGORY[info.category][1], title: `On your Slop Shield list (${info.category}).` });
    if (guess && info?.category !== "ai-slop" && !info?.automated) list.push({ icon: "help", text: "maybe AI?", kind: "guess", title: `Guess from ${guess.flagged} of ${guess.posts} posts seen here: ${guess.reasons.join(", ")}. Real people can write like this too.` });
    return list;
  }
  const STYLE = `:host{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px;margin-left:6px;vertical-align:middle;max-width:100%;pointer-events:auto}
span{display:inline-flex;align-items:center;gap:4px;font:600 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:3px 7px;border-radius:999px;white-space:nowrap;border:1px solid transparent;cursor:help}
.region{background:rgba(113,118,123,.16);color:#c4c9cd;border-color:rgba(113,118,123,.35)}
.ai{background:rgba(244,33,46,.14);color:#ff7a84;border-color:rgba(244,33,46,.45)}
.warn{background:rgba(255,173,31,.12);color:#ffc05c;border-color:rgba(255,173,31,.4)}
.muted{background:rgba(113,118,123,.12);color:#8b98a5;border-color:rgba(113,118,123,.3)}
.guess{background:transparent;color:#ffc05c;border:1px dashed rgba(255,173,31,.7)}
.allowed{background:rgba(0,186,124,.14);color:#4fd6a3;border-color:rgba(0,186,124,.45)}
svg{flex:none;display:block}svg.flag{border-radius:2px;box-shadow:0 0 0 1px rgba(255,255,255,.18)}
.toggle{cursor:pointer}.toggle:hover{filter:brightness(1.25)}.toggle[aria-busy=true]{opacity:.5;cursor:wait}`;
  function render(container, handle, list) {
    const key = handle + "|" + list.map(b => b.text + b.title + (b.allow ?? "") + (b.flag && flagSvg.get(b.flag) ? b.flag : "")).join("|");
    let host = container.querySelector(":scope > slop-shield-badges");
    if (!list.length) { host?.remove(); return; }
    if (host?.dataset.key === key) return;
    host?.remove();
    host = document.createElement("slop-shield-badges");
    host.dataset.key = key;
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style"); style.textContent = STYLE; shadow.append(style);
    for (const badge of list) {
      const pill = document.createElement("span");
      pill.className = badge.kind; pill.title = badge.title;
      const flagNode = badge.flag && flagSvg.get(badge.flag) ? I.flag(flagSvg.get(badge.flag)) : null;
      if (flagNode) flagNode.classList.add("flag");
      pill.append(flagNode || I.icon(badge.icon || "globe"), document.createTextNode(badge.text));
      if (badge.allow !== undefined) {
        pill.setAttribute("role", "button"); pill.tabIndex = 0;
        const toggle = async () => {
          if (pill.getAttribute("aria-busy") === "true") return;
          pill.setAttribute("aria-busy", "true");
          try {
            await send({ type: "ALLOW", handle, allowed: badge.allow });
            const info = facts.get(handle) || { location: "", connectedVia: "", category: "", automated: false };
            facts.set(handle, { ...info, allowed: badge.allow });
            queueScan();
          } catch (error) { pill.title = error.message; pill.removeAttribute("aria-busy"); }
        };
        pill.addEventListener("click", toggle);
        pill.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } });
      }
      shadow.append(pill);
    }
    // Keep clicks on a badge from opening the post.
    host.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    container.append(host);
  }

  // ---- Scanning
  function targets() {
    const found = [];
    for (const article of document.querySelectorAll(POST)) {
      if (article.parentElement?.closest(POST)) continue;
      const name = [...article.querySelectorAll('[data-testid="User-Name"]')].find(node => primary(node, article));
      const handle = name && nameHandle(name);
      if (!handle) continue;
      const textNode = [...article.querySelectorAll('[data-testid="tweetText"]')].find(node => primary(node, article));
      const time = [...article.querySelectorAll("a[href] time")].find(node => primary(node, article));
      const postKey = time?.closest("a")?.getAttribute("href") || (textNode?.textContent || "").slice(0, 80);
      // Score each post once; reading innerText forces layout, so skip known posts.
      const readKey = `${handle}|${postKey}`;
      if (textNode && !read.has(readKey)) {
        read.add(readKey); if (read.size > 2000) read.delete(read.values().next().value);
        addGuess(handle, postKey, textNode.innerText || textNode.textContent || "");
      }
      const row = name.firstElementChild || name;
      found.push({ handle, container: row, profile: false });
    }
    const profile = profileHandle();
    if (profile) {
      const header = [...document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="UserName"]')].find(node => !node.closest(POST));
      if (header && nameHandle(header) === profile || header && [...header.querySelectorAll("span")].some(span => span.textContent.trim().toLowerCase() === `@${profile}`)) {
        found.push({ handle: profile, container: header.firstElementChild || header, profile: true });
        detectAutomated(profile);
      }
    }
    return found;
  }
  function detectAutomated(handle) {
    if (automatedSent.has(handle)) return;
    const column = document.querySelector('[data-testid="primaryColumn"]');
    const label = column && [...column.querySelectorAll("span")].find(span => !span.children.length && !span.closest(POST) && /^automated by\b/i.test(span.textContent.trim()));
    if (!label) return;
    automatedSent.add(handle);
    send({ type: "BADGE_AUTOMATED", handle, automated: true }).then(() => { requested.delete(handle); queueFetch(); }).catch(() => automatedSent.delete(handle));
  }
  function scan() {
    if (!enabled) { document.querySelectorAll("slop-shield-badges").forEach(node => node.remove()); return; }
    const found = targets(), missing = [];
    for (const { handle, container, profile } of found) {
      if (!facts.has(handle) || Date.now() - (requested.get(handle) || 0) > 120000) missing.push(handle);
      render(container, handle, badgesFor(handle, profile));
    }
    if (missing.length) queueFetch();
  }
  function queueScan() {
    if (timer) return;
    const run = () => {
      if (!timer) return;
      clearTimeout(timer); timer = null;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      scan();
    };
    timer = setTimeout(run, 150);
    frame = requestAnimationFrame(run);
  }
  function queueFetch() {
    if (fetchTimer) return;
    fetchTimer = setTimeout(async () => {
      fetchTimer = null;
      const handles = [...new Set(targets().map(t => t.handle))].filter(h => !facts.has(h) || Date.now() - (requested.get(h) || 0) > 120000).slice(0, 300);
      if (!handles.length) return;
      const now = Date.now();
      handles.forEach(h => requested.set(h, now));
      try {
        const data = await send({ type: "GET_BADGES", handles });
        enabled = data.enabled !== false;
        for (const handle of handles) facts.set(handle, data.accounts?.[handle] || null);
      } catch { handles.forEach(h => requested.delete(h)); }
      // Fetch flag SVGs once per country.
      const codes = [...new Set([...facts.values()].map(info => flagCode(info?.countryCode)).filter(code => code && !flagSvg.has(code)))].slice(0, 50);
      if (codes.length) {
        codes.forEach(code => flagSvg.set(code, ""));
        try { const svgs = await send({ type: "GET_FLAGS", codes }); for (const code of codes) flagSvg.set(code, typeof svgs?.[code] === "string" ? svgs[code] : ""); }
        catch { codes.forEach(code => flagSvg.delete(code)); }
      }
      queueScan();
    }, 300);
  }
  new MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (!target || target.closest(OWN)) return false;
      if (record.type !== "childList") return true;
      return record.removedNodes.length > 0 || [...record.addedNodes].some(node => node.nodeType !== Node.ELEMENT_NODE || !node.matches(OWN));
    })) queueScan();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  chrome.runtime.onMessage.addListener(message => {
    // New location results or settings: refetch facts for what is on screen.
    if (message?.type === "FILTER_CHANGED") { requested.clear(); queueFetch(); }
  });
  let lastUrl = location.href;
  setInterval(() => { if (location.href !== lastUrl) { lastUrl = location.href; queueScan(); } }, 1000);
  queueScan();
})();
