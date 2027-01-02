// ==UserScript==
// @name              yyawf
// @description       新浪微博（Vue 3 版）内容过滤与界面功能增强（非官方个人增强分支，基于 tiansh/yawf）
// @namespace         https://github.com/tiansh
// @version           0.1.7
// @match             *://*.weibo.com/*
// @exclude           *://passport.weibo.com/*
// @exclude           *://account.weibo.com/*
// @exclude           *://security.weibo.com/*
// @exclude           *://verified.weibo.com/*
// @exclude           *://vip.weibo.com/*
// @exclude           *://open.weibo.com/*
// @exclude           *://kefu.weibo.com/*
// @exclude           *://photo.weibo.com/*
// @exclude           *://api.weibo.com/*
// @noframes
// @run-at            document-start
// @nocompat
// @connect           miaopai.com
// @connect           sina.cn
// @connect           sina.com.cn
// @connect           sinaimg.cn
// @connect           sinajs.cn
// @connect           t.cn
// @connect           weibo.com
// @author            田生 http://weibo.com/tsh90
// @license           MPL-2.0
// @homepageURL       https://github.com/qjlyg/yawf
// @supportURL        https://github.com/qjlyg/yawf/issues
// @updateURL         https://raw.githubusercontent.com/qjlyg/yawf/yyawf/yyawf.user.js
// @downloadURL       https://raw.githubusercontent.com/qjlyg/yawf/yyawf/yyawf.user.js
// @grant             unsafeWindow
// @grant             GM_getValue
// @grant             GM_setValue
// @grant             GM_addValueChangeListener
// @grant             GM_removeValueChangeListener
// @grant             GM_registerMenuCommand
// ==/UserScript==

/*!
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Unofficial fork maintained at https://github.com/qjlyg/yawf
 * Based on yyawf (0.0.11) by 田生 (https://github.com/tiansh/yawf).
 * Major modifications in this fork:
 * - Optimized early page injection & added retroactive Vue 3 takeover for late-loaded scripts
 * - Added default-to-"最新微博" home navigation & left sidebar shortcuts for "我的收藏" and "我的赞"
 * - Added browser native HTML5 video player with resolution selection, volume/mute memory, out-of-view auto-pause & interactive theater detail modal (live comments, likes, replies & collapsible threads)
 * - Added "功能增强" settings tab, default config support, live hot-reload, and menu command
 */

/* eslint-env browser, greasemonkey */

const configKey = 'CONFIG';
const messageKey = 'yawf-' + Array(64).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('');

const DEFAULT_CONFIG = {
  'enhance::defaultLatestWeibo': true,
  'enhance::leftNavFav': true,
  'enhance::leftNavLike': true,
  'enhance::nativeVideo': true,
  'enhance::videoQuality': 'best',
  'enhance::videoVolume': 100,
  'enhance::videoVolumeRemember': true,
  'enhance::videoMuted': false,
  'enhance::videoPauseOutOfView': true,
  'enhance::videoExpandButton': true,
};

//#region PAGE SCRIPT
const pageScriptMain = function (initialAllConfig, messageKey, defaultConfigs) {

  const $CONFIG = {}, yawfConfig = {};
  let activeProfileId = '';
  let isDebug = false;
  let vueAppInstance = null;

  //#region utils
  const log = function (...args) {
    if (!isDebug) return;
    if (typeof args[0] === 'string') console.log('[yyawf] ' + args[0], ...args.slice(1));
    else console.log('[yyawf]', ...args);
  };
  const kebabCache = new Map();
  const kebabCase = function (word) {
    if (typeof word !== 'string' || !word) return word;
    let cached = kebabCache.get(word);
    if (cached !== undefined) return cached;
    cached = word.replace(/./g, (char, index) => {
      const lower = char.toLowerCase();
      if (char === lower || index === 0) return lower;
      else return '-' + lower;
    });
    if (kebabCache.size < 4096) kebabCache.set(word, cached);
    return cached;
  };
  const isConfigValueEqual = (a, b) => {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (!Object.is(a[i], b[i])) return false;
      }
      return true;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      return JSON.stringify(a) === JSON.stringify(b);
    }
    return false;
  };
  const mountStyleNode = id => {
    const existing = document.getElementById(id);
    if (existing) return existing;
    const style = document.createElement('style');
    style.id = id;
    const target = document.head || document.documentElement || document.body;
    if (target) target.appendChild(style);
    else {
      document.addEventListener('DOMContentLoaded', () => {
        (document.head || document.documentElement || document.body)?.appendChild(style);
      }, { once: true });
    }
    return style;
  };
  let $style = null;
  const addStyle = css => {
    if (!$style) $style = mountStyleNode('yawf_page_style');
    $style.textContent += css + '\n';
  };
  const invokeContentScript = function (method, data) {
    const event = new CustomEvent(messageKey + 'CONTENT', { detail: { method, data } });
    document.dispatchEvent(event);
  };
  const handlers = {}, handle = (key, method) => handlers[key] = method;
  document.addEventListener(messageKey + 'PAGE', event => {
    if (!event?.detail) return;
    const { method, data } = event.detail;
    handlers[method]?.(data);
  });
  const dialog = config => {
    return appReady.then(app => {
      const dialogFn = app.config.globalProperties.$_w_dialog;
      if (typeof dialogFn !== 'function') return false;
      return new Promise(resolve => {
        dialogFn({
          ...config,
          action: () => resolve(true),
          cancel: () => resolve(false),
        });
      });
    });
  };
  handle('dialog', async ({ id, config }) => {
    invokeContentScript('dialogDone', { id, response: await dialog(config) });
  });
  handle('requestProfileId', () => {
    const idstr = activeProfileId || window.$CONFIG?.user?.idstr || String(window.$CONFIG?.uid || '');
    invokeContentScript('profileIdResult', { profileId: idstr });
  });
  //#endregion

  //#region 网络请求
  const xhr = {};
  handle('xhr', async ({ id, name, config }) => {
    invokeContentScript('xhrDone', { id, response: await xhr[name](config) });
  });
  /** @typedef {{ idstr: string; screen_name: string; avatar: string; }} UserInfo */
  const fetchUserInfo = (function () {
    const byId = new Map();
    const byName = new Map();

    let throttle = Promise.resolve();
    const raw = async function (param) {
      const url = new URL('/ajax/user/popcard/get', location.href);
      if (param.idstr) url.searchParams.set('id', param.idstr);
      else if (param.screen_name) url.searchParams.set('screen_name', param.screen_name);
      try {
        const resp = await fetch(url);
        if (resp.status !== 200) return null;
        const json = await resp.json();
        if (json && json.ok === 1 && json.data != null) {
          const data = json.data;
          if (data.idstr && data.screen_name) return data;
        }
        return null;
      } catch (e) {
        return null;
      }
    };

    const returnFromCache = function (param) {
      const { idstr, screen_name } = param;
      if (idstr && byId.has(idstr)) return byId.get(idstr);
      if (screen_name && byName.has(screen_name)) return byName.get(screen_name);
      return null;
    };
    const updateCacheItem = function (cache, key, data) {
      if (typeof cache.get(key)?.then === 'function') {
        if (cache.get(key) !== data) cache.get(key).resolver(data);
      } else if (data) cache.set(key, data);
      else cache.delete(key);
    };
    const updateCache = function (param, data) {
      if (param.idstr) updateCacheItem(byId, param.idstr, data);
      if (param.screen_name) updateCacheItem(byName, param.screen_name, data);
      if (data && typeof data.then !== 'function') {
        if (data.idstr) updateCacheItem(byId, data.idstr, data);
        if (data.screen_name) updateCacheItem(byName, data.screen_name, data);
      }
    };
    const writeCache = function (user) {
      updateCache({}, user);
    };

    const throttled = async function (param, config) {
      let cached = returnFromCache(param);
      if (cached) return cached;

      const promise = (function () {
        let r, p = new Promise(res => (r = res));
        p.resolver = r;
        return p;
      }());
      updateCache(param, promise);
      if (!config?.immediate) {
        const wait = throttle;
        throttle = throttle.then(() => promise.then(() => new Promise(res => setTimeout(res, 100))));
        await wait;
      }
      const cacheAfterWait = returnFromCache(param);
      if (cacheAfterWait !== promise) return cacheAfterWait;
      const data = await raw(param);
      updateCache(param, data);

      return promise;
    };

    const wrapped = async function (param, config) {
      const data = await throttled(param, config);
      return JSON.parse(JSON.stringify(data ?? null));
    };

    return {
      id: /** @type (id: string, config?: { immediate?: boolean }) => Promise<UserInfo | null> */ (id, config) => wrapped({ idstr: String(id) }, config),
      name: /** @type (name: string, config?: { immediate?: boolean }) => Promise<UserInfo | null> */ (name, config) => wrapped({ screen_name: String(name) }, config),
      writeCache,
    };
  }());
  xhr.userInfoById = fetchUserInfo.id;
  xhr.userInfoByName = fetchUserInfo.name;
  const writeUserCache = fetchUserInfo.writeCache;
  xhr.searchUsers = async function (keyword) {
    if (!keyword) return [];
    const url = new URL('/ajax/setting/searchUsers', location.href);
    url.searchParams.set('q', keyword);
    try {
      const resp = await fetch(url);
      if (resp.status !== 200) return [];
      const json = await resp.json();
      if (json && json.ok === 1 && Array.isArray(json.users)) {
        json.users.forEach(user => writeUserCache({ idstr: user.idstr, screen_name: user.screen_name, avatar: user.profile_image_url }));
        return json.users;
      }
      return [];
    } catch {
      return [];
    }
  };
  //#endregion

  //#region 配置
  const getConfigRaw = key => {
    if (Object.prototype.hasOwnProperty.call(yawfConfig, key) && yawfConfig[key] !== undefined) {
      return yawfConfig[key];
    }
    return defaultConfigs[key];
  };
  const getConfigBoolean = key => getConfigRaw(key) === true;
  const getConfigString = key => {
    const val = getConfigRaw(key);
    return typeof val === 'string' ? val : String(defaultConfigs[key] ?? '');
  };
  const getConfigNumber = (key, min = -Infinity, max = Infinity) => {
    const raw = Number(getConfigRaw(key));
    const fallback = Number(defaultConfigs[key] ?? 0);
    const num = Number.isFinite(raw) ? raw : fallback;
    return Math.min(max, Math.max(min, num));
  };
  const getConfigStrings = key => Array.isArray(yawfConfig[key]) ? yawfConfig[key].filter(x => typeof x === 'string') : [];

  const configChangeListeners = new Map();
  const onConfigChange = (keys, callback) => {
    keys.forEach(key => {
      if (!configChangeListeners.has(key)) configChangeListeners.set(key, []);
      configChangeListeners.get(key).push(callback);
    });
  };
  const persistPageConfigBatch = entries => {
    if (!activeProfileId || !entries || typeof entries !== 'object') return;
    Object.assign(yawfConfig, entries);
    invokeContentScript('setConfigBatch', { profileId: activeProfileId, entries });
  };
  handle('configUpdate', ({ allConfig, profileId, changedEntries }) => {
    if (!activeProfileId) return;
    const changedKeys = [];
    if (changedEntries && typeof changedEntries === 'object' && (!profileId || profileId === activeProfileId)) {
      const keys = Object.keys(changedEntries);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const prevVal = getConfigRaw(key);
        yawfConfig[key] = changedEntries[key];
        const nextVal = getConfigRaw(key);
        if (!isConfigValueEqual(prevVal, nextVal)) {
          changedKeys.push(key);
        }
      }
    } else if (allConfig && typeof allConfig === 'object') {
      const nextProfileConfig = allConfig[activeProfileId] ?? {};
      const allKeys = new Set([
        ...Object.keys(yawfConfig),
        ...Object.keys(nextProfileConfig),
        ...Object.keys(defaultConfigs),
      ]);
      allKeys.forEach(key => {
        const prevVal = getConfigRaw(key);
        if (Object.prototype.hasOwnProperty.call(nextProfileConfig, key)) {
          yawfConfig[key] = nextProfileConfig[key];
        } else {
          delete yawfConfig[key];
        }
        const nextVal = getConfigRaw(key);
        if (!isConfigValueEqual(prevVal, nextVal)) {
          changedKeys.push(key);
        }
      });
    } else {
      return;
    }
    isDebug = getConfigBoolean('about::debug');
    if (changedKeys.length) {
      const invoked = new Set();
      changedKeys.forEach(key => {
        (configChangeListeners.get(key) || []).forEach(fn => invoked.add(fn));
        (configChangeListeners.get('*') || []).forEach(fn => invoked.add(fn));
      });
      invoked.forEach(fn => {
        try { fn(changedKeys); } catch (e) { console.error('[yyawf]', e); }
      });
    }
  });
  //#endregion

  //#region 初始化（支持早注入拦截与迟到回溯接管）
  const isNonV7Subdomain = () => {
    const host = location.hostname;
    if (host && host !== 'weibo.com' && host !== 'www.weibo.com') return true;
    const path = location.pathname || '';
    if (/^\/(login\.php|signup|a\/bind)/i.test(path)) return true;
    return false;
  };

  const findMountedVueApp = () => {
    const appEl = document.getElementById('app');
    if (appEl?.__vue_app__?.config) return appEl.__vue_app__;
    if (document.querySelectorAll) {
      const vApps = document.querySelectorAll('[data-v-app]');
      for (let i = 0; i < vApps.length; i++) {
        const el = vApps[i];
        if (el?.__vue_app__?.config) return el.__vue_app__;
      }
    }
    if (document.body?.children) {
      const children = document.body.children;
      for (let i = 0; i < children.length; i++) {
        const el = children[i];
        if (el?.__vue_app__?.config) return el.__vue_app__;
      }
    }
    return null;
  };

  let appCapturedLate = false;
  let capturedAppInstance = null;
  let onVueAppCapturedSync = null;
  const hadEarlyWindowConfig = typeof window.$CONFIG !== 'undefined';

  /** @type {Promise<any>} */
  const appReady = new Promise(resolve => {
    // 0. 若非 V7 主站子域名则直接静默跳过，不污染 Object.prototype.$cookies，也不启动轮询
    if (isNonV7Subdomain()) return;

    let settled = false;
    let pollTimer = null;
    const prevDesc = Object.getOwnPropertyDescriptor(Object.prototype, '$cookies');
    const isVueApp = obj => obj && (obj._uid === 0 || (obj.config?.globalProperties && typeof obj.mixin === 'function'));

    const cleanupCookiesHook = () => {
      try {
        const currentDesc = Object.getOwnPropertyDescriptor(Object.prototype, '$cookies');
        if (currentDesc && currentDesc.set === cookiesSetter) {
          delete Object.prototype.$cookies;
          if (prevDesc && (typeof prevDesc.set === 'function' || typeof prevDesc.get === 'function' || 'value' in prevDesc)) {
            Object.defineProperty(Object.prototype, '$cookies', prevDesc);
          }
        }
      } catch { /* ignore */ }
    };

    const settle = (app, isLate) => {
      if (settled || !app) return;
      settled = true;
      appCapturedLate = Boolean(isLate);
      capturedAppInstance = app;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      cleanupCookiesHook();
      if (typeof onVueAppCapturedSync === 'function') {
        try { onVueAppCapturedSync(app); } catch (e) { console.error('[yyawf]', e); }
      }
      resolve(app);
    };

    function cookiesSetter(value) {
      if (isVueApp(this)) {
        Object.defineProperty(this, '$cookies', { value, writable: true, configurable: true, enumerable: true });
        settle(this, false);
      } else if (prevDesc && typeof prevDesc.set === 'function') {
        prevDesc.set.call(this, value);
      } else {
        Object.defineProperty(this, '$cookies', { value, writable: true, configurable: true, enumerable: true });
      }
    }

    // 1. 立即检查页面是否已经挂载过 Vue 3 实例（典型迟到场景）
    const existingApp = findMountedVueApp();
    if (existingApp) {
      settle(existingApp, true);
      return;
    }

    // 2. 注册 $cookies 属性拦截（早于 createApp 的常规快路径）
    try {
      Object.defineProperty(Object.prototype, '$cookies', {
        set: cookiesSetter,
        configurable: true,
        enumerable: false,
      });
    } catch { /* ignore */ }

    // 4. 兜底检测：若 createApp 已完成 $cookies 赋值但刚挂载到 DOM，通过短周期探测回溯接管
    const tryFallbackDetect = () => {
      if (settled) return true;
      const mounted = findMountedVueApp();
      if (mounted) {
        settle(mounted, true);
        return true;
      }
      return false;
    };

    let attempts = 0;
    const startPolling = () => {
      if (settled || pollTimer || tryFallbackDetect()) return;
      pollTimer = setInterval(() => {
        attempts += 1;
        if (tryFallbackDetect()) return;
        // 超过 12 秒仍无 Vue 3 实例（例如静态错误页或旧版特殊活动页），静默放弃并清理钩子
        if (document.readyState === 'complete' && attempts > 120) {
          clearInterval(pollTimer);
          pollTimer = null;
          cleanupCookiesHook();
        }
      }, 100);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        if (!tryFallbackDetect()) startPolling();
      }, { once: true });
    } else {
      startPolling();
    }
  });
  //#endregion

  //#region 预编译过滤逻辑（O(1) 作者集合 + V8 原生分片字面量正则 + 零分配快路径）
  const shouldFilterFeedList = instance => {
    // 不过滤编辑历史弹框
    for (let p = instance?.parent; p; p = p.parent) {
      const pName = p.__yawfPlan ? p.__yawfPlan.name : getComponentName(p.type);
      if (pName === 'edit-history') return false;
    }
    return true;
  };
  const shouldFilterRCList = instance => {
    // 不过滤“@我的”页面
    const $route = instance.appContext?.config?.globalProperties?.$route;
    if ($route?.name === 'atWeibo') return false;
    return true;
  };

  const ACTION_SHOW = Object.freeze({ action: 'show' });
  const ACTION_HIDE_AD = Object.freeze({ action: 'hide', reason: '广告' });
  const ACTION_HIDE_FAST = Object.freeze({ action: 'hide' });
  const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  let compiledFilter = {
    removeAd: false,
    hasKeywords: false,
    hasAuthors: false,
    hasMultilineKw: false,
    keywords: [],
    kwRegexes: [],
    authorSet: new Set(),
  };

  const rebuildCompiledFilter = () => {
    const keywords = getConfigStrings('filter::keywords').filter(Boolean);
    const authors = getConfigStrings('filter::authors').filter(Boolean);
    const removeAd = getConfigBoolean('cleanup::ad');
    const kwRegexes = [];
    const CHUNK_SIZE = 500;
    for (let i = 0; i < keywords.length; i += CHUNK_SIZE) {
      const slice = keywords.slice(i, i + CHUNK_SIZE).map(escapeRegExp);
      if (slice.length) {
        try {
          kwRegexes.push(new RegExp(slice.join('|')));
        } catch {
          // 极端构造回退：置空 kwRegexes 走线性 includes 兜底
          kwRegexes.length = 0;
          break;
        }
      }
    }
    compiledFilter = {
      removeAd,
      hasKeywords: keywords.length > 0,
      hasAuthors: authors.length > 0,
      hasMultilineKw: keywords.some(k => k.includes('\n')),
      keywords,
      kwRegexes,
      authorSet: new Set(authors),
    };
  };

  const testStringKeywords = str => {
    if (!str) return false;
    const regs = compiledFilter.kwRegexes;
    if (regs.length) {
      for (let i = 0; i < regs.length; i++) {
        if (regs[i].test(str)) return true;
      }
      return false;
    }
    const kws = compiledFilter.keywords;
    for (let i = 0; i < kws.length; i++) {
      if (str.includes(kws[i])) return true;
    }
    return false;
  };

  const findExactKeywordInString = str => {
    if (!str) return '';
    const kws = compiledFilter.keywords;
    for (let i = 0; i < kws.length; i++) {
      if (str.includes(kws[i])) return kws[i];
    }
    return '';
  };

  const testFeedKeywordsFast = item => {
    if (compiledFilter.hasMultilineKw) {
      const parts = [item.text_raw || item.text || ''];
      if (item.title_source?.name) parts.push(item.title_source.name);
      if (item.title?.text) parts.push(item.title.text);
      if (item.source) parts.push(item.source);
      return testStringKeywords(parts.join('\n'));
    }
    if (testStringKeywords(item.text_raw || item.text || '')) return true;
    if (item.title_source?.name && testStringKeywords(item.title_source.name)) return true;
    if (item.title?.text && testStringKeywords(item.title.text)) return true;
    if (item.source && testStringKeywords(item.source)) return true;
    return false;
  };

  const matchFeedAuthorFast = (item, profile) => {
    const authorSet = compiledFilter.authorSet;
    const uid = item.user?.idstr;
    if (uid && uid !== profile && authorSet.has(uid)) return uid;
    const coop = item.cooperate_info?.cooperate_user_list;
    if (Array.isArray(coop)) {
      for (let i = 0; i < coop.length; i++) {
        const cid = coop[i]?.idstr;
        if (cid && cid !== profile && authorSet.has(cid)) return cid;
      }
    }
    return '';
  };

  const feedFilter = function (feed, context) {
    if (!feed || typeof feed !== 'object') return ACTION_SHOW;
    const raw = feed.__v_raw || feed;
    // 广告
    if (compiledFilter.removeAd && raw.content_auth === 5) return ACTION_HIDE_AD;
    if (!compiledFilter.hasKeywords && !compiledFilter.hasAuthors && !compiledFilter.removeAd) return ACTION_SHOW;

    const profile = context?.profile;
    if (!isDebug) {
      // 非调试快路径：先 O(1) 哈希查作者，再单趟原生正则查关键词（零临时数组与字符串拼接分配）
      if (compiledFilter.hasAuthors && matchFeedAuthorFast(raw, profile)) return ACTION_HIDE_FAST;
      if (compiledFilter.hasKeywords && testFeedKeywordsFast(raw)) return ACTION_HIDE_FAST;
    } else {
      const texts = [raw.text_raw || raw.text || ''];
      if (raw.title_source?.name) texts.push(raw.title_source.name);
      if (raw.title?.text) texts.push(raw.title.text);
      if (raw.source) texts.push(raw.source);
      const text = texts.join('\n');
      log(raw, text);
      if (compiledFilter.hasKeywords && testStringKeywords(text)) {
        const kw = findExactKeywordInString(text);
        if (kw) return { action: 'hide', reason: `关键词“${kw}”` };
      }
      const users = [];
      if (raw.user?.idstr) users.push(raw.user.idstr);
      if (Array.isArray(raw.cooperate_info?.cooperate_user_list)) {
        raw.cooperate_info.cooperate_user_list.forEach(u => u?.idstr && users.push(u.idstr));
      }
      log(raw, users);
      if (compiledFilter.hasAuthors) {
        const authorMatch = matchFeedAuthorFast(raw, profile);
        if (authorMatch) return { action: 'hide', reason: `用户“${authorMatch}”` };
      }
    }
    if (raw.retweeted_status) return feedFilter(raw.retweeted_status, context);
    return ACTION_SHOW;
  };

  const commentFilter = function (comment, context) {
    if (!comment || typeof comment !== 'object') return ACTION_SHOW;
    if (!compiledFilter.hasKeywords && !compiledFilter.hasAuthors) return ACTION_SHOW;
    const raw = comment.__v_raw || comment;
    const profile = context?.profile;
    const user = raw.user?.idstr;
    if (!isDebug) {
      if (compiledFilter.hasAuthors && user && user !== profile && compiledFilter.authorSet.has(user)) return ACTION_HIDE_FAST;
      const text = raw.text_raw || raw.text || '';
      if (compiledFilter.hasKeywords && testStringKeywords(text)) return ACTION_HIDE_FAST;
    } else {
      const text = raw.text_raw || raw.text || '';
      if (compiledFilter.hasKeywords && testStringKeywords(text)) {
        const kw = findExactKeywordInString(text);
        if (kw) return { action: 'hide', reason: `关键词“${kw}”` };
      }
      if (compiledFilter.hasAuthors && user && user !== profile && compiledFilter.authorSet.has(user)) {
        return { action: 'hide', reason: `用户“${user}”` };
      }
    }
    return ACTION_SHOW;
  };

  const hotSearchFilter = function (hotSearch) {
    if (!hotSearch || typeof hotSearch !== 'object') return ACTION_SHOW;
    const raw = hotSearch.__v_raw || hotSearch;
    if (compiledFilter.removeAd && raw.rank == null) return ACTION_HIDE_AD;
    if (compiledFilter.removeAd && raw.is_ad) return ACTION_HIDE_AD;
    if (compiledFilter.hasKeywords) {
      const text = raw.word || '';
      if (testStringKeywords(text)) {
        if (!isDebug) return ACTION_HIDE_FAST;
        const kw = findExactKeywordInString(text);
        if (kw) return { action: 'hide', reason: `关键词“${kw}”` };
      }
    }
    return ACTION_SHOW;
  };

  // 配置变更时仅重新编译引擎作用于后续新加载内容，不对当前页已加载条目做即时重过滤
  onConfigChange(['filter::keywords', 'filter::authors', 'cleanup::ad', 'about::debug'], rebuildCompiledFilter);
  //#endregion

  //#region 零 VNode 遍历：组件类型分发表 (TypePlan WeakMap) + 原生 CSS Modules 直绑 + 外科手术式钩子注入
  const TAGGED_COMPONENTS = new Set([
    'weibo-top-nav-base',
    'weibo-top-nav',
    'ctrls',
    'dark',
    'aria',
    'card-hot-search',
    'card-interested',
    'card-service',
    'index',
    'service-module',
    'recom-module',
    'feed',
    'head',
    'follow-btn',
    'woo-like',
    'profile-header',
    'tips-ad',
    'feed-scroll',
    'recycle-scroller',
    'dynamic-scroller',
    'dynamic-scroller-item',
    'home',
  ]);

  // 仅收集界面清理 CSS 实际引用的 8 个组件的 11 个 CSS Modules 类名键，零每帧 VNode 遍历
  const CSS_MODULE_RULE_KEYS = {
    'ctrls': ['avatarItem'],
    'home': ['emptyPic'],
    'head-info': ['source'],
    'translate': ['opt'],
    'woo-icon': ['vipimg'],
    'icon-fans': ['fans'],
    'icon-list': ['custom'],
    'profile-header': ['box1', 'avatar2', 'content', 'box3'],
  };
  const resolvedCssModules = new Map();
  let cleanupStyleSyncQueued = false;
  let syncCleanupStylesFn = null;

  const escCssClassToken = cls => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
    ? '.' + CSS.escape(cls)
    : '.' + String(cls).replace(/([^a-zA-Z0-9_-])/g, '\\$1');

  const cssModuleSelector = (comp, key) => {
    const fallback = `.__yawf_${comp}_${key}`;
    const set = resolvedCssModules.get(`${comp}.${key}`);
    if (!set || !set.size) return fallback;
    return `:is(${fallback}, ${[...set].join(', ')})`;
  };

  const registerTypeCssModules = (type, compName) => {
    const wantedKeys = CSS_MODULE_RULE_KEYS[compName];
    if (!wantedKeys) return;
    const $cssStyle = type?.__cssModules?.$style;
    if (!$cssStyle) return;
    let added = false;
    for (let i = 0; i < wantedKeys.length; i++) {
      const k = wantedKeys[i];
      const rawClass = $cssStyle[k];
      if (typeof rawClass === 'string' && rawClass.trim()) {
        const mapKey = `${compName}.${k}`;
        let set = resolvedCssModules.get(mapKey);
        if (!set) {
          set = new Set();
          resolvedCssModules.set(mapKey, set);
        }
        const selector = rawClass.trim().split(/\s+/).map(escCssClassToken).join('');
        if (selector && !set.has(selector)) {
          set.add(selector);
          added = true;
        }
      }
    }
    if (added && syncCleanupStylesFn && !cleanupStyleSyncQueued) {
      cleanupStyleSyncQueued = true;
      Promise.resolve().then(() => {
        cleanupStyleSyncQueued = false;
        syncCleanupStylesFn?.();
      });
    }
  };

  const VIDEO_NON_PLAYER_SUFFIX_RE = /(?:^|-)(?:layer|modal|dialog|popup|drawer|page|view|panel|detail|comment|reply|list|item|sidebar|aside|header|footer|toolbar|action|bar|title|info|desc|meta|author|user|tag|icon|btn|button|menu|danmu|barrage|recommend|related|tip|toast|mask|overlay)$/i;

  const getComponentName = type => {
    if (!type || (typeof type !== 'object' && typeof type !== 'function')) return '';
    return kebabCase(type.name || type.__name || type.__refName || '');
  };

  const createdByComp = Object.create(null);
  const mountUpdateByComp = Object.create(null);
  const unmountByComp = Object.create(null);
  const addSpecificHook = (table, comp, fn) => {
    (table[comp] ??= []).push(fn);
  };

  const typePlanCache = new WeakMap();
  let baseElementVNodeProto = null;

  const getTypePlan = type => {
    if (!type || (typeof type !== 'object' && typeof type !== 'function')) return null;
    let plan = typePlanCache.get(type);
    if (plan !== undefined) return plan;

    if (type.components && typeof type.components === 'object') {
      const comps = type.components;
      const keys = Object.keys(comps);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const value = comps[key];
        if (value && (typeof value === 'object' || typeof value === 'function') && !value.__refName) {
          value.__refName = key;
        }
      }
    }

    const name = getComponentName(type);
    if (name) registerTypeCssModules(type, name);

    const mayBeVideo = Boolean(
      name && (
        name === 'feed-video' ||
        (!VIDEO_NON_PLAYER_SUFFIX_RE.test(name) && (name.includes('video') || name.includes('player')))
      )
    );

    plan = {
      name,
      needsTag: Boolean(name && TAGGED_COMPONENTS.has(name)),
      attrName: name ? `__yawf_component_${name}__` : '',
      mayBeVideo,
      onCreated: name ? (createdByComp[name] || null) : null,
      onMountUpdate: name ? (mountUpdateByComp[name] || null) : null,
      onUnmount: name ? (unmountByComp[name] || null) : null,
    };
    typePlanCache.set(type, plan);
    return plan;
  };

  let attachVideoManagerFn = null;
  let onVideoMountedOrUpdatedFn = null;
  let onVideoUnmountedFn = null;
  let notifyHomeMountedFn = null;

  const stampComponentRootEl = (instance, plan) => {
    const sub = instance.subTree;
    if (!baseElementVNodeProto && sub && typeof sub.type === 'string' && sub.__v_isVNode) {
      baseElementVNodeProto = sub;
    }
    const el = (sub?.el?.nodeType === 1 ? sub.el : null) || (instance.vnode?.el?.nodeType === 1 ? instance.vnode.el : null);
    if (!el) return;
    if (plan.needsTag && instance.__yawfTaggedEl !== el) {
      instance.__yawfTaggedEl = el;
      el.setAttribute(plan.attrName, String(instance.uid ?? ''));
    }
    // 兼容高阶包装组件（如 weibo-top-nav-base -> weibo-top-nav），子组件根节点变更时同步补打父包装标记
    let cur = instance;
    for (let p = cur.parent; p && p.subTree?.component === cur; cur = p, p = p.parent) {
      const pPlan = p.__yawfPlan;
      if (pPlan?.needsTag && p.__yawfTaggedEl !== el) {
        p.__yawfTaggedEl = el;
        el.setAttribute(pPlan.attrName, String(p.uid ?? ''));
      }
    }
    if (isDebug) {
      el.__vue__ = instance;
    }
  };

  const handleBeforeCreate = instance => {
    if (!instance || instance.__yawfBeforeCreateDone) return;
    instance.__yawfBeforeCreateDone = true;
    const plan = getTypePlan(instance.type);
    if (!plan) return;
    instance.__yawfPlan = plan;
    if (plan.mayBeVideo && attachVideoManagerFn) {
      attachVideoManagerFn(instance, plan);
    }
    // 仅对约 5% 真正需要 DOM 操作的目标组件按需挂载 m/u/um 钩子，其余 95% 普通组件更新/卸载零开销
    const parentNeedsTag = Boolean(instance.parent?.__yawfPlan?.needsTag);
    if (plan.needsTag || parentNeedsTag || isDebug || !baseElementVNodeProto || plan.onMountUpdate || plan.mayBeVideo || plan.name === 'home' || plan.name === 'nav') {
      (instance.m ??= []).push(() => handleMountedOrUpdated(instance, true));
    }
    if (plan.needsTag || parentNeedsTag || isDebug || plan.onMountUpdate || plan.mayBeVideo) {
      (instance.u ??= []).push(() => handleMountedOrUpdated(instance, false));
    }
    if (plan.onUnmount || plan.mayBeVideo) {
      (instance.um ??= []).push(() => handleUnmounted(instance));
    }
  };

  const handleCreated = instance => {
    if (!instance || instance.__yawfCreatedDone) return;
    instance.__yawfCreatedDone = true;
    const plan = instance.__yawfPlan || getTypePlan(instance.type);
    if (!plan) return;
    instance.__yawfPlan = plan;
    // 兼容 setup() 返回 render 函数的组合式视频组件（render 在 beforeCreate 之后、created 之前挂载）
    if (plan.mayBeVideo && !instance.__yawfVideoHooked && attachVideoManagerFn) {
      attachVideoManagerFn(instance, plan);
    }
    const hooks = plan.onCreated;
    if (hooks) {
      for (let i = 0; i < hooks.length; i++) {
        try { hooks[i](instance); } catch (e) { console.error(e); }
      }
    }
  };

  const handleMountedOrUpdated = (instance, isMount) => {
    if (!instance) return;
    if (isMount) {
      if (instance.__yawfMountedDone) return;
      instance.__yawfMountedDone = true;
    }
    const plan = instance.__yawfPlan || getTypePlan(instance.type);
    if (!plan) return;
    if (plan.needsTag || instance.parent?.__yawfPlan?.needsTag || isDebug || !baseElementVNodeProto) {
      stampComponentRootEl(instance, plan);
    }
    if (instance.__yawfVideoHooked && onVideoMountedOrUpdatedFn) {
      onVideoMountedOrUpdatedFn(instance);
    }
    const hooks = plan.onMountUpdate;
    if (hooks) {
      for (let i = 0; i < hooks.length; i++) {
        try { hooks[i](instance); } catch (e) { console.error(e); }
      }
    }
    if (isMount && (plan.name === 'home' || plan.name === 'nav') && notifyHomeMountedFn) {
      notifyHomeMountedFn();
    }
  };

  const handleUnmounted = instance => {
    if (!instance) return;
    if (instance.__yawfVideoManaged && onVideoUnmountedFn) {
      onVideoUnmountedFn(instance);
    }
    const hooks = instance.__yawfPlan?.onUnmount;
    if (hooks) {
      for (let i = 0; i < hooks.length; i++) {
        try { hooks[i](instance); } catch (e) { console.error(e); }
      }
    }
  };

  const retroactivelyHookComponentTree = rootVNode => {
    const visited = new WeakSet();
    const walk = vnode => {
      if (!vnode || typeof vnode !== 'object' || visited.has(vnode)) return;
      visited.add(vnode);
      if (!baseElementVNodeProto && typeof vnode.type === 'string' && vnode.__v_isVNode) {
        baseElementVNodeProto = vnode;
      }
      if (vnode.component) {
        const ins = vnode.component;
        if (!visited.has(ins)) {
          visited.add(ins);
          handleBeforeCreate(ins);
          handleCreated(ins);
          if (ins.subTree) walk(ins.subTree);
          if (ins.isMounted) handleMountedOrUpdated(ins, true);
        }
      }
      if (Array.isArray(vnode.children)) {
        for (let i = 0; i < vnode.children.length; i++) walk(vnode.children[i]);
      } else if (Array.isArray(vnode.dynamicChildren)) {
        for (let i = 0; i < vnode.dynamicChildren.length; i++) walk(vnode.dynamicChildren[i]);
      }
    };
    walk(rootVNode);
  };

  const resolveCurrentProfileId = app => {
    const cfg = window.$CONFIG || {};
    const fromConfig = cfg.user?.idstr || (cfg.uid ? String(cfg.uid) : '');
    if (fromConfig) return String(fromConfig);
    const globalCfg = app?.config?.globalProperties?.$CONFIG;
    if (globalCfg?.user?.idstr) return String(globalCfg.user.idstr);
    if (globalCfg?.uid) return String(globalCfg.uid);
    return 'default';
  };

  const bootstrapVueApp = app => {
    if (!app || app.__yawfBootstrapped) return;
    app.__yawfBootstrapped = true;
    vueAppInstance = app;
    if (window.$CONFIG && typeof window.$CONFIG === 'object') {
      Object.assign($CONFIG, window.$CONFIG);
    }
    activeProfileId = resolveCurrentProfileId(app);
    $CONFIG.user ??= { idstr: activeProfileId };
    if (!$CONFIG.user.idstr) $CONFIG.user.idstr = activeProfileId;

    if (initialAllConfig && typeof initialAllConfig === 'object' && initialAllConfig[activeProfileId]) {
      Object.assign(yawfConfig, initialAllConfig[activeProfileId]);
    }
    isDebug = getConfigBoolean('about::debug');
    rebuildCompiledFilter();

    if (hadEarlyWindowConfig) {
      log('检测到注入时 window.$CONFIG 已存在，已通过无阻塞模式完成初始化（迟到挂载=' + appCapturedLate + '）');
    }
    log('Vue 加载完成', { activeProfileId, appCapturedLate });

    // 仅注册 beforeCreate / created 两个全局 Mixin，彻底消除 beforeUpdate 及 95% 普通组件的全局 mounted/updated/unmounted 开销
    app.mixin({
      beforeCreate() {
        handleBeforeCreate(this?._);
      },
      created() {
        handleCreated(this?._);
      },
    });

    // 若已存在缓存或已挂载组件树，重置 optionsCache 并回溯接管当前已挂载组件树
    if (app._context?.optionsCache instanceof WeakMap) {
      app._context.optionsCache = new WeakMap();
    }
    if (app._container?._vnode) {
      log('执行已挂载 Vue 3 组件树回溯接管');
      retroactivelyHookComponentTree(app._container._vnode);
    }

    invokeContentScript('ready', { profileId: activeProfileId });
  };
  //#endregion

  //#region 微博操作按钮与图标列表增量标记（跳过已标记元素，零冗余 DOM 扫描）
  addSpecificHook(mountUpdateByComp, 'feed-toolbar', instance => {
    const el = instance.subTree?.el || instance.vnode?.el;
    if (!el || el.nodeType !== 1) return;
    const itemCls = instance.type?.__cssModules?.$style?._item;
    const items = itemCls ? el.getElementsByClassName(itemCls) : el.querySelectorAll('.__yawf_feed-toolbar__item');
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.hasAttribute('__yawf_feed_toolbar__')) continue;
      if (item.querySelector('[__yawf_component_woo-like__]')) {
        item.setAttribute('__yawf_feed_toolbar__', 'like');
      } else {
        const icon = item.querySelector('i[class*="woo-font--"]');
        const clsName = icon?.className;
        if (typeof clsName === 'string') {
          const m = /woo-font--([^\s]+)/.exec(clsName);
          if (m) item.setAttribute('__yawf_feed_toolbar__', m[1]);
        }
      }
    }
    if (instance.__yawfToolbarExtraEl !== el) {
      const flex = el.querySelector('.woo-box-flex');
      const extra = flex?.children?.[1];
      if (extra) {
        if (!extra.hasAttribute('__yawf_feed_toobar__extra__')) {
          extra.setAttribute('__yawf_feed_toobar__extra__', '');
        }
        instance.__yawfToolbarExtraEl = el;
      }
    }
  });

  addSpecificHook(mountUpdateByComp, 'icon-list', instance => {
    const el = instance.subTree?.el || instance.vnode?.el;
    if (!el?.children) return;
    const children = el.children;
    // 名字旁边的 Vip 等图标
    if (instance.type?.props?.icons) {
      const icons = instance.props?.icons;
      if (Array.isArray(icons) && icons.length) {
        for (let i = 0; i < icons.length; i++) {
          const ch = children[i];
          if (!ch) continue;
          const t = icons[i]?.type;
          if (t) {
            const val = String(t);
            if (ch.getAttribute('__yawf_icon_list_item__') !== val) {
              ch.setAttribute('__yawf_icon_list_item__', val);
            }
          } else if (ch.hasAttribute('__yawf_icon_list_item__')) {
            ch.removeAttribute('__yawf_icon_list_item__');
          }
        }
      }
    }
    // 评论的操作按钮
    if (instance.type?.props?.iconsName) {
      const icons = instance.props?.iconsName;
      if (Array.isArray(icons) && icons.length) {
        for (let i = 0; i < icons.length; i++) {
          const ch = children[i];
          if (!ch) continue;
          const n = icons[i]?.name;
          if (n) {
            const val = String(n);
            if (ch.getAttribute('__yawf_comment_toolbar_item__') !== val) {
              ch.setAttribute('__yawf_comment_toolbar_item__', val);
            }
          } else if (ch.hasAttribute('__yawf_comment_toolbar_item__')) {
            ch.removeAttribute('__yawf_comment_toolbar_item__');
          }
        }
      }
    }
  });
  //#endregion

  //#region 设置入口与导航实例记录
  const navComponentInstances = new Set();
  addSpecificHook(createdByComp, 'nav', instance => {
    navComponentInstances.add(instance);
  });
  addSpecificHook(unmountByComp, 'nav', instance => {
    navComponentInstances.delete(instance);
  });

  addSpecificHook(createdByComp, 'weibo-top-nav', instance => {
    const configs = instance.setupState?.configs;
    if (Array.isArray(configs) && !configs.some(c => c?.type === 'yawf-config')) {
      configs.splice(-1, 0, {
        divider: true,
        href: '',
        name: '药方设置',
        type: 'yawf-config',
      });
    }
    if (typeof instance.ctx?.configHandle === 'function' && !instance.ctx.configHandle.__yawfWrapped) {
      const origHandle = instance.ctx.configHandle;
      const wrappedHandle = function (...args) {
        const [index] = args;
        const type = instance.setupState?.configs?.[index]?.type;
        if (type === 'yawf-config') {
          invokeContentScript('config', { profileId: activeProfileId || $CONFIG.user?.idstr || 'default' });
        } else {
          origHandle.apply(this, args);
        }
      };
      wrappedHandle.__yawfWrapped = true;
      instance.ctx.configHandle = wrappedHandle;
    }
  });
  //#endregion

  //#region 浅层数组签名追踪（彻底消除 { deep: true } O(N*M) 响应式遍历风暴）
  const computeShallowArraySig = (list, trackSubComments) => {
    if (!Array.isArray(list)) return 0;
    const len = list.length;
    let h = (len * 2654435761) | 0;
    for (let i = 0; i < len; i++) {
      const item = list[i]; // 仅在顶层数组索引建立响应式依赖
      const raw = item?.__v_raw || item; // 解包读取原始字段，绝不触发任何深层属性 Proxy.get
      if (raw && typeof raw === 'object') {
        const keyStr = raw.idstr || raw.word || '';
        if (typeof keyStr === 'string' && keyStr.length) {
          h = (((h << 5) - h) + keyStr.charCodeAt(0) + (keyStr.charCodeAt(keyStr.length - 1) << 2) + keyStr.length) | 0;
        }
        if (trackSubComments) {
          const subs = item.comments;
          if (Array.isArray(subs)) {
            h = (((h << 5) - h) + subs.length) | 0;
          }
        }
      }
    }
    return h;
  };
  //#endregion

  //#region 广告与热搜固顶
  addSpecificHook(createdByComp, 'card-hot-search', instance => {
    if (!instance.proxy?.$watch) return;
    instance.proxy.$watch(() => computeShallowArraySig(instance.data?.bandList, false), () => {
      const bandList = instance.data?.bandList;
      if (!Array.isArray(bandList) || !bandList.length) return;
      let hasHide = false;
      const keep = [];
      for (let i = 0; i < bandList.length; i++) {
        const item = bandList[i];
        const status = hotSearchFilter(item);
        if (status.action === 'hide') {
          hasHide = true;
          log(`热搜过滤（${status.reason}）`, item);
        } else {
          keep.push(item);
        }
      }
      if (hasHide) {
        bandList.splice(0, bandList.length, ...keep);
      }
    }, { immediate: true });

    instance.proxy.$watch(() => instance.data?.TopWords?.length ?? 0, () => {
      if (!getConfigBoolean('cleanup::searchTop')) return;
      const TopWords = instance.data?.TopWords;
      if (TopWords?.length) {
        log('清理：热搜：置顶热搜', TopWords);
        TopWords.splice(0);
      }
    }, { immediate: true });
  });
  //#endregion

  //#region 消息流（WeakSet + 有界 ID 去重 + 首帧渲染前原地切片与单趟预洗内联评论）
  const evaluatedFeeds = new WeakSet();
  const evaluatedIds = new Set();
  const MAX_EVALUATED_IDS = 10000;
  const hasBeenEvaluated = raw => evaluatedFeeds.has(raw) || Boolean(raw.idstr && evaluatedIds.has(raw.idstr));
  const markEvaluated = raw => {
    evaluatedFeeds.add(raw);
    if (raw.idstr) {
      if (evaluatedIds.size >= MAX_EVALUATED_IDS) {
        let evicted = 0;
        for (const oldId of evaluatedIds) {
          evaluatedIds.delete(oldId);
          if (++evicted >= 2000) break;
        }
      }
      evaluatedIds.add(raw.idstr);
    }
  };

  const filterRepostCommentList = (rcList, context) => {
    if (!Array.isArray(rcList) || !rcList.length) return null;
    let filtered = null;
    for (let i = 0; i < rcList.length; i++) {
      const item = rcList[i];
      if (!item || typeof item !== 'object') continue;
      const raw = item.__v_raw || item;
      if (raw.retweeted_status) {
        if (hasBeenEvaluated(raw)) {
          if (filtered) filtered.push(item);
          continue;
        }
        const status = feedFilter(raw, { ...context, rcList: true });
        markEvaluated(raw);
        if (status.action !== 'hide') {
          if (filtered) filtered.push(item);
        } else {
          if (!filtered) filtered = rcList.slice(0, i);
          log(`转发过滤：${status.reason}`, item);
        }
      } else {
        const alreadyChecked = hasBeenEvaluated(raw);
        const status = alreadyChecked ? ACTION_SHOW : commentFilter(raw, context);
        if (!alreadyChecked) markEvaluated(raw);
        if (status.action === 'hide') {
          if (!filtered) filtered = rcList.slice(0, i);
          log(`评论过滤：${status.reason}`, item);
          continue;
        }
        const subComments = item.comments;
        if (Array.isArray(subComments) && subComments.length) {
          let filteredSubs = null;
          for (let j = 0; j < subComments.length; j++) {
            const sub = subComments[j];
            const subRaw = sub?.__v_raw || sub;
            const subChecked = Boolean(subRaw && typeof subRaw === 'object' && hasBeenEvaluated(subRaw));
            const subStatus = subChecked ? ACTION_SHOW : commentFilter(subRaw, context);
            if (!subChecked && subRaw && typeof subRaw === 'object') markEvaluated(subRaw);
            if (subStatus.action !== 'hide') {
              if (filteredSubs) filteredSubs.push(sub);
            } else {
              if (!filteredSubs) filteredSubs = subComments.slice(0, j);
              log(`二级评论过滤：${subStatus.reason}`, sub);
            }
          }
          if (filteredSubs) {
            if (!filtered) filtered = rcList.slice(0, i);
            filtered.push({ ...item, comments: filteredSubs });
            continue;
          }
        }
        if (filtered) filtered.push(item);
      }
    }
    return filtered;
  };

  const filterFeedList = (feedList, context, prefilterRc) => {
    if (!Array.isArray(feedList) || !feedList.length) return null;
    let filtered = null;
    for (let i = 0; i < feedList.length; i++) {
      const item = feedList[i];
      if (!item || typeof item !== 'object') continue;
      const raw = item.__v_raw || item;
      if (hasBeenEvaluated(raw)) {
        if (filtered) filtered.push(item);
        continue;
      }
      const status = feedFilter(raw, context);
      markEvaluated(raw);
      if (isDebug) item.__yawf_filterStatus__ = status;
      if (status.action !== 'hide') {
        // 单趟预洗内联评论列表，消除子组件挂载后再次向上 emit 触发的父列表二次重渲染
        if (prefilterRc && Array.isArray(raw.rcList) && raw.rcList.length) {
          const cleanRc = filterRepostCommentList(raw.rcList, context);
          if (cleanRc) {
            try { item.rcList = cleanRc; } catch { /* ignore readonly */ }
          }
        }
        if (filtered) filtered.push(item);
      } else {
        if (!filtered) filtered = feedList.slice(0, i);
        log(`微博过滤：${status.reason}`, item);
      }
    }
    return filtered;
  };

  const collectContext = instance => {
    const context = {};
    const $route = instance.appContext?.config?.globalProperties?.$route;
    if ($route?.name === 'profile') context.profile = $route.params?.id;
    context.uid = activeProfileId || $CONFIG.user?.idstr;
    return context;
  };

  addSpecificHook(createdByComp, 'feed-scroll', instance => {
    if (!shouldFilterFeedList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => computeShallowArraySig(instance.proxy.$props?.data, false), () => {
      const feedList = instance.proxy.$props?.data;
      const filtered = filterFeedList(feedList, collectContext(instance), shouldFilterRCList(instance));
      if (!filtered) return;
      // 优先在首帧渲染前对可变响应式数组原地切片，阻止被屏蔽卡片挂载并消除二次重渲染；非响应式/只读数组自动回退 emit
      if (Array.isArray(feedList) && feedList.__v_isReactive && !feedList.__v_isReadonly && !Object.isFrozen(feedList)) {
        try {
          feedList.splice(0, feedList.length, ...filtered);
          if (feedList.length === filtered.length) return;
        } catch { /* fallback to emit */ }
      }
      instance.emit('update:data', filtered);
    }, { immediate: true });
  });

  addSpecificHook(createdByComp, 'feed', instance => {
    if (!shouldFilterRCList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => computeShallowArraySig(instance.proxy.$props?.data?.rcList, true), () => {
      const rcList = instance.proxy.$props?.data?.rcList;
      const filtered = filterRepostCommentList(rcList, collectContext(instance));
      if (filtered) instance.emit('update:data', { ...instance.proxy.$props.data, rcList: filtered });
    }, { immediate: true });
  });

  addSpecificHook(createdByComp, 'repost-coment-list', instance => {
    if (!shouldFilterRCList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => computeShallowArraySig(instance.data?.list, true), () => {
      const list = instance.data?.list;
      const filtered = filterRepostCommentList(list, collectContext(instance));
      if (filtered) list.splice(0, list.length, ...filtered);
    }, { immediate: true });
  });
  //#endregion

  //#region 元素清理（直接绑定真实 CSS Modules 选择器并支持配置即时热更新）
  const buildCleanupStyles = () => ({
    'cleanup::navHome': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/"] { display: none; }`,
    'cleanup::navHot': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/hot"] { display: none; }`,
    'cleanup::navTv': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/tv"] { display: none; }`,
    'cleanup::navMessage': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/at/weibo"] { display: none; }`,
    'cleanup::navProfile': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] { display: none; }`,
    'cleanup::navAvatar': [
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] { text-decoration: none; }`,
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] ${cssModuleSelector('ctrls', 'avatarItem')}::before { font-family: woo; content: "\\e087"; color: var(--weibo-top-nav-icon-color); font-size: 30px; }`,
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] ${cssModuleSelector('ctrls', 'avatarItem')} > * { display: none; }`,
    ].join('\n'),
    'cleanup::navGame': /* css */`[__yawf_component_weibo-top-nav-base__] a[href*="game.weibo.com"] { display: none; }`,
    'cleanup::navDarkMode': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_dark__] { display: none; }`,
    'cleanup::navAria': /* css */`[__yawf_component_aria__] { display: none; }`,
    'cleanup::hotSearch': /* css */`[__yawf_component_card-hot-search__] { display: none; }`,
    'cleanup::interested': /* css */`[__yawf_component_card-interested__] { display: none; }`,
    'cleanup::creatorCenter': /* css */`[__yawf_component_card-service__] { display: none; }`,
    'cleanup::sideFooter': /* css */`.wbpro-side-copy[__yawf_component_index__] { display: none; }`,
    'cleanup::service': /* css */`[__yawf_component_service-module__] { display: none; }`,
    'cleanup::followRecom': /* css */`[__yawf_component_recom-module__] { display: none; }`,
    'cleanup::feedEmptyTip': /* css */`${cssModuleSelector('home', 'emptyPic')} { display: none; }`,
    'cleanup::feedSource': /* css */`${cssModuleSelector('head-info', 'source')} { display: none; }`,
    'cleanup::feedFollow': /* css */`[__yawf_component_feed__] [__yawf_component_head__] [__yawf_component_follow-btn__] { display: none; }`,
    'cleanup::feedQr': /* css */`[__yawf_feed_toobar__extra__] { display: none; }`,
    'cleanup::feedRetweet': /* css */`[__yawf_feed_toolbar__="retweet"], [__yawf_comment_toolbar_item__="retweet"] { display: none; }`,
    'cleanup::feedLike': /* css */`[__yawf_feed_toolbar__="like"], [__yawf_comment_toolbar_item__="like"] { display: none; }`,
    'cleanup::translate': /* css */`${cssModuleSelector('translate', 'opt')} { display: none; }`,
    'cleanup::iconVerify': /* css */`.woo-icon-skinSpe, .woo-icon-skinSpe + .woo-icon-frames, .woo-icon--vred, .woo-icon--vorange, .woo-icon--vyellow, .woo-icon--vblue { display: none; }`,
    'cleanup::iconVip': /* css */`[__yawf_icon_list_item__="vip"], ${cssModuleSelector('woo-icon', 'vipimg')} { display: none; }`,
    'cleanup::iconFans': /* css */`${cssModuleSelector('icon-fans', 'fans')} { display: none; }`,
    'cleanup::iconOther': /* css */`${cssModuleSelector('icon-list', 'custom')} { display: none; }`,
    'cleanup::profileHeader': [
      /* css */`[__yawf_component_profile-header__] .wbpro-pos { display: none; }`,
      /* css */`[__yawf_component_profile-header__] ${cssModuleSelector('profile-header', 'box1')} { padding-top: 40px; }`,
      /* css */`[__yawf_component_profile-header__] ${cssModuleSelector('profile-header', 'avatar2')} { margin-top: 0; }`,
      /* css */`[__yawf_component_profile-header__] ${cssModuleSelector('profile-header', 'content')} { padding-left: 100px; margin-top: -50px; width: 0; }`,
      /* css */`[__yawf_component_profile-header__] ${cssModuleSelector('profile-header', 'box3')} { margin-left: 126px; }`,
    ].join('\n'),
    'cleanup::ad': [
      /* css */`[__yawf_component_tips-ad__] { display: none; }`,
    ].join('\n'),
  });
  const CLEANUP_STYLE_KEYS = Object.keys(buildCleanupStyles());
  let $cleanupStyle = null;
  const syncCleanupStyles = () => {
    if (!$cleanupStyle) $cleanupStyle = mountStyleNode('yawf_cleanup_style');
    const ruleMap = buildCleanupStyles();
    const activeCss = CLEANUP_STYLE_KEYS
      .filter(key => getConfigBoolean(key))
      .map(key => ruleMap[key])
      .join('\n');
    if ($cleanupStyle.textContent !== activeCss) {
      $cleanupStyle.textContent = activeCss;
    }
  };
  syncCleanupStylesFn = syncCleanupStyles;
  appReady.then(() => {
    syncCleanupStyles();
    onConfigChange(CLEANUP_STYLE_KEYS, syncCleanupStyles);
  });
  //#endregion

  //#region 需求 1：左侧栏增加「我的收藏」「我的赞」快捷入口
  const setupLeftSidebarShortcuts = app => {
    const HOME_FIXED_LABELS = ['全部关注', '最新微博', '特别关注', '好友圈'];
    const HOME_FIXED_SET = new Set(HOME_FIXED_LABELS);
    const ENTRY_META = {
      fav: {
        configKey: 'enhance::leftNavFav',
        label: '我的收藏',
        aliases: new Set(['我的收藏', '收藏']),
        wooIcon: 'woo-font--navCollect',
        svg: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.75l2.88 5.84 6.45.94-4.66 4.54 1.1 6.42L12 17.46l-5.77 3.03 1.1-6.42-4.66-4.54 6.45-.94L12 2.75zm0 3.39L9.88 10.4l-4.73.69 3.42 3.33-.81 4.71L12 16.9l4.24 2.23-.81-4.71 3.42-3.33-4.73-.69L12 6.14z"/></svg>',
        routeNames: ['fav', 'collect', 'favorites'],
        pathRegexes: [/\/(?:page\/)?fav(?:\/|$)/i, /\/(?:page\/)?collect(?:\/|$)/i, /\/(?:page\/)?favorites(?:\/|$)/i],
      },
      like: {
        configKey: 'enhance::leftNavLike',
        label: '我的赞',
        aliases: new Set(['我的赞', '赞', '赞过的微博']),
        wooIcon: 'woo-font--navLike',
        svg: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.12 2.06c.58 0 1.14.24 1.53.67.53.58.74 1.39.56 2.16L14.35 8.5h5.15c1.38 0 2.5 1.12 2.5 2.5 0 .28-.05.56-.14.83l-2.32 6.84A2.5 2.5 0 0 1 17.17 20.4H7.5A2.5 2.5 0 0 1 5 17.9V10a2 2 0 0 1 2-2h1.38l3.27-5.02c.33-.58.88-.92 1.47-.92zM7 10H4.5A1.5 1.5 0 0 0 3 11.5v6.4a1.5 1.5 0 0 0 1.5 1.5H7V10zm2 .48v7.92h8.17a.5.5 0 0 0 .47-.34l2.32-6.84a.5.5 0 0 0-.46-.72h-6.64a1 1 0 0 1-.97-1.23l1.14-4.78a.35.35 0 0 0-.09-.33L9 10.48z"/></svg>',
        routeNames: ['like', 'likes'],
        pathRegexes: [/\/(?:page\/)?like(?:\/|$)/i, /\/(?:page\/)?likes(?:\/|$)/i],
      },
    };

    addStyle(/* css */`
      [data-yawf-left-nav] { text-decoration: none; cursor: pointer; }
      [data-yawf-left-nav] .yawf-left-nav-svg-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1.15em;
        height: 1.15em;
        color: inherit;
        flex-shrink: 0;
      }
      [data-yawf-left-nav] .yawf-left-nav-svg-icon svg {
        width: 100%;
        height: 100%;
        display: block;
      }
    `);

    const learnedHrefs = { fav: '', like: '' };
    const targetCache = new Map();
    const cleanText = el => String(el?.textContent ?? '').replace(/[\u200b\s]+/g, ' ').trim();
    const isOurItem = el => Boolean(el?.closest?.('[data-yawf-left-nav]'));
    const isInLeftSidebarArea = el => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      if (el.closest('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header')) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (rect.left >= Math.max(340, window.innerWidth * 0.36) || rect.top < 40) return false;
      const style = window.getComputedStyle?.(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      return true;
    };

    const getUid = () => {
      const uid = activeProfileId || $CONFIG.user?.idstr || window.$CONFIG?.user?.idstr || window.$CONFIG?.uid;
      return uid && uid !== 'default' ? String(uid) : '';
    };

    const getRouter = () => app?.config?.globalProperties?.$router || null;

    const resolveEntryTarget = type => {
      const uid = getUid();
      const router = getRouter();
      const routes = (router && typeof router.getRoutes === 'function') ? router.getRoutes() : null;
      const cacheKey = `${type}|${uid}|${routes ? routes.length : 0}|${learnedHrefs[type]}`;
      const cached = targetCache.get(cacheKey);
      if (cached) return cached;

      const meta = ENTRY_META[type];
      if (routes) {
        // 1. 精确匹配命名路由 (fav / like)
        for (let i = 0; i < meta.routeNames.length; i++) {
          const rName = meta.routeNames[i];
          const found = routes.find(r => r.name === rName);
          if (found) {
            try {
              const target = found.path.includes(':id') && uid
                ? { name: rName, params: { id: uid } }
                : { name: rName };
              const resolved = router.resolve(target);
              if (resolved?.href && resolved.matched?.length) {
                const res = { href: resolved.href, routeTarget: target };
                targetCache.set(cacheKey, res);
                return res;
              }
            } catch { /* ignore */ }
          }
        }
        // 2. 按路径模式匹配 (/u/page/fav/:id 或 /u/favorites)
        for (let i = 0; i < meta.pathRegexes.length; i++) {
          const re = meta.pathRegexes[i];
          const found = routes.find(r => typeof r.path === 'string' && re.test(r.path));
          if (found) {
            try {
              const path = uid ? found.path.replace(':id', uid) : found.path;
              if (!path.includes(':')) {
                const resolved = router.resolve(path);
                if (resolved?.href) {
                  const res = { href: resolved.href, routeTarget: path };
                  targetCache.set(cacheKey, res);
                  return res;
                }
              }
            } catch { /* ignore */ }
          }
        }
      }
      if (learnedHrefs[type]) {
        const res = { href: learnedHrefs[type], routeTarget: learnedHrefs[type] };
        targetCache.set(cacheKey, res);
        return res;
      }
      const fallbackPath = uid
        ? (type === 'fav' ? `/u/page/fav/${uid}` : `/u/page/like/${uid}`)
        : (type === 'fav' ? '/u/favorites' : '/u/likes');
      const res = { href: fallbackPath, routeTarget: fallbackPath };
      targetCache.set(cacheKey, res);
      return res;
    };

    const ensureProfileRouteModule = async () => {
      for (const navIns of navComponentInstances) {
        const fn = navIns?.setupState?.getModule || navIns?.ctx?.getModule || navIns?.proxy?.getModule;
        if (typeof fn === 'function') {
          try {
            await fn.call(navIns.proxy || navIns.ctx, 'profile');
            targetCache.clear();
            return;
          } catch { /* ignore */ }
        }
      }
    };

    const navigateToEntry = async (event, type) => {
      // 保留中键、右键及修饰键（Ctrl/Cmd/Shift/Alt）浏览器原生新标签页打开能力
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      await ensureProfileRouteModule();
      const { href, routeTarget } = resolveEntryTarget(type);
      const router = getRouter();
      if (router && typeof router.resolve === 'function' && typeof router.push === 'function') {
        try {
          const resolved = router.resolve(routeTarget);
          if (resolved?.matched?.length > 0) {
            await router.push(routeTarget);
            return;
          }
        } catch { /* fallback to location */ }
      }
      location.assign(href);
    };

    const ACTIVE_CLASS_RE = /(?:^|[_-])(?:cur|active|current|selected|checked|highlight)(?:$|[_-])|router-link/i;

    const collectElementClasses = root => {
      const set = new Set();
      if (!root) return set;
      const nodes = [root, ...(root.querySelectorAll ? [...root.querySelectorAll('*')] : [])];
      for (let i = 0; i < nodes.length; i++) {
        const cl = nodes[i].classList;
        if (!cl) continue;
        for (let j = 0; j < cl.length; j++) {
          const cls = cl[j];
          if (!cls || cls.startsWith('woo-font--') || cls.startsWith('yawf-')) continue;
          set.add(cls);
        }
      }
      return set;
    };

    const hasExplicitActiveState = root => {
      if (!root) return false;
      const nodes = [root, ...(root.querySelectorAll ? [...root.querySelectorAll('*')] : [])];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const ariaCur = node.getAttribute?.('aria-current');
        if (ariaCur === 'page' || ariaCur === 'true' || node.getAttribute?.('aria-selected') === 'true') {
          return true;
        }
        const cl = node.classList;
        if (cl) {
          for (let j = 0; j < cl.length; j++) {
            if (ACTIVE_CLASS_RE.test(cl[j])) return true;
          }
        }
      }
      return false;
    };

    const readComputedLabelColor = itemEl => {
      if (!itemEl || typeof window.getComputedStyle !== 'function') return '';
      try {
        const leaves = [...itemEl.querySelectorAll('*')].filter(el => el.children.length === 0 && cleanText(el).length >= 2);
        const probe = leaves[0] || itemEl.querySelector?.('a[href]') || itemEl;
        return window.getComputedStyle(probe)?.color || '';
      } catch {
        return '';
      }
    };

    // 文本优先过滤：先匹配首页固定导航词（O(1) Set），仅对命中的 1~4 个节点测布局位置，避免对上千信息流链接触发重排
    const findHomeNavContext = () => {
      const allLinks = document.getElementsByTagName('a');
      let sampleLink = null;
      for (let i = 0; i < allLinks.length; i++) {
        const a = allLinks[i];
        if (!a.hasAttribute('href')) continue;
        const txt = cleanText(a);
        if (!HOME_FIXED_SET.has(txt)) continue;
        if (isOurItem(a)) continue;
        if (isInLeftSidebarArea(a)) {
          sampleLink = a;
          break;
        }
      }
      if (!sampleLink) return null;

      // 向上查找重复列表项模板节点及其父容器
      let itemNode = sampleLink;
      let listContainer = null;
      for (let depth = 0; depth < 4; depth++) {
        const parent = itemNode.parentElement;
        if (!parent) break;
        const itemSiblings = [];
        for (let i = 0; i < parent.children.length; i++) {
          const ch = parent.children[i];
          if (ch.nodeType !== 1 || ch.hasAttribute('data-yawf-left-nav')) continue;
          if (ch.tagName === 'A' || ch.querySelector?.('a[href]')) itemSiblings.push(ch);
        }
        if (itemSiblings.length >= 2 && itemSiblings.includes(itemNode)) {
          listContainer = parent;
          break;
        }
        itemNode = parent;
      }
      if (!listContainer) return null;

      // 仅在左侧栏容器范围内扫描重复项与学习原生链接，避免全页 querySelectorAll('a[href]')
      const sidebarRoot = listContainer.parentElement || listContainer;
      const sidebarLinks = [...sidebarRoot.querySelectorAll('a[href]')].filter(a => !isOurItem(a));
      for (let i = 0; i < sidebarLinks.length; i++) {
        const a = sidebarLinks[i];
        const txt = cleanText(a);
        const href = a.getAttribute('href') || '';
        if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
        if (!learnedHrefs.fav && ENTRY_META.fav.aliases.has(txt)) learnedHrefs.fav = href;
        if (!learnedHrefs.like && ENTRY_META.like.aliases.has(txt)) learnedHrefs.like = href;
      }

      // 计算插入锚点：主导航区固定项末尾、「自定义分组」或分割线之前
      let insertBeforeNode = null;
      const children = [...listContainer.children].filter(ch => !ch.hasAttribute('data-yawf-left-nav'));
      const fixedItems = [];
      let lastFixedIndex = -1;
      for (let idx = 0; idx < children.length; idx++) {
        const ch = children[idx];
        const txt = cleanText(ch);
        if (HOME_FIXED_LABELS.some(label => txt === label || txt.startsWith(label))) {
          lastFixedIndex = idx;
          if (ch.tagName === 'A' || ch.querySelector?.('a[href]')) {
            fixedItems.push(ch);
          }
        }
      }

      // 跨兄弟节点差分识别当前激活项及其 CSS Modules 高亮类名（如 _cur_118ye_33），优先挑选非激活兄弟作为克隆模板
      const outlierClasses = new Set();
      const itemMeta = fixedItems.map(node => ({
        node,
        explicitActive: hasExplicitActiveState(node),
        classes: collectElementClasses(node),
        color: readComputedLabelColor(node),
      }));
      if (itemMeta.length >= 3) {
        const classFreq = new Map();
        itemMeta.forEach(m => {
          m.classes.forEach(cls => classFreq.set(cls, (classFreq.get(cls) || 0) + 1));
        });
        classFreq.forEach((cnt, cls) => {
          if (cnt === 1) outlierClasses.add(cls);
        });
      }
      let majorityColor = '';
      if (itemMeta.length >= 2) {
        const colorFreq = new Map();
        itemMeta.forEach(m => {
          if (m.color) colorFreq.set(m.color, (colorFreq.get(m.color) || 0) + 1);
        });
        let bestCount = 1;
        colorFreq.forEach((cnt, col) => {
          if (cnt > bestCount) {
            bestCount = cnt;
            majorityColor = col;
          }
        });
      }
      const chosenMeta =
        itemMeta.find(m => !m.explicitActive && !(majorityColor && m.color && m.color !== majorityColor) && ![...m.classes].some(c => outlierClasses.has(c))) ||
        itemMeta.find(m => !m.explicitActive && !(majorityColor && m.color && m.color !== majorityColor)) ||
        itemMeta.find(m => !m.explicitActive) ||
        itemMeta[itemMeta.length - 1] ||
        null;
      const templateNode = chosenMeta ? chosenMeta.node : itemNode;
      const templateAnchor = templateNode.matches?.('a[href]') ? templateNode : (templateNode.querySelector?.('a[href]') || sampleLink);

      const dividerIndex = children.findIndex((ch, idx) => {
        if (idx <= lastFixedIndex) return false;
        if (ch.matches?.('hr, [class*="divider"], [class*="Divider"], .woo-divider-main')) return true;
        const txt = cleanText(ch);
        return txt.includes('自定义分组') || txt === '分组';
      });

      if (dividerIndex !== -1) {
        insertBeforeNode = children[dividerIndex];
      } else if (lastFixedIndex !== -1 && lastFixedIndex + 1 < children.length) {
        // 如果同一容器后面紧跟的是自定义分组项（无分割线），紧插在最后一个主导航固定项之后
        insertBeforeNode = children[lastFixedIndex + 1];
      } else {
        insertBeforeNode = null; // appendChild 到主导航容器末尾（分割线在容器外下方）
      }

      return {
        listContainer,
        templateNode,
        templateText: cleanText(templateAnchor),
        insertBeforeNode,
        sidebarLinks,
        outlierClasses,
      };
    };

    const hasNativeDuplicate = (sidebarLinks, type) => {
      const aliases = ENTRY_META[type].aliases;
      return sidebarLinks.some(a => aliases.has(cleanText(a)));
    };

    const stripHighlightState = (root, preserveActive, extraStripClasses) => {
      const nodes = [root, ...(root.querySelectorAll ? [...root.querySelectorAll('*')] : [])];
      nodes.forEach(node => {
        if (!preserveActive) {
          if (node.classList) {
            [...node.classList].forEach(cls => {
              if (ACTIVE_CLASS_RE.test(cls) || (extraStripClasses && extraStripClasses.has(cls))) {
                node.classList.remove(cls);
              }
            });
          }
          if (node.hasAttribute?.('aria-current')) node.removeAttribute('aria-current');
          if (node.hasAttribute?.('aria-selected')) node.removeAttribute('aria-selected');
          if (node.style?.color) node.style.removeProperty('color');
        }
        // 移除可能克隆过来的未读小红点或计数角标
        if (node !== root && /badge|dot|count|num/i.test(node.className || '') && /^\d+$/.test(cleanText(node))) {
          node.remove();
        }
      });
    };

    const applyEntryIcon = (clone, type) => {
      const meta = ENTRY_META[type];
      const iconCandidates = [...clone.querySelectorAll('i, svg, em, [class*="woo-font"], [class*="icon"], [class*="Icon"]')]
        .filter(el => el !== clone && !el.matches?.('a[href]') && el.children.length <= 1 && cleanText(el).length <= 2);
      const targetIcon = iconCandidates[0];

      if (targetIcon && targetIcon.tagName.toLowerCase() === 'i' && /woo-font/.test(targetIcon.className)) {
        // 复用微博原生 woo-font 图标类名，保持字号、边距和深浅色变量完全一致
        [...targetIcon.classList].forEach(cls => {
          if (cls.startsWith('woo-font--')) targetIcon.classList.remove(cls);
        });
        targetIcon.classList.add('woo-font', meta.wooIcon);
        targetIcon.dataset.yawfIconCheck = type;
        return;
      }

      const svgWrap = document.createElement('span');
      svgWrap.className = 'yawf-left-nav-svg-icon';
      svgWrap.innerHTML = meta.svg;
      if (targetIcon && targetIcon.parentElement) {
        [...(targetIcon.classList || [])].forEach(cls => {
          if (!cls.startsWith('woo-font') && !/ficon/i.test(cls)) svgWrap.classList.add(cls);
        });
        targetIcon.parentElement.replaceChild(svgWrap, targetIcon);
      } else {
        const anchor = clone.matches?.('a') ? clone : (clone.querySelector?.('a') || clone);
        anchor.insertBefore(svgWrap, anchor.firstChild);
      }
    };

    const verifyWooFontGlyphOrFallback = (node, type) => {
      if (node.__yawfGlyphChecked) return;
      node.__yawfGlyphChecked = true;
      const iconEl = node.querySelector?.(`i[data-yawf-icon-check="${type}"]`);
      if (!iconEl || typeof window.getComputedStyle !== 'function') return;
      try {
        const content = window.getComputedStyle(iconEl, '::before')?.content;
        if (!content || content === 'none' || content === 'normal' || content === '""' || content === "''") {
          const svgWrap = document.createElement('span');
          svgWrap.className = 'yawf-left-nav-svg-icon';
          [...iconEl.classList].forEach(cls => {
            if (!cls.startsWith('woo-font')) svgWrap.classList.add(cls);
          });
          svgWrap.innerHTML = ENTRY_META[type].svg;
          iconEl.replaceWith(svgWrap);
        }
      } catch { /* ignore */ }
    };

    const applyEntryText = (clone, templateText, label) => {
      const leaves = [...clone.querySelectorAll('*')].filter(el => el.children.length === 0);
      let labelEl = leaves.find(el => templateText && cleanText(el) === templateText);
      if (!labelEl) labelEl = leaves.find(el => cleanText(el).length >= 2 && cleanText(el).length <= 14);
      if (labelEl) {
        labelEl.textContent = label;
        return;
      }
      const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
      let textNode;
      while ((textNode = walker.nextNode())) {
        const val = (textNode.nodeValue || '').trim();
        if (val.length >= 2) {
          textNode.nodeValue = label;
          return;
        }
      }
    };

    const buildShortcutNode = (type, ctx) => {
      const meta = ENTRY_META[type];
      const { href } = resolveEntryTarget(type);

      const clone = ctx.templateNode.cloneNode(true);
      clone.removeAttribute('id');
      clone.setAttribute('data-yawf-left-nav', type);
      // 首页左侧栏中的「我的收藏」「我的赞」仅作跳转快捷入口，绝不继承首页当前选中态高亮
      stripHighlightState(clone, false, ctx.outlierClasses);

      const linkEl = clone.matches?.('a') ? clone : clone.querySelector?.('a');
      if (linkEl) {
        linkEl.setAttribute('href', href);
        linkEl.setAttribute('title', meta.label);
        linkEl.setAttribute('aria-label', meta.label);
        linkEl.removeAttribute('id');
      }
      clone.querySelectorAll?.('[role="link"][title], [title]').forEach(el => {
        if (el !== linkEl && HOME_FIXED_SET.has(el.getAttribute('title') || '')) {
          el.setAttribute('title', meta.label);
        }
      });
      applyEntryIcon(clone, type);
      applyEntryText(clone, ctx.templateText, meta.label);

      const clickTarget = linkEl || clone;
      clickTarget.addEventListener('click', ev => navigateToEntry(ev, type));
      return clone;
    };

    // 默认进入「最新微博」：路由前置拦截 + 账号级 gid 缓存 + 左栏 DOM 兜底，并尊重用户手动点击「全部关注」
    const LATEST_GID_CONFIG_KEY = 'enhance::latestWeiboGid';
    const MANUAL_ALL_FOLLOW_TTL_MS = 4000;
    const isHomeRootLocation = (path, search) => (path === '/' || path === '') && !search;
    const extractGidFromHref = href => {
      const m = /[?&]gid=(\d{5,})/.exec(String(href || ''));
      return m ? m[1] : '';
    };
    const getCachedLatestGid = () => {
      const val = getConfigString(LATEST_GID_CONFIG_KEY);
      return /^\d{5,}$/.test(val) ? val : '';
    };
    const rememberLatestGid = gid => {
      if (!/^\d{5,}$/.test(gid)) return;
      if (getCachedLatestGid() !== gid) {
        persistPageConfigBatch({ [LATEST_GID_CONFIG_KEY]: gid });
      }
    };
    const findLatestWeiboTabInDom = container => {
      const scope = container && container.isConnected ? container : document;
      const roleTab = scope.querySelector?.('[role="link"][title="最新微博"]');
      if (roleTab && !isOurItem(roleTab) && !roleTab.closest('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header')) {
        const linkEl = roleTab.matches?.('a[href]') ? roleTab : (roleTab.closest?.('a[href]') || roleTab.querySelector?.('a[href]') || null);
        return {
          el: roleTab,
          linkEl,
          gid: extractGidFromHref(linkEl?.getAttribute('href')),
        };
      }
      const links = scope.getElementsByTagName ? scope.getElementsByTagName('a') : [];
      for (let i = 0; i < links.length; i++) {
        const a = links[i];
        if (!a.hasAttribute('href') || isOurItem(a)) continue;
        if (cleanText(a) !== '最新微博') continue;
        if (scope !== document || isInLeftSidebarArea(a)) {
          return {
            el: a,
            linkEl: a,
            gid: extractGidFromHref(a.getAttribute('href')),
          };
        }
      }
      return null;
    };

    let manualAllFollowAt = 0;
    let pendingLatestRedirect = isHomeRootLocation(location.pathname, location.search);
    let redirectedViaCacheGid = '';
    let routerHooksInstalled = false;
    const isManualAllFollowRecent = () => Date.now() - manualAllFollowAt < MANUAL_ALL_FOLLOW_TTL_MS;

    const trySwitchToLatestFromHome = (reason, containerEl) => {
      const domInfo = findLatestWeiboTabInDom(containerEl || mountedContainer);
      if (domInfo?.gid) {
        rememberLatestGid(domInfo.gid);
        // 若此前使用缓存 gid 跳转且与实际左栏 gid 不一致，自动纠正为最新 gid
        if (redirectedViaCacheGid) {
          const prevRedirectGid = redirectedViaCacheGid;
          redirectedViaCacheGid = '';
          if (prevRedirectGid !== domInfo.gid && location.pathname === '/mygroups' && extractGidFromHref(location.search) === prevRedirectGid) {
            const router = getRouter();
            if (router && typeof router.replace === 'function') {
              router.replace({ path: '/mygroups', query: { gid: domInfo.gid } }).catch(() => {});
            } else if (domInfo.linkEl || domInfo.el) {
              (domInfo.linkEl || domInfo.el).click();
            }
            return;
          }
        }
      }

      if (!getConfigBoolean('enhance::defaultLatestWeibo') || !getUid()) {
        pendingLatestRedirect = false;
        return;
      }
      if (!pendingLatestRedirect || isManualAllFollowRecent()) return;
      if (!isHomeRootLocation(location.pathname, location.search)) {
        pendingLatestRedirect = false;
        return;
      }

      const gid = domInfo?.gid || getCachedLatestGid();
      const router = getRouter();
      if (gid && router && typeof router.replace === 'function') {
        pendingLatestRedirect = false;
        if (!domInfo?.gid) redirectedViaCacheGid = gid;
        log('默认进入最新微博（replace）', { reason, gid });
        const fallbackClickIfStillRoot = () => {
          if (isHomeRootLocation(location.pathname, location.search) && !isManualAllFollowRecent()) {
            const fallback = findLatestWeiboTabInDom(mountedContainer);
            (fallback?.linkEl || fallback?.el)?.click?.();
          }
        };
        Promise.resolve(router.replace({ path: '/mygroups', query: { gid } }))
          .then(failure => {
            if (failure) fallbackClickIfStillRoot();
          })
          .catch(fallbackClickIfStillRoot);
        return;
      }
      if (domInfo?.linkEl || domInfo?.el) {
        pendingLatestRedirect = false;
        log('默认进入最新微博（点击左栏入口）', { reason });
        (domInfo.linkEl || domInfo.el).click();
      }
    };

    const installRouterHooks = () => {
      const router = getRouter();
      if (!router || routerHooksInstalled) return;
      routerHooksInstalled = true;
      if (typeof router.beforeEach === 'function') {
        router.beforeEach((to, from) => {
          if (!getConfigBoolean('enhance::defaultLatestWeibo') || !getUid()) return;
          const toPath = to?.path || '';
          const toQueryKeys = to?.query ? Object.keys(to.query) : [];
          if ((toPath === '/' || toPath === '') && toQueryKeys.length === 0) {
            if (isManualAllFollowRecent()) {
              pendingLatestRedirect = false;
              return;
            }
            const domInfo = findLatestWeiboTabInDom(mountedContainer);
            if (domInfo?.gid) rememberLatestGid(domInfo.gid);
            const gid = domInfo?.gid || getCachedLatestGid();
            if (gid) {
              pendingLatestRedirect = false;
              if (!domInfo?.gid) redirectedViaCacheGid = gid;
              // 若当前已在「最新微博」，拦截回退到「全部关注」的导航并保持在最新微博
              if (from?.path === '/mygroups' && String(from?.query?.gid || '') === gid) {
                log('默认进入最新微博（保持当前最新微博）', gid);
                return false;
              }
              const target = { path: '/mygroups', query: { gid } };
              if (!from || !from.matched?.length || from.path === '/' || from.path === '') {
                target.replace = true;
              }
              log('默认进入最新微博（路由前置重定向）', gid);
              return target;
            }
            pendingLatestRedirect = true;
          } else {
            pendingLatestRedirect = false;
          }
        });
      }
      if (typeof router.afterEach === 'function') {
        router.afterEach(to => {
          const toPath = to?.path || location.pathname;
          const toQueryKeys = to?.query ? Object.keys(to.query) : [];
          if ((toPath === '/' || toPath === '') && toQueryKeys.length === 0 && !location.search && !isManualAllFollowRecent() && getConfigBoolean('enhance::defaultLatestWeibo') && getUid()) {
            pendingLatestRedirect = true;
            setTimeout(() => trySwitchToLatestFromHome('afterEach'), 0);
          }
          setTimeout(() => scheduleSync(true), 50);
        });
      }
    };

    document.addEventListener('click', ev => {
      if (!ev.isTrusted) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      // 顶栏首页按钮或 Logo：视为返回首页，清除手动「全部关注」豁免
      if (target.closest('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header')) {
        const topLink = target.closest('a[href]');
        const topHref = (topLink?.getAttribute('href') || '').trim();
        if (topHref === '/' || /^https?:\/\/(?:www\.)?weibo\.com\/?$/i.test(topHref)) {
          manualAllFollowAt = 0;
          if (getConfigBoolean('enhance::defaultLatestWeibo') && getUid()) {
            pendingLatestRedirect = true;
            if (isHomeRootLocation(location.pathname, location.search)) {
              setTimeout(() => trySwitchToLatestFromHome('topNav'), 0);
            }
          }
        }
        return;
      }
      // 左侧栏显式点击「全部关注」：放行本次切换并不再弹回最新微博；点击其他分栏则清除豁免
      const roleTab = target.closest('[role="link"][title]');
      if (roleTab && !isOurItem(roleTab)) {
        const roleTitle = roleTab.getAttribute('title') || '';
        if (roleTitle === '全部关注') {
          manualAllFollowAt = Date.now();
          pendingLatestRedirect = false;
          return;
        }
        if (HOME_FIXED_SET.has(roleTitle)) {
          manualAllFollowAt = 0;
          return;
        }
      }
      const anchor = target.closest('a[href]');
      if (anchor && !isOurItem(anchor) && isInLeftSidebarArea(anchor)) {
        const txt = cleanText(anchor);
        if (txt === '全部关注') {
          manualAllFollowAt = Date.now();
          pendingLatestRedirect = false;
        } else if (HOME_FIXED_SET.has(txt)) {
          manualAllFollowAt = 0;
        }
      }
    }, true);

    // O(1) 稳态指针缓存：左栏就位后信息流滚动期间零 DOM 查询与零重排
    let mountedContainer = null;
    const mountedNodes = { fav: null, like: null };
    let lastUid = '';
    let lastPath = '';
    let noSidebarSettledPath = '';
    let noSidebarMisses = 0;
    let syncScheduled = false;
    let pendingForceFull = false;

    const isSteadyStateValid = () => {
      if (pendingLatestRedirect && getConfigBoolean('enhance::defaultLatestWeibo') && getUid() && isHomeRootLocation(location.pathname, location.search)) {
        return false;
      }
      const curPath = location.pathname;
      const curUid = getUid();
      if (curUid !== lastUid || curPath !== lastPath) return false;
      if (mountedContainer && mountedContainer.isConnected) {
        const cfgFav = getConfigBoolean('enhance::leftNavFav');
        const cfgLike = getConfigBoolean('enhance::leftNavLike');
        const hasFav = Boolean(mountedNodes.fav && mountedNodes.fav.parentElement === mountedContainer);
        const hasLike = Boolean(mountedNodes.like && mountedNodes.like.parentElement === mountedContainer);
        if (cfgFav !== hasFav || cfgLike !== hasLike) return false;
        if (hasFav && hasLike && mountedNodes.fav.nextElementSibling !== mountedNodes.like) return false;
        return true;
      }
      // 非首页路由（如个人主页/详情页）确认无首页左栏后静默稳态，避免滚动信息流反复全页扫描
      if (noSidebarSettledPath === curPath && !mountedNodes.fav && !mountedNodes.like) {
        return true;
      }
      return false;
    };

    const syncLeftSidebar = () => {
      const forceFull = pendingForceFull;
      syncScheduled = false;
      pendingForceFull = false;
      installRouterHooks();
      if (pendingLatestRedirect && getCachedLatestGid()) {
        trySwitchToLatestFromHome('sync-early');
      }
      if (!forceFull && isSteadyStateValid()) return;

      const ctx = findHomeNavContext();
      const wantedTypes = (['fav', 'like']).filter(type => {
        if (!getConfigBoolean(ENTRY_META[type].configKey)) return false;
        if (ctx && hasNativeDuplicate(ctx.sidebarLinks, type)) return false;
        return true;
      });

      // 清理不再需要、脱离正确容器或不在首页左栏中的旧节点
      document.querySelectorAll('[data-yawf-left-nav]').forEach(node => {
        const type = node.getAttribute('data-yawf-left-nav');
        if (!ctx || !wantedTypes.includes(type) || node.parentElement !== ctx.listContainer) {
          node.remove();
          if (mountedNodes[type] === node) mountedNodes[type] = null;
        }
      });

      lastUid = getUid();
      lastPath = location.pathname;

      if (!ctx) {
        mountedContainer = null;
        noSidebarMisses += 1;
        if (noSidebarMisses >= 4) noSidebarSettledPath = lastPath;
        return;
      }

      noSidebarMisses = 0;
      noSidebarSettledPath = '';
      mountedContainer = ctx.listContainer;
      // 无论是否启用左栏收藏/赞快捷入口，都在左栏挂载时学习最新微博 gid 并执行默认进入最新微博
      trySwitchToLatestFromHome('sidebar', ctx.listContainer);
      if (!wantedTypes.length) return;

      // 保证顺序始终为：我的收藏 在上，我的赞 在下，并位于目标锚点之前
      let nextAnchor = (ctx.insertBeforeNode && ctx.insertBeforeNode.parentElement === ctx.listContainer)
        ? ctx.insertBeforeNode
        : null;
      for (let i = wantedTypes.length - 1; i >= 0; i--) {
        const type = wantedTypes[i];
        let node = mountedNodes[type];
        if (!node || node.parentElement !== ctx.listContainer) {
          node = ctx.listContainer.querySelector(`[data-yawf-left-nav="${type}"]`) || buildShortcutNode(type, ctx);
          mountedNodes[type] = node;
        } else {
          // 同步最新 href（例如登录后 uid 就绪）
          const linkEl = node.matches?.('a') ? node : node.querySelector?.('a');
          const { href } = resolveEntryTarget(type);
          if (linkEl && linkEl.getAttribute('href') !== href) {
            linkEl.setAttribute('href', href);
          }
        }
        // 每次同步都清洗残留的激活高亮类名，防止返回首页后变成异常黄色
        stripHighlightState(node, false, ctx.outlierClasses);
        if (node.parentElement !== ctx.listContainer || node.nextElementSibling !== nextAnchor) {
          ctx.listContainer.insertBefore(node, nextAnchor);
        }
        verifyWooFontGlyphOrFallback(node, type);
        nextAnchor = node;
      }
    };

    const scheduleSync = (forceFull = false) => {
      if (forceFull) {
        noSidebarMisses = 0;
        noSidebarSettledPath = '';
        pendingForceFull = true;
      } else if (isSteadyStateValid()) {
        return;
      }
      if (syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(syncLeftSidebar);
    };

    notifyHomeMountedFn = () => scheduleSync(true);

    installRouterHooks();

    const observer = new MutationObserver(mutations => {
      // 稳态快速路径：仅当左栏容器本身发生变更时才重新同步，忽略信息流滚动等外部 DOM 变更
      if (isSteadyStateValid()) {
        if (!mountedContainer) return;
        for (let i = 0; i < mutations.length; i++) {
          const t = mutations[i].target;
          if (t === mountedContainer || (mountedContainer.contains(t) && !isOurItem(t))) {
            scheduleSync(true);
            return;
          }
        }
        return;
      }
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.target && isOurItem(m.target)) continue;
        if (m.addedNodes?.length || m.removedNodes?.length) {
          scheduleSync(false);
          break;
        }
      }
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', () => {
      if (isHomeRootLocation(location.pathname, location.search) && !isManualAllFollowRecent() && getConfigBoolean('enhance::defaultLatestWeibo') && getUid()) {
        pendingLatestRedirect = true;
      }
      scheduleSync(true);
    });
    onConfigChange(['enhance::leftNavFav', 'enhance::leftNavLike'], () => {
      mountedContainer = null;
      scheduleSync(true);
    });
    onConfigChange(['enhance::defaultLatestWeibo'], () => {
      if (!getConfigBoolean('enhance::defaultLatestWeibo')) {
        pendingLatestRedirect = false;
      }
    });
    trySwitchToLatestFromHome('init');
    syncLeftSidebar();
    [150, 600, 1500].forEach(ms => setTimeout(() => scheduleSync(false), ms));
  };

  appReady.then(setupLeftSidebarShortcuts);
  //#endregion

  //#region 需求 2：浏览器原生视频播放器
  const setupNativeVideoPlayer = () => {
    addStyle(/* css */`
      [data-yawf-native-video-host="1"] {
        display: block;
        position: relative;
        width: 100%;
        height: auto !important;
        padding: 0 !important;
      }
      [data-yawf-native-video-host="1"][data-yawf-in-modal="1"] {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        height: 100% !important;
      }
      .yawf-native-video-wrap {
        position: relative;
        width: clamp(min(100%, 280px), calc(520px * var(--yawf-video-aspect, 1.7778)), 100%);
        aspect-ratio: var(--yawf-video-aspect, 16 / 9);
        max-height: 520px;
        background: #000;
        border-radius: 8px;
        overflow: hidden;
        line-height: 0;
      }
      .yawf-native-video-wrap[data-yawf-in-modal="1"] {
        width: clamp(min(100%, 360px), calc(85vh * var(--yawf-video-aspect, 1.7778)), 100%);
        max-height: 85vh;
        border-radius: 0;
        margin: 0 auto;
      }
      .yawf-native-video {
        display: block;
        width: 100%;
        height: 100%;
        max-height: 520px;
        object-fit: contain;
        background: #000;
        outline: none;
      }
      .yawf-native-video-wrap[data-yawf-in-modal="1"] .yawf-native-video {
        max-height: 85vh;
      }
      .yawf-native-video:fullscreen,
      .yawf-native-video:-webkit-full-screen {
        max-height: none !important;
        width: 100% !important;
        height: 100% !important;
      }
      .yawf-video-quality-ctrl {
        position: absolute;
        top: 10px;
        right: 10px;
        z-index: 5;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.18s ease;
        font-size: 12px;
        line-height: 1.4;
        user-select: none;
      }
      .yawf-native-video-wrap:hover .yawf-video-quality-ctrl,
      .yawf-video-quality-ctrl.yawf-quality-open {
        opacity: 1;
        pointer-events: auto;
      }
      .yawf-video-quality-dropdown {
        position: relative;
        display: inline-flex;
      }
      .yawf-video-quality-btn,
      .yawf-video-expand-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        background: rgba(20, 20, 24, 0.72);
        color: #fff;
        font: inherit;
        font-weight: 500;
        cursor: pointer;
        backdrop-filter: blur(6px);
      }
      .yawf-video-quality-btn:hover,
      .yawf-video-expand-btn:hover {
        background: rgba(35, 35, 42, 0.88);
        border-color: rgba(255, 130, 0, 0.75);
      }
      .yawf-video-expand-btn svg {
        width: 12px;
        height: 12px;
        flex-shrink: 0;
      }
      .yawf-native-video-wrap[data-yawf-in-modal="1"] .yawf-video-expand-btn,
      .yawf-native-video-wrap[data-yawf-dedicated-page="1"] .yawf-video-expand-btn,
      html.yawf-hide-video-expand .yawf-video-expand-btn {
        display: none !important;
      }
      .yawf-video-quality-btn[data-single="1"] {
        cursor: default;
        opacity: 0.85;
      }
      .yawf-video-quality-menu {
        display: none;
        position: absolute;
        top: calc(100% + 6px);
        right: 0;
        min-width: 92px;
        padding: 4px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: rgba(20, 20, 24, 0.9);
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.38);
      }
      .yawf-video-quality-ctrl.yawf-quality-open .yawf-video-quality-menu {
        display: block;
      }
      .yawf-video-quality-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        padding: 5px 10px;
        border: none;
        border-radius: 5px;
        background: transparent;
        color: rgba(255, 255, 255, 0.9);
        font: inherit;
        text-align: left;
        cursor: pointer;
        white-space: nowrap;
      }
      .yawf-video-quality-item:hover {
        background: rgba(255, 255, 255, 0.14);
      }
      .yawf-video-quality-item.yawf-active {
        color: #ff8200;
        font-weight: 600;
      }
    `);

    let theaterStyleMounted = false;
    const ensureTheaterStyle = () => {
      if (theaterStyleMounted) return;
      theaterStyleMounted = true;
      const theaterStyle = mountStyleNode('yawf_theater_style');
      theaterStyle.textContent = /* css */`
      #yawf-video-theater-modal {
        contain: layout style;
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        box-sizing: border-box;
        background: rgba(0, 0, 0, 0.78);
        backdrop-filter: blur(4px);
        overscroll-behavior: contain;
      }
      .yawf-theater-dialog {
        display: flex;
        width: min(94vw, 1380px);
        height: min(90vh, 880px);
        border-radius: 12px;
        overflow: hidden;
        background: var(--w-card-background, var(--frame-background, #ffffff));
        color: var(--w-main, #333333);
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55);
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif;
        font-size: 14px;
        line-height: 1.55;
      }
      .yawf-theater-stage {
        flex: 1 1 auto;
        min-width: 0;
        height: 100%;
        background: #000;
        display: flex;
        align-items: center;
        justify-content: center;
        position: relative;
        overflow: hidden;
      }
      .yawf-theater-video-host {
        width: 100%;
        height: 100% !important;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #yawf-video-theater-modal .yawf-theater-stage .yawf-native-video-wrap {
        width: 100%;
        height: 100%;
        max-height: 100%;
        aspect-ratio: auto;
        border-radius: 0;
        margin: 0;
      }
      #yawf-video-theater-modal .yawf-theater-stage .yawf-native-video {
        width: 100%;
        height: 100%;
        max-height: 100%;
        object-fit: contain;
      }
      .yawf-theater-sidebar {
        flex: 0 0 390px;
        width: 390px;
        max-width: 42vw;
        height: 100%;
        display: flex;
        flex-direction: column;
        background: var(--w-card-background, var(--frame-background, #ffffff));
        border-left: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.2));
      }
      .yawf-theater-header {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 14px;
        border-bottom: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.18));
      }
      .yawf-theater-author {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        flex: 1;
      }
      .yawf-theater-avatar {
        width: 34px;
        height: 34px;
        border-radius: 50%;
        object-fit: cover;
        flex-shrink: 0;
        background: rgba(128, 128, 128, 0.2);
      }
      .yawf-theater-author-meta {
        min-width: 0;
        flex: 1;
      }
      .yawf-theater-author-name {
        display: block;
        color: var(--w-main, #222);
        font-weight: 600;
        font-size: 14px;
        text-decoration: none;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .yawf-theater-author-name:hover {
        color: var(--w-brand, #ff8200);
      }
      .yawf-theater-author-sub {
        font-size: 12px;
        color: var(--w-sub, #939393);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .yawf-theater-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .yawf-theater-ext-link {
        display: inline-flex;
        align-items: center;
        padding: 3px 8px;
        border-radius: 999px;
        border: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.28));
        color: var(--w-sub, #666);
        font-size: 12px;
        text-decoration: none;
        white-space: nowrap;
      }
      .yawf-theater-ext-link:hover {
        color: var(--w-brand, #ff8200);
        border-color: var(--w-brand, #ff8200);
      }
      .yawf-theater-close {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: var(--w-sub, #888);
        font-size: 20px;
        line-height: 1;
        cursor: pointer;
      }
      .yawf-theater-close:hover {
        background: rgba(128, 128, 128, 0.16);
        color: var(--w-main, #222);
      }
      .yawf-theater-body {
        flex: 1 1 auto;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 12px 16px 20px;
      }
      .yawf-theater-post {
        padding-bottom: 12px;
        border-bottom: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.18));
      }
      .yawf-theater-text {
        word-break: break-word;
        white-space: pre-wrap;
        color: var(--w-main, #333);
        font-size: 14px;
        line-height: 1.65;
      }
      .yawf-theater-text a {
        color: var(--w-alink, #eb7350);
        text-decoration: none;
      }
      .yawf-theater-text a:hover {
        text-decoration: underline;
      }
      .yawf-theater-emoji {
        display: inline-block;
        width: 18px;
        height: 18px;
        vertical-align: -3px;
        margin: 0 1px;
      }
      .yawf-theater-retweet {
        margin-top: 8px;
        padding: 8px 10px;
        border-radius: 8px;
        background: rgba(128, 128, 128, 0.08);
        font-size: 13px;
      }
      .yawf-theater-retweet .yawf-theater-text {
        font-size: 13px;
        line-height: 1.6;
      }
      .yawf-theater-retweet-author {
        font-weight: 600;
        color: var(--w-alink, #eb7350);
        text-decoration: none;
        margin-right: 4px;
      }
      .yawf-theater-stats {
        display: flex;
        align-items: center;
        gap: 16px;
        margin-top: 10px;
        font-size: 12px;
        color: var(--w-sub, #939393);
      }
      .yawf-theater-stat-like {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 6px;
        margin-left: -6px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
        transition: color 0.15s ease, background 0.15s ease;
      }
      .yawf-theater-stat-like:hover {
        color: var(--w-brand, #ff8200);
        background: rgba(255, 130, 0, 0.08);
      }
      .yawf-theater-stat-like.yawf-liked {
        color: var(--w-brand, #ff8200);
        font-weight: 500;
      }
      .yawf-theater-stat-like svg {
        width: 13px;
        height: 13px;
        flex-shrink: 0;
      }
      .yawf-theater-comments-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        padding: 12px 0 8px;
      }
      .yawf-theater-comments-title {
        font-size: 14px;
        font-weight: 600;
        color: var(--w-main, #222);
      }
      .yawf-theater-tabs {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .yawf-theater-tab {
        padding: 3px 9px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: var(--w-sub, #888);
        font-size: 12px;
        cursor: pointer;
      }
      .yawf-theater-tab:hover {
        color: var(--w-main, #222);
      }
      .yawf-theater-tab.yawf-active {
        background: rgba(255, 130, 0, 0.14);
        color: var(--w-brand, #ff8200);
        font-weight: 600;
      }
      .yawf-theater-comment-item {
        display: flex;
        gap: 10px;
        padding: 10px 4px;
        border-radius: 6px;
        border-bottom: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.12));
        transition: background 0.15s ease;
      }
      .yawf-theater-comment-item.yawf-replying {
        background: rgba(255, 130, 0, 0.07);
      }
      .yawf-theater-comment-avatar {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        object-fit: cover;
        flex-shrink: 0;
        margin-top: 2px;
        background: rgba(128, 128, 128, 0.2);
      }
      .yawf-theater-comment-main {
        flex: 1;
        min-width: 0;
      }
      .yawf-theater-comment-body {
        font-size: 13px;
        line-height: 1.6;
        word-break: break-word;
        color: var(--w-main, #333);
      }
      .yawf-theater-comment-user {
        color: var(--w-alink, #eb7350);
        font-weight: 500;
        text-decoration: none;
        margin-right: 4px;
      }
      .yawf-theater-comment-user:hover {
        text-decoration: underline;
      }
      .yawf-theater-comment-pic {
        display: block;
        max-width: 140px;
        max-height: 140px;
        margin-top: 6px;
        border-radius: 6px;
        object-fit: cover;
        cursor: zoom-in;
      }
      .yawf-theater-comment-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 4px;
        font-size: 12px;
        color: var(--w-sub, #939393);
      }
      .yawf-theater-comment-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .yawf-theater-act-btn {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 6px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: var(--w-sub, #939393);
        font-family: inherit;
        font-size: 12px;
        line-height: 1.3;
        cursor: pointer;
        transition: color 0.15s ease, background 0.15s ease;
      }
      .yawf-theater-act-btn:hover {
        color: var(--w-brand, #ff8200);
        background: rgba(255, 130, 0, 0.08);
      }
      .yawf-theater-act-btn:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .yawf-theater-act-btn svg {
        width: 13px;
        height: 13px;
        flex-shrink: 0;
      }
      .yawf-theater-like-btn.yawf-liked {
        color: var(--w-brand, #ff8200);
        font-weight: 500;
      }
      .yawf-theater-sublist {
        margin-top: 6px;
        padding: 6px 10px;
        border-radius: 6px;
        background: rgba(128, 128, 128, 0.08);
        font-size: 12.5px;
        color: var(--w-main, #333);
      }
      .yawf-theater-subitem {
        padding: 4px 4px;
        border-radius: 4px;
        line-height: 1.55;
        word-break: break-word;
        color: var(--w-main, #333);
        transition: background 0.15s ease;
      }
      .yawf-theater-subitem.yawf-replying {
        background: rgba(255, 130, 0, 0.1);
      }
      .yawf-theater-subitem .yawf-theater-comment-pic {
        max-width: 110px;
        max-height: 110px;
      }
      .yawf-theater-submeta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-top: 2px;
        font-size: 11.5px;
        color: var(--w-sub, #939393);
      }
      .yawf-theater-submeta .yawf-theater-act-btn {
        font-size: 11.5px;
        padding: 1px 5px;
      }
      .yawf-theater-submeta .yawf-theater-act-btn svg {
        width: 12px;
        height: 12px;
      }
      .yawf-theater-subactions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        margin-top: 4px;
      }
      .yawf-theater-submore,
      .yawf-theater-subcollapse {
        padding: 2px 0;
        border: none;
        background: transparent;
        font-family: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .yawf-theater-submore {
        color: var(--w-alink, #eb7350);
      }
      .yawf-theater-subcollapse {
        color: var(--w-sub, #888);
      }
      .yawf-theater-submore:hover,
      .yawf-theater-subcollapse:hover {
        text-decoration: underline;
      }
      .yawf-theater-subcollapse:hover {
        color: var(--w-brand, #ff8200);
      }
      .yawf-theater-subnote {
        font-size: 11.5px;
        color: var(--w-sub, #939393);
      }
      .yawf-theater-status {
        padding: 18px 8px;
        text-align: center;
        color: var(--w-sub, #939393);
        font-size: 13px;
      }
      .yawf-theater-more-btn {
        display: block;
        width: 100%;
        margin-top: 10px;
        padding: 8px 12px;
        border: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.25));
        border-radius: 8px;
        background: transparent;
        color: var(--w-main, #333);
        font-size: 13px;
        cursor: pointer;
      }
      .yawf-theater-more-btn:hover {
        border-color: var(--w-brand, #ff8200);
        color: var(--w-brand, #ff8200);
      }
      .yawf-theater-sidebar {
        position: relative;
      }
      .yawf-theater-composer {
        flex: 0 0 auto;
        padding: 10px 14px 12px;
        border-top: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.18));
        background: var(--w-card-background, var(--frame-background, #ffffff));
      }
      .yawf-theater-reply-banner {
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
        padding: 4px 8px;
        border-radius: 6px;
        background: rgba(255, 130, 0, 0.1);
        color: var(--w-main, #333);
        font-size: 12px;
        line-height: 1.4;
      }
      .yawf-theater-reply-banner.yawf-visible {
        display: flex;
      }
      .yawf-theater-reply-banner-text {
        min-width: 0;
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .yawf-theater-reply-banner-user {
        color: var(--w-brand, #ff8200);
        font-weight: 600;
      }
      .yawf-theater-reply-cancel {
        flex-shrink: 0;
        border: none;
        background: transparent;
        color: var(--w-sub, #888);
        font-size: 15px;
        line-height: 1;
        padding: 0 4px;
        cursor: pointer;
      }
      .yawf-theater-reply-cancel:hover {
        color: var(--w-main, #222);
      }
      .yawf-theater-input {
        display: block;
        width: 100%;
        box-sizing: border-box;
        min-height: 44px;
        max-height: 96px;
        padding: 7px 10px;
        border-radius: 8px;
        border: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.28));
        background: rgba(128, 128, 128, 0.06);
        color: var(--w-main, #333);
        font-family: inherit;
        font-size: 13px;
        line-height: 1.5;
        resize: none;
        outline: none;
        overflow-y: auto;
      }
      .yawf-theater-input:focus {
        border-color: var(--w-brand, #ff8200);
      }
      .yawf-theater-input::placeholder {
        color: var(--w-sub, #939393);
      }
      .yawf-theater-composer-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 7px;
      }
      .yawf-theater-repost-opt {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        color: var(--w-sub, #888);
        cursor: pointer;
        user-select: none;
      }
      .yawf-theater-repost-opt input {
        margin: 0;
        accent-color: var(--w-brand, #ff8200);
        cursor: pointer;
      }
      .yawf-theater-composer-right {
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }
      .yawf-theater-char-hint {
        font-size: 11.5px;
        color: var(--w-sub, #939393);
      }
      .yawf-theater-submit-btn {
        padding: 5px 14px;
        border: none;
        border-radius: 999px;
        background: var(--w-brand, #ff8200);
        color: #fff;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        transition: opacity 0.15s ease, filter 0.15s ease;
      }
      .yawf-theater-submit-btn:hover:not(:disabled) {
        filter: brightness(1.06);
      }
      .yawf-theater-submit-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .yawf-theater-toast {
        position: absolute;
        left: 50%;
        bottom: 116px;
        transform: translateX(-50%) translateY(6px);
        z-index: 10;
        max-width: calc(100% - 32px);
        padding: 6px 14px;
        border-radius: 999px;
        background: rgba(24, 24, 28, 0.88);
        color: #fff;
        font-size: 12.5px;
        line-height: 1.4;
        text-align: center;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.18s ease, transform 0.18s ease;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
      }
      .yawf-theater-toast.yawf-visible {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      .yawf-theater-toast.yawf-error {
        background: rgba(210, 48, 48, 0.92);
      }
      @media (max-width: 860px) {
        #yawf-video-theater-modal {
          padding: 0;
        }
        .yawf-theater-dialog {
          flex-direction: column;
          width: 100vw;
          height: 100vh;
          border-radius: 0;
        }
        .yawf-theater-stage {
          flex: 0 0 46vh;
          height: 46vh;
        }
        .yawf-theater-sidebar {
          flex: 1 1 auto;
          width: 100%;
          max-width: 100%;
          border-left: none;
          border-top: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.2));
        }
      }
    `;
    };

    const probeVideo = document.createElement('video');
    const codecSupportCache = new Map();
    const isCodecSupported = (mime, codecs) => {
      const cacheKey = `${mime || ''}|${codecs || ''}`;
      let supported = codecSupportCache.get(cacheKey);
      if (supported !== undefined) return supported;
      if (!probeVideo || typeof probeVideo.canPlayType !== 'function') {
        supported = true;
      } else if (!codecs) {
        supported = (!mime || mime === 'video/mp4') ? true : probeVideo.canPlayType(mime) !== '';
      } else {
        const fullType = `${mime || 'video/mp4'}; codecs="${codecs}"`;
        supported = probeVideo.canPlayType(fullType) !== '';
      }
      codecSupportCache.set(cacheKey, supported);
      return supported;
    };
    const detectCodecKind = (codecs, label, url) => {
      const joined = `${codecs || ''} ${label || ''} ${url || ''}`.toLowerCase();
      if (/hev1|hvc1|hevc|h265|265|bytevc1/.test(joined)) return 'hevc';
      if (/av01|av1/.test(joined)) return 'av1';
      if (/vp0?9/.test(joined)) return 'vp9';
      return 'avc';
    };

    const isHttpMediaUrl = val => typeof val === 'string' && /^(https?:)?\/\/\S+/i.test(val.trim());
    const normalizeMediaUrl = val => {
      if (!isHttpMediaUrl(val)) return '';
      const trimmed = val.trim();
      return trimmed.startsWith('http://') && location.protocol === 'https:'
        ? trimmed.replace(/^http:\/\//i, 'https://')
        : trimmed;
    };

    const extractStringUrl = val => {
      if (typeof val === 'string') return normalizeMediaUrl(val);
      if (val && typeof val === 'object' && typeof val.url === 'string') return normalizeMediaUrl(val.url);
      return '';
    };

    const inferResolutionHeight = (label, width, height, qualityIndex) => {
      const qIdx = Number(qualityIndex);
      if (Number.isFinite(qIdx) && qIdx >= 144 && qIdx <= 4320) return qIdx;
      const w = Number(width), h = Number(height);
      if (w > 0 && h > 0) return Math.min(w, h);
      const text = String(label || '').toLowerCase();
      if (/4k|2160/.test(text)) return 2160;
      if (/2k|1440/.test(text)) return 1440;
      if (/1080|fhd|超清/.test(text)) return 1080;
      if (/720|\bhd\b|mp4_hd|stream_url_hd|高清/.test(text)) return 720;
      if (/480|\bsd\b|mp4_sd|标清/.test(text)) return 480;
      if (/360|\bld\b|mp4_ld|流畅/.test(text)) return 360;
      return 0;
    };

    const formatTierLabel = (tierHeight, rawLabel) => {
      if (tierHeight >= 2160) return '4K';
      if (tierHeight >= 1440) return '2K';
      if (tierHeight >= 1000) return '1080P';
      if (tierHeight >= 700) return '720P';
      if (tierHeight >= 450) return '480P';
      if (tierHeight >= 300) return '360P';
      if (tierHeight > 0) return `${tierHeight}P`;
      const cleaned = String(rawLabel || '').trim();
      if (cleaned && cleaned.length <= 8 && !/^mp4_|^stream_/i.test(cleaned)) return cleaned.toUpperCase();
      return '默认';
    };

    const isUnplayableStreamEntry = (meta, play, url) => {
      const protocol = String(play?.protocol || '').toLowerCase();
      const mime = String(play?.mime || '').toLowerCase();
      const pType = Number(play?.type ?? meta?.type ?? 1);
      if (protocol === 'dash' || protocol === 'hls') return true;
      if (mime.startsWith('audio/')) return true;
      if (pType === 2 || pType === 3) return true;
      if (/\.(m3u8|mpd|m4s|flv)(\?|$)/i.test(url)) return true;
      return false;
    };

    const isFeedLikeObject = obj => Boolean(
      obj && typeof obj === 'object' && (obj.page_info || obj.retweeted_status || obj.mix_media_info)
    );

    const FEED_DATA_KEYS = ['data', 'mblog', 'feed', 'item', 'detail', 'status', 'info'];
    const MEDIA_CANDIDATE_KEYS = ['infos', 'info', 'mediaInfo', 'media_info', 'videoInfo', 'pageInfo', 'page_info', 'data', 'item', 'mblog', 'detail'];
    const DIRECT_MEDIA_FIELDS = [
      ['mp4_1080p_mp4', 1080, false],
      ['mp4_720p_mp4', 720, false],
      ['mp4_hd_url', 720, false],
      ['mp4_hd_mp4', 720, false],
      ['stream_url_hd', 720, true],
      ['mp4_sd_url', 480, false],
      ['mp4_sd_mp4', 480, false],
      ['mp4_ld_mp4', 360, false],
      ['stream_url', 0, true],
      ['h5_url', 0, true],
      ['url', 0, true],
    ];
    const mediaDescriptorCache = new WeakMap();

    const findAncestorFeedData = instance => {
      for (let cur = instance?.parent; cur; cur = cur.parent) {
        const sources = [cur.props, cur.setupState, cur.data];
        for (let s = 0; s < sources.length; s++) {
          const src = sources[s];
          if (!src || typeof src !== 'object') continue;
          for (let i = 0; i < FEED_DATA_KEYS.length; i++) {
            try {
              const candidate = src[FEED_DATA_KEYS[i]];
              if (isFeedLikeObject(candidate)) return candidate.__v_raw || candidate;
            } catch { /* ignore */ }
          }
        }
      }
      return null;
    };

    const collectCandidateMediaObjects = (instance, renderVNode) => {
      const objects = [];
      const pushIfObj = obj => {
        if (!obj || typeof obj !== 'object') return;
        const raw = obj.__v_raw || obj;
        if (!objects.includes(raw)) objects.push(raw);
      };
      const sources = [instance?.props, instance?.setupState, instance?.data];
      for (let s = 0; s < sources.length; s++) {
        const src = sources[s];
        if (!src || typeof src !== 'object') continue;
        for (let i = 0; i < MEDIA_CANDIDATE_KEYS.length; i++) {
          try { pushIfObj(src[MEDIA_CANDIDATE_KEYS[i]]); } catch { /* ignore */ }
        }
      }

      // 仅当实例自身未直接携带完整媒体对象时，再检查子 VNode props 与祖先 feedData
      const hasDirectStream = objects.some(o => {
        const p = o.page_info || o;
        const info = p.media_info || p.mediaInfo || o.media_info || o.mediaInfo || p;
        return Boolean(info && (info.playback_list || info.playbackList || info.video_playback || info.stream_url || info.stream_url_hd || info.mp4_hd_url || info.urls || info.is_live));
      });
      if (!hasDirectStream) {
        const scanVNode = (vn, depth = 0) => {
          if (!vn || typeof vn !== 'object' || depth > 4) return;
          if (Array.isArray(vn)) {
            for (let i = 0; i < vn.length; i++) scanVNode(vn[i], depth + 1);
            return;
          }
          if (vn.props && typeof vn.props === 'object') {
            ['infos', 'info', 'mediaInfo', 'media_info', 'pageInfo', 'data', 'options'].forEach(k => pushIfObj(vn.props[k]));
          }
          if (Array.isArray(vn.children)) {
            for (let i = 0; i < vn.children.length; i++) scanVNode(vn.children[i], depth + 1);
          }
        };
        scanVNode(renderVNode, 0);

        const feedData = findAncestorFeedData(instance);
        if (feedData) {
          const targetObjectId = objects.map(o => o.object_id || o.media_info?.object_id).find(Boolean);
          if (Array.isArray(feedData.mix_media_info?.items)) {
            feedData.mix_media_info.items.forEach(it => {
              if (String(it?.type || '').toLowerCase() === 'video' && it.data) {
                if (!targetObjectId || it.data.object_id === targetObjectId || it.id === targetObjectId) {
                  pushIfObj(it.data);
                }
              }
            });
          }
          if (feedData.retweeted_status?.page_info) pushIfObj(feedData.retweeted_status.page_info);
          if (feedData.page_info) pushIfObj(feedData.page_info);
        }
      }
      return objects;
    };

    const extractMediaDescriptor = (instance, renderVNode) => {
      const candidates = collectCandidateMediaObjects(instance, renderVNode);
      if (!candidates.length) return null;
      const singlePrimary = candidates.length === 1 ? candidates[0] : null;
      if (singlePrimary && mediaDescriptorCache.has(singlePrimary)) {
        return mediaDescriptorCache.get(singlePrimary);
      }

      let isLive = false;
      let poster = '';
      let aspect = 0;
      let mediaKey = '';
      let objectId = '';
      let pageUrl = '';
      const rawStreams = [];

      for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
        const obj = candidates[cIdx];
        const pageObj = obj.page_info || obj;
        const info = pageObj.media_info || pageObj.mediaInfo || obj.media_info || obj.mediaInfo || pageObj;
        const objType = String(pageObj.object_type || pageObj.type || info?.object_type || '').toLowerCase();
        if (objType === 'live' || info?.is_live === true || (info?.live_status !== undefined && info?.live_status !== null && !info?.playback_list && !info?.stream_url)) {
          isLive = true;
        }
        if (!objectId) {
          const rawObjId = pageObj.object_id || info?.object_id || '';
          if (rawObjId) objectId = String(rawObjId);
        }
        if (!pageUrl) {
          const rawPageUrl = pageObj.page_url || info?.page_url || pageObj.url_long || '';
          if (typeof rawPageUrl === 'string' && rawPageUrl.trim()) pageUrl = rawPageUrl.trim();
        }
        if (!mediaKey) {
          mediaKey = String(pageObj.object_id || info?.object_id || info?.media_id || info?.video_details?.video_id_str || '');
        }
        if (!poster) {
          poster = extractStringUrl(pageObj.page_pic) ||
            extractStringUrl(pageObj.pic_info?.pic_big) ||
            extractStringUrl(pageObj.big_pic_info?.pic_big) ||
            extractStringUrl(info?.big_pic_info?.pic_big) ||
            extractStringUrl(info?.page_pic) ||
            extractStringUrl(info?.cover) ||
            extractStringUrl(info?.poster) ||
            extractStringUrl(pageObj.cover) ||
            extractStringUrl(pageObj.poster);
        }
        if (!aspect) {
          const directRatio = Number(info?.aspect_ratio || info?.video_aspect_ratio || pageObj.aspect_ratio);
          if (Number.isFinite(directRatio) && directRatio > 0.25 && directRatio < 4.5) {
            aspect = directRatio;
          } else if (info?.video_orientation === 'vertical') {
            aspect = 9 / 16;
          }
        }

        const pbList = info?.playback_list || info?.playbackList || info?.video_playback;
        if (Array.isArray(pbList)) {
          for (let idx = 0; idx < pbList.length; idx++) {
            const entry = pbList[idx];
            if (!entry || typeof entry !== 'object') continue;
            const meta = entry.meta || {};
            const play = entry.play_info || entry.playInfo || entry;
            const url = extractStringUrl(play.url || entry.url);
            if (!url || isUnplayableStreamEntry(meta, play, url)) continue;
            const codecs = play.codecs || play.video_codec || '';
            const mime = play.mime || 'video/mp4';
            if (!isCodecSupported(mime, codecs)) continue;
            const w = Number(play.width || 0), h = Number(play.height || 0);
            if (!aspect && w > 0 && h > 0 && w / h > 0.25 && w / h < 4.5) {
              aspect = w / h;
            }
            const rawLabel = meta.quality_label || play.quality_label || meta.quality_desc || play.quality_desc || meta.label || play.label || '';
            const tierHeight = inferResolutionHeight(rawLabel, w, h, meta.quality_index);
            rawStreams.push({
              url,
              tierHeight,
              label: formatTierLabel(tierHeight, rawLabel),
              codecKind: detectCodecKind(codecs, rawLabel, url),
              bitrate: Number(play.bitrate || play.bandwidth || 0),
              isDefaultStream: false,
              order: idx,
            });
          }
        }

        const urlsMap = pageObj.urls || info?.urls;
        if (urlsMap && typeof urlsMap === 'object') {
          Object.entries(urlsMap).forEach(([k, v], idx) => {
            const url = extractStringUrl(v);
            if (!url || /\.(m3u8|flv|mpd)(\?|$)/i.test(url)) return;
            const codecKind = detectCodecKind('', k, url);
            if (codecKind === 'hevc' && !isCodecSupported('video/mp4', 'hev1.1.6.L93.B0')) return;
            const tierHeight = inferResolutionHeight(k, 0, 0, 0);
            rawStreams.push({
              url,
              tierHeight,
              label: formatTierLabel(tierHeight, k),
              codecKind,
              bitrate: 0,
              isDefaultStream: false,
              order: 100 + idx,
            });
          });
        }

        for (let idx = 0; idx < DIRECT_MEDIA_FIELDS.length; idx++) {
          const [field, fallbackH, isDef] = DIRECT_MEDIA_FIELDS[idx];
          const url = extractStringUrl(info?.[field]);
          if (!url || /\.(m3u8|flv|mpd)(\?|$)/i.test(url)) continue;
          const tierHeight = inferResolutionHeight(field, 0, 0, fallbackH);
          rawStreams.push({
            url,
            tierHeight,
            label: formatTierLabel(tierHeight, field),
            codecKind: detectCodecKind('', field, url),
            bitrate: 0,
            isDefaultStream: isDef,
            order: 200 + idx,
          });
        }
      }

      if (!poster) {
        poster = extractStringUrl(instance?.proxy?.thumbnail || instance?.setupState?.thumbnail || instance?.ctx?.thumbnail);
      }

      let desc;
      if (isLive || !rawStreams.length) {
        desc = { isLive, tiers: [], poster, aspect: aspect || (16 / 9), key: mediaKey, objectId, pageUrl };
      } else {
        // 按清晰度档位聚合：同一清晰度下优先 H.264 (avc) 以保证全平台硬解无黑屏，其余兼容流作为错误自动降级备选
        const tierMap = new Map();
        const seenUrls = new Set();
        for (let i = 0; i < rawStreams.length; i++) {
          const stream = rawStreams[i];
          const tierKey = stream.tierHeight > 0 ? `h:${stream.tierHeight}` : `l:${stream.label}`;
          let group = tierMap.get(tierKey);
          if (!group) {
            group = {
              id: tierKey,
              tierHeight: stream.tierHeight,
              label: stream.label,
              hasDefaultFlag: false,
              candidates: [],
            };
            tierMap.set(tierKey, group);
          }
          if (stream.isDefaultStream) group.hasDefaultFlag = true;
          const urlKey = `${tierKey}|${stream.url}`;
          if (!seenUrls.has(urlKey)) {
            seenUrls.add(urlKey);
            group.candidates.push(stream);
          }
        }

        const tiers = [...tierMap.values()].map(group => {
          group.candidates.sort((a, b) => {
            const aAvc = a.codecKind === 'avc' ? 0 : 1;
            const bAvc = b.codecKind === 'avc' ? 0 : 1;
            if (aAvc !== bAvc) return aAvc - bAvc;
            if (b.bitrate !== a.bitrate) return b.bitrate - a.bitrate;
            return a.order - b.order;
          });
          return {
            id: group.id,
            tierHeight: group.tierHeight,
            label: group.label,
            hasDefaultFlag: group.hasDefaultFlag,
            url: group.candidates[0].url,
            backupUrls: group.candidates.slice(1).map(c => c.url),
          };
        });

        // 按分辨率从高到低排序（未知分辨率的“默认”档排在末尾）
        tiers.sort((a, b) => {
          if (b.tierHeight !== a.tierHeight) return b.tierHeight - a.tierHeight;
          return 0;
        });

        if (!mediaKey) mediaKey = tiers[0].url.split('?')[0];
        desc = {
          isLive: false,
          tiers,
          poster,
          aspect: aspect > 0.25 && aspect < 4.5 ? aspect : (16 / 9),
          key: mediaKey,
          objectId,
          pageUrl,
        };
      }

      if (singlePrimary) mediaDescriptorCache.set(singlePrimary, desc);
      return desc;
    };

    const pickTierByPreference = (tiers, preference) => {
      if (!tiers?.length) return null;
      if (preference === 'best') return tiers[0];
      if (preference === 'auto') {
        return tiers.find(t => t.hasDefaultFlag) ||
          tiers.find(t => t.tierHeight > 0 && t.tierHeight <= 720) ||
          tiers[tiers.length - 1];
      }
      const targetH = Number(preference);
      if (Number.isFinite(targetH) && targetH > 0) {
        const rankedWithHeight = tiers.filter(t => t.tierHeight > 0);
        if (rankedWithHeight.length) {
          // 优先取 <= 目标分辨率中的最高档（例如选 720P 时选 720P，无 720P 则选 480P），若均高于目标则取最低高分档
          const notExceeding = rankedWithHeight.find(t => t.tierHeight <= targetH + 40);
          if (notExceeding) return notExceeding;
          return rankedWithHeight[rankedWithHeight.length - 1];
        }
      }
      return tiers[0];
    };

    // 全局音量状态与持久化节流
    let persistTimer = null;
    const schedulePersistVolume = (volPct, muted) => {
      clearTimeout(persistTimer);
      persistTimer = setTimeout(() => {
        persistPageConfigBatch({
          'enhance::videoVolume': volPct,
          'enhance::videoMuted': Boolean(muted),
        });
      }, 150);
    };

    const applyConfiguredVolumeToVideo = video => {
      if (!video) return;
      const volPct = getConfigNumber('enhance::videoVolume', 0, 100);
      const shouldMute = getConfigBoolean('enhance::videoVolumeRemember') ? getConfigBoolean('enhance::videoMuted') : false;
      const targetVol = Math.min(1, Math.max(0, volPct / 100));
      video.__yawfApplyingVolume = true;
      try {
        if (Math.abs(video.volume - targetVol) > 0.005) video.volume = targetVol;
        if (video.muted !== shouldMute) video.muted = shouldMute;
      } catch { /* ignore */ } finally {
        setTimeout(() => { video.__yawfApplyingVolume = false; }, 0);
      }
    };

    const mountedVideos = new Set();
    const activePlayingVideos = new Set();
    let openQualityCtrl = null;

    const pauseOtherVideosOnPage = activeVideo => {
      activePlayingVideos.forEach(v => {
        if (v !== activeVideo && !v.paused) {
          try { v.pause(); } catch { /* ignore */ }
        }
      });
    };

    // 视频脱离可视区域自动暂停（兼容顶栏遮挡、内层滚动容器、虚拟列表回收与 SPA 路由切换，跳过画中画与全屏状态）
    const isInProtectedPlaybackMode = video => {
      if (!video) return false;
      if (document.pictureInPictureElement === video) return true;
      if (video.webkitPresentationMode === 'picture-in-picture') return true;
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl && (fsEl === video || fsEl.contains?.(video))) return true;
      return false;
    };

    // 顶栏高度仅在初始化与 resize 时测量并同步给 IntersectionObserver rootMargin，滚动帧零样式查询
    let cachedTopNavEl = null;
    let cachedTopNavBottom = -1;
    const measureTopNavbarObstruction = () => {
      if (!cachedTopNavEl || !cachedTopNavEl.isConnected) {
        cachedTopNavEl = document.querySelector('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header');
      }
      if (!cachedTopNavEl || typeof cachedTopNavEl.getBoundingClientRect !== 'function') {
        cachedTopNavBottom = 0;
        return 0;
      }
      const style = window.getComputedStyle?.(cachedTopNavEl);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        cachedTopNavBottom = 0;
        return 0;
      }
      if (style && style.position !== 'fixed' && style.position !== 'sticky') {
        cachedTopNavBottom = 0;
        return 0;
      }
      const rect = cachedTopNavEl.getBoundingClientRect();
      cachedTopNavBottom = (rect.top <= 4 && rect.bottom > 0 && rect.height <= 120) ? rect.bottom : 0;
      return cachedTopNavBottom;
    };

    const MODAL_COMPONENT_RE = /(?:^|-)(?:modal|layer|dialog|popup|drawer)(?:-|$)|(?:video|detail|reply|media)-?(?:modal|layer|dialog|popup)/i;
    const MODAL_PROVIDER_RE = /(?:^|-)(?:provider|portal-root|container-root)$/i;
    const FEED_LIST_BOUNDARY_RE = /^(?:feed-scroll|recycle-scroller|dynamic-scroller|dynamic-scroller-item|home|profile|main|index|app)$/i;
    const MODAL_CLASS_RE = /(?:^|[\s_-])(?:woo-modal|wbpro-layer|video-?layer|detail-?layer|reply-?modal|media-?modal|video-?modal)(?:$|[\s_-])/i;
    const MODAL_DOM_SELECTOR = [
      '.woo-modal-wrap',
      '.woo-modal-main',
      '.wbpro-layer',
      '[aria-modal="true"]',
      '[role="dialog"]',
      '[class*="VideoLayer"]',
      '[class*="video-layer"]',
      '[class*="videoLayer"]',
      '[class*="DetailLayer"]',
      '[class*="ReplyModal"]',
      '[class*="VideoModal"]',
    ].join(', ');

    const hasModalAncestorInstance = instance => {
      for (let p = instance?.parent; p; p = p.parent) {
        const pName = p.__yawfPlan ? p.__yawfPlan.name : getComponentName(p.type);
        if (!pName) continue;
        // 碰到信息流列表或顶层页面骨架立即停止，避免向上穿透误命中 woo-dialog-provider 等全局 Provider
        if (FEED_LIST_BOUNDARY_RE.test(pName)) return false;
        if (MODAL_PROVIDER_RE.test(pName)) continue;
        if (MODAL_COMPONENT_RE.test(pName)) return true;
      }
      return false;
    };

    const isFeedListBoundaryElement = el => {
      if (!el || el.nodeType !== 1) return false;
      if (el.tagName === 'MAIN') return true;
      return el.hasAttribute('__yawf_component_feed-scroll__') ||
        el.hasAttribute('__yawf_component_recycle-scroller__') ||
        el.hasAttribute('__yawf_component_dynamic-scroller-item__') ||
        el.hasAttribute('__yawf_component_home__');
    };

    // 两阶段弹层判定：优先纯 DOM 属性/边界早退（信息流卡片零 getComputedStyle），仅对边界外未知浮层兜底探测 fixed
    const isElementInsideModal = (el, instance) => {
      if (el?.dataset?.yawfInModal === '1') return true;
      if (instance && hasModalAncestorInstance(instance)) return true;
      if (!el || el.nodeType !== 1) return false;
      const unknownAncestors = [];
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        if (p.id === 'yawf-video-theater-modal') return true;
        if (p.id === 'yawf-config' || isFeedListBoundaryElement(p)) return false;
        if (p.matches?.(MODAL_DOM_SELECTOR)) return true;
        const cls = typeof p.className === 'string' ? p.className : '';
        if (cls && MODAL_CLASS_RE.test(cls)) return true;
        if (p.tagName !== 'HEADER') unknownAncestors.push(p);
      }
      for (let i = 0; i < unknownAncestors.length; i++) {
        const p = unknownAncestors[i];
        const pos = window.getComputedStyle?.(p)?.position;
        if (pos === 'fixed') {
          const rect = p.getBoundingClientRect?.();
          if (rect && rect.height >= 260 && rect.width >= 300) return true;
        }
      }
      return false;
    };

    const isDedicatedVideoPage = () => /^\/tv\/show\//i.test(location.pathname);

    // 播放开始时一次性缓存内层滚动祖先与弹层归属，避免滚动期间每帧爬 DOM 调 getComputedStyle
    const cacheScrollAncestorsForVideo = (video, wrap) => {
      if (!video) return;
      const target = wrap && wrap.isConnected ? wrap : video;
      video.__yawfInModal = target.dataset?.yawfInModal === '1' || isElementInsideModal(target);
      const scrollBoxes = [];
      if (!video.__yawfInModal) {
        for (let p = target.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
          const oy = window.getComputedStyle?.(p)?.overflowY;
          if (oy === 'auto' || oy === 'scroll' || oy === 'clip' || (oy === 'hidden' && p.scrollHeight > p.clientHeight + 2)) {
            scrollBoxes.push(p);
          }
        }
      }
      video.__yawfScrollAncestors = scrollBoxes;
      if (cachedTopNavBottom < 0) measureTopNavbarObstruction();
    };

    const isVideoOutOfViewport = (video, containerEl) => {
      if (!video || !video.isConnected) return true;
      const target = containerEl && containerEl.isConnected ? containerEl : video;
      // 弹层内视频为固定浮层大屏，滚动右侧评论区或遮罩下方列表时不应被误判为滚出视野（仅隐藏/卸载时暂停）
      const inModal = target.dataset?.yawfInModal === '1' || video.__yawfInModal === true;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return true;
      if (inModal) return false;

      const topBound = cachedTopNavBottom >= 0 ? cachedTopNavBottom : measureTopNavbarObstruction();
      const vh = window.innerHeight || document.documentElement?.clientHeight || 0;
      const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
      if (rect.bottom <= topBound + 2) return true;
      if (vh > 0 && rect.top >= vh - 2) return true;
      if (rect.right <= 0 || (vw > 0 && rect.left >= vw)) return true;

      // 检查已缓存的内层可滚动父容器（零 getComputedStyle）
      const scrollBoxes = video.__yawfScrollAncestors;
      if (scrollBoxes && scrollBoxes.length) {
        for (let i = 0; i < scrollBoxes.length; i++) {
          const p = scrollBoxes[i];
          if (!p.isConnected) continue;
          const pRect = p.getBoundingClientRect();
          if (pRect.height > 0 && (rect.bottom <= pRect.top + 2 || rect.top >= pRect.bottom - 2)) {
            return true;
          }
        }
      }
      return false;
    };

    const pauseVideoIfOutOfView = (video, containerEl) => {
      if (!video || video.paused || video.ended) {
        activePlayingVideos.delete(video);
        return;
      }
      if (!getConfigBoolean('enhance::videoPauseOutOfView')) return;
      if (isInProtectedPlaybackMode(video)) return;
      const box = containerEl || video.__yawfWrap || video.closest?.('.yawf-native-video-wrap') || video;
      if (isVideoOutOfViewport(video, box)) {
        log('视频已滚出当前可视区域，自动暂停播放');
        try { video.pause(); } catch { /* ignore */ }
        activePlayingVideos.delete(video);
      }
    };

    const checkAllPlayingVideosInViewport = () => {
      outOfViewRafPending = false;
      if (!activePlayingVideos.size || !getConfigBoolean('enhance::videoPauseOutOfView')) return;
      [...activePlayingVideos].forEach(video => {
        pauseVideoIfOutOfView(video);
      });
    };

    let outOfViewRafPending = false;
    const scheduleOutOfViewCheck = () => {
      if (outOfViewRafPending || !activePlayingVideos.size || !getConfigBoolean('enhance::videoPauseOutOfView')) return;
      outOfViewRafPending = true;
      requestAnimationFrame(checkAllPlayingVideosInViewport);
    };

    let viewportObserver = null;
    const createViewportObserver = topNavH => {
      if (typeof IntersectionObserver !== 'function') return null;
      return new IntersectionObserver(entries => {
        if (!getConfigBoolean('enhance::videoPauseOutOfView')) return;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const wrapEl = entry.target;
          const video = wrapEl.__yawfVideo || (wrapEl.tagName?.toLowerCase() === 'video' ? wrapEl : wrapEl.querySelector?.('video'));
          if (!video || video.paused) continue;
          if (!entry.isIntersecting) {
            pauseVideoIfOutOfView(video, wrapEl);
          }
        }
      }, { rootMargin: `${-Math.max(0, Math.round(topNavH))}px 0px 0px 0px`, threshold: 0 });
    };
    viewportObserver = createViewportObserver(0);
    const rebuildViewportObserver = () => {
      if (typeof IntersectionObserver !== 'function') return;
      const topNavH = measureTopNavbarObstruction();
      if (viewportObserver) viewportObserver.disconnect();
      viewportObserver = createViewportObserver(topNavH);
      if (viewportObserver) {
        mountedVideos.forEach(v => {
          if (v.__yawfWrap?.isConnected) viewportObserver.observe(v.__yawfWrap);
        });
      }
    };

    // 全局捕获页面内所有 video 的播放与停止状态（常规顶层滚动交由 C++ IntersectionObserver，仅存在内层滚动容器或无 IO 时才调度 rAF）
    document.addEventListener('play', ev => {
      if (ev.target instanceof HTMLVideoElement) {
        const video = ev.target;
        cacheScrollAncestorsForVideo(video, video.__yawfWrap || video.closest?.('.yawf-native-video-wrap'));
        if (viewportObserver && !video.__yawfWrap) {
          viewportObserver.observe(video);
        }
        activePlayingVideos.add(video);
      }
    }, true);
    ['pause', 'ended', 'emptied'].forEach(evtName => {
      document.addEventListener(evtName, ev => {
        if (ev.target instanceof HTMLVideoElement) {
          activePlayingVideos.delete(ev.target);
        }
      }, true);
    });
    window.addEventListener('scroll', () => {
      if (outOfViewRafPending || !activePlayingVideos.size || !getConfigBoolean('enhance::videoPauseOutOfView')) return;
      let needsManualCheck = !viewportObserver;
      if (!needsManualCheck) {
        for (const v of activePlayingVideos) {
          if (v.__yawfScrollAncestors?.length) {
            needsManualCheck = true;
            break;
          }
        }
      }
      if (needsManualCheck) scheduleOutOfViewCheck();
    }, { passive: true, capture: true });
    window.addEventListener('resize', () => {
      cachedTopNavBottom = -1;
      rebuildViewportObserver();
      scheduleOutOfViewCheck();
    }, { passive: true });
    appReady.then(app => {
      rebuildViewportObserver();
      const router = app?.config?.globalProperties?.$router;
      if (router && typeof router.afterEach === 'function') {
        router.afterEach(() => {
          scheduleOutOfViewCheck();
          setTimeout(checkAllPlayingVideosInViewport, 60);
        });
      }
    });

    // 展开大屏视频详情弹层（左大屏原生 <video> + 右侧微博正文与实时评论区，支持双向进度/清晰度同步）
    const EXPAND_ICON_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4.2 4.2M2.5 13.5l4.2-4.2"/></svg>';
    let pendingHandoff = null;
    let activeTheaterCloseFn = null;

    const getUrlPathWithoutQuery = url => (typeof url === 'string' ? url.split('?')[0] : '');

    const resolveOuterFeedRecord = instance => {
      const origin = instance?.props?.originContent || instance?.proxy?.originContent || instance?.setupState?.originContent;
      const direct = instance?.props?.content || instance?.proxy?.content || instance?.setupState?.content;
      if (origin && typeof origin === 'object' && origin.retweeted_status) return origin;
      let ancestorWrapper = null;
      let firstAncestor = null;
      const feedKeys = ['data', 'mblog', 'feed', 'item', 'detail', 'status', 'info'];
      for (let cur = instance?.parent; cur; cur = cur.parent) {
        const curName = getComponentName(cur.type);
        const sources = [cur.props, cur.proxy?.$props, cur.setupState, cur.data];
        for (const src of sources) {
          if (!src || typeof src !== 'object') continue;
          for (const k of feedKeys) {
            try {
              const cand = src[k];
              if (!isFeedLikeObject(cand)) continue;
              if (!firstAncestor) firstAncestor = cand;
              if (cand.retweeted_status && (!direct || cand.retweeted_status === direct || String(cand.retweeted_status.mid || cand.retweeted_status.idstr || '') === String(direct.mid || direct.idstr || ''))) {
                ancestorWrapper = cand;
              }
            } catch { /* ignore */ }
          }
        }
        if (ancestorWrapper || curName === 'feed' || (curName && FEED_LIST_BOUNDARY_RE.test(curName))) break;
      }
      if (ancestorWrapper) return ancestorWrapper;
      if (origin && typeof origin === 'object' && isFeedLikeObject(origin)) return origin;
      if (direct && typeof direct === 'object') return direct;
      return firstAncestor || findAncestorFeedData(instance);
    };

    const resolveTargetFeedRecord = (instance, media) => {
      const feedData = resolveOuterFeedRecord(instance);
      if (!feedData) return null;
      const ret = feedData.retweeted_status;
      if (ret && typeof ret === 'object') {
        const retObjId = String(ret.page_info?.object_id || '');
        const matchRet = Boolean(
          (media?.objectId && retObjId && media.objectId === retObjId) ||
          (media?.key && retObjId && media.key === retObjId) ||
          (!feedData.page_info?.media_info && ret.page_info?.media_info)
        );
        if (matchRet) return ret;
      }
      return feedData;
    };

    const extractFeedId = (instance, media) => {
      const feed = resolveTargetFeedRecord(instance, media);
      if (!feed) return '';
      return String(feed.mid || feed.idstr || feed.id || '');
    };

    const matchesPendingHandoff = (handoff, media, instance, hostEl) => {
      if (!handoff || Date.now() > handoff.expiresAt) return false;
      if (hostEl && handoff.sourceHostEl === hostEl) return false;
      if (handoff.mediaKey && media?.key && handoff.mediaKey === media.key) return true;
      if (handoff.objectId && media?.objectId && handoff.objectId === media.objectId) return true;
      const feedId = extractFeedId(instance, media);
      if (handoff.feedId && feedId && handoff.feedId === feedId) return true;
      if (handoff.tierUrlPath && Array.isArray(media?.tiers)) {
        if (media.tiers.some(t => getUrlPathWithoutQuery(t.url) === handoff.tierUrlPath)) return true;
      }
      return false;
    };

    const getCookieValue = name => {
      try {
        const parts = (document.cookie || '').split(';');
        for (const p of parts) {
          const idx = p.indexOf('=');
          if (idx === -1) continue;
          if (p.slice(0, idx).trim() === name) return decodeURIComponent(p.slice(idx + 1).trim());
        }
      } catch { /* ignore */ }
      return '';
    };

    const fetchWeiboAjaxJson = async url => {
      const headers = {
        Accept: 'application/json, text/plain, */*',
        'X-Requested-With': 'XMLHttpRequest',
      };
      const xsrf = getCookieValue('XSRF-TOKEN');
      if (xsrf) headers['X-XSRF-TOKEN'] = xsrf;
      const resp = await fetch(url, { credentials: 'same-origin', headers });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    };

    const postWeiboAjaxForm = async (url, params) => {
      const headers = {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      };
      const xsrf = getCookieValue('XSRF-TOKEN');
      if (xsrf) headers['X-XSRF-TOKEN'] = xsrf;
      const body = new URLSearchParams();
      Object.entries(params || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null) body.append(k, String(v));
      });
      const resp = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: body.toString(),
      });
      const text = await resp.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
      if (!resp.ok) {
        const msg = json?.message || json?.msg || json?.data?.message || `HTTP ${resp.status}`;
        const err = new Error(msg);
        err.status = resp.status;
        err.payload = json;
        throw err;
      }
      return json || {};
    };

    const extractWeiboApiError = (res, fallbackMsg) => {
      if (res && Number(res.ok) === -100) return '请先登录微博账号后再操作';
      const errCode = Number(res?.error_code || res?.errno || 0);
      if (errCode === 20062 || errCode === 20067) return '微博触发安全验证，请前往原微博页完成验证后重试';
      const msg = res?.message || res?.msg || res?.data?.message || res?.error || '';
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
      return fallbackMsg || '操作失败，请稍后重试';
    };

    const LIKE_OUTLINE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3zm0 0 3.6-6.2A1.8 1.8 0 0 1 14 4.7V9h4.6a2 2 0 0 1 1.94 2.48l-1.5 6.5A2 2 0 0 1 17.1 20H7"/></svg>';
    const LIKE_FILLED_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 10.5A1.5 1.5 0 0 1 4.5 9H7v11H4.5A1.5 1.5 0 0 1 3 18.5v-8zM9 9.5l3.2-5.64A2 2 0 0 1 16 4.86V8.5h3.55a2.2 2.2 0 0 1 2.14 2.7l-1.55 6.6A2.2 2.2 0 0 1 18 19.5H9v-10z"/></svg>';
    const REPLY_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';

    let cachedCurrentYear = new Date().getFullYear();
    let cachedYearStamp = Date.now();
    const pad2 = n => (n < 10 ? '0' + n : String(n));
    const formatWeiboDateTime = raw => {
      if (!raw) return '';
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return String(raw);
      const nowMs = Date.now();
      if (nowMs - cachedYearStamp > 60000) {
        cachedCurrentYear = new Date(nowMs).getFullYear();
        cachedYearStamp = nowMs;
      }
      const yr = d.getFullYear();
      const datePart = yr === cachedCurrentYear
        ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
        : `${yr}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      return `${datePart} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    };

    const formatWeiboCount = n => {
      const num = Number(n || 0);
      if (!Number.isFinite(num) || num <= 0) return '0';
      if (num >= 10000) return `${(num / 10000).toFixed(1).replace(/\.0$/, '')}万`;
      return String(Math.floor(num));
    };

    const stripWeiboRegionPrefix = raw => {
      if (!raw) return '';
      return String(raw).replace(/<[^>]+>/g, '').replace(/^\s*(?:来自|发布于)\s*/, '').trim();
    };

    const stripZeroWidth = text => String(text || '').replace(/[\u200B-\u200D\uFEFF]+$/g, '');

    // 复用单例惰性 <template> 解析富文本（零 DOMParser HTMLDocument 分配，且不执行脚本、不预加载图片）
    const sharedRichTemplate = document.createElement('template');
    const appendSafeWeiboRichText = (container, htmlText, rawText) => {
      container.textContent = '';
      const rawHtml = typeof htmlText === 'string' && htmlText.trim() ? htmlText : '';
      if (!rawHtml) {
        container.textContent = stripZeroWidth(rawText || '');
        return;
      }
      // 纯文本快路径：无 HTML 标签与实体时直接赋值，零解析开销
      if (!rawHtml.includes('<') && !rawHtml.includes('&')) {
        container.textContent = stripZeroWidth(rawHtml);
        return;
      }
      try {
        sharedRichTemplate.innerHTML = rawHtml;
        const walkNode = (node, target) => {
          if (node.nodeType === 3) {
            const val = stripZeroWidth(node.nodeValue || '');
            if (val) target.appendChild(document.createTextNode(val));
            return;
          }
          if (node.nodeType !== 1) return;
          const tag = node.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') return;
          if (tag === 'br') {
            target.appendChild(document.createElement('br'));
            return;
          }
          if (tag === 'img') {
            const src = normalizeMediaUrl(node.getAttribute('src') || '');
            const alt = node.getAttribute('alt') || node.getAttribute('title') || '';
            if (src && /(?:sinaimg\.cn|sinajs\.cn|weibo\.com)/i.test(src)) {
              const img = document.createElement('img');
              img.className = 'yawf-theater-emoji';
              img.src = src;
              img.alt = alt;
              if (alt) img.title = alt;
              target.appendChild(img);
            } else if (alt) {
              target.appendChild(document.createTextNode(alt));
            }
            return;
          }
          if (tag === 'a') {
            const rawHref = (node.getAttribute('href') || '').trim();
            const normalizedHref = /^\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(rawHref)
              ? `https:${rawHref}`
              : rawHref;
            const isSafeHref = /^(https?:\/\/|\/(?!\/))/i.test(normalizedHref);
            if (isSafeHref) {
              const a = document.createElement('a');
              a.href = normalizedHref;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              for (let ch = node.firstChild; ch; ch = ch.nextSibling) walkNode(ch, a);
              if (a.childNodes.length) target.appendChild(a);
              return;
            }
          }
          for (let ch = node.firstChild; ch; ch = ch.nextSibling) walkNode(ch, target);
        };
        for (let ch = sharedRichTemplate.content.firstChild; ch; ch = ch.nextSibling) {
          walkNode(ch, container);
        }
        sharedRichTemplate.innerHTML = '';
      } catch {
        container.textContent = stripZeroWidth(rawText || rawHtml.replace(/<[^>]+>/g, ''));
      }
    };

    const buildPostDetailUrl = feed => {
      const uid = String(feed?.user?.idstr || feed?.user?.id || '').trim();
      const mblogid = String(feed?.mblogid || feed?.bid || '').trim();
      if (uid && mblogid) return `https://weibo.com/${encodeURIComponent(uid)}/${encodeURIComponent(mblogid)}`;
      const mid = String(feed?.mid || feed?.idstr || feed?.id || '').trim();
      if (mid) return `https://weibo.com/detail/${encodeURIComponent(mid)}`;
      return '';
    };

    const buildTvShowUrl = (feed, media, currentSec = 0) => {
      const fid = String(media?.objectId || feed?.page_info?.object_id || '').trim();
      const mid = String(feed?.mid || feed?.idstr || feed?.id || '').trim();
      if (!/^\d+:[A-Za-z0-9_-]+$/.test(fid)) return '';
      const params = [];
      if (mid) params.push(`mid=${encodeURIComponent(mid)}`);
      const sec = Number.isFinite(currentSec) && currentSec >= 1 ? Math.floor(currentSec) : 0;
      if (sec > 0) params.push(`time=${sec}`);
      return `https://weibo.com/tv/show/${fid}${params.length ? `?${params.join('&')}` : ''}`;
    };

    const closeActiveTheaterModal = () => {
      if (typeof activeTheaterCloseFn === 'function') {
        const fn = activeTheaterCloseFn;
        activeTheaterCloseFn = null;
        fn();
      }
    };

    window.addEventListener('popstate', () => closeActiveTheaterModal());
    appReady.then(app => {
      const router = app?.config?.globalProperties?.$router;
      if (router && typeof router.afterEach === 'function') {
        router.afterEach(() => {
          closeActiveTheaterModal();
        });
      }
    });

    const openTheaterVideoModal = (instance, hostEl, media, handoff) => {
      ensureTheaterStyle();
      closeActiveTheaterModal();

      const outerFeed = resolveOuterFeedRecord(instance);
      const videoFeed = resolveTargetFeedRecord(instance, media) || outerFeed;
      const primaryFeed = outerFeed || videoFeed || {};
      const retweetFeed = outerFeed?.retweeted_status && typeof outerFeed.retweeted_status === 'object'
        ? outerFeed.retweeted_status
        : null;

      const backdrop = document.createElement('div');
      backdrop.id = 'yawf-video-theater-modal';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', '视频详情与评论');

      const dialog = document.createElement('div');
      dialog.className = 'yawf-theater-dialog';

      // 左侧大屏原生视频区
      const stage = document.createElement('div');
      stage.className = 'yawf-theater-stage';
      const stageHost = document.createElement('div');
      stageHost.className = 'yawf-theater-video-host';
      stageHost.setAttribute('data-yawf-native-video-host', '1');
      stageHost.setAttribute('data-yawf-in-modal', '1');
      stage.appendChild(stageHost);

      // 右侧微博正文与实时评论区
      const sidebar = document.createElement('aside');
      sidebar.className = 'yawf-theater-sidebar';

      const header = document.createElement('div');
      header.className = 'yawf-theater-header';
      const authorBox = document.createElement('div');
      authorBox.className = 'yawf-theater-author';
      const authorUser = primaryFeed?.user || videoFeed?.user || {};
      const authorUid = String(authorUser.idstr || authorUser.id || '');
      const authorAvatarUrl = normalizeMediaUrl(authorUser.avatar_large || authorUser.avatar_hd || authorUser.profile_image_url || '');
      if (authorAvatarUrl) {
        const avatar = document.createElement('img');
        avatar.className = 'yawf-theater-avatar';
        avatar.src = authorAvatarUrl;
        avatar.alt = authorUser.screen_name || '';
        authorBox.appendChild(avatar);
      }
      const authorMeta = document.createElement('div');
      authorMeta.className = 'yawf-theater-author-meta';
      const authorLink = document.createElement('a');
      authorLink.className = 'yawf-theater-author-name';
      authorLink.textContent = authorUser.screen_name || '微博视频';
      if (authorUid) {
        authorLink.href = `https://weibo.com/u/${encodeURIComponent(authorUid)}`;
        authorLink.target = '_blank';
        authorLink.rel = 'noopener noreferrer';
      }
      const subMeta = document.createElement('div');
      subMeta.className = 'yawf-theater-author-sub';
      const subParts = [
        formatWeiboDateTime(primaryFeed?.created_at),
        stripWeiboRegionPrefix(primaryFeed?.region_name || primaryFeed?.source),
      ].filter(Boolean);
      subMeta.textContent = subParts.join(' · ');
      authorMeta.appendChild(authorLink);
      if (subMeta.textContent) authorMeta.appendChild(subMeta);
      authorBox.appendChild(authorMeta);

      const headerActions = document.createElement('div');
      headerActions.className = 'yawf-theater-header-actions';
      const postDetailHref = buildPostDetailUrl(primaryFeed) || buildPostDetailUrl(videoFeed);
      if (postDetailHref) {
        const postLink = document.createElement('a');
        postLink.className = 'yawf-theater-ext-link';
        postLink.href = postDetailHref;
        postLink.target = '_blank';
        postLink.rel = 'noopener noreferrer';
        postLink.textContent = '原微博';
        headerActions.appendChild(postLink);
      }
      const initialTvHref = buildTvShowUrl(videoFeed, media, handoff?.currentTime || 0);
      if (initialTvHref) {
        const tvLink = document.createElement('a');
        tvLink.className = 'yawf-theater-ext-link';
        tvLink.href = initialTvHref;
        tvLink.target = '_blank';
        tvLink.rel = 'noopener noreferrer';
        tvLink.textContent = '视频页';
        tvLink.addEventListener('click', () => {
          const modalVideoEl = stageHost.querySelector('video');
          const curSec = modalVideoEl && Number.isFinite(modalVideoEl.currentTime) ? modalVideoEl.currentTime : 0;
          const freshUrl = buildTvShowUrl(videoFeed, media, curSec);
          if (freshUrl) tvLink.href = freshUrl;
        });
        headerActions.appendChild(tvLink);
      }
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'yawf-theater-close';
      closeBtn.title = '关闭 (Esc)';
      closeBtn.setAttribute('aria-label', '关闭视频详情');
      closeBtn.textContent = '×';
      headerActions.appendChild(closeBtn);

      header.appendChild(authorBox);
      header.appendChild(headerActions);

      const body = document.createElement('div');
      body.className = 'yawf-theater-body';

      // 正文与转发卡片
      const postSection = document.createElement('div');
      postSection.className = 'yawf-theater-post';
      const postTextEl = document.createElement('div');
      postTextEl.className = 'yawf-theater-text';
      appendSafeWeiboRichText(postTextEl, primaryFeed?.text, primaryFeed?.text_raw);
      postSection.appendChild(postTextEl);

      // 长微博自动补全完整正文
      const hydrateLongText = (targetFeed, targetEl) => {
        const bid = String(targetFeed?.mblogid || targetFeed?.bid || '').trim();
        if (!targetFeed?.isLongText || !bid) return;
        fetchWeiboAjaxJson(`/ajax/statuses/longtext?id=${encodeURIComponent(bid)}`)
          .then(res => {
            const longText = res?.data?.longTextContent;
            if (typeof longText === 'string' && longText.trim() && targetEl.isConnected) {
              appendSafeWeiboRichText(targetEl, '', longText);
            }
          })
          .catch(() => {});
      };
      hydrateLongText(primaryFeed, postTextEl);

      if (retweetFeed) {
        const retBox = document.createElement('div');
        retBox.className = 'yawf-theater-retweet';
        const retUser = retweetFeed.user || {};
        if (retUser.screen_name) {
          const retAuthor = document.createElement('a');
          retAuthor.className = 'yawf-theater-retweet-author';
          retAuthor.textContent = `@${retUser.screen_name}:`;
          const retUid = String(retUser.idstr || retUser.id || '');
          if (retUid) {
            retAuthor.href = `https://weibo.com/u/${encodeURIComponent(retUid)}`;
            retAuthor.target = '_blank';
            retAuthor.rel = 'noopener noreferrer';
          }
          retBox.appendChild(retAuthor);
        }
        const retTextEl = document.createElement('span');
        retTextEl.className = 'yawf-theater-text';
        appendSafeWeiboRichText(retTextEl, retweetFeed.text, retweetFeed.text_raw);
        retBox.appendChild(retTextEl);
        hydrateLongText(retweetFeed, retTextEl);
        postSection.appendChild(retBox);
      }

      // 轻提示气泡（点赞/评论失败或成功反馈，不打断观看）
      let toastTimer = null;
      const toastEl = document.createElement('div');
      toastEl.className = 'yawf-theater-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      const showTheaterToast = (msg, isError = false) => {
        if (!msg || !backdrop.isConnected) return;
        clearTimeout(toastTimer);
        toastEl.textContent = String(msg);
        toastEl.classList.toggle('yawf-error', Boolean(isError));
        toastEl.classList.add('yawf-visible');
        toastTimer = setTimeout(() => {
          toastEl.classList.remove('yawf-visible');
        }, isError ? 3200 : 2200);
      };

      const statsRow = document.createElement('div');
      statsRow.className = 'yawf-theater-stats';
      const statsFeed = primaryFeed;
      const statsRepostEl = document.createElement('span');
      const statsCommentEl = document.createElement('span');
      let statsRepostCount = Math.max(0, Number(statsFeed?.reposts_count || 0) || 0);
      let statsCommentCount = Math.max(0, Number(statsFeed?.comments_count || 0) || 0);
      const syncStatsCounts = () => {
        statsRepostEl.textContent = `转发 ${formatWeiboCount(statsRepostCount)}`;
        statsCommentEl.textContent = `评论 ${formatWeiboCount(statsCommentCount)}`;
      };
      syncStatsCounts();

      const statsLikeBtn = document.createElement('button');
      statsLikeBtn.type = 'button';
      statsLikeBtn.className = 'yawf-theater-stat-like';
      let postLiked = Boolean(statsFeed?.attitudes_status);
      let postLikeCount = Math.max(0, Number(statsFeed?.attitudes_count || 0) || 0);
      let postLikeBusy = false;
      const syncPostLikeUi = () => {
        statsLikeBtn.classList.toggle('yawf-liked', postLiked);
        statsLikeBtn.setAttribute('aria-pressed', postLiked ? 'true' : 'false');
        statsLikeBtn.title = postLiked ? '取消赞' : '给微博点赞';
        statsLikeBtn.innerHTML = `${postLiked ? LIKE_FILLED_SVG : LIKE_OUTLINE_SVG}<span>赞 ${formatWeiboCount(postLikeCount)}</span>`;
      };
      syncPostLikeUi();
      statsLikeBtn.addEventListener('click', async () => {
        const postMid = String(statsFeed?.mid || statsFeed?.idstr || statsFeed?.id || '').trim();
        if (!postMid || postLikeBusy) return;
        postLikeBusy = true;
        const prevLiked = postLiked;
        const prevCount = postLikeCount;
        postLiked = !prevLiked;
        postLikeCount = Math.max(0, prevCount + (postLiked ? 1 : -1));
        syncPostLikeUi();
        try {
          const endpoint = postLiked ? '/ajax/statuses/setLike' : '/ajax/statuses/cancelLike';
          const res = await postWeiboAjaxForm(endpoint, { id: postMid });
          if (!(Number(res?.ok) > 0)) {
            throw new Error(extractWeiboApiError(res, postLiked ? '点赞失败' : '取消赞失败'));
          }
          try {
            statsFeed.attitudes_status = postLiked ? 1 : 0;
            statsFeed.attitudes_count = postLikeCount;
          } catch { /* ignore readonly */ }
        } catch (err) {
          postLiked = prevLiked;
          postLikeCount = prevCount;
          syncPostLikeUi();
          showTheaterToast(err?.message || '点赞操作失败', true);
        } finally {
          postLikeBusy = false;
        }
      });

      statsRow.appendChild(statsRepostEl);
      statsRow.appendChild(statsCommentEl);
      statsRow.appendChild(statsLikeBtn);
      postSection.appendChild(statsRow);
      body.appendChild(postSection);

      // 评论区头部与切换控件
      const hasDistinctRetweet = Boolean(
        retweetFeed &&
        String(retweetFeed.mid || retweetFeed.idstr || '') &&
        String(retweetFeed.mid || retweetFeed.idstr || '') !== String(primaryFeed?.mid || primaryFeed?.idstr || '')
      );
      let activeCommentFeed = hasDistinctRetweet && !(Number(primaryFeed?.comments_count) > 0) && Number(retweetFeed?.comments_count) > 0
        ? retweetFeed
        : primaryFeed;
      let activeFlow = 0; // 0: 按热度, 1: 按时间
      let nextMaxId = 0;
      let requestToken = 0;
      let isLoadingComments = false;
      let activeCommentTotal = Math.max(0, Number(activeCommentFeed?.comments_count || 0) || 0);
      const shownTopCommentIds = new Set();

      const commentsHead = document.createElement('div');
      commentsHead.className = 'yawf-theater-comments-head';
      const commentsTitle = document.createElement('div');
      commentsTitle.className = 'yawf-theater-comments-title';
      const updateCommentsTitle = total => {
        if (total !== undefined && Number.isFinite(Number(total))) {
          activeCommentTotal = Math.max(0, Number(total));
        } else {
          activeCommentTotal = Math.max(0, Number(activeCommentFeed?.comments_count || 0) || 0);
        }
        commentsTitle.textContent = activeCommentTotal > 0 ? `评论 (${formatWeiboCount(activeCommentTotal)})` : '评论';
      };
      updateCommentsTitle();

      const tabsWrap = document.createElement('div');
      tabsWrap.className = 'yawf-theater-tabs';
      const sortTabs = [
        { flow: 0, label: '按热度' },
        { flow: 1, label: '按时间' },
      ];
      const sortTabBtns = sortTabs.map(({ flow, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'yawf-theater-tab' + (flow === activeFlow ? ' yawf-active' : '');
        btn.dataset.flow = String(flow);
        btn.textContent = label;
        btn.addEventListener('click', () => {
          if (activeFlow === flow) return;
          activeFlow = flow;
          sortTabBtns.forEach(b => b.classList.toggle('yawf-active', b.dataset.flow === String(activeFlow)));
          loadComments(true);
        });
        tabsWrap.appendChild(btn);
        return btn;
      });

      if (hasDistinctRetweet) {
        const targetBtn = document.createElement('button');
        targetBtn.type = 'button';
        targetBtn.className = 'yawf-theater-tab';
        const syncTargetLabel = () => {
          targetBtn.textContent = activeCommentFeed === retweetFeed ? '切到当前微博' : '看原微博评论';
        };
        syncTargetLabel();
        targetBtn.addEventListener('click', () => {
          activeCommentFeed = activeCommentFeed === retweetFeed ? primaryFeed : retweetFeed;
          syncTargetLabel();
          updateCommentsTitle();
          clearReplyTarget();
          syncComposerPlaceholder();
          loadComments(true);
        });
        tabsWrap.appendChild(targetBtn);
      }

      commentsHead.appendChild(commentsTitle);
      commentsHead.appendChild(tabsWrap);
      body.appendChild(commentsHead);

      const commentsListEl = document.createElement('div');
      commentsListEl.className = 'yawf-theater-comments-list';
      const statusEl = document.createElement('div');
      statusEl.className = 'yawf-theater-status';
      const loadMoreBtn = document.createElement('button');
      loadMoreBtn.type = 'button';
      loadMoreBtn.className = 'yawf-theater-more-btn';
      loadMoreBtn.textContent = '加载更多评论';
      loadMoreBtn.style.display = 'none';
      loadMoreBtn.addEventListener('click', () => loadComments(false));

      body.appendChild(commentsListEl);
      body.appendChild(statusEl);
      body.appendChild(loadMoreBtn);

      // 底部固定评论 / 回复输入区
      const composer = document.createElement('div');
      composer.className = 'yawf-theater-composer';

      const replyBanner = document.createElement('div');
      replyBanner.className = 'yawf-theater-reply-banner';
      const replyBannerText = document.createElement('div');
      replyBannerText.className = 'yawf-theater-reply-banner-text';
      const replyCancelBtn = document.createElement('button');
      replyCancelBtn.type = 'button';
      replyCancelBtn.className = 'yawf-theater-reply-cancel';
      replyCancelBtn.title = '取消回复 (Esc)';
      replyCancelBtn.setAttribute('aria-label', '取消回复');
      replyCancelBtn.textContent = '×';
      replyBanner.appendChild(replyBannerText);
      replyBanner.appendChild(replyCancelBtn);

      const composerInput = document.createElement('textarea');
      composerInput.className = 'yawf-theater-input';
      composerInput.rows = 2;
      composerInput.maxLength = 1000;
      composerInput.setAttribute('aria-label', '评论输入框');

      const composerBar = document.createElement('div');
      composerBar.className = 'yawf-theater-composer-bar';

      const repostLabel = document.createElement('label');
      repostLabel.className = 'yawf-theater-repost-opt';
      const repostCheck = document.createElement('input');
      repostCheck.type = 'checkbox';
      const repostText = document.createElement('span');
      repostText.textContent = '同时转发';
      repostLabel.appendChild(repostCheck);
      repostLabel.appendChild(repostText);

      const composerRight = document.createElement('div');
      composerRight.className = 'yawf-theater-composer-right';
      const charHint = document.createElement('span');
      charHint.className = 'yawf-theater-char-hint';
      charHint.textContent = 'Ctrl+Enter';
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'yawf-theater-submit-btn';
      submitBtn.textContent = '评论';
      submitBtn.title = '发送评论 (Ctrl+Enter)';
      submitBtn.disabled = true;
      composerRight.appendChild(charHint);
      composerRight.appendChild(submitBtn);

      composerBar.appendChild(repostLabel);
      composerBar.appendChild(composerRight);
      composer.appendChild(replyBanner);
      composer.appendChild(composerInput);
      composer.appendChild(composerBar);

      sidebar.appendChild(header);
      sidebar.appendChild(body);
      sidebar.appendChild(toastEl);
      sidebar.appendChild(composer);
      dialog.appendChild(stage);
      dialog.appendChild(sidebar);
      backdrop.appendChild(dialog);

      let activeReplyTarget = null;
      let isSubmittingComment = false;

      const autoResizeComposerInput = () => {
        composerInput.style.height = 'auto';
        const nextH = Math.min(96, Math.max(44, composerInput.scrollHeight));
        composerInput.style.height = `${nextH}px`;
      };

      const syncComposerPlaceholder = () => {
        if (activeReplyTarget) {
          composerInput.placeholder = `回复 @${activeReplyTarget.targetUserName}…`;
        } else {
          const targetName = activeCommentFeed?.user?.screen_name || '';
          composerInput.placeholder = targetName ? `评论 @${targetName}…` : '发布你的评论…';
        }
      };

      const syncComposerSubmitState = () => {
        const hasText = composerInput.value.trim().length > 0;
        submitBtn.disabled = isSubmittingComment || !hasText;
        if (isSubmittingComment) {
          submitBtn.textContent = '发送中…';
        } else {
          submitBtn.textContent = activeReplyTarget ? '回复' : '评论';
        }
      };

      const clearReplyTarget = () => {
        if (activeReplyTarget?.highlightEl) {
          activeReplyTarget.highlightEl.classList.remove('yawf-replying');
        }
        activeReplyTarget = null;
        replyBanner.classList.remove('yawf-visible');
        replyBannerText.textContent = '';
        syncComposerPlaceholder();
        syncComposerSubmitState();
      };

      const setReplyTarget = target => {
        if (!target || !target.targetCommentId) return;
        if (activeReplyTarget?.highlightEl && activeReplyTarget.highlightEl !== target.highlightEl) {
          activeReplyTarget.highlightEl.classList.remove('yawf-replying');
        }
        activeReplyTarget = target;
        if (target.highlightEl) target.highlightEl.classList.add('yawf-replying');
        replyBannerText.textContent = '';
        const prefix = document.createTextNode('回复 ');
        const userSpan = document.createElement('span');
        userSpan.className = 'yawf-theater-reply-banner-user';
        userSpan.textContent = `@${target.targetUserName}`;
        replyBannerText.appendChild(prefix);
        replyBannerText.appendChild(userSpan);
        if (target.snippet) {
          replyBannerText.appendChild(document.createTextNode(`：${target.snippet}`));
        }
        replyBanner.classList.add('yawf-visible');
        syncComposerPlaceholder();
        syncComposerSubmitState();
        try { composerInput.focus({ preventScroll: true }); } catch { composerInput.focus(); }
      };

      replyCancelBtn.addEventListener('click', () => {
        clearReplyTarget();
        try { composerInput.focus({ preventScroll: true }); } catch { /* ignore */ }
      });
      composerInput.addEventListener('input', () => {
        autoResizeComposerInput();
        syncComposerSubmitState();
      });
      composerInput.addEventListener('keydown', ev => {
        if (!ev.isComposing && (ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          ev.preventDefault();
          submitCommentOrReply();
        }
      });
      syncComposerPlaceholder();

      const buildFallbackUser = () => {
        const u = window.$CONFIG?.user || $CONFIG?.user || {};
        return {
          idstr: String(u.idstr || activeProfileId || ''),
          screen_name: u.screen_name || '我',
          avatar_large: u.avatar_large || u.profile_image_url || '',
          profile_image_url: u.profile_image_url || u.avatar_large || '',
        };
      };

      const extractPlainSnippet = (htmlText, rawText) => {
        const raw = stripZeroWidth(rawText || String(htmlText || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        return raw.length > 26 ? raw.slice(0, 26) + '…' : raw;
      };

      // 一级评论与楼中楼二级回复共用的点赞按钮（POST /ajax/statuses/updateLike & destroyLike）
      const createCommentLikeButton = commentObj => {
        const commentId = String(commentObj?.idstr || commentObj?.id || '').trim();
        let liked = Boolean(commentObj?.liked);
        let likeCount = Math.max(0, Number(commentObj?.like_counts ?? commentObj?.like_count ?? 0) || 0);
        let busy = false;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'yawf-theater-act-btn yawf-theater-like-btn';
        if (!commentId) btn.disabled = true;

        const syncUi = () => {
          btn.classList.toggle('yawf-liked', liked);
          btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
          btn.title = liked ? '取消赞' : '点赞';
          btn.setAttribute('aria-label', liked ? '取消赞' : '给评论点赞');
          const countHtml = likeCount > 0 ? `<span>${formatWeiboCount(likeCount)}</span>` : '';
          btn.innerHTML = `${liked ? LIKE_FILLED_SVG : LIKE_OUTLINE_SVG}${countHtml}`;
        };
        syncUi();

        btn.addEventListener('click', async ev => {
          ev.stopPropagation();
          if (!commentId || busy) return;
          busy = true;
          const prevLiked = liked;
          const prevCount = likeCount;
          liked = !prevLiked;
          likeCount = Math.max(0, prevCount + (liked ? 1 : -1));
          syncUi();
          try {
            const endpoint = liked ? '/ajax/statuses/updateLike' : '/ajax/statuses/destroyLike';
            const res = await postWeiboAjaxForm(endpoint, {
              object_id: commentId,
              object_type: 'comment',
            });
            if (!(Number(res?.ok) > 0)) {
              throw new Error(extractWeiboApiError(res, liked ? '点赞失败' : '取消赞失败'));
            }
            if (commentObj && typeof commentObj === 'object') {
              try {
                commentObj.liked = liked;
                commentObj.like_counts = likeCount;
              } catch { /* ignore readonly */ }
            }
          } catch (err) {
            liked = prevLiked;
            likeCount = prevCount;
            syncUi();
            showTheaterToast(err?.message || '点赞操作失败', true);
          } finally {
            busy = false;
          }
        });
        return btn;
      };

      const renderSubCommentRow = (sub, rootCommentCtx) => {
        const row = document.createElement('div');
        row.className = 'yawf-theater-subitem';
        const subUser = sub?.user || {};
        const subId = String(sub?.idstr || sub?.id || '').trim();
        const subUserName = subUser.screen_name || '用户';

        const contentLine = document.createElement('div');
        const userEl = document.createElement('a');
        userEl.className = 'yawf-theater-comment-user';
        userEl.textContent = `${subUserName}:`;
        const subUid = String(subUser.idstr || subUser.id || '');
        if (subUid) {
          userEl.href = `https://weibo.com/u/${encodeURIComponent(subUid)}`;
          userEl.target = '_blank';
          userEl.rel = 'noopener noreferrer';
        }
        const textSpan = document.createElement('span');
        appendSafeWeiboRichText(textSpan, sub?.text, sub?.text_raw);
        contentLine.appendChild(userEl);
        contentLine.appendChild(textSpan);
        row.appendChild(contentLine);

        // 楼中楼自带配图（仅取自身 pic 字段，避免父评论 url_struct 泄漏）
        const subPicUrl = normalizeMediaUrl(sub?.pic?.large?.url || sub?.pic?.url || sub?.pic?.geo?.url || '');
        if (subPicUrl) {
          const picLink = document.createElement('a');
          picLink.href = subPicUrl;
          picLink.target = '_blank';
          picLink.rel = 'noopener noreferrer';
          const picImg = document.createElement('img');
          picImg.className = 'yawf-theater-comment-pic';
          picImg.src = subPicUrl;
          picImg.loading = 'lazy';
          picImg.alt = '回复配图';
          picLink.appendChild(picImg);
          row.appendChild(picLink);
        }

        const subMeta = document.createElement('div');
        subMeta.className = 'yawf-theater-submeta';
        const leftMeta = document.createElement('span');
        const subRegion = stripWeiboRegionPrefix(sub?.source || sub?.region_name);
        leftMeta.textContent = [formatWeiboDateTime(sub?.created_at), subRegion].filter(Boolean).join(' · ');

        const actions = document.createElement('span');
        actions.className = 'yawf-theater-comment-actions';
        if (subId && rootCommentCtx) {
          const replyBtn = document.createElement('button');
          replyBtn.type = 'button';
          replyBtn.className = 'yawf-theater-act-btn';
          replyBtn.title = `回复 @${subUserName}`;
          replyBtn.textContent = '回复';
          replyBtn.addEventListener('click', ev => {
            ev.stopPropagation();
            setReplyTarget({
              rootCommentId: rootCommentCtx.rootCommentId,
              targetCommentId: subId,
              targetUserName: subUserName,
              isSubReply: true,
              snippet: extractPlainSnippet(sub?.text, sub?.text_raw),
              highlightEl: row,
              appendReply: rootCommentCtx.appendOwnReply,
            });
          });
          actions.appendChild(replyBtn);
        }
        actions.appendChild(createCommentLikeButton(sub));
        subMeta.appendChild(leftMeta);
        subMeta.appendChild(actions);
        row.appendChild(subMeta);
        return row;
      };

      const renderCommentItem = item => {
        const row = document.createElement('div');
        row.className = 'yawf-theater-comment-item';
        const commentId = String(item?.idstr || item?.id || '').trim();
        const user = item?.user || {};
        const userName = user.screen_name || '微博用户';
        const uid = String(user.idstr || user.id || '');
        const avatarUrl = normalizeMediaUrl(user.avatar_large || user.profile_image_url || '');
        if (avatarUrl) {
          const av = document.createElement('img');
          av.className = 'yawf-theater-comment-avatar';
          av.src = avatarUrl;
          av.alt = userName;
          av.loading = 'lazy';
          row.appendChild(av);
        }

        const main = document.createElement('div');
        main.className = 'yawf-theater-comment-main';

        const cBody = document.createElement('div');
        cBody.className = 'yawf-theater-comment-body';
        const userLink = document.createElement('a');
        userLink.className = 'yawf-theater-comment-user';
        userLink.textContent = `${userName}:`;
        if (uid) {
          userLink.href = `https://weibo.com/u/${encodeURIComponent(uid)}`;
          userLink.target = '_blank';
          userLink.rel = 'noopener noreferrer';
        }
        const contentSpan = document.createElement('span');
        appendSafeWeiboRichText(contentSpan, item?.text, item?.text_raw);
        cBody.appendChild(userLink);
        cBody.appendChild(contentSpan);
        main.appendChild(cBody);

        // 评论附带图片缩略图
        const picUrl = normalizeMediaUrl(item?.pic?.large?.url || item?.pic?.url || item?.pic?.geo?.url || '');
        if (picUrl) {
          const picLink = document.createElement('a');
          picLink.href = picUrl;
          picLink.target = '_blank';
          picLink.rel = 'noopener noreferrer';
          const picImg = document.createElement('img');
          picImg.className = 'yawf-theater-comment-pic';
          picImg.src = picUrl;
          picImg.loading = 'lazy';
          picImg.alt = '评论配图';
          picLink.appendChild(picImg);
          main.appendChild(picLink);
        }

        // 二级回复容器控制器：支持分页加载、收起回复、零请求二次展开，以及用户回复后即时插入
        const previewSubs = Array.isArray(item?.comments) ? item.comments : [];
        let totalSubs = Math.max(Number(item?.total_number || 0) || 0, previewSubs.length);
        const shownSubIds = new Set();
        let subBox = null;
        let previewWrap = null;
        let extraWrap = null;
        let subActionsEl = null;
        let subMoreBtn = null;
        let subCollapseBtn = null;
        let subNoteEl = null;
        let subMaxId = 0;
        let isExpanded = false;
        let hasLoadedOnce = false;
        let hasMoreSubs = Boolean(commentId && totalSubs > previewSubs.length);
        let isSubLoading = false;

        const rootCommentCtx = {
          rootCommentId: commentId,
          appendOwnReply: null,
        };

        const syncSubActionButtons = () => {
          if (!subActionsEl) return;
          const extraCount = extraWrap ? extraWrap.children.length : 0;
          const totalDisplay = Math.max(totalSubs, shownSubIds.size);

          if (subMoreBtn) {
            if (!hasLoadedOnce) {
              subMoreBtn.style.display = hasMoreSubs ? '' : 'none';
              if (hasMoreSubs) {
                const initTotal = Number(item?.total_number || 0) || 0;
                subMoreBtn.textContent = (item?.more_info?.text && totalDisplay === initTotal)
                  ? item.more_info.text
                  : `查看全部 ${formatWeiboCount(totalDisplay)} 条回复`;
              }
            } else if (!isExpanded) {
              // 已收起状态：点击可直接展开已缓存的回复（零冗余请求）
              const canReExpand = extraCount > 0 || hasMoreSubs;
              subMoreBtn.style.display = canReExpand ? '' : 'none';
              if (canReExpand) {
                subMoreBtn.textContent = `展开全部 ${formatWeiboCount(totalDisplay)} 条回复`;
              }
            } else {
              subMoreBtn.style.display = hasMoreSubs ? '' : 'none';
              if (hasMoreSubs) {
                subMoreBtn.textContent = '继续加载回复';
              }
            }
          }

          if (subCollapseBtn) {
            subCollapseBtn.style.display = (isExpanded && extraCount > 0) ? '' : 'none';
          }

          if (subNoteEl) {
            subNoteEl.style.display = (hasLoadedOnce && isExpanded && !hasMoreSubs && extraCount === 0) ? '' : 'none';
          }

          const anyVisible =
            (subMoreBtn && subMoreBtn.style.display !== 'none') ||
            (subCollapseBtn && subCollapseBtn.style.display !== 'none') ||
            (subNoteEl && subNoteEl.style.display !== 'none');
          subActionsEl.style.display = anyVisible ? 'flex' : 'none';
        };

        const ensureSubBox = () => {
          if (subBox) return subBox;
          subBox = document.createElement('div');
          subBox.className = 'yawf-theater-sublist';
          previewWrap = document.createElement('div');
          previewWrap.className = 'yawf-theater-subpreview';
          extraWrap = document.createElement('div');
          extraWrap.className = 'yawf-theater-subextra';
          extraWrap.style.display = 'none';
          subBox.appendChild(previewWrap);
          subBox.appendChild(extraWrap);

          if (commentId) {
            subActionsEl = document.createElement('div');
            subActionsEl.className = 'yawf-theater-subactions';

            subMoreBtn = document.createElement('button');
            subMoreBtn.type = 'button';
            subMoreBtn.className = 'yawf-theater-submore';
            subMoreBtn.addEventListener('click', async () => {
              if (isSubLoading) return;
              // 若已加载并曾收起，先即时重新展开已缓存节点，避免重复网络请求
              if (hasLoadedOnce && !isExpanded) {
                isExpanded = true;
                extraWrap.style.display = '';
                syncSubActionButtons();
                return;
              }
              isSubLoading = true;
              subMoreBtn.disabled = true;
              subMoreBtn.textContent = '加载回复中…';
              try {
                const postUid = String(activeCommentFeed?.user?.idstr || activeCommentFeed?.user?.id || '');
                const subUrl = `/ajax/statuses/buildComments?is_reload=1&id=${encodeURIComponent(commentId)}&is_show_bulletin=2&is_mix=1&fetch_level=1&max_id=${encodeURIComponent(String(subMaxId))}&count=20&uid=${encodeURIComponent(postUid)}&locale=zh-CN`;
                const res = await fetchWeiboAjaxJson(subUrl);
                if (!backdrop.isConnected) return;
                if (res?.total_number !== undefined && Number.isFinite(Number(res.total_number))) {
                  totalSubs = Math.max(totalSubs, Number(res.total_number));
                }
                const list = Array.isArray(res?.data) ? res.data : [];
                let addedCount = 0;
                if (list.length) {
                  const subFrag = document.createDocumentFragment();
                  for (let i = 0; i < list.length; i++) {
                    const s = list[i];
                    const sid = String(s?.idstr || s?.id || '');
                    if (sid && shownSubIds.has(sid)) continue;
                    if (sid) shownSubIds.add(sid);
                    subFrag.appendChild(renderSubCommentRow(s, rootCommentCtx));
                    addedCount += 1;
                  }
                  extraWrap.appendChild(subFrag);
                }
                hasLoadedOnce = true;
                isExpanded = true;
                extraWrap.style.display = '';
                subMaxId = res?.max_id || 0;
                hasMoreSubs = Boolean(subMaxId && String(subMaxId) !== '0' && list.length > 0 && addedCount > 0);
                subMoreBtn.disabled = false;
                syncSubActionButtons();
              } catch {
                subMoreBtn.disabled = false;
                subMoreBtn.textContent = '加载回复失败，点击重试';
              } finally {
                isSubLoading = false;
              }
            });

            subCollapseBtn = document.createElement('button');
            subCollapseBtn.type = 'button';
            subCollapseBtn.className = 'yawf-theater-subcollapse';
            subCollapseBtn.textContent = '收起回复';
            subCollapseBtn.style.display = 'none';
            subCollapseBtn.addEventListener('click', () => {
              isExpanded = false;
              extraWrap.style.display = 'none';
              syncSubActionButtons();
              // 若展开大量回复后滚过父评论顶部，收起后温和滚回父评论位置避免迷失阅读焦点
              try {
                const bodyRect = body.getBoundingClientRect();
                const rowRect = row.getBoundingClientRect();
                if (rowRect.top < bodyRect.top) {
                  row.scrollIntoView({ block: 'nearest' });
                }
              } catch { /* ignore */ }
            });

            subNoteEl = document.createElement('span');
            subNoteEl.className = 'yawf-theater-subnote';
            subNoteEl.textContent = '暂无更多可显示回复';
            subNoteEl.style.display = 'none';

            subActionsEl.appendChild(subMoreBtn);
            subActionsEl.appendChild(subCollapseBtn);
            subActionsEl.appendChild(subNoteEl);
            subBox.appendChild(subActionsEl);
            syncSubActionButtons();
          }

          main.appendChild(subBox);
          return subBox;
        };

        rootCommentCtx.appendOwnReply = newSub => {
          ensureSubBox();
          const sid = String(newSub?.idstr || newSub?.id || '');
          if (sid) shownSubIds.add(sid);
          totalSubs += 1;
          const newRow = renderSubCommentRow(newSub, rootCommentCtx);
          if (isExpanded) {
            extraWrap.appendChild(newRow);
          } else {
            previewWrap.appendChild(newRow);
          }
          syncSubActionButtons();
          try { newRow.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
        };

        const meta = document.createElement('div');
        meta.className = 'yawf-theater-comment-meta';
        const leftMeta = document.createElement('span');
        const region = stripWeiboRegionPrefix(item?.source || item?.region_name);
        leftMeta.textContent = [formatWeiboDateTime(item?.created_at), region].filter(Boolean).join(' · ');

        const rightActions = document.createElement('span');
        rightActions.className = 'yawf-theater-comment-actions';
        if (commentId) {
          const replyBtn = document.createElement('button');
          replyBtn.type = 'button';
          replyBtn.className = 'yawf-theater-act-btn';
          replyBtn.title = `回复 @${userName}`;
          replyBtn.innerHTML = `${REPLY_ICON_SVG}<span>回复</span>`;
          replyBtn.addEventListener('click', ev => {
            ev.stopPropagation();
            setReplyTarget({
              rootCommentId: commentId,
              targetCommentId: commentId,
              targetUserName: userName,
              isSubReply: false,
              snippet: extractPlainSnippet(item?.text, item?.text_raw),
              highlightEl: row,
              appendReply: rootCommentCtx.appendOwnReply,
            });
          });
          rightActions.appendChild(replyBtn);
        }
        rightActions.appendChild(createCommentLikeButton(item));
        meta.appendChild(leftMeta);
        meta.appendChild(rightActions);
        main.appendChild(meta);

        if (previewSubs.length || totalSubs > 0) {
          ensureSubBox();
          previewSubs.forEach(s => {
            const sid = String(s?.idstr || s?.id || '');
            if (sid) shownSubIds.add(sid);
            previewWrap.appendChild(renderSubCommentRow(s, rootCommentCtx));
          });
          syncSubActionButtons();
        }

        row.appendChild(main);
        return row;
      };

      const submitCommentOrReply = async () => {
        const content = composerInput.value.trim();
        if (!content || isSubmittingComment) return;
        const targetMid = String(activeCommentFeed?.mid || activeCommentFeed?.idstr || activeCommentFeed?.id || '').trim();
        if (!targetMid) {
          showTheaterToast('当前视频缺少微博 ID，无法发表评论', true);
          return;
        }
        const alsoRepost = Boolean(repostCheck.checked);
        const replySnap = activeReplyTarget;

        isSubmittingComment = true;
        syncComposerSubmitState();
        try {
          let res;
          if (replySnap && replySnap.targetCommentId) {
            res = await postWeiboAjaxForm('/ajax/comments/reply', {
              id: targetMid,
              cid: replySnap.targetCommentId,
              comment: content,
              pic_id: '',
              is_repost: alsoRepost ? '1' : '0',
              comment_ori: '0',
              is_comment: '0',
              without_mention: replySnap.isSubReply ? '0' : '1',
            });
          } else {
            res = await postWeiboAjaxForm('/ajax/comments/create', {
              id: targetMid,
              comment: content,
              pic_id: '',
              is_repost: alsoRepost ? '1' : '0',
              comment_ori: '0',
              is_comment: '0',
            });
          }

          if (!backdrop.isConnected) return;
          if (!(Number(res?.ok) > 0)) {
            throw new Error(extractWeiboApiError(res, replySnap ? '回复发布失败' : '评论发布失败'));
          }

          const rawData = (res?.data && typeof res.data === 'object') ? res.data : {};
          const createdObj = {
            ...rawData,
            idstr: String(rawData.idstr || rawData.id || ''),
            user: rawData.user || buildFallbackUser(),
            text: rawData.text || (replySnap?.isSubReply ? `回复@${replySnap.targetUserName}:${content}` : content),
            text_raw: rawData.text_raw || content,
            created_at: rawData.created_at || new Date().toISOString(),
            like_counts: Number(rawData.like_counts ?? rawData.like_count ?? 0) || 0,
            liked: Boolean(rawData.liked),
          };

          if (replySnap && typeof replySnap.appendReply === 'function') {
            replySnap.appendReply(createdObj);
            clearReplyTarget();
            showTheaterToast('回复已发布');
          } else {
            if (createdObj.idstr) shownTopCommentIds.add(createdObj.idstr);
            const newItemEl = renderCommentItem(createdObj);
            if (commentsListEl.firstChild) {
              commentsListEl.insertBefore(newItemEl, commentsListEl.firstChild);
            } else {
              commentsListEl.appendChild(newItemEl);
            }
            if (statusEl.textContent === '暂无评论') statusEl.textContent = '';
            try { commentsHead.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
            showTheaterToast('评论已发布');
          }

          // 同步更新当前评论计数与转发计数
          activeCommentTotal += 1;
          updateCommentsTitle(activeCommentTotal);
          if (activeCommentFeed === statsFeed) {
            statsCommentCount = Math.max(statsCommentCount + 1, activeCommentTotal);
            if (alsoRepost) statsRepostCount += 1;
            syncStatsCounts();
          }
          try {
            if (typeof activeCommentFeed.comments_count === 'number') {
              activeCommentFeed.comments_count += 1;
            }
            if (alsoRepost && typeof activeCommentFeed.reposts_count === 'number') {
              activeCommentFeed.reposts_count += 1;
            }
          } catch { /* ignore readonly */ }

          composerInput.value = '';
          repostCheck.checked = false;
          autoResizeComposerInput();
        } catch (err) {
          showTheaterToast(err?.message || (replySnap ? '回复发布失败' : '评论发布失败'), true);
        } finally {
          isSubmittingComment = false;
          syncComposerSubmitState();
        }
      };

      submitBtn.addEventListener('click', () => submitCommentOrReply());

      const loadComments = async reset => {
        const targetMid = String(activeCommentFeed?.mid || activeCommentFeed?.idstr || activeCommentFeed?.id || '').trim();
        const targetUid = String(activeCommentFeed?.user?.idstr || activeCommentFeed?.user?.id || '').trim();
        if (!targetMid) {
          statusEl.textContent = '当前视频缺少微博 ID，无法加载评论';
          loadMoreBtn.style.display = 'none';
          return;
        }
        if (isLoadingComments && !reset) return;
        const myToken = ++requestToken;
        isLoadingComments = true;

        if (reset) {
          nextMaxId = 0;
          shownTopCommentIds.clear();
          clearReplyTarget();
          commentsListEl.innerHTML = '';
          loadMoreBtn.style.display = 'none';
          statusEl.textContent = '评论加载中…';
        } else {
          loadMoreBtn.disabled = true;
          loadMoreBtn.textContent = '加载中…';
        }

        try {
          const qs = [
            `flow=${activeFlow}`,
            'is_reload=1',
            `id=${encodeURIComponent(targetMid)}`,
            'is_show_bulletin=2',
            'is_mix=0',
            'count=20',
            targetUid ? `uid=${encodeURIComponent(targetUid)}` : '',
            'fetch_level=0',
            'locale=zh-CN',
            nextMaxId ? `max_id=${encodeURIComponent(String(nextMaxId))}` : '',
          ].filter(Boolean).join('&');
          const res = await fetchWeiboAjaxJson(`/ajax/statuses/buildComments?${qs}`);
          if (myToken !== requestToken || !backdrop.isConnected) return;

          if (res?.total_number !== undefined) updateCommentsTitle(res.total_number);
          const rows = Array.isArray(res?.data) ? res.data : [];
          let addedTop = 0;
          if (rows.length) {
            const frag = document.createDocumentFragment();
            for (let i = 0; i < rows.length; i++) {
              const r = rows[i];
              const cid = String(r?.idstr || r?.id || '');
              if (cid && shownTopCommentIds.has(cid)) continue;
              if (cid) shownTopCommentIds.add(cid);
              frag.appendChild(renderCommentItem(r));
              addedTop += 1;
            }
            commentsListEl.appendChild(frag);
          }

          nextMaxId = res?.max_id || 0;
          const hasMore = Boolean(nextMaxId && String(nextMaxId) !== '0' && rows.length > 0 && addedTop > 0);
          loadMoreBtn.style.display = hasMore ? 'block' : 'none';
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = '加载更多评论';

          if (!commentsListEl.children.length) {
            statusEl.textContent = '暂无评论';
          } else if (!hasMore) {
            statusEl.textContent = '已显示全部评论';
          } else {
            statusEl.textContent = '';
          }
        } catch (err) {
          if (myToken !== requestToken || !backdrop.isConnected) return;
          log('加载微博评论失败', err);
          if (!commentsListEl.children.length) {
            statusEl.textContent = '评论加载失败，请点击右上角「原微博」查看';
          } else {
            statusEl.textContent = '';
            loadMoreBtn.style.display = 'block';
            loadMoreBtn.disabled = false;
            loadMoreBtn.textContent = '加载失败，点击重试';
          }
        } finally {
          if (myToken === requestToken) isLoadingComments = false;
        }
      };

      const savedScrollX = window.scrollX || document.documentElement?.scrollLeft || 0;
      const savedScrollY = window.scrollY || document.documentElement?.scrollTop || 0;

      const findTheaterScrollTarget = target => {
        if (composerInput.contains(target) && composerInput.scrollHeight > composerInput.clientHeight + 1) {
          return composerInput;
        }
        if (body.contains(target)) return body;
        return null;
      };

      // 通过事件层隔离背景页滚动，绝不修改 html/body 的 overflow（避免微博 V7 页面高度/虚拟列表复位到顶部）
      const onBackdropWheel = ev => {
        const scroller = findTheaterScrollTarget(ev.target);
        if (!scroller) {
          ev.preventDefault();
          return;
        }
        const canScroll = scroller.scrollHeight > scroller.clientHeight + 1;
        if (!canScroll) {
          ev.preventDefault();
          return;
        }
        if (ev.deltaY < 0 && scroller.scrollTop <= 0) {
          ev.preventDefault();
        } else if (ev.deltaY > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) {
          ev.preventDefault();
        }
      };

      let lastTouchY = 0;
      const onBackdropTouchStart = ev => {
        if (ev.touches && ev.touches.length) lastTouchY = ev.touches[0].clientY;
      };
      const onBackdropTouchMove = ev => {
        const scroller = findTheaterScrollTarget(ev.target);
        if (!scroller) {
          ev.preventDefault();
          return;
        }
        const canScroll = scroller.scrollHeight > scroller.clientHeight + 1;
        if (!canScroll) {
          ev.preventDefault();
          return;
        }
        if (ev.touches && ev.touches.length) {
          const curY = ev.touches[0].clientY;
          const dy = lastTouchY - curY;
          lastTouchY = curY;
          if ((dy < 0 && scroller.scrollTop <= 0) || (dy > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1)) {
            ev.preventDefault();
          }
        }
      };

      const onKeyDown = ev => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          if (document.activeElement === composerInput && activeReplyTarget) {
            clearReplyTarget();
            return;
          }
          closeActiveTheaterModal();
          return;
        }
        // 阻止 PageUp/PageDown/Home/End/Space/方向键意外滚动底层微博页面（保留 <video> 自身快捷键）
        const activeTag = document.activeElement?.tagName?.toLowerCase() || '';
        const isVideoFocused = activeTag === 'video' && stageHost.contains(document.activeElement);
        const isEditable = activeTag === 'input' || activeTag === 'textarea' || document.activeElement?.isContentEditable;
        if (isVideoFocused || isEditable) return;
        const scrollKeys = {
          PageDown: Math.max(120, Math.round(body.clientHeight * 0.85)),
          PageUp: -Math.max(120, Math.round(body.clientHeight * 0.85)),
          ArrowDown: 60,
          ArrowUp: -60,
          ' ': Math.max(120, Math.round(body.clientHeight * 0.85)),
          Home: -body.scrollHeight,
          End: body.scrollHeight,
        };
        if (Object.prototype.hasOwnProperty.call(scrollKeys, ev.key)) {
          ev.preventDefault();
          body.scrollTop += scrollKeys[ev.key];
        }
      };

      const restoreScrollIfDrifted = () => {
        const curY = window.scrollY || document.documentElement?.scrollTop || 0;
        if (Math.abs(curY - savedScrollY) > 2) {
          try {
            window.scrollTo({ left: savedScrollX, top: savedScrollY, behavior: 'instant' });
          } catch {
            window.scrollTo(savedScrollX, savedScrollY);
          }
        }
      };

      const doClose = () => {
        requestToken += 1;
        clearTimeout(toastTimer);
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.removeEventListener('wheel', onBackdropWheel);
        backdrop.removeEventListener('touchstart', onBackdropTouchStart);
        backdrop.removeEventListener('touchmove', onBackdropTouchMove);
        try { stageHost.querySelector('video')?.blur?.(); } catch { /* ignore */ }
        cleanupWrapBeforeRemove(stageHost);
        backdrop.remove();
        requestAnimationFrame(restoreScrollIfDrifted);
      };
      activeTheaterCloseFn = doClose;

      closeBtn.addEventListener('click', () => closeActiveTheaterModal());
      backdrop.addEventListener('click', ev => {
        if (ev.target === backdrop) closeActiveTheaterModal();
      });
      backdrop.addEventListener('wheel', onBackdropWheel, { passive: false });
      backdrop.addEventListener('touchstart', onBackdropTouchStart, { passive: true });
      backdrop.addEventListener('touchmove', onBackdropTouchMove, { passive: false });
      document.addEventListener('keydown', onKeyDown, true);

      // 离屏先组装大屏原生 <video>，再一次性挂载到 document.body，并将 focus 延后至 rAF 消除点击帧的同步全树重排
      mountOrUpdateNativeDom(stageHost, media, null);
      (document.body || document.documentElement).appendChild(backdrop);
      requestAnimationFrame(() => {
        if (!backdrop.isConnected) return;
        const mountedVideo = stageHost.querySelector('video');
        try { mountedVideo?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
      });

      // 异步拉取真实微博评论
      loadComments(true);
    };

    // 点击空白处收起清晰度下拉菜单（O(1) 单指针判断，零全页 querySelectorAll）
    document.addEventListener('click', ev => {
      if (openQualityCtrl && !openQualityCtrl.contains(ev.target)) {
        openQualityCtrl.classList.remove('yawf-quality-open');
        openQualityCtrl = null;
      }
    });

    // 屏幕外远端视频前瞻水合观察器（距离视口 800px 时自动挂载完整 <video controls>，避免预建上百个离屏播放器）
    const hydrationObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            entries[i].target.__yawfHydrate?.();
          }
        }
      }, { rootMargin: '800px 0px 800px 0px' })
      : null;

    const cleanupWrapBeforeRemove = hostEl => {
      if (!hostEl?.querySelectorAll) return;
      hostEl.querySelectorAll('.yawf-native-video-wrap').forEach(oldWrap => {
        hydrationObserver?.unobserve(oldWrap);
        viewportObserver?.unobserve(oldWrap);
        if (openQualityCtrl && oldWrap.contains(openQualityCtrl)) {
          openQualityCtrl = null;
        }
        const oldVideo = oldWrap.__yawfVideo || oldWrap.querySelector('video');
        // 弹层关闭时，把最新播放进度与清晰度同步回底层信息流卡片（保持底层暂停）
        const originWrap = oldWrap.__yawfHandoffOrigin;
        if (originWrap && originWrap.isConnected && typeof originWrap.__yawfSyncStateFromModal === 'function') {
          const modalState = oldWrap.__yawfGetPlaybackState?.();
          if (modalState) {
            try { originWrap.__yawfSyncStateFromModal(modalState); } catch { /* ignore */ }
          }
        }
        oldWrap.__yawfHandoffOrigin = null;
        if (oldVideo) {
          mountedVideos.delete(oldVideo);
          activePlayingVideos.delete(oldVideo);
          if (!oldVideo.paused && !isInProtectedPlaybackMode(oldVideo)) {
            try { oldVideo.pause(); } catch { /* ignore */ }
          }
        }
      });
    };

    const mountOrUpdateNativeDom = (hostEl, media, instance) => {
      if (!hostEl || hostEl.nodeType !== 1 || !media?.tiers?.length) return;
      const inModal = hostEl.dataset.yawfInModal === '1' || isElementInsideModal(hostEl, instance);
      const dedicatedPage = isDedicatedVideoPage();
      hostEl.dataset.yawfInModal = inModal ? '1' : '0';

      let wrap = hostEl.firstElementChild;
      if (wrap && wrap.classList?.contains('yawf-native-video-wrap') && wrap.dataset.yawfMediaKey === media.key) {
        if (instance) wrap.__yawfInstance = instance;
        wrap.dataset.yawfInModal = inModal ? '1' : '0';
        wrap.dataset.yawfDedicatedPage = dedicatedPage ? '1' : '0';
        if (matchesPendingHandoff(pendingHandoff, media, instance, hostEl)) {
          const reusedHandoff = pendingHandoff;
          pendingHandoff = null;
          wrap.__yawfHydrate?.();
          wrap.__yawfApplyHandoff?.(reusedHandoff);
        }
        return;
      }

      // 若是虚拟列表复用了同一个 DOM 节点播放另一条微博视频，先清理并暂停旧播放器再重建
      cleanupWrapBeforeRemove(hostEl);
      hostEl.textContent = '';
      wrap = document.createElement('div');
      wrap.className = 'yawf-native-video-wrap';
      wrap.dataset.yawfMediaKey = media.key;
      wrap.dataset.yawfInModal = inModal ? '1' : '0';
      wrap.dataset.yawfDedicatedPage = dedicatedPage ? '1' : '0';
      wrap.__yawfInstance = instance || null;
      wrap.style.setProperty('--yawf-video-aspect', String(Number(media.aspect.toFixed(4))));

      // 检测是否承接刚刚点击「展开」触发的播放状态接力（清晰度 + 播放进度 + 播放状态）
      let handoff = null;
      if (matchesPendingHandoff(pendingHandoff, media, instance, hostEl)) {
        handoff = pendingHandoff;
        pendingHandoff = null;
      }

      let hydrated = false;
      const hydrateVideoDom = () => {
        if (hydrated) return;
        hydrated = true;
        hydrationObserver?.unobserve(wrap);

        const pref = getConfigString('enhance::videoQuality') || 'best';
        let currentTier = pickTierByPreference(media.tiers, pref);
        if (handoff) {
          const matchedTier = (handoff.tierId && media.tiers.find(t => t.id === handoff.tierId)) ||
            (handoff.tierUrlPath && media.tiers.find(t => getUrlPathWithoutQuery(t.url) === handoff.tierUrlPath));
          if (matchedTier) currentTier = matchedTier;
          if (handoff.manualQuality) wrap.dataset.yawfManualQuality = '1';
          wrap.dataset.yawfHandoffApplied = '1';
          wrap.dataset.yawfHandoffTime = String(handoff.currentTime || 0);
          wrap.dataset.yawfHandoffTier = currentTier.id;
          wrap.__yawfHandoffOrigin = handoff.sourceWrap || null;
          if (handoff.sourceVideo && !handoff.sourceVideo.paused) {
            try { handoff.sourceVideo.pause(); } catch { /* ignore */ }
          }
        }
        let backupQueue = [];

        const buildFallbackChain = selectedTier => {
          const urls = [...(selectedTier?.backupUrls || [])];
          media.tiers.forEach(t => {
            if (t.id !== selectedTier?.id) {
              urls.push(t.url, ...(t.backupUrls || []));
            }
          });
          return [...new Set(urls.filter(u => u && u !== selectedTier?.url))];
        };
        backupQueue = buildFallbackChain(currentTier);

        const video = document.createElement('video');
        video.className = 'yawf-native-video';
        video.controls = true;
        video.playsInline = true;
        video.preload = handoff && (handoff.currentTime > 0 || handoff.wasPlaying)
          ? (handoff.wasPlaying ? 'auto' : 'metadata')
          : 'none';
        video.autoplay = false;
        video.loop = false;
        if (media.poster) video.poster = media.poster;
        video.src = currentTier.url;
        video.__yawfWrap = wrap;
        wrap.__yawfVideo = video;
        mountedVideos.add(video);
        applyConfiguredVolumeToVideo(video);

        if (handoff && (handoff.currentTime > 0 || handoff.wasPlaying)) {
          const targetTime = Number(handoff.currentTime || 0);
          const targetRate = Number(handoff.playbackRate || 1);
          const shouldPlay = Boolean(handoff.wasPlaying);
          video.__yawfPendingSeekTime = targetTime;
          video.__yawfPendingPlay = shouldPlay;
          const applyHandoffPlayback = () => {
            try {
              if (targetTime > 0) {
                if (Number.isFinite(video.duration) && video.duration > 0) {
                  video.currentTime = Math.min(targetTime, Math.max(0, video.duration - 0.25));
                } else {
                  video.currentTime = targetTime;
                }
              }
              if (targetRate > 0 && targetRate !== 1) {
                video.playbackRate = targetRate;
              }
            } catch { /* ignore */ }
            video.__yawfPendingSeekTime = 0;
            video.__yawfPendingPlay = false;
            if (shouldPlay) {
              video.play().catch(() => {});
            }
          };
          if (video.readyState >= 1) {
            applyHandoffPlayback();
          } else {
            video.addEventListener('loadedmetadata', applyHandoffPlayback, { once: true });
          }
        }

        // 右上角悬停控件区：「展开」按钮 + 清晰度切换胶囊
        const qualityCtrl = document.createElement('div');
        qualityCtrl.className = 'yawf-video-quality-ctrl';

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'yawf-video-expand-btn';
        expandBtn.title = '展开大屏视频与评论区';
        expandBtn.setAttribute('aria-label', '展开视频详情');
        expandBtn.innerHTML = `${EXPAND_ICON_SVG}<span>展开</span>`;
        expandBtn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          qualityCtrl.classList.remove('yawf-quality-open');
          if (openQualityCtrl === qualityCtrl) openQualityCtrl = null;
          if (wrap.dataset.yawfInModal === '1') return;

          const wasPlaying = !video.paused && !video.ended;
          const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
          const playbackRate = Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1;

          // 展开前暂停底层信息流视频与页面内其他视频
          activePlayingVideos.delete(video);
          if (!video.paused) {
            try { video.pause(); } catch { /* ignore */ }
          }
          pauseOtherVideosOnPage(null);

          const activeIns = wrap.__yawfInstance || instance;
          const nextHandoff = {
            mediaKey: media.key,
            objectId: media.objectId || '',
            feedId: extractFeedId(activeIns, media),
            tierId: currentTier?.id || '',
            tierUrlPath: getUrlPathWithoutQuery(currentTier?.url || ''),
            manualQuality: wrap.dataset.yawfManualQuality === '1',
            currentTime,
            playbackRate,
            wasPlaying,
            sourceHostEl: hostEl,
            sourceWrap: wrap,
            sourceVideo: video,
            createdAt: Date.now(),
            expiresAt: Date.now() + 8000,
          };
          pendingHandoff = nextHandoff;
          openTheaterVideoModal(activeIns, hostEl, media, nextHandoff);
        });

        const qualityDropdown = document.createElement('div');
        qualityDropdown.className = 'yawf-video-quality-dropdown';
        const qualityBtn = document.createElement('button');
        qualityBtn.type = 'button';
        qualityBtn.className = 'yawf-video-quality-btn';
        const hasMultipleTiers = media.tiers.length > 1;
        if (!hasMultipleTiers) qualityBtn.dataset.single = '1';

        const qualityMenu = document.createElement('div');
        qualityMenu.className = 'yawf-video-quality-menu';

        const updateQualityUi = () => {
          qualityBtn.textContent = hasMultipleTiers ? `${currentTier.label} ▾` : currentTier.label;
          for (let i = 0; i < qualityMenu.children.length; i++) {
            const item = qualityMenu.children[i];
            item.classList.toggle('yawf-active', item.dataset.tierId === currentTier.id);
          }
        };

        const switchTier = (nextTier, isManual) => {
          if (!nextTier || nextTier.id === currentTier.id && video.getAttribute('src') === nextTier.url) return;
          const wasPlaying = !video.paused && !video.ended;
          const savedTime = video.currentTime || 0;
          const savedRate = video.playbackRate || 1;
          currentTier = nextTier;
          backupQueue = buildFallbackChain(currentTier);
          if (isManual) wrap.dataset.yawfManualQuality = '1';
          updateQualityUi();

          video.src = currentTier.url;
          applyConfiguredVolumeToVideo(video);
          if (savedTime > 0 || wasPlaying) {
            const restorePlayback = () => {
              try {
                if (savedTime > 0 && Number.isFinite(video.duration) && savedTime < video.duration) {
                  video.currentTime = savedTime;
                } else if (savedTime > 0) {
                  video.currentTime = savedTime;
                }
                video.playbackRate = savedRate;
              } catch { /* ignore */ }
              if (wasPlaying) video.play().catch(() => {});
            };
            video.addEventListener('loadedmetadata', restorePlayback, { once: true });
            video.load();
          }
        };

        if (hasMultipleTiers) {
          media.tiers.forEach(tier => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'yawf-video-quality-item';
            item.dataset.tierId = tier.id;
            item.textContent = tier.label;
            item.addEventListener('click', ev => {
              ev.stopPropagation();
              qualityCtrl.classList.remove('yawf-quality-open');
              if (openQualityCtrl === qualityCtrl) openQualityCtrl = null;
              switchTier(tier, true);
            });
            qualityMenu.appendChild(item);
          });
          qualityBtn.addEventListener('click', ev => {
            ev.stopPropagation();
            const willOpen = !qualityCtrl.classList.contains('yawf-quality-open');
            if (openQualityCtrl && openQualityCtrl !== qualityCtrl) {
              openQualityCtrl.classList.remove('yawf-quality-open');
            }
            qualityCtrl.classList.toggle('yawf-quality-open', willOpen);
            openQualityCtrl = willOpen ? qualityCtrl : null;
          });
        }
        updateQualityUi();
        qualityDropdown.appendChild(qualityBtn);
        if (hasMultipleTiers) qualityDropdown.appendChild(qualityMenu);
        qualityCtrl.appendChild(expandBtn);
        qualityCtrl.appendChild(qualityDropdown);

        // 事件监听：同页互斥、在播追踪、真实宽高比修正、音量与静音同步记忆、解码失败自动降级
        video.addEventListener('play', () => {
          cacheScrollAncestorsForVideo(video, wrap);
          activePlayingVideos.add(video);
          pauseOtherVideosOnPage(video);
        });
        video.addEventListener('pause', () => {
          activePlayingVideos.delete(video);
        });
        video.addEventListener('ended', () => {
          activePlayingVideos.delete(video);
        });
        video.addEventListener('loadstart', () => {
          applyConfiguredVolumeToVideo(video);
        });
        video.addEventListener('loadedmetadata', () => {
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            const realAspect = video.videoWidth / video.videoHeight;
            if (realAspect > 0.25 && realAspect < 4.5) {
              wrap.style.setProperty('--yawf-video-aspect', String(Number(realAspect.toFixed(4))));
            }
          }
        });
        video.addEventListener('volumechange', () => {
          if (video.__yawfApplyingVolume) return;
          const nextPct = Math.round(Math.min(1, Math.max(0, video.volume)) * 100);
          const nextMuted = Boolean(video.muted);
          if (getConfigBoolean('enhance::videoVolumeRemember')) {
            yawfConfig['enhance::videoVolume'] = nextPct;
            yawfConfig['enhance::videoMuted'] = nextMuted;
            schedulePersistVolume(nextPct, nextMuted);
            mountedVideos.forEach(other => {
              if (other !== video && other.paused) applyConfiguredVolumeToVideo(other);
            });
          }
        });
        video.addEventListener('error', () => {
          const nextBackup = backupQueue.shift();
          if (nextBackup) {
            log('视频流加载失败，自动切换备选兼容流', nextBackup);
            const wasPlaying = !video.paused;
            video.src = nextBackup;
            const matchedTier = media.tiers.find(t => t.url === nextBackup || t.backupUrls?.includes(nextBackup));
            if (matchedTier) {
              currentTier = matchedTier;
              updateQualityUi();
            }
            if (wasPlaying) video.play().catch(() => {});
          }
        });

        wrap.__yawfApplyGlobalQuality = newPref => {
          if (wrap.dataset.yawfManualQuality === '1') return;
          if (!video.paused || video.currentTime > 0) return;
          const target = pickTierByPreference(media.tiers, newPref);
          if (target) switchTier(target, false);
        };
        wrap.__yawfApplyHandoff = nextHandoff => {
          if (!nextHandoff) return;
          const matchedTier = (nextHandoff.tierId && media.tiers.find(t => t.id === nextHandoff.tierId)) ||
            (nextHandoff.tierUrlPath && media.tiers.find(t => getUrlPathWithoutQuery(t.url) === nextHandoff.tierUrlPath));
          if (matchedTier && matchedTier.id !== currentTier?.id) {
            currentTier = matchedTier;
            backupQueue = buildFallbackChain(currentTier);
            updateQualityUi();
            video.src = currentTier.url;
            applyConfiguredVolumeToVideo(video);
          }
          if (nextHandoff.manualQuality) wrap.dataset.yawfManualQuality = '1';
          wrap.dataset.yawfHandoffApplied = '1';
          wrap.dataset.yawfHandoffTime = String(nextHandoff.currentTime || 0);
          wrap.dataset.yawfHandoffTier = currentTier.id;
          wrap.__yawfHandoffOrigin = nextHandoff.sourceWrap || null;
          if (nextHandoff.sourceVideo && !nextHandoff.sourceVideo.paused) {
            try { nextHandoff.sourceVideo.pause(); } catch { /* ignore */ }
          }
          const targetTime = Number(nextHandoff.currentTime || 0);
          const targetRate = Number(nextHandoff.playbackRate || 1);
          const shouldPlay = Boolean(nextHandoff.wasPlaying);
          if (targetTime > 0 || shouldPlay) {
            video.preload = shouldPlay ? 'auto' : 'metadata';
            video.__yawfPendingSeekTime = targetTime;
            video.__yawfPendingPlay = shouldPlay;
            const runSeekAndPlay = () => {
              try {
                if (targetTime > 0) {
                  if (Number.isFinite(video.duration) && video.duration > 0) {
                    video.currentTime = Math.min(targetTime, Math.max(0, video.duration - 0.25));
                  } else {
                    video.currentTime = targetTime;
                  }
                }
                if (targetRate > 0 && targetRate !== 1) video.playbackRate = targetRate;
              } catch { /* ignore */ }
              video.__yawfPendingSeekTime = 0;
              video.__yawfPendingPlay = false;
              if (shouldPlay) video.play().catch(() => {});
            };
            if (video.readyState >= 1) runSeekAndPlay();
            else video.addEventListener('loadedmetadata', runSeekAndPlay, { once: true });
          }
        };
        wrap.__yawfGetPlaybackState = () => ({
          currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
          playbackRate: Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1,
          tierId: currentTier?.id || '',
          manualQuality: wrap.dataset.yawfManualQuality === '1',
        });
        wrap.__yawfSyncStateFromModal = modalState => {
          if (!modalState) return;
          if (modalState.tierId && modalState.tierId !== currentTier?.id) {
            const targetTier = media.tiers.find(t => t.id === modalState.tierId);
            if (targetTier) {
              currentTier = targetTier;
              backupQueue = buildFallbackChain(currentTier);
              if (modalState.manualQuality) wrap.dataset.yawfManualQuality = '1';
              updateQualityUi();
              video.src = currentTier.url;
              applyConfiguredVolumeToVideo(video);
            }
          }
          const targetTime = Number(modalState.currentTime || 0);
          if (Number.isFinite(targetTime) && targetTime > 0) {
            video.__yawfSyncedBackTime = targetTime;
            const applySyncedTime = () => {
              try {
                if (Number.isFinite(video.duration) && video.duration > 0) {
                  video.currentTime = Math.min(targetTime, Math.max(0, video.duration - 0.25));
                } else {
                  video.currentTime = targetTime;
                }
                if (modalState.playbackRate && modalState.playbackRate !== 1) {
                  video.playbackRate = modalState.playbackRate;
                }
              } catch { /* ignore */ }
            };
            if (video.readyState >= 1) applySyncedTime();
            else video.addEventListener('loadedmetadata', applySyncedTime, { once: true });
          }
        };

        wrap.appendChild(video);
        wrap.appendChild(qualityCtrl);
        viewportObserver?.observe(wrap);
      };

      wrap.__yawfHydrate = hydrateVideoDom;
      hostEl.appendChild(wrap);
      if (inModal || dedicatedPage || handoff || !hydrationObserver) {
        hydrateVideoDom();
      } else {
        wrap.addEventListener('pointerenter', hydrateVideoDom, { once: true });
        wrap.addEventListener('click', hydrateVideoDom, { once: true });
        hydrationObserver.observe(wrap);
      }
    };

    const createEmptyHostVNode = (originalVNode, instance) => {
      const cleanProps = {};
      if (originalVNode && typeof originalVNode.props === 'object' && originalVNode.props) {
        Object.keys(originalVNode.props).forEach(k => {
          // 保留原有布局 class/style/id，剔除原版播放器外层 click/mouse 事件拦截
          if (/^on[A-Z]/.test(k)) return;
          cleanProps[k] = originalVNode.props[k];
        });
      }
      cleanProps['data-yawf-native-video-host'] = '1';

      if (originalVNode && typeof originalVNode.type === 'string' && originalVNode.__v_isVNode) {
        return Object.assign(
          Object.create(Object.getPrototypeOf(originalVNode)),
          originalVNode,
          {
            props: cleanProps,
            children: null,
            dynamicChildren: null,
            dynamicProps: null,
            dirs: null,
            patchFlag: 0,
            shapeFlag: 1, // ShapeFlags.ELEMENT
          }
        );
      }
      if (baseElementVNodeProto) {
        return Object.assign(
          Object.create(Object.getPrototypeOf(baseElementVNodeProto)),
          baseElementVNodeProto,
          {
            type: 'div',
            props: cleanProps,
            key: originalVNode?.key ?? null,
            ref: null,
            children: null,
            component: null,
            el: null,
            anchor: null,
            target: null,
            targetAnchor: null,
            dirs: null,
            transition: null,
            dynamicChildren: null,
            dynamicProps: null,
            patchFlag: 0,
            shapeFlag: 1,
            appContext: originalVNode?.appContext ?? instance?.appContext ?? null,
            ctx: instance,
          }
        );
      }
      return null;
    };

    const videoInstances = new Set();
    const NON_PLAYER_VIDEO_SUFFIX_RE = /(?:^|-)(?:layer|modal|dialog|popup|drawer|page|view|panel|detail|comment|reply|list|item|sidebar|aside|header|footer|toolbar|action|bar|title|info|desc|meta|author|user|tag|icon|btn|button|menu|danmu|barrage|recommend|related|tip|toast|mask|overlay)$/i;

    const hasDirectMediaProps = instance => {
      const sources = [instance?.props, instance?.proxy?.$props, instance?.setupState];
      const keys = ['infos', 'info', 'mediaInfo', 'media_info', 'videoInfo', 'pageInfo', 'page_info', 'data', 'item'];
      for (const src of sources) {
        if (!src || typeof src !== 'object') continue;
        for (const k of keys) {
          let val;
          try { val = src[k]; } catch { continue; }
          if (!val || typeof val !== 'object') continue;
          const inner = val.media_info || val.mediaInfo || val.page_info?.media_info || val;
          if (inner && (inner.playback_list || inner.playbackList || inner.stream_url || inner.stream_url_hd || inner.mp4_hd_url || inner.mp4_720p_mp4 || inner.urls)) {
            return true;
          }
        }
      }
      return false;
    };

    const hasModalOrCommentShellInVNode = (vnode, depth = 0, visited = new WeakSet()) => {
      if (!vnode || typeof vnode !== 'object' || depth > 4) return false;
      if (Array.isArray(vnode)) return vnode.some(c => hasModalOrCommentShellInVNode(c, depth, visited));
      if (visited.has(vnode)) return false;
      visited.add(vnode);

      if (typeof vnode.type === 'object' || typeof vnode.type === 'function') {
        const cName = getComponentName(vnode.type) || '';
        if (cName === 'feed-video' || /(?:comment|reply|modal|dialog|(?:^|[^p])layer)/i.test(cName)) {
          return true;
        }
      }
      const cls = typeof vnode.props?.class === 'string' ? vnode.props.class : '';
      if (cls && /(?:woo-modal|wbpro-layer|reply-?modal|comment-?list)/i.test(cls)) {
        return true;
      }
      if (Array.isArray(vnode.children)) {
        return vnode.children.some(c => hasModalOrCommentShellInVNode(c, depth + 1, visited));
      }
      return false;
    };

    const isCandidateVideoComponent = (instance, plan) => {
      const name = plan?.name || getComponentName(instance?.type);
      if (!name) return false;
      // 防止父子视频组件重复接管：若祖先已经实际接管则跳过子组件
      let hasFeedVideoAncestor = false;
      for (let p = instance.parent; p; p = p.parent) {
        if (p.__yawfVideoManaged) return false;
        const pName = p.__yawfPlan ? p.__yawfPlan.name : getComponentName(p.type);
        if (pName === 'feed-video') hasFeedVideoAncestor = true;
      }
      if (name === 'feed-video') return true;
      // 明确排除弹层外框、详情容器、评论区、标题/图标等非播放器组件
      if (NON_PLAYER_VIDEO_SUFFIX_RE.test(name)) return false;
      if (name.includes('video')) {
        return Boolean(findAncestorFeedData(instance) || hasModalAncestorInstance(instance) || hasDirectMediaProps(instance));
      }
      // 弹层内部可能直接挂载不含 "video" 字样的播放器组件（如 wbp-player），但绝不抢占 feed-video 的子播放器
      if (name.includes('player') && !hasFeedVideoAncestor && hasModalAncestorInstance(instance)) {
        return Boolean(hasDirectMediaProps(instance) || findAncestorFeedData(instance));
      }
      return false;
    };

    const attachVideoManager = (instance, plan) => {
      if (!instance || instance.__yawfVideoHooked || !isCandidateVideoComponent(instance, plan)) return;
      if (typeof instance.render !== 'function') return;
      instance.__yawfVideoHooked = true;
      const compName = plan?.name || getComponentName(instance?.type);
      const origRender = instance.render;

      instance.render = function yawfVideoRender(...args) {
        const result = origRender.apply(this, args);
        if (!result || typeof result !== 'object') return result;
        if (!getConfigBoolean('enhance::nativeVideo')) {
          instance.__yawfVideoManaged = false;
          instance.__yawfMediaDescriptor = null;
          return result;
        }
        // 非 feed-video 的泛化匹配组件若内部包裹了评论区或弹层外框，避免误接管外层容器
        if (compName !== 'feed-video' && hasModalOrCommentShellInVNode(result)) {
          instance.__yawfVideoManaged = false;
          instance.__yawfMediaDescriptor = null;
          return result;
        }
        const media = extractMediaDescriptor(instance, result);
        if (!media || media.isLive || !media.tiers.length) {
          // 直播或无原生直链特殊流：完整保留微博原版播放器兜底
          instance.__yawfVideoManaged = false;
          instance.__yawfMediaDescriptor = null;
          return result;
        }
        const hostVNode = createEmptyHostVNode(result, instance);
        if (!hostVNode) {
          instance.__yawfVideoManaged = false;
          return result;
        }
        instance.__yawfVideoManaged = true;
        instance.__yawfMediaDescriptor = media;
        videoInstances.add(instance);
        return hostVNode;
      };
    };

    const syncInstanceDom = instance => {
      if (!instance?.__yawfVideoManaged || !instance.__yawfMediaDescriptor) return;
      const el = instance.subTree?.el || instance.vnode?.el;
      if (el && el.nodeType === 1) {
        mountOrUpdateNativeDom(el, instance.__yawfMediaDescriptor, instance);
      }
    };

    attachVideoManagerFn = attachVideoManager;
    onVideoMountedOrUpdatedFn = instance => {
      if (!instance?.__yawfVideoHooked) return;
      // 迟到接管场景：组件在注入前已经用原版播放器渲染完成，此时主动触发一次 update 切换为原生播放器
      if (!instance.__yawfVideoManaged && getConfigBoolean('enhance::nativeVideo') && !instance.__yawfLateChecked) {
        instance.__yawfLateChecked = true;
        const probeMedia = extractMediaDescriptor(instance, instance.subTree);
        if (probeMedia && !probeMedia.isLive && probeMedia.tiers.length) {
          videoInstances.add(instance);
          instance.update?.();
          syncInstanceDom(instance);
          Promise.resolve().then(() => syncInstanceDom(instance));
          return;
        }
      }
      syncInstanceDom(instance);
    };
    onVideoUnmountedFn = instance => {
      if (videoInstances.has(instance)) {
        const el = instance.subTree?.el || instance.vnode?.el;
        if (el && el.nodeType === 1) cleanupWrapBeforeRemove(el);
        videoInstances.delete(instance);
      }
    };

    const syncExpandButtonVisibility = () => {
      document.documentElement?.classList?.toggle('yawf-hide-video-expand', !getConfigBoolean('enhance::videoExpandButton'));
    };
    syncExpandButtonVisibility();
    appReady.then(syncExpandButtonVisibility);

    // 响应配置即时热更新
    onConfigChange(['enhance::nativeVideo'], () => {
      const enabled = getConfigBoolean('enhance::nativeVideo');
      if (!enabled) closeActiveTheaterModal();
      videoInstances.forEach(ins => {
        const el = ins.subTree?.el || ins.vnode?.el;
        if (!enabled && el && el.nodeType === 1) {
          // 切回原版播放器前清空自建 DOM，交还给 Vue 重新挂载原版子组件
          cleanupWrapBeforeRemove(el);
          const ownWrap = el.querySelector(':scope > .yawf-native-video-wrap');
          if (ownWrap) ownWrap.remove();
          el.removeAttribute('data-yawf-native-video-host');
          el.removeAttribute('data-yawf-in-modal');
        }
        try { ins.update?.(); } catch { /* ignore */ }
        if (enabled) {
          syncInstanceDom(ins);
          Promise.resolve().then(() => syncInstanceDom(ins));
        }
      });
    });
    onConfigChange(['enhance::videoQuality'], () => {
      const pref = getConfigString('enhance::videoQuality') || 'best';
      mountedVideos.forEach(video => {
        video.__yawfWrap?.__yawfApplyGlobalQuality?.(pref);
      });
    });
    onConfigChange(['enhance::videoVolume', 'enhance::videoMuted', 'enhance::videoVolumeRemember'], () => {
      mountedVideos.forEach(video => {
        if (video.paused) applyConfiguredVolumeToVideo(video);
      });
    });
    onConfigChange(['enhance::videoPauseOutOfView'], () => {
      if (getConfigBoolean('enhance::videoPauseOutOfView')) {
        checkAllPlayingVideosInViewport();
      }
    });
    onConfigChange(['enhance::videoExpandButton'], syncExpandButtonVisibility);
  };

  if (!isNonV7Subdomain()) {
    setupNativeVideoPlayer();
  }
  //#endregion

  // 所有组件生命周期监听器注册完毕后，绑定同步接管钩子（若此时已捕获到已挂载的 Vue 3 实例则立即回溯接管）
  onVueAppCapturedSync = bootstrapVueApp;
  if (capturedAppInstance) {
    bootstrapVueApp(capturedAppInstance);
  }
  appReady.then(bootstrapVueApp);

};
//#endregion

//#region CONTENT SCRIPT — 优先判定 V7 域并执行页面早注入，再初始化配置界面
try {
  if (typeof GM_getValue !== 'function') throw Error();
  if (typeof GM_setValue !== 'function') throw Error();
  if (typeof GM_addValueChangeListener !== 'function') throw Error();
  if (typeof GM_removeValueChangeListener !== 'function') throw Error();
} catch (e) {
  console.error('[yyawf] 当前脚本管理器环境缺少必需的 GM_* 存储接口。');
}

const isNonV7SubdomainContent = () => {
  const host = location.hostname;
  if (host && host !== 'weibo.com' && host !== 'www.weibo.com') return true;
  const path = location.pathname || '';
  return /^\/(login\.php|signup|a\/bind)/i.test(path);
};

const isConfigValueEqualContent = (a, b) => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
};

const readAllConfigSafe = () => {
  try {
    const config = GM_getValue(configKey);
    if (config && typeof config === 'object') return config;
  } catch { /* ignore */ }
  return {};
};
const writeAllConfigSafe = nextConfig => {
  try {
    GM_setValue(configKey, nextConfig);
    return nextConfig;
  } catch { /* ignore */ }
  return {};
};

const handlers = {}, handle = (key, method) => handlers[key] = method;
const invokePageScript = function (method, data) {
  const event = new CustomEvent(messageKey + 'PAGE', { detail: { method, data } });
  document.dispatchEvent(event);
};

let currentKnownProfileId = '';
const appReady = new Promise(resolve => {
  handle('ready', data => {
    if (data?.profileId) currentKnownProfileId = data.profileId;
    resolve();
  });
});

handle('config', ({ profileId }) => {
  if (profileId) currentKnownProfileId = profileId;
  configDialog(profileId || currentKnownProfileId || 'default');
});
handle('profileIdResult', ({ profileId }) => {
  if (profileId) currentKnownProfileId = profileId;
});

let lastWrittenBatch = null;
handle('setConfigBatch', ({ profileId, entries }) => {
  if (!profileId || !entries || typeof entries !== 'object') return;
  const all = readAllConfigSafe();
  const prevProfile = all[profileId] ?? {};
  let changed = false;
  const keys = Object.keys(entries);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!isConfigValueEqualContent(prevProfile[k], entries[k])) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  lastWrittenBatch = { profileId, entries };
  writeAllConfigSafe({ ...all, [profileId]: { ...prevProfile, ...entries } });
});

const isNonV7Page = isNonV7SubdomainContent();

if (!isNonV7Page) {
  document.addEventListener(messageKey + 'CONTENT', event => {
    if (!event?.detail) return;
    const { method, data } = event.detail;
    handlers[method]?.(data);
  });

  // 立即注入页面脚本（赶在页面后续脚本创建 Vue 实例前完成拦截；先已注册 ready 监听器避免迟到回溯同步事件丢失）
  (function injectPagePayloadImmediately() {
    const initialConfig = readAllConfigSafe();
    const serializedArgs = [initialConfig, messageKey, DEFAULT_CONFIG].map(x => JSON.stringify(x)).join(',');
    const payload = `void(${pageScriptMain.toString()}(${serializedArgs}))`;
    try {
      if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow.eval === 'function') {
        unsafeWindow.eval(payload);
        return;
      }
    } catch { /* CSP fallback below */ }
    try {
      const script = document.createElement('script');
      script.textContent = payload;
      const parent = document.documentElement || document.head;
      if (parent) {
        parent.appendChild(script);
        script.remove();
        return;
      }
    } catch { /* direct call fallback below */ }
    try {
      if (typeof unsafeWindow !== 'undefined') {
        pageScriptMain.call(unsafeWindow, initialConfig, messageKey, DEFAULT_CONFIG);
      }
    } catch (err) {
      console.error('[yyawf] 页面注入失败：', err);
    }
  }());

  // 全局监听存储变更并实时同步到页面脚本（同页批量写入走增量广播，跨标签/设置弹框走全量同步）
  try {
    GM_addValueChangeListener(configKey, () => {
      if (lastWrittenBatch) {
        const batch = lastWrittenBatch;
        lastWrittenBatch = null;
        invokePageScript('configUpdate', { profileId: batch.profileId, changedEntries: batch.entries });
      } else {
        invokePageScript('configUpdate', { allConfig: readAllConfigSafe() });
      }
    });
  } catch { /* ignore */ }
}

// 注册油猴扩展菜单命令入口
if (typeof GM_registerMenuCommand === 'function') {
  try {
    GM_registerMenuCommand('药方 (YAWF) 设置', () => {
      if (!isNonV7Page) invokePageScript('requestProfileId');
      const fallbackUid = currentKnownProfileId ||
        (typeof unsafeWindow !== 'undefined' && (unsafeWindow.$CONFIG?.user?.idstr || unsafeWindow.$CONFIG?.uid)) ||
        'default';
      configDialog(String(fallbackUid));
    });
  } catch { /* ignore */ }
}

let xhrIndex = 0;
const xhrFly = new Map();
handle('xhrDone', ({ id, response }) => {
  xhrFly.get(id)?.(response);
  xhrFly.delete(id);
});
const xhr = new Proxy({}, {
  get(_, name) {
    return async config => {
      const id = ++xhrIndex;
      const resp = new Promise(resolve => {
        xhrFly.set(id, resolve);
      });
      invokePageScript('xhr', { id, name, config });
      return resp;
    };
  },
});

//#region 基本 UI 组件
const dialogStack = [];
/**
 * 显示一个对话框
 * @param {{
 *   id: string;
 *   title: string;
 *   render: Function;
 *   button?: { [type: string]: Function? }?,
 *   onShow?: (() => void);
 *   onHide?: (() => void);
 * }}
 */
const uiDialog = function ({ id, title, render, button, onShow, onHide }) {
  // 初始化 DOM
  const template = document.createElement('template');
  template.innerHTML = /* html */`
<div class="woo-box-flex woo-box-alignCenter woo-box-justifyCenter woo-modal-wrap woo-modal-an--pop-enter">
  <div class="woo-modal-main yawf-dialog">
    <i class="woo-font woo-font--cross yawf-dialog-close"></i>
    <div class="woo-box-flex woo-box-column woo-box-alignCenter woo-dialog-main" aria-modal="true" tabindex="0" role="alertdialog">
      <div class="woo-dialog-title yawf-dialog-title"></div>
      <div class="woo-dialog-body yawf-dialog-content">
      </div>
      <div class="woo-dialog-ctrl yawf-dialog-buttons">
        <button class="woo-button-main woo-button-line woo-button-default woo-button-m woo-button-round woo-dialog-btn yawf-dialog-button-cancel"><span class="woo-button-wrap"><span class="woo-button-content"></span></span></button>
        <button class="woo-button-main woo-button-flat woo-button-primary woo-button-m woo-button-round woo-dialog-btn yawf-dialog-button-ok"><span class="woo-button-wrap"><span class="woo-button-content"></span></span></button>
      </div>
    </div>
  </div>
  <div class="woo-modal-mask yawf-dialog-mask"></div>
</div>
`;
  const container = document.importNode(template.content.firstElementChild, true);
  const dialog = container.querySelector('.yawf-dialog') || container;
  dialog.id = id;
  const titleNode = dialog.querySelector('.yawf-dialog-title');
  const buttonCollectionNode = dialog.querySelector('.yawf-dialog-buttons');
  const okButton = dialog.querySelector('.yawf-dialog-button-ok');
  const cancelButton = dialog.querySelector('.yawf-dialog-button-cancel');
  const closeButton = dialog.querySelector('.yawf-dialog-close');
  const mask = container.querySelector('.yawf-dialog-mask');
  const contentNode = dialog.querySelector('.yawf-dialog-content');
  // 填入内容
  titleNode.textContent = title;
  titleNode.classList.add('woo-dialog-bar');
  okButton.textContent = '确定';
  cancelButton.textContent = '取消';
  closeButton.title = '关闭';
  render(contentNode, Object.assign({}, ...[
    { close: closeButton },
    button?.ok ? { ok: okButton } : {},
    button?.cancel ? { cancel: cancelButton } : {},
  ]));
  // 定位对话框的位置
  const lastPos = { x: 0, y: 0 };
  const setPos = function ({ x, y }) {
    const left = Math.min(Math.max(0, x), document.body.clientWidth - dialog.clientWidth - 2);
    const top = Math.min(Math.max(0, y), document.body.clientHeight - dialog.clientHeight - 2);
    if (left + 'px' !== dialog.style.left) dialog.style.left = left + 'px';
    if (top + 'px' !== dialog.style.top) dialog.style.top = top + 'px';
    return Object.assign(lastPos, { x: left, y: top });
  };
  // 网页滚动时维持在页面内
  const resetPos = () => { setPos(lastPos); };
  const dragMoveStart = (function mouseDrag() {
    const mouseStart = {};
    // 拖拽移动
    const dragMove = event => {
      setPos({
        x: event.screenX - mouseStart.x,
        y: event.screenY - mouseStart.y,
      });
    };
    // 拖拽结束
    const dragMoveDone = function () {
      document.removeEventListener('mousemove', dragMove);
      document.removeEventListener('mouseup', dragMoveDone);
      dialog.classList.remove('yawf-drag');
      if (dialog.releaseCapture) { dialog.releaseCapture(); }
    };
    // 开始拖拽
    const dragMoveStart = function (e) {
      Object.assign(mouseStart, {
        x: e.screenX - lastPos.x,
        y: e.screenY - lastPos.y,
      });
      document.addEventListener('mousemove', dragMove);
      document.addEventListener('mouseup', dragMoveDone);
      dialog.classList.add('yawf-drag');
    };
    return dragMoveStart;
  }());
  // 标题栏可以拖拽
  if (titleNode) {
    titleNode.addEventListener('mousedown', dragMoveStart);
  }
  // 背景遮罩
  // 响应鼠标
  if (!button?.ok && !button?.cancel) {
    buttonCollectionNode.parentNode.removeChild(buttonCollectionNode);
  } else {
    if (button.ok) okButton.addEventListener('click', event => {
      if (!event.isTrusted) return;
      button.ok();
    });
    else buttonCollectionNode.removeChild(okButton);
    if (button.cancel) cancelButton.addEventListener('click', event => {
      if (!event.isTrusted) return;
      button.cancel();
    });
    else buttonCollectionNode.removeChild(cancelButton);
  }
  closeButton.addEventListener('click', event => {
    if (!event.isTrusted) return;
    (button?.close ?? hide)();
  });
  mask.addEventListener('click', event => {
    if (!event.isTrusted) return;
    (button?.close ?? hide)();
  });
  // 响应按键
  /** @type {KeyboardEvent} */
  const keys = event => {
    if (!event.isTrusted) return;
    if (dialogStack[dialogStack.length - 1] !== dialog) return;
    const code = event.keyCode;
    if (code === 13 && button && button.ok) button.ok(event);
    else if (code === 27) {
      (button?.cancel ?? button?.close ?? hide)(event);
    } else return;
    event.stopPropagation();
    event.preventDefault();
  };
  const stopKeys = event => {
    event.stopPropagation();
  };
  // 关闭对话框
  const hide = function () {
    onHide?.();
    container.classList.add('woo-modal-an--pop-leave-to');
    document.removeEventListener('keydown', keys);
    container.removeEventListener('keypress', stopKeys);
    document.removeEventListener('scroll', resetPos);
    window.removeEventListener('resize', resetPos);
    setTimeout(function () { container.remove(); }, 200);
    dialogStack.splice(dialogStack.indexOf(dialog), 1);
  };
  const resetPosition = function ({ x, y } = {}) {
    if (x == null) x = (window.innerWidth - dialog.clientWidth) / 2;
    if (y == null) y = (window.innerHeight - dialog.clientHeight) / 2;
    setPos({ x, y });
  };
  // 显示对话框
  const show = function ({ x, y } = {}) {
    document.body.appendChild(container);
    resetPosition({ x, y });
    document.addEventListener('keydown', keys);
    container.addEventListener('keypress', stopKeys);
    document.addEventListener('scroll', resetPos);
    window.addEventListener('resize', resetPos);
    document.activeElement?.blur?.();
    setTimeout(function () {
      container.classList.remove('woo-modal-an--pop-enter');
    }, 200);
    dialogStack.push(dialog);
    onShow?.();
  };
  return { hide, show, resetPosition, dom: dialog };
};
const wooDialogFly = new Map();
let wooDialogIndex = 0;
const wooDialog = function (config) {
  const id = ++wooDialogIndex;
  const resp = new Promise(resolve => {
    wooDialogFly.set(id, resolve);
  });
  invokePageScript('dialog', { id, config });
  return resp;
};
handle('dialogDone', ({ id, response }) => {
  wooDialogFly.get(id)?.(response);
  wooDialogFly.delete(id);
});
//#endregion

//#region 设置界面
let $contentStyle;
const ensureContentStyle = () => {
  if ($contentStyle) return;
  $contentStyle = document.createElement('style');
  $contentStyle.id = 'yawf_content_style';
  (document.head || document.documentElement || document.body)?.appendChild($contentStyle);
  $contentStyle.textContent = /* css */`
.yawf-dialog.yawf-dialog { position: fixed; transition: none; }
.yawf-dialog .woo-dialog-main { max-width: none; padding-bottom: 0; }
.yawf-dialog-text { max-width: 400px; }
.yawf-dialog-title { cursor: move; margin-bottom: 0; }
.yawf-dialog-content { padding: 0; }
.yawf-dialog-outer { position: fixed; top: 0px; left: 0px; width: 100%; height: 100%; background: none repeat scroll 0% 0% rgb(0, 0, 0); opacity: 0.3; z-index: 9999; }
.yawf-dialog.yawf-drag { opacity: 0.67; user-select: none; transition: none; }
.yawf-bubble { max-width: 400px; font-size: 14px; padding: 8px 16px; box-sizing: border-box; }
.yawf-dialog-close { padding: 8px; position: absolute; top: 10px; right: 10px; z-index: 1; cursor: pointer; }

.yawf-config { width: 800px; font-size: 14px; color: var(--w-main); background: var(--frame-background); }

.yawf-tabs { display: flex; width: 100%; height: 480px; overflow: hidden; }
.yawf-tab-list { width: 160px; padding: 20px 0; box-sizing: border-box; border-right: 1px solid var(--w-dividing-line); }
.yawf-tab-item { display: block; font: inherit; width: 100%; height: 40px; line-height: 40px; margin: 0; padding: 0 20px; background: none; border: none; cursor: pointer; text-align: left; color: var(--w-main); }
.yawf-tab-item:hover { background: var(--w-hover); }
.yawf-tab-item.yawf-current { font-weight: bold; color: var(--w-main); box-shadow: -2px 0 0 var(--w-brand) inset; background: var(--w-card-background); }
.yawf-tab-content { flex: 1; padding: 10px 20px 20px; max-height: 480px; overflow: auto; box-sizing: border-box; background: var(--w-card-background); }
.yawf-tab { display: none; min-height: 400px; color: var(--w-main); }
.yawf-tab.yawf-current { display: block; }

.yawf-group-title { display: block; font-weight: bold; margin: 15px 10px 5px; }
.yawf-rule { display: block; margin: 8px 20px; }
.yawf-rule-sub { margin-left: 40px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.yawf-rule-hint { margin: 4px 20px 10px 40px; font-size: 12px; opacity: 0.72; line-height: 1.5; }
.yawf-compact-group .yawf-group-content { display: grid; grid-template-columns: 1fr 1fr 1fr; }

.yawf-checkbox-wrap { display: inline-block; position: relative; width: var(--w-checkbox-size, 14px); height: var(--w-checkbox-size, 14px); overflow: hidden; margin-right: 6px; vertical-align: -2px; }
.yawf-checkbox { position: absolute; left: -100px; }
.yawf-checkbox-icon { position: absolute; top: 0; left: 0; right: 0; bottom: 0; border: 1px solid var(--w-checkbox-border, #999); color: var(--w-checkbox-check-color, #ff8200); }
.yawf-checkbox-icon svg { position: absolute; top: -1px; left: -1px; right: -1px; bottom: -1px; }
.yawf-checkbox:not(:checked) ~ .yawf-checkbox-icon svg { display: none; }
label:hover .yawf-checkbox-wrap .yawf-checkbox-icon,
.yawf-checkbox-wrap:hover .yawf-checkbox-icon { border-color: var(--w-checkbox-check-color, #ff8200); }

.yawf-select {
  font: inherit;
  height: 28px;
  padding: 0 10px;
  border-radius: 4px;
  border: 1px solid var(--w-b-line-default-border, rgba(128, 128, 128, 0.35));
  background: var(--w-card-background, #fff);
  color: var(--w-main, #333);
  outline: none;
  cursor: pointer;
}
.yawf-select:focus { border-color: var(--w-brand, #ff8200); }

.yawf-range-wrap { display: inline-flex; align-items: center; gap: 8px; vertical-align: middle; }
.yawf-range { width: 150px; accent-color: var(--w-brand, #ff8200); cursor: pointer; }
.yawf-range-value { display: inline-block; min-width: 42px; font-variant-numeric: tabular-nums; }

.yawf-collection-list { display: block; margin: 5px; padding: 0; list-style: none; }
.yawf-collection-item { padding: 0 5px 0 20px; min-width: 0; height: 20px; overflow: hidden; text-overflow: ellipsis; cursor: default; display: inline-block; position: relative; margin-left: 8px; border: 1px solid var(--w-b-line-default); border-radius: 2px; background: var(--w-card-background); line-height: 20px; vertical-align: middle; }
.yawf-collection-item-remove { display: block; position: absolute; top: 2px; left: 0; width: 20px; height: 20px; line-height: 20px; text-align: center; cursor: pointer; background: none; border: none; }
.yawf-collection-item-remove i { color: var(--w-fonticon); }
.yawf-collection-item-content { max-width: 500px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; display: inline-block; }
.yawf-collection-form { display: contents; align-items: center; margin: 5px 0; }
.yawf-collection-form .woo-input-wrap { flex: 1; margin-right: 4px; }
.yawf-collection-input { width: 100%; height: 20px; box-sizing: border-box; padding-left: var(--w-input-indent, 4px); padding-right: var(--w-input-indent, 4px); }
.yawf-users-list { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
.yawf-users-list .yawf-collection-item { padding-left: 60px; height: 50px; margin: 0; }
.yawf-users-list .yawf-collection-item .yawf-collection-item-remove { position: static; float: right; margin: 5px; }
.yawf-users-list .yawf-collection-item .yawf-collection-item-content { display: inline; word-break: break-all; white-space: pre-wrap; line-height: 20px; }
.yawf-users-list .yawf-collection-item .yawf-user-avatar { position: absolute; top: 0; left: 0; width: 50px; height: 50px; }
.yawf-users-list .yawf-collection-item .yawf-user-item { padding: 5px 0; }
.yawf-users-list .yawf-collection-item .yawf-user-name:not(:hover):not(:focus) { color: inherit; }
.yawf-collection-submit { padding: 4px 16px; margin: 0 4px; vertical-align: bottom; background: var(--w-b-flat-default-bg); border: 1px solid var(--w-b-line-default-border); color: var(--w-main); border-radius: 4px; cursor: pointer; }
.yawf-collection-submit:hover { background: var(--w-b-line-default-bg-hover); }

.yawf-collection-auto-complete { position: absolute; top: 100%; margin-top: 4px; left: 0; width: 400px; z-index: 1; background: var(--w-card-background); color: var(--w-main); border: 1px solid var(--w-b-line-default-border); border-radius: var(--w-pop-wrap-radius); max-height: 200px; overflow: auto; }
.yawf-collection-auto-complete:empty { display: none; }
.yawf-collection-auto-complete-current { background: var(--w-pop-item-hover); }
.yawf-collection-auto-complete-item { line-height: 40px; padding: 0 10px; cursor: normal; }

.yawf-about-links a { color: var(--w-brand, #ff8200); text-decoration: none; }
.yawf-about-links a:hover { text-decoration: underline; }
`;
};

const configDialog = function (profileId) {
  if (!document.body) return;
  ensureContentStyle();
  if (document.getElementById('yawf-config')) return;
  let contentDestroy = null;
  try {
    uiDialog({
      id: 'yawf-config',
      title: '药方 (YAWF) 设置',
      render: inner => {
        contentDestroy = renderConfig(inner, profileId || 'default', CONFIG_TEMPLATE);
      },
      onHide() {
        contentDestroy?.();
      }
    }).show();
  } catch (e) { console.log('Error while showing rule dialog %o', e); }
};
const renderConfig = (container, profileId, template) => {
  const domParser = new DOMParser();
  const dom = domParser.parseFromString('<yawf-config>' + template + '</yawf-config>', 'text/html');
  /** @param {HTMLElement} o * @param {HTMLElement} n */
  const moveSubTree = (n, o) => { while (o.firstChild) n.appendChild(o.removeChild(o.firstChild)); return n; };
  const r = (t, ...args) => {
    const d = document.createElement(t);
    if (typeof args[0] === 'string') d.className = args.shift();
    if (args[0] && !Array.isArray(args[0])) ((a => Object.keys(a).forEach(k => d.setAttribute(k, a[k])))(args.shift()));
    if (Array.isArray(args[0])) ((a => a.forEach(child => d.appendChild(child)))(args.shift()));
    return d;
  };
  const t = text => new Text(text);
  /** @type {HTMLElement} */
  const main = dom.querySelector('yawf-config').cloneNode(true);
  //#region 标签页
  [...main.querySelectorAll('yawf-tabs')].forEach(tabs => {
    const tabItems = [...tabs.children].filter(item => item.matches('yawf-tab'));
    const list = r('div', 'yawf-tab-list'), content = r('div', 'yawf-tab-content');
    const containerEl = r('div', 'yawf-tabs', [list, content]);
    const highlight = index => {
      const updateHighlight = (item, i) => item.classList[i === index ? 'add' : 'remove']('yawf-current');
      [...list.children].forEach(updateHighlight);
      [...content.children].forEach(updateHighlight);
    };
    tabItems.forEach((tab, index) => {
      const button = list.appendChild(r('button', 'yawf-tab-item', { type: 'button' }, [t(tab.getAttribute('name'))]));
      moveSubTree(content.appendChild(r('div', 'yawf-tab')), tab);
      button.addEventListener('click', () => highlight(index));
    });
    tabs.parentNode.replaceChild(containerEl, tabs);
    highlight(0);
  });
  //#endregion
  //#region 设置读写
  const readConfig = () => {
    const stored = GM_getValue(configKey);
    if (stored && typeof stored === 'object') {
      stored[profileId] ??= {};
      return stored;
    }
    return writeConfig({});
  };
  const writeConfig = nextCfg => {
    try { GM_setValue(configKey, nextCfg); return nextCfg; } catch (e) { }
    try { GM_setValue(configKey, {}); } catch (e) { }
    return {};
  };
  let config = readConfig();
  const getConfig = key => {
    const val = config[profileId]?.[key];
    if (val !== undefined) return val;
    return DEFAULT_CONFIG[key];
  };
  const setConfig = (key, newValue) => {
    if (isConfigValueEqualContent(config[profileId]?.[key], newValue)) return;
    config = writeConfig({
      ...config,
      [profileId]: {
        ...(config[profileId] ?? {}),
        [key]: newValue,
      },
    });
  };
  const listenerId = GM_addValueChangeListener(configKey, () => {
    const oldConfig = config;
    const newConfig = (config = readConfig());
    const o = oldConfig[profileId] ?? {}, n = newConfig[profileId] ?? {};
    const keys = new Set([...Object.keys(o), ...Object.keys(n), ...configs.keys()]);
    keys.forEach(key => {
      const ov = o[key] !== undefined ? o[key] : DEFAULT_CONFIG[key];
      const nv = n[key] !== undefined ? n[key] : DEFAULT_CONFIG[key];
      if (!isConfigValueEqualContent(ov, nv)) {
        configs.get(key)?.forEach(c => c.onChange(nv));
      }
    });
  });
  //#endregion
  //#region 设置项
  /** @type {Map<string, ConfigItem[]>} */
  const configs = new Map();
  class ConfigItem {
    /** @param {string} key @param {HTMLElement} domEl @param {any} defaultValue */
    constructor(key, domEl, defaultValue) {
      this.key = key;
      this.dom = domEl;
      this.defaultValue = defaultValue;
      const current = getConfig(this.key);
      this.initRender(current !== undefined ? current : defaultValue);
      if (!configs.has(key)) configs.set(key, []);
      configs.get(key).push(this);
    }
    get value() {
      const v = getConfig(this.key);
      return v !== undefined ? v : this.defaultValue;
    }
    set value(newValue) { setConfig(this.key, newValue); return true; }
    initRender(value) { this.renderValue(value); }
    renderValue(value) { }
    onChange(value) { this.renderValue(value !== undefined ? value : this.defaultValue); }
  }
  class CheckboxConfigItem extends ConfigItem {
    renderValue(value) { this.dom.checked = Boolean(value); }
  }
  class SelectConfigItem extends ConfigItem {
    renderValue(value) {
      if (value !== undefined && value !== null) this.dom.value = String(value);
    }
  }
  class RangeConfigItem extends ConfigItem {
    constructor(key, domEl, valueNode, unit, defaultValue) {
      super(key, domEl, defaultValue);
      this.valueNode = valueNode;
      this.unit = unit || '';
      this.renderValue(this.value);
    }
    renderValue(value) {
      const num = Number.isFinite(Number(value)) ? Number(value) : Number(this.defaultValue ?? 100);
      this.dom.value = String(num);
      if (this.valueNode) this.valueNode.textContent = `${num}${this.unit}`;
    }
  }
  class StringsConfigItem extends ConfigItem {
    renderValue(value) {
      const existingByVal = new Map();
      for (let i = 0; i < this.dom.children.length; i++) {
        const item = this.dom.children[i];
        if (item.classList?.contains('yawf-collection-item')) {
          existingByVal.set(item.dataset.value, item);
        }
      }
      const frag = document.createDocumentFragment();
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const val = value[i];
          const exist = existingByVal.get(val);
          if (exist) {
            frag.appendChild(exist);
          } else {
            frag.appendChild(r('li', 'yawf-collection-item', { 'data-value': val }, [
              r('button', 'yawf-collection-item-remove', { type: 'button', title: '删除', 'data-key': this.key, 'data-value': val }, [r('i', 'woo-font woo-font--cross')]),
              r('div', 'yawf-collection-item-content', [this.renderItem(val)]),
            ]));
          }
        }
      }
      this.dom.textContent = '';
      this.dom.appendChild(frag);
    }
    renderItem(val) { return t(val); }
  }
  class UsersConfigItem extends StringsConfigItem {
    renderItem(val) {
      const itemContainer = r('div', 'yawf-user-item');
      xhr.userInfoById(val).then(user => {
        if (!user) return;
        itemContainer.innerHTML = '';
        itemContainer.append(
          r('img', 'yawf-user-avatar', { src: user.avatar, alt: user.screen_name }),
          r('a', 'yawf-user-name', { href: `/u/${user.idstr}`, target: '_blank' }, [
            r('span', { title: user.screen_name }, [t(user.screen_name)]),
          ])
        );
      });
      return itemContainer;
    }
  }
  const addStringItem = function (key, val) {
    const value = val.trim();
    if (!value) return null;
    const prev = Array.isArray(getConfig(key)) ? getConfig(key) : [];
    setConfig(key, prev.filter(i => i !== value).concat([value]));
    return true;
  };
  const addUserItem = async function (key, val) {
    const name = val.trim().replace(/^@/, '');
    if (!name) return null;
    const user = await xhr.userInfoByName(name, { immediate: true });
    if (!user) {
      wooDialog({ type: 'alert', message: '找不到该用户', btnConfirm: '我知道了', title: '添加用户' });
      return false;
    }
    const idstr = user.idstr;
    const prev = Array.isArray(getConfig(key)) ? getConfig(key) : [];
    setConfig(key, prev.filter(i => i !== idstr).concat([idstr]));
    return true;
  };
  // 勾选框
  [...main.querySelectorAll('yawf-checkbox')].forEach(checkbox => {
    const key = checkbox.getAttribute('key');
    const defaultValue = checkbox.hasAttribute('default')
      ? checkbox.getAttribute('default') === 'true'
      : Boolean(DEFAULT_CONFIG[key]);
    const label = r('label', 'yawf-checkbox-label', [
      r('span', 'yawf-checkbox-wrap', [
        r('input', 'yawf-checkbox', { 'data-key': key, type: 'checkbox' }),
        r('span', 'yawf-checkbox-icon'),
      ]),
    ]);
    const $input = label.querySelector('input'), $icon = label.querySelector('.yawf-checkbox-icon');
    $icon.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="currentColor" d="M0 0v16h16V0H0zm14.398 2.9a.667.667 0 0 1 .523 1.129l-8.686 8.604c-.26.258-.677.258-.937 0L1.408 8.78a.667.667 0 1 1 .939-.947l3.42 3.39 8.215-8.14a.667.667 0 0 1 .416-.182z"></path></svg>';
    moveSubTree(label, checkbox);
    checkbox.parentNode.replaceChild(label, checkbox);
    new CheckboxConfigItem(key, $input, defaultValue);
  });
  // 下拉框
  [...main.querySelectorAll('yawf-select')].forEach(select => {
    const key = select.getAttribute('key');
    const options = [...select.children].filter(o => o.matches('yawf-option'));
    const $select = r('select', 'yawf-select', { 'data-key': key });
    const defaultValue = options.find(o => o.hasAttribute('default'))?.getAttribute('value') ?? DEFAULT_CONFIG[key];
    options.forEach(opt => {
      $select.appendChild(r('option', 'yawf-option', { value: opt.getAttribute('value') }, [t(opt.textContent)]));
    });
    select.parentNode.replaceChild($select, select);
    new SelectConfigItem(key, $select, defaultValue);
  });
  // 滑块
  [...main.querySelectorAll('yawf-range')].forEach(range => {
    const key = range.getAttribute('key');
    const min = range.getAttribute('min') ?? '0';
    const max = range.getAttribute('max') ?? '100';
    const step = range.getAttribute('step') ?? '1';
    const unit = range.getAttribute('unit') ?? '';
    const defaultValue = Number(range.getAttribute('default') ?? DEFAULT_CONFIG[key] ?? 100);
    const $input = r('input', 'yawf-range', { 'data-key': key, 'data-unit': unit, type: 'range', min, max, step });
    const $val = r('span', 'yawf-range-value', [t(`${defaultValue}${unit}`)]);
    const $wrap = r('span', 'yawf-range-wrap', [$input, $val]);
    range.parentNode.replaceChild($wrap, range);
    new RangeConfigItem(key, $input, $val, unit, defaultValue);
  });
  // 字符串列表和用户列表
  [...main.querySelectorAll('yawf-strings, yawf-users')].forEach(strings => {
    const isUsers = strings.matches('yawf-users');
    const key = strings.getAttribute('key');
    const $ul = r('ul', 'yawf-collection-list yawf-strings-list ' + (isUsers ? 'yawf-users-list' : ''), { 'data-key': key });
    strings.parentNode.replaceChild($ul, strings);
    if (isUsers) new UsersConfigItem(key, $ul, []);
    else new StringsConfigItem(key, $ul, []);
  });
  [...main.querySelectorAll('yawf-strings-input, yawf-users-input')].forEach(stringsInput => {
    const key = stringsInput.getAttribute('key');
    const isUsers = stringsInput.matches('yawf-users-input');
    const $form = r('form', 'yawf-collection-form yawf-strings-form ' + (isUsers ? 'yawf-users-form' : ''), { 'data-key': key }, [
      r('div', 'woo-input-wrap', [r('input', 'yawf-collection-input woo-input-main', { type: 'text' })]),
      r('button', 'yawf-collection-submit woo-button-main woo-button-line woo-button-primary woo-button-s woo-button-round', { type: 'submit' }, [t('添加')]),
    ]);
    stringsInput.parentNode.replaceChild($form, stringsInput);
  });
  //#endregion
  //#region 界面
  [...main.querySelectorAll('yawf-rule')].forEach(rule => {
    const $rule = moveSubTree(r('div', 'yawf-rule'), rule);
    if (rule.className) $rule.className += ' ' + rule.className;
    rule.parentNode.replaceChild($rule, rule);
  });
  [...main.querySelectorAll('yawf-group')].forEach(group => {
    const name = group.getAttribute('name');
    const $group = r('div', 'yawf-group', [
      r('div', 'yawf-group-title', [t(name)]),
      moveSubTree(r('div', 'yawf-group-content'), group),
    ]);
    if (group.className) $group.className += ' ' + group.className;
    group.parentNode.replaceChild($group, group);
  });
  // 事件处理
  let rangeDebounceTimer = null;
  const root = moveSubTree(container.appendChild(r('div', 'yawf-config')), main);
  root.addEventListener('change', e => {
    const el = e.target;
    const key = el?.dataset?.key;
    if (!key) return;
    if (el.matches('input.yawf-checkbox')) {
      setConfig(key, el.checked);
    } else if (el.matches('select.yawf-select')) {
      setConfig(key, el.value);
    } else if (el.matches('input.yawf-range')) {
      clearTimeout(rangeDebounceTimer);
      setConfig(key, Number(el.value));
    }
  });
  root.addEventListener('input', e => {
    const el = e.target;
    const key = el?.dataset?.key;
    if (key && el.matches('input.yawf-range')) {
      const valNode = el.parentElement?.querySelector('.yawf-range-value');
      if (valNode) valNode.textContent = `${el.value}${el.dataset.unit ?? ''}`;
      clearTimeout(rangeDebounceTimer);
      rangeDebounceTimer = setTimeout(() => {
        setConfig(key, Number(el.value));
      }, 80);
    }
  });
  root.addEventListener('click', e => {
    const el = e.target.closest('button');
    const key = el?.dataset?.key;
    if (!key) return;
    if (el?.matches('button.yawf-collection-item-remove')) {
      const value = el.dataset.value;
      const prev = Array.isArray(getConfig(key)) ? getConfig(key) : [];
      setConfig(key, prev.filter(i => i !== value));
    }
  });
  root.addEventListener('submit', async e => {
    const el = e.target;
    const key = el?.dataset?.key;
    if (!key) return;
    if (el.matches('form.yawf-collection-form')) {
      e.preventDefault();
      const input = el.querySelector('input.yawf-collection-input');
      const isUsers = input.matches('.yawf-users-form input.yawf-collection-input');
      input.disabled = true;
      const addItem = await (isUsers ? addUserItem(key, input.value) : addStringItem(key, input.value));
      input.disabled = false;
      if (addItem !== false) input.value = '';
      input.focus();
      const autoComplete = input.nextSibling;
      if (autoComplete) autoComplete.innerHTML = '';
    }
  });
  const renderAutoComplete = async el => {
    const valueSnapshot = el.value;
    const val = valueSnapshot.trim().replace(/^@/, '').trim();
    const autoComplete = el.nextSibling;
    /** @type {Array} */
    const users = await xhr.searchUsers(val);
    if (el.value !== valueSnapshot || !autoComplete) return;
    autoComplete.innerHTML = '';
    const candidates = users.map(user => (
      autoComplete.appendChild(r('div', 'yawf-collection-auto-complete-item', { 'data-value': user.screen_name }, [t(user.screen_name)]))
    ));
    candidates[0]?.classList.add('yawf-collection-auto-complete-current');
  };
  root.addEventListener('focusin', event => {
    const el = event.target;
    if (el.matches('.yawf-users-form input.yawf-collection-input')) {
      if (!el.nextSibling?.matches('.yawf-collection-auto-complete')) {
        el.parentNode.insertBefore(r('div', 'yawf-collection-auto-complete'), el.nextSibling);
      }
      renderAutoComplete(el);
    }
  });
  root.addEventListener('focusout', event => {
    const el = event.target;
    if (el instanceof HTMLElement && el.matches('.yawf-users-form input.yawf-collection-input')) {
      const autoComplete = el.nextSibling;
      if (!(autoComplete instanceof HTMLElement) || !autoComplete.matches('.yawf-collection-auto-complete')) return;
      autoComplete.parentNode.removeChild(autoComplete);
    }
  });
  root.addEventListener('input', event => {
    const el = event.target;
    if (el instanceof HTMLElement && el.matches('.yawf-users-form input.yawf-collection-input')) {
      const autoComplete = el.nextSibling;
      if (!(autoComplete instanceof HTMLElement) || !autoComplete.matches('.yawf-collection-auto-complete')) return;
      autoComplete.innerHTML = '';
      if (!event.isComposing) renderAutoComplete(el);
    }
  });
  root.addEventListener('keydown', event => {
    const el = event.target;
    if (el instanceof HTMLElement && el.matches('.yawf-users-form input.yawf-collection-input')) {
      const autoComplete = el.nextSibling;
      if (!(autoComplete instanceof HTMLElement) || !autoComplete.matches('.yawf-collection-auto-complete')) return;
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = [...autoComplete.children].filter(item => item.matches('.yawf-collection-auto-complete-item'));
        if (!items.length) return;
        const current = items.find(item => item.matches('.yawf-collection-auto-complete-current'));
        const currentIndex = items.indexOf(current);
        if (current) current.classList.remove('yawf-collection-auto-complete-current');
        const next = event.key === 'ArrowDown' ?
          currentIndex >= 0 && currentIndex < items.length - 1 ? currentIndex + 1 : 0 :
          currentIndex > 0 && currentIndex <= items.length - 1 ? currentIndex - 1 : items.length - 1;
        items[next].classList.add('yawf-collection-auto-complete-current');
        items[next].scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter') {
        const current = autoComplete.querySelector('.yawf-collection-auto-complete-current');
        if (current) el.value = current.dataset.value;
      }
    }
  });
  root.addEventListener('mousemove', event => {
    const el = event.target;
    if (el instanceof HTMLElement && el.closest('.yawf-collection-auto-complete-item')) {
      const item = el.closest('.yawf-collection-auto-complete-item');
      const list = item.parentNode;
      const current = list.querySelector('.yawf-collection-auto-complete-current');
      if (item !== current) {
        current?.classList.remove('yawf-collection-auto-complete-current');
        item.classList.add('yawf-collection-auto-complete-current');
      }
    }
  });
  root.addEventListener('mousedown', async event => {
    const el = event.target;
    if (el instanceof HTMLElement && el.closest('.yawf-collection-auto-complete-item')) {
      const item = el.closest('.yawf-collection-auto-complete-item');
      const list = item.parentNode;
      const input = list.previousSibling;
      const form = input.closest('.yawf-collection-form');
      const value = item.dataset.value;
      const key = form.dataset.key;
      if (input && form) {
        input.disabled = true;
        const addItem = await addUserItem(key, value);
        input.disabled = false;
        if (addItem !== false) input.value = '';
        input.focus();
      }
    }
  });
  //#endregion
  return () => {
    try { GM_removeValueChangeListener(listenerId); } catch { /* ignore */ }
    configs.clear();
  };
};
//#endregion

//#region 配置界面模板
const CONFIG_TEMPLATE = /* html */`
<yawf-tabs>
  <yawf-tab name="微博过滤">
    <yawf-group name="过滤规则">
      <yawf-rule id="filter::keywords">
        <div>关键字 <yawf-strings-input key="filter::keywords" /></div>
        <div><yawf-strings key="filter::keywords" /></div>
      </yawf-rule>
      <p>此处的关键字会被应用于微博和评论，关键字会匹配全文，包括话题和@的用户。</p>
      <yawf-rule id="filter::authors">
        <div>作者 <yawf-users-input key="filter::authors" /></div>
        <div><yawf-users key="filter::authors" /></div>
      </yawf-rule>
      <p>此处的作者会被应用于微博的作者、转发原作者、共著作者等用户。</p>
    </yawf-group>
  </yawf-tab>
  <yawf-tab name="功能增强">
    <yawf-group name="首页与左侧导航栏">
      <yawf-rule id="enhance::defaultLatestWeibo">
        <yawf-checkbox key="enhance::defaultLatestWeibo" default="true">打开或返回微博首页时默认进入「最新微博」</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::leftNavFav">
        <yawf-checkbox key="enhance::leftNavFav" default="true">在首页左侧栏显示「我的收藏」快捷入口</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::leftNavLike">
        <yawf-checkbox key="enhance::leftNavLike" default="true">在首页左侧栏显示「我的赞」快捷入口</yawf-checkbox>
      </yawf-rule>
      <p class="yawf-rule-hint">启用默认进入「最新微博」后，打开或从其他页面返回首页将自动切换到按时间排序的「最新微博」，手动点击左侧栏「全部关注」时仍可正常停留查看；快捷入口将插入在首页左栏主导航区末尾（「自定义分组」上方），自动适配深浅色模式并避免与已有入口重复。</p>
    </yawf-group>
    <yawf-group name="视频播放">
      <yawf-rule id="enhance::nativeVideo">
        <yawf-checkbox key="enhance::nativeVideo" default="true">使用浏览器原生视频播放器（去自动播放与结束自动连播）</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::videoQuality" class="yawf-rule-sub">
        <span>默认清晰度偏好：</span>
        <yawf-select key="enhance::videoQuality">
          <yawf-option value="best" default>最高可用画质</yawf-option>
          <yawf-option value="1080">1080P（超清）</yawf-option>
          <yawf-option value="720">720P（高清）</yawf-option>
          <yawf-option value="480">480P（标清）</yawf-option>
          <yawf-option value="auto">自动（默认流）</yawf-option>
        </yawf-select>
      </yawf-rule>
      <yawf-rule id="enhance::videoVolume" class="yawf-rule-sub">
        <span>当前 / 初始音量：</span>
        <yawf-range key="enhance::videoVolume" min="0" max="100" step="1" default="100" unit="%" />
      </yawf-rule>
      <yawf-rule id="enhance::videoVolumeRemember" class="yawf-rule-sub">
        <yawf-checkbox key="enhance::videoVolumeRemember" default="true">自动记住调节后的音量与静音状态（跨视频及刷新后保持生效）</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::videoPauseOutOfView" class="yawf-rule-sub">
        <yawf-checkbox key="enhance::videoPauseOutOfView" default="true">视频滚出可视区域（脱离当前页面视野）时自动暂停播放</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::videoExpandButton" class="yawf-rule-sub">
        <yawf-checkbox key="enhance::videoExpandButton" default="true">视频右上角显示「展开」按钮（弹出左大屏视频 + 右侧实时评论区弹层并同步进度与清晰度）</yawf-checkbox>
      </yawf-rule>
      <p class="yawf-rule-hint">鼠标悬停在视频右上角时可点击「展开」在当前页打开大屏视频与右侧微博评论区（支持发表评论、回复与给评论/回复点赞、二级回复展开与收起、自动同步播放进度与清晰度、关闭时回写进度），或即时切换清晰度（保留播放进度）；同页播放新视频时自动暂停其他视频；页面滚动使视频脱离可视区时自动暂停（画中画与全屏模式除外）；遇到直播或无直链特殊流媒体时自动保留原播放器兜底。</p>
    </yawf-group>
  </yawf-tab>
  <yawf-tab name="界面清理">
    <yawf-group name="顶栏" class="yawf-compact-group">
      <yawf-rule id="cleanup::navHome"><yawf-checkbox key="cleanup::navHome">首页</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navHot"><yawf-checkbox key="cleanup::navHot">推荐</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navTv"><yawf-checkbox key="cleanup::navTv">视频</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navMessage"><yawf-checkbox key="cleanup::navMessage">消息</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navProfile"><yawf-checkbox key="cleanup::navProfile">个人主页</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navAvatar"><yawf-checkbox key="cleanup::navAvatar">头像</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navGame"><yawf-checkbox key="cleanup::navGame">游戏</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navDarkMode"><yawf-checkbox key="cleanup::navDarkMode">日/夜模式</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::navAria"><yawf-checkbox key="cleanup::navAria">无障碍</yawf-checkbox></yawf-rule>
    </yawf-group>
    <yawf-group name="侧栏" class="yawf-compact-group">
      <yawf-rule id="cleanup::hotSearch"><yawf-checkbox key="cleanup::hotSearch">热搜</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::searchTop"><yawf-checkbox key="cleanup::searchTop">热搜置顶</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::interested"><yawf-checkbox key="cleanup::interested">可能感兴趣的人</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::creatorCenter"><yawf-checkbox key="cleanup::creatorCenter">创作者中心</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::sideFooter"><yawf-checkbox key="cleanup::sideFooter">底部链接</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::service"><yawf-checkbox key="cleanup::service">常用功能</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::followRecom"><yawf-checkbox key="cleanup::followRecom">关注推荐</yawf-checkbox></yawf-rule>
    </yawf-group>
    <yawf-group name="微博内容" class="yawf-compact-group">
      <yawf-rule id="cleanup::feedEmptyTip"><yawf-checkbox key="cleanup::feedEmptyTip">已刷完提示</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::feedSource"><yawf-checkbox key="cleanup::feedSource">来源</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::feedFollow"><yawf-checkbox key="cleanup::feedFollow">关注按钮</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::feedQr"><yawf-checkbox key="cleanup::feedQr">分享二维码</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::feedRetweet"><yawf-checkbox key="cleanup::feedRetweet">转发</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::feedLike"><yawf-checkbox key="cleanup::feedLike">点赞</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::translate"><yawf-checkbox key="cleanup::translate">翻译</yawf-checkbox></yawf-rule>
    </yawf-group>
    <yawf-group name="图标" class="yawf-compact-group">
      <yawf-rule id="cleanup::iconVerify"><yawf-checkbox key="cleanup::iconVerify">红橙黄蓝V</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::iconVip"><yawf-checkbox key="cleanup::iconVip">VIP</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::iconFans"><yawf-checkbox key="cleanup::iconFans">铁粉钻粉</yawf-checkbox></yawf-rule>
      <yawf-rule id="cleanup::iconOther"><yawf-checkbox key="cleanup::iconOther">其他</yawf-checkbox></yawf-rule>
    </yawf-group>
    <yawf-group name="个人主页" class="yawf-compact-group">
      <yawf-rule id="cleanup::profileHeader"><yawf-checkbox key="cleanup::profileHeader">顶图</yawf-checkbox></yawf-rule>
    </yawf-group>
    <yawf-group name="其他" class="yawf-compact-group">
      <yawf-rule id="cleanup::ad"><yawf-checkbox key="cleanup::ad">广告</yawf-checkbox></yawf-rule>
    </yawf-group>
  </yawf-tab>
  <yawf-tab name="关于">
    <yawf-group name="调试">
      <yawf-rule id="about::debug">
        <yawf-checkbox key="about::debug">启用调试日志</yawf-checkbox>
      </yawf-rule>
    </yawf-group>
    <yawf-group name="关于">
      <yawf-rule id="about::script" class="yawf-about-links">
        <p>当前版本为基于原作者 田生（<a href="https://github.com/tiansh/yawf/tree/yyawf" target="_blank" rel="noopener noreferrer">tiansh/yawf - yyawf 分支</a>）改造的个人非官方增强 Fork（<a href="https://github.com/qjlyg/yawf" target="_blank" rel="noopener noreferrer">qjlyg/yawf</a>）。</p>
        <p>遵循开源许可证 MPL-2.0。</p>
      </yawf-rule>
    </yawf-group>
  </yawf-tab>
</yawf-tabs>
`;
//#endregion
