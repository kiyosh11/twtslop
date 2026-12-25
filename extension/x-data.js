/* Runs in X's page context (world: MAIN). Reads author facts from the GraphQL
   responses X already downloads for the feed: no extra requests. Passes only
   handle, name, join date, follow/post counts and whether the avatar is the
   default one to Slop Shield's content script via window.postMessage. */
(() => {
  if (window.__slopShieldXData) return;
  window.__slopShieldXData = true;
  const GRAPHQL = /\/i\/api\/graphql\/[A-Za-z0-9_-]+\/[A-Za-z]+/;
  let pending = new Map(), timer = null;
  const num = value => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
  function user(node) {
    const core = node.core || {}, legacy = node.legacy || {};
    const handle = core.screen_name || legacy.screen_name;
    if (typeof handle !== "string" || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
    const avatar = node.avatar?.image_url || legacy.profile_image_url_https || "";
    return {
      handle: handle.toLowerCase(),
      name: String(core.name || legacy.name || "").slice(0, 100),
      createdAt: String(core.created_at || legacy.created_at || "").slice(0, 60),
      following: num(node.relationship_counts?.following ?? legacy.friends_count),
      followers: num(node.relationship_counts?.followers ?? legacy.followers_count),
      posts: num(node.tweet_counts?.tweets ?? legacy.statuses_count),
      defaultAvatar: legacy.default_profile_image === true || /default_profile_images/.test(String(avatar))
    };
  }
  function walk(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 60) return;
    if (Array.isArray(value)) { for (const item of value) walk(item, depth + 1); return; }
    if (value.__typename === "User" && (value.core || value.legacy)) {
      const facts = user(value);
      if (facts) pending.set(facts.handle, facts);
    }
    for (const key in value) if (key !== "__typename") walk(value[key], depth + 1);
  }
  function flush() {
    timer = null;
    if (!pending.size) return;
    const users = [...pending.values()].slice(0, 500);
    pending = new Map();
    window.postMessage({ __slopShield: "x-users", users }, location.origin);
  }
  function take(url, text) {
    if (!GRAPHQL.test(String(url)) || typeof text !== "string" || text.length > 20000000) return;
    try { walk(JSON.parse(text)); } catch { return; }
    if (pending.size && !timer) timer = setTimeout(flush, 50);
  }
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) { this.__slopUrl = url; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    if (GRAPHQL.test(String(this.__slopUrl))) this.addEventListener("load", () => {
      try { if (this.responseType === "" || this.responseType === "text") take(this.__slopUrl, this.responseText); else if (this.responseType === "json") take(this.__slopUrl, JSON.stringify(this.response)); } catch {}
    });
    return send.apply(this, arguments);
  };
  const originalFetch = window.fetch;
  window.fetch = async function (input, init) {
    const response = await originalFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : input?.url;
      if (GRAPHQL.test(String(url))) response.clone().text().then(text => take(url, text), () => {});
    } catch {}
    return response;
  };
})();
