// Air Hockey — PewPlay
// Table 500×800 (turned sideways on wide screens). Against the computer,
// two players on one screen (multi-touch) or online with the PewPlay module.
// Online in tempo reale (regola 4a): multiplayer/pewplay-net.js per n+t, età vera dei messaggi,
// invio 60/s diretto / 30/s via Firebase, ping e sonde; la mazza segue il puntatore nello
// stesso fotogramma, il disco dell'ospite è previsto in locale con la stessa fisica.
// Plain script (no modules): works by opening index.html directly.
// Zero-bar HUD (Tank Duel standard, adapted): mode panel top-left, big
// scoreboard top-centre with player colour bars and the first-to-7 rule,
// red fullscreen + pause/sound top-right (also in the menu), mini ping
// bottom-left online only. Panels barely rounded, never pills.
// The mallet is dragged directly: no touch buttons at all.
(function () {
  'use strict';

  const GAME_ID = 'air-hockey';
  const TW = 500, TH = 800, GOAL = 170, PR = 22, MR = 36, WIN = 7;
  const LEVELS = ['Easy', 'Normal', 'Hard'];
  const AI_SPEED = [520, 820, 1150];
  const STEP = 1 / 120;         // fisica a passo fisso (120 passi/s con accumulatore)
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const COL = {
    bg: '#10222a', bg2: '#0a181f', frame: '#6b4232', frame2: '#59362a', rim: '#8a5a3b', felt: '#f6f1e7', dot: 'rgba(70,90,90,.10)',
    line: '#0e9488', circle: '#8fb8b2', goal: '#1c1410',
    p1: '#14a39a', p1in: '#9fe6df', p2: '#ef5b3a', p2in: '#ffc3b3', puck: '#2b2422', puckRing: '#8a7466',
    text: '#f2f5f3', muted: '#a7b8ba', glow: 'rgba(20,163,154,.10)',
  };
  // colori che cambiano con il tema del sito (chiaro / scuro)
  const THEMES = {
    dark: { bg: '#10222a', bg2: '#0a181f', frame: '#6b4232', frame2: '#59362a', rim: '#8a5a3b', felt: '#f6f1e7', goal: '#1c1410', text: '#f2f5f3', muted: '#a7b8ba', glow: 'rgba(20,163,154,.10)' },
    light: { bg: '#e8efe9', bg2: '#d8e4da', frame: '#7a4c36', frame2: '#68402e', rim: '#9c6a48', felt: '#fffdf6', goal: '#2a1c14', text: '#22303a', muted: '#64727c', glow: 'rgba(14,148,136,.10)' },
  };
  function applyTheme() {
    const t = (window.PewPlayTheme && window.PewPlayTheme.get()) || 'dark';
    Object.assign(COL, THEMES[t] || THEMES.dark);
  }
  applyTheme();
  window.addEventListener('pewplay-theme', applyTheme);

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* blocked */ } },
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ── DOM ───────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const overlay = $('overlay'), ovTitle = $('ov-title'), ovText = $('ov-text');
  const startEl = $('start'), actionsEl = $('actions'), recordEl = $('record');
  const ovPrimary = $('ov-primary'), ovSecondary = $('ov-secondary');
  const btnPause = $('btn-pause'), btnSound = $('btn-sound'), btnFs = $('btn-fullscreen');
  const hudMode = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  const scoreEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms');
  const sbNameL = $('sb-name-l'), sbNameR = $('sb-name-r'), sbScoreL = $('sb-score-l'), sbScoreR = $('sb-score-r');
  const segBtns = Array.from(document.querySelectorAll('.seg-btn'));
  function paintLevel() { segBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.level) === level))); }

  // ── state ─────────────────────────────────────────
  let W = 0, H = 0, dpr = 1;
  let view = { s: 1, x: 0, y: 0, rot: false };
  let mode = 'cpu';               // cpu | duo | online
  let level = store.get('level', 1);
  let soundOn = store.get('sound', true);
  let state = 'menu';             // menu | playing | paused | over
  let puck, me, op, score, serveT, flash, touches, keys = {};
  let time = 0, shake = 0, sparks = [];
  let ovActions = {};
  // online
  let room = null, net = null, link = null;   // link = PewPlayNet (multiplayer/pewplay-net.js)
  let ptr = { x: 0, y: 0 };                   // ultimo puntatore (per la sonda meScreen)

  // ── sound ─────────────────────────────────────────
  let actx = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, dur, type, vol, delay) {
    const a = audio(); if (!a) return;
    const t = a.currentTime + (delay || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.1, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  const sfx = {
    hit(sp) { tone(220 + Math.min(sp, 1500) * 0.25, 0.05, 'triangle', Math.min(0.16, 0.04 + sp / 8000)); },
    wall() { tone(160, 0.035, 'sine', 0.06); },
    goal(good) { if (good) [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.12, i * 0.07)); else tone(196, 0.35, 'sawtooth', 0.07); },
    win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.1)); },
    lose() { [392, 330, 262].forEach((f, i) => tone(f, 0.3, 'sine', 0.1, i * 0.13)); },
    click() { tone(660, 0.04, 'sine', 0.05); },
  };

  // ── setup ─────────────────────────────────────────
  function resetPuck(toward) {
    // toward: 0 = puck waits on my half, 1 = on the opponent's half
    puck = { x: TW / 2, y: TH / 2 + (toward === 0 ? 90 : toward === 1 ? -90 : 0), vx: 0, vy: 0 };
    serveT = 0.8;
  }
  function newMatch() {
    me = { x: TW / 2, y: TH - 150, vx: 0, vy: 0, tx: TW / 2, ty: TH - 150 };
    op = { x: TW / 2, y: 150, vx: 0, vy: 0, tx: TW / 2, ty: 150 };
    score = [0, 0]; flash = 0; touches = new Map(); sparks = [];
    resetPuck(Math.random() < 0.5 ? 0 : 1);
  }

  // ── physics ───────────────────────────────────────
  // Regola 4a: il proprio pezzo va SUBITO dove sta il puntatore, nello stesso fotogramma in cui
  // si disegna. Niente inseguimenti (vietato x += (tx - x) * dt * 30: a 60 fps fa metà strada
  // per fotogramma = ritardo anche offline). La velocità serve solo per i colpi e per
  // l'estrapolazione dell'avversario, ed è limitata senza far restare indietro il pezzo.
  function snapMallet(p, dt, bottom) {
    const minY = bottom ? TH / 2 + MR : MR, maxY = bottom ? TH - MR : TH / 2 - MR;
    const nx = clamp(p.tx, MR, TW - MR), ny = clamp(p.ty, minY, maxY);
    // velocità ammorbidita (media con la precedente): serve per colpi ed estrapolazione,
    // senza i picchi degli eventi del puntatore a raffica; la posizione resta immediata
    if (dt > 0) {
      p.vx += (clamp((nx - p.x) / dt, -2600, 2600) - p.vx) * 0.5;
      p.vy += (clamp((ny - p.y) / dt, -2600, 2600) - p.vy) * 0.5;
    }
    p.x = nx; p.y = ny;
  }
  function hitPaddle(p, who) {
    const dx = puck.x - p.x, dy = puck.y - p.y, d = Math.hypot(dx, dy);
    if (d >= PR + MR || d === 0) return;
    const nx = dx / d, ny = dy / d;
    puck.x = p.x + nx * (PR + MR); puck.y = p.y + ny * (PR + MR);
    const rvx = puck.vx - p.vx, rvy = puck.vy - p.vy, dot = rvx * nx + rvy * ny;
    if (dot < 0) {
      puck.vx -= 1.9 * dot * nx; puck.vy -= 1.9 * dot * ny;
      const sp = Math.hypot(puck.vx, puck.vy), max = 1500;
      if (sp > max) { puck.vx *= max / sp; puck.vy *= max / sp; }
      sfx.hit(sp);
      spark(puck.x, puck.y, who === 0 ? COL.p1 : COL.p2, 6);
    }
  }
  function ai(dt) {
    const sp = AI_SPEED[level];
    let tx, ty;
    const coming = puck.vy < 0 && puck.y < TH * 0.62;
    if (puck.y < TH / 2 && (coming || Math.hypot(puck.vx, puck.vy) < 120)) {
      tx = puck.x + (level === 2 ? (TW / 2 - puck.x) * 0.15 : 0);
      ty = puck.y - (puck.y > op.y ? 0 : 50);
    } else { tx = TW / 2 + (puck.x - TW / 2) * 0.45; ty = 90; }
    if (level === 0) tx += Math.sin(time * 2) * 40;
    // l'AI si muove a velocità limitata (livello): il bersaglio avanza al massimo sp*dt
    const dx = tx - op.x, dy = ty - op.y, d = Math.hypot(dx, dy), m = Math.min(d, sp * dt);
    op.tx = op.x + (d ? dx / d * m : 0); op.ty = op.y + (d ? dy / d * m : 0);
  }
  // returns 0/1 when someone scores
  function step(dt) {
    if (serveT > 0) { serveT -= dt; return -1; }
    puck.x += puck.vx * dt; puck.y += puck.vy * dt;
    const f = Math.pow(0.996, dt * 60); puck.vx *= f; puck.vy *= f;
    if (puck.x < PR) { puck.x = PR; puck.vx = Math.abs(puck.vx) * 0.92; sfx.wall(); }
    if (puck.x > TW - PR) { puck.x = TW - PR; puck.vx = -Math.abs(puck.vx) * 0.92; sfx.wall(); }
    const mouth = puck.x > TW / 2 - GOAL / 2 && puck.x < TW / 2 + GOAL / 2;
    if (puck.y < PR && !mouth) { puck.y = PR; puck.vy = Math.abs(puck.vy) * 0.92; sfx.wall(); }
    if (puck.y > TH - PR && !mouth) { puck.y = TH - PR; puck.vy = -Math.abs(puck.vy) * 0.92; sfx.wall(); }
    if (puck.y < -PR) return 0;
    if (puck.y > TH + PR) return 1;
    hitPaddle(me, 0);
    // online: i colpi della mazza dell'ospite li decide l'ospite (evento 'hit'), così non passa attraverso il disco
    if (mode !== 'online') hitPaddle(op, 1);
    return -1;
  }
  function scored(who) {
    score[who]++;
    flash = REDUCED ? 0 : 1; shake = REDUCED ? 0 : 10;
    spark(TW / 2, who === 0 ? 0 : TH, who === 0 ? COL.p1 : COL.p2, 36);
    sfx.goal(who === 0 || mode === 'duo');
    if (score[who] >= WIN) return finish(who);
    resetPuck(who === 0 ? 1 : 0);
  }

  // ── view ──────────────────────────────────────────
  // margini dal bordo: il tavolo (cornice compresa) sta sotto l'HUD DOM
  // (modalità alto-sinistra, punteggio grande alto-centro, pulsanti alto-destra)
  // e ad almeno 18 px dai lati e dal fondo, più la zona sicura del telefono.
  const EDGE = 18;
  let SAFE = { t: 0, r: 0, b: 0, l: 0 };
  function readSafe() {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(d);
    const cs = getComputedStyle(d);
    SAFE = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    d.remove();
  }
  // spazio in alto per scoreboard/modo/pulsanti: misurato dal DOM, mai sovrapposto al tavolo
  function hudTop() {
    if (state === 'menu' || !me) return SAFE.t + 76;
    const r = scoreEl.getBoundingClientRect();
    return Math.max(r.bottom, SAFE.t + 70) + 12;
  }
  let layoutKey = '';
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    readSafe();
    layoutKey = '';
    layout();
  }
  // tavolo a tutta area sotto l'HUD: girato di lato sugli schermi larghi,
  // in piedi su quelli stretti; la mazza si trascina diretta, niente pulsanti.
  function layout() {
    const top = hudTop();
    const key = W + 'x' + H + '|' + Math.round(top);
    if (key === layoutKey) return;
    layoutKey = key;
    const S = SAFE, rot = W > H * 1.05;
    const pad = 22;                 // cornice del tavolo
    const w = (rot ? TH : TW) + pad * 2, h = (rot ? TW : TH) + pad * 2;
    const x0 = S.l + EDGE, x1 = W - S.r - EDGE, y0 = top, y1 = H - S.b - EDGE;
    const sc = Math.min((x1 - x0) / w, (y1 - y0) / h);
    view = { s: sc, rot, x: x0 + (x1 - x0 - w * sc) / 2 + pad * sc, y: y0 + (y1 - y0 - h * sc) / 2 + pad * sc };
  }
  function toScreen(x, y) {
    return view.rot ? { x: view.x + (TH - y) * view.s, y: view.y + x * view.s } : { x: view.x + x * view.s, y: view.y + y * view.s };
  }
  function toTable(px, py) {
    return view.rot ? { x: (py - view.y) / view.s, y: TH - (px - view.x) / view.s } : { x: (px - view.x) / view.s, y: (py - view.y) / view.s };
  }
  function tableTransform() {
    const s = view.s;
    if (view.rot) ctx.setTransform(0, s * dpr, -s * dpr, 0, (view.x + TH * s) * dpr, view.y * dpr);
    else ctx.setTransform(s * dpr, 0, 0, s * dpr, view.x * dpr, view.y * dpr);
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function disc(x, y, r, c) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

  // anello pieno per il giocatore in basso, a tratti per quello in alto: si distinguono
  // anche senza affidarsi solo al colore
  function mallet(p, outer, inner, dashed) {
    disc(p.x + 4, p.y + 6, MR, 'rgba(20,20,40,.18)');
    disc(p.x, p.y, MR, outer);
    disc(p.x, p.y, MR * 0.78, shade(outer));
    ctx.strokeStyle = inner; ctx.lineWidth = 4;
    ctx.setLineDash(dashed ? [9, 7] : []);
    ctx.beginPath(); ctx.arc(p.x, p.y, MR * 0.64, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    disc(p.x, p.y, MR * 0.46, inner);
    disc(p.x - MR * 0.12, p.y - MR * 0.14, MR * 0.16, 'rgba(255,255,255,.55)');
  }
  function shade(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.round(((n >> 16) & 255) * 0.82), g = Math.round(((n >> 8) & 255) * 0.82), b = Math.round((n & 255) * 0.82);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function draw() {
    syncHud();
    layout();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // stanza: parete/fondo a gradiente con alone caldo sul tavolo, spazi pieni
    let g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, COL.bg); g.addColorStop(1, COL.bg2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    g = ctx.createRadialGradient(W / 2, H * 0.58, 10, W / 2, H * 0.58, Math.max(W, H) * 0.72);
    g.addColorStop(0, COL.glow); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0;
    tableTransform();
    if (shake) { ctx.translate(sx, sy); }
    // ombra sul pavimento e cornice in noce con venature
    ctx.fillStyle = 'rgba(0,0,0,.28)'; rr(-16, -8, TW + 44, TH + 44, 46); ctx.fill();
    g = ctx.createLinearGradient(-22, -22, TW + 22, TH + 22);
    g.addColorStop(0, COL.rim); g.addColorStop(0.5, COL.frame); g.addColorStop(1, COL.frame2);
    rr(-22, -22, TW + 44, TH + 44, 46); ctx.fillStyle = g; ctx.fill();
    ctx.save(); rr(-22, -22, TW + 44, TH + 44, 46); ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,.16)'; ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.moveTo(-22, -10 + i * (TH + 30) / 8);
      ctx.bezierCurveTo(TW * 0.3, -18 + i * (TH + 30) / 8, TW * 0.7, 2 + i * (TH + 30) / 8, TW + 22, -10 + i * (TH + 30) / 8);
      ctx.stroke();
    }
    ctx.restore();
    rr(-12, -12, TW + 24, TH + 24, 36); ctx.fillStyle = COL.rim; ctx.fill();
    rr(-9, -9, TW + 18, TH + 18, 32); ctx.fillStyle = COL.frame2; ctx.fill();
    // felt
    rr(0, 0, TW, TH, 28); ctx.fillStyle = COL.felt; ctx.fill();
    ctx.save(); rr(0, 0, TW, TH, 28); ctx.clip();
    ctx.fillStyle = COL.dot;
    for (let y = 16; y < TH; y += 24) for (let x = (y / 24) % 2 ? 16 : 28; x < TW; x += 24) ctx.fillRect(x - 1, y - 1, 3, 3);
    // halves tint
    ctx.fillStyle = 'rgba(20,163,154,.08)'; ctx.fillRect(0, TH / 2, TW, TH / 2);
    ctx.fillStyle = 'rgba(239,91,58,.08)'; ctx.fillRect(0, 0, TW, TH / 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = COL.line; ctx.beginPath(); ctx.moveTo(0, TH / 2); ctx.lineTo(TW, TH / 2); ctx.stroke();
    ctx.strokeStyle = COL.circle; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(TW / 2, TH / 2, 64, 0, Math.PI * 2); ctx.stroke();
    disc(TW / 2, TH / 2, 8, COL.circle);
    ctx.beginPath(); ctx.arc(TW / 2, 0, 104, 0, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(TW / 2, TH, 104, Math.PI, 0); ctx.stroke();
    if (flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + flash * 0.45 + ')'; ctx.fillRect(0, 0, TW, TH); }
    ctx.restore();
    // goal mouths
    ctx.fillStyle = COL.goal;
    rr(TW / 2 - GOAL / 2, -18, GOAL, 22, 8); ctx.fill();
    rr(TW / 2 - GOAL / 2, TH - 4, GOAL, 22, 8); ctx.fill();
    ctx.fillStyle = COL.p2; ctx.fillRect(TW / 2 - GOAL / 2, -20, GOAL, 3);
    ctx.fillStyle = COL.p1; ctx.fillRect(TW / 2 - GOAL / 2, TH + 17, GOAL, 3);

    if (me) {
      // sparks
      for (const q of sparks) { ctx.globalAlpha = Math.max(0, q.life / q.max); disc(q.x, q.y, q.r, q.c); }
      ctx.globalAlpha = 1;
      // puck
      const pk = net && !net.host ? net.view.puck : puck;
      const serving = net && !net.host ? net.view.serve : serveT > 0;
      if (!serving || REDUCED || Math.sin(time * 18) > -0.3) {
        disc(pk.x + 3, pk.y + 4, PR, 'rgba(20,20,40,.2)');
        disc(pk.x, pk.y, PR, COL.puck);
        ctx.strokeStyle = COL.puckRing; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(pk.x, pk.y, PR * 0.62, 0, Math.PI * 2); ctx.stroke();
      }
      mallet(me, COL.p1, COL.p1in, false);
      mallet(net && !net.host ? net.view.op : op, COL.p2, COL.p2in, true);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state !== 'menu' && me) halfDigits();
  }

  function names() {
    if (mode === 'cpu') return ['You', 'CPU'];
    if (mode === 'online') return ['You', 'Rival'];
    return ['Teal', 'Red'];
  }
  // grandi cifre tenui sulle due metà del tavolo (decoro, il punteggio vero è in alto al centro)
  function halfDigits() {
    const sc = net && !net.host ? net.view.score : score;
    const a = toScreen(TW / 2, TH * 0.75), b = toScreen(TW / 2, TH * 0.25);
    const fs = Math.round(view.s * 150);
    ctx.font = '900 ' + fs + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(20,163,154,.13)'; ctx.fillText(String(sc[0]), a.x, a.y);
    ctx.fillStyle = 'rgba(239,91,58,.13)'; ctx.fillText(String(sc[1]), b.x, b.y);
  }
  // HUD nel DOM: modalità alto-sinistra, punteggio grande alto-centro,
  // ping mini basso-sinistra solo online. Niente pillole, niente chip.
  let hudCache = '';
  function syncHud() {
    const inGame = state !== 'menu' && !!me;
    hudMode.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    btnPause.classList.toggle('hidden', !inGame);
    const ping = inGame && mode === 'online' && net && net.rtt;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      const ms = Math.round(net.rtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 100 ? '' : ms <= 200 ? 'warn' : 'bad';
    }
    if (!inGame) { hudCache = ''; return; }
    const nm = names();
    const sc = net && !net.host ? net.view.score : score;
    const modeName = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 Players' : 'Online';
    const modeSub = mode === 'cpu' ? LEVELS[level] + ' · first to ' + WIN + ' goals'
      : mode === 'duo' ? 'Teal vs Red · first to ' + WIN + ' goals' : 'First to ' + WIN + ' goals';
    const key = [modeName, modeSub, nm[0], nm[1], sc[0], sc[1]].join('|');
    if (key === hudCache) return;
    hudCache = key;
    hudModeName.textContent = modeName;
    hudModeSub.textContent = modeSub;
    sbNameL.textContent = nm[0];
    sbNameR.textContent = nm[1];
    sbScoreL.textContent = sc[0];
    sbScoreR.textContent = sc[1];
  }

  function spark(x, y, c, n) {
    if (REDUCED) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 80 + Math.random() * 260;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2 + Math.random() * 3, c, life: 0.5, max: 0.5 });
    }
  }

  // ── loop ──────────────────────────────────────────
  // Comandi applicati una volta per fotogramma (mazza subito sul puntatore), fisica a
  // passo fisso con accumulatore, invio di rete col ritmo di pewplay-net.js (non legato agli fps).
  let last = performance.now(), acc = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (state === 'playing' || (mode === 'online' && net && state !== 'menu')) {
      applyControls(dt);
      acc += dt;
      let n = 0;
      while (acc >= STEP && n < 8) { physics(STEP); acc -= STEP; n++; }
      if (n >= 8) acc = 0;
    } else acc = 0;
    if (link) {
      link.frame(dt);
      const st = link.stats();
      if (net) { net.rtt = st.rtt; net.direct = st.direct; }
    }
    if (mode === 'online' && net) watchdog();
    for (const q of sparks) { q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.96; q.vy *= 0.96; }
    sparks = sparks.filter(q => q.life > 0);
    flash = Math.max(0, flash - dt * 1.6);
    shake = Math.max(0, shake - dt * 40);
    draw();
    requestAnimationFrame(frame);
  }

  function keyDir(up, down, left, right) {
    let dx = (keys[right] ? 1 : 0) - (keys[left] ? 1 : 0);
    let dy = (keys[down] ? 1 : 0) - (keys[up] ? 1 : 0);
    if (!dx && !dy) return null;
    return view.rot ? [dy, -dx] : [dx, dy];
  }

  const KEY_SPEED = 1600;
  // Comandi, una volta per fotogramma: la mazza è sul puntatore (o sul tasto) subito,
  // prima della fisica e del disegno dello stesso fotogramma.
  function applyControls(dt) {
    // keyboard: bottom/left player on arrows (and WASD when alone), top/right player on WASD in 2-player mode
    const k1 = keyDir('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight') || (mode !== 'duo' ? keyDir('KeyW', 'KeyS', 'KeyA', 'KeyD') : null);
    if (k1) { me.tx = me.x + k1[0] * KEY_SPEED * dt; me.ty = me.y + k1[1] * KEY_SPEED * dt; }
    if (mode === 'duo') {
      const k2 = keyDir('KeyW', 'KeyS', 'KeyA', 'KeyD');
      if (k2) { op.tx = op.x + k2[0] * KEY_SPEED * dt; op.ty = op.y + k2[1] * KEY_SPEED * dt; }
    } else if (mode === 'cpu') ai(dt);          // l'AI si muove a velocità limitata (livello)
    else if (net && net.host && net.peer) {
      // mazza dell'ospite: ultima posizione ricevuta + velocità × età vera (tetto 100 ms),
      // nessuna interpolazione a costante fissa sopra
      const age = net.peer.age + (performance.now() - net.peer.at);
      op.tx = clamp(link.extrapolate(net.peer.x, net.peer.vx, age, 100), MR, TW - MR);
      op.ty = clamp(link.extrapolate(net.peer.y, net.peer.vy, age, 100), MR, TH / 2 - MR);
    }
    snapMallet(me, dt, true);
    snapMallet(op, dt, false);
    if (mode === 'online' && net && !net.host && net.peer) {
      const v = net.view;
      const age = net.peer.age + (performance.now() - net.peer.at);
      v.op.x = clamp(link.extrapolate(net.peer.x, net.peer.vx, age, 100), MR, TW - MR);
      v.op.y = clamp(link.extrapolate(net.peer.y, net.peer.vy, age, 100), MR, TH / 2 - MR);
    }
  }

  // Fisica a passo fisso (STEP). L'host è l'unico arbitro di disco e punteggio; l'ospite
  // prevede il disco in locale (guestPhysics) e decide i propri colpi.
  function physics(dt) {
    if (mode === 'online' && net && !net.host) { guestPhysics(dt); return; }
    if (state === 'over' || (state === 'paused' && mode !== 'online')) return;
    if (mode === 'online' && net && net.waiting) return;
    if (mode === 'online' && net && net.pending !== null) {
      // gol nella porta dell'ospite in attesa: un suo colpo appena arrivato può ancora salvarlo
      net.pending -= dt;
      if (net.pending <= 0) { net.pending = null; scored(0); }
      return;
    }
    const who = step(dt);
    if (who === 0 && mode === 'online') { net.pending = 0.25; puck.vx = 0; puck.vy = 0; }
    else if (who >= 0) scored(who);
  }

  // ── online ───────────────────────────────────────
  // L'host calcola disco e punteggio nelle sue coordinate (host = in basso). L'ospite vede il
  // tavolo girato, manda la sua mazza e i suoi colpi, e prevede il disco in locale.
  // Trasporto, numeri n, orari t, età vera, ping e sonde: multiplayer/pewplay-net.js.
  const R = v => Math.round(v * 10) / 10;
  function startOnline(r) {
    room = r;
    mode = 'online';
    newMatch();
    net = {
      host: r.isHost, againMe: false, againPeer: false,
      last: null, peer: null, target: null,
      view: { puck: { x: TW / 2, y: TH / 2, vx: 0, vy: 0 }, op: { x: TW / 2, y: 150 }, score: [0, 0], serve: true },
      prevVy: 0, prevScore: [0, 0], ended: false,
      pending: null, localT: null, lastHit: 0, puckInit: false,
      waiting: false, prevState: null, resumeOver: null, rtt: 0, direct: !!r.direct,
    };
    if (net.host) r.markPlaying();
    link = window.PewPlayNet.create(r, {
      // host: disco, sua mazza (posizione+velocità), punteggio, servizio, fine
      // ospite: sua mazza nelle coordinate dell'host (posizione+velocità)
      getState: () => net.host
        ? { p: [R(puck.x), R(puck.y), R(puck.vx), R(puck.vy)], h: [R(me.x), R(me.y), R(me.vx), R(me.vy)], s: [score[0], score[1]], sv: serveT > 0 ? 1 : 0, o: state === 'over' ? (score[0] >= WIN ? 0 : 1) : -1 }
        : { x: R(TW - me.x), y: R(TH - me.y), vx: R(-me.vx), vy: R(-me.vy) },
      onState: (d, age) => { heard(); if (net.host) hostState(d, age); else guestState(d, age); },
      onEvent: (type, d, age) => {
        heard();
        if (type === 'hit' && net.host) onGuestHit(d, age);
        else if (type === 'again') { net.againPeer = true; checkRematch(); }
      },
    });
    // Sonde per tools/mp-test/lag-test.cjs (coordinate dell'host, uguali sui due schermi).
    link.probe('ball', () => (net && !net.host) ? [TW - net.view.puck.x, TH - net.view.puck.y] : [puck.x, puck.y]);
    link.probe('p0', () => (net && !net.host) ? [TW - net.view.op.x, TH - net.view.op.y] : [me.x, me.y]);
    link.probe('p1', () => (net && !net.host) ? [TW - me.x, TH - me.y] : [op.x, op.y]);
    link.probe('meScreen', () => { const sc = toScreen(me.x, me.y); return [sc.x, sc.y]; });
    ptr.x = W / 2; ptr.y = H / 2;
    r.on('player-left', () => leftAlone('Your rival left the match.'));
    r.on('closed', ev => { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    state = 'playing';
    hideOverlay();
  }
  function hostState(d, age) {
    if (!d || typeof d.x !== 'number' || typeof d.y !== 'number') return;
    net.peer = {
      x: clamp(d.x, MR, TW - MR), y: clamp(d.y, MR, TH / 2 - MR),
      vx: typeof d.vx === 'number' ? clamp(d.vx, -2600, 2600) : 0,
      vy: typeof d.vy === 'number' ? clamp(d.vy, -2600, 2600) : 0,
      age, at: performance.now(),
    };
  }
  // colpo dell'ospite (già nelle coordinate dell'host, deciso da lui nel fotogramma del contatto):
  // lo applico riportando il disco avanti dell'età vera del messaggio, con la stessa fisica
  function onGuestHit(d, age) {
    if (!net || !net.host || !d || state === 'over' || serveT > 0) return;
    if (![d.x, d.y, d.vx, d.vy].every(Number.isFinite)) return;
    if (Math.hypot(puck.x - d.x, puck.y - d.y) >= 260) return;
    const sp = Math.hypot(d.vx, d.vy), k = sp > 1500 ? 1500 / sp : 1;
    const q = advancePuck({ x: clamp(d.x, PR, TW - PR), y: clamp(d.y, PR, TH / 2 + PR), vx: d.vx * k, vy: d.vy * k }, Math.min(age, 250) / 1000);
    puck.x = q.x; puck.y = q.y; puck.vx = q.vx; puck.vy = q.vy;
    net.pending = null;
    sfx.hit(sp);
  }
  function guestState(s, age) {
    if (!s || !s.p || !s.h || !s.s) return;
    net.last = s;
    net.peer = { x: TW - s.h[0], y: TH - s.h[1], vx: -(s.h[2] || 0), vy: -(s.h[3] || 0), age, at: performance.now() };
    // disco dell'host portato avanti dell'età vera del messaggio, con la stessa fisica (pareti, porte, attrito)
    net.target = advancePuck({ x: TW - s.p[0], y: TH - s.p[1], vx: -s.p[2], vy: -s.p[3] }, s.sv ? 0 : age / 1000);
    const sc = [s.s[1], s.s[0]];               // flip: my score first
    if (sc[0] !== net.prevScore[0] || sc[1] !== net.prevScore[1]) {
      const restart = sc[0] + sc[1] < net.prevScore[0] + net.prevScore[1];   // rivincita: punteggio azzerato
      if (!restart) { flash = REDUCED ? 0 : 1; shake = REDUCED ? 0 : 8; sfx.goal(sc[0] > net.prevScore[0]); }
      net.prevScore = sc;
      net.localT = null;
    }
    const vy = -s.p[3];
    if (Math.sign(vy) !== Math.sign(net.prevVy) && Math.abs(vy) > 120 && performance.now() - net.lastHit > 250) sfx.hit(Math.hypot(s.p[2], s.p[3]));
    net.prevVy = vy;
    net.view.score = sc;
    net.view.serve = !!s.sv;
    if (s.o >= 0 && !net.ended) { net.ended = true; finish(s.o === 1 ? 0 : 1); }
    if (s.o < 0 && net.ended) {
      net.ended = false; net.againMe = false; net.againPeer = false;
      state = 'playing'; hideOverlay();
    }
  }
  // muove il disco senza mazze (pareti, porte, attrito): previsione locale, stessa fisica dell'host.
  // Attraverso la bocca della porta il disco esce (anticipazione del gol), come in step().
  function advancePuck(p, t) {
    const q = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
    let left = t;
    while (left > 1e-4) {
      const h = Math.min(STEP, left); left -= h;
      advanceInPlace(q, h);
    }
    return q;
  }
  function advanceInPlace(q, dt) {
    q.x += q.vx * dt; q.y += q.vy * dt;
    const f = Math.pow(0.996, dt * 60); q.vx *= f; q.vy *= f;
    if (q.x < PR) { q.x = PR; q.vx = Math.abs(q.vx) * 0.92; }
    if (q.x > TW - PR) { q.x = TW - PR; q.vx = -Math.abs(q.vx) * 0.92; }
    const mouth = q.x > TW / 2 - GOAL / 2 && q.x < TW / 2 + GOAL / 2;
    if (q.y < PR && !mouth) { q.y = PR; q.vy = Math.abs(q.vy) * 0.92; }
    if (q.y > TH - PR && !mouth) { q.y = TH - PR; q.vy = -Math.abs(q.vy) * 0.92; }
  }
  // Ospite: il disco gira in locale a ogni passo con la stessa fisica dell'host. Quando arriva
  // uno stato lo porto avanti dell'età vera (guestState) e correggo: errore piccolo →
  // net.correct in ~80 ms, errore grande (colpo dell'altro, gol) → salto. Mai inseguimento
  // a costante fissa della posizione ricevuta.
  function guestPhysics(dt) {
    const s = net.last;
    if (!s || net.waiting || state === 'over') return;
    const v = net.view, b = v.puck, tgt = net.target;
    const now = performance.now();
    if (s.sv || !tgt) {
      if (tgt) { b.x = tgt.x; b.y = tgt.y; b.vx = tgt.vx; b.vy = tgt.vy; net.puckInit = true; }
      return;
    }
    advanceInPlace(tgt, dt);
    // disco già uscito in alto (ho segnato): l'host lo rimette in servizio nella sua metà;
    // lo anticipo in locale invece di farlo volare fuori in attesa dello stato
    if (b.y < -PR * 2 && tgt.vy < 0 && net.localT === null) { b.x = TW / 2; b.y = TH / 2 - 90; b.vx = 0; b.vy = 0; return; }
    // disco uscito in basso senza mio colpo: l'host lo tiene fermo in attesa (pending) prima
    // di segnare; lo congelo dove è uscito, lo stato col servizio lo rimetterà in gioco
    if (b.y > TH + PR * 2 && net.localT === null) { b.vx = 0; b.vy = 0; return; }
    if (!net.puckInit) { b.x = tgt.x; b.y = tgt.y; b.vx = tgt.vx; b.vy = tgt.vy; net.puckInit = true; }
    else {
      advanceInPlace(b, dt);
      if (net.localT !== null) {
        // mio colpo previsto in locale: aspetto che l'host lo confermi (disco che va nella
        // stessa direzione vicino alla mia previsione) prima di correggere verso il suo stato
        net.localT += dt;
        const confirmed = net.localT > 0.08 && (tgt.vx * b.vx + tgt.vy * b.vy) > 0 && Math.hypot(tgt.x - b.x, tgt.y - b.y) < 90;
        if (confirmed || net.localT > 0.45) net.localT = null;
      }
      if (net.localT === null) {
        const err = Math.hypot(tgt.x - b.x, tgt.y - b.y);
        if (err > 90) { b.x = tgt.x; b.y = tgt.y; b.vx = tgt.vx; b.vy = tgt.vy; }
        else {
          link.correct(b, tgt, dt, 80, 90);
          const k = 1 - Math.exp(-dt * 1000 / 80);
          b.vx += (tgt.vx - b.vx) * k; b.vy += (tgt.vy - b.vy) * k;
        }
      }
    }
    // il mio colpo: lo calcolo qui nel passo del contatto, cambio subito il disco locale e lo
    // mando all'host come evento affidabile con n e t (pewplay-net.js)
    if (state === 'playing' && net.localT === null && now - net.lastHit > 140) {
      const dx = b.x - me.x, dy = b.y - me.y, d = Math.hypot(dx, dy);
      if (d > 0 && d < PR + MR) {
        const nx = dx / d, ny = dy / d;
        const rel = (b.vx - me.vx) * nx + (b.vy - me.vy) * ny;
        if (rel < 0) {
          let vx = b.vx - 1.9 * rel * nx, vy = b.vy - 1.9 * rel * ny;
          const sp = Math.hypot(vx, vy);
          if (sp > 1500) { vx *= 1500 / sp; vy *= 1500 / sp; }
          b.x = me.x + nx * (PR + MR); b.y = me.y + ny * (PR + MR);
          b.vx = vx; b.vy = vy;
          net.localT = 0;
          net.lastHit = now;
          sfx.hit(Math.hypot(vx, vy));
          spark(b.x, b.y, COL.p1, 6);
          link.event('hit', { x: R(TW - b.x), y: R(TH - b.y), vx: R(-vx), vy: R(-vy) });
        }
      }
    }
  }
  function requestRematch() {
    if (!link || !net) return;
    net.againMe = true;
    link.event('again', {});
    checkRematch();
  }
  function checkRematch() {
    if (!net || !net.host || !net.againMe || !net.againPeer) return;
    net.againMe = false; net.againPeer = false;
    newMatch();
    net.pending = null; net.peer = null;
    state = 'playing';
    hideOverlay();
  }
  // ── l'avversario non risponde più (app chiusa, telefono in tasca, rete persa) ──
  const WAIT_AFTER = 4000, GIVE_UP_AFTER = 15000;
  function heard() {
    if (!net || !net.waiting) return;
    net.waiting = false;
    if (net.prevState === 'over') { if (net.resumeOver) net.resumeOver(); }
    else if (net.prevState === 'paused') { state = 'playing'; pause(); }
    else { state = 'playing'; hideOverlay(); }
  }
  function watchdog() {
    if (!link) return;
    const silent = link.silence();
    if (silent > GIVE_UP_AFTER) { leftAlone('Your rival lost the connection or closed the game.'); return; }
    if (silent > WAIT_AFTER && !net.waiting) {
      net.waiting = true;
      net.prevState = state;
      const wasOver = state === 'over';
      const title = ovTitle.textContent, text = ovText.textContent, oa = ovActions, p1 = ovPrimary.textContent, p2 = ovSecondary.textContent;
      net.resumeOver = wasOver ? () => showActions(title, text, p1, oa.primary, p2, oa.secondary) : null;
      if (!wasOver) state = 'paused';
      showActions('Connection', 'Waiting for your rival…\nThe match ends if they do not come back.', 'Leave match', () => { leaveOnline(); openMenu(); }, null, null);
    }
  }
  function leftAlone(msg) {
    if (!net) return;
    leaveOnline();
    state = 'over';
    mode = 'cpu';
    showActions('Match over', msg, 'Main menu', openMenu, null, null);
  }
  function leaveOnline() {
    const r = room;
    if (link) link.destroy();
    link = null; net = null; room = null;
    if (r) r.leave().catch(() => {});
  }

  // ── flow & overlays ──────────────────────────────
  function startLocal(m, lv) {
    leaveOnline();
    mode = m;
    if (lv !== undefined) { level = lv; store.set('level', lv); }
    newMatch();
    state = 'playing';
    hideOverlay();
  }
  function finish(who) {
    state = 'over';
    let title, text = score && net && !net.host ? net.view.score.join(' – ') : score[0] + ' – ' + score[1];
    if (mode === 'cpu') {
      const st = store.get('stats-' + level, { w: 0, l: 0 });
      if (who === 0) st.w++; else st.l++;
      store.set('stats-' + level, st);
      title = who === 0 ? 'You win!' : 'The computer wins';
      text += '\n' + LEVELS[level] + ': ' + st.w + ' wins · ' + st.l + ' losses';
    } else if (mode === 'duo') title = (who === 0 ? 'Teal' : 'Red') + ' wins!';
    else title = who === 0 ? 'You win!' : 'Your rival wins';
    if (who === 0 || mode === 'duo') sfx.win(); else sfx.lose();
    if (mode === 'online') {
      showActions(title, text, 'Rematch', () => {
        if (!room) return;
        requestRematch();
        ovText.textContent = 'Waiting for your rival…';
      }, 'Leave', () => { leaveOnline(); openMenu(); });
    } else {
      showActions(title, text, 'Play again', () => startLocal(mode), 'Main menu', openMenu);
    }
  }
  function openMenu() {
    leaveOnline();
    state = 'menu';
    if (!me) newMatch();
    overlay.classList.add('hidden');
    startEl.classList.remove('hidden');
    startEl.scrollTop = 0;
    paintLevel();
    const st = store.get('stats-' + level, { w: 0, l: 0 });
    recordEl.textContent = st.w + st.l ? LEVELS[level] + ' record: ' + st.w + ' wins · ' + st.l + ' losses' : '';
  }
  function showActions(title, text, primary, onPrimary, secondary, onSecondary) {
    ovTitle.textContent = title;
    ovText.textContent = text;
    ovPrimary.textContent = primary;
    ovSecondary.textContent = secondary || '';
    ovSecondary.classList.toggle('hidden', !secondary);
    ovActions = { primary: onPrimary, secondary: onSecondary };
    overlay.classList.remove('hidden');
  }
  function hideOverlay() { overlay.classList.add('hidden'); startEl.classList.add('hidden'); }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    keys = {};
    if (mode === 'online') {
      showActions('Online match', 'The match keeps running while this is open.', 'Back to the table', resume, 'Leave match', () => { leaveOnline(); openMenu(); });
    } else {
      showActions('Paused', score[0] + ' – ' + score[1], 'Resume', resume, 'Main menu', openMenu);
    }
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    last = performance.now();
    hideOverlay();
  }
  function setSound(on) {
    soundOn = on; store.set('sound', on);
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }

  // ── input ─────────────────────────────────────────
  canvas.addEventListener('pointerdown', e => {
    audio();
    ptr.x = e.clientX; ptr.y = e.clientY;
    if (state !== 'playing') return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const t = toTable(e.clientX, e.clientY);
    const who = mode === 'duo' && t.y < TH / 2 ? op : me;
    touches.set(e.pointerId, who);
    who.tx = t.x; who.ty = t.y;
  });
  canvas.addEventListener('pointermove', e => {
    // ultima posizione del puntatore, anche con gli eventi raggruppati del browser (coalesced):
    // è quella che la mazza raggiunge nel fotogramma in cui si disegna
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    const lastEv = evs && evs.length ? evs[evs.length - 1] : e;
    ptr.x = lastEv.clientX; ptr.y = lastEv.clientY;
    if (state !== 'playing') return;
    const t = toTable(lastEv.clientX, lastEv.clientY);
    let who = touches.get(e.pointerId);
    if (!who && e.pointerType === 'mouse') who = me;
    if (who) { who.tx = t.x; who.ty = t.y; }
  });
  window.addEventListener('pointermove', e => { ptr.x = e.clientX; ptr.y = e.clientY; });
  const up = e => { if (touches) touches.delete(e.pointerId); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  document.addEventListener('keydown', e => {
    if (document.querySelector('.ppl')) return; // online lobby is open
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
      e.preventDefault();
      if (state === 'playing') pause(); else if (state === 'paused') resume();
      return;
    }
    if (!startEl.classList.contains('hidden')) return; // schermata iniziale: tastiera ai pulsanti
    if (!overlay.classList.contains('hidden')) {
      if ((e.code === 'Enter' || e.code === 'Space') && !onButton) { e.preventDefault(); ovActions.primary && ovActions.primary(); }
      return;
    }
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (onButton) e.target.blur();
    keys[e.code] = true;
  });
  document.addEventListener('keyup', e => { keys[e.code] = false; });

  function press(btn, fn) { btn.addEventListener('click', e => { audio(); sfx.click(); btn.blur(); fn(e); }); }
  segBtns.forEach(b => press(b, () => { level = Number(b.dataset.level); store.set('level', level); paintLevel(); const st = store.get('stats-' + level, { w: 0, l: 0 }); recordEl.textContent = st.w + st.l ? LEVELS[level] + ' record: ' + st.w + ' wins · ' + st.l + ' losses' : ''; }));
  press($('btn-cpu'), () => startLocal('cpu', level));
  press($('btn-duo'), () => startLocal('duo'));
  press($('btn-online'), () => {
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Air Hockey', onReady: startOnline, onCancel: openMenu });
  });
  press(ovPrimary, () => ovActions.primary && ovActions.primary());
  press(ovSecondary, () => ovActions.secondary && ovActions.secondary());
  // ── fullscreen: pulsante rosso dentro il gioco, anche in menu ──
  // Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
  // Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    const el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  press(btnFs, () => {
    try {
      let pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        const el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(() => btnFs.classList.add('hidden'));
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  press(btnPause, () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));
  for (const b of [btnPause, btnSound, btnFs]) b.addEventListener('pointerdown', e => e.stopPropagation());

  // online: chi resta via troppo a lungo esce dalla partita, così l'altro non resta bloccato
  let awayTimer = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      if (room) awayTimer = setTimeout(() => {
        if (document.hidden && room) { leaveOnline(); state = 'over'; mode = 'cpu'; showActions('Match over', 'You were away too long and left the online match.', 'Main menu', openMenu, null, null); }
      }, GIVE_UP_AFTER);
    } else clearTimeout(awayTimer);
  });
  window.addEventListener('pagehide', () => leaveOnline());
  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', () => leaveOnline());

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  resize();
  newMatch();
  openMenu();
  requestAnimationFrame(t => { last = t; frame(t); });
})();
