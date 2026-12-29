/* =====================================================================
   template.js — the printed student card.

   Two modes:
     builtin  the gold/brown card that ships with the app
     image    a card design the centre supplies, used as the background,
              with the student's name, QR and code placed on top

   Everything sits over an <img> background (never a CSS background), so
   it prints even when the browser has "background graphics" switched off.
   The same renderer draws the real card in print.html and the scaled
   preview in the app, so what he lines up is what prints.
   ===================================================================== */
'use strict';

var CardTemplate = (function () {

  var KEY = 'hudoor.cardtpl.v1';

  var CENTER = 'مركز القديس البابا اثناسيوس الرسولي';
  var CENTER2 = 'للتعليم المسيحي';

  var DEFAULTS = {
    mode: 'builtin',
    image: '',            // data URL of a supplied design
    aspect: 1.5,          // height / width of the supplied design
    cardW: 60,            // mm
    cardH: 90,            // mm
    perRow: 3,
    name: { x: 50, y: 44, w: 86, size: 7.6, color: '#2a1a10' },
    qr: { x: 50, y: 63, size: 56 },
    code: { show: true, x: 50, y: 87.5, size: 4.6, color: '#6b4226' }
  };

  // where the built-in card puts things, in % of the card box
  var BUILTIN = {
    logo: { x: 50, y: 15, w: 26 },
    org: { y: 26.5, size: 4.1 },
    org2: { y: 31, size: 3.4 },
    name: { y: 40, size: 7.4 },
    qr: { y: 64, size: 51 },
    code: { y: 87.5, size: 4.7 }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function load() {
    var t = null;
    try { t = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (!t) return clone(DEFAULTS);
    var out = clone(DEFAULTS);
    ['mode', 'image', 'aspect', 'cardW', 'cardH', 'perRow'].forEach(function (k) {
      if (t[k] !== undefined && t[k] !== null) out[k] = t[k];
    });
    ['name', 'qr', 'code'].forEach(function (k) {
      if (t[k]) Object.assign(out[k], t[k]);
    });
    return out;
  }

  function save(t) {
    try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {}
    return t;
  }

  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    return clone(DEFAULTS);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function qrSVG(text) {
    try {
      var qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (e) { return ''; }
  }

  function pos(x, y) {
    return 'left:' + x + '%;top:' + y + '%';
  }

  /* ---------- the built-in card ---------- */
  function builtinHTML(st, t, w) {
    var B = BUILTIN;
    var nameSize = (w * B.name.size / 100).toFixed(2);
    var codeSize = (w * B.code.size / 100).toFixed(2);
    var qrSize = (w * B.qr.size / 100).toFixed(2);
    return '' +
      '<img class="tbg" src="assets/card-bg.png" alt="">' +
      '<img class="blogo" style="' + pos(B.logo.x, B.logo.y) + ';width:' + (w * B.logo.w / 100).toFixed(2) + 'mm" src="assets/logo-256.png" alt="">' +
      '<div class="borg" style="' + pos(50, B.org.y) + ';font-size:' + (w * B.org.size / 100).toFixed(2) + 'mm">' + esc(CENTER) + '</div>' +
      '<div class="borg2" style="' + pos(50, B.org2.y) + ';font-size:' + (w * B.org2.size / 100).toFixed(2) + 'mm">' + esc(CENTER2) + '</div>' +
      '<div class="tname" style="' + pos(50, B.name.y) + ';width:' + (t.name.w || 86) + '%;font-size:' + nameSize + 'mm;color:#2a1a10">' + esc(st.name) + '</div>' +
      '<div class="tqr" style="' + pos(50, B.qr.y) + ';width:' + qrSize + 'mm;height:' + qrSize + 'mm">' + qrSVG(st.code) + '</div>' +
      '<div class="tcode" style="' + pos(50, B.code.y) + ';font-size:' + codeSize + 'mm;color:#6b4226">' + esc(st.code) + '</div>';
  }

  /* ---------- a card design the centre supplies ---------- */
  function imageHTML(st, t, w) {
    var nameSize = (w * (t.name.size || 7) / 100).toFixed(2);
    var codeSize = (w * (t.code.size || 4) / 100).toFixed(2);
    var qrSize = (w * (t.qr.size || 50) / 100).toFixed(2);
    var out = '<img class="tbg" src="' + t.image + '" alt="">';
    out += '<div class="tname" style="' + pos(t.name.x, t.name.y) + ';width:' + (t.name.w || 86) +
      '%;font-size:' + nameSize + 'mm;color:' + (t.name.color || '#2a1a10') + '">' + esc(st.name) + '</div>';
    out += '<div class="tqr" style="' + pos(t.qr.x, t.qr.y) + ';width:' + qrSize + 'mm;height:' +
      qrSize + 'mm">' + qrSVG(st.code) + '</div>';
    if (t.code.show !== false) {
      out += '<div class="tcode" style="' + pos(t.code.x, t.code.y) + ';font-size:' + codeSize +
        'mm;color:' + (t.code.color || '#6b4226') + '">' + esc(st.code) + '</div>';
    }
    return out;
  }

  /* ---------- one card, at real print size ---------- */
  function cardEl(st, tpl) {
    var t = tpl || load();
    var w = t.cardW || 60;
    var h = (t.mode === 'image') ? (w * (t.aspect || 1.5)) : (t.cardH || 90);
    var el = document.createElement('div');
    el.className = 'cardbox ' + (t.mode === 'image' ? 'mode-image' : 'mode-builtin');
    el.style.width = w + 'mm';
    el.style.height = h.toFixed(2) + 'mm';
    el.innerHTML = (t.mode === 'image' && t.image) ? imageHTML(st, t, w) : builtinHTML(st, t, w);
    return el;
  }

  var CSS = [
    '.cardbox{position:relative;overflow:hidden;background:#fff;color:#3a2112;break-inside:avoid;page-break-inside:avoid}',
    '.cardbox .tbg{position:absolute;left:0;top:0;width:100%;height:100%;display:block}',
    '.cardbox .blogo{position:absolute;transform:translate(-50%,-50%);border-radius:50%;background:#fff;box-shadow:0 0 0 0.4mm #c9a227}',
    '.cardbox .borg{position:absolute;transform:translate(-50%,-50%);font-weight:700;line-height:1.15;color:#4d2c17;text-align:center;white-space:nowrap}',
    '.cardbox .borg2{position:absolute;transform:translate(-50%,-50%);color:#8a6a1c;text-align:center;white-space:nowrap}',
    '.cardbox .tname{position:absolute;transform:translate(-50%,-50%);text-align:center;line-height:1.15;font-weight:700;overflow:hidden;max-height:2.4em}',
    '.cardbox .tqr{position:absolute;transform:translate(-50%,-50%);background:#fff;padding:1.2%;border-radius:2%}',
    '.cardbox .tqr svg{width:100%;height:100%;display:block}',
    '.cardbox .tcode{position:absolute;transform:translate(-50%,-50%);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.1em;text-align:center}'
  ].join('\n');

  function injectCSS(doc) {
    doc = doc || document;
    if (doc.getElementById('cardtpl-css')) return;
    var s = doc.createElement('style');
    s.id = 'cardtpl-css';
    s.textContent = CSS;
    doc.head.appendChild(s);
  }

  return {
    KEY: KEY, CENTER: CENTER, CENTER2: CENTER2, DEFAULTS: DEFAULTS, BUILTIN: BUILTIN,
    load: load, save: save, reset: reset, esc: esc,
    qrSVG: qrSVG, cardEl: cardEl, injectCSS: injectCSS
  };
})();
