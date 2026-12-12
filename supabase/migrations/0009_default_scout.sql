-- New accounts start as Scout (was Viewer), so everyone can scout right away.
-- Admins can still change anyone's role in Admin → Users & roles. Safe to re-run.
alter table public.profiles alter column role set default 'scout';

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_account boolean;
begin
  select not exists (select 1 from public.profiles) into first_account;
  insert into public.profiles (id, display_name, email, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''),
             nullif(new.raw_user_meta_data ->> 'name', ''),
             split_part(coalesce(new.email, ''), '@', 1)),
    new.email,
    case when first_account then 'admin'::public.app_role else 'scout'::public.app_role end
  )
  on conflict (id) do nothing;
  return new;
end $$;
