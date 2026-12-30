// ==UserScript==
// @name              yyawf
// @description       新浪微博（Vue 3 版）内容过滤与界面功能增强（非官方个人增强分支，基于 tiansh/yawf）
// @namespace         https://github.com/tiansh
// @version           0.1.5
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
 * - Added left sidebar shortcuts for "我的收藏" and "我的赞"
 * - Added browser native HTML5 video player with resolution selection, volume/mute memory, out-of-view auto-pause & theater detail modal with live comments
 * - Added "功能增强" settings tab, default config support, live hot-reload, and menu command
 */

/* eslint-env browser, greasemonkey */

const configKey = 'CONFIG';
const messageKey = 'yawf-' + Array(64).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('');

const DEFAULT_CONFIG = {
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
  const kebabCase = function (word) {
    if (typeof word !== 'string') return word;
    return word.replace(/./g, (char, index) => {
      const lower = char.toLowerCase();
      if (char === lower || index === 0) return lower;
      else return '-' + lower;
    });
  };
  const wrapFunction = function (original, wrapped) {
    original.__raw__ = original;
    return new Proxy(original, {
      apply(_, thisArg, argumentsList) {
        return wrapped.apply(thisArg, argumentsList);
      },
    });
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
  handle('configUpdate', ({ allConfig }) => {
    if (!allConfig || typeof allConfig !== 'object' || !activeProfileId) return;
    const nextProfileConfig = allConfig[activeProfileId] ?? {};
    const allKeys = new Set([
      ...Object.keys(yawfConfig),
      ...Object.keys(nextProfileConfig),
      ...Object.keys(defaultConfigs),
    ]);
    const changedKeys = [];
    allKeys.forEach(key => {
      const prevVal = getConfigRaw(key);
      if (Object.prototype.hasOwnProperty.call(nextProfileConfig, key)) {
        yawfConfig[key] = nextProfileConfig[key];
      } else {
        delete yawfConfig[key];
      }
      const nextVal = getConfigRaw(key);
      if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
        changedKeys.push(key);
      }
    });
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
    const roots = [];
    const appEl = document.getElementById('app');
    if (appEl) roots.push(appEl);
    if (document.querySelectorAll) {
      document.querySelectorAll('[data-v-app]').forEach(el => roots.push(el));
    }
    if (document.body?.children) {
      for (const el of document.body.children) roots.push(el);
    }
    for (const el of roots) {
      if (el && el.__vue_app__ && el.__vue_app__.config) {
        return el.__vue_app__;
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

    // 3. 若非 V7 主站子域名则静默跳过轮询，不弹窗打扰
    if (isNonV7Subdomain()) return;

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

  //#region 过滤逻辑
  const shouldFilterFeedList = instance => {
    // 不过滤编辑历史弹框
    const getAncestor = ins => ins.parent ? [ins.parent, ...getAncestor(ins.parent)] : [];
    const ancestor = getAncestor(instance);
    if (ancestor.some(ins => kebabCase(ins.type?.name) === 'edit-history')) return false;
    return true;
  };
  const shouldFilterRCList = instance => {
    // 不过滤“@我的”页面
    const $route = instance.appContext?.config?.globalProperties?.$route;
    if ($route?.name === 'atWeibo') return false;
    return true;
  };

  const filterConfig = () => {
    return {
      keywords: getConfigStrings('filter::keywords'),
      authors: getConfigStrings('filter::authors'),
      removeAd: getConfigBoolean('cleanup::ad'),
    };
  };
  const feedFilter = function (feed, context) {
    if (!feed || typeof feed !== 'object') return { action: 'show' };
    const { keywords, authors, removeAd } = filterConfig();
    // 广告
    if (removeAd && feed.content_auth === 5) return { action: 'hide', reason: '广告' };
    // 按关键词
    const texts = [], collectText = item => {
      texts.push(item.text_raw || item.text || '');
      if (item.title_source?.name) texts.push(item.title_source.name);
      if (item.title?.text) texts.push(item.title.text);
      if (item.source) texts.push(item.source);
    };
    collectText(feed);
    const text = texts.join('\n');
    log(feed, text);
    const keywordMatch = keywords.find(keyword => keyword && text.includes(keyword));
    if (keywordMatch) return { action: 'hide', reason: `关键词“${keywordMatch}”` };
    // 按用户
    const users = [], collectUser = item => {
      if (item.user?.idstr) users.push(item.user.idstr);
      if (Array.isArray(item.cooperate_info?.cooperate_user_list)) {
        item.cooperate_info.cooperate_user_list.forEach(u => u?.idstr && users.push(u.idstr));
      }
    };
    collectUser(feed);
    log(feed, users);
    const authorMatch = authors.find(author => author !== context?.profile && users.includes(author));
    if (authorMatch) return { action: 'hide', reason: `用户“${authorMatch}”` };
    if (feed.retweeted_status) return feedFilter(feed.retweeted_status, context);
    return { action: 'show' };
  };
  const commentFilter = function (comment, context) {
    if (!comment || typeof comment !== 'object') return { action: 'show' };
    const { keywords, authors } = filterConfig();
    const text = comment.text_raw || comment.text || '';
    const keywordMatch = keywords.find(keyword => keyword && text.includes(keyword));
    if (keywordMatch) return { action: 'hide', reason: `关键词“${keywordMatch}”` };
    const user = comment.user?.idstr;
    const authorMatch = authors.find(author => author !== context?.profile && user === author);
    if (authorMatch) return { action: 'hide', reason: `用户“${authorMatch}”` };
    return { action: 'show' };
  };
  const hotSearchFilter = function (hotSearch) {
    if (!hotSearch || typeof hotSearch !== 'object') return { action: 'show' };
    const { keywords, removeAd } = filterConfig();
    if (removeAd && hotSearch.rank == null) return { action: 'hide', reason: '广告' };
    if (removeAd && hotSearch.is_ad) return { action: 'hide', reason: '广告' };
    const text = hotSearch.word || '';
    const keywordMatch = keywords.find(keyword => keyword && text.includes(keyword));
    if (keywordMatch) return { action: 'hide', reason: `关键词“${keywordMatch}”` };
    return { action: 'show' };
  };
  //#endregion

  //#region 监听组件生命周期与迟到回溯接管
  /** @type {Record<string, Record<string, Array<{ listener: Function }>>>} */
  const lifecycleListeners = {};
  const executedLifecycles = new WeakMap();

  const getComponentName = type => {
    if (!type || typeof type !== 'object' && typeof type !== 'function') return '';
    return kebabCase(type.name || type.__name || type.__refName || '');
  };

  const hasExecutedLifecycle = (instance, lifecycle) => {
    const set = executedLifecycles.get(instance);
    return Boolean(set && set.has(lifecycle));
  };
  const markExecutedLifecycle = (instance, lifecycle) => {
    let set = executedLifecycles.get(instance);
    if (!set) {
      set = new Set();
      executedLifecycles.set(instance, set);
    }
    set.add(lifecycle);
  };

  const addLifecycleListener = (lifecycles, componentName, listener) => {
    const item = { listener };
    lifecycles.match(/\S+/g).forEach(lifecycle => {
      lifecycleListeners[lifecycle] ??= {};
      lifecycleListeners[lifecycle][componentName] ??= [];
      lifecycleListeners[lifecycle][componentName].push(item);
    });
    return () => {
      lifecycles.match(/\S+/g).forEach(lifecycle => {
        const index = lifecycleListeners[lifecycle][componentName].indexOf(item);
        if (index !== -1) lifecycleListeners[lifecycle][componentName].splice(index, 1);
      });
    };
  };
  const runLifecycleListeners = (lifecycle, instance) => {
    if (!instance?.render) return;
    if ((lifecycle === 'beforeCreate' || lifecycle === 'created' || lifecycle === 'mounted') && hasExecutedLifecycle(instance, lifecycle)) {
      return;
    }
    if (lifecycle === 'beforeCreate' || lifecycle === 'created' || lifecycle === 'mounted') {
      markExecutedLifecycle(instance, lifecycle);
    }
    const name = getComponentName(instance.type);
    const listenersForAny = lifecycleListeners[lifecycle]?.['*'] ?? [];
    const listenersForComponent = lifecycleListeners[lifecycle]?.[name] ?? [];
    const listeners = [...listenersForAny, ...listenersForComponent];
    listeners.forEach(item => {
      try { item.listener(instance); } catch (E) { console.error(E); }
    });
  };
  const wrapRenderContext = wrapper => {
    const wrapping = new WeakMap(), wrapped = new WeakSet();
    return instance => {
      if (!instance || typeof instance.render !== 'function') return null;
      if (wrapped.has(instance.render)) {
        return wrapping.get(instance.render);
      } else if (wrapping.has(instance.render)) {
        return (instance.render = wrapping.get(instance.render));
      }
      const wrappedRender = wrapper(instance);
      const proxyRender = wrapFunction(instance.render, wrappedRender);
      wrapped.add(proxyRender);
      wrapping.set(instance.render, proxyRender);
      wrapping.set(proxyRender, proxyRender);
      instance.render = proxyRender;
      return wrappedRender;
    };
  };

  let baseElementVNodeProto = null;

  // 迟到加载时，对已经渲染到真实 DOM 的 VNode 树补打 class 与组件标记，使 CSS 清理规则立即生效
  const applyExtraInfoToMountedVNode = (vnode, ownerInstance) => {
    if (!vnode || typeof vnode !== 'object') return;
    if (Array.isArray(vnode)) {
      vnode.forEach(child => applyExtraInfoToMountedVNode(child, ownerInstance));
      return;
    }
    if (!baseElementVNodeProto && typeof vnode.type === 'string' && vnode.__v_isVNode) {
      baseElementVNodeProto = vnode;
    }
    const el = vnode.el;
    if (el && el.nodeType === 1) {
      if (typeof el.className === 'string' && el.className) {
        el.className.split(/\s+/).forEach(klass => {
          if (!klass || klass.includes('__yawf_')) return;
          const mapped = styleMapping.get(klass);
          if (mapped && !el.classList.contains(mapped)) {
            el.classList.add(mapped);
          }
        });
      }
    }
    if (Array.isArray(vnode.children)) {
      vnode.children.forEach(child => applyExtraInfoToMountedVNode(child, ownerInstance));
    }
  };

  const retroactivelyHookComponentTree = rootVNode => {
    const visited = new WeakSet();
    const walk = vnode => {
      if (!vnode || typeof vnode !== 'object' || visited.has(vnode)) return;
      visited.add(vnode);
      if (vnode.component) {
        const ins = vnode.component;
        if (!visited.has(ins)) {
          visited.add(ins);
          runLifecycleListeners('beforeCreate', ins);
          runLifecycleListeners('created', ins);
          if ('u' in ins && (ins.u === null || Array.isArray(ins.u))) {
            ins.u ??= [];
            ins.u.push(() => runLifecycleListeners('updated', ins));
          }
          if ('um' in ins && (ins.um === null || Array.isArray(ins.um))) {
            ins.um ??= [];
            ins.um.push(() => runLifecycleListeners('unmounted', ins));
          }
          if (ins.subTree) {
            const rootEl = ins.subTree.el;
            if (rootEl && rootEl.nodeType === 1) {
              const compName = getComponentName(ins.type) || 'unnamed-component';
              rootEl.setAttribute('__yawf_component_' + compName + '__', String(ins.uid ?? ''));
            }
            applyExtraInfoToMountedVNode(ins.subTree, ins);
            walk(ins.subTree);
          }
          if (ins.isMounted) {
            runLifecycleListeners('mounted', ins);
          }
        }
      }
      if (Array.isArray(vnode.children)) {
        vnode.children.forEach(walk);
      }
      if (Array.isArray(vnode.dynamicChildren)) {
        vnode.dynamicChildren.forEach(walk);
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

    if (hadEarlyWindowConfig) {
      log('检测到注入时 window.$CONFIG 已存在，已通过无阻塞模式完成初始化（迟到挂载=' + appCapturedLate + '）');
    }
    log('Vue 加载完成', { activeProfileId, appCapturedLate });

    app.mixin({
      beforeCreate() {
        runLifecycleListeners('beforeCreate', this?._);
      },
      created() {
        runLifecycleListeners('created', this?._);
      },
      mounted() {
        runLifecycleListeners('mounted', this?._);
      },
      beforeUpdate() {
        runLifecycleListeners('beforeUpdate', this?._);
      },
      updated() {
        runLifecycleListeners('updated', this?._);
      },
      unmounted() {
        runLifecycleListeners('unmounted', this?._);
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

  //#region DEBUG
  addLifecycleListener('mounted updated', '*', instance => {
    if (!isDebug) return;
    const el = instance.vnode?.el;
    if (el && (typeof el === 'object' || typeof el === 'function')) {
      el.__vue__ = instance;
    }
  });
  //#endregion

  //#region 渲染增加组件名称
  const styleMapping = new Map();
  const updateStyleMapping = type => {
    const $cssStyle = type?.__cssModules?.$style;
    if (!$cssStyle) return;
    const prefix = getComponentName(type);
    Object.keys($cssStyle).forEach(key => {
      styleMapping.set($cssStyle[key], '__yawf_' + prefix + '_' + key);
    });
  };
  const renderWithExtraInfo = wrapRenderContext(function (instance) {
    const properName = result => {
      if (!result) return 'unnamed-component';
      const name = getComponentName(result.type);
      if (name) return name + '--child';
      return properName(result.parent);
    };
    const render = instance.render;
    const childrenSlots = new WeakMap();
    const tagRenderResult = vnode => {
      if (typeof vnode !== 'object' || !vnode) return vnode;
      if (Array.isArray(vnode)) return vnode.map(child => tagRenderResult(child));
      if (!baseElementVNodeProto && typeof vnode.type === 'string' && vnode.__v_isVNode) {
        baseElementVNodeProto = vnode;
      }
      // 更新 ClassName
      if (typeof vnode.props?.class === 'string') {
        const classList = vnode.props.class.split(' ').flatMap(klass => {
          if (!klass || klass.includes('__yawf_')) return [];
          const mapped = styleMapping.get(klass);
          if (mapped) return [klass, mapped];
          return [klass];
        }).filter(x => x);
        vnode.props.class = classList.join(' ');
      }
      // 标记事件处理
      if (vnode.props && typeof vnode.props === 'object') {
        Object.keys(vnode.props).forEach(eventName => {
          if (!eventName.startsWith('on') || eventName.startsWith('onUpdate')) return;
          const handler = vnode.props[eventName];
          const name = (typeof handler === 'function' ? [handler.name ?? 'function'] :
            Array.isArray(handler) ? handler.flatMap(item => typeof item === 'function' ? [(item.name ?? 'function')] : []) : []
          ).map(item => item.replace(/.*\s/, '')).join(' ');
          const key = kebabCase(eventName);
          vnode.props ??= {};
          vnode.props['__yawf_event_' + key.replace(/-/g, '_') + '__'] = name;
        });
      }
      // 递归内部元素
      if (vnode.children && Array.isArray(vnode.children)) {
        vnode.children.forEach(child => {
          tagRenderResult(child);
        });
      } else if (vnode.children && typeof vnode.children === 'object') {
        Object.keys(vnode.children).forEach(key => {
          const value = vnode.children[key];
          if (typeof value !== 'function') return;
          if (childrenSlots.has(value)) {
            vnode.children[key] = childrenSlots.get(value);
          } else {
            const wrapped = wrapFunction(value, function (...args) {
              const result = value.apply(this, args);
              tagRenderResult(result);
              return result;
            });
            vnode.children[key] = wrapped;
            childrenSlots.set(value, wrapped);
          }
        });
      }
      return vnode;
    };
    return function (...args) {
      const currentInstance = this?._ || instance;
      let result = render.apply(this, args);
      if (!result || typeof result !== 'object') return result;
      if (typeof currentInstance?.__yawfTransformRender === 'function') {
        const transformed = currentInstance.__yawfTransformRender(result, args);
        if (transformed) result = transformed;
      }
      tagRenderResult(result);
      // 增加 Component Name
      if (typeof result.type === 'string') currentInstance.__renderTag = result.type;
      else currentInstance.__renderTag = null;
      result.props ??= {};
      for (let ins = currentInstance, lv = 0; ins && (!lv || typeof ins.__renderTag !== 'string'); ins = ins.parent, ++lv) {
        const name = getComponentName(ins.type) || properName(ins);
        result.props['__yawf_component_' + name + '__'] = ins.uid;
        const key = ins.vnode?.key;
        if (typeof key === 'string' || typeof key === 'number' || typeof key === 'symbol') {
          result.props['__yawf_key_' + (lv || '') + '__'] = String(key);
        }
        if (ins !== ins.parent?.children?.[0]) break;
      }
      if (result.key && (typeof result.key === 'string' || typeof result.key === 'number' || typeof result.key === 'symbol')) {
        result.props['__yawf_key__'] = String(result.key);
      }
      return result;
    };
  });
  addLifecycleListener('beforeCreate', '*', instance => {
    if (instance.type?.components && typeof instance.type.components === 'object') {
      Object.keys(instance.type.components).forEach(key => {
        const value = instance.type.components[key];
        if (value && (typeof value === 'object' || typeof value === 'function')) {
          value.__refName = key;
        }
      });
    }
    updateStyleMapping(instance.type);
    renderWithExtraInfo(instance);
  });
  // 微博的操作按钮
  addLifecycleListener('mounted updated', 'feed-toolbar', instance => {
    const el = instance.vnode?.el;
    if (!el?.querySelectorAll) return;
    [...el.querySelectorAll('.__yawf_feed-toolbar__item')].forEach(item => {
      if (item.querySelector('[__yawf_component_woo-like__]')) item.setAttribute('__yawf_feed_toolbar__', 'like');
      else {
        const i = item.querySelector('i[class*="woo-font--"]');
        const match = i?.className?.split(' ').find(cls => cls.includes('woo-font--'));
        if (match) item.setAttribute('__yawf_feed_toolbar__', match.split('--')[1]);
      }
    });
    const flex = el.querySelector('.woo-box-flex');
    if (flex?.children?.[1]) flex.children[1].setAttribute('__yawf_feed_toobar__extra__', '');
  });
  addLifecycleListener('mounted updated', 'icon-list', instance => {
    const el = instance.vnode?.el;
    if (!el?.children) return;
    // 名字旁边的 Vip 等图标
    if (instance.type?.props?.icons) {
      const icons = instance.props?.icons;
      if (Array.isArray(icons) && icons.length) {
        const children = el.children;
        icons.forEach((icon, index) => {
          children?.[index]?.setAttribute('__yawf_icon_list_item__', icon.type);
        });
      }
    }
    // 评论的操作按钮
    if (instance.type?.props?.iconsName) {
      const icons = instance.props?.iconsName;
      if (Array.isArray(icons) && icons.length) {
        const children = el.children;
        icons.forEach((icon, index) => {
          children?.[index]?.setAttribute('__yawf_comment_toolbar_item__', icon.name);
        });
      }
    }
  });
  //#endregion

  //#region 设置入口与导航实例记录
  const navComponentInstances = new Set();
  addLifecycleListener('created', 'nav', instance => {
    navComponentInstances.add(instance);
  });
  addLifecycleListener('unmounted', 'nav', instance => {
    navComponentInstances.delete(instance);
  });

  addLifecycleListener('created', 'weibo-top-nav', instance => {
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
      const wrappedHandle = (function (_configHandle) {
        return function (...args) {
          const [index] = args;
          const type = instance.setupState?.configs?.[index]?.type;
          if (type === 'yawf-config') {
            invokeContentScript('config', { profileId: activeProfileId || $CONFIG.user?.idstr || 'default' });
          } else _configHandle.apply(this, args);
        };
      }(instance.ctx.configHandle)).bind(null);
      wrappedHandle.__yawfWrapped = true;
      instance.ctx.configHandle = wrappedHandle;
    }
  });
  //#endregion

  //#region 广告与热搜固顶
  addLifecycleListener('created', 'card-hot-search', instance => {
    if (!instance.proxy?.$watch) return;
    instance.proxy.$watch(() => instance.data?.bandList, function (bandList) {
      if (!Array.isArray(bandList) || !bandList.length) return;
      const status = bandList.map(item => hotSearchFilter(item));
      if (status.some(item => item.action === 'hide')) {
        status.forEach((item, index) => { if (item.action === 'hide') log(`热搜过滤（${item.reason}）`, bandList[index]); });
        bandList.splice(0, bandList.length, ...bandList.filter((item, index) => status[index].action !== 'hide'));
      }
    }, { deep: true, immediate: true });

    instance.proxy.$watch(() => instance.data?.TopWords, function (TopWords) {
      if (!getConfigBoolean('cleanup::searchTop')) return;
      if (TopWords?.length) {
        log('清理：热搜：置顶热搜', TopWords);
        TopWords.splice(0);
      }
    }, { deep: true, immediate: true });
  });
  //#endregion

  //#region 消息流
  const filterExecutedItems = new Set();
  const filterFeedList = (feedList, context) => {
    if (!Array.isArray(feedList) || !feedList.length) return null;
    const filtered = [];
    let dirty = false;
    feedList.forEach(item => {
      if (!item || typeof item !== 'object') return;
      if (item.idstr && filterExecutedItems.has(item.idstr)) {
        filtered.push(item);
        return;
      }
      if (item.idstr) filterExecutedItems.add(item.idstr);
      const status = feedFilter(item, context);
      if (isDebug) item.__yawf_filterStatus__ = status;
      if (status.action !== 'hide') filtered.push(item);
      else {
        dirty = true;
        log(`微博过滤：${status.reason}`, item);
      }
    });
    return dirty ? filtered : null;
  };
  const filterRepostCommentList = (rcList, context) => {
    if (!Array.isArray(rcList) || !rcList.length) return null;
    const filtered = [];
    let dirty = false;
    rcList.forEach(item => {
      if (!item || typeof item !== 'object') return;
      if (item.idstr && filterExecutedItems.has(item.idstr)) {
        filtered.push(item);
        return;
      }
      if (item.idstr) filterExecutedItems.add(item.idstr);
      const isRepost = item.retweeted_status;
      if (isRepost) {
        const status = feedFilter(item, { ...context, rcList: true });
        if (status.action !== 'hide') filtered.push(item);
        else {
          dirty = true;
          log(`转发过滤：${status.reason}`, item);
        }
      } else {
        const status = commentFilter(item, context);
        if (status.action !== 'hide') {
          const subComments = item.comments;
          if (Array.isArray(subComments)) {
            const filteredSubComments = [];
            subComments.forEach(subComment => {
              const subStatus = commentFilter(subComment, context);
              if (subStatus.action !== 'hide') filteredSubComments.push(subComment);
              else log(`二级评论过滤：${subStatus.reason}`, subComment);
            });
            if (filteredSubComments.length === subComments.length) filtered.push(item);
            else {
              dirty = true;
              filtered.push({ ...item, comments: filteredSubComments });
            }
          } else {
            filtered.push(item);
          }
        } else {
          dirty = true;
          log(`评论过滤：${status.reason}`, item);
        }
      }
    });
    return dirty ? filtered : null;
  };
  const collectContext = instance => {
    const context = {};
    const $route = instance.appContext?.config?.globalProperties?.$route;
    if ($route?.name === 'profile') context.profile = $route.params?.id;
    context.uid = activeProfileId || $CONFIG.user?.idstr;
    return context;
  };
  addLifecycleListener('created', 'feed-scroll', instance => {
    if (!shouldFilterFeedList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => instance.proxy.$props?.data, feedList => {
      const filtered = filterFeedList(feedList, collectContext(instance));
      if (filtered) instance.emit('update:data', filtered);
    }, { deep: true, immediate: true });
  });
  addLifecycleListener('created', 'feed', instance => {
    if (!shouldFilterRCList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => instance.proxy.$props?.data?.rcList, rcList => {
      const filtered = filterRepostCommentList(rcList, collectContext(instance));
      if (filtered) instance.emit('update:data', { ...instance.proxy.$props.data, rcList: filtered });
    }, { deep: true, immediate: true });
  });
  addLifecycleListener('created', 'repost-coment-list', instance => {
    if (!shouldFilterRCList(instance) || !instance.proxy?.$watch) return;
    instance.proxy.$watch(() => instance.data?.list, list => {
      const filtered = filterRepostCommentList(list, collectContext(instance));
      if (filtered) instance.data.list.splice(0, instance.data.list.length, ...filtered);
    }, { immediate: true });
  });
  //#endregion

  //#region 元素清理（支持配置即时热更新）
  const cleanupStyles = {
    'cleanup::navHome': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/"] { display: none; }`,
    'cleanup::navHot': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/hot"] { display: none; }`,
    'cleanup::navTv': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/tv"] { display: none; }`,
    'cleanup::navMessage': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href="/at/weibo"] { display: none; }`,
    'cleanup::navProfile': /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] { display: none; }`,
    'cleanup::navAvatar': [
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] { text-decoration: none; }`,
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] .__yawf_ctrls_avatarItem::before { font-family: woo; content: "\\e087"; color: var(--weibo-top-nav-icon-color); font-size: 30px; }`,
      /* css */`[__yawf_component_weibo-top-nav-base__] [__yawf_component_ctrls__] a[href^="/u/"] .__yawf_ctrls_avatarItem > *{ display: none; }`,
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
    'cleanup::feedEmptyTip': /* css */`.__yawf_home_emptyPic { display: none; }`,
    'cleanup::feedSource': /* css */`.__yawf_head-info_source { display: none; }`,
    'cleanup::feedFollow': /* css */`[__yawf_component_feed__] [__yawf_component_head__] [__yawf_component_follow-btn__] { display: none; }`,
    'cleanup::feedQr': /* css */`[__yawf_feed_toobar__extra__] { display: none; }`,
    'cleanup::feedRetweet': /* css */`[__yawf_feed_toolbar__="retweet"], [__yawf_comment_toolbar_item__="retweet"] { display: none; }`,
    'cleanup::feedLike': /* css */`[__yawf_feed_toolbar__="like"], [__yawf_comment_toolbar_item__="like"] { display: none; }`,
    'cleanup::translate': /* css */`.__yawf_translate_opt { display: none; }`,
    'cleanup::iconVerify': /* css */`.woo-icon-skinSpe, .woo-icon-skinSpe + .woo-icon-frames, .woo-icon--vred, .woo-icon--vorange, .woo-icon--vyellow, .woo-icon--vblue { display: none; }`,
    'cleanup::iconVip': /* css */`[__yawf_icon_list_item__="vip"], .__yawf_woo-icon_vipimg { display: none; }`,
    'cleanup::iconFans': /* css */`.__yawf_icon-fans_fans { display: none; }`,
    'cleanup::iconOther': /* css */`.__yawf_icon-list_custom { display: none; }`,
    'cleanup::profileHeader': [
      /* css */`[__yawf_component_profile-header__] .wbpro-pos { display: none; }`,
      /* css */`[__yawf_component_profile-header__] .__yawf_profile-header_box1 { padding-top: 40px; }`,
      /* css */`[__yawf_component_profile-header__] .__yawf_profile-header_avatar2 { margin-top: 0; }`,
      /* css */`[__yawf_component_profile-header__] .__yawf_profile-header_content { padding-left: 100px; margin-top: -50px; width: 0; }`,
      /* css */`[__yawf_component_profile-header__] .__yawf_profile-header_box3 { margin-left: 126px; }`,
    ].join('\n'),
    'cleanup::ad': [
      /* css */`[__yawf_component_tips-ad__] { display: none; }`,
    ].join('\n'),
  };
  let $cleanupStyle = null;
  const syncCleanupStyles = () => {
    if (!$cleanupStyle) $cleanupStyle = mountStyleNode('yawf_cleanup_style');
    const activeCss = Object.keys(cleanupStyles)
      .filter(key => getConfigBoolean(key))
      .map(key => cleanupStyles[key])
      .join('\n');
    if ($cleanupStyle.textContent !== activeCss) {
      $cleanupStyle.textContent = activeCss;
    }
  };
  appReady.then(() => {
    syncCleanupStyles();
    onConfigChange(Object.keys(cleanupStyles), syncCleanupStyles);
  });
  //#endregion

  //#region 需求 1：左侧栏增加「我的收藏」「我的赞」快捷入口
  const setupLeftSidebarShortcuts = app => {
    const HOME_FIXED_LABELS = ['全部关注', '最新微博', '特别关注', '好友圈'];
    const ENTRY_META = {
      fav: {
        configKey: 'enhance::leftNavFav',
        label: '我的收藏',
        aliases: ['我的收藏', '收藏'],
        wooIcon: 'woo-font--navCollect',
        svg: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.75l2.88 5.84 6.45.94-4.66 4.54 1.1 6.42L12 17.46l-5.77 3.03 1.1-6.42-4.66-4.54 6.45-.94L12 2.75zm0 3.39L9.88 10.4l-4.73.69 3.42 3.33-.81 4.71L12 16.9l4.24 2.23-.81-4.71 3.42-3.33-4.73-.69L12 6.14z"/></svg>',
        routeNames: ['fav', 'collect', 'favorites'],
        pathKeywords: ['fav', 'collect', 'favorites'],
      },
      like: {
        configKey: 'enhance::leftNavLike',
        label: '我的赞',
        aliases: ['我的赞', '赞', '赞过的微博'],
        wooIcon: 'woo-font--navLike',
        svg: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.12 2.06c.58 0 1.14.24 1.53.67.53.58.74 1.39.56 2.16L14.35 8.5h5.15c1.38 0 2.5 1.12 2.5 2.5 0 .28-.05.56-.14.83l-2.32 6.84A2.5 2.5 0 0 1 17.17 20.4H7.5A2.5 2.5 0 0 1 5 17.9V10a2 2 0 0 1 2-2h1.38l3.27-5.02c.33-.58.88-.92 1.47-.92zM7 10H4.5A1.5 1.5 0 0 0 3 11.5v6.4a1.5 1.5 0 0 0 1.5 1.5H7V10zm2 .48v7.92h8.17a.5.5 0 0 0 .47-.34l2.32-6.84a.5.5 0 0 0-.46-.72h-6.64a1 1 0 0 1-.97-1.23l1.14-4.78a.35.35 0 0 0-.09-.33L9 10.48z"/></svg>',
        routeNames: ['like', 'likes'],
        pathKeywords: ['like', 'likes'],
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
    const cleanText = el => String(el?.textContent ?? '').replace(/[\u200b\s]+/g, ' ').trim();
    const isOurItem = el => Boolean(el?.closest?.('[data-yawf-left-nav]'));
    const isElementVisible = el => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return false;
      const style = window.getComputedStyle?.(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const isInLeftSidebarArea = el => {
      if (!isElementVisible(el)) return false;
      if (el.closest('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header')) return false;
      const rect = el.getBoundingClientRect();
      return rect.left < Math.max(340, window.innerWidth * 0.36) && rect.top >= 40;
    };

    const getUid = () => {
      const uid = activeProfileId || $CONFIG.user?.idstr || window.$CONFIG?.user?.idstr || window.$CONFIG?.uid;
      return uid && uid !== 'default' ? String(uid) : '';
    };

    const getRouter = () => app?.config?.globalProperties?.$router || null;

    const learnNativeHrefs = () => {
      document.querySelectorAll('a[href]').forEach(a => {
        if (isOurItem(a)) return;
        const txt = cleanText(a);
        const href = a.getAttribute('href') || '';
        if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return;
        (['fav', 'like']).forEach(type => {
          if (!learnedHrefs[type] && ENTRY_META[type].aliases.includes(txt)) {
            learnedHrefs[type] = href;
          }
        });
      });
    };

    const resolveEntryTarget = type => {
      learnNativeHrefs();
      const meta = ENTRY_META[type];
      const uid = getUid();
      const router = getRouter();
      if (router && typeof router.getRoutes === 'function') {
        const routes = router.getRoutes();
        // 1. 精确匹配命名路由 (fav / like)
        for (const rName of meta.routeNames) {
          const found = routes.find(r => r.name === rName);
          if (found) {
            try {
              const target = found.path.includes(':id') && uid
                ? { name: rName, params: { id: uid } }
                : { name: rName };
              const resolved = router.resolve(target);
              if (resolved?.href && resolved.matched?.length) {
                return { href: resolved.href, routeTarget: target };
              }
            } catch { /* ignore */ }
          }
        }
        // 2. 按路径模式匹配 (/u/page/fav/:id 或 /u/favorites)
        for (const kw of meta.pathKeywords) {
          const found = routes.find(r => typeof r.path === 'string' && new RegExp(`/(?:page/)?${kw}(?:/|$)`, 'i').test(r.path));
          if (found) {
            try {
              const path = uid ? found.path.replace(':id', uid) : found.path;
              if (!path.includes(':')) {
                const resolved = router.resolve(path);
                if (resolved?.href) return { href: resolved.href, routeTarget: path };
              }
            } catch { /* ignore */ }
          }
        }
      }
      if (learnedHrefs[type]) {
        return { href: learnedHrefs[type], routeTarget: learnedHrefs[type] };
      }
      const fallbackPath = uid
        ? (type === 'fav' ? `/u/page/fav/${uid}` : `/u/page/like/${uid}`)
        : (type === 'fav' ? '/u/favorites' : '/u/likes');
      return { href: fallbackPath, routeTarget: fallbackPath };
    };

    const ensureProfileRouteModule = async () => {
      for (const navIns of navComponentInstances) {
        const fn = navIns?.setupState?.getModule || navIns?.ctx?.getModule || navIns?.proxy?.getModule;
        if (typeof fn === 'function') {
          try {
            await fn.call(navIns.proxy || navIns.ctx, 'profile');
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

    const findHomeNavContext = () => {
      const candidates = [...document.querySelectorAll('a[href]')].filter(a => {
        if (isOurItem(a) || !isInLeftSidebarArea(a)) return false;
        const txt = cleanText(a);
        return txt.length >= 2 && txt.length <= 12;
      });
      if (!candidates.length) return null;

      // 仅在包含首页主导航项（如“全部关注”、“最新微博”）的左侧栏中注入
      const fixedHits = candidates.filter(a => HOME_FIXED_LABELS.includes(cleanText(a)));
      if (!fixedHits.length) return null;

      const sampleLink = fixedHits[0];
      // 向上查找重复列表项模板节点及其父容器
      let itemNode = sampleLink;
      let listContainer = null;
      for (let depth = 0; depth < 4; depth++) {
        const parent = itemNode.parentElement;
        if (!parent) break;
        const itemSiblings = [...parent.children].filter(ch => {
          if (ch.nodeType !== 1 || ch.hasAttribute('data-yawf-left-nav')) return false;
          return ch.matches?.('a[href]') || Boolean(ch.querySelector?.('a[href]'));
        });
        if (itemSiblings.length >= 2 && itemSiblings.includes(itemNode)) {
          listContainer = parent;
          break;
        }
        itemNode = parent;
      }
      if (!listContainer) return null;

      // 计算插入锚点：主导航区固定项末尾、「自定义分组」或分割线之前
      let insertBeforeNode = null;
      const children = [...listContainer.children].filter(ch => !ch.hasAttribute('data-yawf-left-nav'));
      let lastFixedIndex = -1;
      children.forEach((ch, idx) => {
        const txt = cleanText(ch);
        if (HOME_FIXED_LABELS.some(label => txt === label || txt.startsWith(label))) {
          lastFixedIndex = idx;
        }
      });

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
        templateNode: itemNode,
        templateText: cleanText(sampleLink),
        insertBeforeNode,
        sidebarLinks: candidates,
      };
    };

    const hasNativeDuplicate = (sidebarLinks, type) => {
      const aliases = ENTRY_META[type].aliases;
      return sidebarLinks.some(a => !isOurItem(a) && aliases.includes(cleanText(a)));
    };

    let activeClassListCache = [];
    const stripHighlightState = (root, preserveActive) => {
      const nodes = [root, ...(root.querySelectorAll ? [...root.querySelectorAll('*')] : [])];
      nodes.forEach(node => {
        if (!node.classList) return;
        [...node.classList].forEach(cls => {
          if (/active|current|selected|cur\b|router-link/i.test(cls)) {
            if (!activeClassListCache.includes(cls)) activeClassListCache.push(cls);
            if (!preserveActive) node.classList.remove(cls);
          }
        });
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
      const isRouteActive = location.pathname === href || (type === 'fav' && /\/fav(\/|$)/i.test(location.pathname)) || (type === 'like' && /\/like(\/|$)/i.test(location.pathname));

      const clone = ctx.templateNode.cloneNode(true);
      clone.removeAttribute('id');
      clone.setAttribute('data-yawf-left-nav', type);
      stripHighlightState(clone, isRouteActive);

      const linkEl = clone.matches?.('a') ? clone : clone.querySelector?.('a');
      if (linkEl) {
        linkEl.setAttribute('href', href);
        linkEl.setAttribute('title', meta.label);
        linkEl.setAttribute('aria-label', meta.label);
        linkEl.removeAttribute('id');
      }
      applyEntryIcon(clone, type);
      applyEntryText(clone, ctx.templateText, meta.label);

      const clickTarget = linkEl || clone;
      clickTarget.addEventListener('click', ev => navigateToEntry(ev, type));
      return clone;
    };

    let syncScheduled = false;
    const syncLeftSidebar = () => {
      syncScheduled = false;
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
        }
      });

      if (!ctx || !wantedTypes.length) return;

      // 保证顺序始终为：我的收藏 在上，我的赞 在下，并位于目标锚点之前
      let nextAnchor = (ctx.insertBeforeNode && ctx.insertBeforeNode.parentElement === ctx.listContainer)
        ? ctx.insertBeforeNode
        : null;
      for (let i = wantedTypes.length - 1; i >= 0; i--) {
        const type = wantedTypes[i];
        let node = ctx.listContainer.querySelector(`[data-yawf-left-nav="${type}"]`);
        if (!node) {
          node = buildShortcutNode(type, ctx);
        } else {
          // 同步最新 href（例如登录后 uid 就绪）
          const linkEl = node.matches?.('a') ? node : node.querySelector?.('a');
          const { href } = resolveEntryTarget(type);
          if (linkEl && linkEl.getAttribute('href') !== href) {
            linkEl.setAttribute('href', href);
          }
        }
        if (node.parentElement !== ctx.listContainer || node.nextElementSibling !== nextAnchor) {
          ctx.listContainer.insertBefore(node, nextAnchor);
        }
        verifyWooFontGlyphOrFallback(node, type);
        nextAnchor = node;
      }
    };

    const scheduleSync = () => {
      if (syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(syncLeftSidebar);
    };

    const router = getRouter();
    if (router && typeof router.afterEach === 'function') {
      router.afterEach(() => {
        setTimeout(scheduleSync, 50);
      });
    }

    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (m.target && isOurItem(m.target)) continue;
        if (m.addedNodes?.length || m.removedNodes?.length) {
          scheduleSync();
          break;
        }
      }
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', scheduleSync);
    onConfigChange(['enhance::leftNavFav', 'enhance::leftNavLike'], scheduleSync);
    scheduleSync();
    [150, 600, 1500].forEach(ms => setTimeout(scheduleSync, ms));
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
      #yawf-video-theater-modal {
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
        padding: 10px 0;
        border-bottom: 1px solid var(--w-dividing-line, rgba(128, 128, 128, 0.12));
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
      .yawf-theater-sublist {
        margin-top: 6px;
        padding: 6px 10px;
        border-radius: 6px;
        background: rgba(128, 128, 128, 0.08);
        font-size: 12.5px;
        color: var(--w-main, #333);
      }
      .yawf-theater-subitem {
        padding: 3px 0;
        line-height: 1.55;
        word-break: break-word;
        color: var(--w-main, #333);
      }
      .yawf-theater-submore {
        margin-top: 4px;
        padding: 2px 0;
        border: none;
        background: transparent;
        color: var(--w-alink, #eb7350);
        font-size: 12px;
        cursor: pointer;
      }
      .yawf-theater-submore:hover {
        text-decoration: underline;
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
    `);

    const probeVideo = document.createElement('video');
    const isCodecSupported = (mime, codecs) => {
      if (!probeVideo || typeof probeVideo.canPlayType !== 'function') return true;
      if (!codecs) {
        if (!mime || mime === 'video/mp4') return true;
        return probeVideo.canPlayType(mime) !== '';
      }
      const fullType = `${mime || 'video/mp4'}; codecs="${codecs}"`;
      return probeVideo.canPlayType(fullType) !== '';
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

    const findAncestorFeedData = instance => {
      const feedKeys = ['data', 'mblog', 'feed', 'item', 'detail', 'status', 'info'];
      for (let cur = instance?.parent; cur; cur = cur.parent) {
        const sources = [cur.props, cur.proxy?.$props, cur.setupState, cur.data];
        for (const src of sources) {
          if (!src || typeof src !== 'object') continue;
          for (const k of feedKeys) {
            try {
              const candidate = src[k];
              if (isFeedLikeObject(candidate)) return candidate;
            } catch { /* ignore */ }
          }
        }
      }
      return null;
    };

    const collectCandidateMediaObjects = (instance, renderVNode) => {
      const objects = [];
      const pushIfObj = obj => {
        if (obj && typeof obj === 'object' && !objects.includes(obj)) objects.push(obj);
      };
      const sources = [
        instance?.props,
        instance?.proxy?.$props,
        instance?.setupState,
        instance?.data,
        instance?.ctx,
      ];
      sources.forEach(src => {
        if (!src || typeof src !== 'object') return;
        ['infos', 'info', 'mediaInfo', 'media_info', 'videoInfo', 'pageInfo', 'page_info', 'data', 'item', 'mblog', 'detail'].forEach(k => {
          try { pushIfObj(src[k]); } catch { /* ignore */ }
        });
      });

      // 检查 VNode 子节点上传递的 props（防止部分信息仅挂在子组件 props 上）
      const scanVNode = (vn, depth = 0) => {
        if (!vn || typeof vn !== 'object' || depth > 4) return;
        if (Array.isArray(vn)) {
          vn.forEach(c => scanVNode(c, depth + 1));
          return;
        }
        if (vn.props && typeof vn.props === 'object') {
          ['infos', 'info', 'mediaInfo', 'media_info', 'pageInfo', 'data', 'options'].forEach(k => pushIfObj(vn.props[k]));
        }
        if (Array.isArray(vn.children)) vn.children.forEach(c => scanVNode(c, depth + 1));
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
      return objects;
    };

    const extractMediaDescriptor = (instance, renderVNode) => {
      const candidates = collectCandidateMediaObjects(instance, renderVNode);
      if (!candidates.length) return null;

      let isLive = false;
      let poster = '';
      let aspect = 0;
      let mediaKey = '';
      let objectId = '';
      let pageUrl = '';
      const rawStreams = [];

      for (const obj of candidates) {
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
          pbList.forEach((entry, idx) => {
            if (!entry || typeof entry !== 'object') return;
            const meta = entry.meta || {};
            const play = entry.play_info || entry.playInfo || entry;
            const url = extractStringUrl(play.url || entry.url);
            if (!url || isUnplayableStreamEntry(meta, play, url)) return;
            const codecs = play.codecs || play.video_codec || '';
            const mime = play.mime || 'video/mp4';
            if (!isCodecSupported(mime, codecs)) return;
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
          });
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

        const directFields = [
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
        directFields.forEach(([field, fallbackH, isDef], idx) => {
          const url = extractStringUrl(info?.[field]);
          if (!url || /\.(m3u8|flv|mpd)(\?|$)/i.test(url)) return;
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
        });
      }

      if (!poster) {
        poster = extractStringUrl(instance?.proxy?.thumbnail || instance?.setupState?.thumbnail || instance?.ctx?.thumbnail);
      }

      if (isLive || !rawStreams.length) {
        return { isLive, tiers: [], poster, aspect: aspect || (16 / 9), key: mediaKey, objectId, pageUrl };
      }

      // 按清晰度档位聚合：同一清晰度下优先 H.264 (avc) 以保证全平台硬解无黑屏，其余兼容流作为错误自动降级备选
      const tierMap = new Map();
      const seenUrls = new Set();
      rawStreams.forEach(stream => {
        const tierKey = stream.tierHeight > 0 ? `h:${stream.tierHeight}` : `l:${stream.label}`;
        if (!tierMap.has(tierKey)) {
          tierMap.set(tierKey, {
            id: tierKey,
            tierHeight: stream.tierHeight,
            label: stream.label,
            hasDefaultFlag: false,
            candidates: [],
          });
        }
        const group = tierMap.get(tierKey);
        if (stream.isDefaultStream) group.hasDefaultFlag = true;
        const urlKey = `${tierKey}|${stream.url}`;
        if (!seenUrls.has(urlKey)) {
          seenUrls.add(urlKey);
          group.candidates.push(stream);
        }
      });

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
      return {
        isLive: false,
        tiers,
        poster,
        aspect: aspect > 0.25 && aspect < 4.5 ? aspect : (16 / 9),
        key: mediaKey,
        objectId,
        pageUrl,
      };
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

    const pauseOtherVideosOnPage = activeVideo => {
      document.querySelectorAll('video').forEach(v => {
        if (v !== activeVideo && !v.paused) {
          try { v.pause(); } catch { /* ignore */ }
        }
      });
    };

    // 视频脱离可视区域自动暂停（兼容顶栏遮挡、内层滚动容器、虚拟列表回收与 SPA 路由切换，跳过画中画与全屏状态）
    const activePlayingVideos = new Set();
    const isInProtectedPlaybackMode = video => {
      if (!video) return false;
      if (document.pictureInPictureElement === video) return true;
      if (video.webkitPresentationMode === 'picture-in-picture') return true;
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl && (fsEl === video || fsEl.contains?.(video))) return true;
      return false;
    };

    const getTopNavbarObstruction = () => {
      const topNav = document.querySelector('[__yawf_component_weibo-top-nav-base__], [__yawf_component_weibo-top-nav__], header');
      if (!topNav || typeof topNav.getBoundingClientRect !== 'function') return 0;
      const style = window.getComputedStyle?.(topNav);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return 0;
      if (style && style.position !== 'fixed' && style.position !== 'sticky') return 0;
      const rect = topNav.getBoundingClientRect();
      if (rect.top <= 4 && rect.bottom > 0 && rect.height <= 120) return rect.bottom;
      return 0;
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
        const pName = getComponentName(p.type);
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

    const isElementInsideModal = (el, instance) => {
      if (instance && hasModalAncestorInstance(instance)) return true;
      if (!el || el.nodeType !== 1) return false;
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        if (p.id === 'yawf-config') return false;
        if (isFeedListBoundaryElement(p)) return false;
        if (p.matches?.(MODAL_DOM_SELECTOR)) return true;
        const cls = typeof p.className === 'string' ? p.className : '';
        if (cls && MODAL_CLASS_RE.test(cls)) return true;
        const pos = window.getComputedStyle?.(p)?.position;
        if (pos === 'fixed' && p.tagName !== 'HEADER') {
          const rect = p.getBoundingClientRect?.();
          if (rect && rect.height >= 260 && rect.width >= 300) return true;
        }
      }
      return false;
    };

    const isDedicatedVideoPage = () => /^\/tv\/show\//i.test(location.pathname);

    const isVideoOutOfViewport = (video, containerEl) => {
      if (!video || !video.isConnected) return true;
      const target = containerEl && containerEl.isConnected ? containerEl : video;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return true;

      // 弹层内视频为固定浮层大屏，滚动右侧评论区或遮罩下方列表时不应被误判为滚出视野（仅隐藏/卸载时暂停）
      if (target.dataset?.yawfInModal === '1' || isElementInsideModal(target)) {
        return false;
      }

      const topBound = getTopNavbarObstruction();
      const vh = window.innerHeight || document.documentElement?.clientHeight || 0;
      const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
      if (rect.bottom <= topBound + 2) return true;
      if (vh > 0 && rect.top >= vh - 2) return true;
      if (rect.right <= 0 || (vw > 0 && rect.left >= vw)) return true;

      // 检查是否滚出了内层可滚动父容器（如局部滚动区）
      for (let p = target.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const oy = window.getComputedStyle?.(p)?.overflowY;
        if (oy === 'auto' || oy === 'scroll' || oy === 'clip' || (oy === 'hidden' && p.scrollHeight > p.clientHeight + 2)) {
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
      const box = containerEl || video.closest?.('.yawf-native-video-wrap') || video;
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

    const viewportObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
        if (!getConfigBoolean('enhance::videoPauseOutOfView')) return;
        entries.forEach(entry => {
          const wrapEl = entry.target;
          const video = wrapEl.tagName?.toLowerCase() === 'video' ? wrapEl : wrapEl.querySelector?.('video');
          if (!video || video.paused) return;
          if (!entry.isIntersecting || isVideoOutOfViewport(video, wrapEl)) {
            pauseVideoIfOutOfView(video, wrapEl);
          }
        });
      }, { threshold: [0, 0.05] })
      : null;

    // 全局捕获页面内所有 video 的播放与停止状态（无在播视频时滚动检查零开销）
    document.addEventListener('play', ev => {
      if (ev.target instanceof HTMLVideoElement) {
        activePlayingVideos.add(ev.target);
      }
    }, true);
    ['pause', 'ended', 'emptied'].forEach(evtName => {
      document.addEventListener(evtName, ev => {
        if (ev.target instanceof HTMLVideoElement) {
          activePlayingVideos.delete(ev.target);
        }
      }, true);
    });
    window.addEventListener('scroll', scheduleOutOfViewCheck, { passive: true, capture: true });
    window.addEventListener('resize', scheduleOutOfViewCheck, { passive: true });
    appReady.then(app => {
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

    const formatWeiboDateTime = raw => {
      if (!raw) return '';
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return String(raw);
      const pad = n => String(n).padStart(2, '0');
      const now = new Date();
      const datePart = d.getFullYear() === now.getFullYear()
        ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return `${datePart} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

    const appendSafeWeiboRichText = (container, htmlText, rawText) => {
      container.textContent = '';
      const rawHtml = typeof htmlText === 'string' && htmlText.trim() ? htmlText : '';
      if (!rawHtml) {
        container.textContent = stripZeroWidth(rawText || '');
        return;
      }
      try {
        const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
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
              [...node.childNodes].forEach(ch => walkNode(ch, a));
              if (a.childNodes.length) target.appendChild(a);
              return;
            }
          }
          [...node.childNodes].forEach(ch => walkNode(ch, target));
        };
        [...doc.body.childNodes].forEach(ch => walkNode(ch, container));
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

      const statsRow = document.createElement('div');
      statsRow.className = 'yawf-theater-stats';
      const statsFeed = primaryFeed;
      statsRow.innerHTML = [
        `<span>转发 ${formatWeiboCount(statsFeed?.reposts_count)}</span>`,
        `<span>评论 ${formatWeiboCount(statsFeed?.comments_count)}</span>`,
        `<span>赞 ${formatWeiboCount(statsFeed?.attitudes_count)}</span>`,
      ].join('');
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

      const commentsHead = document.createElement('div');
      commentsHead.className = 'yawf-theater-comments-head';
      const commentsTitle = document.createElement('div');
      commentsTitle.className = 'yawf-theater-comments-title';
      const updateCommentsTitle = total => {
        const countNum = total !== undefined ? total : activeCommentFeed?.comments_count;
        commentsTitle.textContent = Number(countNum) > 0 ? `评论 (${formatWeiboCount(countNum)})` : '评论';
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

      sidebar.appendChild(header);
      sidebar.appendChild(body);
      dialog.appendChild(stage);
      dialog.appendChild(sidebar);
      backdrop.appendChild(dialog);

      const renderSubCommentRow = sub => {
        const row = document.createElement('div');
        row.className = 'yawf-theater-subitem';
        const subUser = sub?.user || {};
        const userEl = document.createElement('a');
        userEl.className = 'yawf-theater-comment-user';
        userEl.textContent = `${subUser.screen_name || '用户'}:`;
        const subUid = String(subUser.idstr || subUser.id || '');
        if (subUid) {
          userEl.href = `https://weibo.com/u/${encodeURIComponent(subUid)}`;
          userEl.target = '_blank';
          userEl.rel = 'noopener noreferrer';
        }
        const textSpan = document.createElement('span');
        appendSafeWeiboRichText(textSpan, sub?.text, sub?.text_raw);
        row.appendChild(userEl);
        row.appendChild(textSpan);
        return row;
      };

      const renderCommentItem = item => {
        const row = document.createElement('div');
        row.className = 'yawf-theater-comment-item';
        const user = item?.user || {};
        const uid = String(user.idstr || user.id || '');
        const avatarUrl = normalizeMediaUrl(user.avatar_large || user.profile_image_url || '');
        if (avatarUrl) {
          const av = document.createElement('img');
          av.className = 'yawf-theater-comment-avatar';
          av.src = avatarUrl;
          av.alt = user.screen_name || '';
          av.loading = 'lazy';
          row.appendChild(av);
        }

        const main = document.createElement('div');
        main.className = 'yawf-theater-comment-main';

        const cBody = document.createElement('div');
        cBody.className = 'yawf-theater-comment-body';
        const userLink = document.createElement('a');
        userLink.className = 'yawf-theater-comment-user';
        userLink.textContent = `${user.screen_name || '微博用户'}:`;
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

        const meta = document.createElement('div');
        meta.className = 'yawf-theater-comment-meta';
        const leftMeta = document.createElement('span');
        const region = stripWeiboRegionPrefix(item?.source || item?.region_name);
        leftMeta.textContent = [formatWeiboDateTime(item?.created_at), region].filter(Boolean).join(' · ');
        const rightMeta = document.createElement('span');
        const likes = Number(item?.like_counts ?? item?.like_count ?? 0);
        rightMeta.textContent = likes > 0 ? `赞 ${formatWeiboCount(likes)}` : '';
        meta.appendChild(leftMeta);
        meta.appendChild(rightMeta);
        main.appendChild(meta);

        // 二级回复预览与展开加载
        const previewSubs = Array.isArray(item?.comments) ? item.comments : [];
        const totalSubs = Number(item?.total_number || previewSubs.length || 0);
        if (previewSubs.length || totalSubs > 0) {
          const subBox = document.createElement('div');
          subBox.className = 'yawf-theater-sublist';
          const subItemsEl = document.createElement('div');
          const shownSubIds = new Set();
          previewSubs.forEach(s => {
            const sid = String(s?.idstr || s?.id || '');
            if (sid) shownSubIds.add(sid);
            subItemsEl.appendChild(renderSubCommentRow(s));
          });
          subBox.appendChild(subItemsEl);

          const commentId = String(item?.idstr || item?.id || '');
          if (commentId && totalSubs > previewSubs.length) {
            let subMaxId = 0;
            const subMoreBtn = document.createElement('button');
            subMoreBtn.type = 'button';
            subMoreBtn.className = 'yawf-theater-submore';
            subMoreBtn.textContent = item?.more_info?.text || `查看全部 ${formatWeiboCount(totalSubs)} 条回复`;
            subMoreBtn.addEventListener('click', async () => {
              subMoreBtn.disabled = true;
              subMoreBtn.textContent = '加载回复中…';
              try {
                const postUid = String(activeCommentFeed?.user?.idstr || activeCommentFeed?.user?.id || '');
                const subUrl = `/ajax/statuses/buildComments?is_reload=1&id=${encodeURIComponent(commentId)}&is_show_bulletin=2&is_mix=1&fetch_level=1&max_id=${encodeURIComponent(String(subMaxId))}&count=20&uid=${encodeURIComponent(postUid)}&locale=zh-CN`;
                const res = await fetchWeiboAjaxJson(subUrl);
                const list = Array.isArray(res?.data) ? res.data : [];
                list.forEach(s => {
                  const sid = String(s?.idstr || s?.id || '');
                  if (sid && shownSubIds.has(sid)) return;
                  if (sid) shownSubIds.add(sid);
                  subItemsEl.appendChild(renderSubCommentRow(s));
                });
                subMaxId = res?.max_id || 0;
                if (subMaxId && String(subMaxId) !== '0' && list.length) {
                  subMoreBtn.disabled = false;
                  subMoreBtn.textContent = '继续加载回复';
                } else {
                  subMoreBtn.remove();
                }
              } catch {
                subMoreBtn.disabled = false;
                subMoreBtn.textContent = '加载回复失败，点击重试';
              }
            });
            subBox.appendChild(subMoreBtn);
          }
          main.appendChild(subBox);
        }

        row.appendChild(main);
        return row;
      };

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
          rows.forEach(item => {
            commentsListEl.appendChild(renderCommentItem(item));
          });

          nextMaxId = res?.max_id || 0;
          const hasMore = Boolean(nextMaxId && String(nextMaxId) !== '0' && rows.length > 0);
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

      // 通过事件层隔离背景页滚动，绝不修改 html/body 的 overflow（避免微博 V7 页面高度/虚拟列表复位到顶部）
      const onBackdropWheel = ev => {
        if (!body.contains(ev.target)) {
          ev.preventDefault();
          return;
        }
        const canScroll = body.scrollHeight > body.clientHeight + 1;
        if (!canScroll) {
          ev.preventDefault();
          return;
        }
        if (ev.deltaY < 0 && body.scrollTop <= 0) {
          ev.preventDefault();
        } else if (ev.deltaY > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 1) {
          ev.preventDefault();
        }
      };

      let lastTouchY = 0;
      const onBackdropTouchStart = ev => {
        if (ev.touches && ev.touches.length) lastTouchY = ev.touches[0].clientY;
      };
      const onBackdropTouchMove = ev => {
        if (!body.contains(ev.target)) {
          ev.preventDefault();
          return;
        }
        const canScroll = body.scrollHeight > body.clientHeight + 1;
        if (!canScroll) {
          ev.preventDefault();
          return;
        }
        if (ev.touches && ev.touches.length) {
          const curY = ev.touches[0].clientY;
          const dy = lastTouchY - curY;
          lastTouchY = curY;
          if ((dy < 0 && body.scrollTop <= 0) || (dy > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 1)) {
            ev.preventDefault();
          }
        }
      };

      const onKeyDown = ev => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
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
        document.removeEventListener('keydown', onKeyDown, true);
        backdrop.removeEventListener('wheel', onBackdropWheel);
        backdrop.removeEventListener('touchstart', onBackdropTouchStart);
        backdrop.removeEventListener('touchmove', onBackdropTouchMove);
        try { stageHost.querySelector('video')?.blur?.(); } catch { /* ignore */ }
        cleanupWrapBeforeRemove(stageHost);
        backdrop.remove();
        restoreScrollIfDrifted();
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

      (document.body || document.documentElement).appendChild(backdrop);

      // 挂载左侧大屏原生 <video>（自动承接 pendingHandoff 清晰度、播放进度、倍速与播放态）
      mountOrUpdateNativeDom(stageHost, media, null);
      const mountedVideo = stageHost.querySelector('video');
      try { mountedVideo?.focus?.({ preventScroll: true }); } catch { /* ignore */ }

      // 异步拉取真实微博评论
      loadComments(true);
    };

    // 点击空白处收起清晰度下拉菜单
    document.addEventListener('click', ev => {
      document.querySelectorAll('.yawf-video-quality-ctrl.yawf-quality-open').forEach(ctrl => {
        if (!ctrl.contains(ev.target)) ctrl.classList.remove('yawf-quality-open');
      });
    });

    const cleanupWrapBeforeRemove = hostEl => {
      if (!hostEl?.querySelectorAll) return;
      hostEl.querySelectorAll('.yawf-native-video-wrap').forEach(oldWrap => {
        viewportObserver?.unobserve(oldWrap);
        const oldVideo = oldWrap.querySelector('video');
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
          activePlayingVideos.delete(oldVideo);
          if (!oldVideo.paused && !isInProtectedPlaybackMode(oldVideo)) {
            try { oldVideo.pause(); } catch { /* ignore */ }
          }
        }
      });
    };

    const mountOrUpdateNativeDom = (hostEl, media, instance) => {
      if (!hostEl || hostEl.nodeType !== 1 || !media?.tiers?.length) return;
      const inModal = isElementInsideModal(hostEl, instance);
      const dedicatedPage = isDedicatedVideoPage();
      hostEl.dataset.yawfInModal = inModal ? '1' : '0';

      let wrap = hostEl.querySelector(':scope > .yawf-native-video-wrap');
      if (wrap && wrap.dataset.yawfMediaKey === media.key) {
        if (instance) wrap.__yawfInstance = instance;
        wrap.dataset.yawfInModal = inModal ? '1' : '0';
        wrap.dataset.yawfDedicatedPage = dedicatedPage ? '1' : '0';
        if (matchesPendingHandoff(pendingHandoff, media, instance, hostEl)) {
          const reusedHandoff = pendingHandoff;
          pendingHandoff = null;
          wrap.__yawfApplyHandoff?.(reusedHandoff);
        }
        return;
      }

      // 若是虚拟列表复用了同一个 DOM 节点播放另一条微博视频，先清理并暂停旧播放器再重建
      cleanupWrapBeforeRemove(hostEl);
      hostEl.innerHTML = '';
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
        [...qualityMenu.children].forEach(item => {
          item.classList.toggle('yawf-active', item.dataset.tierId === currentTier.id);
        });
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
            switchTier(tier, true);
          });
          qualityMenu.appendChild(item);
        });
        qualityBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          qualityCtrl.classList.toggle('yawf-quality-open');
        });
      }
      updateQualityUi();
      qualityDropdown.appendChild(qualityBtn);
      if (hasMultipleTiers) qualityDropdown.appendChild(qualityMenu);
      qualityCtrl.appendChild(expandBtn);
      qualityCtrl.appendChild(qualityDropdown);

      // 事件监听：同页互斥、在播追踪、真实宽高比修正、音量与静音同步记忆、解码失败自动降级
      video.addEventListener('play', () => {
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
          document.querySelectorAll('video.yawf-native-video').forEach(other => {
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
      hostEl.appendChild(wrap);
      viewportObserver?.observe(wrap);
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

    const isCandidateVideoComponent = instance => {
      const name = getComponentName(instance?.type);
      if (!name) return false;
      // 防止父子视频组件重复接管：若祖先已经实际接管则跳过子组件
      let hasFeedVideoAncestor = false;
      for (let p = instance.parent; p; p = p.parent) {
        if (p.__yawfVideoManaged) return false;
        if (getComponentName(p.type) === 'feed-video') hasFeedVideoAncestor = true;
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

    const attachVideoManager = instance => {
      if (!instance || instance.__yawfVideoHooked || !isCandidateVideoComponent(instance)) return;
      instance.__yawfVideoHooked = true;
      const compName = getComponentName(instance?.type);

      instance.__yawfTransformRender = result => {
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

    addLifecycleListener('beforeCreate created', '*', instance => {
      attachVideoManager(instance);
    });
    addLifecycleListener('mounted updated', '*', instance => {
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
    });
    addLifecycleListener('unmounted', '*', instance => {
      if (videoInstances.has(instance)) {
        const el = instance.subTree?.el || instance.vnode?.el;
        if (el && el.nodeType === 1) cleanupWrapBeforeRemove(el);
        videoInstances.delete(instance);
      }
    });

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
      document.querySelectorAll('.yawf-native-video-wrap').forEach(wrap => {
        wrap.__yawfApplyGlobalQuality?.(pref);
      });
    });
    onConfigChange(['enhance::videoVolume', 'enhance::videoMuted', 'enhance::videoVolumeRemember'], () => {
      document.querySelectorAll('video.yawf-native-video').forEach(video => {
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

  setupNativeVideoPlayer();
  //#endregion

  // 所有组件生命周期监听器注册完毕后，绑定同步接管钩子（若此时已捕获到已挂载的 Vue 3 实例则立即回溯接管）
  onVueAppCapturedSync = bootstrapVueApp;
  if (capturedAppInstance) {
    bootstrapVueApp(capturedAppInstance);
  }
  appReady.then(bootstrapVueApp);

};
//#endregion

//#region CONTENT SCRIPT — 优先执行页面早注入，再初始化配置界面
try {
  if (typeof GM_getValue !== 'function') throw Error();
  if (typeof GM_setValue !== 'function') throw Error();
  if (typeof GM_addValueChangeListener !== 'function') throw Error();
  if (typeof GM_removeValueChangeListener !== 'function') throw Error();
} catch (e) {
  console.error('[yyawf] 当前脚本管理器环境缺少必需的 GM_* 存储接口。');
}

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
document.addEventListener(messageKey + 'CONTENT', event => {
  if (!event?.detail) return;
  const { method, data } = event.detail;
  handlers[method]?.(data);
});
const invokePageScript = function (method, data) {
  const event = new CustomEvent(messageKey + 'PAGE', { detail: { method, data } });
  document.dispatchEvent(event);
};

// 立即注入页面脚本（赶在页面后续脚本创建 Vue 实例前完成拦截）
(function injectPagePayloadImmediately() {
  const serializedArgs = [readAllConfigSafe(), messageKey, DEFAULT_CONFIG].map(x => JSON.stringify(x)).join(',');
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
      pageScriptMain.call(unsafeWindow, readAllConfigSafe(), messageKey, DEFAULT_CONFIG);
    }
  } catch (err) {
    console.error('[yyawf] 页面注入失败：', err);
  }
}());

let currentKnownProfileId = '';
handle('config', ({ profileId }) => {
  if (profileId) currentKnownProfileId = profileId;
  configDialog(profileId || currentKnownProfileId || 'default');
});
handle('profileIdResult', ({ profileId }) => {
  if (profileId) currentKnownProfileId = profileId;
});
handle('setConfigBatch', ({ profileId, entries }) => {
  if (!profileId || !entries || typeof entries !== 'object') return;
  const all = readAllConfigSafe();
  const prevProfile = all[profileId] ?? {};
  const nextProfile = { ...prevProfile, ...entries };
  if (JSON.stringify(prevProfile) === JSON.stringify(nextProfile)) return;
  writeAllConfigSafe({ ...all, [profileId]: nextProfile });
});

const appReady = new Promise(resolve => {
  handle('ready', data => {
    if (data?.profileId) currentKnownProfileId = data.profileId;
    resolve();
  });
});

// 全局监听存储变更并实时同步到页面脚本（支持当前页配置弹框及跨标签页联动）
try {
  GM_addValueChangeListener(configKey, () => {
    invokePageScript('configUpdate', { allConfig: readAllConfigSafe() });
  });
} catch { /* ignore */ }

// 注册油猴扩展菜单命令入口
if (typeof GM_registerMenuCommand === 'function') {
  try {
    GM_registerMenuCommand('药方 (YAWF) 设置', () => {
      invokePageScript('requestProfileId');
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
appReady.then(ensureContentStyle);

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
    if (JSON.stringify(config[profileId]?.[key]) === JSON.stringify(newValue)) return;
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
      if (JSON.stringify(ov) !== JSON.stringify(nv)) {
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
      const items = [...this.dom.children].filter(item => item.matches('.yawf-collection-item'));
      const newItems = Array.isArray(value) ? value.map(val => {
        const exist = items.find(i => i.dataset.value === val);
        if (exist) return exist;
        return r('li', 'yawf-collection-item', { 'data-value': val }, [
          r('button', 'yawf-collection-item-remove', { type: 'button', title: '删除', 'data-key': this.key, 'data-value': val }, [r('i', 'woo-font woo-font--cross')]),
          r('div', 'yawf-collection-item-content', [this.renderItem(val)]),
        ]);
      }) : [];
      this.dom.innerHTML = '';
      newItems.forEach(item => this.dom.appendChild(item));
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
    <yawf-group name="左侧导航栏">
      <yawf-rule id="enhance::leftNavFav">
        <yawf-checkbox key="enhance::leftNavFav" default="true">在首页左侧栏显示「我的收藏」快捷入口</yawf-checkbox>
      </yawf-rule>
      <yawf-rule id="enhance::leftNavLike">
        <yawf-checkbox key="enhance::leftNavLike" default="true">在首页左侧栏显示「我的赞」快捷入口</yawf-checkbox>
      </yawf-rule>
      <p class="yawf-rule-hint">快捷入口将插入在首页左栏主导航区末尾（「自定义分组」上方），自动适配深浅色模式并避免与已有入口重复。</p>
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
      <p class="yawf-rule-hint">鼠标悬停在视频右上角时可点击「展开」在当前页打开大屏视频与右侧微博评论区（自动同步播放进度与清晰度、暂停底层视频，关闭时回写进度），或即时切换清晰度（保留播放进度）；同页播放新视频时自动暂停其他视频；页面滚动使视频脱离可视区时自动暂停（画中画与全屏模式除外）；遇到直播或无直链特殊流媒体时自动保留原播放器兜底。</p>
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
