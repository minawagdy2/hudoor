-- How many marks attendance is worth, set by the centre's admin.
-- One row per setting, so the admin results table and the student page
-- read the same number.
create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select to authenticated using (true);
grant select on public.app_settings to authenticated;
insert into public.app_settings(key, value) values ('attendance_max', '100')
  on conflict (key) do nothing;

create or replace function public.set_attendance_max(p_max int)
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare me public.staff;
begin
  select * into me from public.staff where id = auth.uid();
  if me.id is null or me.role <> 'admin' then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_max is null or p_max < 0 or p_max > 1000 then
    raise exception 'attendance marks must be between 0 and 1000';
  end if;
  insert into public.app_settings(key, value, updated_at)
    values ('attendance_max', p_max::text, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  return p_max;
end $$;

revoke all on function public.set_attendance_max(int) from public;
grant execute on function public.set_attendance_max(int) to authenticated;

-- student_result now reports the attendance maximum so the student page
-- shows the same scale as the admin table.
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
  att_max int;
begin
  select * into st from public.students s
   where upper(trim(s.code)) = upper(trim(coalesce(p_code, ''))) and coalesce(s.active, true)
   limit 1;
  if st.id is null then
    return jsonb_build_object('ok', false);
  end if;

  select count(*) into present_days from public.attendance a where a.student_id = st.id;
  select count(distinct a.day) into all_days from public.attendance a;
  select coalesce(max(value::int), 100) into att_max from public.app_settings where key = 'attendance_max';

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
    'attendance', jsonb_build_object('present', present_days, 'days', all_days, 'max', att_max)
  );
end $$;

revoke all on function public.student_result(text) from public;
grant execute on function public.student_result(text) to anon, authenticated;
notify pgrst, 'reload schema';
