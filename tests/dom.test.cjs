const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'extension', name), 'utf8');
const tick = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
function click(window, element) { assert.ok(element, 'Control must exist'); element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); }
async function dashboard(pageName = 'dashboard.html') {
  const dom = new JSDOM(source(pageName), { url: `chrome-extension://test/${pageName}`, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, events = [], session = {}, local = {}, tabs = new Map();
  let receiver;
  function area(data, name = 'local') { return {
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(items) { for (const [key, value] of Object.entries(items)) { data[key] = structuredClone(value); for (const fn of events) fn({ [key]: { newValue: structuredClone(value) } }, name); } },
    async remove(key) { delete data[key]; }, async setAccessLevel() {}
  }; }
  const event = () => ({ addListener() {} });
  w.chrome = {
    runtime: { getURL: page => `chrome-extension://test/${page}`, onInstalled: event(), onStartup: event(), onMessage: { addListener(fn) { receiver = fn; } }, async sendMessage(message) { return new Promise(resolve => receiver(message, { id: 'test', url: `chrome-extension://test/${pageName}?from=options#library`, frameId: 0, tab: { id: 999 } }, resolve)); } },
    storage: { local: area(local), session: area(session, 'session'), onChanged: { addListener(fn) { events.push(fn); } } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
    alarms: { async get() {}, async create() {}, async clear() {}, onAlarm: event() },
    tabs: { async query() { return []; }, async sendMessage() {}, async create(details) { const tab = { id: tabs.size + 1, ...details }; tabs.set(tab.id, tab); return tab; }, async update(id, details) { Object.assign(tabs.get(id), details); }, onRemoved: event() }
  };
  w.AbortSignal = AbortSignal; w.TextDecoder = TextDecoder; w.TextEncoder = TextEncoder;
  w.fetch = async () => new Response(fs.readFileSync(path.join(root, 'extension/examples/accounts.json'), 'utf8'));
  w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function (value) { if (value !== undefined) this.returnValue = value; this.open = false; this.dispatchEvent(new w.Event('close')); };
  w.document.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button?.form?.getAttribute('method') === 'dialog') { e.preventDefault(); button.closest('dialog').close(button.value); }
  });
  w.eval(source('core.js'));
  w.eval(source('blocking.js'));
  w.eval(source('background.js').replace(/import "\.\/(core|blocking)\.js";/g, ''));
  await tick();
  await w.eval(`(async () => {${source(pageName === 'popup.html' ? 'popup.js' : 'dashboard.js')}\n})()`);
  if (pageName === 'dashboard.html') await w.eval(`(async () => {${source('activity-ui.js')}\n})()`);
  const $ = id => w.document.getElementById(id);
  function submit(id) { $(id).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); }
  const request=(message,sender)=>new Promise(resolve=>receiver(message,sender,resolve));
  return { dom, w, $, local, session, tabs, submit, request };
}
test('dashboard renders starter accounts, adds personal accounts, searches, and allowlists safely', async () => {
  const h = await dashboard();
  try {
    assert.equal(h.$('stat-total').textContent, '8'); assert.equal(h.$('enabled').checked, false);
    assert.equal(h.$('account-rows').children.length, 8);
    click(h.w, h.$('add-button')); await tick(); assert.equal(h.$('add-dialog').open, true);
    h.$('add-handle').value = '@Test_Account'; h.$('add-reason').value = '<img src=x onerror=alert(1)>';
    h.submit('add-form'); await tick();
    assert.equal(h.$('add-dialog').open, false); assert.equal(h.$('stat-total').textContent, '9');
    assert.equal(h.$('account-rows').querySelector('img'), null, 'Remote metadata must render as text');
    h.$('search').value = 'test_account'; h.$('search').dispatchEvent(new h.w.Event('input')); await tick();
    assert.equal(h.$('account-rows').children.length, 1);
    click(h.w, h.$('account-rows').querySelector('button[aria-label^="Always allow"]')); await tick();
    assert.equal(h.$('stat-allowed').textContent, '1'); assert.match(h.$('account-rows').textContent, /Allowlisted/);
    h.$('status-filter').value = 'filtered'; h.$('status-filter').dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.$('account-rows').children.length, 0); assert.equal(h.$('empty-title').textContent, 'No matching accounts.');
  } finally { h.dom.window.close(); }
});
test('review uses a confirmation dialog, Escape cancels repeated review, and settings persist', async () => {
  const h = await dashboard();
  try {
    click(h.w, h.$('account-rows').querySelector('.row-actions button:not(.mini)')); await tick();
    assert.equal(h.$('confirm-dialog').open, true);
    click(h.w, h.$('confirm-action')); await tick(); assert.equal(h.tabs.size, 1);
    click(h.w, h.$('account-rows').querySelector('.row-actions button:not(.mini)')); await tick();
    h.$('confirm-dialog').close(); await tick(); assert.equal(h.tabs.size, 1, 'Closing with Escape must not reuse previous confirmation');
    h.$('enabled').checked = true; h.$('enabled').dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.local.state.settings.enabled, true);
    const mode = h.w.document.querySelector('input[name="mode"][value="hide"]'); mode.checked = true; mode.dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.local.state.settings.mode, 'hide');
    const spam = h.w.document.querySelector('[data-category-setting][value="spam"]'); spam.checked = false; spam.dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.local.state.settings.categories.includes('spam'), false);
  } finally { h.dom.window.close(); }
});
test('disconnect clears the shared starter list; example loading is explicit and leaves filtering off', async () => {
  const h = await dashboard();
  try {
    click(h.w, h.$('disconnect-button')); await tick(); click(h.w, h.$('confirm-action')); await tick();
    assert.equal(h.$('stat-total').textContent, '0'); assert.equal(h.local.state.source, '');
    click(h.w, h.$('load-example')); await tick(); click(h.w, h.$('confirm-action')); await tick();
    assert.equal(h.$('stat-total').textContent, '8'); assert.equal(h.local.state.settings.enabled, false);
  } finally { h.dom.window.close(); }
});
test('dashboard starts auto-blocking only after confirmation and exposes pause/resume/stop', async () => {
  const h = await dashboard();
  try {
    click(h.w, h.$('auto-block-list')); await tick();
    assert.equal(h.tabs.size, 0); assert.equal(h.$('confirm-dialog').open, true);
    click(h.w, h.$('confirm-action')); await tick();
    assert.equal(h.tabs.size, 1); assert.equal(h.session.autoBlockJob.status, 'running');
    assert.equal(h.$('auto-block-panel').hidden, false); assert.equal(h.$('pause-auto-block').hidden, false);
    click(h.w, h.$('pause-auto-block')); await tick(); assert.equal(h.session.autoBlockJob.status, 'paused');
    click(h.w, h.$('resume-auto-block')); await tick(); assert.equal(h.session.autoBlockJob.status, 'running');
    click(h.w, h.$('stop-auto-block')); await tick(); assert.equal(h.session.autoBlockJob.status, 'stopped');
    assert.equal(h.local.state.settings.autoBlockOnSync, false);
  } finally { h.dom.window.close(); }
});
test('automatic blocking after sync requires a separate opt-in', async () => {
  const h = await dashboard();
  try {
    const control = h.$('auto-block-sync');
    assert.equal(control.checked, false);
    control.checked = true; control.dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.tabs.size, 0); h.$('confirm-dialog').close(); await tick(); assert.equal(control.checked, false);
    control.checked = true; control.dispatchEvent(new h.w.Event('change')); await tick(); click(h.w, h.$('confirm-action')); await tick();
    assert.equal(h.local.state.settings.autoBlockOnSync, true); assert.equal(h.session.autoBlockJob.origin, 'sync');
  } finally { h.dom.window.close(); }
});
test('refined popup shows accurate source and counts, toggles filtering, syncs, and can stop a queue', async () => {
  const h = await dashboard('popup.html');
  try {
    assert.equal(h.$('popup-total').textContent, '8'); assert.equal(h.$('popup-ready').textContent, '8');
    assert.equal(h.$('popup-source-name').textContent, 'twtslop'); assert.equal(h.$('popup-enabled').checked, false);
    assert.equal(h.$('popup-country-enabled').disabled,true); assert.match(h.$('popup-country-detail').textContent,/Choose countries/);
    h.$('popup-enabled').checked = true; h.$('popup-enabled').dispatchEvent(new h.w.Event('change')); await tick();
    assert.equal(h.local.state.settings.enabled, true); assert.match(h.$('popup-status').textContent, /protected/);
    await h.w.chrome.runtime.sendMessage({type:'SET_SETTINGS',settings:{blockedCountries:['US'],countryFiltering:true}});await tick();
    assert.equal(h.$('popup-country-enabled').checked,true);assert.equal(h.$('popup-country-enabled').disabled,false);assert.match(h.$('popup-country-detail').textContent,/1 rule/);
    h.$('popup-country-enabled').checked=false;h.$('popup-country-enabled').dispatchEvent(new h.w.Event('change'));await tick();
    assert.equal(h.local.state.settings.countryFiltering,false);
    await h.w.chrome.runtime.sendMessage({ type: 'START_AUTO_BLOCK', handles: ['vineerpasam'] }); await tick();
    assert.equal(h.$('popup-queue').hidden, false);
    click(h.w, h.$('popup-stop-queue')); await tick(); assert.equal(h.$('popup-queue').hidden, true);
    click(h.w, h.$('popup-sync-button')); await tick();
    assert.match(h.$('popup-sync').textContent, /Synced just now/); assert.equal(h.$('popup-total').textContent, '8');
  } finally { h.dom.window.close(); }
});
test('content script handles live DOM changes, quoted authors, placeholders, allowlist, and mode changes', async () => {
  const css = source('content.css');
  const dom = new JSDOM(`<html><head><style>${css}</style></head><body><div id="feed"></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, listeners = [], shadows = new WeakMap();
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  let filter = { enabled: true, mode: 'collapse', handles: ['blocked_demo'] };
  w.chrome = { runtime: { async sendMessage(message) {
    if (message.type === 'GET_FILTER') return { ok: true, data: structuredClone(filter) };
    if (message.type === 'ALLOW') { filter.handles = filter.handles.filter(x => x !== message.handle); return { ok: true }; }
    return { ok: true, data: null };
  }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  function article(handle, id, quote = null) {
    const element = w.document.createElement('article'); element.dataset.testid = 'tweet';
    element.innerHTML = `<div data-testid="User-Name"><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time>Now</time></a></div><div data-testid="tweetText">Post ${id}</div>`;
    if (quote) { const quoted = w.document.createElement('div'); quoted.innerHTML = `<div data-testid="User-Name"><a href="/${quote}">@${quote}</a></div>`; element.append(quoted); }
    w.document.getElementById('feed').append(element); return element;
  }
  async function refresh() { listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await tick(150); }
  try {
    const blocked = article('blocked_demo', '1'), good = article('good_demo', '2', 'blocked_demo');
    w.eval(source('core.js')); w.eval(source('content.js')); await tick(160);
    assert.equal(blocked.classList.contains('slop-shield-collapsed'), true);
    assert.equal(w.getComputedStyle(blocked.firstElementChild).display, 'none');
    assert.equal(good.classList.contains('slop-shield-collapsed'), false);
    // X rewrites className on hover/re-render; the post must stay collapsed.
    blocked.className = 'css-x r-hover';
    assert.equal(w.getComputedStyle(blocked.firstElementChild).display, 'none');
    // X re-rendering can also drop the card; it must come back.
    blocked.querySelector('slop-shield-card').remove(); await tick(150);
    assert.ok(blocked.querySelector('slop-shield-card'));
    assert.equal(blocked.classList.contains('slop-shield-collapsed'), true);
    const card = blocked.querySelector('slop-shield-card');
    click(w, shadows.get(card).querySelector('button')); await tick(); assert.equal(blocked.classList.contains('slop-shield-collapsed'), false);
    const added = article('blocked_demo', '3'); await tick(150); assert.equal(added.classList.contains('slop-shield-collapsed'), true);
    added.querySelector('a').setAttribute('href', '/good_demo'); await tick(150); assert.equal(added.classList.contains('slop-shield-collapsed'), false);
    added.querySelector('a').setAttribute('href', '/blocked_demo'); await tick(150);
    const allowCard = added.querySelector('slop-shield-card'); click(w, shadows.get(allowCard).querySelectorAll('button')[1]); await tick(150);
    assert.equal(added.classList.contains('slop-shield-collapsed'), false);
    filter.handles = ['blocked_demo']; filter.mode = 'hide'; await refresh(); assert.equal(w.getComputedStyle(added).display, 'none');
    filter.enabled = false; await refresh(); assert.notEqual(w.getComputedStyle(added).display, 'none');
    filter.enabled = true; filter.mode = 'collapse'; filter.handles = []; await refresh(); assert.equal(added.classList.contains('slop-shield-collapsed'), false);
  } finally { dom.window.close(); }
});

async function reviewFixture(blocked) {
  const dom = new JSDOM('<html><body><div data-testid="UserName"><span>Target</span><span>@target</span></div><button data-testid="userActions">More</button></body></html>', { url: 'https://x.com/target', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, shadows = new WeakMap(), attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = attach.call(this, options); shadows.set(this, shadow); return shadow; };
  const job = { handles: ['target'], index: 0 };
  w.chrome = { runtime: { async sendMessage(message) {
    if (message.type === 'GET_FILTER') return { ok: true, data: { enabled: false, mode: 'collapse', handles: [] } };
    if (message.type === 'GET_REVIEW') return { ok: true, data: structuredClone(job) };
    return { ok: true, data: null };
  }, onMessage: { addListener() {} } } };
  const menuButton = w.document.querySelector('[data-testid="userActions"]');
  menuButton.addEventListener('click', () => {
    if (w.document.querySelector('[role="menu"]')) { w.document.querySelector('[role="menu"]').remove(); return; }
    const menu = w.document.createElement('div'); menu.setAttribute('role', 'menu');
    if (!blocked) { const mute = w.document.createElement('div'); mute.dataset.testid = 'mute'; mute.textContent = 'Mute @target'; menu.append(mute); }
    const action = w.document.createElement('div'); action.dataset.testid = 'block'; action.textContent = `${blocked ? 'Unblock' : 'Block'} @target`;
    action.addEventListener('click', () => {
      menu.remove();
      const dialog = w.document.createElement('div'); dialog.setAttribute('role', 'dialog');
      dialog.innerHTML = `<span>${blocked ? 'Unblock' : 'Block'} @target?</span><button data-testid="confirmationSheetConfirm">${blocked ? 'Unblock' : 'Block'}</button><button data-testid="confirmationSheetCancel">Cancel</button>`;
      w.document.body.append(dialog);
    });
    menu.append(action); w.document.body.append(menu);
  });
  w.eval(source('core.js')); w.eval(source('content.js'));
  await tick(200);
  const panel = w.document.querySelector('slop-shield-review');
  return { dom, w, shadows, panel };
}
test('review helper refuses to open an Unblock dialog for an already-blocked profile', async () => {
  const blocked = await reviewFixture(true);
  try {
    const button = blocked.shadows.get(blocked.panel).querySelector('button');
    click(blocked.w, button); await tick(250);
    assert.equal(blocked.w.document.querySelector('[data-testid="confirmationSheetConfirm"]'), null);
    assert.match(blocked.shadows.get(blocked.panel).querySelector('[role="status"]').textContent, /already blocked/i);
  } finally { blocked.dom.window.close(); }
  const open = await reviewFixture(false);
  try {
    click(open.w, open.shadows.get(open.panel).querySelector('button')); await tick(250);
    assert.ok(open.w.document.querySelector('[data-testid="confirmationSheetConfirm"]'));
  } finally { open.dom.window.close(); }
});
async function autoFixture(options = {}) {
  const dom = new JSDOM('<html><head></head><body><a data-testid="AppTabBar_Profile_Link" href="/me">My profile</a><div data-testid="UserName"><span>Display name</span><span>@target</span></div><button data-testid="userActions">Profile menu</button></body></html>', { url: 'https://x.com/target', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, messages = [], listeners = [], shadows = new WeakMap();
  let blocked = Boolean(options.alreadyBlocked), clicks = 0;
  const realTimer = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms, ...args) => realTimer(fn, Math.min(ms, 8), ...args);
  w.Date.now = () => Date.now() * 500;
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = attach.call(this, options); shadows.set(this, shadow); return shadow; };
  const job = { id: 'job', handles: ['target'], index: 0, results: [], status: 'running', delaySeconds: 5 };
  w.chrome = { runtime: { onMessage: { addListener(fn) { listeners.push(fn); } }, async sendMessage(message) {
    messages.push(message);
    if (message.type === 'AUTO_BLOCK_CLAIM') return { ok: true, data: structuredClone(job) };
    if (message.type === 'AUTO_BLOCK_STEP') return { ok: true, data: { skip: Boolean(options.skip), delaySeconds: 5 } };
    if (message.type === 'AUTO_BLOCK_RESULT') { job.status = message.result === 'error' ? 'paused' : 'completed'; job.message = message.error || 'Finished'; return { ok: true, data: structuredClone(job) }; }
    return { ok: true, data: true };
  } } };
  const menuButton = w.document.querySelector('[data-testid="userActions"]');
  menuButton.addEventListener('click', () => {
    const existing = w.document.querySelector('[role="menu"]'); if (existing) { existing.remove(); return; }
    const menu = w.document.createElement('div'); menu.setAttribute('role', 'menu');
    if (!blocked) { const mute = w.document.createElement('button'); mute.dataset.testid = 'mute'; mute.textContent = 'Mute @target'; menu.append(mute); }
    // Current X uses data-testid="block" for both actions; only the label changes.
    const action = w.document.createElement('button'); action.dataset.testid = 'block'; action.textContent = blocked ? 'Unblock @target' : 'Block @target';
    action.addEventListener('click', () => {
      menu.remove();
      const dialog = w.document.createElement('div'); dialog.setAttribute('role', 'dialog');
      const actionName = options.unblockDialog ? 'Unblock' : 'Block';
      dialog.append(w.document.createTextNode(`${actionName} @${options.wrongDialog ? 'different' : 'target'}?`));
      const confirm = w.document.createElement('button'); confirm.dataset.testid = 'confirmationSheetConfirm'; confirm.textContent = actionName;
      confirm.addEventListener('click', () => { clicks++; if (!options.failVerify && !options.unblockDialog) blocked = true; dialog.remove(); });
      dialog.append(confirm); w.document.body.append(dialog);
      if (options.pauseAtConfirm) queueMicrotask(() => listeners.forEach(fn => fn({ type: 'AUTO_BLOCK_CONTROL', status: 'paused' })));
      if (options.switchProfile) w.document.querySelector('[data-testid="UserName"] span:last-child').textContent = '@someone_else';
    });
    menu.append(action); w.document.body.append(menu);
  });
  if (options.wrongProfile) w.document.querySelector('[data-testid="UserName"] span:last-child').textContent = '@someone_else';
  w.eval(source('core.js')); w.eval(source('location.js')); w.eval(source('auto-block.js'));
  await tick(170);
  return { dom, w, job, messages, get clicks() { return clicks; }, shadows };
}
test('auto-block content clicks confirmation and verifies Unblock before recording success', async () => {
  const h = await autoFixture();
  try {
    assert.equal(h.clicks, 1);
    assert.equal(h.messages.filter(m => m.type === 'AUTO_BLOCK_STEP').length, 4);
    assert.equal(h.messages.find(m => m.type === 'AUTO_BLOCK_RESULT').result, 'blocked');
  } finally { h.dom.window.close(); }
});
test('already-blocked and excluded accounts are skipped without confirming a block', async () => {
  for (const options of [{ alreadyBlocked: true }, { skip: true }]) {
    const h = await autoFixture(options);
    try { assert.equal(h.clicks, 0); assert.equal(h.messages.find(m => m.type === 'AUTO_BLOCK_RESULT').result, options.skip ? 'skipped' : 'already-blocked'); }
    finally { h.dom.window.close(); }
  }
});
test('wrong profile, mismatched confirmation, unblock dialog, changed profile, and unverified blocks pause the queue', async () => {
  for (const options of [{ wrongProfile: true }, { wrongDialog: true }, { unblockDialog: true }, { switchProfile: true }, { failVerify: true }]) {
    const h = await autoFixture(options);
    try {
      assert.equal(h.clicks, options.failVerify ? 1 : 0);
      assert.equal(h.messages.find(m => m.type === 'AUTO_BLOCK_RESULT').result, 'error');
      assert.equal(h.job.status, 'paused');
    } finally { h.dom.window.close(); }
  }
});
test('pause received while the native dialog opens cancels the final confirmation', async () => {
  const h = await autoFixture({ pauseAtConfirm: true });
  try { assert.equal(h.clicks, 0); assert.equal(h.messages.some(m => m.type === 'AUTO_BLOCK_RESULT' && m.result === 'blocked'), false); }
  finally { h.dom.window.close(); }
});
test('About-panel parser separates based-in, bio location, and Connected via', () => {
  const dom=new JSDOM('<html><body><main data-testid="primaryColumn"><div data-testid="UserDescription">Account based in United States</div><h2>About this account</h2><section id="based"><div><span>Account based in</span></div><div><span id="place">India</span></div></section><section><span>Connected via</span><span>United States App Store</span></section></main></body></html>',{url:'https://x.com/example',runScripts:'outside-only'});
  try{const w=dom.window;w.eval(source('core.js'));w.eval(source('location.js'));let read=w.SlopLocation.read();assert.equal(read.countryCode,'IN');assert.equal(read.connectedViaCountryCode,'US');w.document.getElementById('place').textContent='Europe';read=w.SlopLocation.read();assert.equal(read.countryCode,'');assert.equal(read.connectedViaCountryCode,'US');w.document.getElementById('based').remove();read=w.SlopLocation.read();assert.equal(read.location,'');assert.equal(read.connectedViaCountryCode,'US');}
  finally{dom.window.close();}
});
test('parser does not accept a forged tweet label and preserves X accuracy warnings',()=>{
  const dom=new JSDOM('<html><body><main data-testid="primaryColumn"><h2>About this account</h2><article><div><span>Account based in</span><span>India</span></div></article></main></body></html>',{url:'https://x.com/example',runScripts:'outside-only'});
  try{const w=dom.window;w.eval(source('core.js'));w.eval(source('location.js'));assert.equal(w.SlopLocation.read(),null);w.document.querySelector('main').innerHTML='<h2>About this account</h2><div><span>Account based in</span><span>India</span></div><p>Country or region may not be accurate</p>';assert.equal(w.SlopLocation.read().inaccurate,false);w.document.querySelector('main').innerHTML='<h2>About this account</h2><div><span>Account based in</span><span>India</span><span>Country or region may not be accurate</span></div>';assert.equal(w.SlopLocation.read().inaccurate,true);}
  finally{dom.window.close();}
});
test('narrow-layout owner lookup uses the signed-in id and caches the handle per tab',async()=>{
  const dom=new JSDOM('<html><body></body></html>',{url:'https://x.com/target',runScripts:'outside-only',pretendToBeVisual:true});
  try{
    const w=dom.window; w.document.cookie='twid=u%3D12345'; let calls=0;
    w.fetch=async()=>{calls++;return new Response('<script>window.__INITIAL_STATE__={"users":{"entities":{"12345":{"name":"Viewer","screen_name":"viewer_one"}}}}<\\/script>');};
    w.eval(source('core.js')); w.eval(source('location.js'));
    assert.equal(w.SlopLocation.owner(),null);
    assert.equal(await w.SlopLocation.ownerAsync(),'viewer_one');
    assert.equal(await w.SlopLocation.ownerAsync(),'viewer_one');
    assert.equal(calls,1);
    assert.equal(w.sessionStorage.getItem('slopShieldViewer:12345'),'viewer_one');
  }finally{dom.window.close();}
});
test('About panel observations capture both fields and offer an auto-block prompt',async()=>{
  const dom=new JSDOM('<html><body><a data-testid="AppTabBar_Profile_Link" href="/viewer">Profile</a><main data-testid="primaryColumn"><div data-testid="UserName"><span>@country_demo</span></div><button data-testid="UserJoinDate">Joined May 2020</button></main></body></html>',{url:'https://x.com/country_demo',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,messages=[],shadows=new WeakMap(),attach=w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow=function(options){const root=attach.call(this,options);shadows.set(this,root);return root;};
  w.chrome={runtime:{async sendMessage(message){messages.push(message);if(message.type==='GET_FILTER')return {ok:true,data:{countryAction:'prompt',countryMatches:[{handle:'country_demo',location:'India'}]}};return {ok:true,data:true};}}};
  w.document.querySelector('button').addEventListener('click',()=>{const panel=w.document.createElement('div');panel.setAttribute('role','dialog');panel.innerHTML='<h2>About this account</h2><div><span>Account based in</span><span>India</span></div><div><span>Connected via</span><span>United States App Store</span></div>';w.document.body.append(panel);});
  try{w.eval(source('core.js'));w.eval(source('location.js'));w.eval(source('country-detector.js'));await tick(100);click(w,w.document.querySelector('button'));await tick(500);const observation=messages.find(m=>m.type==='COUNTRY_OBSERVED');assert.equal(observation.location,'India');assert.equal(observation.field,'account-based-in');const prompt=w.document.querySelector('slop-shield-country-prompt');assert.ok(prompt);click(w,shadows.get(prompt).querySelector('button'));await tick();assert.equal(messages.filter(m=>m.type==='START_COUNTRY_BLOCK').length,1);assert.equal(shadows.get(prompt).querySelector('a').href,'https://x.com/country_demo');}
  finally{dom.window.close();}
});
test('country dashboard saves rules, distinguishes hidden records, and prompts before account blocking',async()=>{
  const h=await dashboard();
  try{
    await h.w.chrome.storage.local.set({countryActivity:{records:[{handle:'country_demo',location:'India',countryCode:'IN',observedAt:new Date().toISOString(),hiddenPosts:2,collapsedPosts:1},{handle:'region_demo',location:'Europe',countryCode:'',observedAt:new Date().toISOString(),hiddenPosts:0,collapsedPosts:0}]}});
    const india=h.$('country-picker').querySelector('input[value="IN"]');india.checked=true;india.dispatchEvent(new h.w.Event('change'));
    assert.ok(h.$('country-enabled').classList.contains('switch'));
    assert.ok(h.$('country-auto-lookup').classList.contains('switch'));
    assert.ok(h.$('country-include-inaccurate').classList.contains('switch'));
    const collapseMode=h.w.document.querySelector('[data-country-mode="collapse"]');
    click(h.w,collapseMode);await tick();
    assert.equal(h.$('country-post-mode').value,'collapse');assert.equal(collapseMode.getAttribute('aria-pressed'),'true');
    const hideMode=h.w.document.querySelector('[data-country-mode="hide"]');
    click(h.w,hideMode);await tick();
    assert.equal(h.$('country-post-mode').value,'hide');assert.equal(hideMode.getAttribute('aria-pressed'),'true');
    h.submit('country-form');await tick();
    assert.equal(h.$('country-enabled').checked,true);assert.equal(h.local.state.settings.countryFiltering,true);assert.equal(h.local.state.settings.enabled,true);
    assert.match(h.$('country-state-pill').textContent,/ON · 1/);
    assert.equal(h.local.state.settings.countryFiltering,true);assert.equal(h.local.state.settings.enabled,true);assert.equal(h.$('country-match-count').textContent,'1');assert.equal(h.$('country-hidden-count').textContent,'2');
    h.$('activity-status').value='hidden';h.$('activity-status').dispatchEvent(new h.w.Event('change'));await tick();assert.equal(h.$('activity-rows').children.length,1);
    const check=h.$('activity-rows').querySelector('input');check.checked=true;check.dispatchEvent(new h.w.Event('change'));await tick();click(h.w,h.$('country-block-selected'));await tick();assert.equal(h.tabs.size,0);assert.equal(h.$('country-confirm-dialog').open,true);click(h.w,h.$('country-confirm-dialog').querySelector('button[value="confirm"]'));await tick();assert.equal(h.session.autoBlockJob.handles.join(','),'country_demo');
  }finally{h.dom.window.close();}
});
test('country source switches and either/both mode persist and drive matching',async()=>{
  const h=await dashboard();
  try{
    await h.w.chrome.storage.local.set({countryActivity:{records:[{handle:'both_demo',location:'United States',countryCode:'US',connectedVia:'Singapore Android App',connectedViaCountryCode:'SG',observedAt:new Date().toISOString()}]}});
    assert.equal(h.$('country-source-account').checked,true);assert.equal(h.$('country-source-connected').checked,false);assert.equal(h.$('country-match-mode-row').hidden,true);
    const us=h.$('country-picker').querySelector('input[value="US"]'),sg=h.$('country-picker').querySelector('input[value="SG"]');us.checked=true;us.dispatchEvent(new h.w.Event('change'));sg.checked=true;sg.dispatchEvent(new h.w.Event('change'));
    h.$('country-source-connected').checked=true;h.$('country-source-connected').dispatchEvent(new h.w.Event('change'));await tick();assert.equal(h.$('country-match-mode-row').hidden,false);
    const both=h.w.document.querySelector('[data-country-match="all"]');click(h.w,both);await tick();assert.equal(h.$('country-match-mode').value,'all');assert.equal(both.getAttribute('aria-pressed'),'true');
    h.$('country-enabled').checked=true;h.$('country-enabled').dispatchEvent(new h.w.Event('change'));h.submit('country-form');await tick();
    assert.equal(h.local.state.settings.countrySources.join(','),'account-based-in,connected-via');assert.equal(h.local.state.settings.countryMatchMode,'all');
    assert.equal(h.$('country-match-count').textContent,'1');assert.match(h.$('activity-rows').textContent,/Matches United States and Singapore/);
  }finally{h.dom.window.close();}
});
test('block history searches by handle and prepares a GitHub proposal with supplied reasons and evidence',async()=>{
  const h=await dashboard();
  try{
    await h.w.chrome.storage.local.set({blockHistory:{owner:'viewer',accounts:{viewer:['blocked_demo','other_demo']},details:[{owner:'viewer',handle:'blocked_demo',result:'blocked',recordedAt:new Date().toISOString()}]}});
    h.$('blocks-search').value='blocked_demo';h.$('blocks-search').dispatchEvent(new h.w.Event('input'));await tick();assert.equal(h.$('blocks-rows').children.length,1);
    const check=h.$('blocks-rows').querySelector('input');check.checked=true;check.dispatchEvent(new h.w.Event('change'));await tick();click(h.w,h.$('prepare-pr'));await tick();assert.equal(h.$('pr-dialog').open,true);
    h.$('pr-entries').querySelector('[data-pr-field="reason"]').value='Repeated unrelated promotions';h.$('pr-entries').querySelector('[data-pr-field="evidence"]').value='https://x.com/blocked_demo/status/1234\nhttps://x.com/blocked_demo/status/5678';h.submit('pr-form');await tick(100);
    assert.equal(h.$('pr-error').hidden,true);assert.equal(h.$('pr-result').hidden,false);assert.equal(JSON.parse(h.$('pr-json').value).accounts.at(-1).handle,'blocked_demo');assert.doesNotMatch(h.$('pr-body').value,/viewer/);assert.match(h.$('pr-editor').href,/github.com\/kiyosh11\/twtslop\/edit\/main\/accounts.json/);
  }finally{h.dom.window.close();}
});
test('real background observations and region rules hide loaded feed posts, then allowlist and pause restore their original display',async()=>{
  const h=await dashboard(), feed=new JSDOM('<html><head></head><body><article data-testid="tweet" id="regional" style="display:flex"><div data-testid="User-Name"><a href="/region_demo">@region_demo</a></div><div data-testid="tweetText">Regional post</div></article><article data-testid="tweet" id="country"><div data-testid="User-Name"><a href="/india_demo">@india_demo</a></div><div data-testid="tweetText">Country post</div></article><article data-testid="tweet" id="good"><div data-testid="User-Name"><a href="/good_demo">@good_demo</a></div><div data-testid="tweetText">Other post</div></article></body></html>',{url:'https://x.com/home',runScripts:'outside-only',pretendToBeVisual:true});
  const w=feed.window,listeners=[];
  w.chrome={runtime:{onMessage:{addListener(fn){listeners.push(fn);}},async sendMessage(message){return h.request(message,{id:'test',frameId:0,url:'https://x.com/home',tab:{id:55}});}}};
  h.w.chrome.tabs.query=async()=>[{id:55}];h.w.chrome.tabs.sendMessage=async(id,message)=>new Promise(resolve=>{let keepOpen=false;for(const fn of listeners)keepOpen=fn(message,{},resolve)===true||keepOpen;if(!keepOpen)resolve(undefined);});
  try{
    w.eval(source('core.js'));w.eval(source('content.js'));await tick(150);
    await h.w.chrome.runtime.sendMessage({type:'SET_SETTINGS',settings:{enabled:true,mode:'collapse',countryFiltering:true,blockedCountries:['REGION:SOUTH_ASIA']}});
    for(const [handle,location]of[['region_demo','South Asia'],['india_demo','India']]){
      const result=await h.request({type:'COUNTRY_OBSERVED',handle,field:'account-based-in',location},{id:'test',frameId:0,url:`https://x.com/${handle}`,tab:{id:77}});assert.equal(result.ok,true);
    }
    await tick(170);assert.equal(w.getComputedStyle(w.document.getElementById('regional')).display,'none');assert.equal(w.getComputedStyle(w.document.getElementById('country')).display,'none');assert.notEqual(w.getComputedStyle(w.document.getElementById('good')).display,'none');
    const alternative=w.document.createElement('div'); alternative.id='alternative';alternative.setAttribute('role','article');alternative.dataset.testid='tweet';
    alternative.innerHTML='<a href="https://twitter.com/india_demo/status/1234"><time>Now</time></a><div data-testid="tweetText">Another post</div>';w.document.body.append(alternative);
    const quote=w.document.createElement('article');quote.dataset.testid='tweet';quote.innerHTML='<div data-testid="quoteTweet"><div data-testid="User-Name"><a href="/india_demo">@india_demo</a></div><a href="/india_demo/status/7890"><time>Earlier</time></a></div>';w.document.body.append(quote);
    await tick(150);assert.equal(w.getComputedStyle(alternative).display,'none');assert.notEqual(w.getComputedStyle(quote).display,'none');
    const countryPost=w.document.getElementById('country');countryPost.style.display='grid';await tick(150);assert.equal(w.getComputedStyle(countryPost).display,'none');
    const diagnostics=await h.w.chrome.runtime.sendMessage({type:'GET_FEED_DIAGNOSTICS'});assert.equal(diagnostics.data[0].hiddenPosts,3);assert.equal(diagnostics.data[0].matchingPosts,3);assert.equal(diagnostics.data[0].recognizedPosts,4);
    await h.w.chrome.runtime.sendMessage({type:'ALLOW',handle:'region_demo',allowed:true});await tick(150);assert.equal(w.document.getElementById('regional').style.display,'flex');assert.equal(w.getComputedStyle(w.document.getElementById('country')).display,'none');
    await h.w.chrome.runtime.sendMessage({type:'SET_SETTINGS',settings:{enabled:false}});await tick(150);assert.equal(w.getComputedStyle(countryPost).display,'grid');
    click(h.w,h.$('country-check-tabs'));await tick();assert.match(h.$('country-tab-status').textContent,/filtering PAUSED/);
  }finally{feed.window.close();h.dom.window.close();}
});
test('region picker saves South Asia and displays a reason when a detected account is skipped',async()=>{
  const h=await dashboard();try{
    await h.w.chrome.storage.local.set({countryActivity:{records:[{handle:'region_demo',location:'South Asia',countryCode:'',observedAt:new Date().toISOString()}]}});
    h.$('country-search').value='South Asia';h.$('country-search').dispatchEvent(new h.w.Event('input'));await tick();
    const check=h.$('country-picker').querySelector('input[value="REGION:SOUTH_ASIA"]');assert.ok(check);check.checked=true;check.dispatchEvent(new h.w.Event('change'));h.$('country-enabled').checked=true;h.$('country-enabled').dispatchEvent(new h.w.Event('change'));h.submit('country-form');await tick();
    assert.equal(h.local.state.settings.countryMode,'hide');assert.equal(h.$('country-match-count').textContent,'1');assert.match(h.$('activity-rows').textContent,/Matches South Asia/);assert.match(h.$('country-rule-status').textContent,/hide matching posts/);
  }finally{h.dom.window.close();}
});
test('author badges show region, list and automated facts, a guarded maybe-AI guess, and never badge quoted authors', async () => {
  const dom = new JSDOM(`<html><body><div data-testid="primaryColumn"><div id="feed"></div></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, listeners = [], shadows = new WeakMap(), asked = [];
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  let badges = { enabled: true, accounts: {
    in_user: { location: 'India', countryCode: 'IN', inaccurate: false, connectedVia: 'United States App Store', connectedViaCountry: 'United States', connectedViaCountryCode: 'US', automated: false, category: '' },
    slop_user: { location: '', countryCode: '', connectedVia: '', connectedViaCountry: '', automated: false, category: 'ai-slop' },
    bot_user: { location: 'South Asia', countryCode: '', inaccurate: true, connectedVia: '', connectedViaCountry: '', automated: true, category: '' }
  } };
  w.chrome = { runtime: { async sendMessage(message) {
    if (message.type === 'GET_BADGES') { asked.push(...message.handles); return { ok: true, data: structuredClone(badges) }; }
    if (message.type === 'GET_FLAGS') return { ok: true, data: { IN: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480" onload="alert(1)"><script>alert(2)</script><rect width="640" height="480" fill="#f93"/><a href="https://evil.test"><rect width="1" height="1"/></a><use href="https://evil.test/x.svg#a"/></svg>' } };
    return { ok: true, data: null };
  }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  const slop = 'Here’s why this is a game-changer — and nobody is talking about it — at all.\n👉 Unlock your potential\n👉 Elevate your workflow\n👉 Seamless results';
  function article(handle, id, text = `A normal post number ${id} about lunch and the weather today, nothing special here at all.`, quote = null) {
    const element = w.document.createElement('article'); element.dataset.testid = 'tweet';
    element.innerHTML = `<div data-testid="User-Name"><div class="row"><span>Name</span></div><div><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time>Now</time></a></div></div><div data-testid="tweetText"></div>`;
    element.querySelector('[data-testid="tweetText"]').textContent = text;
    if (quote) { const quoted = w.document.createElement('div'); quoted.dataset.testid = 'quoteTweet'; quoted.innerHTML = `<div data-testid="User-Name"><div class="row"></div><a href="/${quote}">@${quote}</a></div>`; element.append(quoted); }
    w.document.getElementById('feed').append(element); return element;
  }
  const pills = el => { const host = el.querySelector('[data-testid="User-Name"] > .row > slop-shield-badges'); return host ? [...shadows.get(host).querySelectorAll('span')].map(s => ({ text: s.textContent, kind: s.className, title: s.title })) : []; };
  try {
    const india = article('in_user', '1', undefined, 'slop_user'), listed = article('slop_user', '2'), bot = article('bot_user', '3');
    const guessA = article('guesser', '4', slop), plain = article('plain_user', '6');
    w.eval(source('core.js')); w.eval(source('icons.js')); w.eval(source('badges.js')); await tick(700);
    assert.deepEqual(pills(india).map(p => p.text), ['India', 'United States']);
    assert.match(pills(india)[0].title, /Account based in India/);
    const host = india.querySelector('[data-testid="User-Name"] > .row > slop-shield-badges');
    const flag = shadows.get(host).querySelector('svg.flag');
    assert.ok(flag, 'India badge shows the flag SVG');
    assert.equal(flag.getAttribute('onload'), null); assert.equal(flag.querySelector('script, a'), null);
    assert.equal(flag.querySelector('use')?.getAttribute('href') ?? null, null, 'external references removed');
    assert.equal(shadows.get(host).querySelectorAll('span')[1].querySelector('svg:not(.flag)') !== null, true, 'phone icon on Connected via');
    assert.equal(india.querySelector('[data-testid="quoteTweet"] slop-shield-badges'), null, 'quoted author is not badged');
    assert.deepEqual(pills(listed).map(p => p.text), ['AI · listed']);
    assert.deepEqual(pills(bot).map(p => p.text), ['South Asia?', 'Automated']);
    assert.deepEqual(pills(guessA), [], 'one post is not enough for a guess');
    assert.deepEqual(pills(plain), []);
    const guessB = article('guesser', '5', slop.replace('game-changer', 'testament to grit')); await tick(400);
    const guess = pills(guessB);
    assert.equal(guess.length, 1); assert.equal(guess[0].text, 'maybe AI?'); assert.equal(guess[0].kind, 'guess'); assert.match(guess[0].title, /can write like this too/);
    assert.ok(asked.includes('in_user') && !asked.includes('nobody'));
    // X re-renders the name row: badges come back.
    india.querySelector('slop-shield-badges').remove(); await tick(400);
    assert.equal(pills(india).length, 2);
    // Turning badges off removes them.
    badges = { enabled: false, accounts: {} }; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await tick(700);
    assert.equal(w.document.querySelectorAll('slop-shield-badges').length, 0);
  } finally { dom.window.close(); }
});
test('filtered-post card offers Block when auto-block is off and shows the queue note when it is on', async () => {
  const css = source('content.css');
  const dom = new JSDOM(`<html><head><style>${css}</style></head><body><div id="feed"></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, listeners = [], shadows = new WeakMap(), sent = [];
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  let filter = { enabled: true, mode: 'collapse', handles: ['blocked_demo'], autoBlockHandles: [] };
  w.chrome = { runtime: { async sendMessage(message) {
    sent.push(message);
    if (message.type === 'GET_FILTER') return { ok: true, data: structuredClone(filter) };
    return { ok: true, data: null };
  }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  const element = w.document.createElement('article'); element.dataset.testid = 'tweet';
  element.innerHTML = `<div data-testid="User-Name"><a href="/blocked_demo">@blocked_demo</a><a href="/blocked_demo/status/1"><time>Now</time></a></div><div data-testid="tweetText">Post</div>`;
  w.document.getElementById('feed').append(element);
  const shadow = () => shadows.get(element.querySelector('slop-shield-card'));
  try {
    w.eval(source('core.js')); w.eval(source('content.js')); await tick(200);
    const block = [...shadow().querySelectorAll('button')].find(b => b.textContent === 'Block @blocked_demo');
    assert.ok(block, 'Block button offered');
    click(w, block); await tick();
    assert.ok(sent.some(m => m.type === 'BLOCK_MATCH' && m.handle === 'blocked_demo'));
    assert.match(shadow().querySelector('.status').textContent, /block queue/);
    filter.autoBlockHandles = ['blocked_demo']; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await tick(200);
    assert.equal([...shadow().querySelectorAll('button')].some(b => b.textContent.startsWith('Block')), false);
    assert.match(shadow().querySelector('.status').textContent, /Queued for auto-block/);
  } finally { dom.window.close(); }
});
test('profile header has an Allow switch, and allowed authors get an Allowed badge in feeds', async () => {
  const dom = new JSDOM(`<html><body><div data-testid="primaryColumn"><div data-testid="UserName"><div class="row"><span>Pal</span></div><div><span>@pal_user</span></div></div><div id="feed"></div></div></body></html>`, { url: 'https://x.com/pal_user', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, listeners = [], shadows = new WeakMap(), sent = [];
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  const allow = new Set(['friend_user']);
  w.chrome = { runtime: { async sendMessage(message) {
    sent.push(message);
    if (message.type === 'GET_BADGES') {
      const accounts = {};
      for (const h of message.handles) if (allow.has(h)) accounts[h] = { location: '', connectedVia: '', category: '', automated: false, allowed: true };
      return { ok: true, data: { enabled: true, accounts } };
    }
    if (message.type === 'ALLOW') { message.allowed ? allow.add(message.handle) : allow.delete(message.handle); return { ok: true, data: null }; }
    return { ok: true, data: null };
  }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  const post = w.document.createElement('article'); post.dataset.testid = 'tweet';
  post.innerHTML = `<div data-testid="User-Name"><div class="row"><span>Friend</span></div><div><a href="/friend_user">@friend_user</a><a href="/friend_user/status/9"><time>Now</time></a></div></div><div data-testid="tweetText">hi</div>`;
  w.document.getElementById('feed').append(post);
  const pills = root => { const host = root.querySelector(':scope > slop-shield-badges'); return host ? [...shadows.get(host).querySelectorAll('span')] : []; };
  const header = w.document.querySelector('[data-testid="UserName"] > .row');
  try {
    w.eval(source('core.js')); w.eval(source('icons.js')); w.eval(source('badges.js')); await tick(700);
    assert.deepEqual(pills(post.querySelector('.row')).map(p => p.textContent), ['Allowed']);
    let toggle = pills(header).find(p => p.getAttribute('role') === 'button');
    assert.equal(toggle.textContent, 'Allow');
    toggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await tick(400);
    assert.ok(sent.some(m => m.type === 'ALLOW' && m.handle === 'pal_user' && m.allowed === true));
    toggle = pills(header).find(p => p.getAttribute('role') === 'button');
    assert.equal(toggle.textContent, 'Allowed');
    toggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await tick(400);
    assert.ok(sent.some(m => m.type === 'ALLOW' && m.handle === 'pal_user' && m.allowed === false));
    assert.equal(pills(header).find(p => p.getAttribute('role') === 'button').textContent, 'Allow');
  } finally { dom.window.close(); }
});
test('on-screen reporting never treats routes like /home as an author', async () => {
  const dom = new JSDOM(`<html><body><div data-testid="primaryColumn"><div id="feed"></div></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, sent = [];
  w.chrome = { runtime: { async sendMessage(message) { sent.push(message); return { ok: true, data: message.type === 'GET_FILTER' ? { enabled: true, mode: 'collapse', handles: [] } : null }; }, onMessage: { addListener() {} } } };
  const post = w.document.createElement('article'); post.dataset.testid = 'tweet';
  post.innerHTML = `<div data-testid="User-Name"><a href="/real_author">@real_author</a><a href="/real_author/status/1"><time>Now</time></a></div><div data-testid="tweetText">hi</div>`;
  w.document.getElementById('feed').append(post);
  try {
    w.eval(source('core.js')); w.eval(source('content.js')); await tick(2300);
    const reported = sent.filter(m => m.type === 'VISIBLE_AUTHORS').flatMap(m => m.handles);
    assert.ok(reported.includes('real_author'));
    assert.equal(reported.includes('home'), false);
  } finally { dom.window.close(); }
});
test('country checker: missing accounts and no-location answers do not pause all lookups', async () => {
  const dom = new JSDOM(`<html><body></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only' });
  const w = dom.window, sent = [];
  w.document.cookie = 'ct0=token';
  const queue = ['ghost1', 'ghost2', 'nolocation', 'realone'];
  w.chrome = { runtime: { async sendMessage(message) {
    sent.push(message);
    if (message.type === 'COUNTRY_API_CLAIM') { const handle = queue.shift(); return { ok: true, data: handle ? { handle, token: 't-' + handle, queryId: 'QueryIdAbc12345' } : null }; }
    return { ok: true, data: false };
  }, onMessage: { addListener() {} } } };
  const body = handle => handle.startsWith('ghost') ? { data: { user_result_by_screen_name: {} } }
    : handle === 'nolocation' ? { data: { user_result_by_screen_name: { result: { about_profile: {} } } } }
    : { data: { user_result_by_screen_name: { result: { about_profile: { account_based_in: 'Serbia', source: 'Serbia Android App' } } } } };
  w.fetch = async url => { const handle = JSON.parse(decodeURIComponent(String(url).split('variables=')[1])).screenName; return new w.Response(JSON.stringify(body(handle)), { status: 200, headers: { 'x-rate-limit-remaining': '40' } }); };
  w.Response = Response; w.AbortSignal = AbortSignal; w.setTimeout = (fn) => setTimeout(fn, 0);
  try {
    w.eval(source('core.js')); w.eval(source('country-api.js'));
    for (let i = 0; i < 20 && !sent.some(m => m.type === 'COUNTRY_API_OBSERVED'); i++) await tick(20);
    assert.equal(sent.filter(m => m.type === 'COUNTRY_API_FAILED').length, 3, 'each per-account answer is recorded');
    assert.equal(sent.some(m => m.type === 'COUNTRY_API_PAUSE'), false, 'no global pause');
    assert.ok(sent.some(m => m.type === 'COUNTRY_API_OBSERVED' && m.handle === 'realone' && m.location === 'Serbia'));
  } finally { dom.window.close(); }
});
test('recommended settings: popup offers Apply or Skip once, never enables auto-block, and the dashboard can re-apply', async () => {
  let h = await dashboard('popup.html');
  try {
    assert.equal(h.$('popup-welcome').hidden, false, 'offered on first run');
    click(h.w, h.$('popup-welcome-apply')); await tick();
    const s = h.local.state.settings;
    assert.equal(s.enabled, true); assert.equal(s.mode, 'collapse'); assert.equal(s.badges, true); assert.equal(s.syncHours, 24);
    assert.equal(s.autoBlockOnSync, false); assert.equal(s.countryAction, 'prompt'); assert.equal(s.onboarded, true);
    assert.equal(s.countryFiltering, false, 'country rules untouched');
    assert.equal(h.$('popup-welcome').hidden, true);
  } finally { h.dom.window.close(); }
  h = await dashboard('popup.html');
  try {
    click(h.w, h.$('popup-welcome-skip')); await tick();
    assert.equal(h.local.state.settings.onboarded, true); assert.equal(h.local.state.settings.enabled, false, 'Skip changes nothing else');
    assert.equal(h.$('popup-welcome').hidden, true);
  } finally { h.dom.window.close(); }
  h = await dashboard();
  try {
    click(h.w, h.$('apply-recommended')); await tick(); click(h.w, h.$('confirm-action')); await tick();
    assert.equal(h.local.state.settings.enabled, true); assert.equal(h.local.state.settings.autoBlockOnSync, false);
  } finally { h.dom.window.close(); }
});
test('account rules use facts from X feed data, highlight by default, skip allowlisted and listed-only modes work', async () => {
  const css = source('content.css');
  const dom = new JSDOM(`<html><head><style>${css}</style></head><body><div id="feed"></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, listeners = [], shadows = new WeakMap(), sent = [];
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  const rules = { age: { on: true, days: 30 }, defaultAvatar: { on: false }, handleDigits: { on: true, min: 4 }, nameDigits: { on: false, min: 4 }, following: { on: false, min: 5000 }, posts: { on: false, min: 100000 } };
  let filter = { enabled: true, mode: 'collapse', ruleMode: 'highlight', accountRules: rules, allowlist: ['friend12345'], handles: ['listed_one'], autoBlockHandles: [] };
  w.chrome = { runtime: { async sendMessage(message) { sent.push(message); if (message.type === 'GET_FILTER') return { ok: true, data: structuredClone(filter) }; return { ok: true, data: null }; }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  const post = (handle, id) => { const a = w.document.createElement('article'); a.dataset.testid = 'tweet'; a.innerHTML = `<div data-testid="User-Name"><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time>Now</time></a></div><div data-testid="tweetText">Post</div>`; w.document.getElementById('feed').append(a); return a; };
  const fresh = post('newbie', 1), digits = post('bot48213', 2), old = post('veteran', 3), friend = post('friend12345', 4), listed = post('listed_one', 5);
  const label = a => a.querySelector(':scope > slop-shield-label');
  try {
    w.eval(source('core.js')); w.eval(source('icons.js')); w.eval(source('content.js')); await tick(150);
    assert.equal(fresh.dataset.slopShield, undefined, 'no facts yet: nothing matched');
    assert.equal(digits.dataset.slopShield, 'highlight', 'handle digits need no feed data');
    assert.match(shadows.get(label(digits)).textContent, /5 digits in handle/);
    const day = 86400000;
    w.dispatchEvent(new w.MessageEvent('message', { origin: 'https://x.com', source: w, data: { __slopShield: 'x-users', users: [
      { handle: 'newbie', name: 'New', createdAt: new Date(Date.now() - 3 * day).toUTCString(), following: 10, posts: 2, defaultAvatar: true },
      { handle: 'veteran', name: 'Old', createdAt: new Date(Date.now() - 900 * day).toUTCString(), following: 10, posts: 2, defaultAvatar: false }
    ] } }));
    await tick(200);
    assert.equal(fresh.dataset.slopShield, 'highlight'); assert.notEqual(w.getComputedStyle(fresh).display, "none");
    assert.match(shadows.get(label(fresh)).textContent, /joined 3 days ago/);
    assert.equal(old.dataset.slopShield, undefined, 'old account untouched');
    assert.equal(friend.dataset.slopShield, undefined, 'allowlisted never matched by rules');
    assert.equal(listed.dataset.slopShield, 'collapsed', 'list matches keep the list mode');
    assert.equal([...shadows.get(label(fresh)).querySelectorAll('button')].some(b => b.textContent === 'Block'), false, 'rules never offer one-click block from the label');
    // A forged message from another origin is ignored.
    w.dispatchEvent(new w.MessageEvent('message', { data: { __slopShield: 'x-users', users: [{ handle: 'veteran', createdAt: new Date().toUTCString() }] }, origin: 'https://evil.test', source: w }));
    await tick(150); assert.equal(old.dataset.slopShield, undefined);
    // Switch rule mode to hide, and the list mode to highlight.
    filter = { ...filter, ruleMode: 'hide', mode: 'highlight' }; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await tick(200);
    assert.equal(fresh.dataset.slopShield, 'hidden'); assert.equal(label(fresh), null); assert.equal(fresh.style.display, 'none');
    assert.equal(listed.dataset.slopShield, 'highlight'); assert.equal(listed.querySelector(':scope > slop-shield-card'), null);
    assert.ok([...shadows.get(label(listed)).querySelectorAll('button')].some(b => b.textContent === 'Block'), 'list highlight offers Block');
    // Rules off: everything restored.
    filter = { ...filter, accountRules: { ...rules, age: { on: false, days: 30 }, handleDigits: { on: false, min: 4 } } }; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await tick(200);
    assert.equal(fresh.dataset.slopShield, undefined); assert.equal(fresh.style.display, ''); assert.equal(digits.dataset.slopShield, undefined); assert.equal(label(digits), null);
    await tick(1300);
    const seen = sent.filter(m => m.type === 'SEEN_ACCOUNTS').flatMap(m => m.accounts);
    assert.ok(seen.some(a => a.handle === 'bot48213' && a.highlighted), 'highlights are counted');
    assert.equal(seen.filter(a => a.handle === 'listed_one' && (a.hidden || a.collapsed || a.highlighted)).length, 1, 'a post is counted once even after a mode change');
  } finally { dom.window.close(); }
});
test('x-data page script reads users from X GraphQL responses (new and legacy shapes) and nothing else', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://x.com/home', runScripts: 'outside-only' });
  const w = dom.window, got = [];
  w.postMessage = data => { if (data?.__slopShield === 'x-users') got.push(...data.users); };
  const body = { data: { home: { instructions: [{ entries: [
    { content: { user_results: { result: { __typename: 'User', rest_id: '1', core: { screen_name: 'New_Shape', name: 'Bot 2024', created_at: 'Mon Dec 01 10:00:00 +0000 2026' }, avatar: { image_url: 'https://pbs.twimg.com/sticky/default_profile_images/default_profile_normal.png' }, relationship_counts: { following: 7001, followers: 3 }, tweet_counts: { tweets: 120000 } } } } },
    { content: { user_results: { result: { __typename: 'User', rest_id: '2', legacy: { screen_name: 'old_shape', name: 'Legacy', created_at: 'Tue Jan 01 00:00:00 +0000 2019', friends_count: 50, statuses_count: 9, default_profile_image: false } } } } },
    { content: { user_results: { result: { __typename: 'User', rest_id: '3', core: { screen_name: '<script>', name: 'bad' } } } } }
  ] }] } } };
  w.fetch = async url => new Response(JSON.stringify(String(url).includes('/graphql/') ? body : { data: { user: { __typename: 'User', core: { screen_name: 'not_graphql' } } } }));
  w.eval(source('x-data.js'));
  await w.fetch('https://x.com/i/api/graphql/abc123/HomeTimeline?x=1'); await w.fetch('https://x.com/i/api/1.1/other.json');
  await tick(150);
  const byHandle = Object.fromEntries(got.map(u => [u.handle, u]));
  assert.deepEqual(Object.keys(byHandle).sort(), ['new_shape', 'old_shape']);
  assert.equal(byHandle.new_shape.following, 7001); assert.equal(byHandle.new_shape.posts, 120000); assert.equal(byHandle.new_shape.defaultAvatar, true); assert.equal(byHandle.new_shape.name, 'Bot 2024');
  assert.equal(byHandle.old_shape.following, 50); assert.equal(byHandle.old_shape.posts, 9); assert.equal(byHandle.old_shape.defaultAvatar, false);
  assert.ok(!Number.isNaN(Date.parse(byHandle.old_shape.createdAt)));
  dom.window.close();
});
test('popup shows posts caught with flags and one switch sets collapse/hide/highlight for every match type; dashboard rules page saves', async () => {
  const h = await dashboard('popup.html');
  try {
    const now = new Date().toISOString();
    await h.w.chrome.storage.local.set({ countryActivity: { caughtSince: '2026-12-08T10:00:00.000Z', records: [
      { handle: 'a', location: 'India', countryCode: 'IN', hiddenPosts: 40, collapsedPosts: 11, lastSeen: now },
      { handle: 'b', location: 'United States', countryCode: 'US', highlightedPosts: 29, lastSeen: now },
      { handle: 'c', location: '', hiddenPosts: 5, lastSeen: now }
    ] } });
    await tick(80);
    assert.equal(h.$('popup-caught').hidden, false); assert.equal(h.$('popup-caught-total').textContent, '85');
    assert.match(h.$('popup-caught-since').textContent, /from 2 locations since .*Dec/);
    const items = [...h.$('popup-caught-top').children];
    assert.equal(items[0].querySelector('img').getAttribute('src'), 'flags/in.svg'); assert.match(items[0].textContent, /India\s*51/);
    click(h.w, h.w.document.querySelector('[data-popup-mode="highlight"]')); await tick(80);
    const s = h.local.state.settings; assert.equal(s.mode, 'highlight'); assert.equal(s.countryMode, 'highlight'); assert.equal(s.ruleMode, 'highlight');
    assert.equal(h.w.document.querySelector('[data-popup-mode="highlight"]').classList.contains('active'), true);
    assert.equal(s.autoBlockOnSync, false, 'never turns on auto-block');
  } finally { h.dom.window.close(); }
  const d = await dashboard();
  try {
    await d.w.eval(`(async () => {${source('rules-ui.js')}\n})()`); await tick(80);
    const rows = d.$('rules-list').querySelectorAll('.rule-row'); assert.equal(rows.length, 6);
    rows[0].querySelector('input.switch').checked = true; rows[0].querySelector('input.switch').dispatchEvent(new d.w.Event('change')); await tick(80);
    assert.equal(d.local.state.settings.accountRules.age.on, true); assert.equal(d.$('rules-count').textContent, '1');
    click(d.w, [...d.$('rules-list').querySelectorAll('.rule-presets button')].find(b => b.textContent === '7 days')); await tick(80);
    assert.equal(d.local.state.settings.accountRules.age.days, 7);
    const input = d.$('rules-list').querySelector('.rule-threshold input'); input.value = '99999'; input.dispatchEvent(new d.w.Event('change')); await tick(80);
    assert.equal(d.local.state.settings.accountRules.age.days, 7, 'out-of-range value rejected');
    click(d.w, d.w.document.querySelector('[data-rule-mode="collapse"]')); await tick(80);
    assert.equal(d.local.state.settings.ruleMode, 'collapse');
  } finally { d.dom.window.close(); }
});
test('a stale tab (extension reloaded) shows a clear refresh prompt instead of "Extension context invalidated"', async () => {
  const dom = new JSDOM(`<html><body><div id="feed"></div></body></html>`, { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, shadows = new WeakMap();
  const realAttach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (options) { const shadow = realAttach.call(this, options); shadows.set(this, shadow); return shadow; };
  let stale = false;
  w.chrome = { runtime: { id: 'ext', async sendMessage(message) {
    if (stale) throw new Error('Extension context invalidated.');
    if (message.type === 'GET_FILTER') return { ok: true, data: { enabled: true, mode: 'collapse', handles: ['blocked_demo'], autoBlockHandles: [] } };
    return { ok: true, data: null };
  }, onMessage: { addListener() {} } } };
  const a = w.document.createElement('article'); a.dataset.testid = 'tweet';
  a.innerHTML = `<div data-testid="User-Name"><a href="/blocked_demo">@blocked_demo</a><a href="/blocked_demo/status/1"><time>Now</time></a></div><div data-testid="tweetText">Post</div>`;
  w.document.getElementById('feed').append(a);
  try {
    w.eval(source('core.js')); w.eval(source('content.js')); await tick(200);
    const card = shadows.get(a.querySelector('slop-shield-card'));
    stale = true;
    click(w, [...card.querySelectorAll('button')].find(b => b.textContent === 'Always allow')); await tick(80);
    assert.match(card.querySelector('.status').textContent, /Refresh this X tab/);
    const bars = w.document.querySelectorAll('slop-shield-stale'); assert.equal(bars.length, 1, 'one refresh bar');
    assert.ok([...shadows.get(bars[0]).querySelectorAll('button')].some(b => b.textContent === 'Refresh'));
    click(w, [...card.querySelectorAll('button')].find(b => b.textContent === 'Always allow')); await tick(80);
    assert.equal(w.document.querySelectorAll('slop-shield-stale').length, 1, 'never stacks');
  } finally { dom.window.close(); }
});
test('a background worker that is briefly unavailable is retried without a refresh prompt', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://x.com/home', runScripts: 'outside-only' });
  const w = dom.window;
  let calls = 0, failures = 1;
  w.chrome = { runtime: { id: 'ext', async sendMessage() {
    calls++;
    if (failures-- > 0) throw new Error('Could not establish connection. Receiving end does not exist.');
    return { ok: true };
  } } };
  try {
    w.eval(source('core.js'));
    assert.equal((await w.SlopCore.runtimeSend({ type: 'GET_FILTER' })).ok, true);
    assert.equal(calls, 2);
    calls = 0; failures = Infinity;
    await assert.rejects(w.SlopCore.runtimeSend({ type: 'GET_FILTER' }), /not responding/);
    assert.equal(calls, 3, 'retries are bounded');
    assert.equal(w.document.querySelectorAll('slop-shield-stale').length, 0);
    delete w.chrome.runtime.id;
    await assert.rejects(w.SlopCore.runtimeSend({ type: 'GET_FILTER' }), /Refresh this X tab/);
    assert.equal(w.document.querySelectorAll('slop-shield-stale').length, 1);
  } finally { dom.window.close(); }
});
