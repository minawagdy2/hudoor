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
  toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2800);
}
function openSheet(html) {
  el('overlayBody').innerHTML = html;
  el('overlay').classList.remove('hidden');
}
function closeSheet() {
  el('overlay').classList.add('hidden');
  el('overlayBody').innerHTML = '';
}

/* ---------- sound (needs a user gesture on iOS to be allowed) ---------- */
var actx = null;
function unlockAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    var o = actx.createOscillator(), g = actx.createGain();
    g.gain.value = 0.0001;
    o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + 0.01);
  } catch (e) {}
}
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
  if (name === 'settings') { renderSettings(); renderDesigner(); }
  if (name === 'scan') { renderCounter(); renderBanner(); }
  if (name === 'subjects') { SchoolUI.renderSubjects(); }
  if (name === 'grades') { SchoolUI.renderGrades(); }
  if (name === 'final') { SchoolUI.renderTermCard(); SchoolUI.renderFinal(); }
  if (name === 'staff') { SchoolUI.renderStaff(); }
  window.scrollTo({ top: 0 });
}

/* ---------- top bar / banner ---------- */
function renderTop() {
  el('todayLabel').textContent = fmtDay(Store.dISO());
}
function renderBanner() {
  var b = el('banner');
  // a lecturer only sees the upload line when something of theirs is stuck
  if (typeof School !== 'undefined' && School.role === 'lecturer' && !Store.queue.length) {
    b.classList.add('hidden');
    return;
  }
  var remote = Store.remoteReady();
  var pending = Store.queue.length;
  b.classList.remove('hidden');
  if (!remote) {
    b.className = 'banner';
    b.innerHTML = 'الحضور بيتسجل على الموبايل ده بس. <a href="#" id="bannerSetup">وصّل قاعدة البيانات</a> عشان كل الأجهزة تشوف نفس الحضور.';
    var a = el('bannerSetup');
    if (a) a.onclick = function (e) { e.preventDefault(); go('settings'); };
    return;
  }
  var parked = Store.blocked.length;
  if (!pending) {
    if (parked) {
      b.className = 'banner warn';
      b.innerHTML = '<span>' + parked + ' تسجيل لطلاب اتمسحوا — مش هينفع يترفعوا لأن الطالب نفسه مش موجود.</span>' +
        '<button id="clearParked" class="bannerbtn">شيلهم</button>';
      var cb = el('clearParked');
      if (cb) cb.onclick = function () { Store.clearBlocked(); renderBanner(); toast('اتشالوا'); };
      return;
    }
    b.className = 'banner quiet';
    b.innerHTML = 'كل التسجيلات مرفوعة ✓';
    return;
  }
  var since = Store.queueOldestTs();
  var mins = since ? Math.max(0, Math.floor((Date.now() - since) / 60000)) : 0;
  var offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
  var failed = !!(Store.Sync.lastFailAt && Store.Sync.lastFailAt >= Store.Sync.lastTryAt);
  var txt, cls = 'banner';
  if (offline) {
    cls = 'banner warn';
    txt = 'مفيش نت. ' + pending + ' تسجيل محفوظ على الموبايل، وهيتلرفع لوحده أول ما النت يرجع.';
  } else if (failed || mins >= 2) {
    cls = 'banner warn';
    var why = (Store.cfg.lastError || '').trim();
    txt = 'مش قادر أرفع ' + pending + ' تسجيل' + (mins >= 1 ? ' من ' + mins + ' دقيقة' : '') +
      '. محفوظين على الموبايل ومش هيضيعوا' + (why ? ' — السبب: ' + why : '') + '.';
  } else {
    txt = 'بترفع ' + pending + ' تسجيل…';
  }
  if (parked) txt += ' وفيه كمان ' + parked + ' تسجيل لطلاب اتمسحوا.';
  b.className = cls;
  b.innerHTML = '<span>' + esc(txt) + '</span><button id="flushNow" class="bannerbtn">ارفع دلوقتي</button>';
  var btn = el('flushNow');
  if (btn) btn.onclick = async function () {
    btn.disabled = true;
    btn.textContent = 'بيحاول…';
    await Store.Sync.flush();
    var left = Store.queue.length;
    if (!left) {
      toast('اترفع كله ✓');
      Store.Sync.pull().then(function () { renderBanner(); renderCounter(); renderStudents(); renderReports(); });
    } else {
      toast('لسه ' + left + ' مش مرفوعين — ' + (Store.cfg.lastError || 'مفيش نت'));
    }
    renderBanner();
  };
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
  if (kind === 'ok') {
    var c = el('counter');
    if (c) { c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
  }
  clearTimeout(resultTimer);
  resultTimer = setTimeout(function () { r.classList.add('hidden'); }, 3600);
}

/* ---------- scanning ---------- */
var cam = {
  stream: null, running: false, detector: null, detectorFails: 0, raf: 0,
  lastCode: '', lastAt: 0, paused: false, wakeLock: null, track: null, jsOnly: false
};

try { cam.jsOnly = /[?&]forcejs=1/.test(location.search); } catch (e) {}

async function openCam() {
  if (cam.running) return;
  unlockAudio();
  var video = el('video');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showResult('bad', 'الكاميرا مش متاحة', 'المتصفح ده مش بيدعم الكاميرا. استخدم "سكان من صورة" أو اكتب الكود تحت.');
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
      showResult('bad', 'مش قادر أفتح الكاميرا', 'اتأكد إنك سامح للموقع بالكاميرا، أو استخدم "سكان من صورة".');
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
  cam.detector = null;
  if (!cam.jsOnly && 'BarcodeDetector' in window) {
    try { cam.detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { cam.detector = null; }
  }
  try {
    if ('wakeLock' in navigator && navigator.wakeLock.request) cam.wakeLock = await navigator.wakeLock.request('screen');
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
  var gap = cam.detector ? 110 : 150;      // the JS decoder is the heavier path
  if (now - lastScanAt < gap) return;
  lastScanAt = now;
  if (cam.paused) return;
  var video = el('video');
  if (!video.videoWidth) return;
  var text = '';
  if (cam.detector) {
    try {
      var codes = await cam.detector.detect(video);
      if (codes && codes.length) text = codes[0].rawValue || '';
      cam.detectorFails = 0;
    } catch (e) {
      cam.detectorFails++;
      if (cam.detectorFails > 5) cam.detector = null;   // fall back to the JS decoder
    }
  } else {
    text = scanVideoWithJsQR(video);
  }
  if (text) onScan(text);
}

function grabFrame(video, maxSide) {
  var c = el('canvas');
  var w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return null;
  var scale = Math.min(1, maxSide / Math.max(w, h));
  var cw = Math.round(w * scale), ch = Math.round(h * scale);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  var ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, cw, ch);
  return { ctx: ctx, w: cw, h: ch };
}

function scanVideoWithJsQR(video) {
  if (typeof jsQR !== 'function') return '';
  var f = grabFrame(video, 640);
  if (!f) return '';
  var img = f.ctx.getImageData(0, 0, f.w, f.h);
  var found = jsQR(img.data, f.w, f.h, { inversionAttempts: 'dontInvert' });
  return found && found.data ? found.data : '';
}

/* decode a still photo — the fallback when the camera will not open,
   and the same code path an iPhone uses for live scanning */
function decodeImage(img) {
  if (typeof jsQR !== 'function') return '';
  var c = el('canvas');
  var scale = Math.min(1, 1200 / Math.max(img.width, img.height));
  var cw = Math.round(img.width * scale), ch = Math.round(img.height * scale);
  c.width = cw; c.height = ch;
  var ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cw, ch);
  var data = ctx.getImageData(0, 0, cw, ch);
  var found = jsQR(data.data, cw, ch, { inversionAttempts: 'attemptBoth' });
  return found && found.data ? found.data : '';
}

function onScan(text) {
  var code = Store.normCode(text);
  var now = Date.now();
  if (code === cam.lastCode && now - cam.lastAt < 5000) return;
  cam.lastCode = code; cam.lastAt = now;
  cam.paused = true;
  handleCode(code, true);
  setTimeout(function () { cam.paused = false; }, 1500);
}

/* ---------- the one action: mark someone present ---------- */
function handleCode(raw, fromCamera) {
  var res = Store.markLocal(raw);
  if (res.status === 'ok') {
    beep('ok');
    showResult('ok', res.student.name, 'اتسجل حاضر · ' + res.at);
  } else if (res.status === 'nostore') {
    beep('bad');
    showResult('bad', 'مش قادر أحفظ', 'مساحة التخزين على الموبايل مليانة أو ممنوعة. فضّي مساحة أو امسح بيانات الموقع وجرب تاني.');
  } else if (res.status === 'duplicate') {
    beep('dup');
    showResult('dup', res.student.name, 'متسجل حاضر قبل كده النهاردة · ' + res.at);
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
var stFilter = 'all';
function sortedStudents() {
  return Store.sortStudents(Store.students);
}
function renderStudents() {
  var list = el('studentsList');
  var day = Store.dISO();
  var q = stQuery.trim().toLowerCase();
  var all = sortedStudents();
  var shown = all.filter(function (s) {
    if (q) {
      var hit = (s.name || '').toLowerCase().indexOf(q) >= 0 || (s.code || '').toLowerCase().indexOf(q) >= 0;
      if (!hit) return false;
    } else if (s.active === false) {
      return false;
    }
    if (stFilter === 'present') return !!Store.recOf(day, s.id);
    if (stFilter === 'absent') return !Store.recOf(day, s.id) && s.active !== false;
    return true;
  });
  var act = Store.activeStudents().length;
  el('stCount').textContent = act + ' طالب';
  el('stToday').textContent = 'حاضر النهاردة: ' + Store.presentCount(day);

  if (!shown.length) {
    list.innerHTML = '<div class="card muted" style="text-align:center">' +
      (q ? 'مفيش نتايج' : 'لسه مفيش طلاب. اضغط "+ طالب جديد" أو "+ دفعة أسماء".') + '</div>';
    return;
  }
  list.innerHTML = shown.map(function (s) {
    if (selMode) {
      var on = !!printSel[s.id];
      return '<div class="item selrow' + (on ? ' on' : '') + '" data-sel="' + esc(s.id) + '">' +
        '<span class="tick">' + (on ? '✓' : '') + '</span>' +
        '<div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div>' +
        '</div>';
    }
    var rec = Store.recOf(day, s.id);
    var chip = rec
      ? '<span class="chip ' + (rec.pending ? 'pend' : 'on') + '">' + (rec.pending ? 'بيتبعت' : 'حاضر ' + rec.t) + '</span>'
      : '<span class="chip off">' + (s.active === false ? 'موقوف' : 'غايب') + '</span>';
    return '<div class="item" data-id="' + esc(s.id) + '">' +
      '<div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div>' +
      chip +
      '<button class="mini" data-act="menu" data-id="' + esc(s.id) + '">⋯</button>' +
      '</div>';
  }).join('');
  if (selMode) updateSelBar();
}

/* ---------- print selection ---------- */
var PSET = 'hudoor.printset.v1';
var selMode = false;
var printSel = {};
function loadSel() {
  printSel = {};
  try {
    var a = JSON.parse(localStorage.getItem(PSET) || '[]');
    if (Array.isArray(a)) a.forEach(function (id) { if (id) printSel[id] = true; });
  } catch (e) { printSel = {}; }
}
function saveSel() {
  try { localStorage.setItem(PSET, JSON.stringify(Object.keys(printSel))); } catch (e) {}
}
function selCount() { return Object.keys(printSel).length; }
function updateSelBar() {
  var c = el('selCount');
  if (c) c.textContent = 'محدد ' + selCount() + ' من ' + Store.activeStudents().length;
}
function setSelMode(on) {
  selMode = !!on;
  el('printBar').classList.toggle('hidden', !selMode);
  if (selMode) { stQuery = el('stSearch').value = ''; }
  renderStudents();
}

function studentMenu(id) {
  var s = Store.byId(id);
  if (!s) return;
  var canEdit = (typeof School !== 'undefined') && School.can('students');
  var day = Store.dISO();
  var rec = Store.recOf(day, id);
  var present = !!rec;
  var history = Store.historyFor(id);
  openSheet(
    '<h3>' + esc(s.name) + '</h3>' +
    '<p class="muted small">' + esc(s.code) + ' · حاضر ' + history.length + ' مرة</p>' +
    '<div class="row">' +
    (present
      ? '<button class="btn danger" id="ovUnmark">شيل حضور النهاردة</button>'
      : '<button class="btn primary" id="ovMark">سجّل حاضر النهاردة</button>') +
    '</div>' +
    (canEdit ? '<div class="row">' +
      '<button class="btn" id="ovEdit">تعديل الاسم والكود</button>' +
      '</div>' : '') +
    '<div class="row"><button class="btn ghost" id="ovStop">' + (s.active === false ? 'رجّعه للقايمة' : 'وقّفه من القايمة') + '</button>' +
    '<button class="btn ghost" id="ovClose">إغلاق</button></div>' +
    (canEdit ? '<div class="row"><button class="btn danger" id="ovDelete">مسح الطالب نهائي</button></div>' : '') +
    '<div class="cardtitle" style="margin-top:14px">آخر أيام الحضور</div>' +
    '<div class="list">' + (history.length ? history.slice(0, 24).map(function (d) {
      return '<div class="item"><div class="who"><div class="nm">' + fmtDay(d) + '</div></div><span class="chip on">' + esc((Store.att[d][id] || {}).t || '') + '</span></div>';
    }).join('') : '<div class="muted small">مفيش حضور مسجل</div>') + '</div>'
  );
  var m = el('ovMark'), u = el('ovUnmark'), st = el('ovStop');
  var ed = el('ovEdit'), del = el('ovDelete');
  if (ed) ed.onclick = function () { editStudent(id, 'both'); };
  if (del) del.onclick = function () { askDelete(id); };
  if (m) m.onclick = function () { handleCode(s.code); closeSheet(); };
  if (u) u.onclick = function () { Store.unmarkLocal(id, day); closeSheet(); renderStudents(); renderCounter(); renderReports(); };
  if (st) st.onclick = function () {
    var next = s.active === false;
    Store.updateStudent(id, { active: next });
    Store.Sync.pushStudent({ id: id, active: next });
    closeSheet(); renderStudents(); renderCounter();
  };
  el('ovClose').onclick = closeSheet;
}

function renameStudent(id) { editStudent(id, 'name'); }
function recodeStudent(id) { editStudent(id, 'code'); }

/* one place for a student's name and code */
function editStudentBoth(id) { editStudent(id, 'both'); }

function editStudent(id, field) {
  var s = Store.byId(id);
  if (!s) return;
  if (field === 'both') return editStudentForm(id);
  var isCode = field === 'code';
  openSheet(
    '<h3>' + (isCode ? 'تغيير الكود' : 'تغيير الاسم') + '</h3>' +
    '<p class="muted small">' + esc(s.name) + ' · ' + esc(s.code) + '</p>' +
    '<label>' + (isCode ? 'الكود الجديد (الكارت والـQR هيبقوا بالكود ده)' : 'الاسم الجديد') + '</label>' +
    '<input id="ovField" value="' + esc(isCode ? s.code : s.name) + '"' + (isCode ? ' dir="ltr" autocapitalize="characters" spellcheck="false"' : '') + '>' +
    (isCode ? '<p class="muted small">حضور الطالب القديم بيفضل معاه - الكود مجرد ملصق على الكارت.</p>' : '') +
    '<div class="row"><button class="btn primary" id="ovSave">حفظ</button>' +
    '<button class="btn ghost" id="ovCancel">إلغاء</button></div>' +
    (isCode ? '<div class="row"><button class="btn ghost" id="ovGen">كود عشوائي جديد</button></div>' : '')
  );
  var f = el('ovField');
  f.focus();
  if (isCode) { try { f.setSelectionRange(0, f.value.length); } catch (e) {} }
  var gen = el('ovGen');
  if (gen) gen.onclick = function () { f.value = Store.newCode(); f.focus(); };
  el('ovCancel').onclick = closeSheet;
  el('ovSave').onclick = function () {
    var v = f.value.trim();
    if (!v) { toast('اكتب حاجة الأول'); return; }
    if (isCode) {
      var code = Store.normCode(v);
      if (code === s.code) { closeSheet(); return; }
      var old = s.code;
      var r = Store.updateStudent(id, { code: code });
      if (!r.ok) { toast(r.error); return; }
      closeSheet(); renderStudents();
      toast('الكود اتغير - اطبع كارت جديد من "كروت QR"');
      Store.Sync.pushStudent({ id: id, code: s.code }).then(function (res) {
        if (res && res.ok === false) {
          Store.updateStudent(id, { code: old });
          Store.Sync.pushStudent({ id: id, code: old });
          renderStudents();
          toast('قاعدة البيانات رفضت الكود ده: ' + res.error);
        }
      });
    } else {
      var rr = Store.updateStudent(id, { name: v });
      if (!rr.ok) { toast(rr.error); return; }
      Store.Sync.pushStudent({ id: id, name: s.name });
      closeSheet(); renderStudents();
      toast('الاسم اتغير');
    }
  };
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
  var present = active.filter(function (s) { return map[s.id]; });
  var absent = active.filter(function (s) { return !map[s.id]; });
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
    var rec = map[s.id];
    var chip = rec ? '<span class="chip on">' + esc(rec.t || '') + '</span>' : '<span class="chip off">غايب</span>';
    return '<div class="item" data-id="' + esc(s.id) + '">' +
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
    var rec = map[s.id];
    lines.push([day, s.code, s.name, rec ? 'حاضر' : 'غايب', rec ? (rec.t || '') : '', rec ? (rec.by || '') : ''].join(','));
  });
  return lines.join('\n');
}

function cardReport() {
  var active = sortedStudents().filter(function (s) { return s.active !== false; });
  var days = Object.keys(Store.att).sort();
  var body = active.map(function (s) {
    var n = Store.historyFor(s.id).length;
    return '<div class="item"><div class="who"><div class="nm">' + esc(s.name) + '</div><div class="cd">' + esc(s.code) + '</div></div><span class="chip ' + (n ? 'on' : 'off') + '">' + n + ' يوم</span></div>';
  }).join('');
  openSheet('<h3>حضور كل طالب</h3><p class="muted small">عدد الأيام المسجلة: ' + days.length + '</p><div class="list">' + body + '</div>' +
    '<div class="row"><button class="btn ghost" id="ovClose2">إغلاق</button></div>');
  el('ovClose2').onclick = closeSheet;
}

/* ---------- settings ---------- */
function renderSettings() {
  var acct = el('acctState');
  if (acct) acct.textContent = Store.Auth.signedIn() ? ('مسجّل دخول: ' + (Store.Auth.email() || '—')) : 'مش مسجّل دخول';
  var so = el('signOutBtn');
  if (so && !so.__wired) {
    so.__wired = true;
    so.onclick = function () {
      if (!confirm('تسجيل الخروج؟ الحضور المحفوظ على الموبايل مش هيتمسح.')) return;
      Store.Auth.signOut();
      location.reload();
    };
  }
  el('staffName').value = Store.cfg.staff || '';
  el('sheetUrl').value = Store.cfg.kind === 'sb' ? (Store.cfg.sbUrl || '') : (Store.cfg.url || '');
  el('sheetPass').value = Store.cfg.kind === 'sb' ? (Store.cfg.sbKey || '') : (Store.cfg.pass || '');
  var kindSel = el('storeKind');
  if (kindSel) kindSel.value = Store.cfg.kind || 'none';
  var state = el('connState');
  state.textContent = Store.remoteReady()
    ? 'متوصل — الحضور بيتبعت لقاعدة البيانات وكل الأجهزة بتشوفه.'
    : 'مش متوصل — الحضور بيتسجل على الموبايل ده لوحده.';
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
  if (!Store.cfg.kind) { toast('اتحفظ من غير قاعدة بيانات'); renderSettings(); renderBanner(); return; }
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

/* ---------- card designer ---------- */
var tpl = CardTemplate.load();

function renderDesigner() {
  var editor = el('tplEditor');
  var state = el('tplState');
  if (!(tpl.mode === 'image' || tpl.mode === 'design') || !tpl.image) {
    editor.classList.add('hidden');
    state.textContent = 'التصميم الافتراضي (دهبي وبني). تقدر ترفع تصميم كارت من عندك ويتركب عليه الاسم والـQR.';
    return;
  }
  editor.classList.remove('hidden');
  state.textContent = 'التصميم بتاعك مستخدم — الاسم والـQR هيتطبعوا عليه.';
  var stage = el('tplStage');
  stage.innerHTML = '';
  var sample = Store.activeStudents()[0] || { name: 'اسم الطالب', code: 'TH-ABC123' };
  var card = CardTemplate.cardEl(sample, tpl);
  var cardWpx = tpl.cardW * (96 / 25.4);
  var stageW = stage.clientWidth || 280;
  var scale = stageW / cardWpx;
  var cardHpx = cardWpx * (tpl.aspect || 1.45);
  stage.style.height = Math.round(cardHpx * scale) + 'px';
  card.style.position = 'absolute';
  card.style.left = '0';
  card.style.top = '0';
  card.style.transformOrigin = 'top left';
  card.style.transform = 'scale(' + scale + ')';
  stage.appendChild(card);

  function mkBox(cls, x, y, wPct, hPct, label) {
    var d = document.createElement('div');
    d.className = 'box ' + cls;
    d.style.left = x + '%';
    d.style.top = y + '%';
    d.style.width = wPct + '%';
    d.style.height = hPct + '%';
    d.style.transform = 'translate(-50%,-50%)';
    d.setAttribute('data-label', label);
    stage.appendChild(d);
    return d;
  }
  var qrPct = tpl.qr.size;
  if (tpl.name.align !== 'right') mkBox('name', tpl.name.x, tpl.name.y, tpl.name.w || 86, 11, 'name');
  mkBox('qr', tpl.qr.x, tpl.qr.y, qrPct, qrPct * (cardWpx / cardHpx), 'qr');

  el('tplQrSize').value = tpl.qr.size;
  el('tplNameSize').value = tpl.name.size;
  el('tplPerRow').value = String(tpl.perRow || 3);

  // drag
  var drag = null;
  stage.onpointerdown = function (e) {
    var box = e.target.closest ? e.target.closest('.box') : null;
    if (!box) return;
    e.preventDefault();
    drag = box;
    box.classList.add('act');
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
  };
  stage.onpointermove = function (e) {
    if (!drag) return;
    var r = stage.getBoundingClientRect();
    var x = Math.max(2, Math.min(98, ((e.clientX - r.left) / r.width) * 100));
    var y = Math.max(2, Math.min(98, ((e.clientY - r.top) / r.height) * 100));
    drag.style.left = x + '%';
    drag.style.top = y + '%';
    if (drag.getAttribute('data-label') === 'name') { tpl.name.x = x; tpl.name.y = y; }
    else { tpl.qr.x = x; tpl.qr.y = y; }
  };
  stage.onpointerup = function () {
    if (!drag) return;
    drag.classList.remove('act');
    drag = null;
    CardTemplate.save(tpl);
    renderDesigner();
  };
}

function handleTemplateFile(file) {
  if (!file) return;
  var img = new Image();
  img.onload = function () {
    var maxSide = 1200;
    var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    var c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    var isPng = /png/i.test(file.type || '');
    var url = c.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.9);
    if (url.length > 2500000) { toast('الصورة كبيرة — جرّب صورة أصغر'); return; }
    tpl.mode = 'image';
    tpl.image = url;
    tpl.aspect = +(c.height / c.width).toFixed(3);
    CardTemplate.save(tpl);
    renderDesigner();
    toast('التصميم اتحفظ — ظبط مكان الاسم والـQR');
  };
  img.onerror = function () { toast('مش قادر أقرا الصورة'); };
  img.src = URL.createObjectURL(file);
}

/* ---------- edit a student's name and code in one form ---------- */
function editStudentForm(id) {
  var s = Store.byId(id);
  if (!s) return;
  openSheet(
    '<h3>تعديل بيانات الطالب</h3>' +
    '<label>الاسم</label>' +
    '<input id="edName" value="' + esc(s.name) + '">' +
    '<label>الكود (اللي على الكارت والـQR)</label>' +
    '<input id="edCode" dir="ltr" autocapitalize="characters" spellcheck="false" value="' + esc(s.code) + '">' +
    '<p class="muted small">الكود مجرد ملصق: لو غيّرته، الحضور القديم بيفضل مع الطالب. الكارت القديم بيبقى مش شغال، فاطبع كارت جديد.</p>' +
    '<div class="row"><button class="btn primary" id="edSave">حفظ</button>' +
    '<button class="btn ghost" id="edGen">كود عشوائي</button>' +
    '<button class="btn ghost" id="edCancel">إلغاء</button></div>'
  );
  var nameEl = el('edName'), codeEl = el('edCode');
  el('edGen').onclick = function () { codeEl.value = Store.newCode(); };
  el('edCancel').onclick = closeSheet;
  el('edSave').onclick = function () {
    var name = nameEl.value.trim();
    var code = Store.normCode(codeEl.value.trim());
    if (!name) { toast('الاسم فاضي'); return; }
    if (!code) { toast('الكود فاضي'); return; }
    var changedCode = code !== s.code;
    var r = Store.updateStudent(id, { name: name, code: code });
    if (!r.ok) { toast(r.error); return; }
    closeSheet();
    renderStudents(); renderCounter(); renderReports();
    toast(changedCode ? 'اتحفظ - اطبع كارت جديد بالكود الجديد' : 'اتحفظ');
    Store.Sync.pushStudent({ id: id, name: name, code: code }).then(function (res) {
      if (res && res.ok === false) toast('مش قادر أرفع التعديل: ' + (res.error || ''));
    });
  };
}

/* ---------- delete a student for real, saying what goes with them ---------- */
async function askDelete(id) {
  var s = Store.byId(id);
  if (!s) return;
  openSheet('<h3>مسح الطالب</h3><p class="muted small">بنجهّز الأرقام…</p>');
  var counts = { attendance: 0, grades: 0, subjects: 0 };
  var localAtt = Store.historyFor(id).length;
  try {
    var a = Store.Sync.adapter();
    var r = await a.rest('rpc/student_dependents', { method: 'POST', body: { p_id: id } });
    if (r) counts = r;
  } catch (e) {
    openSheet('<h3>مسح الطالب</h3><p class="muted">مش قادر أقرا اللي هيتأثر: ' + esc(e.message) + '</p>' +
      '<div class="row"><button class="btn ghost" id="delCancel">إلغاء</button></div>');
    el('delCancel').onclick = closeSheet;
    return;
  }
  var attN = Math.max(counts.attendance || 0, localAtt);
  var gradeN = counts.grades || 0;
  openSheet(
    '<h3>مسح ' + esc(s.name) + ' نهائي؟</h3>' +
    '<p>ده مش وقف من القايمة، ده مسح. هيمشي مع الطالب:</p>' +
    '<ul style="margin:8px 0 12px;padding-inline-start:18px">' +
    '<li><b>' + attN + '</b> سجل حضور</li>' +
    '<li><b>' + gradeN + '</b> درجة' + (counts.subjects ? ' في ' + counts.subjects + ' مادة' : '') + '</li>' +
    '</ul>' +
    '<p class="muted small">مش هينفع نرجّعهم. لو عايز تسجله موجود في القايمة بس مش بيسجل، استخدم "وقّفه" بدل المسح.</p>' +
    '<div class="row"><button class="btn danger" id="delGo">امسح نهائي</button>' +
    '<button class="btn ghost" id="delCancel">إلغاء</button></div>'
  );
  el('delCancel').onclick = closeSheet;
  el('delGo').onclick = async function () {
    var btn = el('delGo');
    btn.disabled = true;
    btn.textContent = 'بيمسح…';
    try {
      var a2 = Store.Sync.adapter();
      var res = await a2.rest('rpc/delete_student', { method: 'POST', body: { p_id: id } });
      Store.hardDeleteLocal(id);
      closeSheet();
      renderStudents(); renderCounter(); renderReports();
      toast('اتمسح' + (res ? ' (' + (res.attendance || 0) + ' حضور، ' + (res.grades || 0) + ' درجة)' : ''));
    } catch (e) {
      var msg = e.message || '';
      if (/not allowed/i.test(msg)) msg = 'مش مسموح لك تمسح طالب';
      toast('مش قادر: ' + msg);
      btn.disabled = false;
      btn.textContent = 'امسح نهائي';
    }
  };
}

/* ---------- init ---------- */
var appInited = false;

function showGate(msg) {
  var g = el('gate');
  if (!g) return;
  g.classList.remove('hidden');
  el('gateErr').textContent = msg || '';
  el('gateEmail').value = Store.Auth.email() || el('gateEmail').value || '';
  if (!el('gateEmail').value) setTimeout(function () { try { el('gateEmail').focus(); } catch (e) {} }, 150);
}
function hideGate() { var g = el('gate'); if (g) g.classList.add('hidden'); }

async function doSignIn() {
  var b = el('gateBtn'), err = el('gateErr');
  var email = el('gateEmail').value.trim(), pass = el('gatePass').value;
  if (!email || !pass) { err.textContent = 'اكتب الإيميل وكلمة السر'; return; }
  b.disabled = true; b.textContent = 'بيدخل…'; err.textContent = '';
  try {
    await Store.Auth.signIn(email, pass);
    el('gatePass').value = '';
    hideGate();
    init();
    toast('أهلاً');
  } catch (e) {
    err.textContent = e.message || 'مش قادر أدخل';
  } finally {
    b.disabled = false; b.textContent = 'دخول';
  }
}

/* the tab bar can wrap to two rows on a phone; the page must always clear it */
function fitTabbar() {
  var t = document.querySelector('.tabbar');
  if (!t) return;
  var h = t.offsetHeight || 74;
  document.body.style.paddingBottom = (h + 16) + 'px';
}

/* ---------- roles: admin runs the centre, lecturer only enters marks ---------- */
function applyRole() {
  var admin = School.isAdmin();
  document.body.classList.toggle('role-lecturer', !admin);
  var tabFor = function (name) {
    return document.querySelector('.tab[data-go="' + name + '"]');
  };
  var show = function (name, on) {
    var t = tabFor(name);
    if (t) t.classList.toggle('hidden', !on);
  };
  show('scan', School.can('attendance'));
  show('reports', School.can('attendance'));
  show('students', admin || School.can('students'));
  show('final', admin);
  show('staff', admin);
  show('subjects', true);
  var newBtn = el('newSubjectBtn');
  if (newBtn) newBtn.parentNode.parentNode.style.display = admin ? '' : 'none';
  if (!admin) {
    // a lecturer lands on their subjects, not on a scanner they may not use
    go('subjects');
  } else if (!School.can('attendance')) {
    go('subjects');
  }
  fitTabbar();
}

function wireSchool() {
  var back = el('gradesBack');
  if (back) back.onclick = function () { go('subjects'); };
  var ns = el('newSubjectBtn');
  if (ns) ns.onclick = function () { SchoolUI.openNewSubject(); };
  var nl = el('newLecturerBtn');
  if (nl) nl.onclick = function () { SchoolUI.openNewLecturer(); };
  var st = el('gradesSettingsBtn');
  if (st) st.onclick = function () { SchoolUI.openSettings(); };
  var fl = el('finalLoad');
  if (fl) fl.onclick = function () { SchoolUI.renderFinal(); };
  var yb = el('yearBtn');
  if (yb) yb.onclick = function () { SchoolUI.renderYear(); };
  var ft = el('finalTerm');
  if (ft && !ft.value) ft.value = SchoolUI.currentTerm();
}

async function init() {
  CardTemplate.injectCSS(document);
  Store.Auth.onExpire = function () { showGate('انتهت الجلسة — سجّل دخول تاني'); };
  if (el('gateBtn') && !el('gateBtn').__wired) {
    el('gateBtn').__wired = true;
    el('gateBtn').onclick = doSignIn;
    el('gatePass').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSignIn(); });
    el('gateEmail').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSignIn(); });
  }
  // nothing with names or attendance renders until there is a session
  if (!Store.Auth.signedIn()) { showGate(); return; }
  hideGate();
  if (appInited) { renderBanner(); renderCounter(); return; }
  appInited = true;
  try { await School.load(); await School.loadActiveTerm(); } catch (e) { School.role = 'lecturer'; }
  applyRole();
  renderTop();
  renderBanner();
  renderCounter();
  renderStudents();
  renderReports();
  renderSettings();
  renderDesigner();
  wireSchool();
  fitTabbar();
  window.addEventListener('resize', fitTabbar);
  el('appVer').textContent = 'نسخة 2.0 · البيانات محفوظة على الموبايل' + (Store.remoteReady() ? ' + قاعدة البيانات' : '');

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

  el('photoBtn').onclick = function () { el('photoInput').click(); };
  el('photoInput').onchange = function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    var img = new Image();
    img.onload = function () {
      var text = decodeImage(img);
      if (text) { onScan(text); return; }
      showResult('bad', 'مفيش QR واضح في الصورة', 'جرّب صورة أقرب وأوضح، أو اكتب الكود تحت.');
    };
    img.onerror = function () { showResult('bad', 'مش قادر أقرا الصورة', 'جرّب صورة تانية.'); };
    img.src = URL.createObjectURL(f);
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
      var rec = Store.recOf(day, s.id);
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

  // order and filter are his choice and stay put while he works
  var sortSel = el('stSort'), filterSel = el('stFilter');
  if (sortSel) {
    sortSel.value = Store.sortMode();
    sortSel.onchange = function () { Store.setSortMode(sortSel.value); renderStudents(); };
  }
  if (filterSel) {
    filterSel.value = stFilter;
    filterSel.onchange = function () { stFilter = filterSel.value; renderStudents(); };
  }

  el('addOneBtn').onclick = function () {
    el('addOneBox').classList.toggle('hidden');
    el('addManyBox').classList.add('hidden');
    el('newName').focus();
  };
  el('cancelOneBtn').onclick = function () { el('addOneBox').classList.add('hidden'); };
  el('saveOneBtn').onclick = function () {
    var name = el('newName').value.trim();
    if (!name) { toast('اكتب الاسم'); return; }
    var code = Store.normCode(el('newCode').value.trim());
    if (code && Store.codeInUse(code)) { toast('الكود ده مستخدم'); return; }
    var added = Store.addStudents([{ name: name, code: code || '' }]);
    Store.Sync.pushStudents(added);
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

  var slb = el('studentLinkBtn');
  if (slb) slb.onclick = function () { window.open('student.html', '_blank'); };

  el('printBtn').onclick = function () {
    // "كروت QR" always prints everyone: clear any leftover set first
    printSel = {}; saveSel();
    window.open('print.html', '_blank');
  };

  el('pickBtn').onclick = function () { loadSel(); setSelMode(true); };
  el('selCancelBtn').onclick = function () { setSelMode(false); };
  el('selNoneBtn').onclick = function () { printSel = {}; saveSel(); renderStudents(); };
  el('selAllBtn').onclick = function () {
    var q = stQuery.trim().toLowerCase();
    var shown = sortedStudents().filter(function (s) {
      if (s.active === false) return false;
      if (!q) return true;
      return (s.name || '').toLowerCase().indexOf(q) >= 0 || (s.code || '').toLowerCase().indexOf(q) >= 0;
    });
    shown.forEach(function (s) { printSel[s.id] = true; });
    saveSel(); renderStudents();
  };
  el('selPrintBtn').onclick = function () {
    var ids = Object.keys(printSel).filter(function (id) { return !!Store.byId(id); });
    if (!ids.length) { toast('اختار طالب واحد على الأقل'); return; }
    printSel = {}; ids.forEach(function (id) { printSel[id] = true; }); saveSel();
    window.open('print.html', '_blank');
  };

  el('studentsList').addEventListener('click', function (e) {
    if (selMode) {
      var sel = e.target.closest('[data-sel]');
      if (!sel) return;
      var sid = sel.getAttribute('data-sel');
      if (printSel[sid]) delete printSel[sid]; else printSel[sid] = true;
      saveSel(); renderStudents();
      return;
    }
    var row = e.target.closest('.item[data-id]');
    if (!row) return;
    studentMenu(row.getAttribute('data-id'));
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
    if (!Store.remoteReady()) { toast('مفيش قاعدة بيانات متوصلة'); return; }
    toast('بسحب…');
    var ok = await Store.Sync.pull();
    toast(ok ? 'تم السحب' : ('فشل: ' + (Store.cfg.lastError || '')));
    renderCounter(); renderStudents(); renderReports(); renderSettings();
  };
  el('exportBtn').onclick = function () {
    downloadFile('نسخة-حضور-' + Store.dISO() + '.json', JSON.stringify(Store.exportAll(), null, 1), 'application/json');
    toast('اتنزلت النسخة');
  };
  el('wipeBtn').onclick = function () {
    if (!confirm('هيتمسح كل الطلاب والحضور من الموبايل ده. متأكد؟')) return;
    Store.wipe();
    renderStudents(); renderCounter(); renderReports(); toast('اتمسح');
  };

  /* card designer controls */
  el('tplUploadBtn').onclick = function () { el('tplFile').click(); };
  el('tplFile').onchange = function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = '';
    handleTemplateFile(f);
  };
  el('tplResetBtn').onclick = function () {
    if (!confirm('هيرجع التصميم الافتراضي ويتمسح التصميم اللي رفعته من الموبايل ده.')) return;
    tpl = CardTemplate.reset();
    renderDesigner();
    toast('رجع التصميم الافتراضي');
  };
  el('tplQrSize').oninput = function () {
    tpl.qr.size = +this.value;
    CardTemplate.save(tpl);
    renderDesigner();
  };
  el('tplNameSize').oninput = function () {
    tpl.name.size = +this.value;
    CardTemplate.save(tpl);
    renderDesigner();
  };
  el('tplPerRow').onchange = function () {
    tpl.perRow = +this.value;
    CardTemplate.save(tpl);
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
      toast('مفيش قاعدة بيانات متوصلة — الحضور محفوظ على الموبايل');
    }
    b.classList.remove('spin');
    renderCounter(); renderStudents(); renderReports(); renderBanner();
  };

  // install prompt (Android/Chrome gives us the event; iOS needs the Share menu)
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferred = e;
  });
  el('installBtn').onclick = async function () {
    if (deferred) { deferred.prompt(); deferred = null; return; }
    var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    toast(ios ? 'من سفاري: زر المشاركة ⤴ ← "إضافة إلى الشاشة الرئيسية"' : 'من قايمة المتصفح: "إضافة إلى الشاشة الرئيسية"');
  };

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stopCam();
  });
  window.addEventListener('online', function () { Store.Sync.flush(); renderBanner(); });
  setInterval(function () {
    if (el('scan') && !el('scan').classList.contains('hidden')) renderBanner();
  }, 20000);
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
