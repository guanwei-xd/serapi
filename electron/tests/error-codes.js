// Error-code contract: sidecar codes → electron.error.<code>, generic fallback.
const assert = require('node:assert');
const path = require('node:path');
const { buildPayload, translateError } = require('../i18n');
const { normalize, keyFor, fullKey, GENERIC_KEY } = require('../error-codes');

const root = path.join(__dirname, '..');
const repoCatalogs = path.join(root, '..', 'i18n');
const en = buildPayload('electron', 'en', repoCatalogs);
const zh = buildPayload('electron', 'zh-CN', repoCatalogs);

// Contract shape from sidecar-errors.md.
assert.deepEqual(normalize({ error: { code: 'auth.expired', params: { user: 'a' }, detail: 'd' } }),
  { code: 'auth.expired', params: { user: 'a' }, detail: 'd' });
assert.equal(normalize({ code: 'net.timeout' }).code, 'net.timeout');
// Legacy shapes still reach the same mapping.
assert.equal(normalize('save-failed').code, 'save-failed');
assert.equal(normalize({ error: 'invalid-server-url', detail: 'd' }).detail, 'd');
assert.equal(normalize(new Error('sidecar-timeout')).code, 'sidecar-timeout');
assert.equal(normalize({ sidecar: { code: 'no-rows' } }).code, 'no-rows');
// A human sentence is not a code: it must fall back, not become a key.
assert.equal(normalize('Some unexpected text').code, '');
assert.equal(normalize(null).code, '');
assert.equal(normalize({ error: { code: 'Bad Code!' } }).code, '');

assert.equal(keyFor('auth.expired'), 'error.auth.expired');
assert.equal(fullKey('auth.expired'), 'electron.error.auth.expired');
assert.equal(keyFor('save-failed'), 'error.save-failed');
assert.equal(keyFor('SAVE-FAILED'), 'error.save-failed');
assert.equal(keyFor('Bad Code!'), GENERIC_KEY);
assert.equal(keyFor(''), GENERIC_KEY);

assert.equal(translateError(en, 'invalid-server-url'), 'The memoQ server address is not valid.');
assert.equal(translateError(zh, 'invalid-server-url'), 'memoQ 服务器地址无效。');
assert.equal(translateError(en, { error: { code: 'auth.expired' } }),
  'Your session has expired. Sign in to memoQ again.');
assert.equal(translateError(en, { error: { code: 'write.conflict' } }),
  'Someone else changed this segment. Reload it before writing back.');
// Unknown, malformed and missing codes get the generic text plus the code.
assert.match(translateError(en, 'not-in-catalog'), /\(not-in-catalog\)/);
assert.match(translateError(en, 'Some unexpected text'), /\(unknown\)/);
assert.match(translateError(en, null), /\(unknown\)/);
// Params that the catalog entry does not use must not leak braces.
assert.ok(!translateError(en, { code: 'net.timeout', params: { seconds: 3 } }).includes('{'));
// Both enabled locales must answer for every code the catalog knows.
for (const code of ['auth.expired', 'net.timeout', 'api.shape', 'write.conflict', 'limit.length',
  'sidecar-not-started', 'sidecar-timeout', 'sidecar-exited', 'invalid-url', 'http-only',
  'credentials-in-url', 'invalid-server-url', 'save-failed', 'engine-not-ready', 'no-rows',
  'read-segment-failed', 'no-tokens', 'hits-not-ready',
  'auth.required', 'net.unreachable', 'write.readonly', 'config.invalid',
  'sidecar.unavailable', 'unknown']) {
  for (const payload of [en, zh]) {
    const text = translateError(payload, code);
    assert.ok(text && !text.includes('{' + 'code}'), code + ' must be translated in ' + payload.locale);
  }
}

console.log('ERROR_CODES: PASS');