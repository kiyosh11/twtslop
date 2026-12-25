// Builds the GitHub Pages site into _site/:
//   index.html      landing page (site/index.html)
//   privacy.html    rendered from PRIVACY.md
//   screenshots/    store screenshots
//   demo/           the live demo: real extension pages + a fake chrome.* API
const fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, ".."), out = path.join(root, "_site");
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

copy("site/index.html", "index.html");
copy("extension/icons/128.png", "icon.png");
copy("store/screenshots", "screenshots");

// Privacy policy: a small, safe Markdown subset (headings, paragraphs, bold, code, links).
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
const blocks = fs.readFileSync(path.join(root, "PRIVACY.md"), "utf8").replace(/\r/g, "").split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
const body = blocks.map(b => b.startsWith("# ") ? `<h1>${inline(b.slice(2))}</h1>` : b.startsWith("## ") ? `<h2>${inline(b.slice(3))}</h2>` : `<p>${inline(b.replace(/\n/g, " "))}</p>`).join("\n");
fs.writeFileSync(path.join(out, "privacy.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy policy · Slop Shield</title><meta name="color-scheme" content="dark"><link rel="icon" href="icon.png">
<style>body{margin:0;background:#10120f;color:#e6ebde;font:16px/1.75 "Segoe UI",system-ui,Arial,sans-serif}main{max-width:760px;margin:auto;padding:40px 24px 70px}a{color:#b8ed6c}h1{font-size:36px;letter-spacing:-1px;line-height:1.15}p{color:#c3ccb6}code{background:#1b2117;border:1px solid #30352a;border-radius:5px;padding:1px 6px;font-size:14px}.back{font-size:14px;text-decoration:none}</style></head>
<body><main><a class="back" href="./">← Slop Shield</a>
${body}
</main></body></html>
`);

// Live demo: same relative layout as the local preview server.
copy("extension", "demo/extension");
copy("store/preview/index.html", "demo/store/preview/index.html");
copy("store/preview/mock-chrome.js", "demo/store/preview/mock-chrome.js");
for (const page of ["popup.html", "dashboard.html"]) {
  const file = path.join(out, "demo/extension", page);
  const html = fs.readFileSync(file, "utf8");
  if (!html.includes("<head>")) throw new Error(`${page}: no <head>`);
  fs.writeFileSync(file, html.replace("<head>", '<head><script src="../store/preview/mock-chrome.js"></script>'));
}
fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log("Built site in", out);
