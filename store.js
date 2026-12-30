/* =====================================================================
   store.js — storage boundary for the attendance app.

   Everything that touches persistence lives here. The UI (app.js) only
   talks to `Store` and `Sync`, so swapping the backend is one adapter.

   Layers:
     1. Local cache (localStorage): always on, works with no network.
     2. Remote adapter (optional): 'apps' = Google Apps Script + Sheet,
        'sb' = Supabase (Postgres REST). Add another by writing an object
        with the same methods and registering it in ADAPTERS.

   Identity: every student has a permanent `id` (uuid). The QR `code` is
   just a label the centre can edit at any time; attendance rows point at
   the id, so changing a code never moves or loses a student's history.
   ===================================================================== */
'use strict';

var Store = (function () {

  var TZ = 'Africa/Cairo';
  var K = {
    cfg: 'hudoor.cfg.v1',
    st: 'hudoor.students.v2',
    at: 'hudoor.att.v2',
    q: 'hudoor.queue.v2',
    st1: 'hudoor.students.v1',
    at1: 'hudoor.att.v1',
    q1: 'hudoor.queue.v1',
    auth: 'hudoor.auth.v1',
    blocked: 'hudoor.blocked.v1'
  };
  var ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  /* ---------- ids ---------- */
  function uuid() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}
    var b = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [];
    for (var j = 0; j < 16; j++) h.push((b[j] + 0x100).toString(16).slice(1));
    return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') +
      '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join('');
  }

  /* ---------- dates (always the centre's timezone, never the phone's) ---------- */
  function dISO(d) {
    d = d || new Date();
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }
  function hm(d) {
    d = d || new Date();
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }
  function hmFromStamp(stamp) {
    var d = new Date(stamp);
    if (isNaN(d.getTime())) return String(stamp).slice(11, 16);
    return hm(d);
  }

  /* ---------- codes ---------- */
  function newCode() {
    var out = '', buf = new Uint8Array(6);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (var i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < buf.length; j++) out += ALPHA[buf[j] % ALPHA.length];
    return 'TH-' + out;
  }
  function normCode(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    var u = s.match(/[?&#](?:s|c|code)=([A-Za-z0-9\-_]+)/);
    if (u) s = u[1];
    s = s.toUpperCase().replace(/\s+/g, '');
    var m = s.match(/TH-?([0-9A-Z]{6})/);
    if (m) return 'TH-' + m[1];
    if (/^[0-9A-Z]{6}$/.test(s)) return 'TH-' + s;
    return s;
  }

  /* ---------- state ---------- */
  var cfg = Object.assign({
    kind: 'none',        // 'none' | 'apps' | 'sb'
    url: '',             // apps script web app url
    pass: '',            // apps script passcode
    sbUrl: '',           // supabase project url
    sbKey: '',           // supabase anon key
    staff: '',
    lastPull: 0,
    lastError: ''
  }, lsGet(K.cfg, {}));

  // build-time defaults from config.js (so a fresh install is already connected)
  try {
    var AC = window.APP_CONFIG || {};
    if (AC.supabaseUrl && AC.supabaseKey) {
      if (!cfg.sbUrl) cfg.sbUrl = AC.supabaseUrl;
      if (!cfg.sbKey) cfg.sbKey = AC.supabaseKey;
      if (!cfg.kind || cfg.kind === 'none') cfg.kind = 'sb';
    }
    if (AC.staff && !cfg.staff) cfg.staff = AC.staff;
  } catch (e) {}

  /* ---------- staff session (Supabase Auth) ----------------------------
     The database refuses everything without a session, so this is the gate:
     no token, no rows. The token is kept on the device so the app still
     opens and records with no network; it is refreshed when the net returns.
     ------------------------------------------------------------------- */
  var session = lsGet(K.auth, null);   // {access_token, refresh_token, expires_at, email}

  function authSave(j) {
    session = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || (session && session.refresh_token) || '',
      expires_at: Date.now() + Math.max(60, (j.expires_in || 3600) - 60) * 1000,
      email: (j.user && j.user.email) || (session && session.email) || ''
    };
    lsSet(K.auth, session);
    return session;
  }

  var Auth = {
    session: function () { return session; },
    email: function () { return (session && session.email) || ''; },
    signedIn: function () { return !!(session && session.access_token); },
    userId: function () {
      try {
        var part = String(session.access_token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        while (part.length % 4) part += '=';
        var payload = JSON.parse(atob(part));
        return payload.sub || '';
      } catch (e) { return ''; }
    },
    tokenFresh: function () { return !!(session && session.access_token && Date.now() < session.expires_at); },
    onExpire: null,

    signIn: async function (email, password) {
      if (!cfg.sbUrl || !cfg.sbKey) throw new Error('قاعدة البيانات مش متظبطة');
      var res = await fetch(cfg.sbUrl.replace(/\/+$/, '') + '/auth/v1/token?grant_type=password', {
        method: 'POST', cache: 'no-store',
        headers: { 'apikey': cfg.sbKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email || '').trim(), password: String(password || '') })
      });
      var j = null;
      try { j = await res.json(); } catch (e) {}
      if (!res.ok || !j || !j.access_token) {
        var msg = (j && (j.error_description || j.msg || j.error)) || '';
        if (/invalid/i.test(msg) || res.status === 400) throw new Error('الإيميل أو كلمة السر غلط');
        throw new Error(msg || ('مش قادر أدخل (' + res.status + ')'));
      }
      return authSave(j);
    },

    refresh: async function () {
      if (!session || !session.refresh_token) return false;
      try {
        var res = await fetch(cfg.sbUrl.replace(/\/+$/, '') + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST', cache: 'no-store',
          headers: { 'apikey': cfg.sbKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: session.refresh_token })
        });
        var j = null;
        try { j = await res.json(); } catch (e) {}
        if (!res.ok || !j || !j.access_token) {
          if (res.status === 400 || res.status === 401) {
            var keepEmail = session.email;
            session = { email: keepEmail };          // token gone, email remembered for the form
            lsSet(K.auth, session);
            if (Auth.onExpire) try { Auth.onExpire(); } catch (e) {}
          }
          return false;
        }
        authSave(j);
        return true;
      } catch (e) { return false; }
    },

    signOut: function () {
      session = null;
      try { localStorage.removeItem(K.auth); } catch (e) {}
    }
  };

  var students = lsGet(K.st, null);   // [{id, code, name, active}]
  var att = lsGet(K.at, null);        // {day: {studentId: {t, by, pending}}}
  var queue = lsGet(K.q, null);       // [{day, studentId, code, by}]
  var blocked = lsGet(K.blocked, null) || [];   // records for students that were deleted

  /* ---- migrate a v1 cache (students keyed by code) the first time ---- */
  function migrateV1() {
    var oldSt = lsGet(K.st1, []), oldAtt = lsGet(K.at1, {}), oldQ = lsGet(K.q1, []);
    if (!oldSt.length && !Object.keys(oldAtt).length) return;
    var byCode = {};
    students = (oldSt || []).map(function (s) {
      var row = { id: uuid(), code: normCode(s.code), name: s.name, active: s.active !== false };
      byCode[row.code] = row.id;
      return row;
    });
    att = {};
    Object.keys(oldAtt || {}).forEach(function (d) {
      att[d] = {};
      Object.keys(oldAtt[d]).forEach(function (code) {
        var id = byCode[normCode(code)];
        if (id) att[d][id] = { t: oldAtt[d][code].t, by: oldAtt[d][code].by || '' };
      });
    });
    queue = (oldQ || []).map(function (q) {
      var id = byCode[normCode(q.code)];
      return id ? { day: q.day, studentId: id, code: normCode(q.code), by: q.by || '' } : null;
    }).filter(Boolean);
    saveStudents(); saveAtt(); saveQueue();
    try {
      [K.st1, K.at1, K.q1].forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }

  if (!students || !att || !queue) {
    students = students || []; att = att || {}; queue = queue || [];
    migrateV1();
  }

  function saveCfg() { lsSet(K.cfg, cfg); }
  function saveStudents() { return lsSet(K.st, students); }
  function saveAtt() { return lsSet(K.at, att); }
  function saveQueue() { return lsSet(K.q, queue); }
  function saveBlocked() { return lsSet(K.blocked, blocked); }
  function saveAll() { saveCfg(); saveStudents(); saveAtt(); saveQueue(); }

  /* ---------- students ---------- */
  function byId(id) {
    for (var i = 0; i < students.length; i++) if (students[i].id === id) return students[i];
    return null;
  }
  function findStudent(code) {
    var raw = String(code == null ? '' : code);
    var pub = raw.toLowerCase().replace(/[\s\-]/g, '');
    if (pub.length >= 10) {
      for (var j = 0; j < students.length; j++) {
        if (students[j].public_code && String(students[j].public_code).toLowerCase() === pub) return students[j];
      }
      return null;
    }
    code = normCode(code);
    if (!code) return null;
    for (var i = 0; i < students.length; i++) if (students[i].code === code) return students[i];
    return null;
  }
  function codeInUse(code, exceptId) {
    code = normCode(code);
    var s = findStudent(code);
    return !!s && s.id !== exceptId;
  }
  function activeStudents() { return students.filter(function (s) { return s.active !== false; }); }

  function addStudents(list) {      // [{name, code?}]
    var added = [];
    list.forEach(function (it) {
      var name = String(it.name || '').trim();
      if (!name) return;
      var code = normCode(it.code || '') || newCode();
      while (codeInUse(code)) code = newCode();
      var row = { id: uuid(), code: code, name: name, active: true, pendingCreate: true };
      students.push(row);
      added.push(row);
    });
    if (added.length) saveStudents();
    return added;
  }

  function updateStudent(id, patch) {
    var s = byId(id);
    if (!s) return { ok: false, error: 'الطالب مش موجود' };
    if (patch.code !== undefined) {
      var code = normCode(patch.code);
      if (!code) return { ok: false, error: 'الكود فاضي' };
      if (codeInUse(code, id)) return { ok: false, error: 'الكود ده مستخدم عند طالب تاني' };
      s.code = code;
    }
    if (patch.name !== undefined) {
      var nm = String(patch.name).trim();
      if (!nm) return { ok: false, error: 'الاسم فاضي' };
      s.name = nm;
    }
    if (patch.active !== undefined) s.active = !!patch.active;
    saveStudents();
    return { ok: true, student: s };
  }

  function removeStudent(id) {
    var s = byId(id);
    if (!s) return;
    s.active = false;               // soft: history stays readable
    saveStudents();
  }

  /* ---------- attendance ---------- */
  function recOf(day, studentId) {
    var m = att[day];
    return m ? m[studentId] : null;
  }
  // only students who are still on the roster count: a leftover row for a
  // student the server no longer has must never inflate the number on screen
  /* ---------- ordering ----------
     Arabic sorts by what a reader expects, not by code point: أ إ آ ا sit
     together, ة and ه, ى and ي. Numbers sort as numbers, so 2 comes before 10.
     The same comparator drives the list, the reports and the printed cards. */
  var SORT_KEY = 'hudoor.sort.v1';
  var arColl = null;
  function collator() {
    if (!arColl) {
      try { arColl = new Intl.Collator('ar-EG', { sensitivity: 'base', numeric: true }); }
      catch (e) { arColl = null; }
    }
    return arColl;
  }
  function sortMode() {
    try { return localStorage.getItem(SORT_KEY) || 'name'; } catch (e) { return 'name'; }
  }
  function setSortMode(m) {
    try { localStorage.setItem(SORT_KEY, m === 'number' ? 'number' : 'name'); } catch (e) {}
  }
  function cmpName(a, b) {
    var c = collator();
    if (c) return c.compare(String(a.name || ''), String(b.name || ''));
    return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
  }
  function codeNum(v) {
    var digits = String(v == null ? '' : v).replace(/[^0-9]/g, '');
    if (!digits) return null;
    var n = parseInt(digits, 10);
    return isNaN(n) ? null : n;
  }
  function compareStudents(a, b) {
    if (sortMode() === 'number') {
      var na = codeNum(a.code), nb = codeNum(b.code);
      if (na !== null && nb !== null) return na === nb ? cmpName(a, b) : na - nb;
      if (na !== null) return -1;
      if (nb !== null) return 1;
      var c = collator();
      var r = c ? c.compare(String(a.code || ''), String(b.code || '')) : String(a.code || '').localeCompare(String(b.code || ''));
      return r || cmpName(a, b);
    }
    return cmpName(a, b);
  }
  function sortStudents(list) { return (list || []).slice().sort(compareStudents); }

  function presentCount(day) {
    var m = att[day] || {}, n = 0;
    for (var k in m) if (m.hasOwnProperty(k) && byId(k)) n++;
    return n;
  }
  function dayMap(day) { return att[day] || {}; }

  function historyFor(id) {
    return Object.keys(att).filter(function (d) { return att[d] && att[d][id]; }).sort().reverse();
  }

  function markLocal(rawCode, by) {
    var code = normCode(rawCode);
    var day = dISO();
    var st = findStudent(code);
    if (!st || st.active === false) return { status: 'unknown', code: code };
    var ex = recOf(day, st.id);
    if (ex) return { status: 'duplicate', student: st, at: ex.t };
    var t = hm();
    if (!att[day]) att[day] = {};
    att[day][st.id] = { t: t, by: by || cfg.staff || '', pending: remoteReady() ? 1 : 0 };
    var stored = saveAtt();                 // if this write fails the scan is NOT saved
    if (!stored) return { status: 'nostore', student: st, code: code };
    if (remoteReady()) {
      queue.push({ day: day, studentId: st.id, code: st.code, by: by || cfg.staff || '', ts: Date.now() });
      saveQueue();
      Sync.flush();
    }
    return { status: 'ok', student: st, at: t };
  }

  function unmarkLocal(studentId, day) {
    day = day || dISO();
    if (att[day] && att[day][studentId]) { delete att[day][studentId]; saveAtt(); }
    queue = queue.filter(function (q) { return !(q.day === day && q.studentId === studentId); });
    saveQueue();
    if (remoteReady()) Sync.remove(studentId, day);
  }

  /* ---------- remote adapters -------------------------------------------
     Contract (all async):
       configured()            -> bool
       ping()                  -> {ok, note}
       pull(days)              -> {students:[{id,code,name,active}],
                                   attendance:{day:{studentId:{t,by}}}}
       mark({studentId, code, by, day}) -> {status, day, at}
       addStudents([{code,name}]) -> {added:[{id,code,name,active}]}
       setStudent({id,code,name,active}) -> {ok}
       remove(studentId, day)  -> {ok}
     ---------------------------------------------------------------------- */

  var ADAPTERS = {};

  /* --- Google Apps Script web app + Google Sheet (kept as an alternative) --- */
  function jsonp(url, params) {
    return new Promise(function (resolve, reject) {
      var cb = 'hudoorCb' + Math.random().toString(36).slice(2);
      var qs = [];
      Object.keys(params).forEach(function (k) {
        if (params[k] === undefined || params[k] === null) return;
        qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
      });
      qs.push('callback=' + cb, '_=' + Date.now());
      var s = document.createElement('script');
      var timer = setTimeout(function () { done(); reject(new Error('انتهت المهلة')); }, 25000);
      function done() { clearTimeout(timer); try { delete window[cb]; } catch (e) { window[cb] = undefined; } if (s.parentNode) s.parentNode.removeChild(s); }
      window[cb] = function (data) {
        done();
        if (data && data.ok === false) reject(new Error(data.error || 'خطأ من الخادم'));
        else resolve(data || {});
      };
      s.onerror = function () { done(); reject(new Error('مش قادر أوصل')); };
      s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + qs.join('&');
      document.head.appendChild(s);
    });
  }

  ADAPTERS.apps = {
    configured: function () { return !!cfg.url; },
    call: async function (action, data) {
      var body = JSON.stringify(Object.assign({ action: action, pass: cfg.pass }, data || {}));
      try {
        var res = await fetch(cfg.url, {
          method: 'POST', cache: 'no-store', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var j = await res.json();
        if (j && j.ok === false) throw new Error(j.error || 'خطأ من الخادم');
        return j;
      } catch (e) {
        return await jsonp(cfg.url, Object.assign({ action: action, pass: cfg.pass }, data || {}));
      }
    },
    ping: async function () { return await this.call('ping', {}); },
    pull: async function (days) { return await this.call('bootstrap', { days: days || 90 }); },
    mark: async function (item) { return await this.call('mark', { id: item.studentId, code: item.code, by: item.by, day: item.day }); },
    addStudents: async function (list) { return await this.call('addStudents', { students: list }); },
    setStudent: async function (s) { return await this.call('setStudent', s); },
    remove: async function (id, day) { return await this.call('unmark', { id: id, day: day }); }
  };

  /* --- Supabase (PostgREST) --- */
  ADAPTERS.sb = {
    configured: function () { return !!(cfg.sbUrl && cfg.sbKey); },
    rest: async function (path, opts, retried) {
      opts = opts || {};
      var base = cfg.sbUrl.replace(/\/+$/, '');
      if (session && session.access_token && !Auth.tokenFresh()) await Auth.refresh();
      var headers = Object.assign({ 'apikey': cfg.sbKey }, opts.headers || {});
      if (session && session.access_token) headers['Authorization'] = 'Bearer ' + session.access_token;
      if (opts.body) headers['Content-Type'] = 'application/json';
      var res = await fetch(base + '/rest/v1/' + path, {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store'
      });
      var text = await res.text();
      var data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
      if (res.status === 401 && !retried && session && session.refresh_token) {
        if (await Auth.refresh()) return ADAPTERS.sb.rest(path, opts, true);
      }
      if (!res.ok) {
        var errCode = data && data.code;
        var msg = (data && (data.message || data.hint)) || ('HTTP ' + res.status);
        if (res.status === 401 || res.status === 403) msg = 'محتاج تسجيل دخول من جديد - اقفل التطبيق وافتحه وسجل دخول';
        else if (errCode === '23503') msg = 'الطالب مش متسجل في قاعدة البيانات';
        else if (errCode === '23505') msg = 'مسجل قبل كده';
        else if (errCode === '42501') msg = 'مش مسموح لك بالإجراء ده';
        else if (res.status >= 500) msg = 'الخادم مش بيرد دلوقتي';
        var err = new Error(msg);
        err.status = res.status;
        err.code = data && data.code;
        throw err;
      }
      return data;
    },
    ping: async function () {
      await this.rest('students?select=id&limit=1');
      return { ok: true, note: 'متصل' };
    },
    pull: async function (days) {
      var cutoff = new Date(Date.now() - (days || 90) * 864e5);
      var from = dISO(cutoff);
      var st = await this.rest('students?select=id,code,name,active,public_code&order=name.asc');
      // a lecturer account is not allowed to read attendance; that must not
      // stop the roster from loading
      var rows = [];
      try {
        rows = await this.rest('attendance?select=day,student_id,at,by_name&day=gte.' + from + '&order=day.desc&limit=20000');
      } catch (e) { rows = []; }
      var tombstones = [];
      try {
        tombstones = await this.rest('student_tombstones?select=id,code,name,deleted_at&order=deleted_at.desc&limit=5000');
      } catch (e) { tombstones = []; }
      // attendance deletions are global too, and they outlast the row they removed
      var attTomb = [];
      try {
        attTomb = await this.rest('attendance_tombstones?select=day,student_id&day=gte.' + from + '&limit=20000');
      } catch (e) { attTomb = []; }
      var out = {};
      (rows || []).forEach(function (r) {
        var d = String(r.day).slice(0, 10);
        if (!out[d]) out[d] = {};
        out[d][r.student_id] = { t: hmFromStamp(r.at), by: r.by_name || '' };
      });
      return {
        students: (st || []).map(function (s) { return { id: s.id, code: s.code, name: s.name, active: s.active !== false, public_code: s.public_code || '' }; }),
        attendance: out,
        tombstones: tombstones || [],
        attendanceTombstones: attTomb || []
      };
    },
    mark: async function (item) {
      var day = item.day || dISO();
      var res = await this.rest('attendance?on_conflict=day,student_id', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
        body: { day: day, student_id: item.studentId, code: item.code, by_name: item.by || cfg.staff || Auth.email() || '' }
      });
      if (res && res.length) {
        // a new scan is a new fact: clear the tombstone left by an earlier delete
        try {
          await this.rest('attendance_tombstones?day=eq.' + day + '&student_id=eq.' + item.studentId, { method: 'DELETE' });
        } catch (e) {}
        return { status: 'ok', day: day, at: hmFromStamp(res[0].at), code: item.code };
      }
      // already recorded (this device or another one)
      var have = await this.rest('attendance?select=at&day=eq.' + day + '&student_id=eq.' + item.studentId);
      return { status: 'duplicate', day: day, at: have && have.length ? hmFromStamp(have[0].at) : '', code: item.code };
    },
    addStudents: async function (list) {
      if (!list || !list.length) return { added: [] };
      var rows = await this.rest('students?on_conflict=code', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: list.map(function (s) { return { code: s.code, name: s.name, active: true }; })
      });
      return { added: (rows || []).map(function (r) { return { id: r.id, code: r.code, name: r.name, active: r.active !== false, public_code: r.public_code || '' }; }) };
    },
    upsertStudents: async function (list) {
      if (!list || !list.length) return { rows: [] };
      var body = list.map(function (s) {
        return { id: s.id, code: s.code, name: s.name, active: s.active !== false };
      });
      var rows = await this.rest('students?on_conflict=id', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: body
      });
      return { rows: (rows || []).map(function (r) {
        return { id: r.id, code: r.code, name: r.name, active: r.active !== false };
      }) };
    },
    setStudent: async function (s) {
      var body = {};
      if (s.code !== undefined) body.code = s.code;
      if (s.name !== undefined) body.name = s.name;
      if (s.active !== undefined) body.active = s.active !== false;
      await this.rest('students?id=eq.' + s.id, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: body
      });
      return { ok: true };
    },
    remove: async function (studentId, day) {
      await this.rest('rpc/unmark_attendance', {
        method: 'POST',
        body: { p_day: day, p_student: studentId, p_by: cfg.staff || Auth.email() || '' }
      });
      return { ok: true };
    }
  };

  function adapter() { return ADAPTERS[cfg.kind] && ADAPTERS[cfg.kind].configured() ? ADAPTERS[cfg.kind] : null; }
  function remoteReady() { return !!adapter(); }

  /* ---------- id reconciliation -------------------------------------------
     A student added while offline gets a local uuid; the database hands out
     its own when the row lands. Move the local history across so nothing is
     stranded on the temporary id.
     ------------------------------------------------------------------------ */
  function remapId(oldId, newId) {
    if (!oldId || !newId || oldId === newId) return;
    Object.keys(att).forEach(function (d) {
      if (att[d][oldId]) { att[d][newId] = att[d][oldId]; delete att[d][oldId]; }
    });
    queue.forEach(function (q) { if (q.studentId === oldId) q.studentId = newId; });
    var s = byId(oldId);
    if (s) s.id = newId;
    saveStudents(); saveAtt(); saveQueue();
  }

  function applyServerStudents(serverList) {
    // match by id only. Two different students can share a code (one typed by
    // hand on another device), and merging them by code used to move one
    // student's attendance onto the other.
    var byIdMap = {};
    students.forEach(function (s) { byIdMap[s.id] = s; });
    var serverIds = {};
    serverList.forEach(function (srv) {
      serverIds[srv.id] = 1;
      var local = byIdMap[srv.id];
      if (local) {
        local.code = normCode(srv.code);
        local.name = srv.name;
        local.active = srv.active !== false;
        if (srv.public_code) local.public_code = String(srv.public_code);
        delete local.pendingCreate;
      } else {
        students.push({ id: srv.id, code: normCode(srv.code), name: srv.name, active: srv.active !== false,
                        public_code: srv.public_code ? String(srv.public_code) : '' });
      }
    });
    // the server is the roster: keep only this device's own unsent students
    var seenIds = {};
    students = students.filter(function (s) {
      if (seenIds[s.id]) return false;
      seenIds[s.id] = 1;
      return !!serverIds[s.id] || !!s.pendingCreate;
    });
    saveStudents();
  }

  var serverSeen = {};

  /* ---------- sync ---------- */
  var Sync = {
    busy: false,
    lastResult: '',
    lastTryAt: 0,
    lastFailAt: 0,
    failCount: 0,
    adapter: adapter,
    ready: remoteReady,

    async ping() {
      var a = adapter();
      if (!a) return { ok: false, note: 'مفيش رابط محفوظ' };
      try { return await a.ping(); }
      catch (e) { return { ok: false, note: e.message || String(e) }; }
    },

    async pull() {
      var a = adapter();
      if (!a) return false;
      try {
        var data = await a.pull(90);
        // tombstones first: a deleted student is gone everywhere, for good
        if (Array.isArray(data.tombstones) && data.tombstones.length) {
          var dead = {};
          data.tombstones.forEach(function (t) { dead[t.id] = t; });
          var dropped = 0;
          students.forEach(function (st) { if (dead[st.id]) dropped++; });
          students = students.filter(function (st) { return !dead[st.id]; });
          Object.keys(att).forEach(function (d) {
            Object.keys(att[d]).forEach(function (id) { if (dead[id]) delete att[d][id]; });
          });
          var kept = [];
          queue.forEach(function (q) {
            if (dead[q.studentId]) {
              q.reason = 'الطالب ده اتمسح';
              blocked.push(q);
            } else kept.push(q);
          });
          queue = kept;
          if (dropped || blocked.length) { saveStudents(); saveAtt(); saveQueue(); saveBlocked(); }
        }
        if (Array.isArray(data.students)) {
          serverSeen = {};
          data.students.forEach(function (s) { serverSeen[s.id] = 1; });
          applyServerStudents(data.students);
        }
        if (Array.isArray(data.attendanceTombstones) && data.attendanceTombstones.length) {
          data.attendanceTombstones.forEach(function (t) {
            var td = String(t.day).slice(0, 10);
            var rec = att[td] && att[td][t.student_id];
            if (rec && !rec.pending) delete att[td][t.student_id];
            if (att[td] && !Object.keys(att[td]).length) delete att[td];
          });
          saveAtt();
        }
        if (data.attendance) {
          Object.keys(data.attendance).forEach(function (d) {
            if (!att[d]) att[d] = {};
            var map = data.attendance[d];
            Object.keys(map).forEach(function (id) {
              var local = att[d][id];
              if (local && local.pending) return;   // local scan still waiting to be sent
              att[d][id] = { t: map[id].t, by: map[id].by || '' };
            });
            Object.keys(att[d]).forEach(function (id) {
              if (att[d][id] && att[d][id].pending) return;
              if (!map[id]) delete att[d][id];
            });
          });
          // a day the server has no rows for at all: everything local on that
          // day is stale unless it is still queued, so drop it too
          Object.keys(att).forEach(function (d) {
            if (data.attendance[d]) return;
            Object.keys(att[d]).forEach(function (id) {
              if (att[d][id] && att[d][id].pending) return;
              delete att[d][id];
            });
            if (!Object.keys(att[d]).length) delete att[d];
          });
          saveAtt();
        }
        await Sync.ensureStudents();
        // no re-queueing of local rows the server does not have: the server is
        // the record. Unsent scans live in the queue, not in this cache.
        cfg.lastPull = Date.now();
        cfg.lastError = '';
        saveCfg();
        return true;
      } catch (e) {
        cfg.lastError = e.message || String(e);
        saveCfg();
        return false;
      }
    },

    /* A student that exists on this phone but not on the server would make
       every attendance write for them fail the foreign key. Put the roster
       back first, keeping the same ids so local history stays attached.
       One at a time: a bad row must not take the whole batch down with it. */
    async ensureStudents() {
      var a = adapter();
      if (!a || !a.upsertStudents) return 0;
      var seen = {}, todo = [];
      students.forEach(function (s) {
        if (serverSeen[s.id] || seen[s.id]) return;
        if (!s.pendingCreate) return;   // not ours to create: the server deleted it
        seen[s.id] = 1;
        todo.push(s);
      });
      var done = 0, lastErr = '';
      for (var i = 0; i < todo.length; i++) {
        var st = todo[i];
        try {
          await a.upsertStudents([{ id: st.id, code: st.code, name: st.name, active: st.active !== false }]);
          serverSeen[st.id] = 1;
          delete st.pendingCreate;
          done++;
        } catch (e) {
          lastErr = e.message || String(e);
          // the code already exists on the server under another id: adopt that row
          if (e && e.code === '23505') {
            // this code already belongs to another student on the server: our
            // row is a duplicate, so drop it instead of merging two people
            try {
              var rows = await a.rest('students?select=id,code&code=eq.' + encodeURIComponent(st.code));
              if (rows && rows.length) {
                serverSeen[rows[0].id] = 1;
                var kept = [];
                queue.forEach(function (q) {
                  if (q.studentId === st.id) { q.reason = 'كود مكرر لطالب تاني'; blocked.push(q); }
                  else kept.push(q);
                });
                queue = kept;
                saveQueue(); saveBlocked();
                students = students.filter(function (x) { return x.id !== st.id; });
                saveStudents();
                done++;
              }
            } catch (e2) { lastErr = e2.message || lastErr; }
          }
        }
      }
      if (done) saveStudents();
      if (lastErr) { cfg.lastError = lastErr; saveCfg(); }
      return done;
    },

    async flush() {
      var a = adapter();
      if (!a || Sync.busy || !queue.length) return;
      Sync.busy = true;
      Sync.lastTryAt = Date.now();
      try {
        await Sync.ensureStudents();
        var guard = 0, repaired = false, rotations = 0;
        while (queue.length && guard++ < 200) {
          var item = queue[0];
          if (!item.studentId) {
            var byCode = findStudent(item.code);
            if (byCode) { item.studentId = byCode.id; saveQueue(); }
          }
          var r;
          try { r = await a.mark(item); }
          catch (e) {
            var ecode = e && e.code;
            if (ecode === '23503' && !serverSeen[item.studentId]) {
              // the student is gone from the server: park the record and say so
              item.reason = 'الطالب ده اتمسح';
              blocked.push(item);
              queue.shift();
              saveQueue();
              saveBlocked();
              rotations++;
              if (rotations > 60) break;
              continue;
            }
            if (ecode === '23503' && !repaired) {
              repaired = true;
              serverSeen[item.studentId] = 0;
              await Sync.ensureStudents();
              continue;
            }
            cfg.lastError = e.message || String(e); saveCfg();
            Sync.lastFailAt = Date.now();
            Sync.failCount = (Sync.failCount || 0) + 1;
            // one stuck record must not hold up the ones behind it: rotate it
            // to the back and keep it queued, never drop it
            item.tries = (item.tries || 0) + 1;
            if (item.tries >= 2 && queue.length > 1 && rotations < 60) {
              rotations++;
              queue.push(queue.shift());
              saveQueue();
              continue;
            }
            break;
          }
          var day = r.day || item.day || dISO();
          if (!att[day]) att[day] = {};
          if (r.status === 'duplicate') {
            att[day][item.studentId] = { t: r.at || hm(), by: item.by || '' };
          } else {
            var rec = att[day][item.studentId] || { t: r.at || item.t || hm(), by: item.by || '' };
            if (r.at) rec.t = r.at;
            delete rec.pending;
            att[day][item.studentId] = rec;
          }
          saveAtt();
          queue.shift();
          saveQueue();
        }
        if (!queue.length) { Sync.lastFailAt = 0; Sync.failCount = 0; cfg.lastError = ''; saveCfg(); }
      } finally {
        Sync.busy = false;
        try { if (window.__hudoorSyncDone) window.__hudoorSyncDone(); } catch (e) {}
      }
    },

    async pushStudents(list) {
      var a = adapter();
      if (!a || !list || !list.length) return { added: [] };
      try {
        var res = await a.addStudents(list.map(function (s) { return { code: s.code, name: s.name }; }));
        var rows = (res && res.added) || [];
        rows.forEach(function (row) {
          var local = null;
          students.forEach(function (s) {
            if (s.id === row.id) return;
            if (s.code !== row.code) return;
            if (!s.pendingCreate) return;
            local = local || s;
          });
          if (local) {
            remapId(local.id, row.id);
            var dup = byId(row.id);
            if (dup) { dup.name = row.name; dup.active = row.active !== false; delete dup.pendingCreate; }
          }
        });
        serverSeen = serverSeen || {};
        rows.forEach(function (row) { serverSeen[row.id] = 1; });
        saveStudents();
        return res;
      } catch (e) {
        cfg.lastError = e.message || String(e);
        saveCfg();
        return { added: [], error: cfg.lastError };
      }
    },

    async pushStudent(s) {
      var a = adapter();
      if (!a) return { ok: true };
      try { return await a.setStudent(s); }
      catch (e) {
        cfg.lastError = e.message || String(e);
        saveCfg();
        return { ok: false, error: cfg.lastError };
      }
    },

    async remove(studentId, day) {
      var a = adapter();
      if (!a) return;
      try { await a.remove(studentId, day); }
      catch (e) { cfg.lastError = e.message || String(e); saveCfg(); }
    }
  };

  /* ---------- backup ---------- */
  /* a real delete: drop the student and everything that points at them,
     locally as well as on the server */
  function hardDeleteLocal(id) {
    students = students.filter(function (s) { return s.id !== id; });
    Object.keys(att).forEach(function (d) {
      if (att[d] && att[d][id]) delete att[d][id];
    });
    queue = queue.filter(function (q) { return q.studentId !== id; });
    saveStudents(); saveAtt(); saveQueue();
  }

  function exportAll() {
    return { app: 'hudoor', v: 2, exportedAt: new Date().toISOString(), cfg: { staff: cfg.staff }, students: students, attendance: att };
  }
  function importAll(obj) {
    if (!obj || !obj.students) throw new Error('ملف غير صالح');
    students = obj.students.map(function (s) {
      return { id: s.id || uuid(), code: normCode(s.code), name: s.name, active: s.active !== false };
    });
    att = obj.attendance || {};
    saveStudents(); saveAtt();
  }
  function wipe() {
    students = []; att = {}; queue = [];
    saveStudents(); saveAtt(); saveQueue();
  }

  return {
    TZ: TZ, cfg: cfg, Auth: Auth,
    get students() { return students; },
    get att() { return att; },
    get queue() { return queue; },
    get blocked() { return blocked; },
    clearBlocked: function () { blocked = []; saveBlocked(); },
    saveCfg: saveCfg, saveAll: saveAll,
    dISO: dISO, hm: hm, hmFromStamp: hmFromStamp,
    newCode: newCode, normCode: normCode, uuid: uuid,
    byId: byId, findStudent: findStudent, codeInUse: codeInUse,
    activeStudents: activeStudents, addStudents: addStudents,
    updateStudent: updateStudent, removeStudent: removeStudent,
    recOf: recOf, presentCount: presentCount, dayMap: dayMap, historyFor: historyFor,
    markLocal: markLocal, unmarkLocal: unmarkLocal,
    sortMode: sortMode, setSortMode: setSortMode, sortStudents: sortStudents, compareStudents: compareStudents,
    queueOldestTs: function () {
      var t = 0;
      queue.forEach(function (q) { if (q.ts && (!t || q.ts < t)) t = q.ts; });
      return t || 0;
    },
    remoteReady: remoteReady,
    exportAll: exportAll, importAll: importAll, wipe: wipe, hardDeleteLocal: hardDeleteLocal,
    Sync: Sync
  };
})();
