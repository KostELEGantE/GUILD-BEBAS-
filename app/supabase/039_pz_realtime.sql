-- Panel Formula Polarity live (realtime)
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='pz_rules') then alter publication supabase_realtime add table public.pz_rules; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='mw_ranking') then alter publication supabase_realtime add table public.mw_ranking; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='pz_rotation') then alter publication supabase_realtime add table public.pz_rotation; end if;
end $$;
