-- Kapan member pertama kali tercatat di guild (import pertama yang memuat namanya).
-- Dipakai untuk status "Member baru": di game, member baru belum bisa ikut Guild League selama 36 jam.
alter table public.members add column if not exists first_seen_at timestamptz;
update public.members m set first_seen_at = coalesce(
  (select min(i.created_at) from public.member_snapshots s join public.imports i on i.id = s.import_id where s.member_id = m.id),
  m.claimed_at, m.updated_at, now())
 where m.first_seen_at is null;
alter table public.members alter column first_seen_at set default now();
alter table public.members alter column first_seen_at set not null;
