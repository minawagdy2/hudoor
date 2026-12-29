# Terms and the yearly result — plan for the next run

His words: "دلوقتي بقى نفترض ان الترم دا خلص وعايز ابدأ ترم جديد بدرجات جديدة وفي الاخر اجمع درجات
التيرمين في السنة في نتيجة واحدة".

Parent told him: each term holds its own subjects and grades, closing a term archives it as-is, the
next term starts clean, and a "نتيجة السنة" page combines the two terms into one result.

## What exists today (verified against the live DB, 29 Dec)

- `subject_terms(subject_id, term, max_score, components, attendance_weight)`. `term` is a school
  year string: the single row in the database reads `2026/2027`.
- `grades(..., term, component, score)`: also keyed by the same year string. Currently 0 rows.
- `schoolui.js currentTerm()` derives that year string from the date (September starts a new year).
- The النتيجة screen has a free-text year box (`#finalTerm`).
- So grades are already term-scoped; there is no term *within* a year yet, and no lifecycle.

## Decision to confirm with him (parent already has it)

A year holds الترم الأول and الترم الثاني. Yearly result = both terms of the same academic year.
If he means something else by "الترمين", follow his wording.

## Schema

```sql
create table public.terms (
  id uuid primary key default gen_random_uuid(),
  academic_year text not null,          -- '2026/2027'
  seq int not null,                     -- 1, 2
  label text not null,                  -- 'الترم الأول'
  status text not null default 'open',  -- open | closed
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (academic_year, seq)
);
alter table public.subject_terms add column term_id uuid references public.terms(id);
alter table public.grades        add column term_id uuid references public.terms(id);
```
Backfill: one row `('2026/2027', 1, 'الترم الأول', 'open')`, then set `term_id` on every existing
`subject_terms` row and grade whose `term = '2026/2027'`. Keep the text `term` columns so nothing
breaks; new code reads `term_id` with a fallback to the text.

## RPCs (security definer, admin only for the writes)

- `current_term()` → the open term (id, year, seq, label).
- `close_term(p_id)` → refuse if not open; set status closed, closed_at now.
- `start_next_term()` → requires no open term; next seq in the same year (or seq 1 of the next year
  when the last was 2); copies each subject's `subject_terms` settings (max_score, components,
  attendance_weight) from the last closed term into the new one; never touches grades.
- `year_result(p_year)` → per student, per subject, per term totals plus the year total and
  attendance per term and for the year. Lecturers see only their own subject (same rule as today).

## UI

- النتيجة / الإعدادات: a card "الترم" showing the open term, with "اقفل الترم وابدأ اللي بعده"
  (admin only, with a confirm that says the closed term keeps its marks).
- النتيجة: the term selector becomes a list of real terms instead of a free-text year.
- New screen "نتيجة السنة": pick a year, one row per student, columns grouped by term, year total at
  the end. Same table style as النتيجة, and the attendance column respects `attendance_max`.

## Rules to keep

- Nothing gets deleted: closing is a label. His 5 students, 3 subjects and the open 2026/2027 term
  stay exactly as they are.
- Attendance maximum is one centre setting (`app_settings.attendance_max`, default 100), read by the
  admin table, the grand total and `student_result` for the student page. Do not add a second copy.
- Verify in a browser at 390 and 320 and screenshot the term switch, the archived term and the
  yearly result before reporting.
