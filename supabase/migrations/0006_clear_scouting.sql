-- ═══════════════════════════════════════════════════════════════════════════
--  Clear scouting data (Admin → Raw scouting → Clear scouting data).
--  Admins only. Rows are SOFT-deleted (deleted_at = now()), so every device
--  drops them on its next sync, and they can still be recovered in the SQL
--  Editor if the clear was a mistake:
--
--    update public.scout_submissions set deleted_at = null
--     where deleted_at >= now() - interval '1 hour';
--    update public.robot_reports set deleted_at = null
--     where deleted_at >= now() - interval '1 hour';
--    update public.video_reports set deleted_at = null
--     where deleted_at >= now() - interval '1 hour';
--    update public.pit_reports set deleted_at = null
--     where deleted_at >= now() - interval '1 hour';
--
--  Safe to re-run.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.admin_clear_scouting(p_match boolean, p_pit boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  n_match int := 0;
  n_pit int := 0;
  aname text;
begin
  if not public.is_admin() then
    raise exception 'only an admin can clear scouting data' using errcode = '42501';
  end if;

  if coalesce(p_match, false) then
    update public.robot_reports r set deleted_at = now()
      from public.scout_submissions s
     where r.submission_id = s.id and s.deleted_at is null and r.deleted_at is null;
    update public.scout_submissions set deleted_at = now() where deleted_at is null;
    get diagnostics n_match = row_count;
    update public.video_reports set deleted_at = now() where deleted_at is null;
  end if;

  if coalesce(p_pit, false) then
    update public.pit_reports set deleted_at = now() where deleted_at is null;
    get diagnostics n_pit = row_count;
  end if;

  -- one summary line in the audit log (pit rows are also logged one by one)
  select display_name into aname from public.profiles where id = auth.uid();
  insert into public.audit_log (actor_id, actor_name, table_name, row_key, action, new_row)
  values (auth.uid(), aname, 'scouting', 'clear', 'delete',
          jsonb_build_object('match_submissions', n_match, 'pit_reports', n_pit));

  return jsonb_build_object('match_submissions', n_match, 'pit_reports', n_pit);
end $$;

revoke all on function public.admin_clear_scouting(boolean, boolean) from public, anon;
grant execute on function public.admin_clear_scouting(boolean, boolean) to authenticated;
