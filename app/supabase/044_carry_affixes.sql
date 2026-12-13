-- Affix pilihan & skor di report carry (Syndicate)
alter table public.carry_reports add column if not exists affixes text[] not null default '{}';
alter table public.carry_reports add column if not exists affix_score int;
-- add_carry_report(..., p_affixes text[], p_affix_score int) — lihat migrasi yang diterapkan di database
