/**
 * App updates must never lose scouting saved on a phone (including scouting that
 * has not reached the server yet). Simulates a device that has data from the
 * first released app version, then opens it with the current app.
 *
 * If this fails after changing src/data/db.ts: add a NEW this.version(n) that only
 * adds stores / indexes. Never remove a store, set one to null, or change a
 * store's primary key: Dexie deletes the data in it.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { ScoutDB } from './db';

const PROTECTED = ['scout_submissions', 'robot_reports', 'scout_events', 'pit_reports', 'video_reports', 'photos', 'photo_blobs', 'outbox', 'picklist_entries'];

/** The first released layout (version 1), frozen. */
const V1 = {
  scout_submissions: 'id, match_key, scout_id, status, [match_key+alliance]',
  robot_reports: 'id, submission_id, team_id',
  scout_events: 'id, submission_id, team_id',
  pit_reports: 'id, team_id, author_id',
  photos: 'id, team_id',
  photo_blobs: 'id, team_id, uploaded',
  picklist_entries: 'id, picking_team, team_id',
  outbox: '++id, status, [table+key]',
  kv: 'key',
};

describe('phone database upgrades keep scouting', () => {
  it('data from the first app version (incl. unsent changes) survives opening the current app', async () => {
    const name = `upgrade-${Math.random()}`;
    const old = new Dexie(name);
    old.version(1).stores(V1);
    await old.open();
    await old.table('scout_submissions').put({ id: 's1', match_key: 'Q1', alliance: 'red', status: 'submitted', scout_id: null });
    await old.table('robot_reports').put({ id: 's1:611', submission_id: 's1', team_id: '611', note: 'fast' });
    await old.table('scout_events').bulkPut([1, 2, 3].map((i) => ({ id: `e${i}`, submission_id: 's1', team_id: '611', t_ms: i * 1000 })));
    await old.table('pit_reports').put({ id: 'p1', team_id: '611', author_id: null, data: { drivetrain: 'swerve' } });
    await old.table('outbox').add({ kind: 'scouting', table: 'scouting_bundle', key: 's1', status: 'pending', payload: {} });
    old.close();

    const now = new ScoutDB(name);
    await now.open();
    expect(await now.scout_submissions.get('s1')).toMatchObject({ status: 'submitted' });
    expect(await now.robot_reports.get('s1:611')).toMatchObject({ note: 'fast' });
    expect(await now.scout_events.where('submission_id').equals('s1').count()).toBe(3);
    expect(await now.pit_reports.get('p1')).toMatchObject({ data: { drivetrain: 'swerve' } });
    expect(await now.outbox.where('status').equals('pending').count()).toBe(1);
    now.close();
    await Dexie.delete(name);
  });

  it('scouting stores keep their primary keys in the current layout', async () => {
    const d = new ScoutDB(`layout-${Math.random()}`);
    await d.open();
    const names = d.tables.map((t) => t.name);
    for (const t of PROTECTED) expect(names).toContain(t);
    for (const [t, spec] of Object.entries(V1)) {
      const pk = spec.split(',')[0].trim().replace(/^\+\+/, '');
      expect(d.table(t).schema.primKey.name, `${t} primary key`).toBe(pk);
    }
    d.close();
  });
});
