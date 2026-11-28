// i18n contract: catalogs are shared with Python, renderer gets data + t().
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPayload, translate, translateError, formatText } = require('../i18n');

const root = path.join(__dirname, '..');
const repoCatalogs = path.join(root, '..', 'i18n');

const payload = buildPayload('electron', 'en', repoCatalogs);
assert.equal(payload.locale, 'en');
assert.equal(translate(payload, 'workspace.welcome.title'), 'Welcome to Serapi');
assert.equal(translate(payload, 'connection.connected', { host: 'demo' }), 'Connected to demo');
assert.equal(translate(payload, 'missing.key'), '', 'missing key must not leak the key name');

// Toast prefixes live in the catalog. A literal prefix concatenated with a
// translated tail leaks mixed-language output ("写回失败：This segment is read-only…").
assert.equal(translate(payload, 'workspace.toast.write_failed', { reason: 'Read-only' }),
  'Write-back failed: Read-only');
assert.equal(translate(payload, 'workspace.toast.write_blocked'), 'Writing is blocked by policy');
const zhPayload = buildPayload('electron', 'zh-CN', repoCatalogs);
assert.equal(translate(zhPayload, 'workspace.toast.write_failed', { reason: '只读' }), '写回失败：只读');
const workspaceJs = fs.readFileSync(path.join(root, 'workspace', 'app.js'), 'utf8');
assert.doesNotMatch(workspaceJs, /"[^"\n]*[：:]\s*"\s*\+/,
  'no literal prefix may be concatenated with translated text in the workspace');
for (const key of ['write_blocked', 'write_failed', 'write_error', 'open_engine_failed', 'connect_failed']) {
  assert.ok(translate(payload, `workspace.toast.${key}`, { reason: 'x' }).includes('x')
    || translate(payload, `workspace.toast.${key}`) !== '',
    `catalog has workspace.toast.${key}`);
}
const edgeCases = [
  ['Connected to {host}', { host: 'h1' }, 'Connected to h1'],
  ['Connected to {host}', {}, 'Connected to '],
  ['Connected to {hsot}', { host: 'h1' }, 'Connected to '],
  ['A {x} B', {}, 'A  B'],
  ['{n}+{n}={n}', { n: '2' }, '2+2=2'],
  ['a {not a name} b', {}, 'a {not a name} b'],
  ['row {0}', {}, 'row {0}'],
];
for (const [template, params, expected] of edgeCases) {
  assert.equal(formatText(template, params), expected, `${template} with ${JSON.stringify(params)}`);
}

const reported = [];
const withoutHost = translate(payload, 'connection.connected', undefined, (name) => reported.push(name));
assert.ok(!withoutHost.includes('{'), 'missing parameters must not leak a placeholder');
assert.ok(withoutHost.startsWith('Connected to'), 'text still renders around the missing value');
assert.deepEqual(reported, ['host'], 'a dropped parameter is reported, so typos stay diagnosable');

const generic = translateError(payload, {});
assert.ok(generic.includes('unknown'), 'generic text always has a code value');
assert.ok(!generic.includes('{'), 'generic text never leaks a placeholder');
const coded = translateError(payload, { error: { code: 'auth.expired' } });
assert.ok(coded.length > 0, 'known codes still resolve');
assert.ok(!coded.includes('{') && !coded.includes('error.auth.expired'), 'known code renders text, not the key');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serapi-i18n-'));
try {
  fs.mkdirSync(path.join(tmp, 'zh-CN'));
  fs.mkdirSync(path.join(tmp, 'en'));
  fs.writeFileSync(path.join(tmp, 'locales.json'), JSON.stringify({
    source: 'zh-CN', fallback: 'zh-CN', enabled: ['zh-CN', 'en'],
  }));
  fs.writeFileSync(path.join(tmp, 'zh-CN', 'electron.json'), JSON.stringify({
    status: { only_source: '原文 {n}' },
  }));
  fs.writeFileSync(path.join(tmp, 'en', 'electron.json'), JSON.stringify({
    status: { other: 'other' },
  }));
  const fallback = buildPayload('electron', 'en', tmp);
  assert.equal(translate(fallback, 'status.only_source', { n: 2 }), '原文 2',
    'en must fall back to zh-CN source text');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const inject = fs.readFileSync(path.join(root, 'bridge-inject.js'), 'utf8');
assert.match(preload, /serapiI18n/, 'preload exposes renderer i18n');
assert.match(preload, /i18n:catalog/, 'preload requests the catalog');
assert.match(main, /getI18nPayload\('electron'\)|buildPayload\('electron'\)/,
  'main serves the electron catalog');
assert.match(inject, /__SERAPI_I18N/, 'injected pages receive a catalog');

const preloadSource = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
assert.match(preloadSource, /serapiI18n[\s\S]*error: \(input\)/,
  'preload exposes the sidecar error mapping');
assert.match(main, /error-codes/, 'main normalizes sidecar errors through the shared mapping');

console.log('I18N_CONTRACT: PASS');
