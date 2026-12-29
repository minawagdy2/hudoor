/* =====================================================================
   schoolui.js — the subjects / marks screens.
   Uses the helpers from app.js (el, esc, toast, openSheet, closeSheet).
   ===================================================================== */
'use strict';

var SchoolUI = (function () {
  var state = { subjectId: null, term: '', terms: [], students: [], grades: {}, settings: null, dirty: {}, assign: {} };

  function currentTerm() {
    // the open term's key, straight from the database; the year string is only a fallback
    if (window.School && School.activeTermKey && School.activeTermKey()) return School.activeTermKey();
    var now = new Date();
    var y = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(now));
    var m = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', month: '2-digit' }).format(now));
    return m >= 9 ? (y + '/' + (y + 1)) : ((y - 1) + '/' + y);
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function lecturerLabel(id) {
    var s = School.staff.filter(function (x) { return x.id === id; })[0];
    return s ? (s.name || s.email) : (id ? 'محاضر' : 'من غير محاضر');
  }
  function staffById(id) {
    return School.staff.filter(function (x) { return x.id === id; })[0] || null;
  }
  function lecturersOf(subjectId) { return (state.assign[subjectId] || []).slice(); }
  function nameList(ids) {
    var names = ids.map(function (id) { var p = staffById(id); return p ? (p.name || p.email) : null; }).filter(Boolean);
    return names.length ? names.join('، ') : 'من غير محاضر';
  }
  async function loadAssign() {
    state.assign = {};
    try {
      var rows = await School.loadAssignments();
      (rows || []).forEach(function (r) {
        (state.assign[r.subject_id] = state.assign[r.subject_id] || []).push(r.lecturer_id);
      });
    } catch (e) { state.assign = {}; }
  }

  /* ---------------- subjects screen ---------------- */
  async function renderSubjects() {
    var box = el('subjectsList');
    if (!box) return;
    box.innerHTML = '<p class="muted small">بيحمّل…</p>';
    try {
      await School.loadSubjects();
    } catch (e) {
      box.innerHTML = '<p class="muted small">' + esc(e.message) + '</p>';
      return;
    }
    var admin = School.isAdmin();
    el('subjAdminBar').classList.toggle('hidden', !admin);
    if (admin) {
      try { await School.loadStaff(); } catch (e) {}
    } else {
      try {
        var mine = await School.mySubjects();
        if (Array.isArray(mine)) School.subjects = mine;
      } catch (e) {}
    }
    await loadAssign();
    if (!School.subjects.length) {
      box.innerHTML = '<div class="card"><p class="muted">' +
        (admin ? 'لسه مفيش مواد. اضغط "مادة جديدة" وتحدد المادة والمحاضر بتاعها.'
               : 'لسه مفيش مواد متسجلة باسمك. كلّم مسؤول المركز يضيف مادتك.') + '</p></div>';
      return;
    }
    box.innerHTML = School.subjects.map(function (s) {
      var ids = state.assign[s.id] || [];
      return '<div class="card subj" data-id="' + esc(s.id) + '">' +
        '<div class="subjrow"><div class="subjname">' + esc(s.name) + '</div>' +
        '<div class="subjgo">درجات ›</div></div>' +
        '<div class="muted small">المحاضرين: ' + esc(nameList(ids)) + '</div>' +
        (admin ? '<div class="row" style="margin-top:8px">' +
          '<button class="btn ghost" data-edit="' + esc(s.id) + '">تعديل الاسم</button>' +
          '<button class="btn ghost" data-staff="' + esc(s.id) + '">المحاضرين</button>' +
          '<button class="btn danger" data-del="' + esc(s.id) + '">مسح</button>' +
        '</div>' : '') +
        '</div>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('.subj'), function (row) {
      row.onclick = function (e) {
        if (e.target.closest('button')) return;
        openSubject(row.getAttribute('data-id'));
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-edit]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); openRenameSubject(b.getAttribute('data-edit')); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-staff]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); openSubjectStaff(b.getAttribute('data-staff')); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); askDeleteSubject(b.getAttribute('data-del')); };
    });
  }

  function openRenameSubject(id) {
    var s = School.subjects.filter(function (x) { return x.id === id; })[0];
    if (!s) return;
    openSheet(
      '<h3>اسم المادة</h3>' +
      '<input id="rnName" value="' + esc(s.name) + '">' +
      '<div class="row" style="margin-top:12px"><button id="rnSave" class="btn primary wide">حفظ</button></div>'
    );
    el('rnSave').onclick = async function () {
      var name = el('rnName').value.trim();
      if (!name) { toast('اكتب اسم المادة'); return; }
      try {
        await School.renameSubject(id, name);
        closeSheet(); toast('اتحفظ'); renderSubjects();
      } catch (e) { toast('مش قادر: ' + (e.message || '')); }
    };
  }

  function askDeleteSubject(id) {
    var s = School.subjects.filter(function (x) { return x.id === id; })[0];
    if (!s) return;
    openSheet(
      '<h3>مسح مادة</h3>' +
      '<p>هتتمسح <b>' + esc(s.name) + '</b> ومعاها درجاتها وإعدادات الترم ومحاضريها. مش هينفع نرجّعها.</p>' +
      '<div class="row"><button id="dsYes" class="btn danger wide">امسح المادة</button></div>' +
      '<div class="row"><button id="dsNo" class="btn ghost wide">إلغاء</button></div>'
    );
    el('dsNo').onclick = closeSheet;
    el('dsYes').onclick = async function () {
      try {
        await School.removeSubject(id);
        closeSheet(); toast('اتمسحت'); renderSubjects();
      } catch (e) { toast('مش قادر: ' + (e.message || '')); }
    };
  }

  async function openSubjectStaff(id) {
    var s = School.subjects.filter(function (x) { return x.id === id; })[0];
    try { await School.loadStaff(); } catch (e) {}
    await loadAssign();
    var assigned = lecturersOf(id);
    var others = School.staff.filter(function (p) { return assigned.indexOf(p.id) < 0 && p.role !== 'admin'; });
    openSheet(
      '<h3>محاضرين ' + esc(s ? s.name : '') + '</h3>' +
      '<div class="list" id="ssList">' + (assigned.length ? assigned.map(function (lid) {
        var p = staffById(lid);
        return '<div class="item"><div class="who"><div class="nm">' + esc(p ? (p.name || p.email) : 'محاضر') + '</div>' +
          (p ? '<div class="cd" dir="ltr" style="text-align:right">' + esc(p.email) + '</div>' : '') + '</div>' +
          '<button class="mini" data-rm="' + esc(lid) + '">✕</button></div>';
      }).join('') : '<div class="muted small">مفيش محاضر على المادة دي.</div>') + '</div>' +
      (others.length ? '<label style="margin-top:14px">ضيف محاضر</label>' +
        '<div class="row"><select id="ssPick">' + others.map(function (p) {
          return '<option value="' + esc(p.id) + '">' + esc(p.name || p.email) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="row"><button id="ssAdd" class="btn primary wide">أضف للمادة</button></div>' : '') +
      '<div class="row" style="margin-top:10px"><button id="ssClose" class="btn ghost wide">تم</button></div>'
    );
    el('ssClose').onclick = function () { closeSheet(); renderSubjects(); };
    Array.prototype.forEach.call(document.querySelectorAll('#overlayBody [data-rm]'), function (b) {
      b.onclick = async function () {
        try {
          await School.unassignLecturer(id, b.getAttribute('data-rm'));
          toast('اتشال من المادة'); openSubjectStaff(id);
        } catch (e) { toast('مش قادر: ' + (e.message || '')); }
      };
    });
    var add = el('ssAdd');
    if (add) add.onclick = async function () {
      try {
        await School.assignLecturer(id, el('ssPick').value);
        toast('اتضاف للمادة'); openSubjectStaff(id);
      } catch (e) { toast('مش قادر: ' + (e.message || '')); }
    };
  }

  async function openSubject(id) {
    state.subjectId = id;
    var s = School.subjects.filter(function (x) { return x.id === id; })[0];
    el('gradesTitle').textContent = s ? s.name : 'المادة';
    go('grades');
    await loadTerms();
    await renderGrades();
  }

  async function loadTerms() {
    state.terms = [];
    try { state.terms = await School.terms(state.subjectId); } catch (e) { state.terms = []; }
    var wanted = state.term || currentTerm();
    var match = state.terms.filter(function (t) { return t.term === wanted; })[0] || state.terms[0];
    state.term = match ? match.term : wanted;
    state.settings = match || null;
  }

  async function renderGrades() {
    var wrap = el('gradesWrap');
    if (!School.can('marks')) {
      wrap.innerHTML = '<div class="card"><p class="muted">مش مسموح لك تدخل درجات. ' +
        'مسؤول المركز اللي بيدّي الصلاحية دي، ولو كانت شغالة قبل كده وبقت مقفولة، كلّم المسؤول.</p></div>';
      el('gradesAdminBar').classList.add('hidden');
      return;
    }
    wrap.innerHTML = '<p class="muted small">بيحمّل…</p>';
    var admin = School.isAdmin();
    el('gradesAdminBar').classList.toggle('hidden', !admin);

    // a closed term is read only: its marks are kept, not editable until it is reopened
    var statusByKey = {};
    try {
      var allTerms = await School.allTerms();
      (allTerms || []).forEach(function (x) { statusByKey[x.key] = x.status; });
    } catch (e) { statusByKey = {}; }
    var closed = statusByKey[state.term] === 'closed';

    // term chips
    var termsHtml = '';
    if (state.terms.length) {
      termsHtml = '<div class="chips">' + state.terms.map(function (t) {
        var shut = statusByKey[t.term] === 'closed';
        return '<button class="chip' + (t.term === state.term ? ' on' : '') + '" data-term="' + esc(t.term) + '">' +
          esc(t.term) + (shut ? ' (مقفول)' : '') + '</button>';
      }).join('') + '</div>';
    } else {
      termsHtml = '<div class="card"><p class="muted small">الترم ' + esc(state.term) +
        ' لسه من غير إعدادات (الدرجة من كام والأجزاء).' + (admin ? ' اضغط "إعدادات الترم".' : ' كلّم مسؤول المركز يظبطه.') + '</p></div>';
    }

    if (!state.settings) {
      wrap.innerHTML = termsHtml;
      if (admin) {
        var b = document.createElement('button');
        b.className = 'btn primary wide';
        b.textContent = 'إعدادات الترم ' + state.term;
        b.onclick = function () { openSettings(); };
        wrap.appendChild(b);
      }
      return;
    }

    var comps = Array.isArray(state.settings.components) ? state.settings.components : [];
    var students = Store.activeStudents().slice().sort(function (a, b) {
      return Store.compareStudents(a, b);
    });
    state.students = students;

    var rows = [];
    try { rows = await School.grades(state.subjectId, state.term); } catch (e) { rows = []; }
    var g = {};
    rows.forEach(function (r) {
      g[r.student_id] = g[r.student_id] || {};
      g[r.student_id][r.component] = r.score;
    });
    state.grades = g;

    var head = '<tr><th class="stname">الطالب</th>' + comps.map(function (c) {
      return '<th>' + esc(c.name) + '<div class="thsub">من ' + esc(c.max) + '</div></th>';
    }).join('') + '<th>المجموع<div class="thsub">من ' + esc(state.settings.max_score) + '</div></th></tr>';

    var body = students.map(function (st) {
      var sc = g[st.id] || {};
      var t = School.total(state.settings, sc, null);
      return '<tr data-sid="' + esc(st.id) + '">' +
        '<td class="stname"><div class="nm">' + esc(st.name) + '</div><div class="muted small">' + esc(st.code) + '</div></td>' +
        comps.map(function (c) {
          var v = sc[c.key];
          return '<td><input class="gscore" inputmode="decimal" data-comp="' + esc(c.key) + '" value="' +
            (v === null || v === undefined ? '' : esc(v)) + '" placeholder="—"' + (closed ? ' disabled' : '') + '></td>';
        }).join('') +
        '<td class="gtotal">' + (t ? t.total : '—') + '</td>' +
        '</tr>';
    }).join('');

    wrap.innerHTML = termsHtml +
      '<div class="gradesum">' + comps.map(function (c) { return esc(c.name) + ' ' + esc(c.weight) + '%'; }).join(' · ') +
      (Number(state.settings.attendance_weight) > 0 ? ' · الحضور ' + esc(state.settings.attendance_weight) + '%' : '') +
      '</div>' +
      '<div class="gtablewrap"><table class="gtable"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      (closed
        ? '<div class="card" id="closedTermNote"><p class="muted small">الترم ده مقفول، فدرجاته بتتشاف بس ومحفوظة زي ما هي. لو محتاج تضيف أو تعدّل فيه، افتحه تاني من شاشة النتيجة.</p>' +
          '<div class="row"><button id="goReopenBtn" class="btn ghost wide">افتحه من النتيجة</button></div></div>'
        : '<div class="row" style="margin-top:10px"><button id="saveGradesBtn" class="btn primary wide">حفظ الدرجات</button></div>');

    Array.prototype.forEach.call(wrap.querySelectorAll('.chip[data-term]'), function (c) {
      c.onclick = async function () {
        state.term = c.getAttribute('data-term');
        await loadTerms();
        await renderGrades();
      };
    });
    if (closed) {
      var goBtn = el('goReopenBtn');
      if (goBtn) goBtn.onclick = async function () {
        go('final');
        await renderTermCard();
        var ft = el('finalTerm');
        await fillTermSelect();
        if (ft) ft.value = state.term;
        updateReopenRow();
        await renderFinal();
      };
      return;
    }
    Array.prototype.forEach.call(wrap.querySelectorAll('input.gscore'), function (inp) {
      inp.oninput = function () {
        var tr = inp.closest('tr');
        var sid = tr.getAttribute('data-sid');
        var comp = inp.getAttribute('data-comp');
        state.grades[sid] = state.grades[sid] || {};
        var v = inp.value.trim();
        state.grades[sid][comp] = v === '' ? null : num(v);
        var t = School.total(state.settings, state.grades[sid], null);
        tr.querySelector('.gtotal').textContent = t ? t.total : '—';
      };
    });
    el('saveGradesBtn').onclick = saveGrades;
  }

  async function saveGrades() {
    var btn = el('saveGradesBtn');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'بيحفظ…';
    var comps = state.settings.components || [];
    var rows = [];
    state.students.forEach(function (st) {
      var sc = state.grades[st.id] || {};
      comps.forEach(function (c) {
        var v = sc[c.key];
        if (v === undefined) return;
        rows.push({ student_id: st.id, component: c.key, score: v === null || v === '' ? null : v });
      });
    });
    try {
      await School.saveGrades(state.subjectId, state.term, rows);
      toast('الدرجات اتحفظت (' + rows.length + ')');
    } catch (e) {
      toast('مش قادر أحفظ: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'حفظ الدرجات';
    }
  }

  /* ---------------- settings (admin only) ---------------- */
  function openSettings() {
    if (!School.isAdmin()) return;
    var t = state.settings || { term: state.term || currentTerm(), max_score: 100, components: [{ key: 'final', name: 'الدرجة النهائية', max: 100, weight: 100 }], attendance_weight: 0 };
    var comps = Array.isArray(t.components) ? JSON.parse(JSON.stringify(t.components)) : [];

    function compRows() {
      return comps.map(function (c, i) {
        return '<div class="comprow" data-i="' + i + '">' +
          '<input class="cname" value="' + esc(c.name) + '" placeholder="اسم الجزء">' +
          '<input class="cmax" inputmode="decimal" value="' + esc(c.max) + '" placeholder="من">' +
          '<input class="cweight" inputmode="decimal" value="' + esc(c.weight) + '" placeholder="٪">' +
          '<button class="btn ghost cdel">✕</button></div>';
      }).join('');
    }
    openSheet(
      '<h3>إعدادات الترم</h3>' +
      '<label>الترم</label><input id="stTerm" value="' + esc(t.term) + '" dir="ltr">' +
      '<label>الدرجة النهائية للمادة</label><input id="stMax" inputmode="decimal" value="' + esc(t.max_score) + '">' +
      '<label>أجزاء الدرجة (الاسم · من كام · الوزن ٪)</label>' +
      '<div id="stComps">' + compRows() + '</div>' +
      '<div class="row"><button id="stAddComp" class="btn ghost">+ جزء</button></div>' +
      '<label>وزن الحضور ٪ (صفر = الحضور مش داخل في الدرجة)</label>' +
      '<input id="stAtt" inputmode="decimal" value="' + esc(t.attendance_weight) + '">' +
      '<div class="row" style="margin-top:12px"><button id="stSave" class="btn primary wide">حفظ الإعدادات</button></div>'
    );

    function readComps() {
      var out = [];
      Array.prototype.forEach.call(document.querySelectorAll('#stComps .comprow'), function (row) {
        var name = row.querySelector('.cname').value.trim();
        var max = num(row.querySelector('.cmax').value);
        var weight = num(row.querySelector('.cweight').value);
        if (!name || !max) return;
        out.push({ key: row.getAttribute('data-i') + '-' + (name.replace(/\s+/g, '_')), name: name, max: max, weight: weight || 0 });
      });
      return out;
    }
    function rebind() {
      Array.prototype.forEach.call(document.querySelectorAll('#stComps .cdel'), function (b) {
        b.onclick = function () {
          comps = readComps().filter(function (c, idx) {
            return idx !== Number(b.closest('.comprow').getAttribute('data-i'));
          });
          comps = comps.map(function (c, i) { return c; });
          document.getElementById('stComps').innerHTML = compRows();
          rebind();
        };
      });
    }
    rebind();
    el('stAddComp').onclick = function () {
      var cur = readComps();
      cur.push({ key: 'c' + cur.length, name: '', max: '', weight: '' });
      comps = cur;
      document.getElementById('stComps').innerHTML = compRows();
      rebind();
    };
    el('stSave').onclick = async function () {
      var payload = {
        subject_id: state.subjectId,
        term: el('stTerm').value.trim(),
        max_score: num(el('stMax').value) || 100,
        components: readComps(),
        attendance_weight: num(el('stAtt').value) || 0
      };
      if (!payload.term) { toast('اكتب الترم'); return; }
      if (!payload.components.length) { toast('لازم جزء واحد على الأقل'); return; }
      try {
        await School.saveTerm(payload);
        state.term = payload.term;
        closeSheet();
        await loadTerms();
        await renderGrades();
        toast('الإعدادات اتحفظت');
      } catch (e) {
        toast('مش قادر أحفظ: ' + e.message);
      }
    };
  }

  /* ---------------- new subject (admin) ---------------- */
  function openNewSubject() {
    var lecturers = School.staff.filter(function (s) { return s.role === 'lecturer'; });
    openSheet(
      '<h3>مادة جديدة</h3>' +
      '<label>اسم المادة</label><input id="nsName" placeholder="مثال: الكتاب المقدس">' +
      '<label>المحاضر</label><select id="nsLect"><option value="">— من غير محاضر —</option>' +
      lecturers.map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.name || l.email) + '</option>'; }).join('') +
      '</select>' +
      '<div class="row" style="margin-top:12px"><button id="nsSave" class="btn primary wide">إضافة</button></div>' +
      '<p class="muted small">بعد الإضافة، افتح المادة وظبط "إعدادات الترم" (الدرجة من كام والأجزاء).</p>'
    );
    el('nsSave').onclick = async function () {
      var name = el('nsName').value.trim();
      if (!name) { toast('اكتب اسم المادة'); return; }
      try {
        var picked = el('nsLect').value || '';
        var s = await School.createSubject({ name: name, lecturer_id: picked || null });
        if (s && picked) {
          try { await School.assignLecturer(s.id, picked); } catch (e) {}
        }
        closeSheet();
        await renderSubjects();
        if (s) { state.term = currentTerm(); openSubject(s.id); }
      } catch (e) {
        toast('مش قادر أضيف: ' + e.message);
      }
    };
  }

  /* ---------------- lecturers and permissions (admin) ---------------- */
  var PERMS = [
    { key: 'attendance', label: 'ياخد حضور وغياب', hint: 'يسكان الكروت ويشوف الحضور والتقارير' },
    { key: 'marks', label: 'يدخل درجات', hint: 'درجات مادته هو بس' },
    { key: 'students', label: 'يضيف ويعدّل طلاب', hint: 'يضيف أسماء أو يعدّل كود طالب' }
  ];

  async function renderStaff() {
    var box = el('staffList');
    if (!box) return;
    if (!School.isAdmin()) return;
    box.innerHTML = '<p class="muted small">بيحمّل…</p>';
    var rows;
    try { rows = await School.loadStaff(); } catch (e) {
      box.innerHTML = '<p class="muted small">' + esc(e.message) + '</p>';
      return;
    }
    var lecturers = rows.filter(function (r) { return r.role !== 'admin'; });
    if (!lecturers.length) {
      box.innerHTML = '<div class="card"><p class="muted">لسه مفيش محاضرين. ضيف واحد من المواد ← "+ حساب محاضر".</p></div>';
      return;
    }
    box.innerHTML = lecturers.map(function (r) {
      return '<div class="card">' +
        '<div class="subjrow"><div class="subjname">' + esc(r.name || r.email) + '</div>' +
        '<button class="btn ghost" data-prof="' + esc(r.id) + '">الملف</button></div>' +
        '<div class="muted small" dir="ltr" style="text-align:right">' + esc(r.email) + '</div>' +
        '<div class="permlist">' + PERMS.map(function (pm) {
          var on = !!r['perm_' + pm.key];
          return '<label class="permrow"><span><b>' + esc(pm.label) + '</b><span class="muted small">' + esc(pm.hint) + '</span></span>' +
            '<input type="checkbox" class="permsw" data-id="' + esc(r.id) + '" data-perm="' + esc(pm.key) + '"' + (on ? ' checked' : '') + '></label>';
        }).join('') + '</div></div>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-prof]'), function (b) {
      b.onclick = function () { openLecturerProfile(b.getAttribute('data-prof')); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('.permsw'), function (sw) {
      sw.onchange = async function () {
        var id = sw.getAttribute('data-id');
        var perm = sw.getAttribute('data-perm');
        var on = sw.checked;
        sw.disabled = true;
        try {
          await School.setPerm(id, perm, on);
          toast(on ? 'اتسمح' : 'اتقفل');
        } catch (e) {
          sw.checked = !on;
          toast('مش قادر: ' + (e.message || ''));
        } finally {
          sw.disabled = false;
        }
      };
    });
  }

  /* ---------------- one lecturer's profile (admin) ---------------- */
  function cairoDate(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
        timeZone: 'Africa/Cairo', day: '2-digit', month: 'long', year: 'numeric'
      }).format(new Date(iso));
    } catch (e) { return String(iso).slice(0, 10); }
  }

  async function openLecturerProfile(id) {
    var r = staffById(id);
    if (!r) { try { await School.loadStaff(); r = staffById(id); } catch (e) {} }
    if (!r) { toast('مش لاقي المحاضر'); return; }
    var created = cairoDate(r.created_at);
    // subjects on both sides: this lecturer's subjects, and the ones still free
    try { await School.loadSubjects(); } catch (e) {}
    await loadAssign();
    var subjectIds = Object.keys(state.assign).filter(function (sid) {
      return state.assign[sid].indexOf(id) >= 0;
    });
    var freeSubjects = (School.subjects || []).filter(function (sj) { return subjectIds.indexOf(sj.id) < 0; });
    openSheet(
      '<h3>ملف المحاضر</h3>' +
      '<label>الاسم</label><input id="lpName" value="' + esc(r.name || '') + '">' +
      '<label>البريد الإلكتروني</label>' +
      '<input dir="ltr" value="' + esc(r.email) + '" readonly style="background:#f4efe6">' +
      '<label>الدور</label>' +
      '<select id="lpRole">' +
        '<option value="lecturer"' + (r.role === 'admin' ? '' : ' selected') + '>محاضر</option>' +
        '<option value="admin"' + (r.role === 'admin' ? ' selected' : '') + '>مسؤول المركز</option>' +
      '</select>' +
      '<div class="muted small" style="margin-top:10px">اتعمل الحساب: ' + esc(created) + '</div>' +
      '<div class="cardtitle" style="margin-top:14px">المواد</div>' +
      '<div class="list" id="lpSubs">' + (subjectIds.length ? subjectIds.map(function (sid) {
        var sj = School.subjects.filter(function (x) { return x.id === sid; })[0];
        return '<div class="item"><div class="who"><div class="nm">' + esc(sj ? sj.name : 'مادة') + '</div></div>' +
          '<button class="mini" data-lpsub="' + esc(sid) + '">✕</button></div>';
      }).join('') : '<div class="muted small">مفيش مواد على المحاضر ده.</div>') + '</div>' +
      (freeSubjects.length ? '<div class="row" style="margin-top:8px"><select id="lpPick">' +
        freeSubjects.map(function (sj) {
          return '<option value="' + esc(sj.id) + '">' + esc(sj.name) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="row"><button id="lpAddSub" class="btn ghost wide">أضف مادة</button></div>' : '') +
      '<div class="cardtitle" style="margin-top:14px">الصلاحيات</div>' +
      '<div class="permlist">' + PERMS.map(function (pm) {
        var on = !!r['perm_' + pm.key];
        return '<label class="permrow"><span><b>' + esc(pm.label) + '</b>' +
          '<span class="muted small">' + esc(pm.hint) + '</span></span>' +
          '<input type="checkbox" id="lp_' + pm.key + '"' + (on ? ' checked' : '') + '></label>';
      }).join('') + '</div>' +
      '<div class="row" style="margin-top:12px"><button id="lpSave" class="btn primary wide">حفظ التعديلات</button></div>' +
      '<div class="row"><button id="lpPass" class="btn gold wide">باسورد جديد</button></div>' +
      '<div class="row"><button id="lpDel" class="btn danger wide">مسح المحاضر</button></div>' +
      '<div class="row"><button id="lpClose" class="btn ghost wide">إغلاق</button></div>'
    );
    el('lpClose').onclick = closeSheet;
    Array.prototype.forEach.call(document.querySelectorAll('#overlayBody [data-lpsub]'), function (b) {
      b.onclick = async function () {
        try {
          await School.unassignLecturer(b.getAttribute('data-lpsub'), id);
          toast('اتشالت من المحاضر'); openLecturerProfile(id);
        } catch (e) { toast('مش قادر: ' + (e.message || '')); }
      };
    });
    var addSub = el('lpAddSub');
    if (addSub) addSub.onclick = async function () {
      try {
        await School.assignLecturer(el('lpPick').value, id);
        toast('اتضافت للمحاضر'); openLecturerProfile(id);
      } catch (e) { toast('مش قادر: ' + (e.message || '')); }
    };
    el('lpSave').onclick = async function () {
      var name = el('lpName').value.trim();
      if (!name) { toast('اكتب الاسم'); return; }
      var btn = el('lpSave');
      btn.disabled = true;
      try {
        await School.saveLecturer(id, {
          name: name,
          role: el('lpRole').value,
          attendance: el('lp_attendance').checked,
          marks: el('lp_marks').checked,
          students: el('lp_students').checked
        });
        await School.load();
        closeSheet(); toast('اتحفظ'); renderStaff();
      } catch (e) {
        var m = e.message || '';
        if (/demote/i.test(m)) m = 'مش ممكن تشيل صلاحية المسؤول عن نفسك';
        toast('مش قادر: ' + m);
        btn.disabled = false;
      }
    };
    el('lpPass').onclick = async function () {
      var pw = suggestPassword();
      var btn = el('lpPass');
      btn.disabled = true;
      try {
        await School.setLecturerPassword(id, pw);
        openSheet(
          '<h3>باسورد جديد ✓</h3>' +
          '<p>باسورد <b>' + esc(r.name || r.email) + '</b> الجديد:</p>' +
          '<p dir="ltr" style="text-align:center;font-weight:700;font-size:20px;letter-spacing:1px">' + esc(pw) + '</p>' +
          '<p class="muted small">دي المرة الوحيدة اللي هتشوف فيها الباسورد — انسخه وابعته للمحاضر. لو ضاع، اعمل واحد جديد من هنا تاني.</p>' +
          '<div class="row"><button id="lpCopy" class="btn gold wide">انسخ الباسورد</button></div>' +
          '<div class="row"><button id="lpDone" class="btn ghost wide">تم</button></div>'
        );
        el('lpCopy').onclick = function () {
          try { navigator.clipboard.writeText(pw); toast('اتنسخ'); } catch (e) { toast('انسخه بإيدك'); }
        };
        el('lpDone').onclick = function () { closeSheet(); renderStaff(); };
      } catch (e) {
        toast('مش قادر: ' + (e.message || ''));
        btn.disabled = false;
      }
    };
    el('lpDel').onclick = function () {
      openSheet(
        '<h3>مسح المحاضر</h3>' +
        '<p>هيتشال حساب <b>' + esc(r.name || r.email) + '</b> خلاص، وكل المواد اللي كان عليها هتفضل موجودة بس من غير محاضر. مش هينفع يرجع.</p>' +
        '<div class="row"><button id="ldYes" class="btn danger wide">امسح الحساب</button></div>' +
        '<div class="row"><button id="ldNo" class="btn ghost wide">إلغاء</button></div>'
      );
      el('ldNo').onclick = function () { openLecturerProfile(id); };
      el('ldYes').onclick = async function () {
        try {
          await School.removeLecturer(id);
          await School.load();
          closeSheet(); toast('اتمسح'); renderStaff(); renderSubjects();
        } catch (e) {
          var m = e.message || '';
          if (/yourself/i.test(m)) m = 'مش ممكن تمسح حسابك انت';
          toast('مش قادر: ' + m);
        }
      };
    };
  }

  /* ---------------- add a lecturer account (admin) ---------------- */
  function suggestPassword() {
    var abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '', buf = new Uint8Array(12);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (var i = 0; i < 12; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < buf.length; j++) out += abc[buf[j] % abc.length];
    return out;
  }

  function openNewLecturer() {
    if (!School.isAdmin()) return;
    var pw = suggestPassword();
    openSheet(
      '<h3>حساب محاضر جديد</h3>' +
      '<label>الاسم</label><input id="nlName" placeholder="مثال: ميصائيل ميخائيل">' +
      '<label>البريد الإلكتروني</label><input id="nlEmail" dir="ltr" placeholder="name@hudoor.center">' +
      '<label>كلمة السر (هتدّيها للمحاضر)</label><input id="nlPass" dir="ltr" value="' + esc(pw) + '">' +
      '<div class="row" style="margin-top:12px"><button id="nlSave" class="btn primary wide">إنشاء الحساب</button></div>' +
      '<p class="muted small">المحاضر بيدخل بالإيميل وكلمة السر دي مرة واحدة على موبايله، وبعدها بيفضل داخل.</p>'
    );
    el('nlSave').onclick = async function () {
      var name = el('nlName').value.trim();
      var email = el('nlEmail').value.trim().toLowerCase();
      var pass = el('nlPass').value;
      if (!name) { toast('اكتب اسم المحاضر'); return; }
      if (email.indexOf('@') < 0) { toast('اكتب إيميل صح'); return; }
      if (pass.length < 8) { toast('كلمة السر 8 حروف على الأقل'); return; }
      var btn = el('nlSave');
      btn.disabled = true;
      btn.textContent = 'بيعمل…';
      try {
        var a = Store.Sync.adapter();
        await a.rest('rpc/create_lecturer', { method: 'POST', body: { p_email: email, p_password: pass, p_name: name } });
        await School.load();
        openSheet(
          '<h3>اتعمل ✓</h3>' +
          '<p>المحاضر: <b>' + esc(name) + '</b></p>' +
          '<p dir="ltr" style="text-align:center">' + esc(email) + '</p>' +
          '<p dir="ltr" style="text-align:center;font-weight:700">' + esc(pass) + '</p>' +
          '<p class="muted small">ابعتله الاتنين دول. يقدر يغيّر كلمة السر بعدين من إعدادات حسابه في قاعدة البيانات.</p>'
        );
        renderSubjects();
      } catch (e) {
        var msg = e.message || '';
        if (/email exists/i.test(msg)) msg = 'الإيميل ده متسجل قبل كده';
        else if (/not allowed/i.test(msg)) msg = 'مسموح للمسؤول بس';
        toast('مش قادر: ' + msg);
        btn.disabled = false;
        btn.textContent = 'إنشاء الحساب';
      }
    };
  }

  /* ---------------- final result (admin) ---------------- */
  async function renderFinal() {
    var box = el('finalWrap');
    box.innerHTML = '<p class="muted small">بيحمّل…</p>';
    try {
      await School.loadSubjects();
      await fillTermSelect();
      var term = el('finalTerm').value || currentTerm();
      el('finalTerm').value = term;
      var subs = School.subjects;
      var students = Store.activeStudents().slice().sort(function (a, b) {
        return Store.compareStudents(a, b);
      });
      var settingsBySubject = {}, gradesBySubject = {};
      for (var i = 0; i < subs.length; i++) {
        var ts = await School.terms(subs[i].id);
        var st = ts.filter(function (x) { return x.term === term; })[0];
        if (!st) continue;
        settingsBySubject[subs[i].id] = st;
        gradesBySubject[subs[i].id] = await School.grades(subs[i].id, term);
      }
      var active = Object.keys(settingsBySubject);
      if (!active.length) {
        box.innerHTML = '<div class="card"><p class="muted">مفيش مواد ليها إعدادات في الترم ' + esc(term) + '.</p></div>';
        return;
      }
      var att = {};
      try { att = await School.attendanceMap('2000-01-01', '2100-01-01'); } catch (e) { att = {}; }
      // how many days the school actually recorded anything, for the attendance score
      var allDays = {};
      Object.keys(att).forEach(function (sid) { Object.keys(att[sid] || {}).forEach(function (d) { allDays[d] = 1; }); });
      var totalDays = Object.keys(allDays).length;
      var sumMax = 0;
      active.forEach(function (sid) { sumMax += Number(settingsBySubject[sid].max_score) || 0; });
      // how many marks attendance is worth, set by the admin from this screen
      var attMax = 100;
      try { attMax = await School.attendanceMax(); } catch (e) { attMax = 100; }

      var head = '<tr><th class="stname">الطالب</th>' + active.map(function (sid) {
        var s = subs.filter(function (x) { return x.id === sid; })[0];
        return '<th>' + esc(s ? s.name : '') + '<div class="thsub">من ' + esc(settingsBySubject[sid].max_score) + '</div></th>';
      }).join('') + '<th>الحضور<div class="thsub">من ' + attMax + '</div></th>' +
      '<th>المجموع<div class="thsub">من ' + (sumMax + attMax) + '</div></th></tr>';

      var body = students.map(function (st) {
        var sum = 0, any = false, cells = '';
        active.forEach(function (sid) {
          var rows = gradesBySubject[sid] || [];
          var sc = {};
          rows.forEach(function (r) { if (r.student_id === st.id) sc[r.component] = r.score; });
          var t = School.total(settingsBySubject[sid], sc, null);
          cells += '<td>' + (t && t.total !== null ? t.total : '—') + '</td>';
          if (t && t.total !== null) { sum += Number(t.total) || 0; any = true; }
        });
        // attendance sits on its own, out of 100, and is added to the subjects at the end
        var presentDays = Object.keys((att[st.id] || {})).length;
        var attPts = totalDays ? Math.round((presentDays / totalDays) * attMax * 10) / 10 : 0;
        var grand = any ? Math.round((sum + attPts) * 10) / 10 : null;
        return '<tr><td class="stname"><div class="nm">' + esc(st.name) + '</div><div class="muted small">' + esc(st.code) + '</div></td>' +
          cells +
          '<td>' + (totalDays ? attPts + '<div class="muted small">' + presentDays + '/' + totalDays + '</div>' : '—') + '</td>' +
          '<td class="gtotal">' + (grand === null ? '—' : grand) + '</td></tr>';
      }).join('');

      box.innerHTML = '<div class="row" style="margin-bottom:8px">' +
          '<button id="attMaxBtn" class="btn ghost">الحضور من ' + attMax + ' درجة · تغيير</button></div>' +
        '<div id="attMaxEdit" class="hidden card" style="margin:0 0 10px">' +
          '<label>الحضور بيتحسب من كام درجة؟</label>' +
          '<div class="row"><input id="attMaxVal" type="number" inputmode="numeric" min="0" max="1000" value="' + attMax + '">' +
          '<button id="attMaxSave" class="btn">احفظ</button></div>' +
          '<p class="muted small">بيتطبق على جدول النتايج وصفحة الطالب في نفس اللحظة.</p>' +
        '</div>' +
        '<div class="gtablewrap"><table class="gtable"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
        '<p class="muted small">المجموع = درجات المواد + الحضور. الحضور في عمود لوحده من ' + attMax + '، وبيتحسب على نسبة أيام الحضور من أيام المركز (' +
        (totalDays ? totalDays + ' يوم مسجل' : 'مفيش أيام مسجلة') + ')، وبيتضاف على مجموع المواد في الآخر.</p>';

      var amBtn = document.getElementById('attMaxBtn');
      var amEdit = document.getElementById('attMaxEdit');
      if (amBtn) amBtn.onclick = function () { amEdit.classList.toggle('hidden'); };
      var amSave = document.getElementById('attMaxSave');
      if (amSave) amSave.onclick = async function () {
        var n = Number(document.getElementById('attMaxVal').value);
        try {
          await School.setAttendanceMax(n);
          renderFinal();
        } catch (e) { alert(e.message || 'مش قادر أحفظ'); }
      };
    } catch (e) {
      box.innerHTML = '<p class="muted small">' + esc(e.message) + '</p>';
    }
  }

  /* ---- term lifecycle ---- */
  async function fillTermSelect() {
    var sel = el('finalTerm');
    if (!sel) return;
    var terms = [];
    try { terms = await School.allTerms(); } catch (e) { terms = []; }
    if (!terms.length) {
      sel.innerHTML = '<option value="' + esc(currentTerm()) + '">' + esc(currentTerm()) + '</option>';
      return;
    }
    var keep = sel.value;
    sel.innerHTML = terms.map(function (t) {
      return '<option value="' + esc(t.key) + '">' + esc(t.label + ' ' + t.academic_year) +
        (t.status === 'closed' ? ' (مقفول)' : '') + '</option>';
    }).join('');
    if (keep) sel.value = keep;
    if (!sel.value && terms[0]) sel.value = terms[0].key;
    termRows = terms;
    sel.onchange = updateReopenRow;
    updateReopenRow();
  }

  /* a closed term is not a dead end: admin can put it back to editable */
  var termRows = [];
  function updateReopenRow() {
    var row = el('reopenRow'), sel = el('finalTerm');
    if (!row || !sel) return;
    var cur = termRows.filter(function (x) { return x.key === sel.value; })[0];
    var show = !!(cur && cur.status === 'closed' && School.isAdmin());
    row.classList.toggle('hidden', !show);
    if (!show) return;
    var btn = el('reopenTermBtn');
    btn.textContent = 'إعادة فتح ' + cur.label + ' للتعديل';
    btn.onclick = function () { askReopen(cur); };
  }
  function askReopen(term) {
    var name = term.label + ' · ' + term.academic_year;
    openSheet(
      '<h3>ترجع ' + esc(name) + ' للتعديل؟</h3>' +
      '<p class="muted small">هيرجع مفتوح تقدر تضيف وتعدل في درجاته، ودرجاته مش هتتلمس. الترم المفتوح دلوقتي هيتقفل، وتقدر ترجعه بنفس الطريقة.</p>' +
      '<div class="row"><button id="reopenYes" class="btn primary wide">أيوه، افتحه للتعديل</button></div>' +
      '<div class="row"><button id="reopenNo" class="btn ghost wide">لا، سيبه مقفول</button></div>'
    );
    el('reopenNo').onclick = closeSheet;
    el('reopenYes').onclick = async function () {
      closeSheet();
      try {
        var r = await School.reopenTerm(term.id);
        toast('اتفتح ' + name + ' للتعديل' + (r && r.closed_other ? ' — واتقفل ' + r.closed_other : ''));
        await renderTermCard();
        await fillTermSelect();
        var ft = el('finalTerm');
        if (ft && School.activeTermKey()) ft.value = School.activeTermKey();
        updateReopenRow();
        await renderFinal();
      } catch (e) { alert(e.message || 'مش قادر أفتح الترم'); }
    };
  }

  async function renderTermCard() {
    var box = el('termActions'), state = el('termState');
    if (!box || !state) return;
    state.textContent = 'بيحمّل…';
    box.innerHTML = '';
    try {
      var t = await School.loadActiveTerm();
      if (t && t.key) {
        state.textContent = t.label + ' · ' + (t.year || t.academic_year) + ' — مفتوح';
        if (School.isAdmin()) {
          box.innerHTML = '<button id="closeTermBtn" class="btn ghost">اقفل الترم وابدأ اللي بعده</button>';
          el('closeTermBtn').onclick = function () {
            openSheet(
              '<h3>تقفل ' + esc(t.label + ' · ' + (t.year || t.academic_year)) + '؟</h3>' +
              '<p class="muted small">هيتأرشف زي ما هو ودرجاته بتفضل مكانها، والترم اللي بعده هيتفتح وياخد إعدادات المواد. لو قفلته بالغلط تقدر ترجعه للتعديل من قايمة الترمات.</p>' +
              '<div class="row"><button id="closeTermYes" class="btn primary wide">أيوه، اقفل ' + esc(t.label) + '</button></div>' +
              '<div class="row"><button id="closeTermNo" class="btn ghost wide">لا، رجّعني</button></div>'
            );
            el('closeTermNo').onclick = closeSheet;
            el('closeTermYes').onclick = async function () {
              closeSheet();
              try {
                await School.closeTerm(t.id);
                var nt = await School.startNextTerm();
                toast('اتقفل ' + t.label + ' وبدأ ' + (nt && nt.label ? nt.label : 'ترم جديد'));
                await renderTermCard();
                await fillTermSelect();
                var ftSel = el('finalTerm');
                if (ftSel && School.activeTermKey()) ftSel.value = School.activeTermKey();
                updateReopenRow();
                await renderFinal();
              } catch (e) { alert(e.message || 'مش قادر أقفل الترم'); }
            };
          };
        }
      } else {
        state.textContent = 'مفيش ترم مفتوح';
        if (School.isAdmin()) {
          box.innerHTML = '<button id="startTermBtn" class="btn">ابدأ ترم جديد</button>';
          el('startTermBtn').onclick = async function () {
            try {
              var nt = await School.startNextTerm();
              toast('بدأ ' + (nt && nt.label ? nt.label + ' · ' + nt.year : 'ترم جديد'));
              await renderTermCard();
              await fillTermSelect();
              var ftSel = el('finalTerm');
              if (ftSel && School.activeTermKey()) ftSel.value = School.activeTermKey();
              await renderFinal();
            } catch (e) { alert(e.message || 'مش قادر أبدأ ترم'); }
          };
        }
      }
    } catch (e) {
      state.textContent = 'مش قادر أقرأ الترم';
    }
  }

  /* ---- the yearly result: both terms of a year in one table ---- */
  async function renderYear() {
    var box = el('finalWrap');
    box.innerHTML = '<p class="muted small">بيحمّل…</p>';
    try {
      await School.loadSubjects();
      var active = School.activeTerm();
      var year = active && active.year ? active.year : String(currentTerm()).split(' · ')[0];
      var terms = await School.termsOfYear(year);
      if (!terms || !terms.length) {
        box.innerHTML = '<div class="card"><p class="muted">مفيش ترمات للسنة ' + esc(year) + '.</p></div>';
        return;
      }
      var allST = await School.allSubjectTerms();
      var allG = await School.allGrades();
      var subs = School.subjects;
      var students = Store.activeStudents().slice().sort(function (a, b) { return Store.compareStudents(a, b); });

      var setByTerm = {}, marks = {};
      terms.forEach(function (t) { setByTerm[t.key] = {}; marks[t.key] = {}; });
      allST.forEach(function (r) { if (setByTerm[r.term]) setByTerm[r.term][r.subject_id] = r; });
      allG.forEach(function (g) {
        if (!marks[g.term]) return;
        var bySub = marks[g.term][g.subject_id] || (marks[g.term][g.subject_id] = {});
        var bySt = bySub[g.student_id] || (bySub[g.student_id] = {});
        bySt[g.component] = g.score;
      });

      var activeSubs = subs.filter(function (s) {
        return terms.some(function (t) { return setByTerm[t.key][s.id]; });
      });
      if (!activeSubs.length) {
        box.innerHTML = '<div class="card"><p class="muted">مفيش مواد ليها إعدادات في السنة ' + esc(year) + '.</p></div>';
        return;
      }

      var attMax = 100;
      try { attMax = await School.attendanceMax(); } catch (e) { attMax = 100; }
      var att = {};
      try { att = await School.attendanceMap('2000-01-01', '2100-01-01'); } catch (e) { att = {}; }
      var allDays = {};
      Object.keys(att).forEach(function (sid) { Object.keys(att[sid] || {}).forEach(function (d) { allDays[d] = 1; }); });
      var totalDays = Object.keys(allDays).length;

      var sumYearMax = 0;
      activeSubs.forEach(function (s) {
        var m = 0;
        terms.forEach(function (t) { var st = setByTerm[t.key][s.id]; if (st) m += Number(st.max_score) || 0; });
        sumYearMax += m;
      });

      var h1 = '<tr><th class="stname" rowspan="2">الطالب</th>' +
        activeSubs.map(function (s) {
          return '<th colspan="' + terms.length + '">' + esc(s.name) + '</th>';
        }).join('') +
        '<th rowspan="2">الحضور<div class="thsub">من ' + attMax + '</div></th>' +
        '<th rowspan="2">المجموع<div class="thsub">من ' + (sumYearMax + attMax) + '</div></th></tr>';
      var h2 = '<tr>' + activeSubs.map(function () {
        return terms.map(function (t) { return '<th>' + esc(t.label) + '</th>'; }).join('');
      }).join('') + '</tr>';

      var body = students.map(function (st) {
        var yearSum = 0, any = false, cells = '';
        activeSubs.forEach(function (s) {
          terms.forEach(function (t) {
            var set = setByTerm[t.key][s.id];
            if (!set) { cells += '<td>—</td>'; return; }
            var sc = (marks[t.key][s.id] || {})[st.id] || {};
            var tot = School.total(set, sc, null);
            cells += '<td>' + (tot ? tot.total : '—') + '</td>';
            if (tot) { yearSum += Number(tot.total) || 0; any = true; }
          });
        });
        var presentDays = Object.keys(att[st.id] || {}).length;
        var attPts = totalDays ? Math.round((presentDays / totalDays) * attMax * 10) / 10 : 0;
        var grand = any ? Math.round((yearSum + attPts) * 10) / 10 : null;
        return '<tr><td class="stname"><div class="nm">' + esc(st.name) + '</div><div class="muted small">' + esc(st.code) + '</div></td>' +
          cells +
          '<td>' + (totalDays ? attPts + '<div class="muted small">' + presentDays + '/' + totalDays + '</div>' : '—') + '</td>' +
          '<td class="gtotal">' + (grand === null ? '—' : grand) + '</td></tr>';
      }).join('');

      box.innerHTML = '<div class="gtablewrap"><table class="gtable"><thead>' + h1 + h2 + '</thead><tbody>' + body + '</tbody></table></div>' +
        '<p class="muted small">نتيجة السنة ' + esc(year) + ' = ' + terms.map(function (t) { return esc(t.label); }).join(' + ') +
        ' لكل مادة، والحضور في عمود لوحده من ' + attMax + ' على كل أيام المركز (' +
        (totalDays ? totalDays + ' يوم مسجل' : 'مفيش أيام مسجلة') + ')، وبيتضاف على مجموع المواد في الآخر.</p>';
    } catch (e) {
      box.innerHTML = '<p class="muted small">' + esc(e.message) + '</p>';
    }
  }

  return {
    renderSubjects: renderSubjects,
    renderGrades: renderGrades,
    openSubject: openSubject,
    openSettings: openSettings,
    openNewSubject: openNewSubject,
    openNewLecturer: openNewLecturer,
    renderFinal: renderFinal,
    renderYear: renderYear,
    renderTermCard: renderTermCard,
    renderStaff: renderStaff,
    currentTerm: currentTerm
  };
})();
