/* Reads only X's explicitly labelled About this account UI, never bio text. */
(() => {
  const C = globalThis.SlopCore;
  function profileHandle() {
    const match = location.pathname.match(/^\/([a-z0-9_]{1,15})(?:\/about)?\/?$/i);
    try { return match ? C.handle(match[1]) : null; } catch { return null; }
  }
  let viewer = { id: "", handle: "" }, ownerFlight;
  function viewerId() {
    try { return document.cookie.match(/(?:^|;\s*)twid=u%3D(\d+)/)?.[1] || ""; } catch { return ""; }
  }
  function owner() {
    const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    try {
      if (!link) return null;
      const url = new URL(link.getAttribute("href"), location.origin);
      if (url.origin !== location.origin) return null;
      const handle = C.handle(url.pathname.replaceAll("/", ""));
      viewer = { id: viewerId(), handle };
      return handle;
    } catch { return null; }
  }
  // The narrow X layout hides the profile tab link; resolve the signed-in
  // account from X's same-origin account shell, keyed by the twid cookie.
  async function ownerAsync() {
    const direct = owner();
    if (direct) return direct;
    const id = viewerId();
    if (!id) return null;
    if (viewer.id === id && viewer.handle) return viewer.handle;
    try {
      const cached = sessionStorage.getItem(`slopShieldViewer:${id}`);
      if (cached) { viewer = { id, handle: C.handle(cached) }; return viewer.handle; }
    } catch {}
    if (!ownerFlight) ownerFlight = (async () => {
      const remember = handle => { viewer = { id, handle }; try { sessionStorage.setItem(`slopShieldViewer:${id}`, handle); } catch {} return handle; };
      // X's account-switcher list carries each signed-in account's ID and handle.
      try {
        const ct0 = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/)?.[1];
        if (ct0) {
          const response = await fetch("/i/api/1.1/account/multi/list.json", { credentials: "include", headers: { authorization: C.X_WEB_BEARER, "x-csrf-token": ct0, "x-twitter-auth-type": "OAuth2Session", "x-twitter-active-user": "yes" } });
          if (response.ok) {
            const mine = ((await response.json())?.users || []).find(user => String(user.user_id) === id);
            if (mine?.screen_name) return remember(C.handle(mine.screen_name));
          }
        }
      } catch {}
      // Last resort: X's account shell HTML.
      try {
        const response = await fetch(`/i/user/${id}`, { credentials: "include" });
        if (!response.ok) return null;
        const html = await response.text();
        const match = html.match(new RegExp(`"${id}"\\s*:\\s*\\{[^}]*?"screen_name":"([a-z0-9_]{1,15})"`, "i"));
        if (!match) return null;
        const handle = C.handle(match[1]);
        viewer = { id, handle };
        try { sessionStorage.setItem(`slopShieldViewer:${id}`, handle); } catch {}
        return handle;
      } catch { return null; }
    })().finally(() => { ownerFlight = null; });
    return ownerFlight;
  }
  function profileMatches(handle) {
    const name = document.querySelector('[data-testid="UserName"]');
    const names = [...(name?.querySelectorAll("span") || [])].map(el => el.textContent.trim().toLowerCase()).filter(text => /^@[a-z0-9_]{1,15}$/.test(text));
    return profileHandle() === handle && names.at(-1) === `@${handle}`;
  }
  function field(panel, labelPattern) {
    const labels = [...panel.querySelectorAll("span,div")].filter(el => !el.children.length && labelPattern.test(el.textContent.trim()) && !el.closest('article,[data-testid="UserDescription"]'));
    for (const label of labels) {
      let row = label.parentElement;
      for (let depth = 0; row && depth < 5 && panel.contains(row); depth++, row = row.parentElement) {
        const leaves = [...row.querySelectorAll("span,div")].filter(el => !el.children.length && el.textContent.trim());
        const index = leaves.indexOf(label);
        if (index < 0) continue;
        for (const candidate of leaves.slice(index + 1)) {
          const value = candidate.textContent.trim();
          if (/^(connected via|date joined|\d+ username|account based in|verified|last on|since )/i.test(value)) break;
          return { value, row };
        }
      }
    }
    return null;
  }
  function read(root = document) {
    const panels = [...root.querySelectorAll('[role="dialog"], [data-testid="primaryColumn"]')];
    for (const panel of panels) {
      const heading = [...panel.querySelectorAll('h1,h2,[role="heading"]')].some(el => /^about (this|your) account$/i.test(el.textContent.trim()));
      if (!heading) continue;
      const base = field(panel, /^account based in$/i), connected = field(panel, /^connected via$/i);
      if (!base && !connected) continue;
      const location = base?.value || "", connectedVia = connected?.value || "";
      if (!location && !connectedVia) continue;
      const baseCountry = C.country(location), baseRegion = C.region(location);
      const storeCountry = C.storeCountry(connectedVia), storeRegion = C.region(connectedVia);
      const warning = /may not be accurate|might not be accurate|location may be inaccurate/i;
      return {
        location,
        countryCode: baseCountry?.code || "",
        regionCode: baseCountry ? "" : baseRegion?.code || "",
        inaccurate: Boolean(base && base.row !== panel && warning.test(base.row.textContent)),
        connectedVia,
        connectedViaCountryCode: storeCountry?.code || "",
        connectedViaRegionCode: storeCountry ? "" : storeRegion?.code || "",
        connectedViaInaccurate: Boolean(connected && connected.row !== panel && warning.test(connected.row.textContent))
      };
    }
    return null;
  }
  globalThis.SlopLocation = Object.freeze({ profileHandle, owner, ownerAsync, profileMatches, read });
})();
