/* =====================================================================
   store.js — storage boundary for the attendance app.

   Everything that touches persistence lives here. The UI (app.js) only
   talks to `Store` and `Sync`, so swapping the backend is one adapter.

   Layers:
     1. Local cache (localStorage): always on, works with no network.
     2. Remote adapter (optional): 'apps' = Google Apps Script + Sheet,
        'sb' = Supabase (Postgres REST). Add another by writing an object
        with the same six methods and registering it in ADAPTERS.
   ===================================================================== */
'use strict';

var Store = (function () {

  var TZ = 'Africa/Cairo';
  var K = {
    cfg: 'hudoor.cfg.v1',
    st: 'hudoor.students.v1',
    at: 'hudoor.att.v1',
    q: 'hudoor.queue.v1'
  };
  var ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------- dates (always the centre's timezone, never the phone's) ---------- */
  function dISO(d) {
    d = d || new Date();
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }
  function hm(d) {
    d = d || new Date();
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }
  function dayFromStamp(stamp) {
    if (!stamp) return '';
    var d = new Date(stamp);
    if (isNaN(d.getTime())) return String(stamp).slice(0, 10);
    return dISO(d);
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

  var students = lsGet(K.st, []);   // [{code,name,active}]
  var att = lsGet(K.at, {});        // {day: {code: {t:'09:12', by:'', pending?:1}}}
  var queue = lsGet(K.q, []);       // [{day, code, by}]

  function saveCfg() { lsSet(K.cfg, cfg); }
  function saveStudents() { lsSet(K.st, students); }
  function saveAtt() { lsSet(K.at, att); }
  function saveQueue() { lsSet(K.q, queue); }
  function saveAll() { saveCfg(); saveStudents(); saveAtt(); saveQueue(); }

  /* ---------- students ---------- */
  function findStudent(code) {
    code = normCode(code);
    for (var i = 0; i < students.length; i++) if (students[i].code === code) return students[i];
    return null;
  }
  function activeStudents() { return students.filter(function (s) { return s.active !== false; }); }

  function upsertStudent(code, name, active) {
    code = normCode(code) || newCode();
    var s = findStudent(code);
    if (s) { s.name = name || s.name; if (active !== undefined) s.active = active; }
    else students.push({ code: code, name: name || code, active: active === undefined ? true : active });
    saveStudents();
    return code;
  }
  function removeStudent(code) {
    var s = findStudent(code);
    if (!s) return;
    s.active = false;               // soft: history stays readable
    saveStudents();
  }
  function addStudents(list) {      // [{name, code?}]
    var added = [];
    list.forEach(function (it) {
      var name = String(it.name || '').trim();
      if (!name) return;
      var code = normCode(it.code || '') || newCode();
      while (findStudent(code)) code = newCode();
      students.push({ code: code, name: name, active: true });
      added.push({ code: code, name: name });
    });
    if (added.length) saveStudents();
    return added;
  }

  /* ---------- attendance ---------- */
  function recOf(day, code) {
    var m = att[day];
    return m ? m[code] : null;
  }
  function presentCount(day) {
    var m = att[day] || {}, n = 0;
    for (var k in m) if (m.hasOwnProperty(k)) n++;
    return n;
  }
  function dayMap(day) { return att[day] || {}; }

  function markLocal(rawCode, by) {
    var code = normCode(rawCode);
    var day = dISO();
    var st = findStudent(code);
    if (!st || st.active === false) return { status: 'unknown', code: code };
    var ex = recOf(day, code);
    if (ex) return { status: 'duplicate', code: code, name: st.name, at: ex.t };
    var t = hm();
    if (!att[day]) att[day] = {};
    att[day][code] = { t: t, by: by || cfg.staff || '', pending: remoteReady() ? 1 : 0 };
    saveAtt();
    if (remoteReady()) {
      queue.push({ day: day, code: code, by: by || cfg.staff || '' });
      saveQueue();
      Sync.flush();
    }
    return { status: 'ok', code: code, name: st.name, at: t };
  }

  function unmarkLocal(code, day) {
    day = day || dISO();
    code = normCode(code);
    if (att[day] && att[day][code]) { delete att[day][code]; saveAtt(); }
    queue = queue.filter(function (q) { return !(q.day === day && q.code === code); });
    saveQueue();
    if (remoteReady()) Sync.remove(code, day);
  }

  /* ---------- remote adapters -------------------------------------------
     Contract (all async):
       configured()            -> bool
       ping()                  -> {ok, note}
       pull(days)              -> {students:[{code,name,active}], attendance:{day:{code:{t,by}}}}
       mark({code, by})        -> {status:'ok'|'duplicate'|'unknown', day, at, name}
       addStudents([{code,name}]) -> {added}
       setStudent({code,name,active}) -> {ok}
       remove({code, day})     -> {ok}
     ---------------------------------------------------------------------- */

  var ADAPTERS = {};

  /* --- Google Apps Script web app + Google Sheet --- */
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
    mark: async function (item) { return await this.call('mark', { code: item.code, by: item.by, day: item.day }); },
    addStudents: async function (list) { return await this.call('addStudents', { students: list }); },
    setStudent: async function (s) { return await this.call('setStudent', s); },
    remove: async function (code, day) { return await this.call('unmark', { code: code, day: day }); }
  };

  /* --- Supabase (PostgREST) --- */
  ADAPTERS.sb = {
    configured: function () { return !!(cfg.sbUrl && cfg.sbKey); },
    rest: async function (path, opts) {
      opts = opts || {};
      var base = cfg.sbUrl.replace(/\/+$/, '');
      var headers = Object.assign({ 'apikey': cfg.sbKey }, opts.headers || {});
      // legacy anon JWT keys also go in Authorization; publishable keys do not
      if (cfg.sbKey.indexOf('eyJ') === 0) headers['Authorization'] = 'Bearer ' + cfg.sbKey;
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
      if (!res.ok) throw new Error((data && (data.message || data.hint)) || ('HTTP ' + res.status));
      return data;
    },
    ping: async function () {
      var rows = await this.rest('students?select=code&limit=1');
      return { ok: true, note: 'متصل' };
    },
    pull: async function (days) {
      var cutoff = new Date(Date.now() - (days || 90) * 864e5);
      var from = dISO(cutoff);
      var st = await this.rest('students?select=code,name,active&order=name.asc');
      var rows = await this.rest('attendance?select=day,code,at,by_name&day=gte.' + from + '&order=day.desc&limit=20000');
      var out = {};
      (rows || []).forEach(function (r) {
        var d = String(r.day).slice(0, 10);
        if (!out[d]) out[d] = {};
        out[d][r.code] = { t: hmFromStamp(r.at), by: r.by_name || '' };
      });
      return {
        students: (st || []).map(function (s) { return { code: s.code, name: s.name, active: s.active !== false }; }),
        attendance: out
      };
    },
    mark: async function (item) {
      var day = item.day || dISO();
      var have = await this.rest('attendance?select=day,code,at&day=eq.' + day + '&code=eq.' + encodeURIComponent(item.code));
      if (have && have.length) {
        return { status: 'duplicate', day: day, at: hmFromStamp(have[0].at), code: item.code };
      }
      await this.rest('attendance', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=ignore-duplicates,return=minimal' },
        body: { day: day, code: item.code, by_name: item.by || '' }
      });
      return { status: 'ok', day: day, at: hm(), code: item.code };
    },
    addStudents: async function (list) {
      if (!list || !list.length) return { added: 0 };
      await this.rest('students', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: list.map(function (s) { return { code: s.code, name: s.name, active: true }; })
      });
      return { added: list.length };
    },
    setStudent: async function (s) {
      await this.rest('students?code=eq.' + encodeURIComponent(s.code), {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: { name: s.name, active: s.active !== false }
      });
      return { ok: true };
    },
    remove: async function (code, day) {
      await this.rest('attendance?day=eq.' + day + '&code=eq.' + encodeURIComponent(code), { method: 'DELETE' });
      return { ok: true };
    }
  };

  function adapter() { return ADAPTERS[cfg.kind] && ADAPTERS[cfg.kind].configured() ? ADAPTERS[cfg.kind] : null; }
  function remoteReady() { return !!adapter(); }

  /* ---------- sync ---------- */
  var Sync = {
    busy: false,
    lastResult: '',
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
        if (Array.isArray(data.students)) {
          // keep local-only students that the server has not got yet
          var serverCodes = {};
          data.students.forEach(function (s) { serverCodes[s.code] = 1; });
          var localOnly = students.filter(function (s) { return !serverCodes[s.code]; });
          students = data.students.map(function (s) {
            return { code: normCode(s.code), name: s.name, active: s.active !== false };
          }).concat(localOnly);
          saveStudents();
        }
        if (data.attendance) {
          Object.keys(data.attendance).forEach(function (d) {
            if (!att[d]) att[d] = {};
            var map = data.attendance[d];
            Object.keys(map).forEach(function (code) {
              var local = att[d][code];
              if (local && local.pending) return;   // local scan still waiting to be sent
              att[d][code] = { t: map[code].t, by: map[code].by || '' };
            });
          });
          saveAtt();
        }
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

    async flush() {
      var a = adapter();
      if (!a || Sync.busy || !queue.length) return;
      Sync.busy = true;
      try {
        var guard = 0;
        while (queue.length && guard++ < 200) {
          var item = queue[0];
          var r;
          try { r = await a.mark(item); }
          catch (e) { cfg.lastError = e.message || String(e); saveCfg(); break; }
          var day = r.day || item.day || dISO();
          if (!att[day]) att[day] = {};
          var rec = att[day][item.code] || { t: r.at || item.t || hm(), by: item.by || '' };
          if (r.at) rec.t = r.at;
          delete rec.pending;
          att[day][item.code] = rec;
          saveAtt();
          queue.shift();
          saveQueue();
        }
      } finally {
        Sync.busy = false;
        try { if (window.__hudoorSyncDone) window.__hudoorSyncDone(); } catch (e) {}
      }
    },

    async pushStudents(list) {
      var a = adapter();
      if (!a || !list || !list.length) return { added: 0 };
      try { return await a.addStudents(list); }
      catch (e) { cfg.lastError = e.message || String(e); saveCfg(); return { added: 0 }; }
    },

    async pushStudent(s) {
      var a = adapter();
      if (!a) return;
      try { await a.setStudent(s); }
      catch (e) { cfg.lastError = e.message || String(e); saveCfg(); }
    },

    async remove(code, day) {
      var a = adapter();
      if (!a) return;
      try { await a.remove(code, day); }
      catch (e) { cfg.lastError = e.message || String(e); saveCfg(); }
    }
  };

  /* ---------- backup ---------- */
  function exportAll() {
    return { app: 'hudoor', v: 1, exportedAt: new Date().toISOString(), cfg: { staff: cfg.staff }, students: students, attendance: att };
  }
  function importAll(obj) {
    if (!obj || !obj.students) throw new Error('ملف غير صالح');
    students = obj.students.map(function (s) { return { code: normCode(s.code), name: s.name, active: s.active !== false }; });
    att = obj.attendance || {};
    saveStudents(); saveAtt();
  }
  function wipe() {
    students = []; att = {}; queue = [];
    saveStudents(); saveAtt(); saveQueue();
  }

  return {
    TZ: TZ, cfg: cfg,
    get students() { return students; },
    get att() { return att; },
    get queue() { return queue; },
    saveCfg: saveCfg, saveAll: saveAll,
    dISO: dISO, hm: hm, dayFromStamp: dayFromStamp, hmFromStamp: hmFromStamp,
    newCode: newCode, normCode: normCode,
    findStudent: findStudent, activeStudents: activeStudents,
    upsertStudent: upsertStudent, removeStudent: removeStudent, addStudents: addStudents,
    recOf: recOf, presentCount: presentCount, dayMap: dayMap,
    markLocal: markLocal, unmarkLocal: unmarkLocal,
    remoteReady: remoteReady,
    exportAll: exportAll, importAll: importAll, wipe: wipe,
    Sync: Sync
  };
})();
