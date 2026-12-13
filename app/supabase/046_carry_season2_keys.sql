-- Izinkan key dungeon musim S2 (Frozen Abyss) untuk report carry & rekomendasi affix
alter table public.carry_reports drop constraint if exists carry_reports_dungeon_check;
alter table public.carry_reports add constraint carry_reports_dungeon_check check (dungeon in
  ('awakening', 'tomb_king', 'blood_knight', 'abyssal', 'hound', 'frost_knight', 'crystal_queen', 'sea_god', 'kraken', 'wolf'));
alter table public.carry_affix_recs drop constraint if exists carry_affix_recs_dungeon_check;
alter table public.carry_affix_recs add constraint carry_affix_recs_dungeon_check check (dungeon in
  ('awakening', 'tomb_king', 'blood_knight', 'abyssal', 'hound', 'frost_knight', 'crystal_queen', 'sea_god', 'kraken', 'wolf'));
