/*!
 * PewPlay Lobby — schermata standard per il multiplayer online (richiede pewplay-mp.js).
 * https://www.pewplay.com · Copyright (c) 2026 PewPlay · MIT License
 *
 *   PewPlayLobby.open({
 *     game: 'ping-pong-multiplayer',   // id del gioco (nome del repo)
 *     max: 2,                          // giocatori per partita
 *     title: 'Play online',
 *     onReady: room => startOnlineGame(room),   // stanza piena: si gioca
 *     onCancel: () => showMenu(),               // l'utente torna indietro
 *   });
 *
 * Tre scelte: crea una stanza con codice, entra con un codice, partita pubblica
 * (aspetti uno sconosciuto). Nessuna chat. Testi in inglese come il sito.
 */
(function (global) {
  'use strict';

  var CSS = '' +
    '.ppl{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;' +
    'background:rgba(8,8,14,.82);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);' +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#fff;padding:16px}' +
    '.ppl-box{width:100%;max-width:360px;background:#16161f;border:1px solid rgba(255,255,255,.08);' +
    'border-radius:18px;padding:22px 20px;box-shadow:0 20px 60px rgba(0,0,0,.5);text-align:center}' +
    '.ppl h2{font-size:20px;margin:0 0 4px;font-weight:700}' +
    '.ppl p{font-size:14px;color:#a9a9bd;margin:0 0 16px;line-height:1.5}' +
    '.ppl-btn{display:block;width:100%;min-height:48px;margin:8px 0;padding:12px 16px;border:0;border-radius:12px;' +
    'font:600 15px/1.2 inherit;color:#fff;background:#2a2a38;cursor:pointer;transition:transform .12s,background .2s}' +
    '.ppl-btn:hover{background:#34344a}.ppl-btn:active{transform:scale(.97)}' +
    '.ppl-btn:focus-visible{outline:2px solid #9d86ff;outline-offset:2px}' +
    '.ppl-btn.primary{background:#7C5CFC}.ppl-btn.primary:hover{background:#8d71ff}' +
    '.ppl-btn.ghost{background:transparent;color:#a9a9bd}' +
    '.ppl-btn small{display:block;font-weight:400;font-size:12px;opacity:.75;margin-top:3px}' +
    '.ppl-code{font:700 34px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:6px;margin:8px 0 6px;' +
    'user-select:all;-webkit-user-select:all}' +
    '.ppl-input{width:100%;min-height:52px;text-align:center;font:700 26px/1 ui-monospace,Menlo,monospace;' +
    'letter-spacing:5px;text-transform:uppercase;background:#0e0e15;color:#fff;border:1px solid #34344a;' +
    'border-radius:12px;margin:4px 0 8px;padding:8px}' +
    '.ppl-input:focus{outline:2px solid #7C5CFC;border-color:transparent}' +
    '.ppl-err{color:#ff7a8a;font-size:13px;min-height:18px;margin:4px 0}' +
    '.ppl-spin{width:28px;height:28px;margin:6px auto 12px;border:3px solid rgba(255,255,255,.15);' +
    'border-top-color:#7C5CFC;border-radius:50%;animation:ppl-r .9s linear infinite}' +
    '@keyframes ppl-r{to{transform:rotate(360deg)}}' +
    '@media (prefers-reduced-motion:reduce){.ppl-spin{animation-duration:3s}}';

  var ERRORS = {
    'not-found': 'No game found with this code.',
    'full': 'This game is already full.',
    'ended': 'This game has already ended.',
    'invalid-code': 'Type the code shown on the other screen.',
    'own-room': 'This is your own code: share it with a friend.'
  };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(label, sub, cls, onClick) {
    var b = el('button', 'ppl-btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    if (sub) b.appendChild(el('small', null, sub));
    b.addEventListener('click', onClick);
    return b;
  }

  function open(opts) {
    if (!global.PewPlayMP) throw new Error('PewPlayLobby: carica prima multiplayer/pewplay-mp.js');
    opts = opts || {};
    var max = opts.max || 2;
    if (!document.getElementById('ppl-css')) {
      var st = el('style'); st.id = 'ppl-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    var root = el('div', 'ppl');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    var box = el('div', 'ppl-box');
    root.appendChild(box);
    document.body.appendChild(root);

    // I tasti premuti nella lobby non arrivano al gioco sotto.
    root.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') back();
    });
    ['pointerdown', 'touchstart', 'mousedown'].forEach(function (t) {
      root.addEventListener(t, function (e) { e.stopPropagation(); });
    });

    var mp = null, room = null, closed = false, view = 'menu';

    function screen(title, text) {
      box.textContent = '';
      box.appendChild(el('h2', null, title));
      if (text) box.appendChild(el('p', null, text));
    }
    function focusFirst() {
      var f = box.querySelector('input,button');
      if (f) setTimeout(function () { try { f.focus({ preventScroll: true }); } catch (e) {} }, 30);
    }
    function close() {
      if (closed) return;
      closed = true;
      root.remove();
    }
    function cancel() {
      var r = room; room = null;
      if (r) r.leave();
      close();
      if (opts.onCancel) opts.onCancel();
    }
    function back() {
      if (view === 'menu') return cancel();
      if (room) { room.leave(); room = null; }
      menu();
    }
    function ready(r) {
      room = null; // da qui la stanza è del gioco
      close();
      if (opts.onReady) opts.onReady(r);
    }
    function fail(e) {
      console.warn('PewPlay MP:', e);
      screen('Connection problem', navigator.onLine === false
        ? 'You are offline. Check your connection and try again.'
        : 'Online play is not available right now. Please try again in a moment.');
      box.appendChild(btn('Try again', null, 'primary', menu));
      box.appendChild(btn('Back', null, 'ghost', cancel));
      focusFirst();
    }
    function ensure() {
      if (mp) return Promise.resolve(mp);
      return global.PewPlayMP.connect({ game: opts.game }).then(function (m) { mp = m; return m; });
    }
    function waitFull(r, onWaiting) {
      room = r;
      if (r.isFull) return ready(r);
      onWaiting();
      r.on('full', function () { if (room === r) ready(r); });
      r.on('closed', function () { if (room === r) { room = null; menu(); } });
    }

    function menu() {
      view = 'menu';
      screen(opts.title || 'Play online', opts.subtitle || 'Play with a friend or with someone online.');
      box.appendChild(btn('Play with a friend', 'Create a game and share the code', 'primary', create));
      box.appendChild(btn('Join with a code', 'Type the code from your friend', '', join));
      box.appendChild(btn('Quick match', 'Play with someone online', '', quick));
      box.appendChild(btn('Back', null, 'ghost', cancel));
      focusFirst();
    }

    function loading(text) {
      screen(text);
      box.appendChild(el('div', 'ppl-spin'));
      box.appendChild(btn('Cancel', null, 'ghost', back));
    }

    function create() {
      view = 'create';
      loading('Creating game…');
      ensure().then(function (m) { return m.createRoom({ max: max }); }).then(function (r) {
        if (view !== 'create') { r.leave(); return; }
        waitFull(r, function () {
          screen('Share this code', 'Your friend opens this game and chooses “Join with a code”.');
          box.appendChild(el('div', 'ppl-code', r.code));
          box.appendChild(el('div', 'ppl-spin'));
          box.appendChild(el('p', null, 'Waiting for your friend…'));
          if (navigator.clipboard) {
            var copy = btn('Copy code', null, '', function () {
              navigator.clipboard.writeText(r.code).then(function () { copy.textContent = 'Copied!'; }).catch(function () {});
            });
            box.appendChild(copy);
          }
          box.appendChild(btn('Cancel', null, 'ghost', back));
        });
      }).catch(fail);
    }

    function join() {
      view = 'join';
      screen('Join with a code', 'Type the code shown on your friend’s screen.');
      var input = el('input', 'ppl-input');
      input.setAttribute('aria-label', 'Game code');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('autocapitalize', 'characters');
      input.setAttribute('spellcheck', 'false');
      input.maxLength = 8;
      var err = el('div', 'ppl-err');
      var go = btn('Join', null, 'primary', submit);
      box.appendChild(input); box.appendChild(err); box.appendChild(go);
      box.appendChild(btn('Back', null, 'ghost', back));
      input.addEventListener('input', function () { input.value = global.PewPlayMP.normalizeCode(input.value); err.textContent = ''; });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
      focusFirst();
      function submit() {
        var code = global.PewPlayMP.normalizeCode(input.value);
        if (code.length < 4) { err.textContent = ERRORS['invalid-code']; return; }
        go.disabled = true; err.textContent = '';
        ensure().then(function (m) { return m.joinRoom(code); }).then(function (r) {
          if (view !== 'join') { r.leave(); return; }
          waitFull(r, function () { loading('Waiting for more players…'); });
        }).catch(function (e) {
          go.disabled = false;
          if (e && ERRORS[e.code]) err.textContent = ERRORS[e.code]; else fail(e);
        });
      }
    }

    function quick() {
      view = 'quick';
      loading('Looking for a player…');
      ensure().then(function (m) { return m.quickMatch({ max: max }); }).then(function (r) {
        if (view !== 'quick') { r.leave(); return; }
        waitFull(r, function () {
          screen('Looking for a player…', 'You will be matched with the next person who chooses Quick match.');
          box.appendChild(el('div', 'ppl-spin'));
          box.appendChild(btn('Cancel', null, 'ghost', back));
        });
      }).catch(fail);
    }

    menu();
    return { close: cancel };
  }

  global.PewPlayLobby = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
