-- =====================================================================
-- 033: Cek priest rotasi Polarity per minggu
--   done: null = belum dicek, true = sudah ikut (giliran terpakai), false = tidak ikut (giliran tidak hangus)
-- =====================================================================
alter table public.pz_rotation add column if not exists done boolean;

create or replace function public.set_pz_rotation_done(p_week date, p_member_id bigint, p_done boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  update public.pz_rotation set done = p_done where week = p_week and member_id = p_member_id;
  if not found then raise exception 'Priest ini bukan rotasi minggu tersebut'; end if;
end $$;

-- susun ulang di minggu yang sama tidak menghapus tanda done yang sudah dicentang
create or replace function public.apply_pz_board(p_event_id bigint, p_week date, p_rows jsonb, p_rotation bigint[])
returns int language plpgsql security definer set search_path = public as $$
declare ev public.events; n int;
begin
  select * into ev from public.events where id = p_event_id;
  if not found then raise exception 'Event tidak ditemukan'; end if;
  if not public.event_admin(p_event_id) then raise exception 'Hanya moderator'; end if;
  update public.event_signups set party_no = null, slot_no = null where event_id = p_event_id and party_no is not null;
  insert into public.event_signups (event_id, member_id, party_no, slot_no, created_by)
  select p_event_id, (r->>'member_id')::bigint, (r->>'party_no')::int, (r->>'slot_no')::int, auth.uid()
    from jsonb_array_elements(p_rows) r
   where (r->>'party_no')::int between 1 and ev.party_count and (r->>'slot_no')::int between 1 and ev.party_size
  on conflict (event_id, member_id) do update set party_no = excluded.party_no, slot_no = excluded.slot_no;
  get diagnostics n = row_count;
  delete from public.pz_rotation where week = p_week and not (member_id = any (coalesce(p_rotation, '{}')));
  insert into public.pz_rotation (week, member_id) select p_week, unnest(coalesce(p_rotation, '{}')) on conflict do nothing;
  return n;
end $$;

revoke execute on function public.set_pz_rotation_done(date, bigint, boolean) from public, anon;
grant execute on function public.set_pz_rotation_done(date, bigint, boolean) to authenticated;
notify pgrst, 'reload schema';
