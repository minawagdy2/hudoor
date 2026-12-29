-- Groundwork only: a real term record beside the existing year string, so a term can
-- later be closed and archived. Nothing is deleted and no screen changes yet.
-- The text `term` columns stay exactly as they are; term_id is nullable and additive.
create table if not exists public.terms (
  id uuid primary key default gen_random_uuid(),
  academic_year text not null,
  seq int not null,
  label text not null,
  status text not null default 'open',
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (academic_year, seq)
);
alter table public.terms enable row level security;
drop policy if exists terms_read on public.terms;
create policy terms_read on public.terms for select to authenticated using (true);
grant select on public.terms to authenticated;

alter table public.subject_terms add column if not exists term_id uuid references public.terms(id);
alter table public.grades        add column if not exists term_id uuid references public.terms(id);

-- the year that is already in use becomes one open term, labelled as the first
insert into public.terms(academic_year, seq, label, status)
select distinct t.term, 1, 'الترم الأول', 'open' from public.subject_terms t
on conflict (academic_year, seq) do nothing;

update public.subject_terms st set term_id = tm.id
  from public.terms tm
 where st.term_id is null and tm.academic_year = st.term and tm.seq = 1;

update public.grades g set term_id = tm.id
  from public.terms tm
 where g.term_id is null and tm.academic_year = g.term and tm.seq = 1;

notify pgrst, 'reload schema';
