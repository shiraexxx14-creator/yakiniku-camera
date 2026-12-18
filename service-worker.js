// ===== オフライン対応（PWA） =====
// 1回目に開いたとき、画面のファイルとAIモデルをスマホに保存します。
// 2回目からは通信がなくても起動できます。
// ファイルを書き換えて公開し直したら、下の VERSION の数字を1つ上げてください（古い保存を消して入れ直します）。
const VERSION = 'yk-v3';

// 最初に保存しておくファイル（このフォルダの中）
const APP_FILES = [
  './', 'index.html', 'style.css', 'parts.js', 'app.js', 'camera.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'https://raw.githubusercontent.com/TaiweiCiou1102/YakinikuAI/main/best.onnx',
];

self.addEventListener('install', e => {
  // 1つ読めなくても（例：モデルを別の場所から読む設定にした）残りは保存する
  e.waitUntil(caches.open(VERSION).then(c => Promise.allSettled(APP_FILES.map(f => c.add(f)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith('http')) return;
  const url = new URL(req.url);

  // 大きいファイル（AIモデル・推論エンジン・フォント）は保存したものを優先して使う
  const heavy = url.pathname.endsWith('.onnx') || url.pathname.endsWith('.wasm') || url.pathname.endsWith('.mjs')
    || url.host === 'cdn.jsdelivr.net' || url.host === 'raw.githubusercontent.com' || url.host.endsWith('fonts.googleapis.com') || url.host.endsWith('fonts.gstatic.com');
  e.respondWith(heavy ? cacheFirst(req) : networkFirst(req));
});

// 保存があればそれを返し、なければ取りに行って保存する
async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(VERSION)).put(req, res.clone());
  return res;
}

// まず取りに行き（編集がすぐ反映される）、通信できなければ保存したものを返す
async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok && new URL(req.url).origin === location.origin) (await caches.open(VERSION)).put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}
