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
  const NET_HZ = 15;

  const COL = {
    bg: '#0a0a0f', frame: '#1c1c27', rim: '#2a2a38', felt: '#12121b',
    line: '#6a4af0', circle: '#2c2c3d', goal: '#0a0a0f',
    p1: '#2dd4bf', p2: '#fb7185', puck: '#f2f2f7', puckRing: '#c4c4d4',
    text: '#f2f2f7', muted: '#a1a1b3',
  };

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
  const menuEl = $('menu'), actionsEl = $('actions'), recordEl = $('record');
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
    hitPaddle(me, 0); hitPaddle(op, 1);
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
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const rot = W > H * 1.05;
    const pad = 12;                 // bordo del tavolo
    const top = 58;
    const w = (rot ? TH : TW) + pad * 2, h = (rot ? TW : TH) + pad * 2;
    const s = Math.min((W - 16) / w, (H - top - 12) / h);
    view = { s, rot, x: (W - (rot ? TH : TW) * s) / 2, y: top + (H - top - 12 - h * s) / 2 + pad * s };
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

  function mallet(p, col) {
    disc(p.x, p.y, MR, col);
    ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(p.x, p.y, MR * 0.58, 0, Math.PI * 2); ctx.stroke();
    disc(p.x, p.y, MR * 0.22, 'rgba(255,255,255,.85)');
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);

    const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0;
    tableTransform();
    if (shake) ctx.translate(sx, sy);
    // tavolo: superficie scura, linee sottili, niente texture
    rr(-12, -12, TW + 24, TH + 24, 36); ctx.fillStyle = COL.frame; ctx.fill();
    ctx.strokeStyle = COL.rim; ctx.lineWidth = 2; ctx.stroke();
    rr(0, 0, TW, TH, 26); ctx.fillStyle = COL.felt; ctx.fill();
    ctx.save(); rr(0, 0, TW, TH, 26); ctx.clip();
    ctx.strokeStyle = COL.circle; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(TW / 2, TH / 2, 64, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(TW / 2, 0, 100, 0, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(TW / 2, TH, 100, Math.PI, 0); ctx.stroke();
    ctx.strokeStyle = COL.line; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, TH / 2); ctx.lineTo(TW, TH / 2); ctx.stroke();
    if (flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + flash * 0.12 + ')'; ctx.fillRect(0, 0, TW, TH); }
    ctx.restore();
    // porte: fessura nel bordo con il colore di chi la difende
    ctx.fillStyle = COL.p2; rr(TW / 2 - GOAL / 2, -12, GOAL, 8, 4); ctx.fill();
    ctx.fillStyle = COL.p1; rr(TW / 2 - GOAL / 2, TH + 4, GOAL, 8, 4); ctx.fill();

    if (me) {
      for (const q of sparks) { ctx.globalAlpha = Math.max(0, q.life / q.max); disc(q.x, q.y, q.r, q.c); }
      ctx.globalAlpha = 1;
      const pk = net && !net.host ? net.view.puck : puck;
      const serving = net && !net.host ? net.view.serve : serveT > 0;
      if (!serving || Math.sin(time * 18) > -0.3) {
        disc(pk.x, pk.y, PR, COL.puck);
        ctx.strokeStyle = COL.puckRing; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(pk.x, pk.y, PR * 0.6, 0, Math.PI * 2); ctx.stroke();
      }
      mallet(me, COL.p1);
      mallet(net && !net.host ? net.view.op : op, COL.p2);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state !== 'menu' && me) hud();
  }

  function names() {
    if (mode === 'cpu') return ['You', 'CPU'];
    if (mode === 'online') return ['You', 'Rival'];
    return ['Player 1', 'Player 2'];
  }
  // punteggio: una sola pastiglia in alto al centro, come i pannelli del sito
  function hud() {
    const nm = names();
    const sc = net && !net.host ? net.view.score : score;
    const y = 10, h = 38;
    ctx.font = '700 14px system-ui, sans-serif';
    const left = nm[0], right = nm[1], mid = sc[0] + '  –  ' + sc[1];
    ctx.font = '800 18px system-ui, sans-serif'; const wm = ctx.measureText(mid).width;
    ctx.font = '600 13px system-ui, sans-serif'; const wl = ctx.measureText(left).width, wr = ctx.measureText(right).width;
    const w = wl + wr + wm + 26 * 2 + 32 + 20;
    let x = W / 2 - w / 2;
    if (x + w > W - 112) x = Math.max(10, W - 112 - w);
    rr(x, y, w, h, 12); ctx.fillStyle = 'rgba(20,20,29,.92)'; ctx.fill();
    ctx.strokeStyle = '#252532'; ctx.lineWidth = 1; ctx.stroke();
    ctx.textBaseline = 'middle';
    let cx = x + 14;
    disc(cx + 5, y + h / 2, 5, COL.p1); cx += 16;
    ctx.textAlign = 'left'; ctx.fillStyle = COL.muted; ctx.font = '600 13px system-ui, sans-serif'; ctx.fillText(left, cx, y + h / 2); cx += wl + 16;
    ctx.fillStyle = COL.text; ctx.font = '800 18px system-ui, sans-serif'; ctx.fillText(mid, cx, y + h / 2 + 1); cx += wm + 16;
    ctx.fillStyle = COL.muted; ctx.font = '600 13px system-ui, sans-serif'; ctx.fillText(right, cx, y + h / 2); cx += wr + 6;
    disc(cx + 5, y + h / 2, 5, COL.p2);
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
    if (mode === 'online' && state === 'over') { hostSend(dt); return; }
    const sub = 4;
    for (let i = 0; i < sub; i++) {
      const who = step(dt / sub);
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
    };
    if (net.host) r.markPlaying();
    r.on('players-data', all => {
      if (!net || !net.host) return;
      for (const uid in all) {
        if (uid === r.uid || !all[uid]) continue;
        const d = all[uid];
        if (typeof d.x === 'number' && typeof d.y === 'number') { op.tx = d.x; op.ty = d.y; }
      }
    });
    r.on('state', s => { if (net && !net.host && s) guestState(s); });
    r.on('event', e => {
      if (!net) return;
      if (e.type === 'again' && net.host) {
        net.again.add(e.from);
        if (net.again.size >= 2) { net.again.clear(); newMatch(); net.overSent = false; state = 'playing'; hideOverlay(); }
      }
    });
    r.on('player-left', () => leftAlone('Your rival left the match.'));
    r.on('closed', ev => { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    state = 'playing';
    hideOverlay();
  }
  function hostSend(dt) {
    net.acc += dt;
    if (net.acc < 1 / NET_HZ) return;
    net.acc = 0;
    room.replaceState({
      p: [R(puck.x), R(puck.y), R(puck.vx), R(puck.vy)],
      h: [R(me.x), R(me.y)],
      s: [score[0], score[1]],
      sv: serveT > 0 ? 1 : 0,
      o: state === 'over' ? (score[0] >= WIN ? 0 : 1) : -1,
      n: ++net.seq,
    }).catch(() => {});
  }
  function guestState(s) {
    if (!s.p || !s.h || !s.s) return;
    net.last = s; net.recvAt = performance.now();
    const sc = [s.s[1], s.s[0]];               // flip: my score first
    if (sc[0] !== net.prevScore[0] || sc[1] !== net.prevScore[1]) {
      const mine = sc[0] > net.prevScore[0];
      flash = 1; shake = 8; sfx.goal(mine);
      net.prevScore = sc;
    }
    const vy = -s.p[3];
    if (Math.sign(vy) !== Math.sign(net.prevVy) && Math.abs(vy) > 120) sfx.hit(Math.hypot(s.p[2], s.p[3]));
    net.prevVy = vy;
    net.view.score = sc;
    net.view.serve = !!s.sv;
    if (s.o >= 0 && !net.ended) { net.ended = true; finish(s.o === 1 ? 0 : 1); }
    if (s.o < 0 && net.ended) { net.ended = false; state = 'playing'; hideOverlay(); }
  }
  function guestUpdate(dt) {
    movePaddle(me, dt, true);
    net.acc += dt;
    if (net.acc >= 1 / NET_HZ) {
      net.acc = 0;
      room.setMine({ x: R(TW - me.x), y: R(TH - me.y) }).catch(() => {});
    }
    const s = net.last;
    if (!s) return;
    const age = Math.min(0.25, (performance.now() - net.recvAt) / 1000);
    let px = TW - (s.p[0] + s.p[2] * age), py = TH - (s.p[1] + s.p[3] * age);
    px = clamp(px, PR, TW - PR);
    const k = Math.min(1, dt * 18);
    const v = net.view;
    if (Math.hypot(px - v.puck.x, py - v.puck.y) > 160) { v.puck.x = px; v.puck.y = py; }
    else { v.puck.x += (px - v.puck.x) * k; v.puck.y += (py - v.puck.y) * k; }
    v.op.x += ((TW - s.h[0]) - v.op.x) * k;
    v.op.y += ((TH - s.h[1]) - v.op.y) * k;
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
    ovTitle.textContent = 'Main menu';
    ovText.textContent = 'Slide your mallet, bank the puck off the rails and score. First to ' + WIN + ' wins.';
    menuEl.classList.remove('hidden');
    actionsEl.classList.add('hidden');
    overlay.classList.remove('hidden');
    paintLevel();
    const st = store.get('stats-' + level, { w: 0, l: 0 });
    recordEl.textContent = st.w + st.l ? LEVELS[level] + ' record: ' + st.w + ' wins · ' + st.l + ' losses' : '';
  }
  function showActions(title, text, primary, onPrimary, secondary, onSecondary) {
    ovTitle.textContent = title;
    ovText.textContent = text;
    menuEl.classList.add('hidden');
    actionsEl.classList.remove('hidden');
    ovPrimary.textContent = primary;
    ovSecondary.textContent = secondary || '';
    ovSecondary.classList.toggle('hidden', !secondary);
    ovActions = { primary: onPrimary, secondary: onSecondary };
    overlay.classList.remove('hidden');
  }
  function hideOverlay() { overlay.classList.add('hidden'); }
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
    if (!overlay.classList.contains('hidden')) {
      if ((e.code === 'Enter' || e.code === 'Space') && !onButton && !actionsEl.classList.contains('hidden')) { e.preventDefault(); ovActions.primary && ovActions.primary(); }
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
    overlay.classList.add('hidden');
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Air Hockey', onReady: startOnline, onCancel: openMenu });
  });
  press(ovPrimary, () => ovActions.primary && ovActions.primary());
  press(ovSecondary, () => ovActions.secondary && ovActions.secondary());
  press(btnPause, () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));
  for (const b of [btnPause, btnSound]) b.addEventListener('pointerdown', e => e.stopPropagation());

  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', () => leaveOnline());

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  resize();
  newMatch();
  openMenu();
  requestAnimationFrame(t => { last = t; frame(t); });
})();
