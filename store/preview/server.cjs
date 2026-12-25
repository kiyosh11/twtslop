// Local preview of the real extension pages (popup, dashboard) with demo data.
// Run: node store/preview/server.cjs   then open http://localhost:8790/
// Extension files are served unchanged, except that a fake chrome.* API
// (mock-chrome.js) is injected into their HTML. Listens on localhost only.
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, "..", "..");
const PORT = Number(process.env.PORT) || 8790;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8" };
http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") { res.writeHead(302, { Location: "/store/preview/index.html" }); return res.end(); }
  const file = path.resolve(root, "." + rel);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end("Not found"); }
  let body = fs.readFileSync(file);
  const ext = path.extname(file);
  if (rel.startsWith("/extension/") && ext === ".html") body = Buffer.from(body.toString("utf8").replace("<head>", '<head><script src="../store/preview/mock-chrome.js"></script>'));
  res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(body);
}).listen(PORT, "127.0.0.1", () => console.log(`Slop Shield preview: http://localhost:${PORT}/`));
