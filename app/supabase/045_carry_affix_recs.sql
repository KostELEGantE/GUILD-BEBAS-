-- Rekomendasi affix guild per dungeon + tingkat. Satu set saja (ditimpa tiap kali affix game berganti), tanpa riwayat per minggu.
-- Diisi moderator, dibaca semua member.
drop function if exists public.set_carry_affix_rec(date, text, int, text[], int, text);
drop table if exists public.carry_affix_recs;
create table public.carry_affix_recs (
  dungeon text not null check (dungeon in ('awakening', 'tomb_king', 'blood_knight', 'abyssal', 'hound')),
  difficulty smallint not null check (difficulty between 1 and 5),
  affixes text[] not null default '{}',
  affix_score int,
  note text,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (dungeon, difficulty)
);
alter table public.carry_affix_recs enable row level security;
create policy read on public.carry_affix_recs for select using ((select public.can_view_guild()));

-- simpan / hapus (affix kosong = hapus): hanya moderator
create or replace function public.set_carry_affix_rec(p_dungeon text, p_difficulty int, p_affixes text[], p_affix_score int default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Hanya moderator'; end if;
  if coalesce(array_length(p_affixes, 1), 0) = 0 then
    delete from public.carry_affix_recs where dungeon = p_dungeon and difficulty = p_difficulty;
    return;
  end if;
  insert into public.carry_affix_recs (dungeon, difficulty, affixes, affix_score, note, updated_by, updated_at)
  values (p_dungeon, p_difficulty, p_affixes, p_affix_score, nullif(btrim(p_note), ''), auth.uid(), now())
  on conflict (dungeon, difficulty) do update
    set affixes = excluded.affixes, affix_score = excluded.affix_score, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
end $$;
revoke execute on function public.set_carry_affix_rec(text, int, text[], int, text) from public, anon;
grant execute on function public.set_carry_affix_rec(text, int, text[], int, text) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='carry_affix_recs') then alter publication supabase_realtime add table public.carry_affix_recs; end if;
end $$;
notify pgrst, 'reload schema';
