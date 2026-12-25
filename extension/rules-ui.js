// Dashboard: Account rules page.
const C = globalThis.SlopCore, $ = id => document.getElementById(id);
const ICON = {
  age: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  defaultAvatar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.5 18.5c1.4-2 3.3-3 5.5-3s4.1 1 5.5 3"/>',
  handleDigits: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 5 0v-1a9 9 0 1 0-3.5 7.1"/>',
  nameDigits: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c.8-1.6 2.2-2.5 4-2.5s3.2.9 4 2.5"/>',
  following: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 15c1.6.7 2.6 2.4 3 5"/>',
  posts: '<path d="M5 20V12M12 20V5M19 20v-9"/>'
};
const RULES = [
  { key: "age", title: "New accounts", copy: v => `Joined X in the last ${v.toLocaleString()} day${v === 1 ? "" : "s"}.`, field: "days", label: "Newer than", unit: "days", presets: [7, 30, 90, 365] },
  { key: "defaultAvatar", title: "Default profile picture", copy: () => "Still using X's default avatar." },
  { key: "handleDigits", title: "Digits in handle", copy: v => `@handle has ${v} or more digits, like @name48213.`, field: "min", label: "At least", unit: "digits", presets: [3, 4, 5, 6] },
  { key: "nameDigits", title: "Digits in display name", copy: v => `Display name has ${v} or more digits. The @handle counts separately.`, field: "min", label: "At least", unit: "digits", presets: [3, 4, 6, 8] },
  { key: "following", title: "Follows a lot of accounts", copy: v => `Follows ${v.toLocaleString()} or more accounts (who they follow, not followers).`, field: "min", label: "At least", unit: "following", presets: [2000, 5000, 7500, 20000] },
  { key: "posts", title: "Very high post count", copy: v => `Has posted ${v.toLocaleString()} or more times.`, field: "min", label: "At least", unit: "posts", presets: [50000, 100000, 250000, 500000] }
];
let settings = null;
async function send(message) { const r = await chrome.runtime.sendMessage(message); if (!r?.ok) throw new Error(r?.error || "Extension unavailable."); return r.data; }
function toast(text, error = false) { const t = $("toast"); if (!t) return; t.textContent = text; t.classList.toggle("error", error); t.hidden = false; setTimeout(() => { t.hidden = true; }, error ? 9000 : 4000); }
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
function svg(paths) {
  const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`, "image/svg+xml");
  return document.importNode(doc.documentElement, true);
}
async function save(change, message) {
  try { const state = await send({ type: "SET_SETTINGS", settings: change }); settings = state.settings; render(); if (message) toast(message); }
  catch (error) { render(); toast(error.message, true); }
}
function render() {
  if (!settings) return;
  const rules = settings.accountRules || C.DEFAULT_ACCOUNT_RULES, mode = settings.ruleMode || "highlight";
  const on = Object.values(rules).filter(rule => rule?.on).length;
  $("rules-count").hidden = !on; $("rules-count").textContent = String(on);
  for (const button of document.querySelectorAll("[data-rule-mode]")) { const active = button.dataset.ruleMode === mode; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); }
  $("rules-list").replaceChildren(...RULES.map(def => {
    const rule = rules[def.key] || {}, value = def.field ? rule[def.field] : 0;
    const row = el("div", `rule-row${rule.on ? " on" : ""}`);
    const icon = el("span", "rule-icon"); icon.append(svg(ICON[def.key]));
    const body = el("div", "rule-body");
    body.append(el("strong", "", def.title), el("small", "", def.copy(value)));
    const toggle = el("input", "switch"); toggle.type = "checkbox"; toggle.checked = Boolean(rule.on); toggle.setAttribute("aria-label", def.title);
    toggle.addEventListener("change", () => save({ accountRules: { [def.key]: { on: toggle.checked } } }));
    if (def.field && rule.on) {
      const [, min, max] = C.ACCOUNT_RULE_LIMITS[def.key];
      const line = el("div", "rule-threshold"), input = el("input");
      input.type = "number"; input.min = String(min); input.max = String(max); input.step = "1"; input.value = String(value); input.setAttribute("aria-label", `${def.title}: ${def.label} (${def.unit})`);
      input.addEventListener("change", () => save({ accountRules: { [def.key]: { [def.field]: Number(input.value) } } }));
      line.append(el("span", "", def.label), input, el("span", "", def.unit));
      const presets = el("div", "segmented rule-presets");
      for (const preset of def.presets) {
        const b = el("button", preset === value ? "active" : "", def.key === "age" ? `${preset} days` : preset.toLocaleString());
        b.type = "button"; b.setAttribute("aria-pressed", String(preset === value));
        b.addEventListener("click", () => save({ accountRules: { [def.key]: { [def.field]: preset } } }));
        presets.append(b);
      }
      body.append(line, presets);
    }
    row.append(icon, body, toggle);
    return row;
  }));
}
for (const button of document.querySelectorAll("[data-rule-mode]")) button.addEventListener("click", () => save({ ruleMode: button.dataset.ruleMode }, "Account rule behavior updated."));
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.state?.newValue?.settings) { settings = { ...C.DEFAULT_SETTINGS, ...changes.state.newValue.settings }; render(); } });
send({ type: "GET_STATE" }).then(state => { settings = state.settings; render(); }).catch(error => toast(error.message, true));
