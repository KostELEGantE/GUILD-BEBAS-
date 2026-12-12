-- Report carry dungeon Calamity Zone (Cursed Mausoleum): siapa sudah clear dungeon apa, tingkat berapa
create table if not exists public.carry_reports (
  id bigserial primary key,
  dungeon text not null check (dungeon in ('awakening', 'tomb_king', 'blood_knight', 'abyssal', 'hound')),
  difficulty smallint not null check (difficulty between 1 and 5), -- 1 Common, 2 Hard, 3 Nightmare, 4 Hell, 5 Endless
  carrier_id bigint references public.members(id) on delete set null,
  cleared_on date not null default ((now() at time zone 'Asia/Jakarta')::date),
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.carry_clears (
  report_id bigint not null references public.carry_reports(id) on delete cascade,
  member_id bigint not null references public.members(id) on delete cascade,
  primary key (report_id, member_id)
);
create index if not exists carry_clears_member_idx on public.carry_clears(member_id);
alter table public.carry_reports enable row level security;
alter table public.carry_clears enable row level security;
drop policy if exists read on public.carry_reports;
create policy read on public.carry_reports for select using ((select public.can_view_guild()));
drop policy if exists read on public.carry_clears;
create policy read on public.carry_clears for select using ((select public.can_view_guild()));

-- tambah report (semua member yang bisa melihat guild)
create or replace function public.add_carry_report(p_dungeon text, p_difficulty int, p_carrier_id bigint, p_member_ids bigint[], p_cleared_on date default null, p_note text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null or not public.can_view_guild() or public.is_banned() then raise exception 'Tidak punya akses'; end if;
  if coalesce(array_length(p_member_ids, 1), 0) = 0 then raise exception 'Pilih minimal 1 pemain'; end if;
  if array_length(p_member_ids, 1) > 20 then raise exception 'Maksimal 20 pemain per report'; end if;
  insert into public.carry_reports (dungeon, difficulty, carrier_id, cleared_on, note)
  values (p_dungeon, p_difficulty, p_carrier_id, coalesce(p_cleared_on, (now() at time zone 'Asia/Jakarta')::date), nullif(btrim(p_note), ''))
  returning id into v_id;
  insert into public.carry_clears (report_id, member_id)
  select v_id, x from (select distinct unnest(p_member_ids) x) s where exists (select 1 from public.members m where m.id = s.x);
  return v_id;
end $$;

-- hapus report: pembuat report atau moderator
create or replace function public.delete_carry_report(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or exists (select 1 from public.carry_reports where id = p_id and created_by = auth.uid())) then
    raise exception 'Hanya pembuat report atau moderator';
  end if;
  delete from public.carry_reports where id = p_id;
end $$;
revoke execute on function public.add_carry_report(text, int, bigint, bigint[], date, text), public.delete_carry_report(bigint) from public, anon;
grant execute on function public.add_carry_report(text, int, bigint, bigint[], date, text), public.delete_carry_report(bigint) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='carry_reports') then alter publication supabase_realtime add table public.carry_reports; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='carry_clears') then alter publication supabase_realtime add table public.carry_clears; end if;
end $$;
notify pgrst, 'reload schema';
