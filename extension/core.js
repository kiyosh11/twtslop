/* Shared, dependency-free validation. Also loaded as an isolated content script. */
(() => {
  const MAX_ACCOUNTS = 50000;
  const MAX_BYTES = 4 * 1024 * 1024;
  const CATEGORIES = ["ai-slop", "engagement-bait", "spam", "other"];
  const DEFAULT_SOURCE = "https://raw.githubusercontent.com/kiyosh11/twtslop/main/accounts.json";
  // X's GraphQL ID for "About this account". X rotates these IDs; the extension
  // learns the current one from X's own requests and only falls back to this.
  const DEFAULT_ABOUT_QUERY = "TzOG2twZEfhr9KmClvVVqA";
  // X's public web-app token (the same for every visitor; not a user secret).
  const X_WEB_BEARER = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
  const STARTER_HANDLES = ["vineerpasam", "ash_twtz", "sherifdeenolat2", "alfincodes", "itsvishaltwt", "neerajjj6785", "crypto__haris", "juliabrooks_2"];
  const COUNTRY_CODES = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
  const displayNames = new Intl.DisplayNames(["en"], { type: "region" });
  const COUNTRIES = COUNTRY_CODES.map(code => ({ code, name: displayNames.of(code) })).sort((a,b) => a.name.localeCompare(b.name));
  const countryNames = new Map(COUNTRIES.flatMap(c => [[c.name.toLowerCase(), c], [c.code.toLowerCase(), c]]));
  for (const [name, code] of Object.entries({ "united states of america": "US", usa: "US", uk: "GB", "great britain": "GB", turkey: "TR", "south korea": "KR", "north korea": "KP", russia: "RU", vietnam: "VN", czechia: "CZ" })) countryNames.set(name, COUNTRIES.find(c => c.code === code));
  function country(value) { return typeof value === "string" ? countryNames.get(value.trim().toLowerCase()) || null : null; }
  // Explicit geographic rules. A region rule can include its listed countries;
  // a country rule never expands a broad X observation into a guessed country.
  const REGION_DATA = [
    ["SOUTH_ASIA","South Asia","AF BD BT IN LK MV NP PK","Southern Asia"],
    ["EAST_ASIA","East Asia","CN HK JP KP KR MN MO TW","Eastern Asia"],
    ["SOUTHEAST_ASIA","Southeast Asia","BN ID KH LA MM MY PH SG TH TL VN","South-East Asia|South Eastern Asia|South-Eastern Asia"],
    ["CENTRAL_ASIA","Central Asia","KZ KG TJ TM UZ",""],
    ["WESTERN_ASIA","Western Asia","AE AM AZ BH CY GE IL IQ JO KW LB OM PS QA SA SY TR YE","West Asia"],
    ["MIDDLE_EAST","Middle East","AE BH CY EG IL IQ IR JO KW LB OM PS QA SA SY TR YE",""],
    ["EAST_ASIA_PACIFIC","East Asia & Pacific","AS AU BN CC CK CN CX FJ FM GU HK HM ID JP KH KI KP KR LA MH MM MN MO MP MY NC NF NR NU NZ PF PG PH PN PW SB SG TH TK TL TO TV TW UM VN VU WF WS","East Asia and Pacific"],
    ["EUROPE_CENTRAL_ASIA","Europe & Central Asia","AD AL AM AT AX AZ BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GE GG GI GR HR HU IE IM IS IT JE KG KZ LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM TJ TM TR UA UZ VA","Europe and Central Asia"],
    ["ASIA","Asia","AE AF AM AZ BD BH BN BT CN CY GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE",""],
    ["NORTHERN_AFRICA","Northern Africa","DZ EG EH LY MA SD TN","North Africa"],
    ["EASTERN_AFRICA","Eastern Africa","BI DJ ER ET IO KE KM MG MU MW MZ RE RW SC SO SS TF TZ UG YT ZM ZW","East Africa"],
    ["MIDDLE_AFRICA","Middle Africa","AO CD CF CG CM GA GQ ST TD","Central Africa"],
    ["SOUTHERN_AFRICA","Southern Africa","BW LS NA SZ ZA",""],
    ["WESTERN_AFRICA","Western Africa","BF BJ CI CV GH GM GN GW LR ML MR NE NG SH SL SN TG","West Africa"],
    ["SUB_SAHARAN_AFRICA","Sub-Saharan Africa","AO BF BI BJ BW CD CF CG CI CM CV DJ ER ET GA GH GM GN GQ GW IO KE KM LR LS MG ML MR MU MW MZ NA NE NG RE RW SC SH SL SN SO SS ST SZ TD TF TG TZ UG YT ZA ZM ZW","Sub Saharan Africa"],
    ["AFRICA","Africa","AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW IO KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TF TG TN TZ UG YT ZA ZM ZW",""],
    ["MENA","Middle East & North Africa","AE BH CY DZ EG EH IL IQ IR JO KW LB LY MA OM PS QA SA SD SY TN TR YE","Middle East and North Africa|Middle East North Africa"],
    ["EASTERN_EUROPE","Eastern Europe","BG BY CZ HU MD PL RO RU SK UA","East Europe"],
    ["NORTHERN_EUROPE","Northern Europe","AX DK EE FI FO GB GG IE IM IS JE LT LV NO SE SJ","North Europe"],
    ["SOUTHERN_EUROPE","Southern Europe","AD AL BA ES GI GR HR IT ME MK MT PT RS SI SM VA","South Europe"],
    ["WESTERN_EUROPE","Western Europe","AT BE CH DE FR LI LU MC NL","West Europe"],
    ["EUROPE","Europe","AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA",""],
    ["EU","European Union","AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK","EU"],
    ["NORTH_AMERICA","North America","BM CA GL PM US","Northern America"],
    ["CENTRAL_AMERICA","Central America","BZ CR GT HN MX NI PA SV",""],
    ["CARIBBEAN","Caribbean","AG AI AW BB BL BQ BS CU CW DM DO GD GP HT JM KN KY LC MF MQ MS PR SX TC TT VC VG VI",""],
    ["SOUTH_AMERICA","South America","AR BO BR BV CL CO EC FK GF GS GY PE PY SR UY VE","Southern America"],
    ["LATIN_AMERICA","Latin America","AG AI AR AW BB BL BO BQ BR BS BZ CL CO CR CU CW DM DO EC FK GD GF GP GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PR PY SR SV SX TC TT UY VC VE VG VI","Latin America and the Caribbean|Latin America & Caribbean"],
    ["AMERICAS","Americas","AG AI AR AW BB BL BM BO BQ BR BS BV BZ CA CL CO CR CU CW DM DO EC FK GD GF GL GP GS GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PM PR PY SR SV SX TC TT US UY VC VE VG VI","The Americas"],
    ["OCEANIA","Oceania","AS AU CC CK CX FJ FM GU HM KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS",""],
    ["AUSTRALIA_NZ","Australia and New Zealand","AU CC CX HM NF NZ","Australia & New Zealand"],
    ["MELANESIA","Melanesia","FJ NC PG SB VU",""],
    ["MICRONESIA","Micronesia","FM GU KI MH MP NR PW UM",""],
    ["POLYNESIA","Polynesia","AS CK NU PF PN TK TO TV WF WS",""],
    ["ANTARCTICA","Antarctic region","AQ BV GS HM TF","Antarctica"]
  ];
  const normalizePlace = value => String(value).trim().toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," ");
  const REGIONS = REGION_DATA.map(([id,name,members,aliases]) => ({code:`REGION:${id}`,name,kind:"region",members:members.split(" "),aliases:aliases.split("|").filter(Boolean)}));
  const regionNames = new Map(REGIONS.flatMap(r => [r.name,r.code,...r.aliases].map(name => [normalizePlace(name),r])));
  function region(value) { return typeof value === "string" ? regionNames.get(normalizePlace(value)) || null : null; }
  function place(value) { return country(value) || region(value); }
  // X's About panel labels this as "Connected via" and appends the app type,
  // for example "United States App Store" or "Singapore Android App".
  function storeCountry(value) {
    if (typeof value !== "string") return null;
    const text = value.trim();
    const direct = country(text);
    if (direct) return direct;
    const parts = text.split(/\s+/);
    for (let size = parts.length - 1; size > 0; size--) {
      const found = country(parts.slice(0, size).join(" "));
      if (found) return found;
    }
    return null;
  }
  const LOCATIONS = [...REGIONS,...COUNTRIES.map(c => ({...c,kind:"country"}))];
  // Account rules: each matches on its own, all off by default. Thresholds are user-adjustable.
  const ACCOUNT_RULE_LIMITS = Object.freeze({ age: ["days", 1, 3650], handleDigits: ["min", 2, 15], nameDigits: ["min", 2, 50], following: ["min", 100, 10000000], posts: ["min", 1000, 100000000] });
  const DEFAULT_ACCOUNT_RULES = Object.freeze({ age: { on: false, days: 30 }, defaultAvatar: { on: false }, handleDigits: { on: false, min: 4 }, nameDigits: { on: false, min: 4 }, following: { on: false, min: 5000 }, posts: { on: false, min: 100000 } });
  const MODES = ["collapse", "hide", "highlight"];
  function accountRules(input, previous = DEFAULT_ACCOUNT_RULES) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid account rules.");
    const result = {};
    for (const key of Object.keys(DEFAULT_ACCOUNT_RULES)) {
      const next = { ...DEFAULT_ACCOUNT_RULES[key], ...(previous?.[key] || {}) };
      const change = input[key];
      if (change !== undefined) {
        if (!change || typeof change !== "object") throw new Error(`Invalid ${key} rule.`);
        if ("on" in change) { if (typeof change.on !== "boolean") throw new Error(`Invalid ${key} switch.`); next.on = change.on; }
        const limit = ACCOUNT_RULE_LIMITS[key];
        if (limit && limit[0] in change) {
          const value = Number(change[limit[0]]);
          if (!Number.isInteger(value) || value < limit[1] || value > limit[2]) throw new Error(`Choose a ${key} value between ${limit[1].toLocaleString()} and ${limit[2].toLocaleString()}.`);
          next[limit[0]] = value;
        }
      }
      result[key] = next;
    }
    return result;
  }
  const digits = value => (String(value || "").match(/[0-9]/g) || []).length;
  // facts: { handle, name, createdAt, following, posts, defaultAvatar } read from X's own feed data.
  function ruleMatch(facts, rules = DEFAULT_ACCOUNT_RULES, now = Date.now()) {
    const reasons = [];
    if (!facts) return { matched: false, reasons };
    if (rules.age?.on && facts.createdAt) {
      const age = (now - Date.parse(facts.createdAt)) / 86400000;
      if (Number.isFinite(age) && age >= 0 && age < rules.age.days) reasons.push(`joined ${age < 1 ? "today" : `${Math.floor(age)} day${Math.floor(age) === 1 ? "" : "s"} ago`}`);
    }
    if (rules.defaultAvatar?.on && facts.defaultAvatar === true) reasons.push("default profile picture");
    if (rules.handleDigits?.on && digits(facts.handle) >= rules.handleDigits.min) reasons.push(`${digits(facts.handle)} digits in handle`);
    if (rules.nameDigits?.on && digits(facts.name) >= rules.nameDigits.min) reasons.push(`${digits(facts.name)} digits in name`);
    if (rules.following?.on && typeof facts.following === "number" && facts.following >= rules.following.min) reasons.push(`follows ${facts.following.toLocaleString()}`);
    if (rules.posts?.on && typeof facts.posts === "number" && facts.posts >= rules.posts.min) reasons.push(`${facts.posts.toLocaleString()} posts`);
    return { matched: reasons.length > 0, reasons };
  }
  const DEFAULT_SETTINGS = Object.freeze({ enabled: false, mode: "collapse", autoSync: true, autoBlockOnSync: false, countryFiltering: false, countryMode:"hide", countryIncludeInaccurate:false, countryAutoLookup: false, countryAction: "prompt", countrySources: ["account-based-in"], countryMatchMode: "any", blockedCountries: [], syncHours: 24, categories: [...CATEGORIES], badges: true, onboarded: false, ruleMode: "highlight", accountRules: DEFAULT_ACCOUNT_RULES });
  // One-click starting point offered on first run. Never turns on auto-block,
  // and leaves country choices to the user.
  const RECOMMENDED_SETTINGS = Object.freeze({ enabled: true, mode: "collapse", badges: true, autoSync: true, syncHours: 24, autoBlockOnSync: false, countryAction: "prompt" });
  function handle(value) {
    if (typeof value !== "string") throw new Error("Every account needs a valid X handle.");
    const normalized = value.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(normalized)) throw new Error(`Invalid X handle: ${value.slice(0,40)}`);
    return normalized;
  }
  function text(value, limit = 300) { return typeof value === "string" ? value.trim().slice(0, limit) : ""; }
  function parseList(data) {
    const rows = Array.isArray(data) ? data : data?.accounts;
    if (!Array.isArray(rows)) throw new Error('Expected a JSON array or an object with an "accounts" array.');
    if (rows.length > MAX_ACCOUNTS) throw new Error(`A list can contain at most ${MAX_ACCOUNTS.toLocaleString()} accounts.`);
    if (!Array.isArray(data) && data.version !== undefined && data.version !== 1) throw new Error("Unsupported list version. Use version 1.");
    const seen = new Map();
    for (const row of rows) {
      if (typeof row !== "string" && (!row || typeof row !== "object" || Array.isArray(row))) throw new Error("Each account must be a handle or an account object.");
      const account = typeof row === "string" ? { handle: row } : row;
      const key = handle(account.handle ?? account.username);
      const category = text(account.category || "other", 50);
      if (!CATEGORIES.includes(category)) throw new Error(`Unknown category for @${key}. Use ${CATEGORIES.join(", ")}.`);
      seen.set(key, { handle: key, name: text(account.name, 80), category, reason: text(account.reason) });
    }
    return { name: text(data?.name, 100) || "Account list", description: text(data?.description), accounts: [...seen.values()] };
  }
  function sourceUrl(input) {
    let url;
    try { url = new URL(String(input).trim()); } catch { throw new Error("Enter a public GitHub JSON URL."); }
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) throw new Error("Use a clean HTTPS GitHub JSON URL without credentials or query parameters.");
    if (url.hostname === "github.com") {
      const parts = url.pathname.split("/");
      if (parts[3] !== "blob" || parts.length < 6) throw new Error("Use a GitHub file link or a raw.githubusercontent.com URL.");
      parts.splice(3, 1);
      url = new URL(`https://raw.githubusercontent.com${parts.join("/")}`);
    }
    if (url.hostname !== "raw.githubusercontent.com" || url.pathname.split("/").length < 5 || !url.pathname.endsWith(".json") || /%2f|%5c/i.test(url.pathname)) throw new Error("Use a public raw.githubusercontent.com JSON file URL.");
    return url.href;
  }
  function settings(input = {}, previous = DEFAULT_SETTINGS) {
    const result = { ...previous };
    for (const key of ["enabled", "autoSync", "autoBlockOnSync", "countryFiltering", "countryAutoLookup", "countryIncludeInaccurate", "badges", "onboarded"]) if (key in input) {
      if (typeof input[key] !== "boolean") throw new Error(`Invalid ${key} setting.`);
      result[key] = input[key];
    }
    if ("mode" in input) {
      if (!MODES.includes(input.mode)) throw new Error("Choose collapse, hide or highlight.");
      result.mode = input.mode;
    }
    if ("syncHours" in input) {
      if (![1, 6, 12, 24].includes(input.syncHours)) throw new Error("Choose a supported sync interval.");
      result.syncHours = input.syncHours;
    }
    if ("categories" in input) {
      if (!Array.isArray(input.categories) || input.categories.some(c => !CATEGORIES.includes(c))) throw new Error("Invalid category selection.");
      result.categories = [...new Set(input.categories)];
    }
    if ("blockedCountries" in input) {
      if (!Array.isArray(input.blockedCountries) || input.blockedCountries.some(code => !LOCATIONS.some(item=>item.code===code))) throw new Error("Choose valid country or region codes.");
      result.blockedCountries = [...new Set(input.blockedCountries)];
    }
    if ("countryMode" in input) {
      if (!MODES.includes(input.countryMode)) throw new Error("Choose hide, collapse or highlight for location rules.");
      result.countryMode=input.countryMode;
    }
    if ("countryAction" in input) {
      if (!["prompt", "auto", "profile"].includes(input.countryAction)) throw new Error("Choose prompt, automatic blocking, or profile links.");
      result.countryAction = input.countryAction;
    }
    if ("countrySources" in input) {
      if (!Array.isArray(input.countrySources) || !input.countrySources.length || input.countrySources.some(source => !["account-based-in", "connected-via"].includes(source))) throw new Error("Choose Account based in, Connected via, or both.");
      result.countrySources = [...new Set(input.countrySources)];
    }
    if ("countryMatchMode" in input) {
      if (!["any", "all"].includes(input.countryMatchMode)) throw new Error("Choose whether either or both enabled location fields must match.");
      result.countryMatchMode = input.countryMatchMode;
    }
    if ("ruleMode" in input) {
      if (!MODES.includes(input.ruleMode)) throw new Error("Choose hide, collapse or highlight for account rules.");
      result.ruleMode = input.ruleMode;
    }
    if ("accountRules" in input) result.accountRules = accountRules(input.accountRules, previous.accountRules);
    return result;
  }
  function accounts(state) {
    const result = new Map();
    for (const account of state.remote?.accounts || []) result.set(account.handle, { ...account, source: "github" });
    for (const account of state.local || []) result.set(account.handle, { ...account, source: "personal" });
    for (const record of state.detections || []) {
      const labels = [record.location ? `Account based in ${record.location}` : "", record.connectedVia ? `Connected via ${record.connectedVia}` : ""].filter(Boolean);
      if (!result.has(record.handle) && countryMatches(record, state)) result.set(record.handle, { handle: record.handle, name: "", category: "other", reason: `X shows ${labels.join("; ") || "a matching location"}`, source: "country" });
      if (result.has(record.handle)) result.set(record.handle, { ...result.get(record.handle), countryCode: record.countryCode || "", regionCode: record.regionCode || "", countryLocation: record.location || "", connectedVia: record.connectedVia || "", connectedViaCountryCode: record.connectedViaCountryCode || "", connectedViaRegionCode: record.connectedViaRegionCode || "", countryMatched: countryMatches(record, state) });
    }
    const allowed = new Set(state.allowlist || []);
    return [...result.values()].map(a => ({ ...a, allowed: allowed.has(a.handle) }));
  }
  function ruleMatches(rule, observed) {
    return rule.code === observed.code || (rule.kind === "region" && ((observed.kind !== "region" && rule.members.includes(observed.code)) || (observed.kind === "region" && observed.members.every(code => rule.members.includes(code)))));
  }
  function locationFields(record, state) {
    const sources = state.settings.countrySources?.length ? state.settings.countrySources : ["account-based-in"];
    return sources.map(source => source === "connected-via"
      ? { source, label: "Connected via", value: String(record.connectedVia || "").trim(), observed: storeCountry(record.connectedVia) || country(record.connectedViaCountryCode) || region(record.connectedViaRegionCode), inaccurate: record.connectedViaInaccurate === true }
      : { source, label: "Account based in", value: String(record.location || "").trim(), observed: place(record.location) || country(record.countryCode) || region(record.regionCode), inaccurate: record.inaccurate === true });
  }
  function locationRule(record, state) {
    if (!state.settings.countryFiltering) return {matched:false,reason:"Location filtering is off"};
    const age = Date.now() - new Date(record.observedAt).getTime();
    if (!(age>=0 && age<7*86400000)) return {matched:false,reason:"Observation expired; check location again"};
    const selected = (state.settings.blockedCountries || []).map(place).filter(Boolean);
    if (!selected.length) return {matched:false,reason:"No countries or regions selected"};
    const fields = locationFields(record, state).map(field => field.inaccurate && !state.settings.countryIncludeInaccurate ? { ...field, observed: null, skipped: "inaccurate" } : field);
    const available = fields.filter(field => field.observed);
    if (!available.length) {
      if (fields.some(field => field.skipped === "inaccurate")) return {matched:false,reason:`Skipped: X marks ${fields.filter(field => field.skipped === "inaccurate").map(field => field.label).join(" / ")} as possibly inaccurate`};
      return {matched:false,reason:fields.every(field => !field.value) ? "No enabled location field observed" : `Unknown or unsupported ${fields.map(field => field.label).join(" / ")}`};
    }
    if ((state.settings.countryMatchMode || "any") === "all") {
      const missing = fields.filter(field => !field.observed);
      if (missing.length) return {matched:false,reason:`${missing.map(field => field.label).join(" / ")} unavailable; choose Either or include that field`};
      const unmatched = available.filter(field => !selected.some(rule => ruleMatches(rule, field.observed)));
      if (unmatched.length) return {matched:false,reason:`${unmatched.map(field => `${field.label} (${field.value || field.observed.name})`).join(" and ")} not selected`};
      const matched = [...new Map(available.map(field => [selected.find(rule => ruleMatches(rule, field.observed)).code, selected.find(rule => ruleMatches(rule, field.observed))])).values()];
      return {matched:true, rule:matched[0].code, reason:`Matches ${matched.map(rule => rule.name).join(" and ")} via ${available.map(field => field.label).join(" and ")}`};
    }
    const matched = available.map(field => ({ field, rule: selected.find(rule => ruleMatches(rule, field.observed)) })).filter(item => item.rule);
    if (matched.length) return {matched:true, rule:matched[0].rule.code, reason:`Matches ${matched.map(item => item.rule.name).join(" / ")} via ${matched.map(item => item.field.label).join(" / ")}`};
    return {matched:false,reason:available.map(field => `${field.label}: ${field.value || field.observed.name}`).join(" and ") + " not selected"};
  }
  function countryMatches(record,state) { return locationRule(record,state).matched; }
  function eligible(account, state) { return !account.allowed && (account.countryMatched || (account.source !== "country" && state.settings.categories.includes(account.category))); }
  function automaticHandles(state) {
    return accounts(state).filter(a => !a.allowed && ((state.settings.autoBlockOnSync && a.source !== "country" && state.settings.categories.includes(a.category)) || (state.settings.countryAction === "auto" && a.countryMatched))).map(a => a.handle);
  }
  function filterHandles(state) {
    if (!state.settings.enabled) return [];
    return accounts(state).filter(a => eligible(a, state)).map(a => a.handle);
  }
  function initialState() {
    return { schemaVersion: 1, settings: { ...DEFAULT_SETTINGS, categories: [...CATEGORIES] }, source: DEFAULT_SOURCE, remote: { name: "twtslop", description: "Bundled starter list. Sync with GitHub for the latest version.", accounts: STARTER_HANDLES.map(handle => ({ handle, name: "", category: "other", reason: "" })) }, local: [], allowlist: [], sync: { lastAttempt: null, lastSuccess: null, error: "", etag: "", added: 0, removed: 0 } };
  }
  function diff(before, after) {
    const a = new Set(before.map(x => x.handle)), b = new Set(after.map(x => x.handle));
    return { added: [...b].filter(x => !a.has(x)).length, removed: [...a].filter(x => !b.has(x)).length };
  }
  // Where a list lives on GitHub, from its raw URL: used to target the PR editor.
  function sourceRepo(source) {
    const parts = new URL(sourceUrl(source)).pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const [owner, repo] = parts;
    const rest = parts[2] === "refs" && parts[3] === "heads" ? parts.slice(4) : parts.slice(2);
    const [branch, ...file] = rest;
    if (!owner || !repo || !branch || !file.length) throw new Error("Use a raw.githubusercontent.com JSON file URL.");
    const path = file.map(encodeURIComponent).join("/");
    return { owner, repo, branch, path: file.join("/"), editorUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/edit/${encodeURIComponent(branch)}/${path}` };
  }
  function contribution(data, entries, notes = "", source = DEFAULT_SOURCE) {
    const target = sourceRepo(source);
    const listName = text(data?.name, 80) || target.repo;
    const existing = parseList(data), seen = new Set(existing.accounts.map(a => a.handle));
    if (!Array.isArray(entries) || !entries.length || entries.length > 50) throw new Error("Select between 1 and 50 accounts per proposal.");
    const additions = [], sections = [];
    for (const entry of entries) {
      const key = handle(entry.handle);
      if (seen.has(key)) continue;
      const category = entry.category, reason = text(entry.reason);
      if (!CATEGORIES.includes(category) || !reason || typeof entry.reason !== "string" || entry.reason.length > 300) throw new Error(`Provide a category and a 1–300 character reason for @${key}.`);
      if (String(entry.evidence || "").length > 4000) throw new Error(`Evidence is too long for @${key}.`);
      const evidence = [...new Set(String(entry.evidence || "").split(/\s+/).filter(Boolean))].map(value => {
        let url; try { url = new URL(value); } catch { throw new Error(`Invalid evidence URL for @${key}.`); }
        const match = url.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/\d+\/?$/i);
        if (url.protocol !== "https:" || !["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(url.hostname) || url.username || url.password || !match || handle(match[1]) !== key) throw new Error(`Evidence must link to public posts by @${key}.`);
        return `https://x.com${url.pathname.replace(/\/$/, "")}`;
      });
      if (!evidence.length || (evidence.length < 2 && !text(notes))) throw new Error(`Add two public examples for @${key}, or one example and an explanation of the limitation.`);
      additions.push({ handle: key, category, reason }); seen.add(key);
      sections.push(`### @${key}\nCategory: ${category}\n\nReason: ${reason}\n\nPublic examples:\n${evidence.map(url => `- ${url}`).join("\n")}`);
    }
    if (!additions.length) throw new Error("All selected accounts are already in the shared list.");
    if (existing.accounts.length + additions.length > MAX_ACCOUNTS) throw new Error("The resulting list exceeds the account limit.");
    const output = Array.isArray(data) ? { version: 1, name: listName, accounts: [...data, ...additions] } : { ...data, accounts: [...data.accounts, ...additions] };
    parseList(output);
    const json = JSON.stringify(output, null, 2) + "\n";
    if (new TextEncoder().encode(json).length > MAX_BYTES) throw new Error("The resulting list exceeds 4 MB.");
    return { json, additions, title: `Add ${additions.length} account${additions.length === 1 ? "" : "s"} to ${listName}`, body: `## Proposed additions\n\n${sections.join("\n\n")}\n\n${text(notes, 2000) ? `## Notes and evidence limitations\n\n${text(notes, 2000)}\n\n` : ""}Prepared from locally recorded block history. Reasons and examples were supplied by the contributor; maintainer review is requested. A country preference alone is not a posting-behavior reason.\n`, editorUrl: target.editorUrl };
  }
  // Page scripts: after the extension is reloaded or updated, scripts already
  // running in an open X tab lose their connection ("Extension context
  // invalidated"). Say so plainly and offer a refresh, once per tab.
  const STALE = "Slop Shield was reloaded or updated. Refresh this X tab to keep using it.";
  let staleShown = false;
  function isStale(error) { return /context invalidated/i.test(String(error?.message || error)) || (typeof chrome !== "undefined" && chrome.runtime && !chrome.runtime.id); }
  function showStale() {
    if (staleShown || typeof document === "undefined" || !/^(www\.)?x\.com$/.test(location.hostname) || !document.body) return;
    staleShown = true;
    const host = document.createElement("slop-shield-stale"), shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = ":host{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:14px;padding:11px 14px 11px 16px;border-radius:12px;background:#1b2216;border:1px solid #566842;color:#e6f0da;font:600 14px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 12px 40px #000a}button{font:inherit;border:0;border-radius:8px;padding:7px 12px;cursor:pointer}.go{background:#b8ed6c;color:#1c2a0e}.x{background:none;color:#9aa68d;padding:7px 4px}";
    const text = document.createElement("span"); text.textContent = STALE;
    const go = document.createElement("button"); go.className = "go"; go.textContent = "Refresh"; go.addEventListener("click", () => location.reload());
    const close = document.createElement("button"); close.className = "x"; close.textContent = "✕"; close.setAttribute("aria-label", "Dismiss"); close.addEventListener("click", () => host.remove());
    shadow.append(style, text, go, close); document.body.append(host);
  }
  // "Receiving end does not exist" with a live runtime.id only means the
  // background worker is not listening yet. The message was never delivered,
  // so retrying is safe; it is not a reason to ask for a refresh.
  async function runtimeSend(message) {
    let response;
    for (let attempt = 0; ; attempt++) {
      try { response = await chrome.runtime.sendMessage(message); break; }
      catch (error) {
        if (isStale(error)) { showStale(); throw new Error(STALE); }
        if (!/receiving end does not exist/i.test(String(error?.message || error))) throw error;
        if (attempt >= 2) throw new Error("Slop Shield is not responding right now. Try again in a moment.");
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    if (response === undefined && isStale("")) { showStale(); throw new Error(STALE); }
    return response;
  }
  globalThis.SlopCore = Object.freeze({ runtimeSend, isStale, MAX_ACCOUNTS, MAX_BYTES, CATEGORIES, COUNTRIES, REGIONS, LOCATIONS, country, region, place, storeCountry, locationRule, countryMatches, eligible, automaticHandles, contribution, DEFAULT_SOURCE, RECOMMENDED_SETTINGS, DEFAULT_ACCOUNT_RULES, ACCOUNT_RULE_LIMITS, ruleMatch, DEFAULT_ABOUT_QUERY, sourceRepo, X_WEB_BEARER, DEFAULT_SETTINGS, handle, parseList, sourceUrl, settings, accounts, filterHandles, initialState, diff });
})();
