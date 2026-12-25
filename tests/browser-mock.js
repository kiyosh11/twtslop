// Test-only Chrome API shim; the dashboard uses the REAL background worker logic.
(() => {
  let receiver;
  const changeListeners = [], tabs = new Map(), alarmMap = new Map();
  const session = {};
  const store = JSON.parse(localStorage.getItem('slop-shield-preview') || '{}');
  const event = () => ({ addListener() {} });
  function area(data, persistent = false) {
    return {
      async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
      async set(items) {
        const changes = {};
        for (const [key, value] of Object.entries(items)) { changes[key] = { oldValue: data[key], newValue: structuredClone(value) }; data[key] = structuredClone(value); }
        if (persistent) localStorage.setItem('slop-shield-preview', JSON.stringify(data));
        for (const fn of changeListeners) fn(changes, persistent ? 'local' : 'session');
      }, async remove(key) { delete data[key]; }, async setAccessLevel() {}
    };
  }
  const getURL = page => new URL(`/extension/${page}`, location.origin).href;
  globalThis.chrome = {
    runtime: {
      getURL, onInstalled: event(), onStartup: event(),
      onMessage: { addListener(fn) { receiver = fn; } },
      async sendMessage(message) { await globalThis.backgroundReady; return new Promise(resolve => receiver(message, { url: getURL(location.pathname === '/popup-preview' ? 'popup.html' : 'dashboard.html') }, resolve)); },
      async openOptionsPage() { location.href = '/preview'; }
    },
    storage: { local: area(store, true), session: area(session), onChanged: { addListener(fn) { changeListeners.push(fn); } } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
    tabs: { async query() { return []; }, async sendMessage() {}, async create(details) { const tab = { id: tabs.size + 1, ...details }; tabs.set(tab.id, tab); return tab; }, async update(id, details) { Object.assign(tabs.get(id), details); }, onRemoved: event() },
    alarms: { async get(name) { return alarmMap.get(name); }, async create(name, details) { alarmMap.set(name, details); }, async clear(name) { alarmMap.delete(name); }, onAlarm: event() }
  };
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (url, options) => {
    if (String(url).startsWith('https://raw.githubusercontent.com/')) return realFetch('/extension/examples/accounts.json');
    return realFetch(url, options);
  };
  globalThis.backgroundReady = import('/extension/background.js');
})();
