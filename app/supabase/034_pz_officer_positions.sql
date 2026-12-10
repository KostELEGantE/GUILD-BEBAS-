-- =====================================================================
-- 034: Officer Polarity diambil dari kolom Position (hasil import member)
--   officer_positions: daftar Position yang dihitung officer, mis. {BOSS, ELON MUSK}
-- =====================================================================
alter table public.pz_rules add column if not exists officer_positions text[] not null default '{}';

create or replace function public.set_pz_officer_positions(p_positions text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  update public.pz_rules set officer_positions = coalesce(p_positions, '{}'), updated_at = now() where id = 1;
end $$;
revoke execute on function public.set_pz_officer_positions(text[]) from public, anon;
grant execute on function public.set_pz_officer_positions(text[]) to authenticated;
notify pgrst, 'reload schema';
