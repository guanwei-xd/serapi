// Main-process i18n loader for the Electron host.
// Catalogs are the repo-level i18n/*.json files; the workspace renderer gets
// them through preload, so no second copy of the copy lives in electron/.
const fs = require('node:fs');
const path = require('node:path');
const { normalize: normalizeError, keyFor: errorKey, GENERIC_KEY } = require('./error-codes');

const SOURCE_DEFAULT = 'zh-CN';

function resolveRoot(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.SERAPI_I18N_DIR) candidates.push(process.env.SERAPI_I18N_DIR);
  // Dev: electron/ -> repo root. Packaged: __dirname is the asar root.
  candidates.push(path.join(__dirname, '..', 'i18n'));
  candidates.push(path.join(__dirname, 'i18n'));
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'locales.json'))) return dir;
  }
  throw new Error('i18n: locales.json not found');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function flatten(node, prefix, out) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    out[prefix] = node;
    return out;
  }
  for (const key of Object.keys(node)) {
    const next = prefix ? prefix + '.' + key : key;
    flatten(node[key], next, out);
  }
  return out;
}

function loadCatalog(root, locale, namespace) {
  const file = path.join(root, locale, namespace + '.json');
  if (!fs.existsSync(file)) return null;
  return flatten(readJson(file), '', {});
}

function buildPayload(namespace, locale, root) {
  const dir = resolveRoot(root);
  const meta = readJson(path.join(dir, 'locales.json'));
  const source = String(meta.source || SOURCE_DEFAULT);
  const fallback = String(meta.fallback || source);
  const enabled = Array.isArray(meta.enabled) && meta.enabled.length
    ? meta.enabled.map(String)
    : [source];
  if (!enabled.includes(source)) enabled.unshift(source);
  if (!enabled.includes(fallback)) enabled.push(fallback);
  let active = String(locale || process.env.SERAPI_LOCALE || fallback);
  if (!enabled.includes(active)) active = fallback;
  const messages = {};
  for (const loc of enabled) {
    const catalog = loadCatalog(dir, loc, namespace);
    if (catalog) messages[loc] = catalog;
  }
  return { source, fallback, locale: active, namespace: String(namespace), messages };
}

function lookup(messages, locale, key) {
  const catalog = messages[locale];
  return catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : null;
}

function formatText(text, params, onMissing) {
  // An unresolved placeholder must never reach the user: drop it instead of
  // printing "{host}". Missing parameters are the catalog's bug, not the user's.
  const values = params && typeof params === 'object' ? params : {};
  return String(text).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => {
    if (Object.prototype.hasOwnProperty.call(values, name)) return String(values[name]);
    if (typeof onMissing === 'function') onMissing(name);
    return '';
  });
}

function missingReporter(key) {
  return (name) => console.warn(`i18n: "${key}" is missing parameter "${name}"; placeholder dropped`);
}

function translate(payload, key, params, onMissing) {
  const name = String(key || '');
  if (!name || !payload) return '';
  const report = onMissing || missingReporter(name);
  const chain = [payload.locale, payload.fallback, payload.source];
  for (const loc of chain) {
    if (!loc) continue;
    const text = lookup(payload.messages || {}, loc, name);
    if (text !== null) return formatText(text, params, report);
  }
  return '';
}

// Sidecar failure → user-facing text: `electron.error.<code>`, generic + code otherwise.
function translateError(payload, input) {
  const info = normalizeError(input);
  const own = info.code ? translate(payload, errorKey(info.code), info.params) : '';
  if (own) return own;
  const generic = translate(payload, GENERIC_KEY, { code: info.code || 'unknown' });
  return generic || info.code;
}

module.exports = { buildPayload, formatText, translate, translateError, resolveRoot };
