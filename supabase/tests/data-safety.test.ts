/**
 * Scouting data safety: future updates must not corrupt or lose scouting.
 *  - migrations are additive (no drops / truncates / deletes on scouting tables unless marked)
 *  - re-running every migration on a database full of scouting changes nothing
 *  - stale copies (old drafts, older re-sends, cleared rows) cannot overwrite submitted scouting
 *  - every change to submitted scouting is kept in history; backups restore it
 *
 *   npm run test:safety
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const migDir = path.join(root, 'migrations');
const files = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
const migrations = files.map((f) => ({ f, sql: readFileSync(path.join(migDir, f), 'utf8') }));
const shim = readFileSync(path.join(root, 'tests', 'supabase-shim.sql'), 'utf8');

const SCOUTING = 'scout_submissions|robot_reports|scout_events|pit_reports|video_reports';
const DESTRUCTIVE: [RegExp, string][] = [
  [/\bdrop\s+table\b/i, 'drop table'],
  [/\btruncate\b/i, 'truncate'],
  [/\bdrop\s+column\b/i, 'drop column'],
  [/\balter\s+column\b[^;]*\btype\b/i, 'column type change'],
  [/\bdrop\s+schema\b/i, 'drop schema'],
  [new RegExp(`\\bdelete\\s+from\\s+(public\\.)?(${SCOUTING})\\b`, 'i'), 'delete from a scouting table'],
  [/\bdelete\s+from\s+private\./i, 'delete from a private (history / backup) table'],
  [new RegExp(`\\bupdate\\s+(public\\.)?(${SCOUTING})\\b(?![^;]*deleted_at)`, 'i'), 'bulk update of scouting (other than soft delete)'],
];

describe('migrations are additive', () => {
  it('migration files are numbered without gaps or duplicates', () => {
    const nums = files.map((f) => Number(f.slice(0, 4)));
    expect(new Set(nums).size).toBe(nums.length);
    nums.forEach((n, i) => expect(n).toBe(i + 1));
  });

  for (const { f, sql } of migrations) {
    it(`${f} has no unmarked destructive statements`, () => {
      const problems: string[] = [];
      sql.split('\n').forEach((line, i) => {
        const code = line.replace(/--.*$/, '');
        if (/data-safety:\s*ok/i.test(line)) return;
        for (const [re, what] of DESTRUCTIVE) if (re.test(code)) problems.push(`${f}:${i + 1} ${what}: ${line.trim()}`);
      });
      // A destructive line must say why it is safe:  -- data-safety: ok (reason)
      expect(problems).toEqual([]);
    });
  }
});

let db: PGlite;
const U = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  scout: '00000000-0000-4000-8000-0000000000a2',
  viewer: '00000000-0000-4000-8000-0000000000a3',
};
const asSuper = () => db.exec(`reset role; set request.jwt.claim.sub = '';`);
const asUser = (id: string) => db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`);
const rows = async (sql: string, p: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, p)).rows;
const one = async (sql: string, p: unknown[] = []) => (await rows(sql, p))[0];

function bundle(id: string, opts: { status?: string; submitted_at?: string | null; deleted_at?: string | null; events?: number; note?: string } = {}) {
  const n = opts.events ?? 3;
  return JSON.stringify({
    submission: {
      id, match_key: 'Q1', alliance: 'red', teams: ['611'], stations: ['red1'], robot_count: 1, scout_id: U.scout, scout_name: 'Scout',
      device_id: 'dev', status: opts.status ?? 'submitted', started_at: 1, submitted_at: opts.submitted_at === undefined ? '2026-12-12T15:00:00Z' : opts.submitted_at,
      source: 'app', discarded: false, discard_reason: null, app_version: 'test', created_at: '2026-12-12T14:58:00Z', deleted_at: opts.deleted_at ?? null,
    },
    reports: [{ id: `${id}:611`, team_id: '611', station: 'red1', note: opts.note ?? 'fast', flags: [], mechanisms: {} }],
    events: Array.from({ length: n }, (_, i) => ({
      id: `${id.slice(0, 24)}${id.slice(-3)}${String(i).padStart(9, '0')}`, team_id: '611', t_ms: 20000 + i * 1000, phase: 'teleop', action: 'score', piece: 'carrot', target: 'L3', detail: null,
    })),
  });
}
const submit = (b: string) => db.query(`select public.submit_scouting($1::jsonb)`, [b]);
const sub = (id: string) => one(`select status, submitted_at, deleted_at, (select count(*)::int from public.scout_events e where e.submission_id = s.id) as events,
  (select note from public.robot_reports r where r.submission_id = s.id limit 1) as note from public.scout_submissions s where id = $1`, [id]);

/** Fingerprint of every scouting row (content, not just counts). */
async function fingerprint(extra: string[] = []) {
  await asSuper();
  const out: Record<string, unknown> = {};
  for (const t of [...SCOUTING.split('|'), ...extra]) out[t] = (await one(`select md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by to_jsonb(x)::text), '')) h, count(*)::int n from public.${t} x`));
  return out;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(shim);
  for (const m of migrations) await db.exec(m.sql);
  for (const [name, id] of Object.entries(U))
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@x.org`, JSON.stringify({ full_name: name })]);
  await db.exec(`update public.profiles set role = 'scout' where id = '${U.scout}';`);
});

describe('re-running every migration keeps all scouting exactly as it was', () => {
  it('scouting survives a full re-apply', async () => {
    await asUser(U.scout);
    for (let i = 0; i < 5; i++) await submit(bundle(`10000000-0000-4000-8000-00000000000${i}`, { events: 4 + i }));
    await db.query(`insert into public.pit_reports (id, team_id, author_id, author_name, data) values (gen_random_uuid(), '611', $1, 'Scout', '{"drivetrain":"swerve"}')`, [U.scout]);
    await asSuper();
    await db.query(`insert into public.video_reports (id, match_key, team_id, alliance, events) values ('Q1:611', 'Q1', '611', 'red', '[]')`);
    await db.query(`insert into public.picklist_entries (id, picking_team, team_id, tier, position) values (gen_random_uuid(), '611', '449', 'first', 1)`);
    await db.query(`update public.settings set value = '"live"' where key = 'data_mode'`);
    const others = ['profiles', 'settings', 'teams', 'matches', 'picklist_entries'];
    const before = await fingerprint(others);
    expect((before.scout_events as { n: number }).n).toBe(4 + 5 + 6 + 7 + 8);
    for (const m of migrations) await db.exec(m.sql);
    expect(await fingerprint(others)).toEqual(before);
  });
});

describe('stale copies cannot overwrite submitted scouting', () => {
  const id = '20000000-0000-4000-8000-000000000001';
  it('an old draft / live copy is ignored', async () => {
    await asUser(U.scout);
    await submit(bundle(id, { events: 6, note: 'final' }));
    await submit(bundle(id, { status: 'live', submitted_at: null, events: 2, note: 'draft' }));
    expect(await sub(id)).toMatchObject({ status: 'submitted', events: 6, note: 'final' });
  });

  it('an older submitted re-send is ignored; a real edit still goes through', async () => {
    await asUser(U.scout);
    await submit(bundle(id, { submitted_at: '2026-12-12T14:59:00Z', events: 1, note: 'older' }));
    expect(await sub(id)).toMatchObject({ events: 6, note: 'final' });
    await submit(bundle(id, { events: 7, note: 'edited' })); // same submit time = an edit
    expect(await sub(id)).toMatchObject({ events: 7, note: 'edited' });
  });

  it('cleared scouting stays cleared when an old device re-sends it', async () => {
    await asUser(U.admin);
    await rows(`select public.admin_clear_scouting(true, false)`);
    await asUser(U.scout);
    await submit(bundle(id, { events: 7, note: 'edited' }));
    expect((await sub(id)).deleted_at).not.toBeNull();
  });
});

describe('history and backups', () => {
  const id = '30000000-0000-4000-8000-000000000001';
  it('live re-sends are not kept, edits of submitted scouting are', async () => {
    await asSuper();
    const h0 = (await one(`select count(*)::int n from private.scouting_history`)).n as number;
    await asUser(U.scout);
    for (let i = 1; i <= 5; i++) await submit(bundle(id, { status: 'live', submitted_at: null, events: i }));
    await asSuper();
    expect((await one(`select count(*)::int n from private.scouting_history`)).n).toBe(h0);
    await asUser(U.scout);
    await submit(bundle(id, { events: 5, note: 'v1' }));
    await submit(bundle(id, { events: 3, note: 'v2' }));
    await asSuper();
    const old = await rows(`select old_row from private.scouting_history where table_name = 'robot_reports' and row_key = $1`, [`${id}:611`]);
    expect(old.map((r) => (r.old_row as { note: string }).note)).toContain('v1');
  });

  it('only admins can back up; a restore brings corrupted scouting back and can be undone', async () => {
    await asUser(U.scout);
    await expect(rows(`select public.admin_backup_scouting('x')`)).rejects.toThrow(/only an admin/);
    await expect(rows(`select private.snapshot_scouting('x')`)).rejects.toThrow(/permission denied/i);
    await asUser(U.admin);
    const backup = Number((await one(`select public.admin_backup_scouting('before test') as id`)).id);
    expect((await rows(`select * from public.admin_list_backups()`)).some((b) => Number(b.id) === backup)).toBe(true);
    const before = await fingerprint();
    // corrupt: a buggy client wipes the event log and the note
    await asSuper();
    await db.query(`delete from public.scout_events where submission_id = $1`, [id]);
    await db.query(`update public.robot_reports set note = 'garbage' where submission_id = $1`, [id]);
    expect((await sub(id)).events).toBe(0);
    const r = (await one(`select private.restore_scouting($1) as r`, [backup])).r as { backup_before_restore: number };
    expect(await sub(id)).toMatchObject({ events: 3, note: 'v2' });
    const after = await fingerprint();
    for (const t of Object.keys(before)) expect((after[t] as { n: number }).n).toBe((before[t] as { n: number }).n);
    expect(r.backup_before_restore).toBeGreaterThan(backup);
  });

  it('clearing takes a backup first', async () => {
    await asUser(U.admin);
    const res = (await one(`select public.admin_clear_scouting(true, true) as r`)).r as { backup_id: number };
    await asSuper();
    expect((await one(`select label from private.scouting_snapshots where id = $1`, [res.backup_id])).label).toBe('before clear');
  });

  it('history and backups are not readable through the API', async () => {
    await asUser(U.admin);
    await expect(rows(`select * from private.scouting_history`)).rejects.toThrow(/permission denied/i);
    await expect(rows(`select * from private.scouting_snapshots`)).rejects.toThrow(/permission denied/i);
  });
});

describe('cleared official results come back when real ones arrive', () => {
  it('new content for a cleared match key is visible again; an identical re-send stays hidden', async () => {
    await asSuper();
    await db.exec(`insert into public.matches (key, comp_level, match_number, label, red, blue, played, source)
                   values ('Q9', 'qm', 9, 'Q9', '{1,2,3}', '{4,5,6}', true, 'api')`);
    await db.exec(`update public.matches set deleted_at = now() where key = 'Q9'`);
    // an old app version upserts without deleted_at
    await db.exec(`insert into public.matches (key, comp_level, match_number, label, red, blue, played, source)
                   values ('Q9', 'qm', 9, 'Q9', '{1,2,3}', '{4,5,6}', true, 'api')
                   on conflict (key) do update set red = excluded.red, blue = excluded.blue`);
    expect((await one(`select deleted_at from public.matches where key = 'Q9'`)).deleted_at).not.toBeNull();
    await db.exec(`insert into public.matches (key, comp_level, match_number, label, red, blue, played, source)
                   values ('Q9', 'qm', 9, 'Q9', '{611,449,321}', '{526,3504,686}', false, 'api')
                   on conflict (key) do update set red = excluded.red, blue = excluded.blue, played = excluded.played`);
    expect(await one(`select deleted_at, red from public.matches where key = 'Q9'`)).toMatchObject({ deleted_at: null, red: ['611', '449', '321'] });
  });
});
