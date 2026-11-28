// Workspace preload: the only host API exposed to the local Web UI.
const { contextBridge, ipcRenderer } = require('electron');

function lookup(messages, locale, key) {
  const catalog = messages[locale];
  return catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : null;
}

function formatText(text, params) {
  if (!params) return String(text);
  return String(text).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  ));
}

function translate(payload, key, params) {
  const name = String(key || '');
  if (!name || !payload) return '';
  const chain = [payload.locale, payload.fallback, payload.source];
  for (const loc of chain) {
    if (!loc) continue;
    const text = lookup(payload.messages || {}, loc, name);
    if (text !== null) return formatText(text, params);
  }
  return '';
}

function loadCatalog() {
  try {
    const payload = ipcRenderer.sendSync('i18n:catalog');
    return payload && typeof payload === 'object' ? payload : null;
  } catch (_) {
    return null;
  }
}

const i18nPayload = loadCatalog();

contextBridge.exposeInMainWorld('serapiHost', {
  showEngine: () => ipcRenderer.invoke('engine:show'),
  hideEngine: () => ipcRenderer.invoke('engine:hide'),
  loadEngine: (url) => ipcRenderer.invoke('engine:load', String(url)),
  invokeEngineApi: (method, args) => ipcRenderer.invoke('engine:api', String(method), args || []),
  lintEngine: (payload) => ipcRenderer.invoke('engine:lint', payload || {}),
  sidecar: {
    call: (method, params) => ipcRenderer.invoke('sidecar:call', String(method), params || {}),
  },
  onEngineEvent: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('engine:event', listener);
    return () => ipcRenderer.removeListener('engine:event', listener);
  },
  info: () => ipcRenderer.invoke('host:info'),
});

// Renderer-side i18n: catalog data plus t(); no copy lives in workspace/.
contextBridge.exposeInMainWorld('serapiI18n', {
  locale: i18nPayload ? i18nPayload.locale : 'zh-CN',
  messages: i18nPayload && i18nPayload.messages ? i18nPayload.messages : {},
  t: (key, params) => translate(i18nPayload, key, params),
});
