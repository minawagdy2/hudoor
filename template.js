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

  // the centre's own card: 1011 x 639 px, landscape.
  // QR sits in the rounded frame on the left, the name to the left of "الاسم:".
  /* measured off his second PDF (261 x 161.25 pt = 92.08 x 56.88 mm,
     rendered at 300 dpi -> 1088 x 672 px):
       QR corner frame   x 85..420, y 235..565
       "الاسم:" ink      x 902..1017, y 313..359
       "الرقم:" ink      x 919..1017, y 428..484 */
  var DESIGN = {
    mode: 'design',
    image: 'assets/card-design.png',
    aspect: 0.6176,       // 672 / 1088
    cardW: 92.08,         // mm — the card's true size
    cardH: 56.88,         // mm
    perRow: 2,
    name: { right: 18.5, y: 50.0, w: 41.5, size: 5.9, min: 3.4, color: '#7d4f38', align: 'right' },
    qr: { x: 23.2, y: 59.5, size: 24.5 },
    code: { show: true, right: 18.5, y: 67.9, size: 4.6, color: '#7d4f38', align: 'right' }
  };

  var DEFAULTS = JSON.parse(JSON.stringify(DESIGN));
  var BUILTIN_TPL = {
    mode: 'builtin',
    image: '',
    aspect: 1.5,
    cardW: 60,
    cardH: 90,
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
    if (t.mode === 'design' && !t.image) t.image = DESIGN.image;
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

  function useBuiltin() {
    var t = clone(BUILTIN_TPL);
    save(t);
    return t;
  }

  /* ---------- name that always fits ----------
     Measures the real text and shrinks it, then wraps to a second line,
     so it can never run over the "الاسم:" label or the QR frame. */
  function fitName(text, boxWmm, startMm, minMm) {
    var pxPerMm = 96 / 25.4;
    var box = boxWmm * pxPerMm;
    var c = document.createElement('canvas').getContext('2d');
    var fam = '"HudoorCard","Segoe UI","Noto Naskh Arabic",system-ui,sans-serif';
    var size = startMm;
    function w(mm) { c.font = '700 ' + (mm * pxPerMm) + 'px ' + fam; return c.measureText(text).width; }
    while (size > minMm && w(size) > box) size -= 0.1;
    if (w(size) <= box) return { size: size, lines: 1 };
    // still too wide: two lines, split at the middle space
    var words = String(text).split(/\s+/);
    if (words.length > 1) {
      var best = null;
      for (var i = 1; i < words.length; i++) {
        var a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        var m = Math.max(w2(a, size), w2(b, size));
        if (!best || m < best.m) best = { m: m, a: a, b: b };
      }
      function w2(t, mm) { c.font = '700 ' + (mm * pxPerMm) + 'px ' + fam; return c.measureText(t).width; }
      if (best) {
        var s2 = size;
        while (s2 > minMm && Math.max(w2(best.a, s2), w2(best.b, s2)) > box) s2 -= 0.1;
        return { size: s2, lines: 2, a: best.a, b: best.b };
      }
    }
    return { size: size, lines: 1 };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  // the QR prints in the card's deep brown, not black: #4d2c17 on white
  // keeps a ~12:1 contrast ratio, well past what a phone camera needs.
  var QR_COLOR = '#6b4226';

  /* the QR carries the student's long public code, never the short staff number:
     the student page accepts only the long code, so a short number opens nothing.
     the card prints the same code in two groups so it can be typed if the camera fails. */
  function pubCode(st) { return String((st && (st.public_code || st.code)) || ''); }
  function qrPayload(st) { return pubCode(st); }
  function codeLabel(st) {
    var c = pubCode(st);
    return c.length >= 10 ? c.slice(0, 6) + ' ' + c.slice(6) : c;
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
      '<div class="tqr" style="' + pos(50, B.qr.y) + ';width:' + qrSize + 'mm;height:' + qrSize + 'mm">' + qrSVG(qrPayload(st)) + '</div>' +
      '<div class="tcode" style="' + pos(50, B.code.y) + ';font-size:' + codeSize + 'mm;color:#6b4226">' + esc(codeLabel(st)) + '</div>';
  }

  /* ---------- a card design the centre supplies ---------- */
  function imageHTML(st, t, w) {
    if (t.name.align === 'right') return designHTML(st, t, w);
    var nameSize = (w * (t.name.size || 7) / 100).toFixed(2);
    var codeSize = (w * (t.code.size || 4) / 100).toFixed(2);
    var qrSize = (w * (t.qr.size || 50) / 100).toFixed(2);
    var out = '<img class="tbg" src="' + t.image + '" alt="">';
    out += '<div class="tname" style="' + pos(t.name.x, t.name.y) + ';width:' + (t.name.w || 86) +
      '%;font-size:' + nameSize + 'mm;color:' + (t.name.color || '#2a1a10') + '">' + esc(st.name) + '</div>';
    out += '<div class="tqr" style="' + pos(t.qr.x, t.qr.y) + ';width:' + qrSize + 'mm;height:' +
      qrSize + 'mm">' + qrSVG(qrPayload(st)) + '</div>';
    if (t.code.show !== false) {
      out += '<div class="tcode" style="' + pos(t.code.x, t.code.y) + ';font-size:' + codeSize +
        'mm;color:' + (t.code.color || '#6b4226') + '">' + esc(codeLabel(st)) + '</div>';
    }
    return out;
  }

  /* ---------- the centre's card: fixed design, name right of the label ---------- */
  function designHTML(st, t, w) {
    var qrSize = (w * (t.qr.size || 24.5) / 100).toFixed(2);
    var boxW = w * (t.name.w || 41.5) / 100;
    var fit = fitName(st.name, boxW, w * (t.name.size || 5.9) / 100, w * (t.name.min || 3.4) / 100);
    var fs = fit.size.toFixed(2);
    var txt = fit.lines === 2 ? (fit.a + '<br>' + fit.b) : esc(st.name);
    var out = '<img class="tbg" src="' + t.image + '" alt="">';
    var topY = fit.lines === 2 ? ((t.name.y || 50) - 5.6) : (t.name.y || 50);
    out += '<div class="tname rtl" style="right:' + (t.name.right || 18.5) + '%;top:' + topY + '%;width:' +
      (t.name.w || 41.5) + '%;font-size:' + fs + 'mm;line-height:' + (fit.lines === 2 ? 1.05 : 1.1) + ';color:' +
      (t.name.color || '#7d4f38') + '">' + txt + '</div>';
    out += '<div class="tqr" style="' + pos(t.qr.x, t.qr.y) + ';width:' + qrSize + 'mm;height:' + qrSize +
      'mm;padding:0;background:transparent">' + qrSVG(qrPayload(st)) + '</div>';
    if (t.code && t.code.show !== false) {
      out += '<div class="tcode rtl" style="right:' + (t.code.right || 18.5) + '%;top:' + (t.code.y || 67.9) +
        '%;font-size:' + (w * (t.code.size || 4.6) / 100).toFixed(2) + 'mm;color:' + (t.code.color || '#7d4f38') +
        '">' + esc(codeLabel(st)) + '</div>';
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
    if (t.mode === 'design' && t.image) el.innerHTML = designHTML(st, t, w);
    else if (t.mode === 'image' && t.image) el.innerHTML = imageHTML(st, t, w);
    else el.innerHTML = builtinHTML(st, t, w);
    return el;
  }

  var CSS = [
    '@font-face{font-family:"HudoorCard";src:url("assets/fonts/baloo-arabic-700.woff2") format("woff2");font-weight:700;font-style:normal;font-display:swap}',
    '.cardbox{position:relative;overflow:hidden;background:#fff;color:#3a2112;break-inside:avoid;page-break-inside:avoid}',
    '.cardbox .tbg{position:absolute;left:0;top:0;width:100%;height:100%;display:block}',
    '.cardbox .blogo{position:absolute;transform:translate(-50%,-50%);border-radius:50%;background:#fff;box-shadow:0 0 0 0.4mm #c9a227}',
    '.cardbox .borg{position:absolute;transform:translate(-50%,-50%);font-weight:700;line-height:1.15;color:#4d2c17;text-align:center;white-space:nowrap}',
    '.cardbox .borg2{position:absolute;transform:translate(-50%,-50%);color:#8a6a1c;text-align:center;white-space:nowrap}',
    '.cardbox .tname{position:absolute;transform:translate(-50%,-50%);text-align:center;line-height:1.15;font-weight:700;overflow:hidden;max-height:2.4em}',
    '.cardbox .tname.rtl{transform:translateY(-50%);text-align:right;direction:rtl;white-space:normal;overflow:visible;max-height:none;font-family:"HudoorCard","Segoe UI","Noto Naskh Arabic",system-ui,sans-serif;font-weight:700}',
    '.cardbox .tqr{position:absolute;transform:translate(-50%,-50%);background:#fff;padding:1.2%;border-radius:2%}',
    '.cardbox .tqr svg{width:100%;height:100%;display:block}',
    '.cardbox .tqr svg path{fill:' + QR_COLOR + '}',
    '.cardbox .tcode{position:absolute;transform:translate(-50%,-50%);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.1em;text-align:center}',
    '.cardbox .tcode.rtl{transform:translateY(-50%);text-align:right;font-family:"HudoorCard","Segoe UI",system-ui,sans-serif;font-weight:700;letter-spacing:0.04em;direction:ltr}'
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
    load: load, save: save, reset: reset, useBuiltin: useBuiltin, fitName: fitName, esc: esc,
    qrSVG: qrSVG, cardEl: cardEl, injectCSS: injectCSS
  };
})();
