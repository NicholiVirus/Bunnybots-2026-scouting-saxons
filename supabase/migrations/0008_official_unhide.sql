-- Official results (matches, rankings, alliances) that were cleared earlier come
-- back when the field system sends NEW content for the same key (e.g. the real
-- Q1 arriving after the placeholder Q1 was cleared). Works with every app
-- version, including ones that do not send deleted_at. A re-send of the same
-- cleared content stays hidden. Safe to re-run.

create or replace function public.official_unhide() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.deleted_at is not null and new.deleted_at is not null
     and (to_jsonb(new) - 'updated_at' - 'deleted_at') is distinct from (to_jsonb(old) - 'updated_at' - 'deleted_at') then
    new.deleted_at := null;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['matches', 'rankings', 'official_alliances'] loop
    execute format('drop trigger if exists unhide_%1$s on public.%1$I', t);
    execute format('create trigger unhide_%1$s before update on public.%1$I
                    for each row execute function public.official_unhide()', t);
  end loop;
end $$;
