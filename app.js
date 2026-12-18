// ===== 温度×時間の判定と、カメラ判定との組み合わせ =====
(() => {
const PARTS = window.PARTS, HEATS = window.HEATS;
const P = id => PARTS.find(p => p.id === id);
const $ = id => document.getElementById(id);
const req = pc => window.requiredMinutes(P(pc.part), pc.temp, pc.th);
const fmt = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fmtJ = s => { s = Math.round(s); const m = Math.floor(s / 60), r = s % 60; return (m ? m + '分' : '') + (r ? r + '秒' : m ? '' : '0秒'); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- 状態（ブラウザに保存して、再読み込みしても続きから）
const KEY = 'yk-camera-v1';
let S;
try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
if (!S || !Array.isArray(S.pieces)) S = { sel: null, form: { part: 'liver', temp: 250, th: 8, snd: true }, pieces: [] };
S.pieces.forEach(pc => pc.last = Date.now());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
window.YK = { S };

// ---- 時間だけの判定
function timeStage(pc) {
  const p = P(pc.part), g = pc.prog, nf = p.flips[pc.flips];
  if (g >= 1.8) return { k: 'char', t: '焦げています', c: 'すぐ網から下ろす。黒く焦げた部分は避けて食べる。' };
  if (g >= 1.35) return { k: 'over', t: '焼きすぎ注意', c: p.over + '。早めに下ろす。' };
  if (g >= 1) return { k: 'ready', t: '食べごろ', c: p.done };
  if (nf != null && g >= nf) return { k: 'flip', t: p.roll ? '転がす' : '裏返す', c: p.flip };
  if (g >= .8) return { k: 'soon', t: 'あと少し', c: '合図を確認：' + p.done };
  return { k: 'cook', t: pc.flips ? '裏面を焼き中' : '焼き中', c: nf != null ? '次の合図：' + p.flip : '合図を確認：' + p.done };
}

// ---- 時間 × カメラ の総合判定（ここのルールを変えると判断が変わります）
function verdict(pc) {
  const p = P(pc.part), st = timeStage(pc), cam = window.CAM ? window.CAM.state(pc) : { key: null, why: '' }, left = (1 - pc.prog) * req(pc) * 60;
  let v;
  if (st.k === 'char') v = st;
  else if (cam.key === 'over') v = { k: 'over', t: '焼きすぎ注意', c: 'カメラでは焼きすぎに見えます。すぐ下ろしてください。' };
  else if (st.k === 'over') v = st;
  else if (pc.prog >= 1) {
    if (cam.key === 'done') v = { k: 'ready', t: '食べてOK', c: '時間も見た目も食べごろです。' + p.done };
    else if (cam.key === 'raw') v = { k: 'wait', t: 'もう少し焼く', c: '時間は足りていますが、見た目がまだ生っぽいです。火の弱い場所かもしれません。温度を下げて計算し直すか、断面で確認してください。' };
    else v = { k: 'ready', t: '食べごろ', c: p.done + '（カメラでは未確認）' };
  }
  else if (st.k === 'flip') v = st;
  else if (cam.key === 'done') v = { k: 'wait', t: p.must ? '表面だけ焼けている' : 'もうすぐ', c: `見た目は焼けていますが、${p.must ? '中まで火が通るまで' : '食べごろまで'}あと約${fmtJ(left)}。焦げそうなら網の端へ。` };
  else v = st;
  const ok = pc.prog >= 1 && pc.prog < 1.8 && cam.key !== 'raw' && cam.key !== 'over' && st.k !== 'over';
  return { ...v, st, cam, ok };
}

// ---- 音
let ac;
function beep(f, n) { if (!S.form.snd) return; try { ac = ac || new AudioContext(); for (let i = 0; i < n; i++) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * .22; o.frequency.value = f; g.gain.setValueAtTime(.18, t); g.gain.exponentialRampToValueAtTime(.001, t + .18); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .2); } } catch (e) {} }

// ---- 描画
function drawList() {
  $('list').innerHTML = S.pieces.map(pc => `<button class="chip" data-id="${pc.id}" aria-pressed="${pc.id === S.sel}"><span>${esc(P(pc.part).name)}${pc.link ? ' ・カメラ' : ''}</span><small id="c-${pc.id}"></small><span class="mini"><i id="m-${pc.id}"></i></span></button>`).join('');
}
function drawDetail() {
  const pc = S.pieces.find(x => x.id === S.sel), d = $('detail');
  if (!pc) { d.className = ''; d.innerHTML = '<p class="empty">網に肉がありません。下の「網にのせる」から部位を選んでください。のせたら、カメラの枠をクリックしてその肉とつなぎます。</p>'; return; }
  const p = P(pc.part);
  d.innerHTML = `<div id="d-name">${esc(p.name)}${p.sub ? ` <span class="meta">${esc(p.sub)}</span>` : ''}</div>
  <div class="meta" id="d-meta"></div>
  <div class="big" id="d-big"></div><div id="d-badge"></div>
  <p id="d-cue"></p>
  <div class="two"><div><span>時間の判定</span><strong id="d-t"></strong></div><div><span>カメラの判定</span><strong id="d-c"></strong></div></div>
  <div class="bar" aria-hidden="true">${p.flips.map(f => `<u style="left:${f * 50}%"></u>`).join('')}<b id="d-needle"></b></div>
  <div class="scale"><span style="left:0">生</span><span style="left:${p.flips[0] * 50}%">${p.roll ? '転がす' : '裏返す'}</span><span style="left:50%">食べごろ</span><span style="left:67.5%">焼きすぎ</span><span style="right:0">焦げ</span></div>
  <div class="nums"><div><span>焼いた時間</span><strong id="d-el"></strong></div><div><span id="d-nl"></span><strong id="d-nx"></strong></div></div>
  <div class="row"><button class="go" id="d-flip">${p.roll ? '転がした' : '裏返した'}</button><button id="d-run"></button><button id="d-m10">−10秒</button><button id="d-p10">＋10秒</button><button id="d-unlink">カメラとの接続を外す</button><button class="warn" id="d-off">網から下ろす</button></div>
  <label class="lb" for="d-temp">この肉の位置の温度 <span class="out" id="d-to"></span></label>
  <input type="range" id="d-temp" min="150" max="320" step="5" value="${pc.temp}">
  <ol class="steps">
   <li><em>${p.roll ? '転がす合図' : '裏返す合図'}</em>${esc(p.flip)}</li>
   <li><em>食べごろの合図</em>${esc(p.done)}</li>
   <li><em>焼きすぎのサイン</em>${esc(p.over)}</li></ol>
  <p class="note">${esc(p.note)}</p>`;
  tickDetail();
}
function tickDetail() {
  const pc = S.pieces.find(x => x.id === S.sel); if (!pc || !$('d-big')) return;
  const p = P(pc.part), v = verdict(pc), R = req(pc) * 60, g = pc.prog, nf = p.flips[pc.flips];
  $('detail').className = 'k-' + v.k;
  $('d-meta').textContent = `網 ${pc.temp}℃ ・ 厚さ ${pc.th}mm ・ 食べごろまで計 約${fmtJ(R)}`;
  $('d-big').textContent = v.t;
  $('d-badge').innerHTML = v.ok ? '<span class="badge ok">食べてOK</span>' : p.must ? '<span class="badge">まだ食べない</span>' : '';
  $('d-cue').textContent = v.c;
  $('d-t').textContent = v.st.t;
  $('d-c').textContent = v.cam.key ? `${v.cam.label}（${Math.round(v.cam.conf * 100)}%）` : v.cam.why;
  $('d-needle').style.left = Math.min(100, g * 50) + '%';
  $('d-el').textContent = fmt(g * R);
  let nl, nx;
  if (g < 1 && nf != null && g < nf) { nl = p.roll ? '次に転がすまで' : '裏返すまで'; nx = fmt((nf - g) * R); }
  else if (g < 1) { nl = '食べごろまで'; nx = fmt((1 - g) * R); }
  else if (g < 1.35) { nl = '食べごろの残り'; nx = fmt((1.35 - g) * R); }
  else { nl = '食べごろを過ぎて'; nx = fmt((g - 1.35) * R); }
  $('d-nl').textContent = nl; $('d-nx').textContent = nx;
  $('d-run').textContent = pc.run ? '一時停止' : '再開';
  $('d-to').textContent = pc.temp + '℃';
  $('d-flip').disabled = nf == null;
  $('d-unlink').hidden = !pc.link;
}
function tickList() {
  for (const pc of S.pieces) {
    const c = $('c-' + pc.id), m = $('m-' + pc.id); if (!c) continue;
    const v = verdict(pc); c.textContent = v.t;
    m.style.width = Math.min(100, pc.prog * 50) + '%';
    m.style.background = v.k === 'ready' ? 'var(--gold)' : v.k === 'over' || v.k === 'char' ? 'var(--red)' : v.k === 'wait' ? 'var(--blue)' : 'var(--ember)';
  }
}
function drawForm() {
  const f = S.form, p = P(f.part);
  $('parts').innerHTML = PARTS.map(x => `<button class="pick" data-p="${x.id}" aria-pressed="${x.id === f.part}">${esc(x.name)}</button>`).join('');
  $('heats').innerHTML = HEATS.map(([n, t]) => `<button class="pick" data-t="${t}" aria-pressed="${t === f.temp}">${esc(n)}</button>`).join('');
  const th = $('f-th'); th.min = Math.max(2, Math.round(p.th * .5)); th.max = Math.round(p.th * 1.8); th.value = f.th;
  $('o-th').textContent = f.th + 'mm（標準 ' + p.th + 'mm）'; $('f-temp').value = f.temp; $('o-temp').textContent = f.temp + '℃'; $('f-snd').checked = f.snd;
  $('r-temp').textContent = '網 ' + f.temp + '℃';
  const rows = PARTS.map(p => ({ p, s: window.requiredMinutes(p, f.temp, p.th) * 60 })), mx = Math.max(...rows.map(r => r.s));
  $('ref').innerHTML = rows.map(({ p, s }) => `<div class="rr"><span>${esc(p.name)}</span><span class="t"><i class="${p.must ? 'm' : ''}" style="width:${(s / mx * 100).toFixed(1)}%"></i></span><span>約${fmtJ(Math.round(s / 10) * 10)}</span></div>`).join('');
}
const refresh = () => { drawList(); drawDetail(); tickList(); };

// ---- 時間を進める
function tick() {
  const n = Date.now();
  for (const pc of S.pieces) {
    if (pc.run) pc.prog += (n - pc.last) / 60000 / req(pc);
    pc.last = n;
    const p = P(pc.part), nf = p.flips[pc.flips], al = pc.al || (pc.al = {}), v = verdict(pc);
    if (nf != null && pc.prog >= nf && pc.prog < 1 && al.f !== pc.flips) { al.f = pc.flips; beep(880, 2); }
    if (v.ok && !al.r) { al.r = 1; beep(1175, 3); }
    if (v.k === 'over' && !al.o) { al.o = 1; beep(330, 2); }
  }
  tickList(); tickDetail(); save();
}
window.YK.onCamera = () => { tickList(); tickDetail(); };

// ---- 操作
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const pc = S.pieces.find(x => x.id === S.sel);
  if (b.dataset.id) { S.sel = b.dataset.id; refresh(); return; }
  if (b.dataset.p) { S.form.part = b.dataset.p; S.form.th = P(b.dataset.p).th; drawForm(); return; }
  if (b.dataset.t) { S.form.temp = +b.dataset.t; drawForm(); return; }
  switch (b.id) {
    case 'f-add': {
      const f = S.form, off = (+$('f-min').value || 0) * 60 + (+$('f-sec').value || 0), id = 'p' + Date.now().toString(36);
      const n = { id, part: f.part, temp: f.temp, th: f.th, prog: 0, flips: 0, run: true, last: Date.now(), al: {}, link: null };
      n.prog = off / 60 / req(n); const p = P(f.part); while (p.flips[n.flips] != null && n.prog > p.flips[n.flips] + .05) n.flips++;
      S.pieces.push(n); S.sel = id; $('f-min').value = 0; $('f-sec').value = 0; try { ac = ac || new AudioContext(); } catch (_) {}
      refresh(); $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return;
    }
    case 'd-flip': if (pc) { pc.flips++; tick(); } return;
    case 'd-run': if (pc) { pc.run = !pc.run; pc.last = Date.now(); tick(); } return;
    case 'd-m10': if (pc) { pc.prog = Math.max(0, pc.prog - 10 / 60 / req(pc)); tick(); } return;
    case 'd-p10': if (pc) { pc.prog += 10 / 60 / req(pc); tick(); } return;
    case 'd-unlink': if (pc) { pc.link = null; window.CAM && window.CAM.forget(pc.id); refresh(); } return;
    case 'd-off': if (pc) { const i = S.pieces.indexOf(pc); S.pieces.splice(i, 1); window.CAM && window.CAM.forget(pc.id); S.sel = S.pieces[Math.min(i, S.pieces.length - 1)]?.id || null; refresh(); save(); } return;
  }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'f-th') { S.form.th = +t.value; $('o-th').textContent = t.value + 'mm（標準 ' + P(S.form.part).th + 'mm）'; }
  if (t.id === 'f-temp') { S.form.temp = +t.value; drawForm(); }
  if (t.id === 'f-snd') S.form.snd = t.checked;
  if (t.id === 'd-temp') { const pc = S.pieces.find(x => x.id === S.sel); if (pc) { pc.temp = +t.value; tickDetail(); } }
});

drawForm(); refresh(); setInterval(tick, 500);
})();
