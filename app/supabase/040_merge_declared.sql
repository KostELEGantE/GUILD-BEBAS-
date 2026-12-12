-- Nama longgar: abaikan huruf besar/kecil, huruf lebar penuh, spasi & simbol ("ミナミコトナ/KOTONA" = "ミナミコトナ / Kotona")
create or replace function public._loose_name(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(normalize(coalesce(p, ''), NFKC)), '[[:space:]\-_.''"`\[\]()/|·・~]+', '', 'g')
$$;

-- Gabungkan karakter daftar-sendiri (belum pernah ada di roster) ke karakter roster yang namanya sama (longgar),
-- termasuk nama lama. Semua data ikut pindah: party, absen, grup, war, ranking, rotasi, akun.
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

create or replace function public._members_merge_declared()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.last_import_at is not null and (tg_op = 'INSERT' or new.name is distinct from old.name
     or new.prev_names is distinct from old.prev_names or new.last_import_at is distinct from old.last_import_at) then
    perform public._merge_declared_into(new);
  end if;
  return new;
end $$;
drop trigger if exists members_merge_declared on public.members;
create trigger members_merge_declared after insert or update of name, prev_names, last_import_at on public.members
  for each row execute function public._members_merge_declared();
revoke execute on function public._merge_declared_into(public.members), public._members_merge_declared() from public, anon, authenticated;

-- Daftar sendiri: kalau nama (longgar) / nama lama cocok dengan karakter roster, langsung pakai karakter roster itu
create or replace function public._declare_member_for(p_uid uuid, p_name text, p_class text, p_level integer default null, p_gear_score integer default null, p_role text default null)
returns bigint language plpgsql security definer set search_path to 'public' as $function$
declare v_name text := btrim(p_name); m public.members; v_id bigint; v_roster boolean := false;
begin
  if p_uid is null then raise exception 'Akun tidak ditemukan'; end if;
  if exists (select 1 from public.profiles where id = p_uid and banned_at is not null) then raise exception 'Akun diblokir'; end if;
  perform public._check_member_input(p_name, p_class, p_level, p_gear_score, p_role);
  if (select count(*) from public.members where user_id = p_uid) >= 5 then
    raise exception 'Maksimal 5 karakter per akun';
  end if;

  select * into m from public.members where name_key = lower(v_name);
  if not found then
    -- cocok longgar ke karakter roster (abaikan spasi/simbol/huruf lebar penuh, termasuk nama lama), hanya kalau satu-satunya
    select * into m from public.members x
     where x.last_import_at is not null
       and (public._loose_name(x.name) = public._loose_name(v_name)
            or public._loose_name(v_name) = any (select public._loose_name(y) from unnest(x.prev_names) y))
       and (select count(*) from public.members z where z.last_import_at is not null
              and (public._loose_name(z.name) = public._loose_name(v_name)
                   or public._loose_name(v_name) = any (select public._loose_name(y) from unnest(z.prev_names) y))) = 1;
    v_roster := found;
  end if;
  if m.id is not null then
    if m.user_id is not null and m.user_id <> p_uid then
      raise exception 'IGN "%" sudah didaftarkan akun lain. Hubungi moderator kalau ini karakter Anda.', m.name;
    end if;
    update public.members set
      user_id = p_uid, claimed_at = coalesce(claimed_at, now()), declared_at = now(),
      name = case when v_roster or last_import_at is not null then name else v_name end,
      class = case when last_import_at is not null then class else coalesce(nullif(btrim(p_class), ''), class) end,
      level = case when last_import_at is not null then level else coalesce(p_level, level) end,
      gear_score = case when last_import_at is not null then gear_score else coalesce(p_gear_score, gear_score) end,
      role = coalesce(p_role, case when nullif(btrim(p_class), '') is not null and class is distinct from btrim(p_class) and last_import_at is null
                                   then public.default_role(btrim(p_class)) else role end),
      active = case when last_import_at is not null then active else true end, updated_at = now()
     where id = m.id;
    return m.id;
  end if;

  insert into public.members (name, class, level, gear_score, role, active, user_id, claimed_at, declared_at, updated_at)
  values (v_name, nullif(btrim(p_class), ''), p_level, p_gear_score, coalesce(p_role, public.default_role(nullif(btrim(p_class), ''))),
          true, p_uid, now(), now(), now())
  returning id into v_id;
  return v_id;
end $function$;

-- bereskan duplikat yang sudah ada
do $$
declare m public.members;
begin
  for m in select * from public.members r where r.last_import_at is not null
             and exists (select 1 from public.members d where d.last_import_at is null and d.user_id is not null and d.id <> r.id
                          and public._loose_name(d.name) = any (array(select public._loose_name(x) from unnest(array_append(coalesce(r.prev_names, '{}'), r.name)) x)))
  loop
    perform public._merge_declared_into(m);
  end loop;
end $$;
notify pgrst, 'reload schema';
