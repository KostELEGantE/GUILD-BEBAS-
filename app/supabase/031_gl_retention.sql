-- =====================================================================
-- 031: Data GL lebih dari 4 bulan
--   Halaman Aktivitas hanya memuat 4 bulan terakhir. Untuk bulan yang lebih lama,
--   OWNER (is_super) ditanya: hapus permanen, atau simpan (tidak ditanya lagi untuk bulan itu).
-- =====================================================================
alter table public.guild_settings add column if not exists gl_keep_until date; -- bulan terakhir yang dipilih "simpan"

create or replace function public._is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_super from public.profiles where id = auth.uid()), false);
$$;

-- Bulan (WIB) yang sudah lebih dari 4 bulan dan belum diputuskan
create or replace function public.gl_old_months()
returns table (month date, sessions int, war_rows int, att_rows int)
language sql stable security definer set search_path = public as $$
  with s as (
    select e.id, date_trunc('month', e.starts_at at time zone 'Asia/Jakarta')::date m
      from public.events e
     where e.mode = 'guild_league' and e.parent_id is not null
       and e.starts_at < date_trunc('month', (now() at time zone 'Asia/Jakarta') - interval '4 months') at time zone 'Asia/Jakarta'
  )
  select s.m, count(*)::int,
         coalesce(sum((select count(*) from public.war_stats w where w.event_id = s.id)), 0)::int,
         coalesce(sum((select count(*) from public.attendance a where a.event_id = s.id)), 0)::int
    from s
   where public._is_owner()
     and s.m > coalesce((select gl_keep_until from public.guild_settings where id = 1), date '1900-01-01')
   group by s.m order by s.m;
$$;

create or replace function public.purge_gl_month(p_month date)
returns int language plpgsql security definer set search_path = public as $$
declare v_from timestamptz; v_to timestamptz; v_n int;
begin
  if not public._is_owner() then raise exception 'Hanya owner guild'; end if;
  v_from := date_trunc('month', p_month)::timestamp at time zone 'Asia/Jakarta';
  v_to := (date_trunc('month', p_month) + interval '1 month')::timestamp at time zone 'Asia/Jakarta';
  if v_to > date_trunc('month', (now() at time zone 'Asia/Jakarta') - interval '4 months') at time zone 'Asia/Jakarta' then
    raise exception 'Hanya data lebih dari 4 bulan yang boleh dihapus';
  end if;
  delete from public.events
   where mode = 'guild_league' and parent_id is not null and starts_at >= v_from and starts_at < v_to;
  get diagnostics v_n = row_count; -- hasil war, absen, peta & slot ikut terhapus (cascade)
  return v_n;
end $$;

create or replace function public.keep_gl_month(p_month date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._is_owner() then raise exception 'Hanya owner guild'; end if;
  update public.guild_settings
     set gl_keep_until = greatest(coalesce(gl_keep_until, date '1900-01-01'), date_trunc('month', p_month)::date), updated_at = now()
   where id = 1;
end $$;

revoke execute on function public._is_owner(), public.gl_old_months(), public.purge_gl_month(date), public.keep_gl_month(date) from public, anon;
grant execute on function public.gl_old_months(), public.purge_gl_month(date), public.keep_gl_month(date) to authenticated;
notify pgrst, 'reload schema';
