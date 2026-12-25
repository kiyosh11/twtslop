const C = globalThis.SlopCore;
const $ = id => document.getElementById(id);
// The displayed version comes from the manifest, so it can never drift.
document.querySelectorAll("[data-app-version]").forEach(el => { const version = chrome.runtime.getManifest?.().version; if (version) el.textContent = `v${version}`; });
let current, blockJob;
async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "Unable to reach the extension. Reload it in chrome://extensions.");
  return response.data;
}
function since(date) {
  if (!date) return "Bundled list · ready to sync";
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date)) / 60000));
  return minutes < 1 ? "Synced just now" : minutes < 60 ? `Synced ${minutes}m ago` : minutes < 1440 ? `Synced ${Math.floor(minutes / 60)}h ago` : `Synced ${Math.floor(minutes / 1440)}d ago`;
}
function render(state) {
  current = state;
  const accounts = C.accounts(state);
  const ready = accounts.filter(a => C.eligible(a, state)).length;
  $("popup-welcome").hidden = state.settings.onboarded === true;
  $("popup-enabled").checked = state.settings.enabled;
  $("popup-status").textContent = state.settings.enabled ? "Your feed is protected" : "Filtering is paused";
  $("popup-mode").textContent = state.settings.enabled ? state.settings.mode === "hide" ? "Matching posts stay out of sight." : state.settings.mode === "highlight" ? "Matching posts stay visible, labelled." : "Matching posts collapse. Peek anytime." : "Turn on for a quieter timeline.";
  const rules = state.settings.blockedCountries || [];
  $("popup-country-enabled").checked = Boolean(state.settings.countryFiltering);
  $("popup-country-enabled").disabled = !rules.length;
  $("popup-country-detail").textContent = !rules.length ? "Choose countries" : `${rules.length} rule${rules.length === 1 ? "" : "s"} · ${state.settings.countryMode || "hide"}`;
  $("popup-auto-lookup").checked = Boolean(state.settings.countryAutoLookup);
  $("popup-auto-lookup").disabled = !state.settings.countryFiltering;
  $("popup-lookup-detail").textContent = !state.settings.countryFiltering ? "Country rules first" : state.settings.countryAutoLookup ? "On · X API" : "Off";
  const autoBlock = Boolean(state.settings.autoBlockOnSync) || state.settings.countryAction === "auto";
  $("popup-auto-block").checked = autoBlock;
  $("popup-auto-block").disabled = false;
  $("popup-auto-block-detail").textContent = autoBlock ? "On · list + country rules" : "Off · Block button on posts";
  const modes = [state.settings.mode, state.settings.countryMode || "hide", state.settings.ruleMode || "highlight"];
  const shared = modes.every(mode => mode === modes[0]) ? modes[0] : "";
  for (const button of document.querySelectorAll("[data-popup-mode]")) { const active = button.dataset.popupMode === shared; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); }
  const rulesOn = Object.values(state.settings.accountRules || {}).filter(rule => rule?.on).length;
  $("popup-rules-detail").textContent = rulesOn ? `${rulesOn} on · ${state.settings.ruleMode || "highlight"}` : "Off · new accounts, default avatars…";
  $("popup-badges").checked = state.settings.badges !== false;
  $("popup-badges").disabled = false;
  $("popup-badges-detail").textContent = state.settings.badges !== false ? "On · region, AI, list" : "Off";
  document.querySelector(".popup-protection").classList.toggle("enabled", state.settings.enabled);
  $("popup-total").textContent = accounts.length.toLocaleString();
  $("popup-ready").textContent = ready.toLocaleString();
  $("popup-allowed").textContent = state.allowlist.length.toLocaleString();
  $("popup-detected").textContent = (state.detections || []).filter(row => row.location).length.toLocaleString();
  if (state.xApi?.broken) { $("popup-error").textContent = "X changed its location API, so location checks are paused. Open any profile’s “About this account” page on X once and they resume automatically."; $("popup-error").hidden = false; }
  else if ($("popup-error").dataset.api) $("popup-error").hidden = true;
  $("popup-error").dataset.api = state.xApi?.broken ? "1" : "";
  $("popup-hidden").textContent = (state.detections || []).reduce((n,row) => n + (row.hiddenPosts || 0),0).toLocaleString();
  $("popup-notice").hidden = accounts.length > 0;
  $("popup-source-name").textContent = state.source ? state.remote.name : "Your personal list";
  $("popup-sync").textContent = state.sync.error ? "Sync needs attention" : state.source ? since(state.sync.lastSuccess) : "No GitHub source connected";
  $("popup-dot").classList.toggle("on", !!state.source && !state.sync.error);
  $("popup-sync-button").disabled = !state.source;
}
function renderCaught(caught) {
  $("popup-caught").hidden = !caught?.total;
  if (!caught?.total) return;
  $("popup-caught-total").textContent = caught.total.toLocaleString();
  const date = caught.since ? new Date(caught.since) : null;
  const when = date && !isNaN(date) ? ` since ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "";
  $("popup-caught-since").textContent = caught.locations ? `from ${caught.locations.toLocaleString()} location${caught.locations === 1 ? "" : "s"}${when}` : `by your list and rules${when}`;
  $("popup-caught-top").replaceChildren(...caught.top.map(row => {
    const item = document.createElement("div"); item.className = "popup-caught-item";
    if (/^[A-Z]{2}$/.test(row.code || "")) { const img = document.createElement("img"); img.src = `flags/${row.code.toLowerCase()}.svg`; img.alt = ""; img.width = 18; img.height = 13; item.append(img); }
    else { const dot = document.createElement("span"); dot.className = "popup-caught-globe"; dot.textContent = "◎"; item.append(dot); }
    const name = document.createElement("span"); name.textContent = row.name;
    const count = document.createElement("b"); count.textContent = row.count.toLocaleString();
    item.append(name, count); return item;
  }));
}
function renderJob(job) {
  blockJob = job;
  $("popup-queue").hidden = !job || !["running", "paused"].includes(job.status);
  if (!job) return;
  $("popup-queue-title").textContent = job.status === "paused" ? "Auto-blocking paused" : "Auto-blocking in progress";
  $("popup-queue-progress").textContent = `${job.index} of ${job.handles.length} accounts processed`;
}
function error(e) { $("popup-error").textContent = e.message; $("popup-error").hidden = false; }
function listen(id, fn) { $(id).addEventListener("click", event => { event.preventDefault(); Promise.resolve().then(fn).catch(error); }); }
$("popup-enabled").addEventListener("change", async event => {
  event.target.disabled = true;
  try { render(await send({ type: "SET_SETTINGS", settings: { enabled: event.target.checked } })); }
  catch (e) { if (current) render(current); error(e); }
  finally { event.target.disabled = false; }
});
for (const [id, key] of [["popup-country-enabled", "countryFiltering"], ["popup-auto-lookup", "countryAutoLookup"], ["popup-badges", "badges"]]) {
  $(id).addEventListener("change", async event => {
    event.target.disabled = true;
    try {
      const settings = { [key]: event.target.checked };
      if (id === "popup-country-enabled" && event.target.checked) {
        settings.enabled = true;
        settings.countryMode = "hide";
        settings.countryAutoLookup = true;
      }
      render(await send({ type: "SET_SETTINGS", settings }));
    } catch (e) {
      if (current) render(current);
      error(e);
    }
  });
}
for (const [id, apply] of [["popup-welcome-apply", true], ["popup-welcome-skip", false]]) listen(id, async () => {
  render(await send({ type: "SET_SETTINGS", settings: apply ? { ...C.RECOMMENDED_SETTINGS, onboarded: true } : { onboarded: true } }));
});
$("popup-auto-block").addEventListener("change", async event => {
  const on = event.target.checked;
  event.target.disabled = true;
  try { render(await send({ type: "SET_SETTINGS", settings: { autoBlockOnSync: on, countryAction: on ? "auto" : "prompt" } })); }
  catch (e) { if (current) render(current); error(e); }
});
for (const button of document.querySelectorAll("[data-popup-mode]")) listen(button.id || (button.id = `popup-mode-${button.dataset.popupMode}`), async () => {
  const mode = button.dataset.popupMode;
  render(await send({ type: "SET_SETTINGS", settings: { mode, countryMode: mode, ruleMode: mode } }));
});
listen("popup-rules", async () => { await chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#rules") }); window.close(); });
for (const id of ["open-dashboard", "popup-brand"]) listen(id, async () => { await chrome.runtime.openOptionsPage(); window.close(); });
for (const [id, view] of [["popup-countries", "countries"], ["popup-history", "blocks"]]) listen(id, async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html#${view}`) }); window.close();
});
listen("popup-sync-button", async () => {
  $("popup-sync-button").disabled = true; $("popup-sync-button").textContent = "↻ Syncing";
  try { render(await send({ type: "SYNC" })); }
  catch (e) { render(await send({ type: "GET_STATE" })); throw e; }
  finally { $("popup-sync-button").textContent = "↻ Sync"; $("popup-sync-button").disabled = !current?.source; }
});
listen("popup-stop-queue", async () => { renderJob(await send({ type: "CONTROL_AUTO_BLOCK", action: "stop" })); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.state?.newValue) render({ ...changes.state.newValue, detections: current?.detections || [] });
  if (area === "local" && changes.countryActivity?.newValue && current) { render({ ...current, detections: changes.countryActivity.newValue.records || [] }); send({ type: "GET_CAUGHT" }).then(renderCaught).catch(() => {}); }
  if (area === "local" && changes.blockHistory?.newValue) renderHistory(changes.blockHistory.newValue);
  if (area === "session" && changes.autoBlockJob) renderJob(changes.autoBlockJob.newValue || null);
});
function renderHistory(history) { $("popup-blocked").textContent = Object.values(history.accounts || {}).reduce((n,handles) => n + handles.length,0).toLocaleString(); }
await Promise.all([send({ type: "GET_STATE" }).then(render), send({ type: "GET_AUTO_BLOCK" }).then(renderJob), send({ type: "GET_BLOCK_HISTORY" }).then(renderHistory), send({ type: "GET_CAUGHT" }).then(renderCaught)]).catch(error);
