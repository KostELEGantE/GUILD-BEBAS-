-- Jumlah maksimal pemain rank DPS (tanpa officer) bisa diatur moderator
alter table public.pz_rules add column if not exists rank_max int not null default 40;
create or replace function public.set_pz_rank_max(p_max int)
returns void language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  if p_max is null or p_max < 1 or p_max > 200 then raise exception 'Jumlah harus 1–200'; end if;
  update public.pz_rules set rank_max = p_max, updated_at = now() where id = 1;
end $f$;
revoke execute on function public.set_pz_rank_max(int) from public, anon;
grant execute on function public.set_pz_rank_max(int) to authenticated;
notify pgrst, 'reload schema';
