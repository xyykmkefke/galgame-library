// 应用壳离线缓存：首页网络优先并带超时回退，其余同源资源缓存优先、后台更新
var CACHE = 'yuc-gl-shell-v98';

var CORE = ['./styles.css', './', './index.html', './manifest.webmanifest', './icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './fonts/ark-pixel-12-latin.woff2', './fonts/ark-pixel-12-ja.woff2', './fonts/ark-pixel-12-zh_hans.woff2', './fonts/fontfaces.css'];
var DATA = ['./data/galgames.js', './data/vndb.js', './data/ymgal.js', './data/vndb-extra.js', './data/bgm-extra.js', './data/recent-extra.js', './data/series.js', './data/dev-alias.js', './data/alias-groups.js'];
var IMG_LIMIT = 500;

// 封面缓存有上限：超出后按插入顺序清理最旧的，避免长期使用占满配额
//
// ⚠️ 判断「这条是不是封面」不能靠 URL 正则，也不能靠 req.destination：
//
// ① req.destination 在这里恒为空字符串。Cache API 的 cache.keys() 返回的 Request
//    是从缓存条目重建的，只有 url / method / headers / mode，**不保留 destination**。
//    实测（Edge 无头，2026-11-28）：塞入一张 no-cors 图片，读回来 destination === ''。
//    所以原来那个 `req.destination === 'image' || ...` 的前半段永远为假，
//    真正起作用的只有后半段正则 —— 而那半段是错的。
//
// ② 正则 /bgmimg|anibt|vndb|ymgal/ 会命中应用自己的数据文件：
//    data/vndb.js、data/ymgal.js、data/vndb-extra.js（合计约 2.4MB，三个数据源）。
//    而这三个文件是 install 阶段**最先**写进缓存的，裁剪按插入顺序从头删，
//    于是它们是**最先**被删掉的。实测 620 张封面后误删 6 条：三个数据文件 + 三个 PWA 图标。
//
// 后果：断网后 vndb / 月幕 / VNDB 扩展三个数据源全部加载失败，只剩主库；
// 图标被删还会让桌面图标变白块。而用户完全不知道是自己「多翻了几页」导致的。
//
// 正确做法：反过来标记「哪些绝对不能删」。壳与数据文件是已知的、可枚举的，
// 用白名单排除远比用 URL 猜类型可靠；封面判断则退化为「不在白名单里的都算可回收」。
//
// 白名单用 registration.scope 解析成绝对 URL 再比。不能靠「剥掉第一段路径」去猜部署子路径 ——
// 线上是 /galgame-library/index.html，本地是 /index.html，同一段代码在两边会剥出不同结果
// （本地会把 index.html 整个剥掉，白名单直接失效）。
function shellUrls() {
  var base = self.registration.scope;   // 部署根，例如 https://host/galgame-library/
  var set = {};
  CORE.concat(DATA).forEach(function (rel) {
    try {
      var u = new URL(rel, base);
      // 忽略查询串：页面用 loadScriptOnce('data/vndb-extra.js?v=' + Date.now()) 做强制刷新，
      // 带 ?v= 的条目 url 与预缓存的裸 url 不同，只比 href 会漏掉它们 ——
      // 实测这样仍会把带查询串的数据文件当封面删掉。
      set[u.origin + u.pathname] = 1;
    } catch (e) {}
  });
  return set;
}

function trimImageCache(cache) {
  var keep = shellUrls();
  return cache.keys().then(function (keys) {
    // 白名单里的（壳、图标、数据文件）一律不参与回收 —— 与顺序无关，不会被先删
    var imgs = keys.filter(function (req) {
      var u;
      try { u = new URL(req.url); } catch (e) { return true; }
      return !keep[u.origin + u.pathname];
    });
    if (imgs.length <= IMG_LIMIT) return null;
    var drop = imgs.slice(0, imgs.length - IMG_LIMIT);
    return Promise.all(drop.map(function (req) { return cache.delete(req); }));
  }).catch(function () {});
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // 壳文件缺了就该失败（CORE 严格）；数据文件合计约 3.8MB，弱网下任何一次失败都让
      // 整个 install 失败、新 SW 永不激活且完全静默。DATA 改为逐个 add、失败不阻断，
      // 缺的条目由首次 fetch 命中时再补。
      var dataPuts = DATA.map(function (url) {
        // 用 reload 绕开浏览器 HTTP 缓存：否则可能装进上一版数据文件。
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* 单个数据文件失败不阻断安装 */ });
      });
      return Promise.all([
        cache.addAll(CORE.map(function (url) {
          return new Request(url, { cache: 'reload' });
        })),
        Promise.all(dataPuts),
      ]);
    })
  );
});

// 新版本装好后停在 waiting，等页面点「刷新」再 postMessage(SKIP_WAITING) 接管。
// 直接 skipWaiting 会在用户正编辑存档/筛选时强换版：旧页面按旧 ?v= 请求的资源已被清理。
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      // 同源还部署着番剧、轻小说等项目，只清理本项目前缀的旧缓存
      var olds = keys.filter(function (key) {
        if (key === CACHE) return false;
        // 同源其他项目（yuc-anime-/yuc-ln-…）的缓存不碰
        if (key.indexOf('yuc-gl-') !== 0) return false;
        return true;
      });
      // DATA 安装失败被容忍（弱网），但旧缓存不能立刻删：先从旧缓存把新缓存缺的
      // 壳/数据条目补齐。「部分安装 + 无条件清旧」会让离线用户整块数据源丢失，
      // 而「首次 fetch 再补」只有在能联网时才成立。
      return caches.open(CACHE).then(function (cache) {
        return Promise.all(CORE.concat(DATA).map(function (url) {
          return cache.match(url).then(function (hit) {
            if (hit) return null;
            var i = 0;
            function next() {
              if (i >= olds.length) return null;
              var old = olds[i++];
              return caches.match(url, { cacheName: old }).then(function (m) {
                if (m) return cache.put(url, m);
                return next();
              });
            }
            return next();
          });
        }));
      }).then(function () {
        return Promise.all(olds.map(function (key) { return caches.delete(key); }));
      });
    }).then(function () {
      // 清理旧版本写进缓存的一次性查询串副本（?v= / ?check=<ts>）：这些 URL 每次都不同，
      // 不参与 trimImageCache，会永久留在缓存里。只清同源条目，跨域封面可能带查询串，保留。
      return caches.open(CACHE).then(function (cache) {
        return cache.keys().then(function (entries) {
          return Promise.all(entries.filter(function (r) {
            var u;
            try { u = new URL(r.url); } catch (err) { return false; }
            return u.origin === self.location.origin && !!u.search;
          }).map(function (r) { return cache.delete(r); }));
        });
      });
    }).then(function () {
      return self.clients.claim();
    })
  );
});

// 页面确认加载失败的图片 URL。跨域 <img> 在 404/500 时也是 opaque(status 0)，
// 会被图片分支当成功缓存；页面通过 postMessage 回报后删除，并在本生命周期内
// 不再回写（避免并发 put 把刚删的坏图复活）。
var FAILED_IMAGES = Object.create(null);

self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (!d || d.type !== 'img-error' || typeof d.url !== 'string') return;
  // 只接受受控页面窗口发来的消息，避免任意页面清缓存。
  if (!e.source || e.source.type !== 'window') return;
  var u;
  try { u = new URL(d.url, self.location.origin); } catch (err) { return; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
  // 同源只处理本项目 scope 内的资源
  if (u.origin === self.location.origin && u.href.indexOf(self.registration.scope) !== 0) return;
  FAILED_IMAGES[u.href] = 1;
  e.waitUntil(caches.open(CACHE).then(function (cache) { return cache.delete(u.href); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  // 封面等图片：缓存优先，命中直接返回，未命中走网络并写入缓存
  if (req.destination === 'image') {
    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          // 封面多为跨域 opaque 响应（status 0），同样可以缓存供离线使用；
          // 但页面已报告加载失败的 URL 不再写入。
          if ((res.ok || res.type === 'opaque') && !FAILED_IMAGES[req.url]) {
            var copy = res.clone();
            var put = caches.open(CACHE).then(function (cache) {
              return cache.put(req, copy).then(function () { return trimImageCache(cache); });
            });
            // 缓存写入挂到 waitUntil：只有 respondWith 时 SW 可能在 put 完成前被终止。
            try { e.waitUntil(put); } catch (err) { /* 事件已结束 */ }
          }
          return res;
        });
      })
    );
    return;
  }

  var url = new URL(req.url);

  // 全库数据走 jsDelivr：缓存优先，离线时也能打开
  // 主机名必须精确匹配：indexOf('jsdelivr.net') 会命中 notjsdelivr.net、jsdelivr.net.evil.tld，
  // 而该分支在任何同源校验之前、且无条件写缓存，属潜在的缓存投毒面。
  if (url.hostname === 'jsdelivr.net' || url.hostname.endsWith('.jsdelivr.net')) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          if (res.ok || res.type === 'opaque') {
            var copy = res.clone();
            var put = caches.open(CACHE).then(function (cache) { return cache.put(req, copy); });
            try { e.waitUntil(put); } catch (err) { /* 事件已结束 */ }
          }
          return res;
        }).catch(function () {
          return hit;
        });
        return hit || net;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // 页面本身：网络优先；1.5s 内没回来就先展示缓存，等下次启动再用新版
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          // 只在成功响应时写缓存；带查询串的导航（?rt=/?offline= 等）不入缓存，
          // 否则每次导航都留一份 348KB 的 HTML 副本，trimImageCache 不会回收。
          if (res.ok && !url.search) {
            var copy = res.clone();
            var put = caches.open(CACHE).then(function (cache) { return cache.put(req, copy); });
            try { e.waitUntil(put); } catch (err) { /* 事件已结束 */ }
          }
          // 4xx/5xx（维护页、网关登录页）不能直接呈现：有可用缓存时优先给缓存。
          if (!res.ok && hit) return hit;
          return res;
        }).catch(function () {
          return hit || caches.match('./index.html');
        });
        if (!hit) return net;
        var timer = new Promise(function (resolve) {
          setTimeout(function () { resolve(hit); }, 1500);
        });
        return Promise.race([net, timer]);
      })
    );
    return;
  }

  // 数据与静态资源：立即用缓存，后台拉新版本供下次使用
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        // 带查询串的同源请求都是「一次性变体」：检查更新 ?check=<ts>（index.html:8981）、
        // 强制刷新数据 ?v=<ts>（index.html:3451）。缓存它们只会在 CACHE 里堆一串
        // 350KB 的 HTML / 2MB 的数据副本 —— 非图片条目不参与 trimImageCache，会无限增长。
        if (res.ok && !url.search) {
          var copy = res.clone();
          var put = caches.open(CACHE).then(function (cache) { return cache.put(req, copy); });
          try { e.waitUntil(put); } catch (err) { /* 事件已结束 */ }
        }
        return res;
      }).catch(function () {
        return hit;
      });
      return hit || net;
    })
  );
});


