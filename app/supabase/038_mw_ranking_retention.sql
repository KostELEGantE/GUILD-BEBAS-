-- Ranking Mirror World hanya disimpan untuk minggu berjalan (WIB); minggu sebelumnya dihapus
create or replace function public.purge_old_mw_ranking()
returns int language plpgsql security definer set search_path = public as $f$
declare n int;
begin
  delete from public.mw_ranking where week < (date_trunc('week', now() at time zone 'Asia/Jakarta'))::date;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke execute on function public.purge_old_mw_ranking() from public, anon;
grant execute on function public.purge_old_mw_ranking() to authenticated;

create or replace function public.save_mw_ranking(p_week date, p_rows jsonb)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  perform public.purge_old_mw_ranking();
  delete from public.mw_ranking where week = p_week;
  insert into public.mw_ranking (week, rank, name, member_id, damage)
  select p_week, (r->>'rank')::int, btrim(r->>'name'), nullif(r->>'member_id', '')::bigint, nullif(r->>'damage', '')::numeric
    from jsonb_array_elements(p_rows) r
   where coalesce(btrim(r->>'name'), '') <> '' and (r->>'rank') is not null
  on conflict (week, rank) do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;

select public.purge_old_mw_ranking();
notify pgrst, 'reload schema';
