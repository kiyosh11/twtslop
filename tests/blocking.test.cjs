const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../extension/core.js');
require('../extension/blocking.js');
function harness() {
  const state = SlopCore.initialState();
  state.remote = SlopCore.parseList(['alice', 'bob', 'charlie']);
  const session = {}, local = {}, tabs = new Map(), signals = [];
  const storage = data => ({ async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; }, async set(items) { Object.assign(data, structuredClone(items)); } });
  const chrome = { storage: { session: storage(session), local: storage(local) }, tabs: {
    async create(details) { const tab = { id: tabs.size + 1, ...details }; tabs.set(tab.id, tab); return tab; },
    async update(id, details) { if (!tabs.has(id)) throw new Error('Tab closed'); Object.assign(tabs.get(id), details); },
    async sendMessage(id, message) { signals.push({ id, message }); }
  } };
  const blocker = createSlopBlocker({ chrome, core: SlopCore, getState: async () => structuredClone(state) });
  const sender = (job, handle = job.handles[job.index]) => ({ tab: { id: job.tabId }, url: `https://x.com/${handle}` });
  const message = (job, extra = {}) => ({ jobId: job.id, handle: job.handles[job.index], ...extra });
  return { blocker, state, session, local, tabs, signals, sender, message };
}
test('explicit queue respects categories and allowlist, and cannot be duplicated', async () => {
  const h = harness(); h.state.allowlist = ['bob'];
  const job = await h.blocker.start(); assert.deepEqual(job.handles, ['alice', 'charlie']);
  assert.equal(h.tabs.get(job.tabId).url, 'https://x.com/alice');
  await assert.rejects(h.blocker.start(), /current/);
  assert.equal(await h.blocker.claim({ tab: { id: 44 }, url: 'https://x.com/alice' }), null);
  assert.equal((await h.blocker.claim(h.sender(job))).id, job.id);
  assert.equal(await h.blocker.claim(h.sender(job, 'bob')), null);
  assert.equal((await h.blocker.status()).status, 'paused');
});
test('every step rechecks eligibility, profile, account owner, and paused state', async () => {
  const h = harness(), job = await h.blocker.start(['alice']);
  assert.equal((await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job))).skip, false);
  h.state.allowlist = ['alice'];
  assert.equal((await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job))).skip, true);
  await assert.rejects(h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job, 'bob')), /profile/);
  await h.blocker.control('pause');
  await assert.rejects(h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job)), /paused/);
});
test('account switch pauses the queue instead of blocking as a different user', async () => {
  const h = harness(), job = await h.blocker.start(['alice']);
  await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job));
  await assert.rejects(h.blocker.step(h.message(job, { owner: 'someone_else' }), h.sender(job)), /changed/);
  assert.equal((await h.blocker.status()).status, 'paused');
});
test('records verified results and advances only from the expected tab and previous profile', async () => {
  const h = harness(); let job = await h.blocker.start(['alice', 'bob']);
  await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job));
  const original = structuredClone(job);
  job = await h.blocker.report(h.message(job, { result: 'blocked' }), h.sender(job));
  assert.deepEqual(h.local.blockHistory.accounts.me, ['alice']);
  assert.equal(job.index, 1);
  await assert.rejects(h.blocker.next({ jobId: job.id, index: 1 }, h.sender(job, 'charlie')), /advance/);
  await h.blocker.next({ jobId: job.id, index: 1 }, h.sender(original));
  assert.equal(h.tabs.get(job.tabId).url, 'https://x.com/bob');
  await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job));
  job = await h.blocker.report(h.message(job, { result: 'already-blocked' }), h.sender(job));
  assert.equal(job.status, 'completed'); assert.equal(job.results.length, 2);
  await assert.rejects(h.blocker.report(h.message(original, { result: 'blocked' }), h.sender(original)), /paused|stopped/);
});
test('failure pauses without recording success; close, resume, pause-in-tab, and stop work', async () => {
  const h = harness(), job = await h.blocker.start(['alice']);
  await h.blocker.report(h.message(job, { result: 'error', error: 'X rate limit' }), h.sender(job));
  assert.equal((await h.blocker.status()).status, 'paused'); assert.equal(h.local.blockHistory, undefined);
  await h.blocker.control('resume');
  await h.blocker.tabClosed(job.tabId); assert.equal((await h.blocker.status()).status, 'paused');
  h.tabs.delete(job.tabId); await h.blocker.control('resume');
  const resumed = await h.blocker.status(); assert.equal(resumed.status, 'running');
  await assert.rejects(h.blocker.pauseFromTab({ jobId: resumed.id }, { tab: { id: 99 } }), /active/);
  await h.blocker.pauseFromTab({ jobId: resumed.id }, h.sender(resumed)); assert.equal((await h.blocker.status()).status, 'paused');
  await h.blocker.control('stop'); assert.equal((await h.blocker.status()).status, 'stopped');
  await assert.rejects(h.blocker.control('resume'), /ended/);
});
test('auto-block after updates is opt-in and history prevents repeated sync blocks', async () => {
  const h = harness(); await h.blocker.reconcile(); assert.equal(await h.blocker.status(), null);
  h.state.settings.autoBlockOnSync = true;
  h.local.blockHistory = { owner: 'me', accounts: { me: ['alice', 'bob'] } };
  await h.blocker.reconcile(); const job = await h.blocker.status();
  assert.deepEqual(job.handles, ['charlie']); assert.equal(job.origin, 'sync');
  h.state.settings.autoBlockOnSync = false; await h.blocker.reconcile(); assert.equal((await h.blocker.status()).status, 'paused');
  await h.blocker.control('stop'); h.state.settings.autoBlockOnSync = true; await h.blocker.reconcile(); assert.equal((await h.blocker.status()).status, 'stopped');
  await h.blocker.reconcile(true); assert.equal((await h.blocker.status()).status, 'running');
});
test('scheduled blocking stays bound to its previously verified X account', async () => {
  const h = harness(); h.state.settings.autoBlockOnSync = true;
  h.local.blockHistory = { owner: 'me', accounts: { me: ['alice'] } };
  await h.blocker.reconcile(); const job = await h.blocker.status();
  assert.equal(job.owner, 'me');
  await assert.rejects(h.blocker.step(h.message(job, { owner: 'someone_else' }), h.sender(job)), /changed/);
  assert.equal((await h.blocker.status()).status, 'paused');
});
test('self-blocking is skipped and valid prototype-like owner handles do not corrupt history', async () => {
  const h = harness(), job = await h.blocker.start(['alice']);
  assert.equal((await h.blocker.step(h.message(job, { owner: 'alice' }), h.sender(job))).skip, true);
  await h.blocker.control('stop'); const next = await h.blocker.start(['bob']);
  await h.blocker.step(h.message(next, { owner: 'constructor' }), h.sender(next));
  await h.blocker.report(h.message(next, { result: 'blocked' }), h.sender(next));
  assert.deepEqual(h.local.blockHistory.accounts.constructor, ['bob']);
});
test('turning off country automation removes country-only accounts from an automatic queue',async()=>{
  const h=harness();h.state.settings.countryFiltering=true;h.state.settings.blockedCountries=['IN'];h.state.settings.countryAction='auto';h.state.settings.autoBlockOnSync=true;
  h.state.detections=[{handle:'country_demo',countryCode:'IN',location:'India',observedAt:new Date().toISOString()}];
  h.local.blockHistory={owner:'me',accounts:{me:['alice','bob','charlie']}};
  await h.blocker.reconcile();const job=await h.blocker.status();assert.deepEqual(job.handles,['country_demo']);
  h.state.settings.countryAction='profile';assert.equal((await h.blocker.step(h.message(job,{owner:'me'}),h.sender(job))).skip,true);
});
test('accounts added with Block are blocked even inside an automatic queue, and append to it', async () => {
  const h = harness();
  h.state.settings.autoBlockOnSync = true;
  h.state.remote = SlopCore.parseList(['alice']);
  await h.blocker.reconcile();
  let job = await h.blocker.status();
  assert.equal(job.origin, 'sync'); assert.equal(job.handles.join(','), 'alice');
  // dave matches a country rule set to "ask": eligible for Block, not chosen automatically.
  h.state.settings.countryFiltering = true; h.state.settings.blockedCountries = ['IN']; h.state.settings.countryAction = 'prompt';
  h.state.detections = [{ handle: 'dave', location: 'India', countryCode: 'IN', observedAt: new Date().toISOString() }];
  assert.equal(SlopCore.automaticHandles(h.state).includes('dave'), false);
  job = await h.blocker.enqueue(['dave']);
  assert.equal(job.handles.join(','), 'alice,dave'); assert.equal(job.manual.join(','), 'dave');
  assert.equal(h.tabs.size, 1, 'no second queue tab');
  assert.equal((await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job))).skip, false);
  job = await h.blocker.report(h.message(job, { result: 'blocked' }), h.sender(job));
  assert.equal(job.handles[job.index], 'dave');
  assert.equal((await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job))).skip, false, 'user-chosen account is not skipped');
  // Not eligible any more (allowlisted) -> skipped even though it was chosen.
  h.state.allowlist = ['dave'];
  assert.equal((await h.blocker.step(h.message(job, { owner: 'me' }), h.sender(job))).skip, true);
});
