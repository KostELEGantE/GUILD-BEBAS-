-- =====================================================================
-- 030: Moderator bisa menukar posisi dua party (seret kotak party ke kotak lain)
--   Semua isi ikut pindah: anggota + slotnya, leader, nama party, slot yang dipesan.
--   Centang "sudah join" tidak di-reset karena orangnya tetap sama.
-- =====================================================================
create or replace function public._reset_joined_on_move()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.party_no is distinct from old.party_no and coalesce(current_setting('app.keep_joined', true), '') <> '1' then
    new.joined_at := null;
    new.joined_by := null;
  end if;
  return new;
end $$;

create or replace function public.swap_parties(p_event_id bigint, p_a int, p_b int)
returns void language plpgsql security definer set search_path = public as $$
declare ev public.events;
begin
  select * into ev from public.events where id = p_event_id;
  if not found then raise exception 'Event tidak ditemukan'; end if;
  if not public.event_admin(p_event_id) then raise exception 'Hanya moderator yang bisa memindah kotak party'; end if;
  if p_a = p_b then return; end if;
  if least(p_a, p_b) < 1 or greatest(p_a, p_b) > ev.party_count then raise exception 'Nomor party tidak valid'; end if;

  perform set_config('app.keep_joined', '1', true);
  -- lewat nomor negatif dulu supaya tidak bentrok dengan index unik slot
  update public.event_signups set party_no = -party_no where event_id = p_event_id and party_no in (p_a, p_b);
  update public.event_signups set party_no = case when party_no = -p_a then p_b else p_a end
   where event_id = p_event_id and party_no in (-p_a, -p_b);
  update public.event_parties set party_no = -party_no where event_id = p_event_id and party_no in (p_a, p_b);
  update public.event_parties set party_no = case when party_no = -p_a then p_b else p_a end
   where event_id = p_event_id and party_no in (-p_a, -p_b);
  perform set_config('app.keep_joined', '', true);
end $$;
revoke execute on function public.swap_parties(bigint, int, int) from public, anon;
grant execute on function public.swap_parties(bigint, int, int) to authenticated;
notify pgrst, 'reload schema';
