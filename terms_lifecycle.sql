-- Terms: a year holds الترم الأول and الترم الثاني. The text `term` column that the app
-- already uses becomes the term's key, so no screen has to change how it filters.
alter table public.terms add column if not exists key text;
update public.terms set key = academic_year || ' · ' || label where key is null;
alter table public.terms alter column key set not null;
create unique index if not exists terms_key_uidx on public.terms(key);

-- the one term that exists keeps its marks: only the label of its key changes
update public.subject_terms set term = (select key from public.terms where academic_year = subject_terms.term and seq = 1)
 where term not like '% · %';
update public.grades set term = (select key from public.terms where academic_year = grades.term and seq = 1)
 where term not like '% · %';

create or replace function public.active_term()
returns jsonb language sql security definer set search_path to 'public' as $$
  select coalesce((
    select jsonb_build_object('id', t.id, 'key', t.key, 'year', t.academic_year,
                               'seq', t.seq, 'label', t.label, 'status', t.status)
      from public.terms t where t.status = 'open'
     order by t.academic_year desc, t.seq desc limit 1), '{}'::jsonb);
$$;
revoke all on function public.active_term() from public;
grant execute on function public.active_term() to authenticated;

create or replace function public.terms_of_year(p_year text)
returns jsonb language sql security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'year', t.academic_year,
            'seq', t.seq, 'label', t.label, 'status', t.status) order by t.seq), '[]'::jsonb)
    from public.terms t where t.academic_year = p_year;
$$;
revoke all on function public.terms_of_year(text) from public;
grant execute on function public.terms_of_year(text) to authenticated;

create or replace function public.close_term(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.staff; t public.terms;
begin
  select * into me from public.staff where id = auth.uid();
  if me.id is null or me.role <> 'admin' then raise exception 'admin only' using errcode = '42501'; end if;
  select * into t from public.terms where id = p_id;
  if t.id is null then raise exception 'no such term'; end if;
  if t.status <> 'open' then raise exception 'الترم ده مقفول بالفعل'; end if;
  update public.terms set status = 'closed', closed_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', 'closed');
end $$;
revoke all on function public.close_term(uuid) from public;
grant execute on function public.close_term(uuid) to authenticated;

-- closes nothing; opens the next term of the same year (or the first term of the next year)
create or replace function public.start_next_term()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  me public.staff;
  open_ct int;
  last public.terms;
  new_year text;
  new_seq int;
  new_label text;
  new_key text;
  created public.terms;
begin
  select * into me from public.staff where id = auth.uid();
  if me.id is null or me.role <> 'admin' then raise exception 'admin only' using errcode = '42501'; end if;
  select count(*) into open_ct from public.terms where status = 'open';
  if open_ct > 0 then raise exception 'فيه ترم مفتوح بالفعل — اقفله الأول'; end if;

  select * into last from public.terms order by academic_year desc, seq desc limit 1;
  if last.id is null then
    new_year := to_char(now() at time zone 'Africa/Cairo', 'YYYY') || '/' ||
                (to_char(now() at time zone 'Africa/Cairo', 'YYYY')::int + 1);
    new_seq := 1;
  elsif last.seq < 2 then
    new_year := last.academic_year; new_seq := last.seq + 1;
  else
    new_year := split_part(last.academic_year, '/', 2) || '/' ||
                (split_part(last.academic_year, '/', 2)::int + 1);
    new_seq := 1;
  end if;

  new_label := case when new_seq = 1 then 'الترم الأول' else 'الترم ' ||
                 (case new_seq when 2 then 'الثاني' when 3 then 'الثالث' else new_seq::text end) end;
  new_key := new_year || ' · ' || new_label;

  insert into public.terms(academic_year, seq, label, status, key)
    values (new_year, new_seq, new_label, 'open', new_key)
    returning * into created;

  -- copy each subject's settings forward so nothing has to be re-entered; marks stay where they are
  insert into public.subject_terms(subject_id, term, max_score, components, attendance_weight, term_id)
  select st.subject_id, new_key, st.max_score, st.components, st.attendance_weight, created.id
    from public.subject_terms st
   where st.term_id = last.id
  on conflict (subject_id, term) do nothing;

  return jsonb_build_object('ok', true, 'id', created.id, 'key', created.key,
                            'year', created.academic_year, 'seq', created.seq, 'label', created.label);
end $$;
revoke all on function public.start_next_term() from public;
grant execute on function public.start_next_term() to authenticated;

notify pgrst, 'reload schema';
