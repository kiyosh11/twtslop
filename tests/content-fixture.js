(async () => {
  const results = [], report = document.getElementById('results'), feed = document.getElementById('feed');
  const listeners = [];
  let filter = { enabled: true, mode: 'collapse', handles: ['blocked_demo'] };
  let queue = null;
  globalThis.chrome = { runtime: { async sendMessage(message) {
    if (message.type === 'GET_FILTER') return { ok: true, data: structuredClone(filter) };
    if (message.type === 'GET_REVIEW') return { ok: true, data: queue };
    return { ok: true, data: null };
  }, onMessage: { addListener(fn) { listeners.push(fn); } } } };
  const wait = () => new Promise(resolve => setTimeout(resolve, 250));
  const check = (label, condition) => { results.push(`${condition ? 'PASS' : 'FAIL'} · ${label}`); report.textContent = results.join('\n'); if (!condition) throw new Error(label); };
  function article(handle, id = '1', quote = null) {
    const element = document.createElement('article'); element.dataset.testid = 'tweet';
    element.innerHTML = `<div data-testid="User-Name"><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time>Now</time></a></div><div data-testid="tweetText">Example post ${id}</div>`;
    if (quote) { const quoted = document.createElement('div'); quoted.innerHTML = `<div data-testid="User-Name"><a href="/${quote}">@${quote}</a></div>`; element.append(quoted); }
    feed.append(element); return element;
  }
  const blocked = article('blocked_demo'), good = article('good_demo', '2', 'blocked_demo');
  const script = document.createElement('script'); script.src = '/extension/content.js'; document.body.append(script);
  await new Promise(resolve => script.onload = resolve); await wait();
  try {
    check('Matching author is collapsed', blocked.classList.contains('slop-shield-collapsed'));
    check('Collapsed card is created', !!blocked.querySelector('slop-shield-card'));
    check('Quoted account does not hide the primary author', !good.classList.contains('slop-shield-collapsed'));
    const added = article('blocked_demo', '3'); await wait(); check('Dynamically inserted post is filtered', added.classList.contains('slop-shield-collapsed'));
    added.querySelector('[data-testid="User-Name"] a').setAttribute('href', '/good_demo'); await wait(); check('Recycled author link is re-evaluated', !added.classList.contains('slop-shield-collapsed'));
    filter.mode = 'hide'; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await wait(); check('Hide mode removes matching post from layout', getComputedStyle(blocked).display === 'none');
    filter.enabled = false; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await wait(); check('Pausing restores post and removes card', getComputedStyle(blocked).display !== 'none' && !blocked.querySelector('slop-shield-card'));
    filter.enabled = true; filter.mode = 'collapse'; filter.handles = []; listeners.forEach(fn => fn({ type: 'FILTER_CHANGED' })); await wait(); check('Allowlist or source removal restores a post', !blocked.classList.contains('slop-shield-collapsed'));
    results.push('\nAll 8 content script checks passed.'); report.textContent = results.join('\n'); document.title = 'PASS · Slop Shield content tests';
  } catch (error) { document.title = 'FAIL · ' + error.message; }
})();
