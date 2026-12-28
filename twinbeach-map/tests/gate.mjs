import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import worker from '../deploy/_worker.js';

const sha256Hex = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sha256B64 = bytes => crypto.createHash('sha256').update(bytes).digest('base64');

const origin = 'https://example.test';
const env = {
  ACCESS_PASSWORD: 'local-test-only',
  AUTH_COOKIE_SECRET: 'local-cookie-fixture',
  ASSETS: { fetch: () => new Response('private fixture') },
};
const get = (path, headers) => worker.fetch(new Request(origin + path, { headers }), env);
assert.equal((await worker.fetch(new Request(origin), {})).status, 503);
const login = await get('/');
assert.match(await login.text(), /type="password"/);
assert.match(login.headers.get('cache-control'), /no-store/);
const assets = JSON.parse(await readFile('deploy/_meta.json', 'utf8'));
// Uploading the whole directory also publishes files absent from the manifest.
const appPattern = /^app\.[0-9a-f]{8}\.js$/i;
const apps = assets.filter(asset => appPattern.test(asset.name));
assert.equal(apps.length, 1);
assert.deepEqual((await readdir('deploy')).filter(name => appPattern.test(name)), [apps[0].name],
  'The upload folder must contain only the current fingerprinted app');

const appBytes = await readFile('deploy/' + apps[0].name);
const appHex = sha256Hex(appBytes);
const appDigest = sha256B64(appBytes);
assert.equal(apps[0].name, `app.${appHex.slice(0, 8)}.js`,
  'Finished app bytes must match its fingerprinted filename');

const html = await readFile('deploy/index.html', 'utf8');
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(inlineScripts.length, 1, 'Expected a single inline loader script in deploy/index.html');
const loaderText = inlineScripts[0][1];
const loaderDigest = sha256B64(Buffer.from(loaderText, 'utf8'));
assert.ok(loaderText.includes('./' + apps[0].name), 'Loader must reference the current app filename');
assert.ok(loaderText.includes(appDigest), 'Loader must pin the exact finished app SHA-256 digest');
assert.ok(loaderText.includes(String(appBytes.length)), 'Loader must pin the exact finished app byte length');

const headersText = await readFile('deploy/_headers', 'utf8');
const workerText = await readFile('deploy/_worker.js', 'utf8');
for (const [label, policySource] of [['_headers', headersText], ['_worker.js', workerText]]) {
  assert.ok(policySource.includes(`'sha256-${loaderDigest}'`), `${label} CSP must authorize the exact loader digest`);
  assert.ok(policySource.includes(`'sha256-${appDigest}'`), `${label} CSP must authorize the exact finished app digest`);
}

for (const { name, path, ext, size, hash, b64Len } of assets) {
  const bytes = await readFile('deploy' + path);
  assert.equal(bytes.length, size);
  const b64 = bytes.toString('base64');
  assert.equal(b64.length, b64Len);
  assert.equal(sha256Hex(b64 + ext).slice(0, 32), hash, `Manifest hash mismatch for ${name}`);
  const fp = name.match(/^(?:app|dem|og-image)\.([0-9a-f]{8})\.(?:js|bin|jpg)$/i);
  if (fp) assert.equal(sha256Hex(bytes).slice(0, 8), fp[1].toLowerCase(), `Content digest mismatch for ${name}`);
  if (/\.(js|bin)$/.test(path)) assert.equal((await get(path)).status, 401);
}
const result = await worker.fetch(new Request(origin + '/__auth/login', {
  method: 'POST', body: new URLSearchParams({ password: env.ACCESS_PASSWORD })
}), env);
assert.equal(result.status, 303);
const cookie = result.headers.get('set-cookie').split(';')[0];
assert.equal(await (await get('/', { cookie })).text(), 'private fixture');
