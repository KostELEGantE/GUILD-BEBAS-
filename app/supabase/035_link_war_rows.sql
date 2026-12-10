-- =====================================================================
-- 035: Sambungkan baris hasil war yang belum punya pemilik (member_id kosong)
--   ke member yang nama sekarang ATAU nama lamanya sama. Jalan otomatis setiap
--   member baru masuk / ganti nama, plus sekali untuk data lama.
-- =====================================================================
create or replace function public._link_war_rows_for(p_member public.members)
returns void language plpgsql security definer set search_path = public as $$
declare names text[];
begin
  names := array(select lower(x) from unnest(array_append(coalesce(p_member.prev_names, '{}'), p_member.name)) x);
  with hit as (
    update public.war_stats w set member_id = p_member.id
     where w.member_id is null and lower(w.name) = any (names)
       -- hanya kalau nama itu tidak dimiliki member lain
       and not exists (select 1 from public.members o where o.id <> p_member.id
                        and (lower(o.name) = lower(w.name) or lower(w.name) = any (select lower(y) from unnest(o.prev_names) y)))
       and not exists (select 1 from public.war_stats x where x.event_id = w.event_id and x.map = w.map and x.member_id = p_member.id)
    returning w.event_id
  )
  insert into public.attendance (event_id, member_id, status, source)
  select distinct event_id, p_member.id, 'present', 'import' from hit
  on conflict (event_id, member_id) do nothing;
end $$;

create or replace function public._members_link_war()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name or new.prev_names is distinct from old.prev_names then
    perform public._link_war_rows_for(new);
  end if;
  return new;
end $$;

drop trigger if exists members_link_war on public.members;
create trigger members_link_war after insert or update of name, prev_names on public.members
  for each row execute function public._members_link_war();

-- sekali jalan untuk data lama
do $$
declare m public.members;
begin
  for m in select * from public.members mm
            where exists (select 1 from public.war_stats w where w.member_id is null
                           and (lower(w.name) = lower(mm.name) or lower(w.name) = any (select lower(y) from unnest(mm.prev_names) y)))
  loop
    perform public._link_war_rows_for(m);
  end loop;
end $$;

revoke execute on function public._link_war_rows_for(public.members), public._members_link_war() from public, anon, authenticated;
