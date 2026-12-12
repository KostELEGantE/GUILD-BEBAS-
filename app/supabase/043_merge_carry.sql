-- gabung karakter daftar-sendiri juga memindahkan report carry dungeon
create or replace function public._merge_declared_into(p_member public.members)
returns int language plpgsql security definer set search_path = public as $$
declare d public.members; keys text[]; n int := 0;
begin
  if p_member.last_import_at is null then return 0; end if;
  keys := array(select public._loose_name(x) from unnest(array_append(coalesce(p_member.prev_names, '{}'), p_member.name)) x);
  for d in
    select * from public.members o
     where o.id <> p_member.id and o.last_import_at is null and o.user_id is not null
       and public._loose_name(o.name) = any (keys)
       and (p_member.user_id is null or p_member.user_id = o.user_id)
  loop
    -- party / absen / grup / rotasi: kalau sudah ada di karakter roster, yang duplikat dibuang
    delete from public.event_signups s where s.member_id = d.id and exists (select 1 from public.event_signups t where t.event_id = s.event_id and t.member_id = p_member.id);
    update public.event_signups set member_id = p_member.id where member_id = d.id;
    delete from public.attendance a where a.member_id = d.id and exists (select 1 from public.attendance b where b.event_id = a.event_id and b.member_id = p_member.id);
    update public.attendance set member_id = p_member.id where member_id = d.id;
    delete from public.group_members g where g.member_id = d.id and exists (select 1 from public.group_members h where h.member_id = p_member.id);
    update public.group_members set member_id = p_member.id where member_id = d.id;
    delete from public.pz_rotation r where r.member_id = d.id and exists (select 1 from public.pz_rotation q where q.week = r.week and q.member_id = p_member.id);
    update public.pz_rotation set member_id = p_member.id where member_id = d.id;
    update public.war_stats set member_id = p_member.id where member_id = d.id;
    update public.mw_ranking set member_id = p_member.id where member_id = d.id;
    update public.event_parties set leader_member_id = p_member.id where leader_member_id = d.id;
    -- report carry dungeon (khusus guild yang punya tabelnya)
    if to_regclass('public.carry_clears') is not null then
      execute 'delete from public.carry_clears c where c.member_id = $1 and exists (select 1 from public.carry_clears e where e.report_id = c.report_id and e.member_id = $2)' using d.id, p_member.id;
      execute 'update public.carry_clears set member_id = $2 where member_id = $1' using d.id, p_member.id;
      execute 'update public.carry_reports set carrier_id = $2 where carrier_id = $1' using d.id, p_member.id;
    end if;
    update public.pz_rules set
      officers = array(select distinct case when x = d.id then p_member.id else x end from unnest(officers) x),
      fixed_priests = array(select distinct case when x = d.id then p_member.id else x end from unnest(fixed_priests) x),
      fixed_tanks = array(select distinct case when x = d.id then p_member.id else x end from unnest(fixed_tanks) x)
     where d.id = any (officers || fixed_priests || fixed_tanks);
    delete from public.members where id = d.id;
    update public.members set
      user_id = d.user_id,
      claimed_at = coalesce(claimed_at, d.claimed_at),
      declared_at = coalesce(declared_at, d.declared_at),
      prev_names = case when d.name = any (coalesce(prev_names, '{}')) or d.name = name then prev_names else array_append(coalesce(prev_names, '{}'), d.name) end
     where id = p_member.id;
    p_member.user_id := d.user_id;
    n := n + 1;
  end loop;
  return n;
end $$;
