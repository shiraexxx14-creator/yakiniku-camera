// ===== カメラ＋YOLO(ONNX)推論 =====
// PC版  : ブラウザ内で onnxruntime-web を使って model/best.onnx を動かす（下の webBackend）
// Colab版: window.CAM_BACKEND（colab/backend_colab.js）が先に読み込まれ、推論はPython側で行う
// 結果は window.CAM で app.js に渡します。
(() => {
const C = window.CAM_CONFIG;
const $ = id => document.getElementById(id);
const video = $('cam-video'), img = $('cam-img'), ov = $('cam-ov'), status = $('cam-status');
const setStatus = t => { status.textContent = t; };

// ---------- PC版の推論（onnxruntime-web） ----------
const webBackend = (() => {
  let session = null;
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  async function load() {
    if (session) return;
    // index.html で読み込んだ ort.min.js と同じ場所の wasm を使う（1.20系はこのモデルのopsetに非対応）
    ort.env.wasm.wasmPaths = document.querySelector('script[src*="onnxruntime-web"]').src.replace(/ort\.min\.js$/, '');
    session = await ort.InferenceSession.create(C.modelPath, { executionProviders: ['wasm'] });
    const dim = session.inputMetadata && session.inputMetadata[0] && session.inputMetadata[0].shape;
    if (dim && typeof dim[2] === 'number') C.inputSize = dim[2];
    work.width = work.height = C.inputSize;
  }
  // 前処理: 正方形に引き伸ばし → RGB/255 → CHW（YakinikuAI の preprocess と同じ）
  function toTensor(el, w, h) {
    const S = C.inputSize;
    wctx.drawImage(el, 0, 0, w, h, 0, 0, S, S);
    const d = wctx.getImageData(0, 0, S, S).data, n = S * S, f = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { f[i] = d[i * 4] / 255; f[i + n] = d[i * 4 + 1] / 255; f[i + 2 * n] = d[i * 4 + 2] / 255; }
    return new ort.Tensor('float32', f, [1, 3, S, S]);
  }
  // 後処理: 出力 [1, 4+クラス数, N] → 0〜1 の座標の箱 + NMS
  function decode(out) {
    const [, a, b] = out.dims, nc = C.classes.length, tr = a > b;
    const rows = tr ? b : a, N = tr ? a : b, v = out.data;
    const at = (r, i) => tr ? v[i * rows + r] : v[r * N + i];
    const boxes = [];
    for (let i = 0; i < N; i++) {
      let best = 0, cls = 0;
      for (let c = 0; c < nc; c++) { const s = at(4 + c, i); if (s > best) { best = s; cls = c; } }
      if (best < C.confThreshold) continue;
      const S = C.inputSize, x = at(0, i) / S, y = at(1, i) / S, w = at(2, i) / S, h = at(3, i) / S;
      boxes.push({ x: x - w / 2, y: y - h / 2, w, h, cx: x, cy: y, conf: best, key: C.classes[cls].key, label: C.classes[cls].label });
    }
    boxes.sort((p, q) => q.conf - p.conf);
    const keep = [];
    for (const bx of boxes) if (keep.every(k => iou(k, bx) < C.iouThreshold)) keep.push(bx);
    return keep;
  }
  function iou(p, q) {
    const x1 = Math.max(p.x, q.x), y1 = Math.max(p.y, q.y), x2 = Math.min(p.x + p.w, q.x + q.w), y2 = Math.min(p.y + p.h, q.y + q.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return inter / (p.w * p.h + q.w * q.h - inter + 1e-9);
  }
  return {
    name: 'ブラウザ内',
    load,
    async infer(el, w, h) { const out = await session.run({ [session.inputNames[0]]: toTensor(el, w, h) }); return decode(out[session.outputNames[0]]); },
    sampleUrl: 'https://raw.githubusercontent.com/TaiweiCiou1102/YakinikuAI/main/source/test2.jpg'
  };
})();

const B = window.CAM_BACKEND || webBackend;
let ready = false, source = null, busy = false, lastRun = 0, dets = [], stream = null;
const votes = {};   // piece id -> 直近の判定 [{key,conf}]

async function loadModel() {
  if (ready) return;
  setStatus('AIモデルを準備中…');
  try { await B.load(); ready = true; setStatus('モデル準備完了'); }
  catch (e) { setStatus('AIモデルを準備できません（' + (e.message || e) + '）'); throw e; }
}

// --- 網の上の肉（app.js の piece）とカメラの箱を、位置の近さでつなぎ続ける
function track() {
  const S = window.YK && window.YK.S; if (!S) return;
  const taken = new Set();
  for (const pc of S.pieces) {
    if (!pc.link) continue;
    let bi = -1, bd = 0.18;
    dets.forEach((d, i) => { if (taken.has(i)) return; const dd = Math.hypot(d.cx - pc.link.cx, d.cy - pc.link.cy); if (dd < bd) { bd = dd; bi = i; } });
    const v = votes[pc.id] || (votes[pc.id] = []);
    if (bi >= 0) {
      const d = dets[bi]; taken.add(bi); d.piece = pc;
      pc.link.cx = d.cx; pc.link.cy = d.cy; pc.link.lost = 0;
      v.push({ key: d.key, conf: d.conf });
    } else { pc.link.lost = (pc.link.lost || 0) + 1; v.push(null); }
    while (v.length > C.voteFrames) v.shift();
  }
}

// 映像が表示エリアのどこに、どの大きさで映っているか
// （スマホでは object-fit:cover で縦長エリアいっぱいに表示し、はみ出した部分は切れる）
function view(r) {
  const el = source, mw = el && (el.videoWidth || el.naturalWidth), mh = el && (el.videoHeight || el.naturalHeight);
  if (!mw || !mh) return { ox: 0, oy: 0, dw: r.width, dh: r.height };
  const fit = getComputedStyle(el).objectFit;
  if (fit !== 'cover' && fit !== 'contain') return { ox: 0, oy: 0, dw: r.width, dh: r.height };
  const s = (fit === 'cover' ? Math.max : Math.min)(r.width / mw, r.height / mh), dw = mw * s, dh = mh * s;
  return { ox: (r.width - dw) / 2, oy: (r.height - dh) / 2, dw, dh };
}

function draw() {
  const r = ov.getBoundingClientRect(), dpr = devicePixelRatio || 1, v = view(r);
  ov.width = r.width * dpr; ov.height = r.height * dpr;
  const g = ov.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, r.width, r.height);
  const col = { over: '#e0483a', raw: '#5aa9ff', done: '#ffc548' };
  g.font = '700 14px "Zen Maru Gothic",sans-serif';
  for (const d of dets) {
    const x = v.ox + d.x * v.dw, y = v.oy + d.y * v.dh, w = d.w * v.dw, h = d.h * v.dh;
    const sel = d.piece && window.YK.S.sel === d.piece.id, c = col[d.key] || '#ffffff';
    g.strokeStyle = c; g.setLineDash(d.piece ? [] : [6, 4]); g.lineWidth = sel ? 5 : 3;
    g.strokeRect(x, y, w, h); g.setLineDash([]);
    const t = (d.piece ? window.PARTS.find(p => p.id === d.piece.part).name + '：' : '') + d.label + ' ' + Math.round(d.conf * 100) + '%';
    const tw = g.measureText(t).width + 10, ty = Math.max(0, y - 22), tx = Math.min(Math.max(0, x), Math.max(0, r.width - tw));
    g.fillStyle = c; g.fillRect(tx, ty, tw, 22);
    g.fillStyle = '#140b06'; g.fillText(t, tx + 5, ty + 16);
  }
}

// requestAnimationFrame はタブが裏にあると止まるので setTimeout で回す
async function loop() {
  setTimeout(loop, 100);
  const ts = performance.now();
  if (!source || !ready || busy || ts - lastRun < (B.intervalMs || C.intervalMs)) return;
  const el = source, w = el.videoWidth || el.naturalWidth, h = el.videoHeight || el.naturalHeight;
  if (!w || !h) return;
  busy = true; lastRun = ts;
  try {
    const t0 = performance.now();
    dets = await B.infer(el, w, h);
    track(); draw();
    setStatus(`${dets.length}個 検出 ・ ${B.name}で推論 ${Math.round(performance.now() - t0)}ms`);
    window.YK && window.YK.onCamera && window.YK.onCamera();
  } catch (e) { setStatus('推論エラー: ' + (e.message || e)); console.error(e); }
  busy = false;
}

function show(el) {
  video.hidden = el !== video; img.hidden = el !== img; source = el;
  $('cam-empty').hidden = true;
}

async function startCamera() {
  try { await loadModel(); } catch (e) { return; }
  try {
    // スマホ幅では表示枠と同じ縦横比の映像を頼む（切れる部分を減らす。対応していないカメラはそのまま）
    const mobile = matchMedia('(max-width:900px)').matches, sr = $('cam-stage').getBoundingClientRect();
    const want = { facingMode: 'environment', width: { ideal: 1280 } };
    if (mobile && sr.width && sr.height) want.aspectRatio = { ideal: sr.width / sr.height };
    stream = await navigator.mediaDevices.getUserMedia({ video: want, audio: false });
    video.srcObject = stream; await video.play(); show(video);
    if (mobile) $('cam-stage').scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('cam-start').textContent = 'カメラ動作中';
  } catch (e) { setStatus('カメラを開けません: ' + e.message + '（画像・動画で試すこともできます）'); }
}
async function openFile(file) {
  try { await loadModel(); } catch (e) { return; }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; $('cam-start').textContent = 'カメラを起動'; }
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('video')) { video.srcObject = null; video.src = url; video.loop = true; await video.play(); show(video); }
  else { img.src = url; await img.decode(); show(img); }
  lastRun = 0;
}

// 箱をクリック → いま選んでいる肉とつなぐ
ov.addEventListener('click', e => {
  const S = window.YK.S, pc = S.pieces.find(p => p.id === S.sel); if (!pc) return;
  const r = ov.getBoundingClientRect(), v = view(r);
  const x = (e.clientX - r.left - v.ox) / v.dw, y = (e.clientY - r.top - v.oy) / v.dh;
  const d = dets.find(d => x >= d.x && x <= d.x + d.w && y >= d.y && y <= d.y + d.h);
  if (!d) return;
  for (const o of S.pieces) if (o !== pc && o.link && Math.hypot(o.link.cx - d.cx, o.link.cy - d.cy) < .05) o.link = null;
  pc.link = { cx: d.cx, cy: d.cy, lost: 0 }; votes[pc.id] = [{ key: d.key, conf: d.conf }];
  d.piece = pc; draw(); window.YK.onCamera && window.YK.onCamera();
});

$('cam-start').addEventListener('click', startCamera);
$('cam-file').addEventListener('change', e => e.target.files[0] && openFile(e.target.files[0]));
$('cam-sample').addEventListener('click', async () => {
  try { const b = await (await fetch(B.sampleUrl)).blob(); openFile(new File([b], 'sample.jpg', { type: 'image/jpeg' })); }
  catch (e) { setStatus('見本画像を読み込めません: ' + e.message); }
});
addEventListener('resize', draw);
loop();

// app.js から使う: その肉のカメラ判定（多数決）
window.CAM = {
  state(pc) {
    if (!pc.link) return { key: null, why: 'カメラとつないでいません' };
    if ((pc.link.lost || 0) >= 4) return { key: null, why: 'カメラで見失いました' };
    const v = (votes[pc.id] || []).filter(Boolean); if (!v.length) return { key: null, why: '判定待ち' };
    const sc = {}; v.forEach(x => sc[x.key] = (sc[x.key] || 0) + x.conf);
    const key = Object.keys(sc).sort((a, b) => sc[b] - sc[a])[0];
    const cls = C.classes.find(c => c.key === key);
    return { key, label: cls ? cls.label : key, conf: sc[key] / v.length, n: v.length };
  },
  forget(id) { delete votes[id]; },
  get detections() { return dets; }
};
})();
