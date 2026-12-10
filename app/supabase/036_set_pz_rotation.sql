-- Pilih priest rotasi manual per minggu
create or replace function public.set_pz_rotation(p_week date, p_ids bigint[])
returns int language plpgsql security definer set search_path = public as $f$
declare n int;
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  delete from public.pz_rotation where week = p_week and not (member_id = any (coalesce(p_ids, '{}')));
  insert into public.pz_rotation (week, member_id) select p_week, unnest(coalesce(p_ids, '{}')) on conflict do nothing;
  select count(*) into n from public.pz_rotation where week = p_week;
  return n;
end $f$;
revoke execute on function public.set_pz_rotation(date, bigint[]) from public, anon;
grant execute on function public.set_pz_rotation(date, bigint[]) to authenticated;
notify pgrst, 'reload schema';
