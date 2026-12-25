const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../extension/core.js');
const C = globalThis.SlopCore;

test('normalizes handles; rejects URLs and markup', () => {
  assert.equal(C.handle(' @Example_User '), 'example_user');
  for (const value of ['', '@@user', 'https://x.com/a', '<img>', 'a'.repeat(16), null]) assert.throws(() => C.handle(value));
});
test('parses both list formats and deduplicates accounts', () => {
  const list = C.parseList({ version: 1, name: ' Test ', accounts: ['@Alice', { username: 'alice', category: 'spam', reason: ' Repeat ' }, 'bob'] });
  assert.equal(list.name, 'Test'); assert.equal(list.accounts.length, 2);
  assert.deepEqual(list.accounts[0], { handle: 'alice', name: '', category: 'spam', reason: 'Repeat' });
  assert.equal(list.accounts[1].category, 'other');
});
test('invalid entries reject the whole list rather than silently dropping accounts', () => {
  for (const data of [null, {}, { accounts: 'alice' }, [false], [null], [['alice']], ['alice', 'bad handle'], { version: 2, accounts: [] }, [{ handle: 'bob', category: 'unknown' }]]) assert.throws(() => C.parseList(data));
  assert.throws(() => C.parseList(Array(C.MAX_ACCOUNTS + 1).fill('alice')));
  assert.equal(C.parseList([]).accounts.length, 0);
});
test('converts GitHub blob links and only permits clean raw GitHub JSON URLs', () => {
  assert.equal(C.sourceUrl('https://github.com/owner/repo/blob/main/data/list.json'), 'https://raw.githubusercontent.com/owner/repo/main/data/list.json');
  assert.equal(C.sourceUrl('https://raw.githubusercontent.com/owner/repo/refs/heads/main/list.json'), 'https://raw.githubusercontent.com/owner/repo/refs/heads/main/list.json');
  for (const url of ['http://raw.githubusercontent.com/a/b/main/a.json', 'https://evil.test/a.json', 'https://raw.githubusercontent.com.evil.test/a/b/c/d.json', 'https://user:pass@raw.githubusercontent.com/a/b/main/a.json', 'https://raw.githubusercontent.com/a/b/main/a.json?token=secret', 'https://github.com/a/b/tree/main/list.json', 'https://raw.githubusercontent.com/a/b/main/file.js', 'https://raw.githubusercontent.com/a/b/main/a.json#test']) assert.throws(() => C.sourceUrl(url));
});
test('personal metadata overrides shared entries and allowlist always wins', () => {
  const state = C.initialState(); state.settings.enabled = true;
  state.remote = C.parseList([{ handle: 'alice', category: 'spam' }, { handle: 'bob', category: 'ai-slop' }]);
  state.local = C.parseList([{ handle: 'alice', category: 'other', reason: 'Personal' }, 'charlie']).accounts;
  state.allowlist = ['alice'];
  assert.equal(C.accounts(state).find(a => a.handle === 'alice').source, 'personal');
  assert.deepEqual(C.filterHandles(state), ['bob', 'charlie']);
  state.settings.categories = ['ai-slop']; assert.deepEqual(C.filterHandles(state), ['bob']);
  state.settings.enabled = false; assert.deepEqual(C.filterHandles(state), []);
});
test('settings validate types, categories, and sync intervals', () => {
  assert.equal(C.settings({ syncHours: 6 }).syncHours, 6);
  assert.deepEqual(C.settings({ categories: ['spam', 'spam'] }).categories, ['spam']);
  for (const settings of [{ enabled: 'true' }, { autoSync: 1 }, { autoBlockOnSync: 'true' }, { syncHours: 0 }, { mode: 'block' }, { categories: ['invalid'] }]) assert.throws(() => C.settings(settings));
  assert.equal(C.initialState().settings.enabled, false);
});
test('reports additions and removals by handle', () => {
  assert.deepEqual(C.diff([{ handle: 'a' }, { handle: 'b' }], [{ handle: 'b' }, { handle: 'c' }]), { added: 1, removed: 1 });
});
test('ships the six requested accounts with the exact default GitHub source, filtering off', () => {
  const state = C.initialState();
  const file = require('../accounts.json');
  assert.equal(state.source, 'https://raw.githubusercontent.com/kiyosh11/twtslop/main/accounts.json');
  assert.equal(state.settings.enabled, false);
  assert.equal(state.remote.accounts.length, 6);
  assert.deepEqual(state.remote.accounts, C.parseList(file).accounts);
});
test('country names are canonicalized without mapping regions or cities into countries', () => {
  assert.equal(C.COUNTRIES.length, 249);
  assert.equal(C.country('India').code, 'IN'); assert.equal(C.country('UK').code, 'GB'); assert.equal(C.country('United States').code, 'US');
  for (const value of ['Europe','South Asia','Paris','India App Store','🇮🇳',null]) assert.equal(C.country(value), null);
});
test('country matches require fresh, explicit, accurate observations and respect allowlists', () => {
  const s = C.initialState(); s.settings.countryFiltering = true; s.settings.blockedCountries = ['IN']; s.settings.enabled = true; s.settings.categories = [];
  const base = { handle:'country_demo',location:'India',countryCode:'IN',observedAt:new Date().toISOString() };
  s.detections = [base]; assert.equal(C.accounts(s).find(a=>a.handle === 'country_demo').source,'country'); assert.deepEqual(C.filterHandles(s),['country_demo']);
  for (const record of [{...base,inaccurate:true},{...base,observedAt:'2000-01-01'},{...base,countryCode:'',location:'Europe'}]) assert.equal(C.countryMatches(record,s),false);
  s.allowlist=['country_demo']; assert.deepEqual(C.filterHandles(s),[]);
  s.allowlist=[]; s.settings.blockedCountries=['US'];
  assert.equal(C.countryMatches({...base,location:'United States',countryCode:'US'},s),true);
  assert.equal(C.initialState().settings.countryAutoLookup,false); assert.equal(C.initialState().settings.countryAction,'prompt');
  assert.throws(()=>C.settings({blockedCountries:['Europe']})); assert.throws(()=>C.settings({countryAction:'guess'}));
});
test('matches Account based in and Connected via with either or both fields', () => {
  const s = C.initialState(); s.settings.countryFiltering = true; s.settings.enabled = true; s.settings.blockedCountries = ['US', 'SG'];
  const r = { handle: 'x', location: 'United States', countryCode: 'US', connectedVia: 'Singapore Android App', connectedViaCountryCode: 'SG', observedAt: new Date().toISOString() };
  assert.equal(C.locationRule(r, s).matched, true);
  assert.match(C.locationRule(r, s).reason, /Account based in/);
  s.settings.countrySources = ['account-based-in', 'connected-via']; s.settings.countryMatchMode = 'all';
  assert.equal(C.locationRule(r, s).matched, true);
  s.settings.blockedCountries = ['US']; assert.equal(C.locationRule(r, s).matched, false); assert.match(C.locationRule(r, s).reason, /Connected via/);
  s.settings.blockedCountries = ['SG']; s.settings.countrySources = ['connected-via']; assert.equal(C.countryMatches(r, s), true);
  assert.equal(C.storeCountry('Singapore Android App').code, 'SG');
  assert.equal(C.storeCountry('United States App Store').code, 'US');
  assert.throws(() => C.settings({ countrySources: [] }));
  assert.throws(() => C.settings({ countryMatchMode: 'neither' }));
});
test('country auto-block opt-in is separate from shared-list automation', () => {
  const s=C.initialState();s.settings.countryFiltering=true;s.settings.blockedCountries=['IN'];s.detections=[{handle:'country_demo',countryCode:'IN',location:'India',observedAt:new Date().toISOString()}];
  s.settings.autoBlockOnSync=true;assert.equal(C.automaticHandles(s).includes('country_demo'),false);
  s.settings.autoBlockOnSync=false;s.settings.countryAction='auto';assert.deepEqual(C.automaticHandles(s),['country_demo']);
});
test('PR proposals preserve existing content and require account-specific public evidence', () => {
  const data={version:1,name:'List',description:'Keep this',extra:'preserve',accounts:[{handle:'Existing',category:'spam',reason:'Original',extra:'keep'}]};
  const entry={handle:'New_Account',category:'spam',reason:'Repeated unrelated promotions',evidence:'https://x.com/new_account/status/12345?s=1\nhttps://x.com/new_account/status/67890'};
  const proposal=C.contribution(data,[entry]);const parsed=JSON.parse(proposal.json);assert.equal(parsed.extra,'preserve');assert.deepEqual(parsed.accounts[0],data.accounts[0]);assert.equal(parsed.accounts[1].handle,'new_account');assert.match(proposal.body,/12345/);assert.doesNotMatch(proposal.body,/\?s=1/);
  assert.throws(()=>C.contribution(data,[{...entry,evidence:'https://x.com/someone_else/status/123'}]));
  assert.throws(()=>C.contribution(data,[{...entry,reason:''}]));
  assert.throws(()=>C.contribution(data,[{...entry,evidence:'https://x.com/new_account/status/123'}]));
  assert.equal(C.contribution(data,[{...entry,evidence:'https://x.com/new_account/status/123'}],'Only one representative example available.').additions.length,1);
});
test('region rules match explicit X regions and their members, without reversing a country into a region',()=>{
  const s=C.initialState();s.settings.countryFiltering=true;s.settings.enabled=true;s.settings.blockedCountries=['REGION:SOUTH_ASIA'];
  const row=location=>({handle:'demo',location,countryCode:C.country(location)?.code||'',observedAt:new Date().toISOString()});
  for(const name of ['South Asia','Southern Asia','India','Pakistan','Bangladesh','Sri Lanka'])assert.equal(C.countryMatches(row(name),s),true,name);
  for(const name of ['United States','Europe','Asia','Unknown'])assert.equal(C.countryMatches(row(name),s),false,name);
  s.settings.blockedCountries=['IN'];assert.equal(C.countryMatches(row('South Asia'),s),false);
  s.settings.blockedCountries=['REGION:AFRICA'];assert.equal(C.countryMatches(row('Sub-Saharan Africa'),s),true);assert.equal(C.countryMatches(row('Nigeria'),s),true);
  s.settings.blockedCountries=['REGION:EAST_ASIA_PACIFIC'];assert.equal(C.countryMatches(row('Oceania'),s),true);
});
test('all region members are supported countries, and skipped matches have actionable reasons',()=>{
  for(const r of C.REGIONS)for(const code of r.members)assert.ok(C.country(code),`${r.name}: ${code}`);
  assert.equal(C.region('south_asia').name,'South Asia');assert.equal(C.region('East Asia and Pacific').name,'East Asia & Pacific');
  const s=C.initialState(),r={location:'India',countryCode:'IN',observedAt:new Date().toISOString(),inaccurate:true};
  assert.match(C.locationRule(r,s).reason,/off/);s.settings.countryFiltering=true;s.settings.blockedCountries=['IN'];assert.match(C.locationRule(r,s).reason,/inaccurate/);
  s.settings.countryIncludeInaccurate=true;assert.equal(C.countryMatches(r,s),true);
  assert.equal(C.DEFAULT_SETTINGS.countryMode,'hide');assert.throws(()=>C.settings({countryMode:'none'}));
});
test('account rules: validation, defaults off, and each rule matching on its own', () => {

  const s = C.settings({});
  assert.equal(Object.values(s.accountRules).some(r => r.on), false); assert.equal(s.ruleMode, 'highlight');
  assert.throws(() => C.settings({ ruleMode: 'explode' })); assert.throws(() => C.settings({ accountRules: { age: { days: 0 } } })); assert.throws(() => C.settings({ accountRules: { posts: { on: 'yes' } } }));
  assert.equal(C.settings({ mode: 'highlight' }).mode, 'highlight'); assert.equal(C.settings({ countryMode: 'highlight' }).countryMode, 'highlight');
  const kept = C.settings({ accountRules: { following: { min: 9000 } } }, C.settings({ accountRules: { following: { on: true } } }));
  assert.equal(kept.accountRules.following.on, true); assert.equal(kept.accountRules.following.min, 9000);
  const all = C.settings({ accountRules: { age: { on: true, days: 30 }, defaultAvatar: { on: true }, handleDigits: { on: true, min: 4 }, nameDigits: { on: true, min: 4 }, following: { on: true, min: 5000 }, posts: { on: true, min: 100000 } } }).accountRules;
  const now = Date.parse('2026-12-25T00:00:00Z');
  const m = C.ruleMatch({ handle: 'abc12345', name: 'Ann 2026 99', createdAt: 'Mon Dec 20 00:00:00 +0000 2026', following: 5000, posts: 100000, defaultAvatar: true }, all, now);
  assert.equal(m.reasons.length, 6);
  const none = C.ruleMatch({ handle: 'ann', name: 'Ann', createdAt: 'Mon Jan 01 00:00:00 +0000 2018', following: 10, posts: 5, defaultAvatar: false }, all, now);
  assert.equal(none.matched, false);
  assert.equal(C.ruleMatch({ handle: 'x', createdAt: 'garbage' }, all, now).matched, false, 'bad dates never match');
  assert.equal(C.ruleMatch({ handle: 'abc12345' }, C.DEFAULT_ACCOUNT_RULES, now).matched, false, 'all off by default');
});
