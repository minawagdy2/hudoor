-- The student page must not be enumerable by a short, sequential student number.
-- Every student gets an unguessable public code: the QR carries it, the card prints it,
-- and the student page accepts only that. The short number stays a staff label.

alter table public.students add column if not exists public_code text;

update public.students
   set public_code = substr(md5(id::text || random()::text || clock_timestamp()::text), 1, 12)
 where public_code is null or length(public_code) < 10;

alter table public.students
  alter column public_code set default substr(md5(random()::text || clock_timestamp()::text), 1, 12);

alter table public.students alter column public_code set not null;

create unique index if not exists students_public_code_uidx on public.students(public_code);

-- only the long public code opens a result; a short number returns nothing at all
create or replace function public.student_result(p_code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  st public.students;
  k text;
  subs jsonb;
  present_days int;
  all_days int;
begin
  k := lower(regexp_replace(coalesce(p_code, ''), '[\s\-]', '', 'g'));
  if length(k) < 10 then
    return jsonb_build_object('ok', false);
  end if;

  select * into st from public.students s
   where lower(s.public_code) = k and coalesce(s.active, true)
   limit 1;
  if st.id is null then
    return jsonb_build_object('ok', false);
  end if;

  select count(*) into present_days from public.attendance a where a.student_id = st.id;
  select count(distinct a.day) into all_days from public.attendance a;

  select coalesce(jsonb_agg(x order by x->>'subject'), '[]'::jsonb) into subs from (
    select jsonb_build_object(
      'subject', s.name,
      'term', t.term,
      'max', t.max_score,
      'components', t.components,
      'scores', coalesce((
        select jsonb_object_agg(g.component, g.score)
          from public.grades g
         where g.subject_id = s.id and g.student_id = st.id and g.term = t.term
      ), '{}'::jsonb)
    ) as x
    from public.subjects s
    join public.subject_terms t on t.subject_id = s.id
  ) q;

  return jsonb_build_object(
    'ok', true,
    'student', jsonb_build_object('name', st.name),
    'subjects', subs,
    'attendance', jsonb_build_object('present', present_days, 'days', all_days)
  );
end $$;

revoke all on function public.student_result(text) from public;
grant execute on function public.student_result(text) to anon, authenticated;

notify pgrst, 'reload schema';
