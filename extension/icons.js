/* Outline SVG icons (drawn for Slop Shield) and safe insertion of bundled
   flag SVGs (flag-icons, MIT, see flags/LICENSE.txt). Shared by page scripts. */
(() => {
  if (globalThis.SlopIcons) return;
  const PATHS = {
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V5"/><circle cx="12" cy="4" r="1"/><path d="M9 13v1.5M15 13v1.5"/><path d="M2 13v3M22 13v3"/>',
    heart: '<path d="M12 20s-7-4.4-9.2-8.6C1.4 8.6 3 5 6.5 5c2 0 3.6 1.1 5.5 3c1.9-1.9 3.5-3 5.5-3C21 5 22.6 8.6 21.2 11.4C19 15.6 12 20 12 20z"/>',
    sparkles: '<path d="M11 3l1.8 4.7l4.7 1.8l-4.7 1.8L11 16l-1.8-4.7L4.5 9.5l4.7-1.8z"/><path d="M18.5 14.5l.8 2.2l2.2.8l-2.2.8l-.8 2.2l-.8-2.2l-2.2-.8l2.2-.8z"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6v.6"/><path d="M12 17.5h.01"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9c-4.6-1-8-4.5-8-9V6z"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5M4 3.5v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5M20 20.5v-4h-4"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9l-9 9z"/><circle cx="8" cy="8" r="1.5"/>'
  };
  const parser = new DOMParser();
  function icon(name, size = 12) {
    const doc = parser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || PATHS.help}</svg>`, "image/svg+xml");
    return document.importNode(doc.documentElement, true);
  }
  // Flags come from the extension's own files, but are still sanitized before use.
  function flag(svgText, width = 16, height = 12) {
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== "svg" || doc.querySelector("parsererror")) return null;
    for (const node of root.querySelectorAll("script, foreignObject, iframe, object, embed, a")) node.remove();
    for (const node of [root, ...root.querySelectorAll("*")]) {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase(), value = attr.value.trim().toLowerCase();
        if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && !value.startsWith("#"))) node.removeAttribute(attr.name);
      }
    }
    root.setAttribute("width", String(width)); root.setAttribute("height", String(height));
    root.setAttribute("preserveAspectRatio", "xMidYMid slice"); root.setAttribute("aria-hidden", "true");
    return document.importNode(root, true);
  }
  globalThis.SlopIcons = Object.freeze({ icon, flag, names: Object.keys(PATHS) });
})();
