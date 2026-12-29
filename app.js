/* =====================================================================
   app.js — UI for the attendance app. All persistence goes through Store.
   ===================================================================== */
'use strict';

var $ = function (s) { return document.querySelector(s); };
var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function el(id) { return document.getElementById(id); }

/* ---------- dates for display ---------- */
var LATN = 'ar-EG-u-nu-latn';
function fmtDay(iso) {
  if (!iso) return '';
  var p = iso.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return new Intl.DateTimeFormat(LATN, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}
function fmtDayShort(iso) {
  if (!iso) return '';
  var p = iso.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return new Intl.DateTimeFormat(LATN, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
}
function shiftDay(iso, n) {
  var p = iso.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.toISOString().slice(0, 10);
}

/* ---------- tiny ui helpers ---------- */
var toastTimer = null;
function toast(msg) {
  var t = el('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2600);
}
function openSheet(html) {
  el('overlayBody').innerHTML = html;
  el('overlay').classList.remove('hidden');
}
function closeSheet() {
  el('overlay').classList.add('hidden');
  el('overlayBody').innerHTML = '';
}

/* ---------- sound ---------- */
var actx = null;
function beep(kind) {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    var seq = kind === 'ok' ? [[880, 0], [1320, 0.09]] : kind === 'dup' ? [[520, 0], [400, 0.12]] : [[220, 0], [180, 0.14]];
    seq.forEach(function (p) {
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = p[0];
      var t0 = actx.currentTime + p[1];
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);
      o.connect(g); g.connect(actx.destination);
      o.start(t0); o.stop(t0 + 0.15);
    });
  } catch (e) {}
  if (navigator.vibrate) {
    try { navigator.vibrate(kind === 'ok' ? 40 : kind === 'dup' ? [30, 60, 30] : [120]); } catch (e) {}
  }
}

/* ---------- navigation ---------- */
var current = 'scan';
function go(name) {
  current = name;
  $$('.screen').forEach(function (s) { s.classList.toggle('active', s.id === 's-' + name); });
  $$('.tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-go') === name); });
  if (name !== 'scan') stopCam();
  if (name === 'students') renderStudents();
  if (name === 'reports') renderReports();
  if (name === 'settings') renderSettings();
  if (name === 'scan') { renderCounter(); renderBanner(); }
  window.scrollTo({ top: 0 });
}

/* ---------- top bar / banner ---------- */
function renderTop() {
  el('todayLabel').textContent = fmtDay(Store.dISO());
}
function renderBanner() {
  var b = el('banner');
  var remote = Store.remoteReady();
  var pending = Store.queue.length;
  if (!remote) {
    b.innerHTML = 'الحضور بيتسجل على الموبايل ده بس. <a href="#" id="bannerSetup">وصّل الشيت المشترك</a> عشان كل الأجهزة تشوف نفس الحضور.';
    b.classList.remove('hidden');
    var a = el('bannerSetup');
    if (a) a.onclick = function (e) { e.preventDefault(); go('settings'); };
  } else if (pending) {
    b.innerHTML = 'فيه ' + pending + ' تسجيل لسه بيتبعت للشيت…';
    b.classList.remove('hidden');
  } else {
    b.classList.add('hidden');
  }
}

/* ---------- counter ---------- */
function renderCounter() {
  var day = Store.dISO();
  var total = Store.activeStudents().length;
  var present = Store.presentCount(day);
  el('counter').textContent = total
    ? 'حاضر النهاردة: ' + present + ' من ' + total + ' · غايب ' + Math.max(0, total - present)
    : 'لسه مفيش طلاب مسجلين';
}

/* ---------- result card ---------- */
var resultTimer = null;
function showResult(kind, title, sub) {
  var r = el('result');
  r.className = 'result ' + kind;
  r.innerHTML = '<div class="big">' + esc(title) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '');
  r.classList.remove('hidden');
  clearTimeout(resultTimer);
  resultTimer = setTimeout(function () { r.classList.add('hidden'); }, 3200);
}

/* ---------- scanning ---------- */
var cam = { stream: null, running: false, detector: null, raf: 0, lastCode: '', lastAt: 0, paused: false, wakeLock: null, track: null };

async function openCam() {
  if (cam.running) return;
  var video = el('video');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showResult('bad', 'الكاميرا مش متاحة', 'المتصفح ده مش بيدعم الكاميرا. استخدم خانة الكود تحت.');
    return;
  }
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  } catch (e1) {
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    } catch (e2) {
      showResult('bad', 'مش قادر أفتح الكاميرا', 'اتأكد إنك سامح للموقع بالكاميرا من إعدادات المتصفح.');
      return;
    }
  }
  video.srcObject = cam.stream;
  try { await video.play(); } catch (e) {}
  cam.track = cam.stream.getVideoTracks()[0] || null;
  el('camHint').classList.add('hidden');
  el('camBtn').textContent = 'اقفل الكاميرا';
  el('camBtn').classList.remove('primary');
  if (cam.track) {
    try {
      var caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
      if (caps && caps.torch) el('torchBtn').classList.remove('hidden');
    } catch (e) {}
  }
  cam.running = true;
  if ('BarcodeDetector' in window) {
    try { cam.detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { cam.detector = null; }
  }
  try {
    if ('wakeLock' in navigator) cam.wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) {}
  loopScan();
}

function stopCam() {
  cam.running = false;
  if (cam.raf) cancelAnimationFrame(cam.raf);
  cam.raf = 0;
  if (cam.stream) { cam.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); }
  cam.stream = null;
  el('video').srcObject = null;
  el('camBtn').textContent = 'افتح الكاميرا';
  el('camBtn').classList.add('primary');
  el('camHint').classList.remove('hidden');
  el('torchBtn').classList.add('hidden');
  if (cam.wakeLock) { try { cam.wakeLock.release(); } catch (e) {} cam.wakeLock = null; }
}

var lastScanAt = 0;
async function loopScan() {
  if (!cam.running) return;
  cam.raf = requestAnimationFrame(loopScan);
  var now = Date.now();
  if (now - lastScanAt < 110) return;
  lastScanAt = now;
  if (cam.paused) return;
  var video = el('video');
  if (!video.videoWidth) return;
  var text = '';
  try {
    if (cam.detector) {
      var codes = await cam.detector.detect(video);
      if (codes && codes.length) text = codes[0].rawValue || '';
    } else {
      text = scanWithJsQR(video);
    }
  } catch (e) {}
  if (text) onScan(text);
}

function scanWithJsQR(video) {
  var c = el('canvas');
  var w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return '';
  var scale = Math.min(1, 720 / w);
  var cw = Math.round(w * scale), ch = Math.round(h * scale);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  var ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, cw, ch);
  var img = ctx.getImageData(0, 0, cw, ch);
  if (typeof jsQR !== 'function') return '';
  var found = jsQR(img.data, cw, ch, { inversionAttempts: 'dontInvert' });
  return found && found.data ? found.data : '';
}

function onScan(text) {
  var code = Store.normCode(text);
  var now = Date.now();
  if (code === cam.lastCode && now - cam.lastAt < 5000) return;
  cam.lastCode = code; cam.lastAt = now;
  cam.paused = true;
  handleCode(code, true);
  setTimeout(function () { cam.paused = false; }, 1400);
}

/* ---------- the one action: mark someone present ---------- */
function handleCode(raw, fromCamera) {
  var res = Store.markLocal(raw);
  if (res.status === 'ok') {
    beep('ok');
    showResult('ok', res.name, 'اتسجل حاضر · ' + res.at);
    if (fromCamera) toast('');
  } else if (res.status === 'duplicate') {
    beep('dup');
    showResult('dup', res.name, 'متسجل حاضر قبل كده النهاردة · ' + res.at);
  } else {
    beep('bad');
    showResult('bad', 'الكود مش معروف', 'الكود: ' + res.code + ' — مش مسجل في الطلاب. سجّله من تبويب الطلاب.');
  }
  renderCounter();
  renderBanner();
  if (current === 'students') renderStudents();
  if (current === 'reports') renderReports();
  return res;
}

/* ---------- students screen ---------- */
var stQuery = '';
function renderStudents() {
  var list = el('studentsList');
  var day = Store.dISO();
  var q = stQuery.trim().toLowerCase();
  var all = Store.students.slice().sort(function (a, b) {
    return String(a.name).localeCompare(String(b.name), 'ar');
  });
  var shown = all.filter(function (s) {
    if (!q) return s.active !== false;
    return (s.name || '').toLowerCase().indexOf(q) >= 0 || (s.code || '').toLowerCase().indexOf(q) >= 0;
  });
  var act = Store.activeStudents().length;
  el('stCount').textContent = act + ' طالب';
  el('stToday').textContent = 'حاضر النهاردة: ' + Store.presentCount(day);

  if (!shown.length) {
    list.innerHTML = '<div class="card muted" style="text-align:center">' +
      (q ? 'مفيش نتايج' : 'لسه مفيش طلاب. اضغط "+ طالب جديد" أو "+ دفعة أسماء"، أو جرّب طلاب تجريبيين من الإعدادات.') + '</div>';
    return;
  }
  list.innerHTML = shown.map(function (s) {
    var rec = Store.recOf(day, s.code);
    var chip = rec
      ? '<span class="chip ' + (rec.pending ? 'pend' : 'on') + '">' + (rec.pending ? 'بيتبعت' : 'حاضر ' + rec.t) + '</span>'
      : '<span class="chip off">' + (s.active === false ? 'موقوف' : 'غايب') + '</span>';
    return '<div class="item" data-code="' + esc(s.code) + '">' +
      '<div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div>' +
      chip +
      '<button class="mini" data-act="menu" data-code="' + esc(s.code) + '">⋯</button>' +
      '</div>';
  }).join('');
}

function studentMenu(code) {
  var s = Store.findStudent(code);
  if (!s) return;
  var day = Store.dISO();
  var rec = Store.recOf(day, code);
  var present = !!rec;
  var days = Object.keys(Store.att).sort().reverse().slice(0, 40);
  var history = days.filter(function (d) { return Store.att[d] && Store.att[d][code]; });
  openSheet(
    '<h3>' + esc(s.name) + '</h3>' +
    '<p class="muted small">' + esc(s.code) + ' · حاضر ' + history.length + ' مرة في آخر ' + days.length + ' يوم مسجل</p>' +
    '<div class="row">' +
    (present
      ? '<button class="btn danger" id="ovUnmark">شيل حضور النهاردة</button>'
      : '<button class="btn primary" id="ovMark">سجّل حاضر النهاردة</button>') +
    '<button class="btn" id="ovRename">تغيير الاسم</button>' +
    '</div>' +
    '<div class="row"><button class="btn ghost" id="ovStop">' + (s.active === false ? 'رجّعه للقايمة' : 'وقّفه من القايمة') + '</button>' +
    '<button class="btn ghost" id="ovClose">إغلاق</button></div>' +
    '<div class="cardtitle" style="margin-top:14px">آخر أيام الحضور</div>' +
    '<div class="list">' + (history.length ? history.slice(0, 20).map(function (d) {
      return '<div class="item"><div class="who"><div class="nm">' + fmtDay(d) + '</div></div><span class="chip on">' + esc((Store.att[d][code] || {}).t || '') + '</span></div>';
    }).join('') : '<div class="muted small">مفيش حضور مسجل</div>') + '</div>'
  );
  var m = el('ovMark'), u = el('ovUnmark'), r = el('ovRename'), st = el('ovStop');
  if (m) m.onclick = function () { handleCode(code); closeSheet(); };
  if (u) u.onclick = function () { Store.unmarkLocal(code, day); closeSheet(); renderStudents(); renderCounter(); renderReports(); };
  if (st) st.onclick = function () {
    Store.upsertStudent(code, s.name, s.active === false);
    Store.Sync.pushStudent({ code: code, name: s.name, active: s.active !== false });
    closeSheet(); renderStudents(); renderCounter();
  };
  if (r) r.onclick = function () {
    var n = prompt('الاسم الجديد', s.name);
    if (n && n.trim()) {
      Store.upsertStudent(code, n.trim());
      Store.Sync.pushStudent({ code: code, name: n.trim(), active: s.active !== false });
      closeSheet(); renderStudents();
    }
  };
  el('ovClose').onclick = closeSheet;
}

/* ---------- reports ---------- */
var repDate = Store.dISO();
var repTab = 'absent';

function renderReports() {
  var dateInput = el('repDate');
  if (dateInput.value !== repDate) dateInput.value = repDate;
  var day = repDate;
  var map = Store.dayMap(day);
  var active = Store.activeStudents();
  var present = active.filter(function (s) { return map[s.code]; });
  var absent = active.filter(function (s) { return !map[s.code]; });
  var pct = active.length ? Math.round(present.length * 100 / active.length) : 0;

  el('repSummary').innerHTML =
    '<div><b>' + present.length + '</b><span>حاضر</span></div>' +
    '<div><b>' + absent.length + '</b><span>غايب</span></div>' +
    '<div><b>' + pct + '%</b><span>نسبة الحضور</span></div>';

  var rows;
  if (repTab === 'present') rows = present;
  else if (repTab === 'absent') rows = absent;
  else rows = active;

  var list = el('repList');
  if (!rows.length) {
    list.innerHTML = '<div class="card muted" style="text-align:center">' +
      (repTab === 'absent' ? 'مفيش غايبين النهاردة 🎉' : 'مفيش حد في القايمة') + '</div>';
    return;
  }
  list.innerHTML = rows.map(function (s) {
    var rec = map[s.code];
    var chip = rec ? '<span class="chip on">' + esc(rec.t || '') + '</span>' : '<span class="chip off">غايب</span>';
    return '<div class="item" data-code="' + esc(s.code) + '">' +
      '<div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div>' +
      chip + '</div>';
  }).join('');
}

function downloadFile(name, text, type) {
  var blob = new Blob(['\ufeff' + text], { type: type || 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

function csvForDay(day) {
  var map = Store.dayMap(day);
  var lines = ['التاريخ,الكود,الاسم,الحالة,الوقت,سجّله'];
  Store.activeStudents().forEach(function (s) {
    var rec = map[s.code];
    lines.push([day, s.code, s.name, rec ? 'حاضر' : 'غايب', rec ? (rec.t || '') : '', rec ? (rec.by || '') : ''].join(','));
  });
  return lines.join('\n');
}

function csvAll() {
  var lines = ['التاريخ,الكود,الاسم,الوقت,سجّله'];
  Object.keys(Store.att).sort().forEach(function (d) {
    Object.keys(Store.att[d]).forEach(function (code) {
      var rec = Store.att[d][code];
      var s = Store.findStudent(code);
      lines.push([d, code, s ? s.name : '', rec.t || '', rec.by || ''].join(','));
    });
  });
  return lines.join('\n');
}

function cardReport() {
  var active = Store.activeStudents().slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar'); });
  var days = Object.keys(Store.att).sort();
  var body = active.map(function (s) {
    var n = 0;
    days.forEach(function (d) { if (Store.att[d][s.code]) n++; });
    return '<div class="item"><div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div><span class="chip ' + (n ? 'on' : 'off') + '">' + n + ' يوم</span></div>';
  }).join('');
  openSheet('<h3>حضور كل طالب</h3><p class="muted small">عدد الأيام المسجلة: ' + days.length + '</p><div class="list">' + body + '</div>' +
    '<div class="row"><button class="btn ghost" id="ovClose2">إغلاق</button></div>');
  el('ovClose2').onclick = closeSheet;
}

/* ---------- settings ---------- */
function renderSettings() {
  el('staffName').value = Store.cfg.staff || '';
  el('sheetUrl').value = Store.cfg.kind === 'sb' ? (Store.cfg.sbUrl || '') : (Store.cfg.url || '');
  el('sheetPass').value = Store.cfg.kind === 'sb' ? (Store.cfg.sbKey || '') : (Store.cfg.pass || '');
  var kindSel = el('storeKind');
  if (kindSel) kindSel.value = Store.cfg.kind || 'none';
  var state = el('connState');
  if (Store.remoteReady()) {
    state.textContent = 'متوصل — الحضور بيتبعت للشيت وكل الأجهزة بتشوفه.';
  } else {
    state.textContent = 'مش متوصل — الحضور بيتسجل على الموبايل ده لوحده.';
  }
  var lc = el('lastSync');
  if (lc) {
    lc.textContent = Store.cfg.lastPull ? ('آخر سحب: ' + new Date(Store.cfg.lastPull).toLocaleString('ar-EG-u-nu-latn')) : 'لسه مسحبش';
  }
}

async function saveSheet() {
  var kind = el('storeKind') ? el('storeKind').value : 'apps';
  var v = el('sheetUrl').value.trim();
  var p = el('sheetPass').value.trim();
  if (kind === 'sb') { Store.cfg.sbUrl = v; Store.cfg.sbKey = p; }
  else { Store.cfg.url = v; Store.cfg.pass = p; }
  Store.cfg.kind = (kind === 'none' || !v) ? 'none' : kind;
  Store.saveCfg();
  if (!Store.cfg.kind) { toast('اتحفظ من غير شيت'); renderSettings(); renderBanner(); return; }
  toast('بجرّب الاتصال…');
  var r = await Store.Sync.ping();
  if (r && r.ok) {
    toast('متصل ✔ بسحب البيانات');
    var ok = await Store.Sync.pull();
    toast(ok ? 'تم سحب البيانات' : ('اتصل بس السحب فشل: ' + (Store.cfg.lastError || '')));
  } else {
    toast('مش قادر أتصل: ' + ((r && r.note) || ''));
  }
  renderSettings(); renderBanner(); renderCounter(); renderStudents();
}

/* ---------- demo ---------- */
function seedDemo() {
  var names = ['مينا وجدي', 'بيشوي سمير', 'مارينا عاطف', 'كيرلس ماجد', 'مريم نبيل', 'أبانوب رامي', 'فادي ميشيل', 'ساندرا عماد', 'مينا صفوت', 'جورج عادل'];
  var added = Store.addStudents(names.map(function (n) { return { name: n }; }));
  Store.Sync.pushStudents(added);
  renderStudents(); renderCounter(); toast('اتضاف ' + added.length + ' طالب تجريبي');
}

/* ---------- init ---------- */
function init() {
  renderTop();
  renderBanner();
  renderCounter();
  renderStudents();
  renderReports();
  renderSettings();
  el('appVer').textContent = 'نسخة 1.0 · البيانات محفوظة على الموبايل' + (Store.remoteReady() ? ' + الشيت' : '');

  $$('.tab').forEach(function (b) {
    b.onclick = function () { go(b.getAttribute('data-go')); };
  });

  el('camBtn').onclick = function () {
    if (cam.running) stopCam(); else openCam();
  };
  el('torchBtn').onclick = function () {
    if (!cam.track) return;
    var on = !cam.track.__torch;
    cam.track.__torch = on;
    try { cam.track.applyConstraints({ advanced: [{ torch: on }] }); } catch (e) {}
  };

  el('codeBtn').onclick = function () {
    var v = el('codeInput').value;
    if (!v.trim()) return;
    handleCode(v);
    el('codeInput').value = '';
    el('codeInput').blur();
  };
  el('codeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') el('codeBtn').click(); });

  el('nameSearch').addEventListener('input', function () {
    var q = el('nameSearch').value.trim().toLowerCase();
    var box = el('searchResults');
    if (q.length < 2) { box.innerHTML = ''; return; }
    var day = Store.dISO();
    var hits = Store.activeStudents().filter(function (s) { return (s.name || '').toLowerCase().indexOf(q) >= 0 || (s.code || '').toLowerCase().indexOf(q) >= 0; }).slice(0, 8);
    box.innerHTML = hits.length ? hits.map(function (s) {
      var rec = Store.recOf(day, s.code);
      return '<button data-code="' + esc(s.code) + '"><span>' + esc(s.name) + '</span><span class="sub">' +
        (rec ? 'حاضر ' + esc(rec.t) : 'غايب') + '</span></button>';
    }).join('') : '<div class="muted small" style="padding:8px">مفيش نتايج</div>';
  });
  el('searchResults').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-code]');
    if (!b) return;
    handleCode(b.getAttribute('data-code'));
    el('nameSearch').value = '';
    el('searchResults').innerHTML = '';
  });

  el('stSearch').addEventListener('input', function () { stQuery = el('stSearch').value; renderStudents(); });

  el('addOneBtn').onclick = function () {
    el('addOneBox').classList.toggle('hidden');
    el('addManyBox').classList.add('hidden');
    el('newName').focus();
  };
  el('cancelOneBtn').onclick = function () { el('addOneBox').classList.add('hidden'); };
  el('saveOneBtn').onclick = function () {
    var name = el('newName').value.trim();
    if (!name) { toast('اكتب الاسم'); return; }
    var code = Store.normCode(el('newCode').value.trim()) || Store.newCode();
    if (Store.findStudent(code)) { toast('الكود ده مستخدم'); return; }
    Store.upsertStudent(code, name, true);
    Store.Sync.pushStudents([{ code: code, name: name }]);
    el('newName').value = ''; el('newCode').value = '';
    el('addOneBox').classList.add('hidden');
    renderStudents(); renderCounter();
    toast('اتضاف: ' + name);
  };

  el('addManyBtn').onclick = function () {
    el('addManyBox').classList.toggle('hidden');
    el('addOneBox').classList.add('hidden');
    el('manyNames').focus();
  };
  el('cancelManyBtn').onclick = function () { el('addManyBox').classList.add('hidden'); };
  el('saveManyBtn').onclick = function () {
    var names = el('manyNames').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!names.length) { toast('مفيش أسماء'); return; }
    var added = Store.addStudents(names.map(function (n) { return { name: n }; }));
    Store.Sync.pushStudents(added);
    el('manyNames').value = '';
    el('addManyBox').classList.add('hidden');
    renderStudents(); renderCounter();
    toast('اتضاف ' + added.length + ' طالب');
  };

  el('printBtn').onclick = function () { window.open('print.html', '_blank'); };

  el('studentsList').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act="menu"]');
    var row = e.target.closest('.item[data-code]');
    if (!row) return;
    studentMenu(row.getAttribute('data-code'));
  });

  el('repDate').addEventListener('change', function () { repDate = el('repDate').value || Store.dISO(); renderReports(); });
  el('repToday').onclick = function () { repDate = Store.dISO(); renderReports(); };
  el('repSeg').addEventListener('click', function (e) {
    var b = e.target.closest('.seg-btn');
    if (!b) return;
    repTab = b.getAttribute('data-tab');
    $$('#repSeg .seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
    renderReports();
  });
  el('csvBtn').onclick = function () {
    downloadFile('حضور-' + repDate + '.csv', csvForDay(repDate));
    toast('اتنزل الملف');
  };
  el('cardReportBtn').onclick = cardReport;

  el('saveStaff').onclick = function () {
    Store.cfg.staff = el('staffName').value.trim();
    Store.saveCfg();
    toast('اتحفظ');
  };
  el('saveSheet').onclick = saveSheet;
  el('pullBtn').onclick = async function () {
    if (!Store.remoteReady()) { toast('مفيش شيت متوصل'); return; }
    toast('بسحب…');
    var ok = await Store.Sync.pull();
    toast(ok ? 'تم السحب' : ('فشل: ' + (Store.cfg.lastError || '')));
    renderCounter(); renderStudents(); renderReports(); renderSettings();
  };
  el('exportBtn').onclick = function () {
    downloadFile('نسخة-حضور-' + Store.dISO() + '.json', JSON.stringify(Store.exportAll(), null, 1), 'application/json');
    toast('اتنزلت النسخة');
  };
  el('demoBtn').onclick = seedDemo;
  el('wipeBtn').onclick = function () {
    if (!confirm('هيتمسح كل الطلاب والحضور من الموبايل ده. متأكد؟')) return;
    Store.wipe();
    renderStudents(); renderCounter(); renderReports(); toast('اتمسح');
  };

  el('overlay').addEventListener('click', function (e) { if (e.target === el('overlay')) closeSheet(); });

  el('syncBtn').onclick = async function () {
    var b = el('syncBtn');
    b.classList.add('spin');
    if (Store.remoteReady()) {
      await Store.Sync.flush();
      var ok = await Store.Sync.pull();
      toast(ok ? 'متزامن' : ('مش قادر أزامن: ' + (Store.cfg.lastError || 'مفيش نت')));
    } else {
      toast('مفيش شيت متوصل — الحضور محفوظ على الموبايل');
    }
    b.classList.remove('spin');
    renderCounter(); renderStudents(); renderReports(); renderBanner();
  };

  // install prompt
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferred = e;
  });
  el('installBtn').onclick = async function () {
    if (deferred) { deferred.prompt(); deferred = null; return; }
    toast('من قايمة المتصفح: "إضافة إلى الشاشة الرئيسية"');
  };

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stopCam();
  });
  window.addEventListener('online', function () { Store.Sync.flush(); renderBanner(); });
  window.addEventListener('offline', function () { toast('مفيش نت — التسجيل شغال ومحفوظ'); });

  window.__hudoorSyncDone = function () { renderBanner(); renderCounter(); };

  // auto pull on open
  if (Store.remoteReady()) {
    Store.Sync.flush().then(function () { return Store.Sync.pull(); }).then(function () {
      renderCounter(); renderStudents(); renderReports(); renderBanner();
    });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
}

document.addEventListener('DOMContentLoaded', init);
