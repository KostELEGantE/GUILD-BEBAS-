-- =====================================================================
-- 029: Mode bergabung guild (diatur moderator)
--   open    = seperti biasa: siapa pun yang login bisa melihat, daftar karakter langsung jadi
--   private = setiap pendaftaran karakter menunggu verifikasi moderator, dan akun yang belum
--             punya karakter aktif tidak bisa melihat data guild sama sekali
-- =====================================================================
alter table public.guild_settings add column if not exists join_mode text not null default 'open';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'guild_settings_join_mode_chk') then
    alter table public.guild_settings add constraint guild_settings_join_mode_chk check (join_mode in ('open','private'));
  end if;
end $$;

-- Antrian verifikasi
create table if not exists public.claim_requests (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  class text,
  level int,
  gear_score int,
  role text,
  created_at timestamptz not null default now()
);
create unique index if not exists claim_requests_user_name on public.claim_requests (user_id, lower(name));
alter table public.claim_requests enable row level security;
drop policy if exists claim_requests_read on public.claim_requests;
create policy claim_requests_read on public.claim_requests for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
grant select on public.claim_requests to authenticated;

-- Boleh melihat data guild?
create or replace function public.can_view_guild()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or coalesce((select join_mode from public.guild_settings where id = 1), 'open') <> 'private'
      or exists (select 1 from public.members where user_id = auth.uid() and active);
$$;
revoke execute on function public.can_view_guild() from public, anon;
grant execute on function public.can_view_guild() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['imports','member_snapshots','events','event_parties','event_signups','attendance',
                           'groups','group_members','war_strategy'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "guild_view" on public.%I', t);
      execute format('create policy "guild_view" on public.%I as restrictive for select to authenticated
                        using ((select public.can_view_guild()))', t);
    end if;
  end loop;
end $$;
-- karakter & profil sendiri tetap terlihat
drop policy if exists "guild_view" on public.members;
create policy "guild_view" on public.members as restrictive for select to authenticated
  using (user_id = auth.uid() or (select public.can_view_guild()));
drop policy if exists "guild_view" on public.profiles;
create policy "guild_view" on public.profiles as restrictive for select to authenticated
  using (id = auth.uid() or (select public.can_view_guild()));

-- Isi lama declare_member dipindah ke fungsi internal yang menerima user id
do $$
declare src text;
begin
  select pg_get_functiondef('public.declare_member(text,text,int,int,text)'::regprocedure) into src;
  src := replace(src, 'public.declare_member(p_name text', 'public._declare_member_for(p_uid uuid, p_name text');
  src := replace(src, 'auth.uid()', 'p_uid');
  src := replace(src, 'public.is_banned()', 'exists (select 1 from public.profiles where id = p_uid and banned_at is not null)');
  src := replace(src, 'p_uid is null then raise exception ''Harus login''', 'p_uid is null then raise exception ''Akun tidak ditemukan''');
  execute src;
end $$;
revoke execute on function public._declare_member_for(uuid, text, text, int, int, text) from public, anon, authenticated;

create or replace function public.declare_member(p_name text, p_class text, p_level int default null,
                                                 p_gear_score int default null, p_role text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(p_name); m public.members;
begin
  if auth.uid() is null then raise exception 'Harus login'; end if;
  if public.is_banned() then raise exception 'Akun diblokir'; end if;
  if coalesce((select join_mode from public.guild_settings where id = 1), 'open') = 'private' and not public.is_admin() then
    perform public._check_member_input(p_name, p_class, p_level, p_gear_score, p_role);
    select * into m from public.members where name_key = lower(v_name);
    if found and m.user_id = auth.uid() then
      return public._declare_member_for(auth.uid(), p_name, p_class, p_level, p_gear_score, p_role);
    end if;
    if found and m.user_id is not null then
      raise exception 'IGN "%" sudah didaftarkan akun lain. Hubungi moderator kalau ini karakter Anda.', m.name;
    end if;
    if (select count(*) from public.claim_requests where user_id = auth.uid()) >= 5 then
      raise exception 'Maksimal 5 permintaan yang menunggu verifikasi';
    end if;
    insert into public.claim_requests (user_id, name, class, level, gear_score, role)
    values (auth.uid(), v_name, nullif(btrim(p_class), ''), p_level, p_gear_score, p_role)
    on conflict (user_id, lower(name)) do update
      set name = excluded.name, class = excluded.class, level = excluded.level,
          gear_score = excluded.gear_score, role = excluded.role, created_at = now();
    return null; -- null = menunggu verifikasi moderator
  end if;
  return public._declare_member_for(auth.uid(), p_name, p_class, p_level, p_gear_score, p_role);
end $$;

-- fungsi klaim lama (tidak dipakai di web lagi) ikut tertutup di mode private
create or replace function public.claim_member(p_member_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Harus login'; end if;
  if coalesce((select join_mode from public.guild_settings where id = 1), 'open') = 'private' and not public.is_admin() then
    raise exception 'Guild ini private: daftarkan karakter di Akun saya dan tunggu verifikasi moderator';
  end if;
  update public.members
     set user_id = auth.uid(), claimed_at = now(), updated_at = now()
   where id = p_member_id and user_id is null and active;
  if not found then raise exception 'Karakter sudah diklaim orang lain atau tidak aktif'; end if;
end $$;

create or replace function public.approve_claim(p_id bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare r public.claim_requests; v_id bigint;
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  select * into r from public.claim_requests where id = p_id;
  if not found then raise exception 'Permintaan sudah diproses'; end if;
  v_id := public._declare_member_for(r.user_id, r.name, r.class, r.level, r.gear_score, r.role);
  delete from public.claim_requests where id = p_id;
  return v_id;
end $$;

create or replace function public.reject_claim(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.claim_requests where id = p_id and (public.is_admin() or user_id = auth.uid());
  if not found then raise exception 'Permintaan tidak ditemukan'; end if;
end $$;

create or replace function public.set_join_mode(p text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  if p not in ('open', 'private') then raise exception 'Pilihan tidak dikenal'; end if;
  update public.guild_settings set join_mode = p, updated_at = now() where id = 1;
end $$;

revoke execute on function public.approve_claim(bigint), public.reject_claim(bigint), public.set_join_mode(text) from public, anon;
grant execute on function public.approve_claim(bigint), public.reject_claim(bigint), public.set_join_mode(text) to authenticated;
notify pgrst, 'reload schema';
