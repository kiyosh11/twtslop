// Local UI/DOM test harness. This file and its browser mocks are NOT packaged.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === '/preview' || url.pathname === '/popup-preview') {
    const file = url.pathname === '/popup-preview' ? 'popup.html' : 'dashboard.html';
    const html = fs.readFileSync(path.join(root, 'extension', file), 'utf8').replace('<head>', '<head><base href="/extension/"><script src="/tests/browser-mock.js"></script>');
    res.writeHead(200, { 'Content-Type': mime['.html'] }); return res.end(html);
  }
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  const file = path.resolve(root, '.' + decoded);
  if (!file.startsWith(root + path.sep) || !/\/(extension|tests)\//.test(url.pathname)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (error, content) => {
    if (error) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'text/plain', 'Cache-Control': 'no-store' }); res.end(content);
  });
});
server.listen(4173, '127.0.0.1', () => console.log('UI preview: http://127.0.0.1:4173/preview\nContent-script checks: http://127.0.0.1:4173/tests/content-fixture.html'));
