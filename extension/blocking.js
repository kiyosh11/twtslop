/* Background queue coordinator. No X credentials or private API calls. */
globalThis.createSlopBlocker = ({ chrome, core: C, getState }) => {
  const KEY = "autoBlockJob";
  let chain = Promise.resolve();
  const serial = fn => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  const load = async () => (await chrome.storage.session.get(KEY))[KEY] || null;
  const history = async () => (await chrome.storage.local.get("blockHistory")).blockHistory || { owner: "", accounts: {} };
  const seenFor = (recorded, owner) => Object.hasOwn(recorded.accounts, owner) && Array.isArray(recorded.accounts[owner]) ? recorded.accounts[owner] : [];
  const eligible = state => C.accounts(state).filter(a => C.eligible(a, state)).map(a => a.handle);
  const pathHandle = sender => {
    try { return C.handle(new URL(sender.url).pathname.replace(/^\//, "").replace(/\/$/, "")); } catch { return ""; }
  };
  async function save(job, notify = false) {
    job.updatedAt = new Date().toISOString();
    await chrome.storage.session.set({ [KEY]: job });
    if (notify) await chrome.tabs.sendMessage(job.tabId, { type: "AUTO_BLOCK_CONTROL", status: job.status }).catch(() => {});
    return job;
  }
  async function create(handles, origin) {
    if (!Array.isArray(handles) || !handles.length || handles.length > 1000) throw new Error("Choose between 1 and 1,000 accounts to auto-block.");
    const candidates = [...new Set(handles.map(C.handle))];
    const allowed = new Set(eligible(await getState()));
    const queue = candidates.filter(handle => allowed.has(handle));
    if (!queue.length) throw new Error("No eligible accounts. Check your allowlist and selected categories.");
    const existing = await load();
    if (existing && ["running", "paused"].includes(existing.status)) throw new Error("Stop or finish the current auto-block queue first.");
    const tab = await chrome.tabs.create({ url: "about:blank" });
    const knownOwner = origin === "sync" ? (await history()).owner : "";
    const job = { id: crypto.randomUUID(), origin, tabId: tab.id, status: "running", owner: knownOwner, handles: queue, index: 0, results: [], message: "Opening the first profile…", delaySeconds: 5 };
    await save(job);
    try { await chrome.tabs.update(tab.id, { url: `https://x.com/${queue[0]}` }); }
    catch (error) { job.status = "paused"; job.message = error.message; await save(job); }
    return job;
  }
  async function current(message, sender) {
    const job = await load();
    if (!job || job.id !== message.jobId || job.tabId !== sender.tab?.id || job.status !== "running") throw new Error("Auto-blocking is paused or stopped.");
    if (job.handles[job.index] !== C.handle(message.handle) || pathHandle(sender) !== job.handles[job.index]) throw new Error("The queue no longer matches this profile.");
    return job;
  }
  async function context(job, owner) {
    owner = C.handle(owner);
    if (job.owner && job.owner !== owner) {
      job.status = "paused"; job.message = "The signed-in X account changed. Stop this queue and start a new one.";
      await save(job, true); throw new Error(job.message);
    }
    if (!job.owner) { job.owner = owner; job.message = `Blocking as @${owner}`; await save(job); }
    const handle = job.handles[job.index];
    const value = await getState();
    const chosen = new Set(eligible(value).filter(h => (job.manual || []).includes(h)));
    const allowed = new Set(job.origin === "sync" ? [...C.automaticHandles(value), ...chosen] : eligible(value));
    const recorded = await history();
    return { skip: !allowed.has(handle) || handle === owner || (job.origin === "sync" && !chosen.has(handle) && seenFor(recorded, owner).includes(handle)), delaySeconds: job.delaySeconds };
  }
  async function reconcile(restart = false) {
    const state = await getState(), existing = await load();
    if (!state.settings.autoBlockOnSync && !(state.settings.countryFiltering && state.settings.countryAction === "auto")) {
      if (existing?.origin === "sync" && existing.status === "running") { existing.status = "paused"; existing.message = "Automatic blocking after sync was disabled."; await save(existing, true); }
      return;
    }
    if (existing && (["running", "paused"].includes(existing.status) || (existing.status === "stopped" && !restart))) return;
    const recorded = await history(), seen = new Set(seenFor(recorded, recorded.owner));
    const pending = C.automaticHandles(state).filter(handle => !seen.has(handle) && handle !== recorded.owner);
    if (pending.length) await create(pending.slice(0, 1000), "sync");
  }
  return {
    status: load,
    recordManual: (handle, owner) => serial(async () => {
      const data = await history();
      const accounts = Object.assign(Object.create(null), data.accounts);
      accounts[owner] = [...new Set([...(Object.hasOwn(accounts, owner) ? accounts[owner] : []), handle])].slice(-50000);
      data.accounts = accounts; data.owner = owner;
      const details = data.details || [];
      if (!details.some(item => item.owner === owner && item.handle === handle)) details.push({ owner, handle, result: "already-blocked", source: "profile-verification", recordedAt: new Date().toISOString() });
      data.details = details.slice(-50000);
      await chrome.storage.local.set({ blockHistory: data });
      return true;
    }),
    pauseFromTab: (message, sender) => serial(async () => {
      const job = await load();
      if (!job || job.id !== message.jobId || job.tabId !== sender.tab?.id || job.status !== "running") throw new Error("No active auto-block queue in this tab.");
      job.status = "paused"; job.message = "Paused from X."; return save(job, true);
    }),
    start: handles => serial(async () => create(handles || eligible(await getState()), "manual")),
    enqueue: handles => serial(async () => {
      const existing = await load();
      if (!existing || !["running", "paused"].includes(existing.status)) return create(handles, "manual");
      const allowed = new Set(eligible(await getState()));
      const add = [...new Set(handles.map(C.handle))].filter(handle => allowed.has(handle) && !existing.handles.includes(handle));
      if (!add.length) return existing;
      existing.handles.push(...add);
      // Remember that the user chose these, so an automatic queue still blocks them.
      existing.manual = [...new Set([...(existing.manual || []), ...add])];
      existing.message = `Added @${add.join(", @")} to the queue.`;
      return save(existing);
    }),
    reconcile: restart => serial(() => reconcile(restart)),
    claim: sender => serial(async () => {
      const job = await load();
      if (job?.tabId !== sender.tab?.id || job.status !== "running") return null;
      if (pathHandle(sender) === job.handles[job.index]) return job;
      job.status = "paused"; job.message = "The X tab left the queued profile. Resume to return to it."; await save(job, true);
      return null;
    }),
    step: (message, sender) => serial(async () => context(await current(message, sender), message.owner)),
    report: (message, sender) => serial(async () => {
      const job = await current(message, sender);
      if (message.result === "error") { job.status = "paused"; job.message = String(message.error || "X could not complete the block.").slice(0, 300); return save(job, true); }
      if (!["blocked", "already-blocked", "skipped"].includes(message.result)) throw new Error("Invalid block result.");
      if (message.result !== "skipped" && !job.owner) throw new Error("The signed-in X account has not been checked.");
      if (message.result !== "skipped") {
        const recorded = await history();
        recorded.owner = job.owner;
        // Use a null-prototype map so any valid X handle is safe as a key.
        const accounts = Object.assign(Object.create(null), recorded.accounts);
        accounts[job.owner] = [...new Set([...(Object.hasOwn(accounts, job.owner) ? accounts[job.owner] : []), message.handle])].slice(-50000);
        recorded.accounts = accounts;
        const details = recorded.details || [];
        if (!details.some(item => item.owner === job.owner && item.handle === message.handle)) details.push({ owner: job.owner, handle: message.handle, result: message.result, recordedAt: new Date().toISOString(), source: "auto-block" });
        recorded.details = details.slice(-50000);
        await chrome.storage.local.set({ blockHistory: recorded });
      }
      job.results.push({ handle: message.handle, result: message.result });
      job.index++;
      job.status = job.index === job.handles.length ? "completed" : "running";
      job.message = job.status === "completed" ? "Auto-block queue finished." : `Waiting ${job.delaySeconds} seconds before the next profile…`;
      await save(job);
      return job;
    }),
    next: (message, sender) => serial(async () => {
      const job = await load();
      if (!job || job.id !== message.jobId || job.status !== "running" || job.tabId !== sender.tab?.id || job.index !== message.index || pathHandle(sender) !== job.results.at(-1)?.handle) throw new Error("The queue is no longer ready to advance.");
      await chrome.tabs.update(job.tabId, { url: `https://x.com/${job.handles[job.index]}` });
      return true;
    }),
    control: action => serial(async () => {
      const job = await load(); if (!job) throw new Error("No auto-block queue has been started.");
      if (!["pause", "resume", "stop"].includes(action)) throw new Error("Unknown queue action.");
      if (["completed", "stopped"].includes(job.status)) throw new Error("This queue has already ended.");
      if (action === "resume" && job.status !== "paused") throw new Error("Pause the queue before resuming it.");
      job.status = action === "resume" ? "running" : action === "stop" ? "stopped" : "paused";
      job.message = action === "resume" ? "Resuming…" : action === "stop" ? "Queue stopped." : "Queue paused.";
      await save(job, action !== "resume");
      if (action === "resume") {
        try { await chrome.tabs.update(job.tabId, { url: `https://x.com/${job.handles[job.index]}` }); }
        catch {
          const tab = await chrome.tabs.create({ url: "about:blank" }); job.tabId = tab.id; await save(job);
          await chrome.tabs.update(tab.id, { url: `https://x.com/${job.handles[job.index]}` });
        }
      }
      return job;
    }),
    tabClosed: tabId => serial(async () => {
      const job = await load();
      if (job?.tabId === tabId && job.status === "running") { job.status = "paused"; job.message = "The X tab was closed. Resume to open it again."; await save(job); }
    })
  };
};
