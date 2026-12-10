-- Kunci party officer untuk susun otomatis Polarity
alter table public.pz_rules add column if not exists officer_lock jsonb not null default '{}';
create or replace function public.set_pz_officer_lock(p_lock jsonb)
returns void language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  if jsonb_typeof(coalesce(p_lock, '{}')) <> 'object' then raise exception 'Format kunci salah'; end if;
  update public.pz_rules set officer_lock = coalesce(p_lock, '{}'), updated_at = now() where id = 1;
end $f$;
revoke execute on function public.set_pz_officer_lock(jsonb) from public, anon;
grant execute on function public.set_pz_officer_lock(jsonb) to authenticated;
notify pgrst, 'reload schema';
