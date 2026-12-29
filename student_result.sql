-- The student's own result, keyed by the code inside their QR.
-- SECURITY DEFINER so a student needs no account; granted to anon.
create or replace function public.student_result(p_code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  st public.students;
  subs jsonb;
  present_days int;
  all_days int;
begin
  select * into st from public.students s
   where upper(trim(s.code)) = upper(trim(coalesce(p_code, ''))) and coalesce(s.active, true)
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
    'student', jsonb_build_object('name', st.name, 'code', st.code),
    'subjects', subs,
    'attendance', jsonb_build_object('present', present_days, 'days', all_days)
  );
end $$;

revoke all on function public.student_result(text) from public;
grant execute on function public.student_result(text) to anon, authenticated;
