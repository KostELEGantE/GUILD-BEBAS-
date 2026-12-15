-- Moderator: susun ulang urutan kotak party sekaligus (mis. memindah satu bagian ke atas/bawah).
-- p_order = nomor party lama dalam urutan baru, harus berisi 1..party_count tepat sekali.
create or replace function public.reorder_parties(p_event_id bigint, p_order int[])
returns void language plpgsql security definer set search_path = public as $$
declare ev public.events;
begin
  select * into ev from public.events where id = p_event_id;
  if not found then raise exception 'Event tidak ditemukan'; end if;
  if not public.event_admin(p_event_id) then raise exception 'Hanya moderator yang bisa menyusun party'; end if;
  if coalesce(array_length(p_order, 1), 0) <> ev.party_count
     or (select count(distinct x) from unnest(p_order) x where x between 1 and ev.party_count) <> ev.party_count then
    raise exception 'Urutan party tidak valid';
  end if;
  perform set_config('app.keep_joined', '1', true);
  -- lama -> -baru, lalu balik positif (hindari bentrok unique slot)
  update public.event_signups set party_no = -array_position(p_order, party_no)
   where event_id = p_event_id and party_no between 1 and ev.party_count;
  update public.event_signups set party_no = -party_no where event_id = p_event_id and party_no < 0;
  update public.event_parties set party_no = -array_position(p_order, party_no)
   where event_id = p_event_id and party_no between 1 and ev.party_count;
  update public.event_parties set party_no = -party_no where event_id = p_event_id and party_no < 0;
  perform set_config('app.keep_joined', '', true);
end $$;
revoke execute on function public.reorder_parties(bigint, int[]) from public, anon;
grant execute on function public.reorder_parties(bigint, int[]) to authenticated;
notify pgrst, 'reload schema';
