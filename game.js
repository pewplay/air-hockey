// ================================================================
//  AIR HOCKEY — PewPlay
//  @bg #0b1026
//  @accent #31e1f7
//  Tavolo logico 500×800 (ruotato in orizzontale). Contro il computer
//  o in due sullo stesso schermo con il multi-touch. Si vince a 7.
// ================================================================
(function () {
  'use strict';
  const { clamp, rand, sfx, store } = PP;

  const GAME_ID = 'air-hockey';
  const TW = 500, TH = 800, GOAL = 170, PR = 22, MR = 36, WIN = 7;
  const MODES = ['vs Computer', '2 Players'];
  const LEVELS = ['Easy', 'Normal', 'Hard'];
  const AI_SPEED = [520, 820, 1150];

  let mode = 0, level = 1;
  let puck, me, cpu, score, serveT, goalFlash, lastHit, touches;
  let view = { s: 1, x: 0, y: 0, rot: false };

  function reset(toward) {
    puck = { x: TW / 2, y: TH / 2 + (toward === 1 ? 90 : toward === 2 ? -90 : 0), vx: 0, vy: 0 };
    serveT = 0.6;
  }
  function start() {
    me = { x: TW / 2, y: TH - 110, vx: 0, vy: 0, tx: TW / 2, ty: TH - 110 };
    cpu = { x: TW / 2, y: 110, vx: 0, vy: 0, tx: TW / 2, ty: 110 };
    score = [0, 0]; goalFlash = 0; touches = new Map();
    reset(PP.randInt(1, 2));
  }

  // ── FISICA ──────────────────────────────────────
  function movePaddle(p, dt, bottom) {
    const minY = bottom ? TH / 2 + MR : MR, maxY = bottom ? TH - MR : TH / 2 - MR;
    const tx = clamp(p.tx, MR, TW - MR), ty = clamp(p.ty, minY, maxY);
    const nx = p.x + (tx - p.x) * Math.min(1, dt * 30), ny = p.y + (ty - p.y) * Math.min(1, dt * 30);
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
      sfx.tone(300 + Math.min(sp, 1500) * 0.3, 0.05, 'square', Math.min(0.15, sp / 6000));
      const sc = toScreen(puck.x, puck.y); PP.burst(sc.x, sc.y, [who === 0 ? '#31e1f7' : '#ff4f8b', '#fff'], 6, 140, 2.5, 0.3, 0);
      lastHit = who;
    }
  }
  function step(dt) {
    if (serveT > 0) { serveT -= dt; }
    // computer
    if (mode === 0) {
      const sp = AI_SPEED[level];
      let tx, ty;
      const coming = puck.vy < 0 && puck.y < TH * 0.62;
      if (puck.y < TH / 2 && (coming || Math.hypot(puck.vx, puck.vy) < 120)) { tx = puck.x + (level === 2 ? (TW / 2 - puck.x) * 0.15 : 0); ty = puck.y - (puck.y > cpu.y ? 0 : 50); }
      else { tx = TW / 2 + (puck.x - TW / 2) * 0.45; ty = 90; }
      if (level === 0) tx += Math.sin(PP.time * 2) * 40;
      const dx = tx - cpu.x, dy = ty - cpu.y, d = Math.hypot(dx, dy), m = Math.min(d, sp * dt);
      cpu.tx = cpu.x + (d ? dx / d * m * 2 : 0); cpu.ty = cpu.y + (d ? dy / d * m * 2 : 0);
    }
    movePaddle(me, dt, true); movePaddle(cpu, dt, false);
    if (serveT > 0) return;
    puck.x += puck.vx * dt; puck.y += puck.vy * dt;
    const f = Math.pow(0.996, dt * 60); puck.vx *= f; puck.vy *= f;
    // bordi
    if (puck.x < PR) { puck.x = PR; puck.vx = Math.abs(puck.vx) * 0.92; sfx.tone(200, 0.03, 'sine', 0.06); }
    if (puck.x > TW - PR) { puck.x = TW - PR; puck.vx = -Math.abs(puck.vx) * 0.92; sfx.tone(200, 0.03, 'sine', 0.06); }
    const inGoalX = puck.x > TW / 2 - GOAL / 2 && puck.x < TW / 2 + GOAL / 2;
    if (puck.y < PR && !inGoalX) { puck.y = PR; puck.vy = Math.abs(puck.vy) * 0.92; }
    if (puck.y > TH - PR && !inGoalX) { puck.y = TH - PR; puck.vy = -Math.abs(puck.vy) * 0.92; }
    if (puck.y < -PR) return goal(0);
    if (puck.y > TH + PR) return goal(1);
    hitPaddle(me, 0); hitPaddle(cpu, 1);
  }
  function goal(who) {
    score[who]++;
    goalFlash = 1;
    PP.shake = 10;
    const sc = toScreen(TW / 2, who === 0 ? 0 : TH);
    PP.burst(sc.x, sc.y, who === 0 ? ['#31e1f7', '#fff'] : ['#ff4f8b', '#fff'], 40, 360, 4, 1, 0);
    if (who === 0 || mode === 1) sfx.chord([523, 659, 784], 0.2, 'triangle', 0.15, 0.06); else sfx.tone(200, 0.4, 'sawtooth', 0.1, 100);
    if (score[who] >= WIN) return finish(who);
    reset(who === 0 ? 2 : 1);
  }
  function finish(who) {
    const st = store.get(`stats-${level}`, { w: 0, l: 0 });
    if (mode === 0) { if (who === 0) st.w++; else st.l++; store.set(`stats-${level}`, st); }
    if (who === 0 || mode === 1) sfx.win(); else sfx.lose();
    const title = mode === 1 ? `${who === 0 ? 'Blue' : 'Pink'} wins!` : who === 0 ? 'You win!' : 'Computer wins';
    PP.over(title, `${score[0]} – ${score[1]}${mode === 0 ? `\n${LEVELS[level]}: ${st.w} wins · ${st.l} losses` : ''}`);
  }

  function update(dt) {
    goalFlash = Math.max(0, goalFlash - dt * 1.5);
    const sub = 4;
    for (let i = 0; i < sub; i++) { if (PP.state !== 'playing') break; step(dt / sub); }
    // tastiera per il giocatore in basso
    const kx = (PP.keys.ArrowRight || PP.keys.KeyD ? 1 : 0) - (PP.keys.ArrowLeft || PP.keys.KeyA ? 1 : 0);
    const ky = (PP.keys.ArrowDown || PP.keys.KeyS ? 1 : 0) - (PP.keys.ArrowUp || PP.keys.KeyW ? 1 : 0);
    if (kx || ky) { me.tx = me.x + kx * 40; me.ty = me.y + ky * 40; }
  }

  // ── VISTA ───────────────────────────────────────
  function layout() {
    const top = 50;
    const rot = PP.W > PP.H * 1.05;
    const w = rot ? TH : TW, h = rot ? TW : TH;
    const s = Math.min((PP.W - 24) / w, (PP.H - top - 12) / h);
    view = { s, rot, x: (PP.W - w * s) / 2, y: top + (PP.H - top - 12 - h * s) / 2 };
  }
  // in orizzontale: il giocatore (in basso nel tavolo) sta a sinistra
  function toScreen(x, y) { return view.rot ? { x: view.x + (TH - y) * view.s, y: view.y + x * view.s } : { x: view.x + x * view.s, y: view.y + y * view.s }; }
  function toTable(px, py) { return view.rot ? { x: (py - view.y) / view.s, y: TH - (px - view.x) / view.s } : { x: (px - view.x) / view.s, y: (py - view.y) / view.s }; }

  function draw(ctx, W, H) {
    layout();
    ctx.fillStyle = '#0b1026'; ctx.fillRect(0, 0, W, H);
    if (!me) start();
    ctx.save();
    if (view.rot) { ctx.translate(view.x, view.y); ctx.translate(TH * view.s, 0); ctx.rotate(Math.PI / 2); ctx.scale(view.s, view.s); }
    else { ctx.translate(view.x, view.y); ctx.scale(view.s, view.s); }
    // tavolo
    ctx.save(); ctx.shadowColor = '#31e1f7'; ctx.shadowBlur = 30;
    PP.rr(-16, -16, TW + 32, TH + 32, 40); ctx.fillStyle = '#1a2250'; ctx.fill(); ctx.restore();
    PP.rr(0, 0, TW, TH, 28); ctx.fillStyle = '#e9f4ff'; ctx.fill();
    ctx.fillStyle = 'rgba(80,120,200,.12)'; for (let y = 14; y < TH; y += 28) for (let x = 14; x < TW; x += 28) ctx.fillRect(x, y, 2, 2);
    ctx.strokeStyle = '#ff4f8b'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, TH / 2); ctx.lineTo(TW, TH / 2); ctx.stroke();
    ctx.strokeStyle = '#7aa7ff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(TW / 2, TH / 2, 70, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.arc(TW / 2, 0, 110, 0, Math.PI); ctx.stroke(); ctx.beginPath(); ctx.arc(TW / 2, TH, 110, Math.PI, 0); ctx.stroke();
    // porte
    ctx.fillStyle = '#0b1026'; ctx.fillRect(TW / 2 - GOAL / 2, -16, GOAL, 18); ctx.fillRect(TW / 2 - GOAL / 2, TH - 2, GOAL, 18);
    if (goalFlash > 0) { PP.rr(0, 0, TW, TH, 28); ctx.fillStyle = `rgba(255,255,255,${goalFlash * 0.5})`; ctx.fill(); }
    // disco e racchette
    const glow = (x, y, r, col, inner) => { ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = 18; PP.circle(x, y, r, col); ctx.restore(); PP.circle(x, y, r * 0.62, inner); PP.circle(x, y, r * 0.3, col); };
    if (serveT <= 0 || Math.sin(PP.time * 20) > 0) { PP.circle(puck.x + 3, puck.y + 4, PR, 'rgba(0,0,0,.18)'); glow(puck.x, puck.y, PR, '#222a44', '#3a4670'); }
    PP.circle(me.x + 3, me.y + 5, MR, 'rgba(0,0,0,.18)'); glow(me.x, me.y, MR, '#31e1f7', '#bff7ff');
    PP.circle(cpu.x + 3, cpu.y + 5, MR, 'rgba(0,0,0,.18)'); glow(cpu.x, cpu.y, MR, '#ff4f8b', '#ffc6da');
    ctx.restore();
    PP.drawFx();
    if (PP.state === 'menu') return;
    // punteggio
    const name = mode === 0 ? ['You', 'CPU'] : ['Blue', 'Pink'];
    PP.text(`${name[0]} ${score[0]}`, 16, 28, 20, '#31e1f7', 'left', 900);
    PP.text(`${score[1]} ${name[1]}`, W - 120, 28, 20, '#ff4f8b', 'right', 900);
    if (W >= 560) PP.text(`First to ${WIN}`, W / 2, 28, 12, 'rgba(255,255,255,.55)', 'center', 700);
  }

  // ── INPUT (multi-touch: ogni dito comanda la racchetta della sua metà) ──
  function pointerDown(p) { const t = toTable(p.x, p.y); const who = mode === 1 && t.y < TH / 2 ? cpu : me; touches.set(p.id, who); who.tx = t.x; who.ty = t.y; }
  function pointerMove(p) {
    const t = toTable(p.x, p.y);
    let who = touches.get(p.id);
    if (!who && p.type === 'mouse') who = me;
    if (who) { who.tx = t.x; who.ty = t.y; }
  }
  function pointerUp(p) { touches.delete(p.id); }

  function demo(n) {
    start();
    score = [[0, 0], [2, 1], [5, 4], [3, 3]][n];
    serveT = 0;
    if (n === 1) { puck = { x: 300, y: 330, vx: 0, vy: 0 }; me.x = 260; me.y = 520; cpu.x = 320; cpu.y = 140; }
    if (n === 2) { puck = { x: 240, y: 60, vx: 0, vy: 0 }; me.x = 200; me.y = 470; cpu.x = 360; cpu.y = 120; goalFlash = 0.4; const sc = toScreen(TW / 2, 0); PP.burst(sc.x, sc.y, ['#31e1f7', '#fff'], 30, 200, 4, 2, 0); }
    if (n === 3) { puck = { x: 150, y: 600, vx: 0, vy: 0 }; me.x = 200; me.y = 680; cpu.x = 250; cpu.y = 160; }
    PP.game.update = () => {};
  }

  function icon(c, S) {
    c.fillStyle = '#0b1026'; c.fillRect(0, 0, S, S);
    c.fillStyle = '#e9f4ff'; c.beginPath(); c.roundRect(S * 0.2, S * 0.14, S * 0.6, S * 0.72, S * 0.06); c.fill();
    c.strokeStyle = '#ff4f8b'; c.lineWidth = S * 0.01; c.beginPath(); c.moveTo(S * 0.2, S * 0.5); c.lineTo(S * 0.8, S * 0.5); c.stroke();
    const g = (x, y, r, col, inner) => { c.save(); c.shadowColor = col; c.shadowBlur = 20; c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.restore(); c.fillStyle = inner; c.beginPath(); c.arc(x, y, r * 0.6, 0, 7); c.fill(); };
    g(S * 0.42, S * 0.7, S * 0.07, '#31e1f7', '#bff7ff'); g(S * 0.6, S * 0.28, S * 0.07, '#ff4f8b', '#ffc6da'); g(S * 0.55, S * 0.52, S * 0.045, '#222a44', '#3a4670');
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Air Hockey',
    intro: 'Slide your paddle and smash the puck into the other goal.\nFirst to 7 wins. Play the computer or a friend on the same screen.',
    choices: () => [
      { label: 'Opponent', options: MODES, value: mode, onChange: i => { mode = i; store.set('mode', i); PP.showMain(); } },
      ...(mode === 0 ? [{ label: 'Difficulty', options: LEVELS, value: level, onChange: i => { level = i; store.set('level', i); PP.showMain(); } }] : []),
    ],
    bestText: () => { if (mode) return ''; const st = store.get(`stats-${level}`, { w: 0, l: 0 }); return st.w + st.l ? `${LEVELS[level]}: ${st.w} wins · ${st.l} losses` : ''; },
    pauseText: () => `${score[0]} – ${score[1]}`,
    init() { mode = store.get('mode', 0); level = store.get('level', 1); },
    start() { PP.game.update = realUpdate; start(); },
    update, draw, pointerDown, pointerMove, pointerUp, demo, icon,
  });
})();
