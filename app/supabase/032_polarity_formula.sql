-- =====================================================================
-- 032: Formula party Polarity Zone (dipakai Syndicate)
--   7 officer + 2 priest fix + 8 priest rotasi per minggu + 2 tank fix (dipilih moderator),
--   sisanya dari ranking damage Mirror World minggu itu.
-- =====================================================================
create table if not exists public.pz_rules (
  id int primary key default 1 check (id = 1),
  officers bigint[] not null default '{}',
  fixed_priests bigint[] not null default '{}',
  fixed_tanks bigint[] not null default '{}',
  rotation_size int not null default 8,
  updated_at timestamptz not null default now()
);
insert into public.pz_rules (id) values (1) on conflict do nothing;

-- Ranking damage Mirror World per minggu (week = Senin, WIB)
create table if not exists public.mw_ranking (
  week date not null,
  rank int not null,
  name text not null,
  member_id bigint references public.members(id) on delete set null,
  damage numeric,
  created_at timestamptz not null default now(),
  primary key (week, rank)
);

-- Priest yang dapat giliran rotasi tiap minggu
create table if not exists public.pz_rotation (
  week date not null,
  member_id bigint not null references public.members(id) on delete cascade,
  primary key (week, member_id)
);

alter table public.pz_rules enable row level security;
alter table public.mw_ranking enable row level security;
alter table public.pz_rotation enable row level security;
do $$
declare t text;
begin
  foreach t in array array['pz_rules', 'mw_ranking', 'pz_rotation'] loop
    execute format('drop policy if exists "read" on public.%I', t);
    execute format('create policy "read" on public.%I for select to authenticated using ((select public.can_view_guild()))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function public.set_pz_rules(p_officers bigint[], p_priests bigint[], p_tanks bigint[], p_rotation int default 8)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  update public.pz_rules set officers = coalesce(p_officers, '{}'), fixed_priests = coalesce(p_priests, '{}'),
         fixed_tanks = coalesce(p_tanks, '{}'), rotation_size = greatest(0, least(coalesce(p_rotation, 8), 50)), updated_at = now()
   where id = 1;
end $$;

-- p_rows: [{rank, name, member_id, damage}]
create or replace function public.save_mw_ranking(p_week date, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  delete from public.mw_ranking where week = p_week;
  insert into public.mw_ranking (week, rank, name, member_id, damage)
  select p_week, (r->>'rank')::int, btrim(r->>'name'), nullif(r->>'member_id', '')::bigint, nullif(r->>'damage', '')::numeric
    from jsonb_array_elements(p_rows) r
   where coalesce(btrim(r->>'name'), '') <> '' and (r->>'rank') is not null
  on conflict (week, rank) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Pasang hasil formula ke papan: p_rows [{member_id, party_no, slot_no}], p_rotation = priest rotasi minggu itu
create or replace function public.apply_pz_board(p_event_id bigint, p_week date, p_rows jsonb, p_rotation bigint[])
returns int language plpgsql security definer set search_path = public as $$
declare ev public.events; n int;
begin
  select * into ev from public.events where id = p_event_id;
  if not found then raise exception 'Event tidak ditemukan'; end if;
  if not public.event_admin(p_event_id) then raise exception 'Hanya moderator'; end if;
  -- kosongkan semua slot party (yang hanya daftar tetap di "Belum dapat party")
  update public.event_signups set party_no = null, slot_no = null where event_id = p_event_id and party_no is not null;
  insert into public.event_signups (event_id, member_id, party_no, slot_no, created_by)
  select p_event_id, (r->>'member_id')::bigint, (r->>'party_no')::int, (r->>'slot_no')::int, auth.uid()
    from jsonb_array_elements(p_rows) r
   where (r->>'party_no')::int between 1 and ev.party_count and (r->>'slot_no')::int between 1 and ev.party_size
  on conflict (event_id, member_id) do update set party_no = excluded.party_no, slot_no = excluded.slot_no;
  get diagnostics n = row_count;
  delete from public.pz_rotation where week = p_week;
  insert into public.pz_rotation (week, member_id) select p_week, unnest(coalesce(p_rotation, '{}')) on conflict do nothing;
  return n;
end $$;

revoke execute on function public.set_pz_rules(bigint[], bigint[], bigint[], int), public.save_mw_ranking(date, jsonb),
  public.apply_pz_board(bigint, date, jsonb, bigint[]) from public, anon;
grant execute on function public.set_pz_rules(bigint[], bigint[], bigint[], int), public.save_mw_ranking(date, jsonb),
  public.apply_pz_board(bigint, date, jsonb, bigint[]) to authenticated;
notify pgrst, 'reload schema';
