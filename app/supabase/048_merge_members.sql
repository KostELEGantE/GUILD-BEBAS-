-- Admin: gabungkan dua karakter yang ternyata orang yang sama (ganti nama di game).
-- p_old = karakter lama (riwayat dipertahankan), p_new = karakter "baru" hasil import.
-- Semua data p_new dipindah ke p_old, p_old memakai nama & data terbaru p_new, nama lama masuk prev_names.
create or replace function public.merge_members(p_old bigint, p_new bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.members; n public.members;
begin
  if not public.is_admin() then raise exception 'Hanya admin'; end if;
  if p_old = p_new then raise exception 'Pilih dua karakter yang berbeda'; end if;
  select * into o from public.members where id = p_old for update;
  select * into n from public.members where id = p_new for update;
  if o.id is null or n.id is null then raise exception 'Karakter tidak ditemukan'; end if;
  if o.user_id is not null and n.user_id is not null and o.user_id <> n.user_id then
    raise exception 'Kedua karakter sudah diklaim akun berbeda';
  end if;

  delete from public.event_signups s where s.member_id = n.id and exists (select 1 from public.event_signups t where t.event_id = s.event_id and t.member_id = o.id);
  update public.event_signups set member_id = o.id where member_id = n.id;
  delete from public.attendance a where a.member_id = n.id and exists (select 1 from public.attendance b where b.event_id = a.event_id and b.member_id = o.id);
  update public.attendance set member_id = o.id where member_id = n.id;
  delete from public.group_members g where g.member_id = n.id and exists (select 1 from public.group_members h where h.member_id = o.id);
  update public.group_members set member_id = o.id where member_id = n.id;
  delete from public.pz_rotation r where r.member_id = n.id and exists (select 1 from public.pz_rotation q where q.week = r.week and q.member_id = o.id);
  update public.pz_rotation set member_id = o.id where member_id = n.id;
  delete from public.member_snapshots s where s.member_id = n.id and exists (select 1 from public.member_snapshots t where t.import_id = s.import_id and t.member_id = o.id);
  update public.member_snapshots set member_id = o.id where member_id = n.id;
  update public.war_stats set member_id = o.id where member_id = n.id;
  update public.mw_ranking set member_id = o.id where member_id = n.id;
  update public.event_parties set leader_member_id = o.id where leader_member_id = n.id;
  if to_regclass('public.carry_clears') is not null then
    execute 'delete from public.carry_clears c where c.member_id = $1 and exists (select 1 from public.carry_clears e where e.report_id = c.report_id and e.member_id = $2)' using n.id, o.id;
    execute 'update public.carry_clears set member_id = $2 where member_id = $1' using n.id, o.id;
    execute 'update public.carry_reports set carrier_id = $2 where carrier_id = $1' using n.id, o.id;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'claim_requests' and column_name = 'member_id') then
    execute 'update public.claim_requests set member_id = $2 where member_id = $1' using n.id, o.id;
  end if;
  update public.pz_rules set
    officers = array(select distinct case when x = n.id then o.id else x end from unnest(officers) x),
    fixed_priests = array(select distinct case when x = n.id then o.id else x end from unnest(fixed_priests) x),
    fixed_tanks = array(select distinct case when x = n.id then o.id else x end from unnest(fixed_tanks) x)
   where n.id = any (officers || fixed_priests || fixed_tanks);

  delete from public.members where id = n.id;
  update public.members set
    name = n.name,
    prev_names = (select array_agg(distinct x) from unnest(coalesce(o.prev_names, '{}') || coalesce(n.prev_names, '{}') || array[o.name]) x where x is not null and x <> n.name),
    level = coalesce(n.level, level), class = coalesce(n.class, class), title = coalesce(n.title, title), gender = coalesce(n.gender, gender),
    position = coalesce(n.position, position), gear_score = coalesce(n.gear_score, gear_score), weekly = coalesce(n.weekly, weekly),
    weekly_contribution = coalesce(n.weekly_contribution, weekly_contribution), total_contribution = coalesce(n.total_contribution, total_contribution),
    online_status = coalesce(n.online_status, online_status),
    active = n.active or active,
    last_import_at = greatest(last_import_at, n.last_import_at),
    user_id = coalesce(user_id, n.user_id), claimed_at = coalesce(claimed_at, n.claimed_at),
    updated_at = now()
   where id = o.id;

  -- catatan import terakhir: pindahkan dari "keluar" + "baru" ke "ganti nama"
  update public.imports i set changes = jsonb_set(jsonb_set(jsonb_set(i.changes,
      '{left}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i.changes->'left') x where x #>> '{}' <> o.name), '[]')),
      '{new}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i.changes->'new') x where x #>> '{}' <> n.name), '[]')),
      '{renamed}', coalesce(i.changes->'renamed', '[]') || jsonb_build_array(jsonb_build_object('from', o.name, 'to', n.name)))
   where i.kind = 'members' and i.changes ? 'left' and i.changes ? 'new'
     and i.changes->'left' @> to_jsonb(array[o.name]) and i.changes->'new' @> to_jsonb(array[n.name]);
end $$;
revoke execute on function public.merge_members(bigint, bigint) from public, anon;
grant execute on function public.merge_members(bigint, bigint) to authenticated;
notify pgrst, 'reload schema';
