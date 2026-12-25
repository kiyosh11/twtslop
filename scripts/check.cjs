const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const ext = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
const contentVersion = fs.readFileSync(path.join(ext, 'content.js'), 'utf8').match(/const SCRIPT_VERSION = "([^"]+)"/)?.[1];
assert.equal(contentVersion, manifest.version, 'Feed diagnostics must recognize the packaged content-script version.');
for (const page of ['popup.html', 'dashboard.html']) assert.ok(!/v\d+\.\d+\.\d+/.test(fs.readFileSync(path.join(ext, page), 'utf8')), `${page} must read its version from the manifest, not hardcode it.`);
const required = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_page, ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap(s => [...s.js, ...s.css])];
for (const file of required) assert.ok(fs.existsSync(path.join(ext, file)), `Missing ${file}`);
for (const file of fs.readdirSync(ext).filter(f => f.endsWith('.js'))) {
  const script = fs.readFileSync(path.join(ext, file), 'utf8');
  for (const match of script.matchAll(/import\s+['"]\.\/([^'"]+)['"]/g)) assert.ok(fs.existsSync(path.join(ext, match[1])), `${file} imports missing ${match[1]}`);
  const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script, encoding: 'utf8' });
  assert.equal(result.status, 0, `${file}: ${result.stderr}`);
}
for (const file of ['dashboard.html', 'popup.html']) {
  const html = fs.readFileSync(path.join(ext, file), 'utf8');
  assert.ok(!/<script(?![^>]*src=)[^>]*>\s*\S/i.test(html), `${file} has an inline script`);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size, `${file} has duplicate IDs`);
  for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    if (/^https?:/.test(match[1])) continue;
    assert.ok(fs.existsSync(path.join(ext, match[1])), `${file} references missing ${match[1]}`);
  }
}
require('../extension/core.js');
SlopCore.parseList(JSON.parse(fs.readFileSync(path.join(ext, 'examples/accounts.json'), 'utf8')));
assert.deepEqual(SlopCore.initialState().remote.accounts, SlopCore.parseList(JSON.parse(fs.readFileSync(path.join(root, 'accounts.json'), 'utf8'))).accounts, 'Bundled starter handles must match accounts.json');
// The bundled offline starter list must match the published accounts.json.
const starter = JSON.parse(fs.readFileSync(path.join(ext, 'core.js'), 'utf8').match(/const STARTER_HANDLES = (\[[^\]]*\])/)[1]);
const published = JSON.parse(fs.readFileSync(path.join(root, 'accounts.json'), 'utf8')).accounts.map(a => a.handle.toLowerCase());
assert.deepEqual([...starter].sort(), [...published].sort(), 'STARTER_HANDLES in core.js must match accounts.json.');
console.log('Manifest, scripts, local assets, HTML, and example list passed validation.');
