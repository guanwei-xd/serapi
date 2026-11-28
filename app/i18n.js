/* memoQ 注入脚本文案。catalog 由 app/i18n.py 序列化后注入 window.__SERAPI_I18N，
   这里不维护第二份文案源。无构建步骤，保持 ES5。 */
(function () {
  if (window.serapiT) return;

  var pack = window.__SERAPI_I18N || {};
  var locale = pack.locale || pack.fallback || 'zh-CN';
  var fallback = pack.fallback || 'zh-CN';
  var messages = pack.messages || {};
  var warned = {};

  function warnOnce(key, why) {
    if (warned[key]) return;
    warned[key] = true;
    if (window.console && console.warn) console.warn('i18n ' + why + ': ' + key);
  }

  function lookup(loc, key) {
    var catalog = messages[loc];
    if (!catalog || !Object.prototype.hasOwnProperty.call(catalog, key)) return null;
    return catalog[key];
  }

  function format(text, params, onMissing) {
    // Unresolved placeholders are dropped, never shown as "{host}".
    var values = params && typeof params === 'object' ? params : {};
    return String(text).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, function (match, name) {
      if (Object.prototype.hasOwnProperty.call(values, name)) return String(values[name]);
      if (typeof onMissing === 'function') onMissing(name);
      return '';
    });
  }

  window.serapiT = function (key, params) {
    if (!key) return '';
    var name = String(key);
    var text = lookup(locale, name);
    if (text === null && fallback !== locale) text = lookup(fallback, name);
    if (text === null) {
      warnOnce(name, 'missing');
      return '';
    }
    return format(text, params, function (missing) {
      warnOnce(name + ':' + missing, 'parameter');
    });
  };
})();
