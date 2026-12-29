/* =====================================================================
   school.js — subjects, term settings and marks.

   Roles come from the database, not from this file:
     admin    — creates subjects, sets each term's max mark, components,
                weights and attendance weight, sees everything
     lecturer — sees only their own subject's students and marks, and can
                only write marks
   Every read and write goes through the signed-in session, so the rules
   are enforced by row-level security in Postgres.
   ===================================================================== */
'use strict';

var School = (function () {
  function rest(path, opts) {
    var a = Store.Sync.adapter();
    if (!a) return Promise.reject(new Error('مفيش قاعدة بيانات'));
    return a.rest(path, opts);
  }
  function q(v) { return encodeURIComponent(String(v)); }

  var DEFAULT_COMPONENTS = [{ key: 'final', name: 'الدرجة النهائية', max: 100, weight: 100 }];

  var S = {
    role: 'lecturer',
    me: null,
    staff: [],
    subjects: [],
    currentSubject: null,
    currentTerm: '',

    async load() {
      var uid = Store.Auth.userId();
      var cols = 'id,email,name,role,perm_attendance,perm_marks,perm_students,created_at';
      var rows = await rest('staff?select=' + cols + '&id=eq.' + q(uid));
      S.me = (rows && rows[0]) || { id: uid, role: 'lecturer', email: Store.Auth.email() };
      S.role = S.me.role === 'admin' ? 'admin' : 'lecturer';
      if (S.role === 'admin') {
        try { S.staff = await rest('staff?select=' + cols + '&order=role.asc,email.asc'); } catch (e) { S.staff = []; }
      }
      return S.me;
    },

    isAdmin() { return S.role === 'admin'; },

    /* the same three flags the database checks, so the screen agrees with it */
    can(perm) {
      if (S.role === 'admin') return true;
      if (!S.me) return false;
      if (perm === 'attendance') return !!S.me.perm_attendance;
      if (perm === 'marks') return !!S.me.perm_marks;
      if (perm === 'students') return !!S.me.perm_students;
      return false;
    },

    async loadStaff() {
      var cols = 'id,email,name,role,perm_attendance,perm_marks,perm_students,created_at';
      S.staff = await rest('staff?select=' + cols + '&order=role.asc,email.asc');
      return S.staff;
    },

    async setPerm(id, perm, on) {
      var body = {};
      body['perm_' + perm] = !!on;
      await rest('staff?id=eq.' + q(id), { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: body });
    },

    async loadSubjects() {
      S.subjects = await rest('subjects?select=id,name,lecturer_id,created_at&order=name.asc');
      return S.subjects;
    },

    async createSubject(o) {
      var rows = await rest('subjects', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: [{ name: o.name, lecturer_id: o.lecturer_id || null }]
      });
      return rows && rows[0];
    },

    /* any database function (they enforce the rules themselves) */
    async rpc(name, args) {
      var a = Store.Sync.adapter();
      if (!a) throw new Error('مفيش قاعدة بيانات');
      return await a.rest('rpc/' + name, { method: 'POST', body: args || {} });
    },

    /* ---- terms: a year holds الترم الأول and الترم الثاني ---- */
    _activeTerm: null,

    async loadActiveTerm() {
      try { S._activeTerm = await S.rpc('active_term', {}); } catch (e) { S._activeTerm = null; }
      if (S._activeTerm && !S._activeTerm.key) S._activeTerm = null;
      return S._activeTerm;
    },

    activeTerm() { return S._activeTerm; },
    activeTermKey() { return (S._activeTerm && S._activeTerm.key) || ''; },

    async allTerms() {
      return await rest('terms?select=id,key,academic_year,seq,label,status&order=academic_year.desc,seq.desc');
    },

    async termsOfYear(year) {
      return await S.rpc('terms_of_year', { p_year: year });
    },

    async closeTerm(id) { return await S.rpc('close_term', { p_id: id }); },

    async reopenTerm(id) {
      var t = await S.rpc('reopen_term', { p_id: id });
      await S.loadActiveTerm();
      return t;
    },

    async startNextTerm() {
      var t = await S.rpc('start_next_term', {});
      await S.loadActiveTerm();
      return t;
    },

    /* every subject's settings, every term — for the yearly result */
    async allSubjectTerms() {
      return await rest('subject_terms?select=id,subject_id,term,max_score,components,attendance_weight');
    },

    async allGrades() {
      return await rest('grades?select=student_id,subject_id,component,score,term&limit=50000');
    },

    /* how many marks attendance is worth, set by the admin */
    async attendanceMax() {
      try {
        var rows = await rest('app_settings?select=key,value&key=eq.attendance_max');
        var v = rows && rows[0] ? Number(rows[0].value) : NaN;
        return isFinite(v) && v >= 0 ? v : 100;
      } catch (e) { return 100; }
    },

    async setAttendanceMax(n) {
      var v = Number(n);
      if (!isFinite(v) || v < 0 || v > 1000) throw new Error('اكتب رقم من 0 لـ 1000');
      return await S.rpc('set_attendance_max', { p_max: Math.round(v) });
    },

    async renameSubject(id, name) {
      await S.rpc('update_subject', { p_id: id, p_name: name });
    },

    async removeSubject(id) {
      await S.rpc('delete_subject', { p_id: id });
    },

    /* ---------- lecturers <-> subjects (many to many) ---------- */
    async loadAssignments() {
      return await rest('subject_lecturers?select=subject_id,lecturer_id');
    },

    async assignLecturer(subjectId, lecturerId) {
      await rest('subject_lecturers?on_conflict=subject_id,lecturer_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: [{ subject_id: subjectId, lecturer_id: lecturerId }]
      });
    },

    async unassignLecturer(subjectId, lecturerId) {
      await rest('subject_lecturers?subject_id=eq.' + q(subjectId) + '&lecturer_id=eq.' + q(lecturerId), { method: 'DELETE' });
    },

    /* ---------- lecturer accounts (admin) ---------- */
    async saveLecturer(id, o) {
      await S.rpc('update_lecturer', {
        p_id: id, p_name: o.name, p_role: o.role || 'lecturer',
        p_attendance: !!o.attendance, p_marks: !!o.marks, p_students: !!o.students
      });
    },

    async removeLecturer(id) {
      await S.rpc('delete_lecturer', { p_id: id });
    },

    async setLecturerPassword(id, password) {
      await S.rpc('set_lecturer_password', { p_id: id, p_password: password });
    },

    async mySubjects() {
      return await S.rpc('my_subjects', {});
    },

    async updateSubject(id, patch) {
      await rest('subjects?id=eq.' + q(id), {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: patch
      });
    },

    async deleteSubject(id) {
      await rest('subjects?id=eq.' + q(id), { method: 'DELETE' });
    },

    async terms(subjectId) {
      return await rest('subject_terms?select=id,subject_id,term,max_score,components,attendance_weight&subject_id=eq.' + q(subjectId) + '&order=term.desc');
    },

    async saveTerm(t) {
      var rows = await rest('subject_terms?on_conflict=subject_id,term', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: [{
          subject_id: t.subject_id,
          term: t.term,
          max_score: Number(t.max_score) || 100,
          components: t.components,
          attendance_weight: Number(t.attendance_weight) || 0
        }]
      });
      return rows && rows[0];
    },

    async grades(subjectId, term) {
      return await rest('grades?select=student_id,component,score&subject_id=eq.' + q(subjectId) + '&term=eq.' + q(term));
    },

    async saveGrades(subjectId, term, rows) {
      if (!rows.length) return;
      await rest('grades?on_conflict=subject_id,student_id,term,component', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: rows.map(function (r) {
          return { subject_id: subjectId, student_id: r.student_id, term: term, component: r.component, score: r.score, updated_at: new Date().toISOString() };
        })
      });
    },

    async attendanceMap(from, to) {
      var rows = await rest('attendance?select=day,student_id&day=gte.' + q(from) + '&day=lte.' + q(to) + '&limit=50000');
      var map = {};
      (rows || []).forEach(function (r) {
        map[r.student_id] = map[r.student_id] || {};
        map[r.student_id][String(r.day).slice(0, 10)] = 1;
      });
      return map;
    },

    /* total for one subject under the settings that belong to that term */
    total(settings, scores, attPct) {
      if (!settings) return null;
      var max = Number(settings.max_score) || 100;
      var comps = Array.isArray(settings.components) ? settings.components : DEFAULT_COMPONENTS;
      var sum = 0, used = 0, entered = 0;
      comps.forEach(function (c) {
        var v = scores[c.key];
        if (v === undefined || v === null || v === '') return;
        var cmax = Number(c.max) || 0;
        var w = Number(c.weight) || 0;
        if (!cmax) return;
        sum += (Number(v) / cmax) * (w / 100) * max;
        used += w;
        entered++;
      });
      var attW = Number(settings.attendance_weight) || 0;
      if (attW > 0 && attPct !== null && attPct !== undefined) {
        sum += (Number(attPct) / 100) * (attW / 100) * max;
      }
      // nothing entered at all: show nothing rather than a misleading zero
      if (!entered && !(attW > 0 && attPct !== null && attPct !== undefined)) return null;
      return { total: Math.round(sum * 10) / 10, max: max };
    }
  };

  return S;
})();
