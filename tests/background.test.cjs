const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
require('../extension/core.js');
const core = fs.readFileSync(path.join(__dirname, '../extension/core.js'), 'utf8');
const blocking = fs.readFileSync(path.join(__dirname, '../extension/blocking.js'), 'utf8');
const worker = fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8').replace(/import "\.\/(core|blocking)\.js";/g, '');
const source = 'https://raw.githubusercontent.com/owner/repo/main/accounts.json';
async function harness() {
  const store = { state: { ...SlopCore.initialState(), source: '', remote: { name: 'No list connected', accounts: [] } } }, session = {}, alarms = new Map(), tabs = new Map(), calls = [];
  let listener, fetcher = async () => new Response('{"accounts":[]}');
  const event = () => ({ addListener() {} });
  const storage = data => ({
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(items) { Object.assign(data, structuredClone(items)); },
    async remove(key) { delete data[key]; }, async setAccessLevel() {}
  });
  const chrome = {
    storage: { local: storage(store), session: storage(session) },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
    tabs: { async query() { return []; }, async sendMessage() {}, async create(details) { const tab = { id: tabs.size + 1, ...details }; tabs.set(tab.id, tab); return tab; }, async update(id, details) { Object.assign(tabs.get(id), details); }, onRemoved: event() },
    alarms: { async get(name) { return alarms.get(name); }, async create(name, details) { alarms.set(name, details); }, async clear(name) { return alarms.delete(name); }, onAlarm: event() },
    runtime: { getURL: page => `chrome-extension://test/${page}`, onMessage: { addListener(fn) { listener = fn; } }, onInstalled: event(), onStartup: event() }
  };
  const context = vm.createContext({ chrome, console, URL, Set, Map, Date, Promise, AbortSignal, TextDecoder, TextEncoder, Uint8Array, crypto: require('node:crypto').webcrypto, fetch: async (...args) => { calls.push(args); return fetcher(...args); } });
  vm.runInContext(core, context); vm.runInContext(blocking, context); vm.runInContext(worker, context);
  await new Promise(resolve => setImmediate(resolve));
  const ui = { url: 'chrome-extension://test/dashboard.html' };
  function request(message, sender = ui) { return new Promise(resolve => listener(message, sender, resolve)); }
  async function send(message, sender) { const result = await request(message, sender); if (!result.ok) throw new Error(result.error); return result.data; }
  return { store, session, alarms, tabs, calls, send, request, setFetch(fn) { fetcher = fn; } };
}
test('persists imports and exceptions across settings changes', async () => {
  const h = await harness();
  await h.send({ type: 'IMPORT', data: ['Alice', 'bob'] });
  await h.send({ type: 'ALLOW', handle: 'alice', allowed: true });
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true } });
  assert.equal(h.store.state.local.length, 2);
  assert.equal((await h.send({ type: 'GET_FILTER' })).handles.join(','), 'bob');
  await h.send({ type: 'REMOVE_LOCAL', handle: 'bob' });
  assert.equal(h.store.state.local.length, 1);
});
test('validates and replaces source, schedules sync, supports ETag 304', async () => {
  const h = await harness();
  h.setFetch(async () => new Response(JSON.stringify({ name: 'Community', accounts: ['alice', 'bob'] }), { headers: { etag: 'v1' } }));
  await h.send({ type: 'SET_SOURCE', url: source });
  assert.equal(h.alarms.get('sync').periodInMinutes, 1440);
  await h.send({ type: 'SYNC' });
  assert.equal(h.store.state.remote.accounts.length, 2); assert.equal(h.store.state.sync.added, 2);
  assert.equal(h.calls[0][1].credentials, 'omit'); assert.equal(h.calls[0][1].redirect, 'error');
  h.setFetch(async () => new Response(null, { status: 304 }));
  await h.send({ type: 'SYNC' }); assert.equal(h.calls[1][1].headers['If-None-Match'], 'v1');
  assert.equal(h.store.state.remote.accounts.length, 2); assert.equal(h.store.state.sync.added, 0);
  await h.send({ type: 'SET_SETTINGS', settings: { autoSync: false } }); assert.equal(h.alarms.size, 0);
});
test('sync reconciles removals, preserving personal accounts and allowlist', async () => {
  const h = await harness(); await h.send({ type: 'SET_SOURCE', url: source });
  h.setFetch(async () => new Response('["alice","bob"]')); await h.send({ type: 'SYNC' });
  await h.send({ type: 'IMPORT', data: ['charlie'] }); await h.send({ type: 'ALLOW', handle: 'alice' });
  h.setFetch(async () => new Response('["bob","dave"]')); await h.send({ type: 'SYNC' });
  assert.equal(h.store.state.sync.added, 1); assert.equal(h.store.state.sync.removed, 1);
  assert.equal(h.store.state.local[0].handle, 'charlie'); assert.equal(h.store.state.allowlist[0], 'alice');
});
test('bad JSON, bad records, and HTTP failures keep the last valid list', async () => {
  const h = await harness(); await h.send({ type: 'SET_SOURCE', url: source });
  h.setFetch(async () => new Response('["alice"]')); await h.send({ type: 'SYNC' });
  const success = h.store.state.sync.lastSuccess;
  for (const response of [new Response('<html>bad</html>'), new Response('["bad handle"]'), new Response('no', { status: 404 }), new Response('{}', { headers: { 'content-length': '5000000' } })]) {
    h.setFetch(async () => response);
    await assert.rejects(h.send({ type: 'SYNC' }));
    assert.equal(h.store.state.remote.accounts[0].handle, 'alice');
    assert.equal(h.store.state.sync.lastSuccess, success); assert.ok(h.store.state.sync.error);
  }
});
test('stream size is bounded without trusting content-length', async () => {
  const h = await harness(); await h.send({ type: 'SET_SOURCE', url: source });
  h.setFetch(async () => new Response(' '.repeat(4 * 1024 * 1024 + 1)));
  await assert.rejects(h.send({ type: 'SYNC' }), /4 MB/);
});
test('source changes during fetch cannot overwrite a new source', async () => {
  const h = await harness(); await h.send({ type: 'SET_SOURCE', url: source });
  let resolveFetch; const response = new Promise(resolve => { resolveFetch = resolve; });
  h.setFetch(() => response); const syncing = h.send({ type: 'SYNC' });
  await new Promise(resolve => setImmediate(resolve));
  await h.send({ type: 'SET_SOURCE', url: source.replace('owner', 'another') });
  resolveFetch(new Response('["alice"]'));
  await assert.rejects(syncing, /changed/); assert.equal(h.store.state.remote.accounts.length, 0); assert.equal(h.store.state.sync.error, '');
});
test('concurrent syncs share one fetch and imports are serialized without lost updates', async () => {
  const h = await harness(); await h.send({ type: 'SET_SOURCE', url: source });
  await Promise.all([h.send({ type: 'IMPORT', data: ['alice'] }), h.send({ type: 'IMPORT', data: ['bob'] })]);
  assert.equal(h.store.state.local.length, 2);
  let resolveFetch; h.setFetch(() => new Promise(resolve => { resolveFetch = resolve; }));
  const first = h.send({ type: 'SYNC' }), second = h.send({ type: 'SYNC' }); await new Promise(resolve => setImmediate(resolve));
  resolveFetch(new Response('[]')); await Promise.all([first, second]); assert.equal(h.calls.length, 1);
});
test('rejects untrusted senders and limits content script privileges', async () => {
  const h = await harness();
  assert.equal((await h.request({ type: 'GET_STATE' }, { url: 'https://evil.test' })).ok, false);
  const x = { url: 'https://x.com/home', tab: { id: 5 } };
  assert.equal((await h.request({ type: 'SET_SOURCE', url: source }, x)).ok, false);
  assert.equal((await h.request({ type: 'GET_STATE' }, x)).ok, false);
  assert.equal((await h.request({ type: 'GET_FILTER' }, x)).ok, true);
});
test('accepts extension options in tabs with query strings and fragments, but rejects lookalikes and foreign frames', async () => {
  const h = await harness();
  for (const url of ['chrome-extension://test/dashboard.html?from=options#accounts', 'chrome-extension://test/popup.html#settings']) {
    const sender = { id: 'test', url, tab: { id: 99 }, frameId: 0 };
    assert.equal((await h.request({ type: 'GET_STATE' }, sender)).ok, true);
    assert.equal((await h.request({ type: 'SET_SETTINGS', settings: { enabled: true } }, sender)).ok, true);
  }
  for (const sender of [
    { url: 'chrome-extension://other/dashboard.html', tab: { id: 99 } },
    { url: 'https://test/dashboard.html' },
    { url: 'chrome-extension://test/dashboard.html.evil' },
    { url: 'chrome-extension://test/dashboard.html', id: 'other' },
    { url: 'chrome-extension://test/dashboard.html', frameId: 1 },
    { url: 'https://x.com.evil.test/profile', tab: { id: 99 } }
  ]) assert.equal((await h.request({ type: 'GET_STATE' }, sender)).ok, false);
});
test('existing 1.0 settings gain disabled auto-block defaults and X cannot start arbitrary block queues', async () => {
  const h = await harness(); delete h.store.state.settings.autoBlockOnSync;
  assert.equal((await h.send({ type: 'GET_STATE' })).settings.autoBlockOnSync, false);
  const x = { url: 'https://x.com/alice', tab: { id: 1 } };
  assert.equal((await h.request({ type: 'START_AUTO_BLOCK', handles: ['alice'] }, x)).ok, false);
  await h.send({ type: 'IMPORT', data: ['alice'] });
  const job = await h.send({ type: 'START_AUTO_BLOCK' });
  assert.equal(job.handles[0], 'alice'); assert.equal(h.tabs.get(job.tabId).url, 'https://x.com/alice');
});
test('review queue is scoped to its tab, advances, and is cleared at the end', async () => {
  const h = await harness();
  await h.send({ type: 'REVIEW', handles: ['alice', 'bob'] });
  assert.equal(h.tabs.get(1).url, 'https://x.com/alice');
  const x = { url: 'https://x.com/alice', tab: { id: 1 } };
  assert.equal((await h.send({ type: 'GET_REVIEW' }, x)).index, 0);
  assert.equal(await h.send({ type: 'GET_REVIEW' }, { ...x, tab: { id: 2 } }), null);
  await h.send({ type: 'NEXT_REVIEW' }, x); assert.equal(h.tabs.get(1).url, 'https://x.com/bob');
  assert.equal((await h.send({ type: 'NEXT_REVIEW' }, x)).done, true); assert.equal(Object.keys(h.session).length, 0);
  await assert.rejects(h.send({ type: 'REVIEW', handles: Array(101).fill('a') }));
});
test('records activity and explicit country observations; allowlists override country rules', async () => {
  const h=await harness(), x={url:'https://x.com/country_demo',tab:{id:7}};
  await h.send({type:'SET_SETTINGS',settings:{enabled:true,countryFiltering:true,blockedCountries:['IN']}});
  await h.send({type:'SEEN_ACCOUNTS',accounts:[{handle:'country_demo',hidden:true}]},x);
  assert.equal(h.store.countryActivity.records[0].hiddenPosts,1);assert.equal(h.store.state.detections,undefined);
  await h.send({type:'COUNTRY_OBSERVED',handle:'country_demo',field:'account-based-in',location:'India'},x);
  assert.equal((await h.send({type:'GET_FILTER'})).handles.join(','),'country_demo');
  assert.equal((await h.send({type:'GET_STATE'})).detections[0].countryCode,'IN');
  await h.send({type:'ALLOW',handle:'country_demo',allowed:true});assert.equal((await h.send({type:'GET_FILTER'})).handles.length,0);
  await assert.rejects(h.send({type:'COUNTRY_OBSERVED',handle:'someone_else',field:'account-based-in',location:'India'},x));
  await assert.rejects(h.send({type:'COUNTRY_OBSERVED',handle:'country_demo',field:'bio',location:'India'},x));
});
test('manual location checks use the API and never open a profile tab', async () => {
  const h=await harness(), feed={url:'https://x.com/home',tab:{id:99}};
  const result=await h.send({type:'CHECK_COUNTRY',handle:'alice'});
  assert.equal(result.handle,'alice');assert.equal(h.tabs.size,0);assert.equal(h.session.countryApiManual.handle,'alice');
  const claim=await h.send({type:'COUNTRY_API_CLAIM'},feed);assert.equal(claim.handle,'alice');assert.equal(h.tabs.size,0);
  await h.send({type:'COUNTRY_API_OBSERVED',handle:'alice',token:claim.token,location:'Europe'},feed);
  assert.equal(h.store.countryActivity.records.find(r=>r.handle==='alice').regionCode,'REGION:EUROPE');
  await h.send({type:'STOP_COUNTRY_LOOKUPS'});assert.equal(h.store.state.settings.countryAutoLookup,false);assert.equal(h.session.countryApiManual,undefined);
});
test('X API checks claim unknown authors one at a time and record both location fields', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'alex' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['alex'] }, feed);
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true, countryFiltering: true, countryAutoLookup: true, blockedCountries: ['US'] } });
  const claim = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.ok(claim); assert.equal(claim.handle, 'alex');
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, { url: 'https://x.com/home', tab: { id: 100 } }), null);
  const record = await h.send({ type: 'COUNTRY_API_OBSERVED', handle: 'alex', token: claim.token, location: 'United States', connectedVia: 'Singapore Android App' }, feed);
  assert.equal(record.countryCode, 'US'); assert.equal(record.connectedViaCountryCode, 'SG');
  assert.equal(h.session.countryApiClaim, undefined);
  assert.equal((await h.send({ type: 'GET_FILTER' })).handles.join(','), 'alex');
});
test('rate-limited API checks back off without marking the author as failed', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true, countryFiltering: true, countryAutoLookup: true, blockedCountries: ['US'] } });
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'alex' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['alex'] }, feed);
  const claim = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  const until = Date.now() + 300000;
  await h.send({ type: 'COUNTRY_API_FAILED', handle: 'alex', token: claim.token, error: 'Rate limit exceeded', rateLimited: true, until }, feed);
  assert.equal(h.session.countryApiClaim, undefined);
  assert.equal(h.session.countryApiNextAllowed, until);
  assert.equal(h.store.countryActivity.records.find(row => row.handle === 'alex').lookupError || '', '');
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, feed), null);
  await h.send({ type: 'COUNTRY_API_PAUSE', until: Date.now() + 600000 }, feed);
  assert.ok(h.session.countryApiNextAllowed > until);
});
test('a successful location observation clears an earlier lookup error', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true, countryFiltering: true, countryAutoLookup: true, blockedCountries: ['US'] } });
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'alex' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['alex'] }, feed);
  const claim = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  await h.send({ type: 'COUNTRY_API_FAILED', handle: 'alex', token: claim.token, error: 'X API failed' }, feed);
  assert.ok(h.store.countryActivity.records.find(row => row.handle === 'alex').lookupError);
  await h.send({ type: 'COUNTRY_OBSERVED', handle: 'alex', field: 'account-based-in', location: 'United States' }, { url: 'https://x.com/alex', tab: { id: 7 } });
  const record = h.store.countryActivity.records.find(row => row.handle === 'alex');
  assert.equal(record.lookupError, ''); assert.equal(record.countryCode, 'US');
});
test('verified manual history is searchable data and PR preparation reads fresh JSON without a GitHub token', async () => {
  const h=await harness(), x={url:'https://x.com/blocked_demo',tab:{id:7}};
  await h.send({type:'RECORD_MANUAL_BLOCK',handle:'blocked_demo',owner:'viewer'},x);
  const history=await h.send({type:'GET_BLOCK_HISTORY'});assert.equal(history.accounts.viewer[0],'blocked_demo');assert.equal(history.details[0].source,'profile-verification');
  h.setFetch(async()=>new Response(JSON.stringify({version:1,name:'Remote',accounts:['existing']})));
  const entry={handle:'blocked_demo',category:'spam',reason:'Repeated irrelevant promotions',evidence:'https://x.com/blocked_demo/status/1234\nhttps://x.com/blocked_demo/status/5678'};
  const proposal=await h.send({type:'PREPARE_PR',entries:[entry]});assert.equal(JSON.parse(proposal.json).accounts.length,2);assert.doesNotMatch(proposal.body,/viewer/);
  assert.equal(h.calls.at(-1)[1].credentials,'omit');assert.equal(h.calls.at(-1)[0],SlopCore.DEFAULT_SOURCE);
  await assert.rejects(h.send({type:'PREPARE_PR',entries:[{...entry,handle:'unrecorded'}]}));
  assert.equal((await h.request({type:'PREPARE_PR',entries:[entry]},x)).ok,false);
});
test('author badges get facts from X data and the list, and drive lookups even with country rules off', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'alex' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['alex'] }, feed);
  // Country filtering is off by default; badges still queue location checks.
  const claim = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(claim.handle, 'alex');
  await h.send({ type: 'COUNTRY_API_OBSERVED', handle: 'alex', token: claim.token, location: 'India', connectedVia: 'United States App Store' }, feed);
  await h.send({ type: 'IMPORT', data: [{ handle: 'slop_demo', category: 'ai-slop' }] });
  const data = await h.send({ type: 'GET_BADGES', handles: ['alex', 'slop_demo', 'nobody_here'] }, feed);
  assert.equal(data.enabled, true);
  assert.equal(data.accounts.alex.location, 'India'); assert.equal(data.accounts.alex.countryCode, 'IN');
  assert.equal(data.accounts.alex.connectedViaCountry, 'United States');
  assert.equal(data.accounts.slop_demo.category, 'ai-slop');
  assert.equal(data.accounts.nobody_here, undefined);
  await assert.rejects(h.send({ type: 'BADGE_AUTOMATED', handle: 'alex', automated: true }, feed));
  await h.send({ type: 'BADGE_AUTOMATED', handle: 'alex', automated: true }, { url: 'https://x.com/alex', tab: { id: 99 } });
  assert.equal((await h.send({ type: 'GET_BADGES', handles: ['alex'] }, feed)).accounts.alex.automated, true);
  // A later location result keeps the Automated fact.
  await h.send({ type: 'COUNTRY_OBSERVED', handle: 'alex', field: 'account-based-in', location: 'India' }, { url: 'https://x.com/alex', tab: { id: 7 } });
  assert.equal((await h.send({ type: 'GET_BADGES', handles: ['alex'] }, feed)).accounts.alex.automated, true);
  // Turning badges off stops badge data and badge-driven lookups.
  await h.send({ type: 'SET_SETTINGS', settings: { badges: false } });
  assert.equal((await h.send({ type: 'GET_BADGES', handles: ['alex'] }, feed)).enabled, false);
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'bea' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['bea'] }, feed);
  delete h.session.countryApiNextAt;
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, feed), null);
});

test('lookups are lazy: only on-screen authors, saved locations reused, and pacing follows X limits', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'offscreen' }, { handle: 'onscreen' }] }, feed);
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, feed), null, 'loaded but never on screen: no lookup');
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['onscreen'] }, feed);
  const claim = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(claim.handle, 'onscreen');
  // Plenty left: short pause. Nearly spent: spread over the reset window.
  await h.send({ type: 'COUNTRY_API_OBSERVED', handle: 'onscreen', token: claim.token, location: 'India', remaining: 40, resetAt: Date.now() + 600000 }, feed);
  assert.ok(h.session.countryApiNextAt - Date.now() <= 3100);
  // Saved location: on screen again, but never looked up again.
  delete h.session.countryApiNextAt;
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['onscreen'] }, feed);
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, feed), null);
  // Most recently scrolled-to author goes first; pacing slows as the allowance runs out.
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['first'] }, feed);
  await new Promise(r => setTimeout(r, 5));
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['second'] }, feed);
  const next = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(next.handle, 'second');
  await h.send({ type: 'COUNTRY_API_OBSERVED', handle: 'second', token: next.token, location: 'Europe', remaining: 5, resetAt: Date.now() + 600000 }, feed);
  const pause = h.session.countryApiNextAt - Date.now();
  assert.ok(pause > 100000 && pause <= 120000, 'about (reset - now) / remaining, capped at 2 minutes');
  // An expired observation is refreshed when it scrolls back into view.
  const row = h.store.countryActivity.records.find(r => r.handle === 'onscreen');
  row.observedAt = new Date(Date.now() - 8 * 86400000).toISOString(); row.lastChecked = row.observedAt;
  delete h.session.countryApiNextAt; delete h.session.countryApiClaim;
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['onscreen'] }, feed);
  assert.equal((await h.send({ type: 'COUNTRY_API_CLAIM' }, feed)).handle, 'onscreen');
});
test('Block button and auto-block switch: matches queue one at a time, append to a running queue, and non-matches are refused', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'IMPORT', data: ['alice', 'bob', 'carol'] });
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true } });
  assert.equal((await h.send({ type: 'GET_FILTER' }, feed)).autoBlockHandles.length, 0);
  const job = await h.send({ type: 'BLOCK_MATCH', handle: 'alice' }, feed);
  assert.equal(job.handles.join(','), ['alice'].join(',')); assert.equal(h.tabs.size, 1);
  const appended = await h.send({ type: 'BLOCK_MATCH', handle: 'bob' }, feed);
  assert.equal(appended.handles.join(','), ['alice', 'bob'].join(',')); assert.equal(h.tabs.size, 1, 'no second queue tab');
  assert.equal((await h.send({ type: 'BLOCK_MATCH', handle: 'bob' }, feed)).handles.join(','), ['alice', 'bob'].join(','));
  await assert.rejects(h.send({ type: 'BLOCK_MATCH', handle: 'stranger' }, feed), /no longer matches/);
  await h.send({ type: 'ALLOW', handle: 'carol', allowed: true });
  await assert.rejects(h.send({ type: 'BLOCK_MATCH', handle: 'carol' }, feed), /no longer matches/);
  // The popup switch turns on automatic blocking for list and country rules.
  await h.send({ type: 'SET_SETTINGS', settings: { autoBlockOnSync: true, countryAction: 'auto' } });
  assert.equal([...(await h.send({ type: 'GET_FILTER' }, feed)).autoBlockHandles].sort().join(','), 'alice,bob');
});
test('allowlisted people skip hiding, country rules, auto-block and the Block button, and show as allowed in badges', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'IMPORT', data: ['alice', 'bob'] });
  await h.send({ type: 'SET_SETTINGS', settings: { enabled: true } });
  await h.send({ type: 'ALLOW', handle: 'alice', allowed: true }, feed);
  await h.send({ type: 'ALLOW', handle: 'pal', allowed: true }, feed);
  assert.equal((await h.send({ type: 'GET_FILTER' }, feed)).handles.join(','), 'bob');
  await h.send({ type: 'SET_SETTINGS', settings: { autoBlockOnSync: true, countryAction: 'auto' } });
  assert.equal(h.session.autoBlockJob.handles.join(','), 'bob', 'auto-block queue skips allowed');
  assert.equal((await h.send({ type: 'GET_FILTER' }, feed)).autoBlockHandles.join(','), 'bob');
  await assert.rejects(h.send({ type: 'BLOCK_MATCH', handle: 'alice' }, feed));
  const badges = await h.send({ type: 'GET_BADGES', handles: ['alice', 'pal', 'bob'] }, feed);
  assert.equal(badges.accounts.alice.allowed, true); assert.equal(badges.accounts.pal.allowed, true); assert.equal(badges.accounts.bob.allowed, false);
  // Country rules: an allowed account matching a selected country is not filtered.
  await h.send({ type: 'SET_SETTINGS', settings: { countryFiltering: true, blockedCountries: ['IN'] } });
  await h.send({ type: 'COUNTRY_OBSERVED', handle: 'pal', field: 'account-based-in', location: 'India' }, { url: 'https://x.com/pal', tab: { id: 7 } });
  const filter = await h.send({ type: 'GET_FILTER' }, feed);
  assert.equal(filter.handles.includes('pal'), false); assert.equal(filter.countryMatches.some(m => m.handle === 'pal'), false);
});
test('location API ID: learned from X, outdated IDs stop lookups until X shows a new one', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'alex' }] }, feed); await h.send({ type: 'VISIBLE_AUTHORS', handles: ['alex'] }, feed);
  const first = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(first.queryId, 'TzOG2twZEfhr9KmClvVVqA', 'default ID before anything is learned');
  assert.equal(await h.send({ type: 'API_QUERY_STALE', id: 'SomethingElse12345' }, feed), false, 'only the ID in use can be marked stale');
  assert.equal(await h.send({ type: 'API_QUERY_STALE', id: first.queryId }, feed), true);
  assert.equal(h.session.countryApiClaim, undefined, 'claim released, author not marked failed');
  assert.equal(h.store.countryActivity.records.find(r => r.handle === 'alex').lookupError || '', '');
  delete h.session.countryApiNextAt;
  assert.equal(await h.send({ type: 'COUNTRY_API_CLAIM' }, feed), null, 'no calls while the ID is outdated');
  assert.equal((await h.send({ type: 'GET_STATE' })).xApi.broken, true);
  assert.equal(await h.send({ type: 'API_QUERY_ID_LEARNED', id: first.queryId }, feed), false, 'our own outdated request cannot clear the flag');
  assert.equal((await h.send({ type: 'GET_STATE' })).xApi.broken, true);
  // After an hour the outdated ID gets one retry; a success clears the flag.
  h.store.xApi.brokenAt = new Date(Date.now() - 3700000).toISOString();
  const retry = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(retry.queryId, first.queryId);
  await h.send({ type: 'COUNTRY_API_OBSERVED', handle: retry.handle, token: retry.token, location: 'Serbia' }, feed);
  assert.equal((await h.send({ type: 'GET_STATE' })).xApi.broken, false);
  await h.send({ type: 'API_QUERY_STALE', id: first.queryId }, feed);
  delete h.session.countryApiNextAt;
  await h.send({ type: 'VISIBLE_AUTHORS', handles: ['bea'] }, feed);
  await assert.rejects(h.send({ type: 'API_QUERY_ID_LEARNED', id: 'bad id!' }, feed));
  assert.equal(await h.send({ type: 'API_QUERY_ID_LEARNED', id: 'NewQueryId_abc123' }, feed), true);
  const next = await h.send({ type: 'COUNTRY_API_CLAIM' }, feed);
  assert.equal(next.queryId, 'NewQueryId_abc123'); assert.equal((await h.send({ type: 'GET_STATE' })).xApi.broken, false);
  assert.equal(await h.send({ type: 'API_QUERY_ID_LEARNED', id: 'NewQueryId_abc123' }, feed), false, 'same ID is a no-op');
});
test('PR helper targets the connected list, not a hardcoded repository', async () => {
  const h = await harness();
  h.store.blockHistory = { owner: 'me', accounts: { me: ['abc'] } };
  h.store.state.source = 'https://raw.githubusercontent.com/someone/lists/main/mine.json';
  h.setFetch?.(async () => new Response(JSON.stringify({ name: 'my-list', accounts: [] })));
  const proposal = await h.send({ type: 'PREPARE_PR', entries: [{ handle: 'abc', category: 'spam', reason: 'spams links', evidence: 'https://x.com/abc/status/1 https://x.com/abc/status/2' }] });
  assert.equal(proposal.editorUrl, 'https://github.com/someone/lists/edit/main/mine.json');
  assert.match(proposal.title, /to my-list$/);
});
test('flag SVGs are served only for known country codes, from the extension files', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  h.setFetch(async url => new Response(String(url).endsWith('/flags/in.svg') ? '<svg>IN</svg>' : 'nope', { status: String(url).endsWith('/flags/in.svg') ? 200 : 404 }));
  const flags = await h.send({ type: 'GET_FLAGS', codes: ['in', 'ZZ', '../core', 'US'] }, feed);
  assert.equal(flags.IN, '<svg>IN</svg>'); assert.equal(flags.US, ''); assert.equal('ZZ' in flags, false); assert.equal(Object.keys(flags).length, 2);
  assert.ok(h.calls.every(([url]) => /^chrome-extension:\/\/test\/flags\/[a-z]{2}\.svg$/.test(String(url))));
  await assert.rejects(h.send({ type: 'GET_FLAGS', codes: new Array(51).fill('IN') }, feed));
});
test('page filter carries account rules and allowlist; caught summary groups locations', async () => {
  const h = await harness(), feed = { url: 'https://x.com/home', tab: { id: 99 } };
  await h.send({ type: 'SET_SETTINGS', settings: { accountRules: { age: { on: true, days: 7 } }, ruleMode: 'collapse' } });
  await h.send({ type: 'ALLOW', handle: 'pal', allowed: true });
  const filter = await h.send({ type: 'GET_FILTER' }, feed);
  assert.equal(filter.ruleMode, 'collapse'); assert.equal(filter.accountRules.age.days, 7); assert.equal(filter.accountRules.age.on, true); assert.equal(filter.allowlist.join(), 'pal');
  await h.send({ type: 'SEEN_ACCOUNTS', accounts: [{ handle: 'one', highlighted: true }, { handle: 'one', hidden: true }, { handle: 'two', collapsed: true }] }, feed);
  const caught = await h.send({ type: 'GET_CAUGHT' });
  assert.equal(caught.total, 3); assert.equal(caught.locations, 0); assert.ok(caught.since);
  await assert.rejects(h.send({ type: 'GET_CAUGHT' }, feed), 'pages on x.com cannot read the summary');
});
