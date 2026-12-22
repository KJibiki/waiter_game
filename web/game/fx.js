// 画面の演出(2D): 帯の見出し・画面のフラッシュ・揺れ・浮かぶ文字・判子・紙吹雪
// ゲームの進行には関わらない(見た目だけ)。DOM の #fx(ゲーム画面の上)と #fxcv(いちばん上の紙吹雪)を使う

const $ = (id) => document.getElementById(id);

// ---- 帯の見出し(突発イベント・営業の区切り・失敗など) ----
// kind: event(紫)/ bad(赤)/ info(青)/ good(緑)/ peak(橙)
let bannerEl = null, bannerTimer = 0;
export function banner(icon, title, sub = '', kind = 'info', sec = 2.4) {
  const root = $('fx'); if (!root) return;
  if (bannerEl) { const old = bannerEl; old.classList.add('out'); setTimeout(() => old.remove(), 350); clearTimeout(bannerTimer); }
  const el = document.createElement('div');
  el.className = `banner ${kind}`;
  el.innerHTML = `<span class="bi">${icon}</span><div><div class="bt">${title}</div>${sub ? `<div class="bs">${sub}</div>` : ''}</div>`;
  root.appendChild(el); bannerEl = el;
  bannerTimer = setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); if (bannerEl === el) bannerEl = null; }, sec * 1000);
}

// ---- 画面いっぱいの帯(カットイン)。ピークタイムなど、大きく知らせる場面 ----
export function cutin(text, sub = '', kind = 'peak', sec = 2.0) {
  const root = $('fx'); if (!root) return;
  root.querySelectorAll('.cutin').forEach((e) => e.remove());
  const el = document.createElement('div');
  el.className = `cutin ${kind}`;
  el.innerHTML = `<div class="band"></div><div class="lines"></div><div class="txt"><i></i>${text}<i></i></div>${sub ? `<div class="csub">${sub}</div>` : ''}`;
  root.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 450); }, sec * 1000);
}

// ---- 吊り下げの看板(開店・閉店)。上から下りてきて揺れ、くるっと裏返る ----
// mode: 'open'(準備中 → 営業中)/ 'close'(営業中 → 本日終了)。sub: 看板の下の札。onFlip: 裏返る瞬間に呼ぶ
const SIGN = {
  open: [{ en: 'CLOSED', ja: '準備中', cls: 'closed' }, { en: 'OPEN', ja: '営業中', cls: 'open' }],
  close: [{ en: 'OPEN', ja: '営業中', cls: 'open' }, { en: 'CLOSED', ja: '本日の営業は終了しました', cls: 'closed' }],
};
export function sign(mode = 'open', sub = '', { hold = 1.6, onFlip = null } = {}) {
  const root = $('fx'); if (!root) return;
  root.querySelectorAll('.signwrap').forEach((e) => e.remove());
  const [f, b] = SIGN[mode];
  const face = (x, side) => `<div class="face ${side} ${x.cls}"><i class="brand">GURA<sup>2</sup> STEAK</i><b>${x.en}</b><span>${x.ja}</span></div>`;
  const el = document.createElement('div');
  el.className = 'signwrap';
  el.innerHTML = `<div class="sign"><i class="nail"></i><i class="cord l"></i><i class="cord r"></i><div class="board">${face(f, 'front')}${face(b, 'back')}</div>${sub ? `<div class="tag">${sub}</div>` : ''}</div>`;
  root.appendChild(el);
  const FLIP = 900; // 下りてきてから裏返るまで(ミリ秒)
  setTimeout(() => { el.classList.add('flip'); onFlip && onFlip(); }, FLIP);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 500); }, FLIP + 700 + hold * 1000);
}

// ---- 画面のふちを光らせる ----
export function flash(color = '#c2352b', strong = false) {
  const el = $('fxflash'); if (!el) return;
  el.style.background = strong ? `radial-gradient(ellipse at center, ${color}55 0%, ${color}cc 100%)` : `radial-gradient(ellipse at center, transparent 50%, ${color}bb 100%)`;
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
}

// ---- 揺れ(カメラに足すずれを返す) ----
let shakeAmp = 0, shakeEnd = 0, shakeLen = 1;
export function shake(amp = 0.08, sec = 0.4) { shakeAmp = Math.max(shakeAmp * (shakeEnd > performance.now() ? 1 : 0), amp); shakeLen = sec * 1000; shakeEnd = performance.now() + shakeLen; }
export function shakeOffset() {
  const left = shakeEnd - performance.now();
  if (left <= 0) { shakeAmp = 0; return { x: 0, y: 0 }; }
  const a = shakeAmp * (left / shakeLen);
  return { x: (Math.random() * 2 - 1) * a, y: (Math.random() * 2 - 1) * a };
}

// ---- 浮かぶ文字(画面の x, y は割合) ----
export function floatText(text, color = '#fff', x = 0.5, y = 0.62, size = 26) {
  const root = $('fx'); if (!root) return;
  const el = document.createElement('div');
  el.className = 'float'; el.textContent = text;
  el.style.left = `${x * 100}%`; el.style.top = `${y * 100}%`; el.style.color = color; el.style.fontSize = `${size}px`;
  root.appendChild(el); setTimeout(() => el.remove(), 1500);
}

// ---- 判子(閉店!/ ゲームオーバー) ----
export function stamp(text, kind = 'good', sub = '') {
  const root = $('fx'); if (!root) return;
  const el = document.createElement('div');
  el.className = `stamp ${kind}`;
  el.innerHTML = `<span>${text}</span>${sub ? `<small>${sub}</small>` : ''}`;
  root.appendChild(el);
  return () => el.remove();
}
export function clearFx() { const root = $('fx'); if (root) root.querySelectorAll('.stamp, .banner, .float, .cutin, .signwrap').forEach((e) => e.remove()); bannerEl = null; }

// ---- 紙吹雪 ----
const COLORS = ['#e2672e', '#f0c040', '#3a8d4b', '#3a6d8d', '#c04fd8', '#ff8fa3', '#ffffff'];
let parts = [], running = false;
export function confetti(n = 160, from = 'top') {
  const cv = $('fxcv'); if (!cv) return;
  const W = cv.width = innerWidth, H = cv.height = innerHeight;
  for (let i = 0; i < n; i++) {
    const side = from === 'sides' ? (i % 2 ? 1 : -1) : 0;
    parts.push({
      x: side ? (side < 0 ? -10 : W + 10) : Math.random() * W, y: side ? H * (0.5 + Math.random() * 0.3) : -20 - Math.random() * H * 0.5,
      vx: side ? -side * (300 + Math.random() * 500) : (Math.random() - 0.5) * 80, vy: side ? -(500 + Math.random() * 500) : 60 + Math.random() * 120,
      w: 7 + Math.random() * 7, h: 4 + Math.random() * 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 12,
      c: COLORS[(Math.random() * COLORS.length) | 0], sway: Math.random() * 6, life: 0,
    });
  }
  if (!running) { running = true; let last = performance.now(); requestAnimationFrame(function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) {
      p.life += dt; p.vy += 420 * dt; p.vx *= 1 - 1.2 * dt; p.vy = Math.min(p.vy, 260);
      p.x += (p.vx + Math.sin(p.life * 3 + p.sway) * 40) * dt; p.y += p.vy * dt; p.r += p.vr * dt;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.scale(1, Math.abs(Math.cos(p.life * 5 + p.sway)) * 0.8 + 0.2);
      g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
    }
    parts = parts.filter((p) => p.y < cv.height + 30 && p.life < 9);
    if (parts.length) requestAnimationFrame(tick); else { running = false; g.clearRect(0, 0, cv.width, cv.height); }
  }); }
}
export function stopConfetti() { parts = []; }

// ---- 数を数え上げる ----
export function countUp(el, to, ms = 900, fmt = (v) => String(v)) {
  const t0 = performance.now();
  (function tick(now) {
    const k = Math.min(1, (now - t0) / ms), v = Math.round(to * (1 - (1 - k) ** 3));
    el.textContent = fmt(v);
    if (k < 1) requestAnimationFrame(tick);
  })(t0);
}
