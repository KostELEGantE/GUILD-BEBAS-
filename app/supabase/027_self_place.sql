-- Pengaturan per papan/event: member boleh mengatur party sendiri atau hanya moderator.
--   self_place = true  : seperti biasa (member pilih slot, pindah, jadi leader)
--   self_place = false : hanya moderator yang mengatur party. Member masih boleh mendaftar ke
--                        "Belum dapat party" dan keluar dari daftar tunggu itu. Party fix (grup) tidak terpengaruh.
alter table public.events add column if not exists self_place boolean not null default true;

do $$
declare f text; d text;
  lock_line constant text := 'if ev.status <> ''open'' then raise exception ''Party sudah dikunci oleh admin''; end if;';
  msg constant text := 'Hanya moderator yang mengatur party di papan ini';
begin
  foreach f in array array['public.join_slot(bigint,bigint,integer,integer)', 'public.leave_event(bigint,bigint)',
                           'public.swap_slots(bigint,bigint,bigint)', 'public.claim_party_leader(bigint,integer,bigint)',
                           'public.add_party(bigint)', 'public.place_group(bigint,bigint,integer)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('self_place' in d) > 0 then continue; end if;
    if position(lock_line in d) = 0 then raise exception 'pola kunci tidak ada di %', f; end if;
    d := replace(d, lock_line, lock_line || E'\n    ' || case
      when f like 'public.join_slot%' then
        format('if p_party_no is not null and not ev.self_place then raise exception %L; end if;', msg || '. Daftar ke "Belum dapat party" dulu.')
      when f like 'public.leave_event%' then
        format('if not ev.self_place and exists (select 1 from public.event_signups x where x.event_id = p_event_id and x.member_id = p_member_id and x.party_no is not null) then raise exception %L; end if;', msg || '. Minta moderator untuk mengeluarkan Anda dari party.')
      else format('if not ev.self_place then raise exception %L; end if;', msg) end);
    execute d;
  end loop;
end $$;
notify pgrst, 'reload schema';
