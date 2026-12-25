/* Preview only: a fake chrome.* API with demo data, so the real popup and
   dashboard run in a normal browser tab. Loads the real background.js
   (imports stripped) to answer messages. Demo handles are fictional. */
(() => {
  const base = new URL("../../extension/", document.currentScript.src).href;
  const load = file => { const x = new XMLHttpRequest(); x.open("GET", base + file, false); x.send(); return x.responseText; };
  const run = code => (0, eval)(code);
  const listeners = { message: [], changed: [] };
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString(), H = 3600e3, D = 24 * H;
  const demo = [
    ["growthloop_demo", "ai-slop", "Daily AI-written threads"], ["threadmill_demo", "ai-slop", "Templated AI threads"], ["promptfarm_demo", "ai-slop", "Mass-produced AI replies"],
    ["aiwisdom_demo", "ai-slop", "Generic AI motivation posts"], ["neuralhype_demo", "ai-slop", "Recycled AI listicles"], ["botvibes_demo", "ai-slop", "Automated reply chains"],
    ["ratio_farm_demo", "engagement-bait", "Like-for-like bait"], ["hotpoll_demo", "engagement-bait", "Rage-bait polls"], ["followtrain_demo", "engagement-bait", "Follow-train spam"],
    ["giveaway_demo", "spam", "Fake giveaways"], ["cryptodrop_demo", "spam", "Airdrop scams"], ["dealz4u_demo", "spam", "Link spam"],
    ["reposter_demo", "other", "Uncredited reposts"], ["clipfarm_demo", "other", "Clip farming"]
  ];
  const seed = {
    state: {
      schemaVersion: 1,
      settings: { enabled: true, mode: "highlight", autoSync: true, autoBlockOnSync: false, countryFiltering: true, countryMode: "highlight", countryIncludeInaccurate: false, countryAutoLookup: true, countryAction: "prompt", countrySources: ["account-based-in"], countryMatchMode: "any", blockedCountries: [], syncHours: 24, categories: ["ai-slop", "engagement-bait", "spam", "other"], badges: true, onboarded: true, ruleMode: "highlight",
        accountRules: { age: { on: true, days: 30 }, defaultAvatar: { on: true }, handleDigits: { on: true, min: 4 }, nameDigits: { on: false, min: 4 }, following: { on: false, min: 5000 }, posts: { on: false, min: 100000 } } },
      source: "https://raw.githubusercontent.com/kiyosh11/twtslop/main/accounts.json",
      remote: { name: "twtslop", description: "Shared list of AI slop, engagement bait and spam accounts.", accounts: demo.map(([handle, category, reason]) => ({ handle, name: "", category, reason })) },
      local: [{ handle: "loudtakes_demo", name: "", category: "engagement-bait", reason: "Added by you" }],
      allowlist: ["friendlybot_demo", "newsdesk_demo"],
      sync: { lastAttempt: iso(2 * H), lastSuccess: iso(2 * H), error: "", etag: "", added: 3, removed: 1 }
    },
    countryActivity: { caughtSince: iso(17 * D), records: [
      ["growthloop_demo", "India", "IN", 31, 9, 0], ["threadmill_demo", "United States", "US", 12, 14, 3], ["promptfarm_demo", "Australia", "AU", 8, 11, 5],
      ["aiwisdom_demo", "Vietnam", "VN", 4, 3, 1], ["ratio_farm_demo", "Brazil", "BR", 6, 2, 0], ["hotpoll_demo", "United Kingdom", "GB", 2, 4, 2],
      ["giveaway_demo", "Nigeria", "NG", 5, 1, 0], ["cryptodrop_demo", "India", "IN", 9, 2, 0], ["dealz4u_demo", "Germany", "DE", 1, 3, 1]
    ].map(([handle, location, countryCode, hiddenPosts, collapsedPosts, highlightedPosts], i) => ({ handle, location, countryCode, hiddenPosts, collapsedPosts, highlightedPosts, source: "account-based-in", observedAt: iso((i + 1) * 5 * H), lastSeen: iso(i * H), accurate: true })) },
    blockHistory: { owner: "you", accounts: { you: ["cryptodrop_demo", "giveaway_demo", "dealz4u_demo", "followtrain_demo"] }, details: [] }
  };
  function area(data, name) {
    return {
      async get(key) { if (key == null) return structuredClone(data); const keys = Array.isArray(key) ? key : typeof key === "string" ? [key] : Object.keys(key); const out = {}; for (const k of keys) if (k in data) out[k] = structuredClone(data[k]); return out; },
      async set(items) { const changes = {}; for (const [k, v] of Object.entries(items)) { changes[k] = { oldValue: data[k], newValue: structuredClone(v) }; data[k] = structuredClone(v); } listeners.changed.forEach(fn => fn(changes, name)); },
      async remove(keys) { for (const k of [].concat(keys)) delete data[k]; }, async clear() { for (const k of Object.keys(data)) delete data[k]; }, async setAccessLevel() {}
    };
  }
  const event = () => ({ addListener() {}, removeListener() {} });
  const manifest = JSON.parse(load("manifest.json"));
  window.chrome = {
    runtime: {
      id: "localhost", getURL: p => base + String(p || "").replace(/^\//, ""), getManifest: () => manifest, onInstalled: event(), onStartup: event(),
      onMessage: { addListener(fn) { listeners.message.push(fn); } },
      sendMessage(message) { return new Promise(resolve => { const sender = { id: "localhost", url: location.href, frameId: 0 }; for (const fn of listeners.message) fn(message, sender, resolve); }); },
      openOptionsPage: async () => { location.href = base + "dashboard.html"; }
    },
    storage: { local: area(seed, "local"), session: area({}, "session"), onChanged: { addListener(fn) { listeners.changed.push(fn); } } },
    alarms: { async get() {}, async create() {}, async clear() {}, onAlarm: event() },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
    tabs: { async query() { return []; }, async sendMessage() {}, async create({ url }) { if (url) window.open(url, "_blank", "noopener"); return { id: 1 }; }, async update() {}, onRemoved: event(), onUpdated: event() }
  };
  // Never contact X or GitHub from the preview.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => { const url = String(typeof input === "string" ? input : input?.url || ""); return url.startsWith(location.origin) || !/^https?:/.test(url) ? realFetch(input, init) : Promise.reject(new Error("Preview is offline.")); };
  run(load("core.js")); run(load("blocking.js"));
  run(load("background.js").replace(/^import .*$/gm, ""));
})();
