const C = globalThis.SlopCore;
const $ = id => document.getElementById(id);
// The displayed version comes from the manifest, so it can never drift.
document.querySelectorAll("[data-app-version]").forEach(el => { const version = chrome.runtime.getManifest?.().version; if (version) el.textContent = `v${version}`; });
const labels = { "ai-slop": "AI slop", "engagement-bait": "Engagement bait", spam: "Spam", other: "Other" };
let state = C.initialState(), sourceFilter = "all", page = 1, toastTimer, blockJob = null;
const selected = new Set();
const PAGE_SIZE = 15;
async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "Unable to reach the extension. Reload this page.");
  return response.data;
}
function toast(message, error = false) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").classList.toggle("error", error);
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, error ? 9000 : 5000);
}
function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function button(text, action, className = "") {
  const element = node("button", className, text); element.type = "button";
  element.addEventListener("click", async () => {
    element.disabled = true;
    try { await action(); } catch (error) { toast(error.message, true); }
    finally { element.disabled = false; }
  });
  return element;
}
function relative(date) {
  if (!date) return "Not yet";
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date)) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}
function ready(account) { return C.eligible(account, state); }
function view(name) {
  for (const element of document.querySelectorAll(".view")) element.hidden = element.id !== `view-${name}`;
  for (const element of document.querySelectorAll(".nav-item")) { element.classList.toggle("active", element.dataset.view === name); element.setAttribute("aria-current", element.dataset.view === name ? "page" : "false"); }
  const titles = { accounts: "Account library", sources: "Sources & sync", allowlist: "Allowlist", settings: "Preferences", countries: "Countries & activity", rules: "Account rules", blocks: "Block history" };
  $("breadcrumb").replaceChildren(document.createTextNode("Workspace "), node("span", "", "/"), document.createTextNode(` ${titles[name]}`));
}
async function update(message, notification) {
  state = await send(message); render();
  if (notification) toast(notification);
}
function render() {
  const accounts = C.accounts(state);
  const valid = new Set(accounts.map(a => a.handle));
  for (const handle of selected) if (!valid.has(handle)) selected.delete(handle);
  $("enabled").checked = state.settings.enabled;
  $("protection-label").textContent = state.settings.enabled ? "Feed filtering is on" : "Filtering paused";
  $("protection-dot").classList.toggle("on", state.settings.enabled);
  $("stat-total").textContent = accounts.length.toLocaleString();
  $("stat-filtered").textContent = accounts.filter(ready).length.toLocaleString();
  $("stat-allowed").textContent = state.allowlist.length.toLocaleString();
  $("stat-sync").textContent = relative(state.sync.lastSuccess);
  $("stat-sync-detail").textContent = state.sync.error ? "Sync needs attention" : state.source ? state.settings.autoSync ? `Checking every ${state.settings.syncHours} hours` : "Automatic sync is off" : "Connect a GitHub list to begin";
  $("nav-count").textContent = accounts.length.toLocaleString();
  $("library-count").textContent = accounts.length.toLocaleString();
  $("source-dot").classList.toggle("connected", !!state.source && !state.sync.error);
  $("source-name").textContent = state.remote.name;
  $("source-count").textContent = state.remote.accounts.length.toLocaleString();
  $("source-success").textContent = state.sync.lastSuccess ? new Date(state.sync.lastSuccess).toLocaleString() : "Never";
  $("source-changes").textContent = `+${state.sync.added} added / −${state.sync.removed} removed`;
  $("source-schedule").textContent = state.settings.autoSync ? `Every ${state.settings.syncHours} hour${state.settings.syncHours === 1 ? "" : "s"}` : "Manual only";
  if (document.activeElement !== $("source-url")) $("source-url").value = state.source;
  $("sync-button").disabled = !state.source;
  $("disconnect-button").disabled = !state.source;
  $("sync-error").textContent = state.sync.error;
  $("sync-error").hidden = !state.sync.error;
  $("auto-sync").checked = state.settings.autoSync;
  $("auto-block-sync").checked = Boolean(state.settings.autoBlockOnSync);
  $("sync-hours").value = String(state.settings.syncHours);
  $("sync-hours").disabled = !state.settings.autoSync;
  $("clear-local").disabled = !state.local.length;
  for (const input of document.querySelectorAll('input[name="mode"]')) input.checked = input.value === state.settings.mode;
  for (const input of document.querySelectorAll("[data-category-setting]")) input.checked = state.settings.categories.includes(input.value);
  renderAccounts(accounts); renderAllowlist(); renderBlockJob();
}
function renderBlockJob() {
  $("auto-block-panel").hidden = !blockJob;
  const active = blockJob && ["running", "paused"].includes(blockJob.status);
  $("auto-block-list").disabled = !!active || !C.accounts(state).some(ready);
  $("auto-block-selected").disabled = !!active || selected.size > 1000;
  if (!blockJob) return;
  const counts = { blocked: 0, "already-blocked": 0, skipped: 0 };
  for (const result of blockJob.results) counts[result.result]++;
  $("auto-block-title").textContent = `${blockJob.status[0].toUpperCase()}${blockJob.status.slice(1)}${blockJob.owner ? ` · @${blockJob.owner}` : ""}`;
  $("auto-block-progress").textContent = `${blockJob.index} / ${blockJob.handles.length} processed · ${counts.blocked} blocked · ${counts["already-blocked"]} already blocked · ${counts.skipped} skipped`;
  $("auto-block-message").textContent = blockJob.message;
  $("pause-auto-block").hidden = blockJob.status !== "running";
  $("resume-auto-block").hidden = blockJob.status !== "paused";
  $("stop-auto-block").hidden = !active;
}
async function refreshBlockJob() { blockJob = await send({ type: "GET_AUTO_BLOCK" }); renderBlockJob(); }
function filteredAccounts(accounts = C.accounts(state)) {
  const query = $("search").value.trim().toLowerCase().replace(/^@/, "");
  const category = $("category-filter").value, status = $("status-filter").value;
  return accounts.filter(a => (sourceFilter === "all" || a.source === sourceFilter) && (category === "all" || a.category === category) && (status === "all" || (status === "allowed" ? a.allowed : ready(a))) && (!query || `${a.handle} ${a.name} ${a.reason}`.toLowerCase().includes(query))).sort((a, b) => a.handle.localeCompare(b.handle));
}
function renderAccounts(accounts = C.accounts(state)) {
  const filtered = filteredAccounts(accounts);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  page = Math.min(page, pages);
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  $("account-rows").replaceChildren(...visible.map(account => {
    const row = node("tr");
    const checkCell = node("td", "check-cell"), check = node("input"); check.type = "checkbox"; check.checked = selected.has(account.handle); check.setAttribute("aria-label", `Select @${account.handle}`);
    check.addEventListener("change", () => { check.checked ? selected.add(account.handle) : selected.delete(account.handle); renderAccounts(); }); checkCell.append(check);
    const accountCell = node("td"), accountWrapper = node("div", "account-cell"), avatar = node("div", "avatar", account.handle.slice(0,2).toUpperCase()); avatar.setAttribute("aria-hidden", "true");
    const accountText = node("div", "account-text");
    const link = node("a", "", `@${account.handle}`); link.href = `https://x.com/${account.handle}`; link.target = "_blank"; link.rel = "noreferrer"; link.title = account.name || account.handle;
    const reason = node("small", "", account.reason || account.name || "No reason supplied"); reason.title = account.reason || account.name;
    accountText.append(link, reason); accountWrapper.append(avatar, accountText); accountCell.append(accountWrapper);
    const categoryCell = node("td"); categoryCell.append(node("span", `badge ${account.category}`, labels[account.category]));
    const sourceCell = node("td"); sourceCell.append(node("span", "source-label", account.source === "github" ? "⑂ GitHub" : account.source === "country" ? "◎ Country rule" : "◇ Personal"));
    const statusCell = node("td"); statusCell.append(node("span", `status-label${account.allowed ? " allowed" : !ready(account) ? " excluded" : ""}`, account.allowed ? "Allowlisted" : ready(account) ? "In filter" : "Category off"));
    const actionsCell = node("td"), actions = node("div", "row-actions");
    const allow = button(account.allowed ? "↶" : "♡", () => update({ type: "ALLOW", handle: account.handle, allowed: !account.allowed }, account.allowed ? "Exception removed." : `@${account.handle} added to your allowlist.`), "mini"); allow.title = account.allowed ? "Remove allowlist exception" : "Always allow this account"; allow.setAttribute("aria-label", `${allow.title}: @${account.handle}`);
    actions.append(allow, button("Block on X ↗", () => startReview([account.handle])));
    if (account.source === "personal") {
      const remove = button("×", () => update({ type: "REMOVE_LOCAL", handle: account.handle }, "Removed from your personal list."), "mini"); remove.title = "Remove from personal list"; remove.setAttribute("aria-label", `Remove @${account.handle} from personal list`); actions.append(remove);
    }
    actionsCell.append(actions); row.append(checkCell, accountCell, categoryCell, sourceCell, statusCell, actionsCell); return row;
  }));
  const all = $("select-all"); all.checked = visible.length > 0 && visible.every(a => selected.has(a.handle)); all.indeterminate = !all.checked && visible.some(a => selected.has(a.handle)); all.disabled = !visible.length;
  $("empty-state").hidden = filtered.length > 0;
  $("empty-title").textContent = accounts.length ? "No matching accounts." : "A quieter feed starts here.";
  $("empty-description").textContent = accounts.length ? "Try a different search or filter to find what you’re looking for." : "Connect a GitHub JSON list, import a file, or try the fictional example list.";
  $("connect-shortcut").hidden = accounts.length > 0; $("load-example").hidden = accounts.length > 0;
  $("table-summary").textContent = filtered.length ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString()} accounts` : "0 accounts";
  $("page-label").textContent = `${page} / ${pages}`;
  $("previous-page").disabled = page === 1; $("next-page").disabled = page === pages;
  $("selection-bar").hidden = selected.size === 0;
  $("selection-count").textContent = `${selected.size} account${selected.size === 1 ? "" : "s"} selected`;
  $("review-selected").disabled = selected.size > 100;
  renderBlockJob();
}
function renderAllowlist() {
  $("allowlist-rows").replaceChildren(...(state.allowlist.length ? [...state.allowlist].sort().map(handle => {
    const row = node("div", "allow-row");
    row.append(node("span", "", `@${handle}`), button("Remove exception", () => update({ type: "ALLOW", handle, allowed: false }, "Exception removed."), "button small")); return row;
  }) : [node("p", "allow-empty", "No exceptions yet. Accounts you allow will always remain visible.")]));
}
function confirm(title, description, action = "Continue") {
  $("confirm-title").textContent = title; $("confirm-description").textContent = description; $("confirm-action").textContent = action;
  $("confirm-dialog").returnValue = "cancel";
  $("confirm-dialog").showModal();
  return new Promise(resolve => { $("confirm-dialog").addEventListener("close", () => resolve($("confirm-dialog").returnValue === "confirm"), { once: true }); });
}
async function startReview(handles) {
  if (!await confirm(`Review ${handles.length === 1 ? `@${handles[0]}` : `${handles.length} accounts`} on X?`, "A new X tab will guide you through the selected profiles. Choose ‘Open block dialog’ and confirm each block in X. Skip any account you want to keep.", "Open review ↗")) return;
  await send({ type: "REVIEW", handles }); toast("Review opened in X. Confirm each block there.");
}
async function startAutoBlock(handles) {
  const candidates = new Set(handles || C.accounts(state).map(a => a.handle));
  const queue = C.accounts(state).filter(a => candidates.has(a.handle) && ready(a)).map(a => a.handle);
  if (!queue.length) throw new Error("No eligible accounts. Check your allowlist and selected categories.");
  if (queue.length > 1000) throw new Error("Select up to 1,000 accounts per auto-block batch.");
  if (!await confirm(`Auto-block ${queue.length} account${queue.length === 1 ? "" : "s"} on X?`, "The extension will open an X tab and automatically confirm each block using your signed-in account. Allowlisted accounts are skipped. Keep the tab open; pause or stop from this dashboard. Blocks remain on X until you unblock them there.", "Start auto-blocking ↗")) return;
  blockJob = await send({ type: "START_AUTO_BLOCK", handles: queue }); renderBlockJob();
  toast("Auto-blocking started in X. Pause or stop the queue here.");
}
async function performSync() {
  const button = $("sync-button"); button.disabled = true; button.textContent = "↻ Syncing…";
  try { await update({ type: "SYNC" }, "GitHub list is up to date."); }
  catch (error) { state = await send({ type: "GET_STATE" }); render(); throw error; }
  finally { button.textContent = "↻ Sync now"; button.disabled = !state.source; }
}
function listen(id, event, fn) {
  $(id).addEventListener(event, e => { if (event === "submit") e.preventDefault(); Promise.resolve().then(() => fn(e)).catch(error => toast(error.message, true)); });
}
for (const nav of document.querySelectorAll("[data-view]")) nav.addEventListener("click", () => view(nav.dataset.view));
for (const tab of document.querySelectorAll("[data-source]")) tab.addEventListener("click", () => { sourceFilter = tab.dataset.source; page = 1; for (const other of document.querySelectorAll("[data-source]")) { other.classList.toggle("active", other === tab); other.setAttribute("aria-pressed", String(other === tab)); } renderAccounts(); });
for (const id of ["search", "category-filter", "status-filter"]) listen(id, id === "search" ? "input" : "change", () => { page = 1; renderAccounts(); });
listen("enabled", "change", async () => { try { await update({ type: "SET_SETTINGS", settings: { enabled: $("enabled").checked } }); } catch (error) { render(); throw error; } });
listen("select-all", "change", () => { const visible = filteredAccounts().slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE); for (const a of visible) $("select-all").checked ? selected.add(a.handle) : selected.delete(a.handle); renderAccounts(); });
listen("previous-page", "click", () => { page--; renderAccounts(); }); listen("next-page", "click", () => { page++; renderAccounts(); });
listen("clear-selection", "click", () => { selected.clear(); renderAccounts(); }); listen("review-selected", "click", () => startReview([...selected]));
listen("auto-block-list", "click", () => startAutoBlock());
listen("auto-block-selected", "click", () => startAutoBlock([...selected]));
for (const action of ["pause", "resume", "stop"]) listen(`${action}-auto-block`, "click", async () => { blockJob = await send({ type: "CONTROL_AUTO_BLOCK", action }); renderBlockJob(); });
listen("auto-block-sync", "change", async () => {
  const enabled = $("auto-block-sync").checked;
  if (enabled && !await confirm("Enable automatic blocking after updates?", "This will block eligible accounts now and after future list updates, including personal additions, without asking for each block. It opens an X tab, skips your allowlist, and remembers verified blocks. You can pause or stop from the account library.", "Enable auto-blocking")) { render(); return; }
  try { await update({ type: "SET_SETTINGS", settings: { autoBlockOnSync: enabled } }, enabled ? "Automatic blocking enabled." : "Automatic blocking after updates disabled."); await refreshBlockJob(); }
  catch (error) { render(); throw error; }
});
listen("connect-shortcut", "click", () => { view("sources"); $("source-url").focus(); });
listen("load-example", "click", async () => {
  if (!await confirm("Load the example list?", "This adds 8 fictional demo entries to your personal list. They illustrate the format; replace them with accounts you have reviewed. Filtering stays at your current setting.", "Load example")) return;
  const data = await (await fetch("examples/accounts.json")).json();
  await update({ type: "IMPORT", data }, "Example list loaded. These are fictional demo entries.");
});
listen("add-button", "click", () => { $("add-form").reset(); $("add-dialog").showModal(); $("add-handle").focus(); });
listen("close-dialog", "click", () => $("add-dialog").close());
listen("add-form", "submit", async event => {
  event.preventDefault();
  const handle = C.handle($("add-handle").value);
  await update({ type: "IMPORT", data: [{ handle, category: $("add-category").value, reason: $("add-reason").value }] }, `@${handle} added to your personal list.`);
  $("add-dialog").close();
});
listen("import-button", "click", () => $("import-file").click());
listen("import-file", "change", async () => {
  const file = $("import-file").files[0]; if (!file) return;
  try {
    if (file.size > C.MAX_BYTES) throw new Error("Files must be smaller than 4 MB.");
    let data; try { data = JSON.parse(await file.text()); } catch { throw new Error("This file is not valid JSON."); }
    const parsed = C.parseList(data);
    if (!await confirm(`Import ${parsed.accounts.length.toLocaleString()} accounts?`, "Accounts will be merged into your personal list. Entries with the same handle will be updated. Your allowlist and filtering settings stay the same.", "Import list")) return;
    await update({ type: "IMPORT", data }, `Imported ${parsed.accounts.length.toLocaleString()} accounts.`);
  } finally { $("import-file").value = ""; }
});
listen("export-button", "click", () => {
  const data = { version: 1, name: "My Slop Shield list", description: "Exported account library. Allowlist exceptions and settings are not included.", accounts: C.accounts(state).map(({ handle, name, category, reason }) => ({ handle, name, category, reason })) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
  const link = node("a"); link.href = url; link.download = "slop-shield-accounts.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast("Account list exported. Exceptions are stored separately.");
});
listen("source-form", "submit", async event => {
  event.preventDefault();
  const source = C.sourceUrl($("source-url").value);
  if (state.source && state.source !== source && !await confirm("Replace your GitHub source?", "Your cached GitHub list will be cleared and replaced on successful sync. Personal accounts and allowlist exceptions are kept.", "Replace & sync")) return;
  const submit = $("source-form").querySelector('button[type="submit"]'); submit.disabled = true;
  try { await update({ type: "SET_SOURCE", url: source }); await performSync(); }
  finally { submit.disabled = false; }
});
listen("sync-button", "click", performSync);
listen("disconnect-button", "click", async () => { if (await confirm("Disconnect this list?", "The cached GitHub accounts will be removed from your library. Your personal list and allowlist are kept.", "Disconnect")) await update({ type: "DISCONNECT" }, "GitHub list disconnected."); });
listen("apply-recommended", "click", async () => {
  if (!await confirm("Apply recommended settings?", "Filtering on, listed accounts’ posts collapse, author badges on, and the list syncs daily. Auto-block stays off and your country rules, allowlist and lists are not changed.")) return;
  await update({ type: "SET_SETTINGS", settings: { ...C.RECOMMENDED_SETTINGS, onboarded: true } }, "Recommended settings applied.");
});
listen("allow-form", "submit", async event => { event.preventDefault(); const handle = C.handle($("allow-handle").value); await update({ type: "ALLOW", handle, allowed: true }, `@${handle} is always allowed.`); $("allow-handle").value = ""; });
for (const input of document.querySelectorAll('input[name="mode"]')) input.addEventListener("change", () => update({ type: "SET_SETTINGS", settings: { mode: input.value } }, "Feed behavior updated.").catch(error => { render(); toast(error.message, true); }));
for (const category of C.CATEGORIES) {
  const label = node("label"), input = node("input"); input.type = "checkbox"; input.value = category; input.dataset.categorySetting = "";
  label.append(input, document.createTextNode(labels[category])); $("category-settings").append(label);
  input.addEventListener("change", () => update({ type: "SET_SETTINGS", settings: { categories: [...document.querySelectorAll("[data-category-setting]:checked")].map(x => x.value) } }).catch(error => { render(); toast(error.message, true); }));
}
listen("auto-sync", "change", () => update({ type: "SET_SETTINGS", settings: { autoSync: $("auto-sync").checked } }, "Sync preference updated."));
listen("sync-hours", "change", () => update({ type: "SET_SETTINGS", settings: { syncHours: Number($("sync-hours").value) } }, "Sync schedule updated."));
listen("clear-local", "click", async () => { if (await confirm("Clear your personal list?", `Remove ${state.local.length.toLocaleString()} manually added and imported accounts? GitHub accounts and allowlist exceptions are kept.`, "Clear personal list")) { selected.clear(); await update({ type: "CLEAR_LOCAL" }, "Personal list cleared."); } });
document.addEventListener("keydown", event => { if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) && !document.querySelector("dialog[open]")) { event.preventDefault(); view("accounts"); $("search").focus(); } });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.state?.newValue) { state = { ...changes.state.newValue, detections: state.detections || [] }; render(); }
  if (area === "local" && changes.countryActivity?.newValue) { state.detections = changes.countryActivity.newValue.records || []; render(); }
  if (area === "session" && changes.autoBlockJob) { blockJob = changes.autoBlockJob.newValue || null; renderBlockJob(); }
});
state = await send({ type: "GET_STATE" }).catch(error => { toast(error.message, true); return state; });
render();
const initialView = location.hash.slice(1);
if (["accounts", "sources", "allowlist", "settings", "countries", "rules", "blocks"].includes(initialView)) view(initialView);
await refreshBlockJob().catch(error => toast(error.message, true));
