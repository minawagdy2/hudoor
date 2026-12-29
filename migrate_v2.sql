-- hudoor v2: students get a permanent id; the QR code becomes an editable label
drop table if exists public.attendance cascade;
drop table if exists public.students cascade;

create table public.students (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.attendance (
  day date not null,
  student_id uuid not null references public.students(id) on delete cascade,
  code text,
  at timestamptz not null default now(),
  by_name text,
  primary key (day, student_id)
);

create index attendance_student_idx on public.attendance (student_id);

alter table public.students enable row level security;
alter table public.attendance enable row level security;

drop policy if exists students_read on public.students;
drop policy if exists students_write on public.students;
drop policy if exists students_edit on public.students;
drop policy if exists attendance_read on public.attendance;
drop policy if exists attendance_write on public.attendance;
drop policy if exists attendance_delete on public.attendance;

create policy students_read on public.students for select to anon, authenticated using (true);
create policy students_write on public.students for insert to anon, authenticated with check (true);
create policy students_edit on public.students for update to anon, authenticated using (true) with check (true);

create policy attendance_read on public.attendance for select to anon, authenticated using (true);
create policy attendance_write on public.attendance for insert to anon, authenticated with check (true);
create policy attendance_delete on public.attendance for delete to anon, authenticated using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.students to anon, authenticated;
grant select, insert, delete on public.attendance to anon, authenticated;

notify pgrst, 'reload schema';
