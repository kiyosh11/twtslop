import "./core.js";
import "./blocking.js";
const C = globalThis.SlopCore;
let mutation = Promise.resolve();
let syncFlight = null;
const serialize = fn => {
  const next = mutation.then(fn);
  mutation = next.catch(() => {});
  return next;
};
async function state() {
  const stored = (await chrome.storage.local.get("state")).state;
  const activity = (await chrome.storage.local.get("countryActivity")).countryActivity || { records: [] };
  const value = stored || C.initialState();
  return { ...value, settings: { ...C.DEFAULT_SETTINGS, ...value.settings }, detections: activity.records };
}
const blocker = globalThis.createSlopBlocker({ chrome, core: C, getState: state });
async function save(value) {
  const { detections, ...persisted } = value;
  await chrome.storage.local.set({ state: persisted });
  await chrome.action.setBadgeText({ text: value.settings.enabled ? "ON" : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#b8ed6c" });
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://www.x.com/*"] });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "FILTER_CHANGED" })));
  return value;
}
async function schedule(value) {
  if (!value.settings.autoSync || !value.source) return chrome.alarms.clear("sync");
  const alarm = await chrome.alarms.get("sync");
  const periodInMinutes = value.settings.syncHours * 60;
  if (!alarm || alarm.periodInMinutes !== periodInMinutes) await chrome.alarms.create("sync", { delayInMinutes: 1, periodInMinutes });
}
async function readJson(response) {
  if (Number(response.headers.get("content-length")) > C.MAX_BYTES) throw new Error("List exceeds the 4 MB limit.");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > C.MAX_BYTES) { await reader.cancel(); throw new Error("List exceeds the 4 MB limit."); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error("Source did not return valid JSON."); }
}
function sync() {
  if (syncFlight) return syncFlight;
  syncFlight = runSync().finally(() => { syncFlight = null; });
  return syncFlight;
}
async function runSync() {
  const initial = await state();
  if (!initial.source) throw new Error("Connect a GitHub list first.");
  const url = C.sourceUrl(initial.source);
  const attempt = new Date().toISOString();
  try {
    const response = await fetch(url, {
      headers: initial.sync.etag ? { "If-None-Match": initial.sync.etag } : {},
      credentials: "omit", redirect: "error", cache: "no-cache", signal: AbortSignal.timeout(25000)
    });
    let list;
    if (response.status !== 304) {
      if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}. Check that the file is public.`);
      list = C.parseList(await readJson(response));
    }
    const saved = await serialize(async () => {
      const current = await state();
      if (current.source !== url) throw new Error("Source changed during sync. Try again.");
      const changes = list ? C.diff(current.remote.accounts, list.accounts) : { added: 0, removed: 0 };
      if (list) current.remote = list;
      current.sync = { lastAttempt: attempt, lastSuccess: new Date().toISOString(), error: "", etag: response.headers.get("etag") || (response.status === 304 ? current.sync.etag : ""), ...changes };
      return save(current);
    });
    await blocker.reconcile().catch(console.error);
    return saved;
  } catch (error) {
    await serialize(async () => {
      const current = await state();
      if (current.source !== url) return;
      current.sync = { ...current.sync, lastAttempt: attempt, error: error.name === "TimeoutError" ? "Sync timed out. Your last saved list is still active." : error.message };
      await save(current);
    });
    throw error;
  }
}
async function review(handles) {
  if (!Array.isArray(handles) || !handles.length || handles.length > 100) throw new Error("Select between 1 and 100 accounts to review.");
  const queue = [...new Set(handles.map(C.handle))];
  // Create the tab before navigating so its queue exists when the content script starts.
  const tab = await chrome.tabs.create({ url: "about:blank" });
  await chrome.storage.session.set({ [`review:${tab.id}`]: { handles: queue, index: 0 } });
  await chrome.tabs.update(tab.id, { url: `https://x.com/${queue[0]}` });
  return { count: queue.length };
}
async function activity() { return (await chrome.storage.local.get("countryActivity")).countryActivity || { records: [] }; }
// "Posts caught" summary for the popup: totals and top locations, from local activity only.
async function caughtSummary() {
  const data = await activity(), groups = new Map();
  let total = 0;
  for (const row of data.records) {
    const count = (row.hiddenPosts || 0) + (row.collapsedPosts || 0) + (row.highlightedPosts || 0);
    if (!count) continue;
    total += count;
    const name = row.location ? (C.country(row.location)?.name || row.location) : "";
    if (!name) continue;
    const group = groups.get(name) || { name, code: row.countryCode || C.country(row.location)?.code || "", count: 0 };
    group.count += count; groups.set(name, group);
  }
  const top = [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { total, locations: top.length, since: data.caughtSince || "", top: top.slice(0, 4) };
}
async function notifyFilters() {
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://www.x.com/*"] });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "FILTER_CHANGED" })));
}
async function recordSeen(entries) {
  if (!Array.isArray(entries) || entries.length > 100) throw new Error("Invalid activity batch.");
  await serialize(async () => {
    const data = await activity(), records = new Map(data.records.map(row => [row.handle, row])), now = new Date().toISOString();
    for (const entry of entries) {
      const handle = C.handle(entry.handle);
      const row = records.get(handle) || { handle, location: "", countryCode: "", hiddenPosts: 0, collapsedPosts: 0 };
      row.lastSeen = now;
      if (entry.hidden === true) row.hiddenPosts = (row.hiddenPosts || 0) + 1;
      if (entry.collapsed === true) row.collapsedPosts = (row.collapsedPosts || 0) + 1;
      if (entry.highlighted === true) row.highlightedPosts = (row.highlightedPosts || 0) + 1;
      if (entry.hidden === true || entry.collapsed === true || entry.highlighted === true) data.caughtSince ||= now;
      records.set(handle, row);
    }
    data.records = trimRecords([...records.values()]);
    await chrome.storage.local.set({ countryActivity: data });
  });
  return true;
}
async function saveCountry(handle, message, source) {
  const location = typeof message.location === "string" ? message.location.trim().slice(0, 120) : "";
  const connectedVia = typeof message.connectedVia === "string" ? message.connectedVia.trim().slice(0, 120) : "";
  if (!location && !connectedVia) throw new Error("No Account based in or Connected via value was available.");
  const normalized = C.country(location), region = C.region(location);
  const store = C.storeCountry(connectedVia), storeRegion = store ? null : C.region(connectedVia);
  const now = new Date().toISOString();
  return serialize(async () => {
    const data = await activity(), records = new Map(data.records.map(row => [row.handle, row]));
    const previous = records.get(handle) || { handle, hiddenPosts: 0, collapsedPosts: 0 };
    const record = {
      ...previous, location, connectedVia, lookupError: "",
      countryCode: normalized?.code || "", regionCode: normalized ? "" : region?.code || "",
      connectedViaCountryCode: store?.code || "", connectedViaRegionCode: store ? "" : storeRegion?.code || "",
      inaccurate: message.inaccurate === true, connectedViaInaccurate: message.connectedViaInaccurate === true,
      observedAt: now, lastChecked: now, source, sourceUrl: `https://x.com/${handle}`
    };
    records.set(handle, record); data.records = trimRecords([...records.values()]);
    await chrome.storage.local.set({ countryActivity: data });
    return record;
  });
}
async function recordCountry(message, sender) {
  const handle = C.handle(message.handle), path = new URL(sender.url).pathname.toLowerCase().split("/")[1];
  if (path !== handle || message.field !== "account-based-in") throw new Error("Country observations must come from that account’s About this account panel.");
  const result = await saveCountry(handle, message, "x-account-based-in");
  await notifyFilters();
  await blocker.reconcile().catch(console.error);
  return result;
}
async function recordCountryApi(message, sender) {
  const handle = C.handle(message.handle);
  const claim = (await chrome.storage.session.get("countryApiClaim")).countryApiClaim;
  if (!claim || claim.token !== message.token || claim.tabId !== sender.tab?.id || claim.handle !== handle) throw new Error("This API location check is no longer active.");
  const result = await saveCountry(handle, message, "x-api-about-account");
  await chrome.storage.session.remove("countryApiClaim");
  const api = await xApi();
  if (api.broken && claim.queryId === api.aboutQueryId) await chrome.storage.local.set({ xApi: { ...api, broken: false } });
  await chrome.storage.session.set({ countryApiNextAt: Date.now() + lookupPause(message.remaining, message.resetAt) });
  await notifyFilters();
  await blocker.reconcile().catch(console.error);
  return result;
}
// Saved locations are the cache: keep them when the record store is full and
// evict accounts that were only seen first.
const RECORD_LIMIT = 8000;
function trimRecords(rows) {
  if (rows.length <= RECORD_LIMIT) return rows;
  const located = rows.filter(row => row.location || row.connectedVia), other = rows.filter(row => !(row.location || row.connectedVia));
  const room = Math.max(0, RECORD_LIMIT - located.length);
  return [...located.slice(-RECORD_LIMIT), ...other.slice(other.length - room)];
}
// Observations older than seven days stop matching rules, so refresh them lazily.
function expired(row) {
  if (!row.location && !row.connectedVia) return false;
  const age = Date.now() - new Date(row.observedAt || 0).getTime();
  return !(age >= 0 && age < 7 * 86400000);
}
// Spend X's 50-per-15-minute allowance gradually: quick while plenty is left,
// then spread the remainder over the time until X resets the limit.
function lookupPause(remaining, resetAt) {
  const left = Number(remaining), reset = Number(resetAt), now = Date.now();
  if (!Number.isFinite(left) || !Number.isFinite(reset) || reset <= now) return 5000;
  if (left <= 0) return Math.max(5000, reset - now);
  if (left > 25) return 3000;
  return Math.min(120000, Math.max(5000, (reset - now) / left));
}
const VISIBLE_WINDOW = 90000;
async function recordVisible(handles, sender) {
  if (!Array.isArray(handles) || handles.length > 100) throw new Error("Invalid visible authors.");
  const now = Date.now(), visible = (await chrome.storage.session.get("visibleAuthors")).visibleAuthors || {};
  for (const value of handles) { try { visible[C.handle(value)] = now; } catch {} }
  const fresh = Object.entries(visible).filter(([, at]) => now - at < VISIBLE_WINDOW).sort((a, b) => b[1] - a[1]).slice(0, 300);
  await chrome.storage.session.set({ visibleAuthors: Object.fromEntries(fresh) });
  if (sender?.tab?.id !== undefined) await chrome.tabs.sendMessage(sender.tab.id, { type: "COUNTRY_API_KICK" }).catch(() => {});
  return true;
}
function recentlyChecked(row) {
  if (!row.lastChecked) return false;
  const age = Date.now() - new Date(row.lastChecked).getTime();
  return age >= 0 && age < (row.lookupError ? 3600000 : 86400000);
}
function needsLocation(row, settings) {
  const sources = settings.countrySources?.length ? settings.countrySources : ["account-based-in"];
  const based = sources.includes("account-based-in") && (!(C.place(row.location) || C.country(row.countryCode) || C.region(row.regionCode)) || Boolean(row.location && row.inaccurate && !settings.countryIncludeInaccurate));
  const connected = sources.includes("connected-via") && !(C.storeCountry(row.connectedVia) || C.country(row.connectedViaCountryCode) || C.region(row.connectedViaRegionCode));
  return Boolean(based || connected);
}
// Current "About this account" query ID, learned from X's own requests.
async function xApi() {
  const stored = (await chrome.storage.local.get("xApi")).xApi;
  return { aboutQueryId: C.DEFAULT_ABOUT_QUERY, broken: false, ...stored };
}
const validQueryId = id => typeof id === "string" && /^[A-Za-z0-9_-]{10,40}$/.test(id);
async function learnQueryId(message) {
  if (!validQueryId(message.id)) throw new Error("Invalid query ID.");
  const api = await xApi();
  if (api.aboutQueryId === message.id) return false;
  await chrome.storage.local.set({ xApi: { aboutQueryId: message.id, learnedAt: new Date().toISOString(), broken: false } });
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://www.x.com/*"] });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "COUNTRY_API_KICK" })));
  return true;
}
// X answered 400/404 for the ID we used: stop calling until X shows us a new one.
async function markQueryStale(message, sender) {
  const api = await xApi();
  if (!validQueryId(message.id) || message.id !== api.aboutQueryId) return false;
  await chrome.storage.local.set({ xApi: { ...api, broken: true, brokenAt: new Date().toISOString() } });
  const claim = (await chrome.storage.session.get("countryApiClaim")).countryApiClaim;
  if (claim && claim.tabId === sender.tab?.id) await chrome.storage.session.remove("countryApiClaim");
  return true;
}
async function claimCountryApi(sender) {
  const api = await xApi();
  // While the ID looks outdated, make no calls; retry it once an hour in case
  // the failure was temporary.
  if (api.broken && Date.now() - new Date(api.brokenAt || 0).getTime() < 3600000) return null;
  if (Date.now() < ((await chrome.storage.session.get("countryApiNextAllowed")).countryApiNextAllowed || 0)) return null;
  if (Date.now() < ((await chrome.storage.session.get("countryApiNextAt")).countryApiNextAt || 0)) return null;
  const active = (await chrome.storage.session.get("countryApiClaim")).countryApiClaim;
  if (active && Date.now() - active.at < 60000) return null;
  if (active) await chrome.storage.session.remove("countryApiClaim");
  const makeClaim = async handle => {
    const claim = { handle, token: crypto.randomUUID(), tabId: sender.tab.id, at: Date.now(), queryId: api.aboutQueryId };
    await chrome.storage.session.set({ countryApiClaim: claim, countryApiNextAt: Date.now() + 5000 });
    return claim;
  };
  const manual = (await chrome.storage.session.get("countryApiManual")).countryApiManual;
  if (manual) {
    await chrome.storage.session.remove("countryApiManual");
    if (Date.now() - manual.at < 60000) return makeClaim(manual.handle);
  }
  const value = await state();
  const filterLookup = value.settings.enabled && value.settings.countryFiltering && value.settings.countryAutoLookup;
  // Region badges also need X's location, even when country filtering is off.
  const badgeLookup = value.settings.badges !== false;
  if (!filterLookup && !badgeLookup) return null;
  const wanted = row => expired(row) || (filterLookup && needsLocation(row, value.settings)) || (badgeLookup && !row.location && !row.connectedVia);
  const records = new Map((value.detections || []).map(row => [row.handle, row]));
  // Lazy: only authors on screen right now, most recently scrolled to first.
  // Accounts with a saved location are never looked up again until it expires.
  const visible = (await chrome.storage.session.get("visibleAuthors")).visibleAuthors || {};
  const onScreen = Object.entries(visible)
    .filter(([, at]) => Date.now() - at < VISIBLE_WINDOW)
    .sort((a, b) => b[1] - a[1])
    .map(([handle]) => records.get(handle) || { handle, location: "", connectedVia: "" })
    .find(row => !recentlyChecked(row) && wanted(row));
  if (onScreen) return makeClaim(onScreen.handle);
  // "Check all unknown" in the dashboard also works through accounts that are off screen.
  if (Date.now() >= ((await chrome.storage.session.get("countryCheckAllUntil")).countryCheckAllUntil || 0)) return null;
  const next = (value.detections || [])
    .filter(row => !recentlyChecked(row) && wanted(row))
    .sort((a, b) => (b.lastSeen || b.observedAt || "").localeCompare(a.lastSeen || a.observedAt || ""))[0];
  return next ? makeClaim(next.handle) : null;
}
async function queueManualCountryCheck(handle) {
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://www.x.com/*"] });
  await chrome.storage.session.set({ countryApiManual: { handle, at: Date.now() } });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "COUNTRY_API_KICK" })));
  return { handle, tabs: tabs.length };
}
async function pauseCountryApi(message) {
  const until = Number(message.until);
  if (Number.isFinite(until) && until > Date.now()) await chrome.storage.session.set({ countryApiNextAllowed: until });
  return true;
}
async function failCountryApi(message, sender) {
  const handle = C.handle(message.handle);
  const claim = (await chrome.storage.session.get("countryApiClaim")).countryApiClaim;
  if (!claim || claim.token !== message.token || claim.tabId !== sender.tab?.id || claim.handle !== handle) return null;
  await chrome.storage.session.remove("countryApiClaim");
  if (message.rateLimited === true) {
    const until = Number(message.until);
    await chrome.storage.session.set({ countryApiNextAllowed: Math.max(Date.now() + 60000, Number.isFinite(until) ? until : 0) });
    return true;
  }
  const error = String(message.error || "X API location check failed.").slice(0, 300);
  await serialize(async () => {
    const data = await activity(), records = new Map(data.records.map(row => [row.handle, row]));
    const row = records.get(handle) || { handle, location: "", connectedVia: "", hiddenPosts: 0, collapsedPosts: 0 };
    // "No such account" / "no location" is a real answer: wait a day, not an hour.
    row.lastChecked = new Date().toISOString(); row.lookupError = message.accountOnly === true ? "" : error;
    if (message.accountOnly === true) row.lookupNote = error;
    records.set(handle, row); data.records = trimRecords([...records.values()]);
    await chrome.storage.local.set({ countryActivity: data });
  });
  return true;
}
async function checkUnknownCountries() {
  let queued = 0;
  await serialize(async () => {
    const current = await state();
    if (!current.settings.blockedCountries?.length) throw new Error("Select at least one country or region first.");
    current.settings.countryFiltering = true; current.settings.countryAutoLookup = true; current.settings.enabled = true;
    const data = await activity();
    for (const row of data.records) if (needsLocation(row, current.settings)) { row.lastChecked = ""; row.lookupError = ""; }
    await chrome.storage.local.set({ countryActivity: data });
    queued = data.records.filter(row => needsLocation(row, current.settings)).length;
    await save(current);
  });
  await chrome.storage.session.set({ countryCheckAllUntil: Date.now() + 3600000 });
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://www.x.com/*"] });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "COUNTRY_API_KICK" })));
  return { queued, tabs: tabs.length };
}
// Facts for author badges: X's own location fields, list membership, and X's
// "Automated" label. Guesses (maybe-AI) are computed in the page, never stored.
async function badgeInfo(handles) {
  if (!Array.isArray(handles) || handles.length > 300) throw new Error("Invalid badge request.");
  const value = await state();
  if (value.settings.badges === false) return { enabled: false, accounts: {} };
  const wanted = new Set(handles.map(h => { try { return C.handle(h); } catch { return ""; } }).filter(Boolean));
  const records = new Map((value.detections || []).filter(row => wanted.has(row.handle)).map(row => [row.handle, row]));
  const listed = new Map(C.accounts(value).filter(a => a.source !== "country" && wanted.has(a.handle)).map(a => [a.handle, a.category]));
  const allowlist = new Set(value.allowlist || []);
  const accounts = {};
  for (const handle of wanted) {
    const row = records.get(handle), category = listed.get(handle) || "", allowed = allowlist.has(handle);
    if (!row && !category && !allowed) continue;
    const store = row?.connectedVia ? C.storeCountry(row.connectedVia) : null;
    accounts[handle] = {
      location: row?.location || "", countryCode: row?.countryCode || "", inaccurate: row?.inaccurate === true,
      connectedVia: row?.connectedVia || "", connectedViaCountry: store?.name || "", connectedViaCountryCode: store?.code || "",
      automated: row?.automated === true, category, allowed
    };
  }
  return { enabled: true, accounts };
}
async function recordAutomated(message, sender) {
  const handle = C.handle(message.handle);
  if (new URL(sender.url).pathname.toLowerCase().split("/")[1] !== handle) throw new Error("The Automated label must be read from that account’s profile.");
  const automated = message.automated === true;
  await serialize(async () => {
    const data = await activity(), records = new Map(data.records.map(row => [row.handle, row]));
    const row = records.get(handle) || { handle, location: "", connectedVia: "", hiddenPosts: 0, collapsedPosts: 0 };
    if (row.automated === automated) return;
    row.automated = automated;
    records.set(handle, row); data.records = trimRecords([...records.values()]);
    await chrome.storage.local.set({ countryActivity: data });
  });
  return true;
}
// Flag SVGs bundled in flags/ (flag-icons, MIT), served to page scripts as text
// so x.com never needs access to extension URLs.
const flagCache = new Map();
async function flagSvgs(codes) {
  if (!Array.isArray(codes) || codes.length > 50) throw new Error("Invalid flag request.");
  const known = new Set(C.COUNTRIES.map(country => country.code)), result = {};
  for (const raw of codes) {
    const code = String(raw).toUpperCase();
    if (!known.has(code)) continue;
    if (!flagCache.has(code)) {
      try { const response = await fetch(chrome.runtime.getURL(`flags/${code.toLowerCase()}.svg`)); flagCache.set(code, response.ok ? (await response.text()).slice(0, 200000) : ""); }
      catch { flagCache.set(code, ""); }
    }
    result[code] = flagCache.get(code);
  }
  return result;
}
async function recordManualBlock(message, sender) {
  const handle = C.handle(message.handle);
  if (new URL(sender.url).pathname.toLowerCase().replace(/\/$/, "") !== `/${handle}`) throw new Error("Block verification must come from the account’s profile.");
  return blocker.recordManual(handle, C.handle(message.owner));
}
async function handleMessage(message, sender) {
  let source;
  try { source = new URL(sender.url); } catch { throw new Error("Unauthorized request."); }
  const extension = new URL(chrome.runtime.getURL(""));
  const ownSender = !sender.id || sender.id === extension.hostname;
  const topFrame = sender.frameId === undefined || sender.frameId === 0;
  // Options pages opened as tabs legitimately include sender.tab. Compare the URL's
  // scheme, host, and path, allowing query strings/fragments without trusting them.
  const uiPaths = ["dashboard.html", "popup.html"].map(page => new URL(chrome.runtime.getURL(page)).pathname);
  const isUI = ownSender && topFrame && source.protocol === extension.protocol && source.host === extension.host && uiPaths.includes(source.pathname);
  const isX = Boolean(ownSender && topFrame && sender.tab && source.protocol === "https:" && ["x.com", "www.x.com"].includes(source.hostname));
  if (!isUI && !isX) throw new Error("Unauthorized request.");
  if (!message || typeof message.type !== "string") throw new Error("Invalid request.");
  if (message.type === "AUTO_BLOCK_CLAIM" && isX) return blocker.claim(sender);
  if (message.type === "AUTO_BLOCK_STEP" && isX) return blocker.step(message, sender);
  if (message.type === "AUTO_BLOCK_RESULT" && isX) return blocker.report(message, sender);
  if (message.type === "AUTO_BLOCK_NEXT" && isX) return blocker.next(message, sender);
  if (message.type === "AUTO_BLOCK_PAUSE" && isX) return blocker.pauseFromTab(message, sender);
  if (message.type === "SEEN_ACCOUNTS" && isX) return recordSeen(message.accounts);
  if (message.type === "COUNTRY_OBSERVED" && isX) return recordCountry(message, sender);
  if (message.type === "COUNTRY_API_CLAIM" && isX) return claimCountryApi(sender);
  if (message.type === "COUNTRY_API_OBSERVED" && isX) return recordCountryApi(message, sender);
  if (message.type === "COUNTRY_API_FAILED" && isX) return failCountryApi(message, sender);
  if (message.type === "COUNTRY_API_PAUSE" && isX) return pauseCountryApi(message);
  if (message.type === "API_QUERY_ID_LEARNED" && isX) return learnQueryId(message);
  if (message.type === "API_QUERY_STALE" && isX) return markQueryStale(message, sender);
  if (message.type === "START_COUNTRY_BLOCK" && isX) {
    const value = await state(), account = C.accounts(value).find(a => a.handle === C.handle(message.handle));
    if (!account?.countryMatched || !C.eligible(account, value)) throw new Error("This account no longer matches your country rules.");
    return blocker.enqueue([account.handle]);
  }
  // One-click block from a filtered post: list or country matches only.
  if (message.type === "BLOCK_MATCH" && isX) {
    const value = await state(), account = C.accounts(value).find(a => a.handle === C.handle(message.handle));
    if (!account || !C.eligible(account, value)) throw new Error("This account no longer matches your rules.");
    return blocker.enqueue([account.handle]);
  }
  if (message.type === "RECORD_MANUAL_BLOCK" && isX) return recordManualBlock(message, sender);
  if (message.type === "GET_BADGES" && isX) return badgeInfo(message.handles);
  if (message.type === "GET_FLAGS" && isX) return flagSvgs(message.codes);
  if (message.type === "GET_CAUGHT" && isUI) return caughtSummary();
  if (message.type === "VISIBLE_AUTHORS" && isX) return recordVisible(message.handles, sender);
  if (message.type === "BADGE_AUTOMATED" && isX) return recordAutomated(message, sender);
  if (message.type === "GET_FILTER") {
    const current = await state();
    return { enabled: current.settings.enabled, mode: current.settings.mode, countryMode: current.settings.countryMode, ruleMode: current.settings.ruleMode || "highlight", accountRules: current.settings.accountRules || C.DEFAULT_ACCOUNT_RULES, allowlist: [...(current.allowlist || [])], handles: C.filterHandles(current), countryAction: current.settings.countryAction, autoBlockHandles: C.automaticHandles(current), countryMatches: C.accounts(current).filter(a => a.countryMatched && !a.allowed).map(a => ({ handle: a.handle, location: a.countryLocation, connectedVia: a.connectedVia || "" })) };
  }
  if (message.type === "GET_REVIEW" && isX) return (await chrome.storage.session.get(`review:${sender.tab.id}`))[`review:${sender.tab.id}`] || null;
  if (message.type === "NEXT_REVIEW" && isX) {
    const key = `review:${sender.tab.id}`;
    const job = (await chrome.storage.session.get(key))[key];
    if (!job) return null;
    job.index++;
    if (job.index >= job.handles.length) { await chrome.storage.session.remove(key); return { done: true }; }
    await chrome.storage.session.set({ [key]: job });
    await chrome.tabs.update(sender.tab.id, { url: `https://x.com/${job.handles[job.index]}` });
    return { done: false };
  }
  if (message.type === "END_REVIEW" && isX) { await chrome.storage.session.remove(`review:${sender.tab.id}`); return true; }
  if (message.type === "ALLOW" && (isX || isUI)) return serialize(async () => {
    const current = await state(), handle = C.handle(message.handle);
    const allowed = new Set(current.allowlist);
    message.allowed === false ? allowed.delete(handle) : allowed.add(handle);
    current.allowlist = [...allowed];
    return save(current);
  });
  if (!isUI) throw new Error("This action is only available in the extension.");
  if (message.type === "GET_STATE") return { ...(await state()), xApi: await xApi(), countryApiPausedUntil: (await chrome.storage.session.get("countryApiNextAllowed")).countryApiNextAllowed || 0 };
  if (message.type === "GET_FEED_DIAGNOSTICS") {
    const tabs = await chrome.tabs.query({ url: ["https://x.com/*","https://www.x.com/*"] });
    const expectedVersion = chrome.runtime.getManifest?.().version;
    return Promise.all(tabs.map(async tab => {
      try {
        const report = await chrome.tabs.sendMessage(tab.id, {type:"GET_FILTER_DIAGNOSTICS"}, {frameId:0});
        if (!report?.version || (expectedVersion && report.version !== expectedVersion)) throw new Error("Stale content script");
        return {tabId:tab.id,...report};
      } catch {
        return {tabId:tab.id, error:"Slop Shield is missing or out of date on this tab. Refresh the X page."};
      }
    }));
  }
  if (message.type === "GET_BLOCK_HISTORY") return (await chrome.storage.local.get("blockHistory")).blockHistory || { owner: "", accounts: {}, details: [] };
  if (message.type === "CHECK_COUNTRY") return queueManualCountryCheck(C.handle(message.handle));
  if (message.type === "CHECK_UNKNOWN_COUNTRIES") return checkUnknownCountries();
  if (message.type === "STOP_COUNTRY_LOOKUPS") {
    await serialize(async () => { const value = await state(); value.settings.countryAutoLookup = false; await save(value); });
    for (const key of ["countryPending", "countryLookup", "countryApiClaim", "countryApiManual", "countryApiNextAllowed", "countryApiNextAt", "countryCheckAllUntil"]) await chrome.storage.session.remove(key);
    return true;
  }
  if (message.type === "PREPARE_PR") {
    const history = (await chrome.storage.local.get("blockHistory")).blockHistory || { accounts: {} };
    const known = new Set(Object.values(history.accounts).flat());
    if (!Array.isArray(message.entries) || message.entries.some(entry => !known.has(C.handle(entry.handle)))) throw new Error("Choose accounts from your recorded block history.");
    // Propose additions to whichever GitHub list is connected (the default list if none).
    const source = (await state()).source || C.DEFAULT_SOURCE;
    const response = await fetch(source, { credentials: "omit", redirect: "error", cache: "no-cache", signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`Could not read the current GitHub list (HTTP ${response.status}).`);
    return C.contribution(await readJson(response), message.entries, message.notes, source);
  }
  if (message.type === "SYNC") return sync();
  if (message.type === "REVIEW") return review(message.handles);
  if (message.type === "GET_AUTO_BLOCK") return blocker.status();
  if (message.type === "START_AUTO_BLOCK") return blocker.start(message.handles);
  if (message.type === "CONTROL_AUTO_BLOCK") {
    const job = await blocker.control(message.action);
    if (message.action === "stop") await serialize(async () => {
      const current = await state(); current.settings.autoBlockOnSync = false; current.settings.countryAction = "prompt"; await save(current);
    });
    return job;
  }
  return serialize(async () => {
    const current = await state();
    switch (message.type) {
      case "SET_SETTINGS": current.settings = C.settings(message.settings, current.settings); break;
      case "SET_SOURCE": {
        const source = C.sourceUrl(message.url);
        if (source !== current.source) {
          current.source = source;
          current.remote = { name: "Waiting for first sync", accounts: [] };
          current.sync = C.initialState().sync;
        }
        break;
      }
      case "DISCONNECT": current.source = ""; current.remote = { name: "No list connected", accounts: [] }; current.sync = C.initialState().sync; break;
      case "IMPORT": {
        const list = C.parseList(message.data);
        const merged = new Map(current.local.map(a => [a.handle, a]));
        for (const account of list.accounts) merged.set(account.handle, account);
        if (merged.size > C.MAX_ACCOUNTS) throw new Error("Personal list limit reached.");
        current.local = [...merged.values()];
        break;
      }
      case "REMOVE_LOCAL": current.local = current.local.filter(a => a.handle !== C.handle(message.handle)); break;
      case "CLEAR_LOCAL": current.local = []; break;
      default: throw new Error("Unknown action.");
    }
    await save(current);
    await schedule(current);
    await blocker.reconcile(message.type === "SET_SETTINGS" && (message.settings?.autoBlockOnSync === true || message.settings?.countryAction === "auto"));
    return current;
  });
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handleMessage(message, sender).then(data => respond({ ok: true, data }), error => respond({ ok: false, error: error.message }));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "sync") sync().catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove(`review:${tabId}`).catch(() => {});
  blocker.tabClosed(tabId).catch(() => {});
});
async function initialize() {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const current = await state();
  if (!(await chrome.storage.local.get("state")).state) await save(current);
  await schedule(current);
  await chrome.action.setBadgeText({ text: current.settings.enabled ? "ON" : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#b8ed6c" });
}
chrome.runtime.onInstalled.addListener(() => initialize().catch(console.error));
chrome.runtime.onStartup.addListener(() => initialize().catch(console.error));
initialize().catch(console.error);
