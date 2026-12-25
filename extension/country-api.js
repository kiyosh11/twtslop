(() => {
  if (globalThis.__slopCountryApiLoaded) return;
  globalThis.__slopCountryApiLoaded = true;
  let pumping = false, pausedUntil = 0, failures = 0;
  async function send(message) {
    const response = await globalThis.SlopCore.runtimeSend(message);
    if (!response?.ok) throw new Error(response?.error || "Extension unavailable.");
    return response.data;
  }
  // Learn the current query ID whenever X's own page calls About this account.
  if (typeof PerformanceObserver === "function") {
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          const match = entry.name.match(/^https:\/\/(?:www\.)?x\.com\/i\/api\/graphql\/([A-Za-z0-9_-]{10,40})\/AboutAccountQuery\b/);
          if (match) send({ type: "API_QUERY_ID_LEARNED", id: match[1] }).then(learned => { if (learned) { pausedUntil = 0; pump().catch(() => {}); } }).catch(() => {});
        }
      }).observe({ type: "resource", buffered: true });
    } catch {}
  }
  async function about(handle, queryId) {
    const ct0 = (document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/) || [])[1];
    if (!ct0) return { error: "Sign in to X to use automatic location checks." };
    const url = `/i/api/graphql/${queryId}/AboutAccountQuery?variables=${encodeURIComponent(JSON.stringify({ screenName: handle }))}`;
    let response;
    try {
      response = await fetch(url, {
        credentials: "include",
        signal: AbortSignal.timeout(15000),
        headers: {
          authorization: globalThis.SlopCore.X_WEB_BEARER,
          "x-csrf-token": ct0,
          "x-twitter-active-user": "yes",
          "x-twitter-auth-type": "OAuth2Session",
          "x-twitter-client-language": "en",
          "content-type": "application/json"
        }
      });
    } catch { return { error: "X API request failed." }; }
    const remaining = Number(response.headers.get("x-rate-limit-remaining"));
    const reset = Number(response.headers.get("x-rate-limit-reset"));
    const resetAt = reset > 0 && reset * 1000 > Date.now() + 5000 ? reset * 1000 : Date.now() + 15 * 60000;
    if (response.status === 429) return { rateLimited: true, until: resetAt, error: "X rate limit reached. Automatic checks paused until X resets the limit." };
    if (response.status === 400 || response.status === 404) return { stale: true, error: "X changed its location API.", status: response.status };
    if (!response.ok) return { error: `X API returned HTTP ${response.status}.`, status: response.status };
    let data;
    try { data = await response.json(); } catch { return { error: "X API returned invalid JSON." }; }
    const profile = data?.data?.user_result_by_screen_name?.result?.about_profile;
    if (!profile) return { error: "X did not return About this account for that handle.", accountOnly: true };
    const location = typeof profile.account_based_in === "string" ? profile.account_based_in : "";
    const connectedVia = typeof profile.source === "string" ? profile.source : "";
    if (!location && !connectedVia) return { error: "X returned no location fields for that handle.", accountOnly: true };
    return {
      location,
      connectedVia,
      inaccurate: profile.location_accurate === false,
      connectedViaInaccurate: profile.created_country_accurate === false,
      remaining,
      resetAt
    };
  }
  async function pump() {
    if (pumping || Date.now() < pausedUntil) return;
    pumping = true;
    try {
      for (;;) {
        const claim = await send({ type: "COUNTRY_API_CLAIM" }).catch(() => null);
        if (!claim) break;
        const queryId = claim.queryId || globalThis.SlopCore?.DEFAULT_ABOUT_QUERY;
        const result = await about(claim.handle, queryId);
        if (result.stale) {
          // Outdated ID: stop until X's own page reveals the new one. The author is not marked as failed.
          await send({ type: "API_QUERY_STALE", id: queryId }).catch(() => {});
          break;
        }
        if (result.rateLimited) {
          await send({ type: "COUNTRY_API_FAILED", handle: claim.handle, token: claim.token, error: result.error, rateLimited: true, until: result.until }).catch(() => {});
          await send({ type: "COUNTRY_API_PAUSE", until: result.until }).catch(() => {});
          pausedUntil = result.until; failures = 0;
          break;
        }
        if (result.error) {
          // Missing account or no location is a normal answer about that one
          // account; only real request failures count toward pausing everything.
          if (!result.accountOnly) failures++;
          await send({ type: "COUNTRY_API_FAILED", handle: claim.handle, token: claim.token, error: result.error, accountOnly: result.accountOnly === true }).catch(() => {});
          if (result.status === 401 || result.status === 403 || result.status === 404 || failures >= 3) {
            const until = Date.now() + 300000;
            await send({ type: "COUNTRY_API_PAUSE", until }).catch(() => {});
            pausedUntil = until; failures = 0;
            break;
          }
        } else {
          failures = 0;
          await send({ type: "COUNTRY_API_OBSERVED", handle: claim.handle, token: claim.token, ...result }).catch(() => {});
          if (Number.isFinite(result.remaining) && result.remaining <= 0 && result.resetAt > Date.now()) {
            await send({ type: "COUNTRY_API_PAUSE", until: result.resetAt }).catch(() => {});
            pausedUntil = result.resetAt;
            break;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    } finally { pumping = false; }
  }
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "COUNTRY_API_KICK") pump().catch(() => {});
  });
  setInterval(() => pump().catch(() => {}), 5000);
  pump().catch(() => {});
})();
