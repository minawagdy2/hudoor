-- Reopening a term: closing protects marks from a stray tap, it must never be a dead end.
-- Admin only. Reopening returns the term to editable and, because the app keeps exactly one
-- open term, closes whichever other term was open (nothing is deleted, it can be reopened too).

create or replace function public.reopen_term(p_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare me public.staff; t public.terms; other public.terms;
begin
  select * into me from public.staff where id = auth.uid();
  if me.id is null or me.role <> 'admin' then raise exception 'admin only' using errcode = '42501'; end if;
  select * into t from public.terms where id = p_id;
  if t.id is null then raise exception 'مفيش ترم بالرقم ده'; end if;
  if t.status = 'open' then raise exception 'الترم ده مفتوح بالفعل'; end if;
  select * into other from public.terms
   where status = 'open' and id <> p_id
   order by academic_year desc, seq desc limit 1;
  update public.terms set status = 'open', closed_at = null where id = p_id;
  if other.id is not null then
    update public.terms set status = 'closed', closed_at = now() where id = other.id;
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'key', t.key,
                            'closed_other', coalesce(other.key, ''));
end $$;
revoke all on function public.reopen_term(uuid) from public;
grant execute on function public.reopen_term(uuid) to authenticated;

-- A closed term's marks are locked in the database too, not only on the screen.
create or replace function public.guard_closed_term()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare st text;
begin
  select t.status into st from public.terms t
   where (new.term_id is not null and t.id = new.term_id)
      or (new.term_id is null and t.key = new.term)
   limit 1;
  if st = 'closed' then
    raise exception 'الترم ده مقفول — افتحه تاني قبل ما تعدل درجاته' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists grades_guard_closed on public.grades;
create trigger grades_guard_closed before insert or update on public.grades
  for each row execute function public.guard_closed_term();

notify pgrst, 'reload schema';
