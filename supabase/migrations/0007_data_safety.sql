-- ═══════════════════════════════════════════════════════════════════════════
--  Scouting data safety. Safe to re-run.
--
--  1. History: every change to SUBMITTED scouting (and pit / video reports)
--     keeps the old version in private.scouting_history.
--  2. Backups: private.snapshot_scouting() copies all scouting into
--     private.scouting_snapshots (newest 10 kept). Admins: Admin → Raw scouting
--     → "Back up now". Taken automatically before "Clear scouting data".
--     Before applying a new migration:  select private.snapshot_scouting('before 0008');
--  3. Restore (SQL Editor only):  select private.restore_scouting(<snapshot id>);
--     Puts every row from that backup back; rows added later are kept. A backup
--     of the current state is taken first, so a restore can itself be undone.
--  4. Upload guard: a stale copy (an old draft, an older re-send, or a
--     cleared submission) can no longer overwrite submitted scouting.
--
--  RULES FOR FUTURE MIGRATIONS (checked by supabase/tests/data-safety.test.ts):
--   - additive only: no drop table / truncate / drop column / column type changes,
--     no delete from scouting tables, unless the line is marked `data-safety: ok`
--   - must be safe to re-run (`if not exists`, `create or replace`, `on conflict`)
-- ═══════════════════════════════════════════════════════════════════════════

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

-- ── 1. History ─────────────────────────────────────────────────────────────
create table if not exists private.scouting_history (
  id bigserial primary key,
  at timestamptz not null default now(),
  table_name text not null,
  op text not null,
  row_key text not null,
  actor uuid,
  old_row jsonb not null
);
create index if not exists scouting_history_at_idx on private.scouting_history (at);
create index if not exists scouting_history_key_idx on private.scouting_history (table_name, row_key);

create or replace function private.keep_scouting_history() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare
  o jsonb := to_jsonb(old);
  st text;
begin
  if tg_op = 'UPDATE' and (o - 'updated_at') = (to_jsonb(new) - 'updated_at') then
    return null; -- no-op re-save
  end if;
  -- a match being scouted re-sends its whole event log on every tap: only keep
  -- history once it is submitted (a missing parent = hard delete → keep it)
  if tg_table_name in ('scout_events', 'robot_reports') then
    select s.status into st from public.scout_submissions s where s.id = (o ->> 'submission_id')::uuid;
    if st is not null and st <> 'submitted' then
      return null;
    end if;
  elsif tg_table_name = 'scout_submissions' and o ->> 'status' <> 'submitted' then
    return null;
  end if;
  insert into private.scouting_history (table_name, op, row_key, actor, old_row)
  values (tg_table_name, lower(tg_op), o ->> 'id', auth.uid(), o);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['scout_submissions', 'robot_reports', 'scout_events', 'pit_reports', 'video_reports'] loop
    execute format('drop trigger if exists history_%1$s on public.%1$I', t);
    execute format('create trigger history_%1$s after update or delete on public.%1$I
                    for each row execute function private.keep_scouting_history()', t);
  end loop;
end $$;

-- ── 2. Backups ─────────────────────────────────────────────────────────────
create table if not exists private.scouting_snapshots (
  id bigserial primary key,
  at timestamptz not null default now(),
  label text not null default '',
  actor uuid,
  counts jsonb not null default '{}',
  data jsonb not null
);

create or replace function private.snapshot_scouting(p_label text default '') returns bigint
language plpgsql security definer set search_path = public, private as $$
declare
  d jsonb;
  new_id bigint;
begin
  d := jsonb_build_object(
    'scout_submissions', coalesce((select jsonb_agg(to_jsonb(x)) from public.scout_submissions x), '[]'),
    'robot_reports',     coalesce((select jsonb_agg(to_jsonb(x)) from public.robot_reports x), '[]'),
    'scout_events',      coalesce((select jsonb_agg(to_jsonb(x)) from public.scout_events x), '[]'),
    'pit_reports',       coalesce((select jsonb_agg(to_jsonb(x)) from public.pit_reports x), '[]'),
    'video_reports',     coalesce((select jsonb_agg(to_jsonb(x)) from public.video_reports x), '[]')
  );
  insert into private.scouting_snapshots (label, actor, counts, data)
  values (
    coalesce(p_label, ''), auth.uid(),
    (select jsonb_object_agg(k, jsonb_array_length(d -> k)) from jsonb_object_keys(d) k),
    d
  )
  returning id into new_id;
  -- keep the newest 10 (the free Supabase plan has 500 MB)
  delete from private.scouting_snapshots -- data-safety: ok (old backups only)
   where id not in (select id from private.scouting_snapshots order by id desc limit 10);
  return new_id;
end $$;

create or replace function private.restore_scouting(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  d jsonb;
  before_id bigint;
begin
  select data into d from private.scouting_snapshots where id = p_id;
  if d is null then
    raise exception 'no backup with id %', p_id;
  end if;
  before_id := private.snapshot_scouting(format('before restore of #%s', p_id));

  -- replace the backed-up rows (children first; rows created later are untouched)
  delete from public.scout_events -- data-safety: ok (restore)
   where id in (select (e ->> 'id')::uuid from jsonb_array_elements(d -> 'scout_events') e)
      or submission_id in (select (s ->> 'id')::uuid from jsonb_array_elements(d -> 'scout_submissions') s);
  delete from public.robot_reports -- data-safety: ok (restore)
   where id in (select r ->> 'id' from jsonb_array_elements(d -> 'robot_reports') r)
      or submission_id in (select (s ->> 'id')::uuid from jsonb_array_elements(d -> 'scout_submissions') s);
  delete from public.scout_submissions -- data-safety: ok (restore)
   where id in (select (s ->> 'id')::uuid from jsonb_array_elements(d -> 'scout_submissions') s);
  delete from public.pit_reports -- data-safety: ok (restore)
   where id in (select (p ->> 'id')::uuid from jsonb_array_elements(d -> 'pit_reports') p);
  delete from public.video_reports -- data-safety: ok (restore)
   where id in (select v ->> 'id' from jsonb_array_elements(d -> 'video_reports') v);

  insert into public.scout_submissions select * from jsonb_populate_recordset(null::public.scout_submissions, d -> 'scout_submissions');
  insert into public.robot_reports select * from jsonb_populate_recordset(null::public.robot_reports, d -> 'robot_reports');
  insert into public.scout_events select * from jsonb_populate_recordset(null::public.scout_events, d -> 'scout_events');
  insert into public.pit_reports select * from jsonb_populate_recordset(null::public.pit_reports, d -> 'pit_reports');
  insert into public.video_reports select * from jsonb_populate_recordset(null::public.video_reports, d -> 'video_reports');

  return jsonb_build_object('restored', p_id, 'backup_before_restore', before_id,
    'counts', (select counts from private.scouting_snapshots where id = p_id));
end $$;

-- Admin buttons
create or replace function public.admin_backup_scouting(p_label text default '') returns bigint
language plpgsql volatile security definer set search_path = public, private as $$
begin
  if not public.is_admin() then
    raise exception 'only an admin can back up scouting data' using errcode = '42501';
  end if;
  return private.snapshot_scouting(coalesce(nullif(p_label, ''), 'manual backup'));
end $$;

create or replace function public.admin_list_backups()
returns table (id bigint, at timestamptz, label text, counts jsonb)
language plpgsql stable security definer set search_path = public, private as $$
begin
  if not public.is_admin() then
    raise exception 'only an admin can list backups' using errcode = '42501';
  end if;
  return query select s.id, s.at, s.label, s.counts from private.scouting_snapshots s order by s.id desc;
end $$;

revoke all on function public.admin_backup_scouting(text) from public, anon;
revoke all on function public.admin_list_backups() from public, anon;
grant execute on function public.admin_backup_scouting(text) to authenticated;
grant execute on function public.admin_list_backups() to authenticated;
revoke all on function private.snapshot_scouting(text) from public, anon, authenticated;
revoke all on function private.restore_scouting(bigint) from public, anon, authenticated;

-- Clearing now takes a backup first (same behaviour otherwise, see 0006)
create or replace function public.admin_clear_scouting(p_match boolean, p_pit boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  n_match int := 0;
  n_pit int := 0;
  aname text;
  backup_id bigint;
begin
  if not public.is_admin() then
    raise exception 'only an admin can clear scouting data' using errcode = '42501';
  end if;
  backup_id := private.snapshot_scouting('before clear');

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

  select display_name into aname from public.profiles where id = auth.uid();
  insert into public.audit_log (actor_id, actor_name, table_name, row_key, action, new_row)
  values (auth.uid(), aname, 'scouting', 'clear', 'delete',
          jsonb_build_object('match_submissions', n_match, 'pit_reports', n_pit, 'backup_id', backup_id));

  return jsonb_build_object('match_submissions', n_match, 'pit_reports', n_pit, 'backup_id', backup_id);
end $$;

-- ── 4. Upload guard ───────────────────────────────────────────────────────
-- Same upload as 0001, but a stale copy cannot replace newer scouting:
--  - submitted scouting is never replaced by a draft / live copy
--  - submitted scouting is never replaced by an OLDER submitted copy
--  - a cleared (deleted) submission stays cleared
-- The stale copy is ignored and the server row is touched, so the device that
-- sent it pulls the current version back on its next sync.
create or replace function public.submit_scouting(p jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare
  s jsonb := p -> 'submission';
  sid uuid := (s ->> 'id')::uuid;
  cur record;
begin
  select status, submitted_at, deleted_at into cur from public.scout_submissions where id = sid;
  if found and (
       (cur.deleted_at is not null and s ->> 'deleted_at' is null)
    or (cur.status = 'submitted' and coalesce(s ->> 'status', '') <> 'submitted')
    or (cur.status = 'submitted' and cur.submitted_at is not null
        and (s ->> 'submitted_at') is not null and (s ->> 'submitted_at')::timestamptz < cur.submitted_at)
  ) then
    update public.scout_submissions set updated_at = now() where id = sid; -- data-safety: ok (touch only)
    return;
  end if;

  insert into public.scout_submissions (
    id, match_key, alliance, teams, stations, robot_count, scout_id, scout_name, device_id,
    status, started_at, submitted_at, source, discarded, discard_reason, app_version, created_at, deleted_at
  )
  select r.id, r.match_key, r.alliance, r.teams, r.stations, r.robot_count, r.scout_id, r.scout_name, r.device_id,
         r.status, r.started_at, r.submitted_at, r.source, r.discarded, r.discard_reason, r.app_version,
         coalesce(r.created_at, now()), r.deleted_at
  from jsonb_populate_record(null::public.scout_submissions, s) r
  on conflict (id) do update set
    match_key = excluded.match_key, alliance = excluded.alliance, teams = excluded.teams,
    stations = excluded.stations, robot_count = excluded.robot_count, scout_name = excluded.scout_name,
    device_id = excluded.device_id, status = excluded.status, started_at = excluded.started_at,
    submitted_at = excluded.submitted_at, source = excluded.source, app_version = excluded.app_version,
    deleted_at = excluded.deleted_at;

  delete from public.scout_events where submission_id = sid; -- data-safety: ok (replaced below; history keeps old)
  delete from public.robot_reports where submission_id = sid; -- data-safety: ok (replaced below; history keeps old)

  insert into public.robot_reports (
    id, submission_id, team_id, station, note, driver_rating, defense_played, defense_type, defense_rating,
    flags, mechanisms, rank_quickness, rank_awareness, rank_defense_resistance, viewed, totals_override
  )
  select r.id, sid, r.team_id, r.station, coalesce(r.note, ''), r.driver_rating, coalesce(r.defense_played, false),
         r.defense_type, r.defense_rating, coalesce(r.flags, '{}'), coalesce(r.mechanisms, '{}'),
         r.rank_quickness, r.rank_awareness, r.rank_defense_resistance, coalesce(r.viewed, false), r.totals_override
  from jsonb_populate_recordset(null::public.robot_reports, coalesce(p -> 'reports', '[]')) r;

  insert into public.scout_events (id, submission_id, team_id, t_ms, phase, action, piece, target, detail)
  select r.id, sid, r.team_id, r.t_ms, r.phase, r.action, r.piece, r.target, r.detail
  from jsonb_populate_recordset(null::public.scout_events, coalesce(p -> 'events', '[]')) r;
end $$;
