// Sidecar error contract → `electron.error.<code>` catalog keys.
//
// sidecar-errors.md defines a failed reply as {ok:false, error:{code, params, detail}}.
// Older replies still send {ok:false, error:"invalid-server-url", detail} and rejected
// calls arrive as Error("sidecar-timeout"). All of them normalize to one shape here, so
// the UI looks up one key per code and falls back to `electron.error.generic`.
//
// The renderer never loads this file: preload.js carries a copy because a sandboxed
// preload cannot require local modules. Change the two together.

// Catalog key inside the electron namespace, e.g. `error.auth.expired`.
const KEY_PREFIX = 'error.';
const GENERIC_KEY = KEY_PREFIX + 'generic';
// Full key as written in sidecar-errors.md: `electron.error.<code>`.
const FULL_PREFIX = 'electron.' + KEY_PREFIX;
const CODE_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const MAX_CODE_LENGTH = 64;
const MAX_DETAIL_LENGTH = 200;

function asCode(value) {
  const code = String(value == null ? '' : value).trim().toLowerCase();
  if (!code || code.length > MAX_CODE_LENGTH || !CODE_RE.test(code)) return '';
  return code;
}

function asParams(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asDetail(value) {
  if (value == null) return '';
  const text = String(value).trim();
  return text.length > MAX_DETAIL_LENGTH ? text.slice(0, MAX_DETAIL_LENGTH) : text;
}

function normalize(input) {
  if (typeof input === 'string') return { code: asCode(input), params: {}, detail: '' };
  if (!input || typeof input !== 'object') return { code: '', params: {}, detail: '' };
  const source = input.sidecar && typeof input.sidecar === 'object' ? input.sidecar : input;
  const nested = source.error && typeof source.error === 'object' && !Array.isArray(source.error)
    ? source.error
    : null;
  const code = asCode(nested
    ? (nested.code || nested.error)
    : (source.code || source.error || source.message));
  const params = asParams(nested ? nested.params : source.params);
  const detail = asDetail(nested ? (nested.detail || source.detail) : (source.detail || source.message));
  return { code, params, detail };
}

function keyFor(code) {
  const safe = asCode(code);
  return safe ? KEY_PREFIX + safe : GENERIC_KEY;
}

function fullKey(code) {
  return 'electron.' + keyFor(code);
}

module.exports = { normalize, keyFor, fullKey, KEY_PREFIX, FULL_PREFIX, GENERIC_KEY, CODE_RE };
