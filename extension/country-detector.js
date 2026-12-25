(() => {
  if (globalThis.__slopCountryLoaded) return;
  globalThis.__slopCountryLoaded = true;
  const L = globalThis.SlopLocation;
  let lastObservation = "", scheduled, prompt, route = location.href;
  const recordedBlocks = new Set();
  const isVisible = element => Boolean(element && !element.hidden && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");
  // X labels both Block and Unblock with data-testid="block", so read the
  // localized label and fall back to the fact that blocked profiles hide Mute.
  function unblockAction() {
    const menu = [...document.querySelectorAll('[role="menu"]')].find(isVisible);
    const element = menu && [...menu.querySelectorAll('[data-testid="block"], [data-testid="unblock"]')].find(isVisible);
    if (!element) return null;
    const label = `${element.getAttribute("aria-label") || ""} ${element.textContent || ""}`.trim();
    const unblockLabel = /\bunblock(?:ing)?\b/i.test(label), blockLabel = /\bblock\b/i.test(label);
    return element.getAttribute("data-testid") === "unblock" || unblockLabel || (!blockLabel && !menu.querySelector('[data-testid="mute"]')) ? element : null;
  }
  async function send(message) {
    const result = await globalThis.SlopCore.runtimeSend(message);
    if (!result?.ok) throw new Error(result?.error || "Extension unavailable.");
    return result.data;
  }
  async function showPrompt(handle, observation) {
    const config = await send({ type: "GET_FILTER" });
    if (!(config.countryMatches || []).some(row => row.handle === handle) || config.countryAction === "auto") { prompt?.remove(); return; }
    prompt?.remove(); prompt = document.createElement("slop-shield-country-prompt");
    const shadow = prompt.attachShadow({ mode: "closed" });
    const style = document.createElement("style"); style.textContent = ':host{position:fixed;bottom:24px;right:24px;z-index:2147483646;width:310px;max-width:calc(100vw - 48px);padding:20px;border:1px solid #627c43;border-radius:14px;background:#192314;color:#e2efd6;box-shadow:0 12px 50px #0008;font:13px/1.6 system-ui}strong{color:#b8ed6c}p{color:#adbf9d}button,a{display:inline-block;font:600 12px system-ui;border:1px solid #4e6638;border-radius:7px;background:#2b3a20;color:#d6edc3;padding:8px 10px;cursor:pointer;text-decoration:none;margin:0 7px 7px 0}button:first-of-type{background:#b8ed6c;color:#233312}small{display:block}';
    const title = document.createElement("strong"); title.textContent = `Country rule matched · @${handle}`;
    const label = observation.location ? `Account based in ${observation.location}` : observation.connectedVia ? `Connected via ${observation.connectedVia}` : "a matching location";
    const text = document.createElement("p"); text.textContent = `X displays “${label}”. ${config.countryAction === "prompt" ? "Auto-block this account or open its profile to block manually." : "Open its profile to block manually."}`;
    const status = document.createElement("small"); status.setAttribute("role", "status");
    const profile = document.createElement("a"); profile.href = `https://x.com/${handle}`; profile.target = "_blank"; profile.rel = "noopener noreferrer"; profile.textContent = "Open profile ↗";
    const close = document.createElement("button"); close.textContent = "Dismiss"; close.addEventListener("click", () => prompt?.remove());
    shadow.append(style, title, text);
    if (config.countryAction === "prompt") {
      const block = document.createElement("button"); block.textContent = "Auto-block account";
      block.addEventListener("click", async () => { block.disabled = true; try { await send({ type: "START_COUNTRY_BLOCK", handle }); status.textContent = "Auto-block queue opened. Pause or stop in the dashboard."; } catch (error) { status.textContent = error.message; block.disabled = false; } });
      shadow.append(block);
    }
    shadow.append(profile, close, status); document.documentElement.append(prompt);
  }
  async function observe() {
    const handle = L.profileHandle(); if (!handle) return;
    const observation = L.read();
    if (observation) {
      const key = `${handle}:${observation.location}:${observation.connectedVia}:${observation.inaccurate}:${observation.connectedViaInaccurate}`;
      if (key !== lastObservation) {
        lastObservation = key;
        try { await send({ type: "COUNTRY_OBSERVED", handle, field: "account-based-in", ...observation }); await showPrompt(handle, observation); }
        catch { lastObservation = ""; }
      }
    }
    if (unblockAction() && L.profileMatches(handle)) {
      const owner = await L.ownerAsync?.() || L.owner(), blockKey = `${owner}:${handle}`;
      if (owner && !recordedBlocks.has(blockKey)) {
        recordedBlocks.add(blockKey);
        send({ type: "RECORD_MANUAL_BLOCK", owner, handle }).catch(() => recordedBlocks.delete(blockKey));
      }
    }
  }
  function schedule() { if (!scheduled) scheduled = setTimeout(() => { scheduled = null; observe().catch(() => {}); }, 300); }
  chrome.runtime.onMessage?.addListener(message => {
    if (message.type === "FILTER_CHANGED") {
      const handle = L.profileHandle(), observation = L.read();
      if (handle && observation) showPrompt(handle, observation).catch(() => {});
      else prompt?.remove();
    }
  });
  new MutationObserver(records => { if (records.some(row => !(row.target.parentElement || row.target).closest?.('slop-shield-country-prompt,slop-shield-card,slop-shield-review,slop-shield-auto,slop-shield-badges'))) schedule(); }).observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(() => { if (location.href !== route) { route = location.href; lastObservation = ""; prompt?.remove(); schedule(); } }, 1000);
  schedule();
})();
