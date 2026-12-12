// Air Hockey — PewPlay
// Table 500×800 (turned sideways on wide screens). Against the computer,
// two players on one screen (multi-touch) or online with the PewPlay module.
// Plain script (no modules): works by opening index.html directly.
(function () {
  'use strict';

  const GAME_ID = 'air-hockey';
  const TW = 500, TH = 800, GOAL = 170, PR = 22, MR = 36, WIN = 7;
  const LEVELS = ['Easy', 'Normal', 'Hard'];
  const AI_SPEED = [520, 820, 1150];
  const NET_HZ = 30;            // aggiornamenti al secondo via Firebase (stato dell'host e mazza dell'ospite)
  const NET_HZ_DIRECT = 60;     // con il collegamento diretto tra i due giocatori

  const COL = {
    bg: '#0a0a0f', frame: '#1c1c27', rim: '#2a2a38', felt: '#eef0f6', dot: 'rgba(60,60,110,.10)',
    line: '#6a4af0', circle: '#9aa3c7', goal: '#0a0a0f',
    p1: '#14a39a', p1in: '#9fe6df', p2: '#ef5b3a', p2in: '#ffc3b3', puck: '#2b2422', puckRing: '#6a5a52',
    text: '#f2f2f7', muted: '#a1a1b3', glow: 'rgba(124,92,252,.08)',
  };
  // colori che cambiano con il tema del sito (chiaro / scuro)
  const THEMES = {
    dark: { bg: '#0a0a0f', frame: '#1c1c27', rim: '#2a2a38', felt: '#eef0f6', goal: '#0a0a0f', text: '#f2f2f7', muted: '#a1a1b3', glow: 'rgba(124,92,252,.08)' },
    light: { bg: '#f7f7fa', frame: '#dedde6', rim: '#ebeaf0', felt: '#ffffff', goal: '#c9c8d6', text: '#161622', muted: '#5f5f73', glow: 'rgba(124,92,252,.07)' },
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
  const btnPause = $('btn-pause'), btnSound = $('btn-sound');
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
  let room = null, net = null;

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
    me = { x: TW / 2, y: TH - 110, vx: 0, vy: 0, tx: TW / 2, ty: TH - 110 };
    op = { x: TW / 2, y: 110, vx: 0, vy: 0, tx: TW / 2, ty: 110 };
    score = [0, 0]; flash = 0; touches = new Map(); sparks = [];
    resetPuck(Math.random() < 0.5 ? 0 : 1);
  }

  // ── physics ───────────────────────────────────────
  function movePaddle(p, dt, bottom) {
    const minY = bottom ? TH / 2 + MR : MR, maxY = bottom ? TH - MR : TH / 2 - MR;
    const tx = clamp(p.tx, MR, TW - MR), ty = clamp(p.ty, minY, maxY);
    const k = Math.min(1, dt * 30);
    const nx = p.x + (tx - p.x) * k, ny = p.y + (ty - p.y) * k;
    p.vx = (nx - p.x) / dt; p.vy = (ny - p.y) / dt;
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
    const dx = tx - op.x, dy = ty - op.y, d = Math.hypot(dx, dy), m = Math.min(d, sp * dt);
    op.tx = op.x + (d ? dx / d * m * 2 : 0); op.ty = op.y + (d ? dy / d * m * 2 : 0);
  }
  // returns 0/1 when someone scores
  function step(dt) {
    if (mode === 'cpu') ai(dt);
    movePaddle(me, dt, true); movePaddle(op, dt, false);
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
    flash = 1; shake = 10;
    spark(TW / 2, who === 0 ? 0 : TH, who === 0 ? COL.p1 : COL.p2, 36);
    sfx.goal(who === 0 || mode === 'duo');
    if (score[who] >= WIN) return finish(who);
    resetPuck(who === 0 ? 1 : 0);
  }

  // ── view ──────────────────────────────────────────
  // margini dal bordo dello schermo: il tavolo (cornice compresa) sta ad almeno 16 px dai lati e dal fondo;
  // la barra in alto (punteggi a sinistra, pausa/audio a destra) a 24 px dai lati e 16 px dall'alto, lontana
  // dagli angoli arrotondati del telefono. In più la zona sicura (notch, barra dei gesti).
  const EDGE = 16, HEAD_X = 24, HEAD_Y = 16, BTN_W = 96, BTN_H = 44;
  let SAFE = { t: 0, r: 0, b: 0, l: 0 };
  function readSafe() {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(d);
    const cs = getComputedStyle(d);
    SAFE = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    d.remove();
  }
  // righe della barra in alto (le stesse per tutta la partita, così il tavolo non si sposta)
  function hudLines() {
    const nm = names();
    const ping = mode === 'online' ? 'Ping 999 ms · direct' : '';
    ctx.font = '800 15px system-ui, sans-serif';
    const a = ctx.measureText(nm[0] + '  0').width, b = ctx.measureText(nm[1] + '  0').width;
    ctx.font = '700 12px system-ui, sans-serif';
    return { a, b, ping: ping ? ctx.measureText(ping).width : 0 };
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
  // sceglie dove mettere il tavolo: sotto la barra in alto, oppure (in orizzontale) a tutta altezza con
  // punteggi e pulsanti nello spazio libero ai lati. Tiene la disposizione col tavolo più grande.
  function layout() {
    const key = W + 'x' + H + '|' + mode + '|' + level;
    if (key === layoutKey) return;
    layoutKey = key;
    const S = SAFE, rot = W > H * 1.05;
    const pad = 22;                 // cornice del tavolo
    const w = (rot ? TH : TW) + pad * 2, h = (rot ? TW : TH) + pad * 2;
    const L = hudLines();
    const fit = (x0, y0, x1, y1) => {
      const s = Math.min((x1 - x0) / w, (y1 - y0) / h);
      return { s, rot, x: x0 + (x1 - x0 - w * s) / 2 + pad * s, y: y0 + (y1 - y0 - h * s) / 2 + pad * s, side: false };
    };
    const bottom = H - S.b - EDGE, left = S.l + EDGE, right = W - S.r - EDGE;
    // A: barra in alto riservata (una riga di nomi + eventuale ping sotto)
    const headH = HEAD_Y + BTN_H + 8;
    let best = fit(left, S.t + headH, right, bottom);
    if (rot) {
      // B: tavolo a tutta altezza, nomi (in colonna) a sinistra, pulsanti a destra, ping sotto i pulsanti
      const sideL = S.l + HEAD_X + Math.max(L.a, L.b) + 14, sideR = S.r + HEAD_X + Math.max(BTN_W, L.ping) + 14;
      const side = Math.max(sideL, sideR);
      const b = fit(side, S.t + EDGE, W - side, bottom);
      if (b.s > best.s * 1.02) { b.side = true; best = b; }
    }
    view = best;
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

  function mallet(p, outer, inner) {
    disc(p.x + 4, p.y + 6, MR, 'rgba(20,20,40,.18)');
    disc(p.x, p.y, MR, outer);
    disc(p.x, p.y, MR * 0.78, shade(outer));
    disc(p.x, p.y, MR * 0.46, inner);
    disc(p.x - MR * 0.12, p.y - MR * 0.14, MR * 0.16, 'rgba(255,255,255,.55)');
  }
  function shade(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.round(((n >> 16) & 255) * 0.82), g = Math.round(((n >> 8) & 255) * 0.82), b = Math.round((n & 255) * 0.82);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function draw() {
    layout();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
    // warm floor glow
    const g = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.7);
    g.addColorStop(0, COL.glow); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0;
    tableTransform();
    if (shake) { ctx.translate(sx, sy); }
    // frame
    rr(-22, -22, TW + 44, TH + 44, 46); ctx.fillStyle = COL.frame; ctx.fill();
    rr(-12, -12, TW + 24, TH + 24, 36); ctx.fillStyle = COL.rim; ctx.fill();
    // felt
    rr(0, 0, TW, TH, 28); ctx.fillStyle = COL.felt; ctx.fill();
    ctx.save(); rr(0, 0, TW, TH, 28); ctx.clip();
    ctx.fillStyle = COL.dot;
    for (let y = 16; y < TH; y += 24) for (let x = (y / 24) % 2 ? 16 : 28; x < TW; x += 24) ctx.fillRect(x - 1, y - 1, 3, 3);
    // halves tint
    ctx.fillStyle = 'rgba(20,163,154,.05)'; ctx.fillRect(0, TH / 2, TW, TH / 2);
    ctx.fillStyle = 'rgba(239,91,58,.05)'; ctx.fillRect(0, 0, TW, TH / 2);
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
      if (!serving || Math.sin(time * 18) > -0.3) {
        disc(pk.x + 3, pk.y + 4, PR, 'rgba(20,20,40,.2)');
        disc(pk.x, pk.y, PR, COL.puck);
        ctx.strokeStyle = COL.puckRing; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(pk.x, pk.y, PR * 0.62, 0, Math.PI * 2); ctx.stroke();
      }
      mallet(me, COL.p1, COL.p1in);
      mallet(net && !net.host ? net.view.op : op, COL.p2, COL.p2in);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state !== 'menu' && me) hud();
  }

  function names() {
    if (mode === 'cpu') return ['You', LEVELS[level] + ' CPU'];
    if (mode === 'online') return ['You', 'Rival'];
    return ['Teal', 'Red'];
  }
  function hud() {
    const nm = names();
    const sc = net && !net.host ? net.view.score : score;
    // big faint score digits on each half
    const a = toScreen(TW / 2, TH * 0.75), b = toScreen(TW / 2, TH * 0.25);
    const fs = Math.round(view.s * 150);
    ctx.font = '900 ' + fs + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(20,163,154,.16)'; ctx.fillText(String(sc[0]), a.x, a.y);
    ctx.fillStyle = 'rgba(239,91,58,.16)'; ctx.fillText(String(sc[1]), b.x, b.y);
    // barra in alto: lontana dagli angoli arrotondati (24 px dai lati, alla stessa altezza di pausa/audio)
    const hx = SAFE.l + HEAD_X, cy = SAFE.t + HEAD_Y + BTN_H / 2;
    const t1 = nm[0] + '  ' + sc[0];
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    let pingX = hx, pingY = cy + 22, pingAlign = 'left';
    if (view.side) {
      // in orizzontale col tavolo a tutta altezza: un nome per riga nello spazio a sinistra
      ctx.fillStyle = COL.p1; ctx.fillText(t1, hx, cy - 9);
      ctx.fillStyle = COL.p2; ctx.fillText(nm[1] + '  ' + sc[1], hx, cy + 13);
      pingX = W - SAFE.r - HEAD_X; pingY = SAFE.t + HEAD_Y + BTN_H + 16; pingAlign = 'right';
    } else {
      const w1 = ctx.measureText(t1).width, end = W - SAFE.r - HEAD_X - BTN_W - 12;
      let two = sc[1] + '  ' + nm[1];
      // riga troppo lunga (telefono stretto): accorciata invece di finire sotto i pulsanti
      if (hx + w1 + 22 + ctx.measureText(two).width > end) two = sc[1] + '  ' + (mode === 'cpu' ? 'CPU' : nm[1]);
      ctx.fillStyle = COL.p1; ctx.fillText(t1, hx, cy - (mode === 'online' ? 7 : 0));
      ctx.fillStyle = COL.p2; ctx.fillText(two, hx + w1 + 22, cy - (mode === 'online' ? 7 : 0));
      pingY = cy + 13;
      const room = end - (hx + w1 + 22 + ctx.measureText(two).width);
      if (mode !== 'online' && room > 120) {
        ctx.textAlign = 'left'; ctx.fillStyle = COL.muted; ctx.font = '700 12px system-ui, sans-serif';
        ctx.fillText('FIRST TO ' + WIN, hx + w1 + 22 + ctx.measureText(two).width + 22, cy);
      }
    }
    ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = pingAlign;
    if (mode === 'online' && net && net.rtt) {
      // ritardo di rete: verde fino a 100 ms, giallo fino a 200, rosso oltre
      const ms = Math.round(net.rtt);
      ctx.fillStyle = ms <= 100 ? '#22a06b' : ms <= 200 ? '#d39b00' : '#e5484d';
      ctx.fillText('Ping ' + ms + ' ms' + (net.direct ? ' · direct' : ''), pingX, pingY);
    }
  }

  function spark(x, y, c, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 80 + Math.random() * 260;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2 + Math.random() * 3, c, life: 0.5, max: 0.5 });
    }
  }

  // ── loop ──────────────────────────────────────────
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (state === 'playing' || (mode === 'online' && net && state !== 'menu')) update(dt);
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

  function update(dt) {
    // keyboard: bottom/left player on arrows (and WASD when alone), top/right player on WASD in 2-player mode
    const k1 = keyDir('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight') || (mode !== 'duo' ? keyDir('KeyW', 'KeyS', 'KeyA', 'KeyD') : null);
    if (k1) { me.tx = me.x + k1[0] * 34; me.ty = me.y + k1[1] * 34; }
    if (mode === 'duo') {
      const k2 = keyDir('KeyW', 'KeyS', 'KeyA', 'KeyD');
      if (k2) { op.tx = op.x + k2[0] * 34; op.ty = op.y + k2[1] * 34; }
    }

    if (mode === 'online' && !net.host) { guestUpdate(dt); return; }
    if (mode === 'online' && (state === 'over' || net.waiting)) { hostSend(dt); return; }
    if (mode === 'online' && net.pending !== null) {
      // gol nella porta dell'ospite in attesa: un suo colpo appena arrivato può ancora salvarlo
      net.pending -= dt;
      movePaddle(me, dt, true); movePaddle(op, dt, false);
      if (net.pending <= 0) { net.pending = null; scored(0); }
      hostSend(dt);
      return;
    }
    const sub = 4;
    for (let i = 0; i < sub; i++) {
      const who = step(dt / sub);
      if (who === 0 && mode === 'online') { net.pending = 0.25; puck.vx = 0; puck.vy = 0; break; }
      if (who >= 0) { scored(who); break; }
      if (state === 'over') break;
    }
    if (mode === 'online') hostSend(dt);
  }

  // ── online ───────────────────────────────────────
  // The host runs the physics in its own frame (host = bottom). The guest sees the
  // table flipped, sends only its mallet and draws what the host sends (interpolated).
  const R = v => Math.round(v * 10) / 10;
  function startOnline(r) {
    room = r;
    mode = 'online';
    newMatch();
    net = {
      host: r.isHost, acc: 0, seq: 0, overSent: false, again: new Set(),
      last: null, recvAt: 0,
      view: { puck: { x: TW / 2, y: TH / 2 }, op: { x: TW / 2, y: 110 }, score: [0, 0], serve: true },
      prevVy: 0, prevScore: [0, 0], ended: false,
      pending: null, local: null, lastHit: 0,
      lastSeen: performance.now(), waiting: false, mineSeq: 0,
      sentAt: {}, rtt: 0, peerSeq: 0, target: null, direct: !!r.direct,
    };
    if (net.host) r.markPlaying();
    // dati dell'ospite (mazza + numeri per il ping): arrivano dal collegamento diretto o da Firebase
    const onMine = d => {
      if (!net || !net.host || !d) return;
      if (typeof d.n === 'number') { if (d.n <= net.peerSeq) return; net.peerSeq = d.n; }   // vecchio o fuori ordine
      if (typeof d.x === 'number' && typeof d.y === 'number') { op.tx = d.x; op.ty = d.y; heard(); }
      if (typeof d.e === 'number') rttSample(d.e);
    };
    // colpo dell'ospite (già nelle coordinate dell'host): l'host lo applica al disco
    const onHit = d => {
      if (!net || !net.host || !d || state === 'over' || serveT > 0) return;
      if ([d.x, d.y, d.vx, d.vy].every(Number.isFinite) && Math.hypot(puck.x - d.x, puck.y - d.y) < 260) {
        puck.x = clamp(d.x, PR, TW - PR); puck.y = clamp(d.y, PR, TH / 2 + PR);
        puck.vx = d.vx; puck.vy = d.vy;
        net.pending = null;
        sfx.hit(Math.hypot(d.vx, d.vy));
      }
    };
    r.on('players-data', all => {
      for (const uid in all) if (uid !== r.uid && all[uid]) onMine(all[uid]);
    });
    r.on('state', s => { if (net && !net.host && s) guestState(s); });
    r.on('direct-message', m => {
      if (!net || !m) return;
      if (m.k === 's' && !net.host && m.s) guestState(m.s);
      else if (m.k === 'm' && net.host) onMine(m.d);
      else if (m.k === 'hit' && net.host) onHit(m.d);
    });
    r.on('direct', open => { if (net) net.direct = open; });
    r.on('event', e => {
      if (!net) return;
      if (e.type === 'again' && net.host) {
        net.again.add(e.from);
        if (net.again.size >= 2) { net.again.clear(); newMatch(); net.pending = null; net.overSent = false; state = 'playing'; hideOverlay(); }
      }
      if (e.type === 'hit' && !e.mine) onHit(e.d);
    });
    r.on('player-left', () => leftAlone('Your rival left the match.'));
    r.on('closed', ev => { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    state = 'playing';
    hideOverlay();
  }
  function hostSend(dt) {
    net.acc += dt;
    if (net.acc < 1 / (net.direct ? NET_HZ_DIRECT : NET_HZ)) return;
    net.acc = 0;
    net.seq++;
    net.sentAt[net.seq % 128] = { n: net.seq, t: performance.now() };
    const st = {
      p: [R(puck.x), R(puck.y), R(puck.vx), R(puck.vy)],
      h: [R(me.x), R(me.y), R(me.vx), R(me.vy)],
      e: net.peerSeq,
      s: [score[0], score[1]],
      sv: serveT > 0 ? 1 : 0,
      o: state === 'over' ? (score[0] >= WIN ? 0 : 1) : -1,
      n: net.seq,
    };
    if (!room.sendDirect({ k: 's', s: st })) room.replaceState(st).catch(() => {});
    else if (net.seq % 30 === 0) room.replaceState(st).catch(() => {});   // copia lenta su Firebase, di riserva
  }
  function guestState(s) {
    if (!s.p || !s.h || !s.s) return;
    if (net.last && typeof s.n === 'number' && s.n <= net.last.n && s.n > net.last.n - 1000) return;   // vecchio o fuori ordine
    net.last = s; net.recvAt = performance.now();
    heard();
    if (typeof s.e === 'number') rttSample(s.e);
    // dove sarà il disco "adesso": stato dell'host + metà del ritardo di rete, nelle mie coordinate
    const lead = Math.min(0.2, (net.rtt || 120) / 2000);
    net.target = advancePuck({ x: TW - s.p[0], y: TH - s.p[1], vx: -s.p[2], vy: -s.p[3] }, s.sv ? 0 : lead);
    const sc = [s.s[1], s.s[0]];               // flip: my score first
    if (sc[0] !== net.prevScore[0] || sc[1] !== net.prevScore[1]) {
      const restart = sc[0] + sc[1] < net.prevScore[0] + net.prevScore[1];   // rivincita: punteggio azzerato
      if (!restart) { flash = 1; shake = 8; sfx.goal(sc[0] > net.prevScore[0]); }
      net.prevScore = sc;
      net.local = null;
    }
    const vy = -s.p[3];
    if (Math.sign(vy) !== Math.sign(net.prevVy) && Math.abs(vy) > 120 && performance.now() - net.lastHit > 250) sfx.hit(Math.hypot(s.p[2], s.p[3]));
    net.prevVy = vy;
    net.view.score = sc;
    net.view.serve = !!s.sv;
    if (s.o >= 0 && !net.ended) { net.ended = true; finish(s.o === 1 ? 0 : 1); }
    if (s.o < 0 && net.ended) { net.ended = false; state = 'playing'; hideOverlay(); }
  }
  // ritardo andata e ritorno: ogni lato rimanda l'ultimo numero ricevuto dall'altro
  function rttSample(seq) {
    const rec = net.sentAt[seq % 128];
    if (!rec || rec.n !== seq || rec.used) return;
    rec.used = true;
    const ms = performance.now() - rec.t;
    if (ms > 0 && ms < 3000) net.rtt = net.rtt ? net.rtt * 0.85 + ms * 0.15 : ms;
  }
  // muove il disco senza mazze (pareti, porte, attrito): previsione dell'ospite
  function advancePuck(p, t) {
    const q = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
    let left = t;
    while (left > 1e-4) {
      const h = Math.min(1 / 120, left); left -= h;
      q.x += q.vx * h; q.y += q.vy * h;
      const f = Math.pow(0.996, h * 60); q.vx *= f; q.vy *= f;
      if (q.x < PR) { q.x = PR; q.vx = Math.abs(q.vx) * 0.92; }
      if (q.x > TW - PR) { q.x = TW - PR; q.vx = -Math.abs(q.vx) * 0.92; }
      const mouth = q.x > TW / 2 - GOAL / 2 && q.x < TW / 2 + GOAL / 2;
      if (q.y < PR && !mouth) { q.y = PR; q.vy = Math.abs(q.vy) * 0.92; }
      if (q.y > TH - PR && !mouth) { q.y = TH - PR; q.vy = -Math.abs(q.vy) * 0.92; }
    }
    return q;
  }
  function guestUpdate(dt) {
    movePaddle(me, dt, true);
    net.acc += dt;
    if (net.acc >= 1 / (net.direct ? NET_HZ_DIRECT : NET_HZ)) {
      net.acc = 0;
      net.mineSeq++;
      net.sentAt[net.mineSeq % 128] = { n: net.mineSeq, t: performance.now() };
      const mine = { x: R(TW - me.x), y: R(TH - me.y), n: net.mineSeq, e: net.last ? net.last.n : 0 };
      if (!room.sendDirect({ k: 'm', d: mine }) || net.mineSeq % 30 === 0) room.setMine(mine).catch(() => {});
    }
    const s = net.last;
    if (!s) return;
    const v = net.view;
    const k = Math.min(1, dt * 18);
    const now = performance.now();
    // il disco "adesso" secondo l'host: la previsione avanza ogni frame con la stessa fisica
    if (net.target && !s.sv) net.target = advancePuck(net.target, dt);
    const tgt = net.target || { x: TW - s.p[0], y: TH - s.p[1] };
    const px = tgt.x, py = tgt.y;
    // il mio colpo: lo calcolo qui, lo mostro subito e lo mando all'host
    if (state === 'playing' && !s.sv && now - net.lastHit > 140) {
      const cur = net.local || { x: v.puck.x, y: v.puck.y, vx: net.target ? net.target.vx : -s.p[2], vy: net.target ? net.target.vy : -s.p[3] };
      const dx = cur.x - me.x, dy = cur.y - me.y, d = Math.hypot(dx, dy);
      if (d > 0 && d < PR + MR) {
        const nx = dx / d, ny = dy / d;
        const rel = (cur.vx - me.vx) * nx + (cur.vy - me.vy) * ny;
        if (rel < 0) {
          let vx = cur.vx - 1.9 * rel * nx, vy = cur.vy - 1.9 * rel * ny;
          const sp = Math.hypot(vx, vy);
          if (sp > 1500) { vx *= 1500 / sp; vy *= 1500 / sp; }
          const x = me.x + nx * (PR + MR), y = me.y + ny * (PR + MR);
          net.local = { x, y, vx, vy, t: 0 };
          net.target = { x, y, vx, vy };
          net.lastHit = now;
          sfx.hit(Math.hypot(vx, vy));
          spark(x, y, COL.p1, 6);
          const hit = { x: R(TW - x), y: R(TH - y), vx: R(-vx), vy: R(-vy) };
          if (!room.sendDirect({ k: 'hit', d: hit }, { reliable: true })) room.send('hit', hit).catch(() => {});
        }
      }
    }
    if (net.local) {
      // previsione locale finché l'host non conferma il colpo
      const L = net.local;
      L.t += dt;
      L.x += L.vx * dt; L.y += L.vy * dt;
      if (L.x < PR) { L.x = PR; L.vx = Math.abs(L.vx) * 0.92; }
      if (L.x > TW - PR) { L.x = TW - PR; L.vx = -Math.abs(L.vx) * 0.92; }
      const confirmed = L.t > 0.08 && Math.sign(-s.p[3]) === Math.sign(L.vy) && Math.hypot(px - L.x, py - L.y) < 90;
      if (confirmed || L.t > 0.4) net.local = null;
      v.puck.x = L.x; v.puck.y = L.y;
    } else if (Math.hypot(px - v.puck.x, py - v.puck.y) > 90) { v.puck.x = px; v.puck.y = py; }
    else { const kc = Math.min(1, dt * 28); v.puck.x += (px - v.puck.x) * kc; v.puck.y += (py - v.puck.y) * kc; }
    const age = Math.min(0.15, (now - net.recvAt) / 1000 + (net.rtt || 120) / 2000);
    const hx = TW - (s.h[0] + (s.h[2] || 0) * age), hy = TH - (s.h[1] + (s.h[3] || 0) * age);
    const km = Math.min(1, dt * 30);
    v.op.x += (clamp(hx, MR, TW - MR) - v.op.x) * km;
    v.op.y += (clamp(hy, MR, TH / 2 - MR) - v.op.y) * km;
  }
  // ── l'avversario non risponde più (app chiusa, telefono in tasca, rete persa) ──
  const WAIT_AFTER = 4000, GIVE_UP_AFTER = 15000;
  function heard() {
    if (!net) return;
    net.lastSeen = performance.now();
    if (net.waiting) {
      net.waiting = false;
      if (net.prevState === 'over') { if (net.resumeOver) net.resumeOver(); }
      else if (net.prevState === 'paused') { state = 'playing'; pause(); }
      else { state = 'playing'; hideOverlay(); }
    }
  }
  function watchdog() {
    const silent = performance.now() - net.lastSeen;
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
    const r = room;
    net = null; room = null;
    if (r) r.leave().catch(() => {});
    state = 'over';
    mode = 'cpu';
    showActions('Match over', msg, 'Main menu', openMenu, null, null);
  }
  function leaveOnline() {
    const r = room;
    net = null; room = null;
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
        room.send('again', null).catch(() => {});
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
    if (state !== 'playing') return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const t = toTable(e.clientX, e.clientY);
    const who = mode === 'duo' && t.y < TH / 2 ? op : me;
    touches.set(e.pointerId, who);
    who.tx = t.x; who.ty = t.y;
  });
  canvas.addEventListener('pointermove', e => {
    if (state !== 'playing') return;
    const t = toTable(e.clientX, e.clientY);
    let who = touches.get(e.pointerId);
    if (!who && e.pointerType === 'mouse') who = me;
    if (who) { who.tx = t.x; who.ty = t.y; }
  });
  const up = e => { if (touches) touches.delete(e.pointerId); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  document.addEventListener('keydown', e => {
    if (document.querySelector('.ppl')) return; // online lobby is open
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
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
  press(btnPause, () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));
  for (const b of [btnPause, btnSound]) b.addEventListener('pointerdown', e => e.stopPropagation());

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
