(() => {
  if (globalThis.__slopAutoBlockLoaded) return;
  globalThis.__slopAutoBlockLoaded = true;
  const C = globalThis.SlopCore;
  let active, sequence = 0, panel, lastUrl = location.href;
  async function send(message) {
    const response = await globalThis.SlopCore.runtimeSend(message);
    if (!response?.ok) throw new Error(response?.error || "Extension unavailable. Reload X to reconnect.");
    return response.data;
  }
  function abort(signal) { if (signal.aborted) throw new DOMException("Queue paused", "AbortError"); }
  function delay(ms, signal) {
    abort(signal);
    return new Promise((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); reject(new DOMException("Queue paused", "AbortError")); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
  async function waitFor(find, signal, explanation, timeout = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      abort(signal);
      const element = typeof find === "string" ? document.querySelector(find) : find();
      if (element) return element;
      await delay(150, signal);
    }
    throw new Error(explanation);
  }
  function profileMatches(handle) {
    if (location.pathname.toLowerCase().replace(/\/$/, "") !== `/${handle}`) return false;
    const name = document.querySelector('[data-testid="UserName"]');
    const usernames = [...(name?.querySelectorAll("span") || [])].map(span => span.textContent.trim().toLowerCase()).filter(text => /^@[a-z0-9_]{1,15}$/.test(text));
    return usernames.at(-1) === `@${handle}`;
  }
  const isVisible = element => Boolean(element && !element.hidden && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");
  // X currently labels both the Block and Unblock profile-menu actions
  // data-testid="block". Prefer the localized label, and fall back to the menu
  // shape: a blocked profile does not offer Mute.
  function blockAction() {
    const menu = [...document.querySelectorAll('[role="menu"]')].find(isVisible);
    const element = menu && [...menu.querySelectorAll('[data-testid="block"], [data-testid="unblock"]')].find(isVisible);
    if (!element) return null;
    const label = `${element.getAttribute("aria-label") || ""} ${element.textContent || ""}`.trim();
    const unblockLabel = /\bunblock(?:ing)?\b/i.test(label), blockLabel = /\bblock\b/i.test(label);
    return { element, unblock: element.getAttribute("data-testid") === "unblock" || unblockLabel || (!blockLabel && !menu.querySelector('[data-testid="mute"]')) };
  }
  // Signed-in account: shared lookup in location.js (profile link, then X's account list).
  const ensureOwner = () => globalThis.SlopLocation.ownerAsync();
  function draw(job) {
    panel?.remove();
    panel = document.createElement("slop-shield-auto");
    const shadow = panel.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `:host{position:fixed;bottom:24px;right:24px;z-index:2147483647;display:block;width:325px;max-width:calc(100vw - 48px);background:#172011;color:#eaf4df;border:1px solid #627b44;border-radius:15px;padding:21px;box-shadow:0 15px 65px #0009;font:13px/1.6 system-ui}small{font-size:10px;color:#b8ed6c;letter-spacing:1px}h3{font-size:20px;margin:8px 0}p{color:#b4c5a6;overflow-wrap:anywhere}button{background:#b8ed6c;color:#233411;border:0;border-radius:7px;padding:9px 15px;cursor:pointer;font:600 12px system-ui}button:disabled{opacity:.5}`;
    const label = document.createElement("small"); label.textContent = `SLOP SHIELD / AUTO-BLOCK ${job.index + 1} OF ${job.handles.length}`;
    const title = document.createElement("h3"); title.textContent = `@${job.handles[job.index]}`;
    const status = document.createElement("p"); status.setAttribute("role", "status"); status.textContent = "Checking the signed-in account and profile…";
    const pause = document.createElement("button"); pause.textContent = "Pause auto-blocking";
    pause.addEventListener("click", async () => {
      active?.abort(); pause.disabled = true;
      try { await send({ type: "AUTO_BLOCK_PAUSE", jobId: job.id }); status.textContent = "Paused. Resume or stop from the extension dashboard."; }
      catch (error) { status.textContent = error.message; }
    });
    shadow.append(style, label, title, status, pause); document.documentElement.append(panel);
    return status;
  }
  async function run(job, signal) {
    const handle = job.handles[job.index], status = draw(job);
    const message = type => ({ type, jobId: job.id, handle });
    async function authorize() {
      abort(signal);
      if (!profileMatches(handle)) throw new Error("Profile changed or has not loaded. Queue paused without blocking.");
      const owner = await ensureOwner();
      if (!owner) throw new Error("Sign in to X, then resume from the dashboard.");
      const result = await send({ ...message("AUTO_BLOCK_STEP"), owner }); abort(signal);
      return result;
    }
    async function finish(result) {
      abort(signal);
      const updated = await send({ ...message("AUTO_BLOCK_RESULT"), result });
      status.textContent = updated.message;
      if (updated.status === "running") {
        await delay(updated.delaySeconds * 1000, signal);
        abort(signal);
        await send({ type: "AUTO_BLOCK_NEXT", jobId: updated.id, index: updated.index });
      }
    }
    const visible = selector => {
      const element = document.querySelector(selector);
      return element && !element.hidden && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden" ? element : null;
    };
    try {
      const owner = await ensureOwner();
      if (!owner) throw new Error("Sign in to X, then resume the queue.");
      await waitFor(() => profileMatches(handle), signal, "The expected profile did not load. Check for login, unavailable accounts, or X errors, then resume.");
      const permission = await authorize();
      if (permission.skip) { await finish("skipped"); return; }
      status.textContent = `Auto-blocking as @${owner}. Starting in ${permission.delaySeconds} seconds…`;
      await delay(permission.delaySeconds * 1000, signal);
      if ((await authorize()).skip) { await finish("skipped"); return; }
      if (document.querySelector('[data-testid="confirmationSheetConfirm"]')) throw new Error("Close the existing X confirmation dialog, then resume the queue.");
      const menuButton = await waitFor(() => visible('[data-testid="userActions"]'), signal, "X’s profile menu is unavailable. Queue paused.");
      abort(signal); menuButton.click();
      const menuAction = await waitFor(() => blockAction(), signal, "X’s block control is unavailable. Queue paused.");
      if (menuAction.unblock) { menuButton.click(); await finish("already-blocked"); return; }
      if ((await authorize()).skip) { menuButton.click(); await finish("skipped"); return; }
      abort(signal); menuAction.element.click();
      const confirm = await waitFor(() => visible('[data-testid="confirmationSheetConfirm"]'), signal, "X did not open its block confirmation. Queue paused.");
      if (/^\s*unblock\b/i.test(confirm.textContent || "")) throw new Error("X opened an Unblock confirmation. Queue paused without unblocking.");
      const dialog = confirm.closest('[role="dialog"], [role="alertdialog"]');
      const namedHandles = dialog?.textContent.toLowerCase().match(/@[a-z0-9_]{1,15}/g) || [];
      if (!namedHandles.includes(`@${handle}`) || namedHandles.some(value => value !== `@${handle}`)) throw new Error("X’s confirmation does not match the queued account. Queue paused.");
      // Re-check cancellation, account identity, and the live allowlist immediately
      // before clicking X's final confirmation.
      if ((await authorize()).skip) throw new Error("This account is no longer eligible. Cancel X’s dialog and resume.");
      abort(signal); confirm.click();
      await waitFor(() => !document.querySelector('[data-testid="confirmationSheetConfirm"]'), signal, "X did not finish the block. Check for a rate limit or error before resuming.");
      if (!profileMatches(handle)) throw new Error("Profile changed before the block could be verified.");
      const verifyMenu = await waitFor(() => visible('[data-testid="userActions"]'), signal, "Unable to verify the block. Queue paused.");
      abort(signal); verifyMenu.click();
      await waitFor(() => {
        const action = blockAction();
        return action?.unblock ? action.element : null;
      }, signal, "X did not show an Unblock action. The block was not verified; queue paused.");
      abort(signal); verifyMenu.click();
      await finish("blocked");
    } catch (error) {
      status.textContent = error.name === "AbortError" ? "Auto-blocking paused or stopped." : error.message;
      if (error.name !== "AbortError") await send({ ...message("AUTO_BLOCK_RESULT"), result: "error", error: error.message }).catch(() => {});
    }
  }
  async function start() {
    const generation = ++sequence; active?.abort();
    const job = await send({ type: "AUTO_BLOCK_CLAIM" });
    if (generation !== sequence || !job) return;
    const controller = new AbortController(); active = controller;
    await run(job, controller.signal);
    if (active === controller) active = null;
  }
  chrome.runtime.onMessage.addListener(message => {
    if (message.type !== "AUTO_BLOCK_CONTROL") return;
    if (message.status === "running") start().catch(() => {});
    else { sequence++; active?.abort(); }
  });
  setInterval(() => { if (lastUrl !== location.href) { lastUrl = location.href; start().catch(() => {}); } }, 1000);
  start().catch(() => {});
})();
