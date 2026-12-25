const C = globalThis.SlopCore, $ = id => document.getElementById(id), PAGE = 25;
let state = C.initialState(), history = { accounts: {}, details: [] }, dirty = false, activityPage = 1, blockPage = 1, timer;
const countries = new Set(), activitySelection = new Set(), blockSelection = new Set();
function node(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
async function send(message) { const r = await chrome.runtime.sendMessage(message); if (!r?.ok) throw new Error(r?.error || "Extension unavailable."); return r.data; }
function notice(text, error = false) { clearTimeout(timer); $("toast").textContent = text; $("toast").classList.toggle("error", error); $("toast").hidden = false; timer = setTimeout(() => $("toast").hidden = true, error ? 9000 : 5000); }
function on(id, event, fn) { $(id).addEventListener(event, e => { if (event === "submit") e.preventDefault(); Promise.resolve().then(() => fn(e)).catch(error => notice(error.message, true)); }); }
function button(text, fn) { const n = node("button", text, "button small"); n.type = "button"; n.addEventListener("click", async () => { n.disabled = true; try { await fn(); } catch (e) { notice(e.message, true); } finally { n.disabled = false; } }); return n; }
function profile(handle, text = `@${handle}`) { const n = node("a", text, "text-link"); n.href = `https://x.com/${handle}`; n.target = "_blank"; n.rel = "noopener noreferrer"; return n; }
function confirm(title, copy) { $("country-confirm-title").textContent = title; $("country-confirm-copy").textContent = copy; const d = $("country-confirm-dialog"); d.returnValue = "cancel"; d.showModal(); return new Promise(resolve => d.addEventListener("close", () => resolve(d.returnValue === "confirm"), { once: true })); }
function choices() {
  const query = $("country-search").value.toLowerCase().trim();
  $("country-picker").replaceChildren(...C.LOCATIONS.filter(c => `${c.name} ${c.code} ${(c.aliases||[]).join(" ")}`.toLowerCase().includes(query)).map(c => {
    const label = node("label"), check = node("input"); check.type = "checkbox"; check.value = c.code; check.checked = countries.has(c.code);
    check.addEventListener("change", () => { dirty = true; check.checked ? countries.add(c.code) : countries.delete(c.code); summary(); }); label.append(check, document.createTextNode(c.name));
    if(c.kind==="region"){label.classList.add("region-choice");label.append(node("small","REGION"));label.title=`Matches this X region label and included countries: ${c.members.map(code=>C.country(code)?.name||code).join(", ")}`;}
    return label;
  })); summary();
}
function summary() { $("country-choice-summary").textContent = countries.size ? [...countries].map(code => C.place(code)?.name||code).join(", ") : "No countries or regions selected."; }
function setCountryMode(mode) {
  $("country-post-mode").value = mode;
  for (const button of document.querySelectorAll("[data-country-mode]")) {
    const active = button.dataset.countryMode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}
function selectedSources() {
  const sources = [];
  if ($("country-source-account").checked) sources.push("account-based-in");
  if ($("country-source-connected").checked) sources.push("connected-via");
  return sources;
}
function setCountryMatchMode(mode) {
  $("country-match-mode").value = mode;
  for (const button of document.querySelectorAll("[data-country-match]")) {
    const active = button.dataset.countryMatch === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}
function updateCountryMatchRow() {
  $("country-match-mode-row").hidden = !( $("country-source-account").checked && $("country-source-connected").checked );
}
function settings() {
  const rules = state.settings.blockedCountries || [];
  const sources = state.settings.countrySources?.length ? state.settings.countrySources : ["account-based-in"];
  const sourceLabel = sources.length === 2 ? "account + connected fields" : sources[0] === "connected-via" ? "connected field" : "account field";
  const matchLabel = sources.length === 2 ? state.settings.countryMatchMode === "all" ? "both required" : "either field" : "";
  const active = state.settings.countryFiltering && state.settings.enabled && rules.length > 0;
  const paused = state.settings.countryFiltering && !state.settings.enabled;
  const pill = $("country-state-pill");
  if (pill) {
    pill.className = `state-pill ${active ? "on" : paused || (!state.settings.countryFiltering && rules.length) ? "paused" : "off"}`;
    pill.querySelector("b").textContent = active ? `ON · ${rules.length}` : paused ? "PAUSED" : "RULES OFF";
  }
  const status = $("country-rule-status");
  status.className = `rule-status ${!state.settings.countryFiltering ? (rules.length ? "paused" : "off") : !state.settings.enabled ? "paused" : rules.length ? "on" : "off"}`;
  status.textContent = !state.settings.countryFiltering
    ? rules.length
      ? `${rules.length} location rule${rules.length === 1 ? "" : "s"} selected, but country filtering is OFF. Turn on the switch and apply.`
      : "Country filtering is OFF. Pick a country or region, turn on the switch, then apply."
    : !state.settings.enabled
      ? "Country filtering is ON, but feed filtering is PAUSED at the top of the dashboard."
      : !rules.length
        ? "Country filtering is ON, but no countries or regions are selected."
        : `${rules.length} location rule${rules.length === 1 ? "" : "s"} active · ${state.settings.countryMode === "collapse" ? "collapse matching posts" : state.settings.countryMode === "highlight" ? "highlight matching posts" : "hide matching posts"} · ${sourceLabel}${matchLabel ? ` · ${matchLabel}` : ""}${state.settings.countryAutoLookup ? " · X API checks unknown authors" : " · unknown locations stay visible until checked"}.`;
  if (state.xApi?.broken) { status.className = "rule-status paused"; status.textContent = "X changed its location API, so location checks are paused. Open any profile’s “About this account” page on X once and they resume automatically."; }
  const pausedUntil = Number(state.countryApiPausedUntil || 0);
  if (pausedUntil > Date.now() && state.settings.countryFiltering && state.settings.enabled) status.textContent += ` X API limit reached; checks resume at ${new Date(pausedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
  if (dirty) return;
  countries.clear(); for (const code of state.settings.blockedCountries || []) countries.add(code);
  $("country-enabled").checked = Boolean(state.settings.countryFiltering);
  $("country-auto-lookup").checked = Boolean(state.settings.countryAutoLookup);
  $("country-action").value = state.settings.countryAction || "prompt";
  $("country-source-account").checked = sources.includes("account-based-in");
  $("country-source-connected").checked = sources.includes("connected-via");
  setCountryMode(state.settings.countryMode || "hide");
  setCountryMatchMode(state.settings.countryMatchMode || "any");
  updateCountryMatchRow();
  $("country-include-inaccurate").checked=Boolean(state.settings.countryIncludeInaccurate);choices();
}
function matching(row) { return C.countryMatches(row, state) && !state.allowlist.includes(row.handle); }
function activityRows() {
  const q = $("activity-search").value.trim().toLowerCase().replace(/^@/, ""), s = $("activity-status").value;
  return (state.detections || []).filter(r => (!q || `${r.handle} ${r.location || ""} ${r.connectedVia || ""}`.toLowerCase().includes(q)) && (s === "all" || (s === "detected" && (r.location || r.connectedVia)) || (s === "unknown" && !r.location && !r.connectedVia) || (s === "matched" && matching(r)) || (s === "hidden" && r.hiddenPosts > 0) || (s === "collapsed" && r.collapsedPosts > 0))).sort((a,b) => (b.lastSeen || b.observedAt || "").localeCompare(a.lastSeen || a.observedAt || "") || a.handle.localeCompare(b.handle));
}
function activity() {
  const records = state.detections || [], rows = activityRows(), pages = Math.max(1, Math.ceil(rows.length / PAGE)); activityPage = Math.min(activityPage, pages);
  $("country-detected-count").textContent = records.filter(r => r.location || r.connectedVia).length.toLocaleString(); $("country-match-count").textContent = records.filter(matching).length.toLocaleString();
  $("country-hidden-count").textContent = records.reduce((sum,r) => sum + (r.hiddenPosts || 0), 0).toLocaleString(); $("country-collapsed-count").textContent = records.reduce((sum,r) => sum + (r.collapsedPosts || 0), 0).toLocaleString();
  const visible = rows.slice((activityPage - 1) * PAGE, activityPage * PAGE);
  $("activity-rows").replaceChildren(...visible.map(r => {
    const tr = node("tr"), checkCell = node("td"), check = node("input"); check.type = "checkbox"; check.checked = activitySelection.has(r.handle); check.setAttribute("aria-label", `Select detected @${r.handle}`);
    check.addEventListener("change", () => { check.checked ? activitySelection.add(r.handle) : activitySelection.delete(r.handle); activity(); }); checkCell.append(check);
    const account = node("td"); account.append(profile(r.handle));
    const place = node("td");
    const placeLabel = r.location || r.connectedVia || "Unknown";
    const placeDetail = r.location
      ? `Account based in${r.regionCode ? " · region reported by X" : ""}${r.inaccurate ? " · possibly inaccurate" : ""}${r.connectedVia ? ` · Connected via ${r.connectedVia}` : ""}`
      : r.connectedVia
        ? `Connected via${r.connectedViaInaccurate ? " · possibly inaccurate" : ""}`
        : r.lookupError || "Open Joined or check location";
    place.append(node("strong", placeLabel, "activity-location"), node("small", placeDetail, "activity-detail"));
    const rule=C.locationRule(r,state),reason=state.allowlist.includes(r.handle)?"Always allowed":!state.settings.enabled?"Feed filtering paused":rule.reason;
    const filtered = node("td"); filtered.append(node("span",reason,`status-label${matching(r)&&state.settings.enabled?"":" excluded"}`), node("small", `${r.hiddenPosts || 0} hidden · ${r.collapsedPosts || 0} collapsed`, "activity-detail"));
    const action = node("td"), wrap = node("div", undefined, "activity-actions");
    wrap.append(button("Check location", async () => { await send({ type:"CHECK_COUNTRY", handle:r.handle }); notice("Location check queued through X's API."); }), profile(r.handle, "Profile / block ↗"));
    if (matching(r)) wrap.append(button("Auto-block", () => block([r.handle])));
    if (!state.allowlist.includes(r.handle)) wrap.append(button("Always allow", async () => { state = await send({ type:"ALLOW", handle:r.handle, allowed:true }); render(); }));
    action.append(wrap); tr.append(checkCell, account, place, filtered, action); return tr;
  }));
  $("activity-empty").hidden = rows.length > 0; $("activity-summary").textContent = `${rows.length.toLocaleString()} accounts · page ${activityPage} / ${pages} · ${activitySelection.size} selected`;
  $("activity-previous").disabled = activityPage === 1; $("activity-next").disabled = activityPage === pages; $("activity-select-all").checked = visible.length > 0 && visible.every(r => activitySelection.has(r.handle)); $("activity-select-all").disabled = !visible.length;
  $("country-block-selected").disabled = ![...activitySelection].some(handle => C.accounts(state).some(a => a.handle === handle && a.countryMatched && C.eligible(a,state)));
}
function allBlocks() { const details = new Map((history.details || []).map(row => [`${row.owner}:${row.handle}`, row])); return Object.entries(history.accounts || {}).flatMap(([owner,handles]) => handles.map(handle => ({ handle, owner, ...(details.get(`${owner}:${handle}`) || {}) }))); }
function blockRows() { const q = $("blocks-search").value.toLowerCase().trim().replace(/^@/,""), owner = $("blocks-owner").value; return allBlocks().filter(r => (owner === "all" || r.owner === owner) && (!q || `${r.handle} ${r.owner}`.includes(q))).sort((a,b) => (b.recordedAt || "").localeCompare(a.recordedAt || "") || a.handle.localeCompare(b.handle)); }
function blocks() {
  const old = $("blocks-owner").value, all = node("option", "All X accounts"); all.value = "all";
  $("blocks-owner").replaceChildren(all, ...Object.keys(history.accounts || {}).sort().map(owner => { const n = node("option", `@${owner}`); n.value = owner; return n; })); $("blocks-owner").value = Object.hasOwn(history.accounts || {}, old) ? old : "all";
  const rows = blockRows(), pages = Math.max(1, Math.ceil(rows.length / PAGE)); blockPage = Math.min(blockPage, pages); const visible = rows.slice((blockPage-1)*PAGE, blockPage*PAGE);
  $("blocks-rows").replaceChildren(...visible.map(r => {
    const tr = node("tr"), checkCell = node("td"), check = node("input"); check.type = "checkbox"; check.checked = blockSelection.has(r.handle); check.setAttribute("aria-label",`Select blocked @${r.handle}`);
    check.addEventListener("change",()=>{check.checked?blockSelection.add(r.handle):blockSelection.delete(r.handle);blocks();});checkCell.append(check);
    const account = node("td"); account.append(profile(r.handle)); const action = node("td"); action.append(profile(r.handle,"Open profile ↗"));
    tr.append(checkCell,account,node("td",`@${r.owner}`),node("td",r.result === "blocked"?"Auto-block verified":r.result === "already-blocked"?"Unblock action observed":"Previously verified"),node("td",r.recordedAt?new Date(r.recordedAt).toLocaleString():"Earlier version"),action); return tr;
  }));
  $("blocks-empty").hidden = rows.length > 0; $("blocks-summary").textContent = `${rows.length.toLocaleString()} recorded blocks · page ${blockPage} / ${pages} · ${blockSelection.size} selected`;
  $("blocks-previous").disabled = blockPage === 1; $("blocks-next").disabled = blockPage === pages; $("blocks-select-all").checked = visible.length > 0 && visible.every(r=>blockSelection.has(r.handle)); $("blocks-select-all").disabled=!visible.length;
  $("prepare-pr").disabled = !blockSelection.size || blockSelection.size > 50; $("export-blocks").disabled = !allBlocks().length;
}
function render() { settings(); activity(); blocks(); }
async function block(handles) {
  const allowed = new Set(C.accounts(state).filter(a=>a.countryMatched && C.eligible(a,state)).map(a=>a.handle)), selected = handles.filter(h=>allowed.has(h));
  if(!selected.length)throw new Error("Select eligible country matches first.");
  if(!await confirm(`Auto-block ${selected.length} matching accounts?`,"Blocks will be confirmed through your signed-in X account. Keep the new X tab open; pause or stop from Account library. Your allowlist is respected."))return;
  await send({type:"START_AUTO_BLOCK",handles:selected});notice("Auto-block queue opened. Manage it from Account library.");
}
on("country-search","input",choices); for(const id of ["country-enabled","country-auto-lookup","country-action","country-post-mode","country-include-inaccurate"])on(id,"change",()=>dirty=true);
for(const id of ["country-source-account","country-source-connected"])on(id,"change",()=>{dirty=true;updateCountryMatchRow();});
for(const button of document.querySelectorAll("[data-country-mode]"))button.addEventListener("click",()=>{setCountryMode(button.dataset.countryMode);dirty=true;});
for(const button of document.querySelectorAll("[data-country-match]"))button.addEventListener("click",()=>{setCountryMatchMode(button.dataset.countryMatch);dirty=true;});
on("country-form","submit",async()=>{
  if($("country-enabled").checked && !countries.size)throw new Error("Choose at least one country.");
  const sources=selectedSources();
  if(!sources.length)throw new Error("Choose Account based in, Connected via, or both.");
  // Selecting a country and clicking Apply is an explicit request to use it.
  // Older builds could save the selection with location filtering off.
  if(!$("country-enabled").checked && countries.size) $("country-enabled").checked = true;
  if($("country-enabled").checked && countries.size) $("country-auto-lookup").checked = true;
  if($("country-enabled").checked && $("country-action").value === "auto" && !await confirm("Automatically block location matches?","This confirms blocks now and after future country or region observations through your signed-in X account. Unknown, expired, and allowlisted accounts are skipped. Accuracy-flagged values match only if you enabled that option. Pause or stop from Account library."))return;
  const settings={countryFiltering:$("country-enabled").checked,blockedCountries:[...countries],countrySources:sources,countryMatchMode:$("country-match-mode").value||"any",countryAutoLookup:$("country-auto-lookup").checked,countryAction:$("country-action").value,countryMode:$("country-post-mode").value,countryIncludeInaccurate:$("country-include-inaccurate").checked}; if(settings.countryFiltering)settings.enabled=true;
  state=await send({type:"SET_SETTINGS",settings});dirty=false;render();notice("Country rules saved. Unknown accounts are checked automatically while auto-check is on.");
});
on("country-stop-lookups","click",async()=>{await send({type:"STOP_COUNTRY_LOOKUPS"});state=await send({type:"GET_STATE"});dirty=false;render();notice("Background location checks stopped.");});
on("country-check-all","click",async()=>{
  const result=await send({type:"CHECK_UNKNOWN_COUNTRIES"});
  state=await send({type:"GET_STATE"});dirty=false;render();
  if (!result.tabs) notice("Open an X tab to run automatic location checks.",true);
  else if (!result.queued) notice("No unknown accounts need a location check.");
  else notice(`Checking ${result.queued} unknown account${result.queued===1?"":"s"} with X's API.`);
});
on("country-check-tabs","click",async()=>{
  const status = $("country-tab-status");
  status.hidden = false;
  status.textContent = "Checking open X tabs…";
  const reports = await send({type:"GET_FEED_DIAGNOSTICS"});
  if (!reports.length) { status.textContent = "No accessible X tabs found. Open an X timeline and try again."; return; }
  status.textContent = reports.map(report => {
    const label = `X tab ${report.tabId}`;
    if (report.error) return `${label}\n${report.error}`;
    const { enabled, loadedPosts, recognizedPosts, matchingPosts, hiddenPosts, collapsedPosts, revealedPosts, ruleHandles, version } = report;
    const visibleMatches = enabled ? matchingPosts - hiddenPosts - collapsedPosts - revealedPosts : 0;
    const lines = [
      `${label} · v${version} · ${enabled ? "filtering ON" : "filtering PAUSED"}`,
      `${ruleHandles} rule accounts · ${loadedPosts} loaded posts · ${recognizedPosts} authors recognized · ${matchingPosts} matching posts`,
      `${hiddenPosts} hidden · ${collapsedPosts} collapsed · ${revealedPosts} shown once`
    ];
    if (!loadedPosts) lines.push("Open an X timeline and scroll to load posts.");
    else if (visibleMatches > 0) lines.push(`${visibleMatches} matching posts are still visible.`);
    else if (recognizedPosts < loadedPosts) lines.push(`${loadedPosts - recognizedPosts} posts had no recognized primary author.`);
    else if (enabled && !matchingPosts) lines.push("None of the loaded authors match your saved rules.");
    return lines.join("\n");
  }).join("\n\n");
});
on("country-check-form","submit",async()=>{await send({type:"CHECK_COUNTRY",handle:C.handle($("country-check-handle").value)});notice("Location check queued through X's API.");});
on("country-manage-queue","click",()=>document.querySelector('[data-view="accounts"]').click()); on("country-block-selected","click",()=>block([...activitySelection]));
for(const id of ["activity-search","activity-status"])on(id,id.endsWith("search")?"input":"change",()=>{activityPage=1;activity();}); for(const id of ["blocks-search","blocks-owner"])on(id,id.endsWith("search")?"input":"change",()=>{blockPage=1;blocks();});
for(const [id,n] of [["activity-previous",-1],["activity-next",1]])on(id,"click",()=>{activityPage+=n;activity();}); for(const [id,n] of [["blocks-previous",-1],["blocks-next",1]])on(id,"click",()=>{blockPage+=n;blocks();});
on("activity-select-all","change",()=>{for(const r of activityRows().slice((activityPage-1)*PAGE,activityPage*PAGE))$("activity-select-all").checked?activitySelection.add(r.handle):activitySelection.delete(r.handle);activity();});
on("blocks-select-all","change",()=>{for(const r of blockRows().slice((blockPage-1)*PAGE,blockPage*PAGE))$("blocks-select-all").checked?blockSelection.add(r.handle):blockSelection.delete(r.handle);blocks();});
on("export-blocks","click",()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,recordedBlocks:allBlocks()},null,2)+"\n"],{type:"application/json"}));const link=node("a");link.href=url;link.download="slop-shield-recorded-blocks.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
on("prepare-pr","click",()=>{
  if(!blockSelection.size||blockSelection.size>50)throw new Error("Choose 1–50 recorded accounts.");$("pr-form").reset();$("pr-error").hidden=true;$("pr-result").hidden=true;
  $("pr-entries").replaceChildren(...[...blockSelection].map(handle=>{
    const section=node("section",undefined,"pr-entry");section.dataset.handle=handle;section.append(node("h3",`@${handle}`));
    for(const [field,title] of [["category","Category"],["reason","Posting-behavior reason"],["evidence","Public post URLs (one per line)"]]){
      const label=node("label",title),input=node(field === "category"?"select":"textarea");input.dataset.prField=field;
      if(field === "category"){for(const category of C.CATEGORIES){const option=node("option",category);option.value=category;input.append(option);}input.value="other";}
      else{input.required=true;input.rows=2;input.maxLength=field === "reason"?300:4000;input.placeholder=field === "reason"?"Describe repeated posting behavior, not a country preference.":`https://x.com/${handle}/status/…`;}
      label.append(input);section.append(label);
    }return section;
  }));$("pr-dialog").showModal();
});
on("pr-close","click",()=>$("pr-dialog").close());
on("pr-form","submit",async()=>{
  const submit=$("pr-form").querySelector('button[type="submit"]');submit.disabled=true;$("pr-error").hidden=true;
  try{const entries=[...$("pr-entries").children].map(section=>({handle:section.dataset.handle,...Object.fromEntries([...section.querySelectorAll("[data-pr-field]")].map(input=>[input.dataset.prField,input.value]))}));const proposal=await send({type:"PREPARE_PR",entries,notes:$("pr-notes").value});$("pr-json").value=proposal.json;$("pr-body").value=`${proposal.title}\n\n${proposal.body}`;$("pr-editor").href=proposal.editorUrl;$("pr-result").hidden=false;}
  catch(e){$("pr-error").textContent=e.message;$("pr-error").hidden=false;}finally{submit.disabled=false;}
});
async function copy(id){try{await navigator.clipboard.writeText($(id).value);}catch{$(id).focus();$(id).select();if(!document.execCommand("copy"))throw new Error("Select and copy the text manually.");}notice("Copied. Paste in GitHub when ready.");}
on("pr-copy-json","click",()=>copy("pr-json"));on("pr-copy-body","click",()=>copy("pr-body"));
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=="local")return;if(changes.state?.newValue)state={...changes.state.newValue,settings:{...C.DEFAULT_SETTINGS,...changes.state.newValue.settings},detections:state.detections||[]};if(changes.countryActivity?.newValue)state.detections=changes.countryActivity.newValue.records||[];if(changes.blockHistory?.newValue)history=changes.blockHistory.newValue;render();
});
await Promise.all([send({type:"GET_STATE"}).then(data=>state=data),send({type:"GET_BLOCK_HISTORY"}).then(data=>history=data)]).catch(e=>notice(e.message,true));render();
