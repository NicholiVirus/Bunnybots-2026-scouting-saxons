/**
 * Admin "Clear scouting data". With a server, the admin_clear_scouting RPC
 * soft-deletes the rows so every device drops them on its next sync; this
 * device is wiped right away. Without a server (local/demo) only this device
 * is cleared.
 */
import { db } from './db';
import { serverSyncActive } from './repo';
import { getSupabase } from '@/sync/supabase';
import { syncStatus } from '@/sync/status';

export interface ClearScope {
  match: boolean;
  pit: boolean;
}

export interface ClearResult {
  match_submissions: number;
  pit_reports: number;
  /** false when only this device was cleared (no server). */
  server: boolean;
}

const MATCH_OUTBOX = new Set(['scouting_bundle', 'scout_submissions', 'robot_reports', 'scout_events', 'video_reports']);

export async function clearScoutingData(scope: ClearScope): Promise<ClearResult> {
  if (!scope.match && !scope.pit) throw new Error('Pick what to clear.');
  let counts = { match_submissions: 0, pit_reports: 0 };
  const server = serverSyncActive();
  if (server) {
    const sb = getSupabase();
    if (!sb) throw new Error('Not connected to the server.');
    if (typeof navigator !== 'undefined' && navigator.onLine === false)
      throw new Error('You are offline. Clearing needs a connection so every device gets it.');
    const { data, error } = await sb.rpc('admin_clear_scouting', { p_match: scope.match, p_pit: scope.pit });
    if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No connection. Try again when online.' : error.message);
    counts = data as typeof counts;
  }

  const local = { match_submissions: 0, pit_reports: 0 };
  await db.transaction('rw', [db.scout_submissions, db.robot_reports, db.scout_events, db.video_reports, db.pit_reports, db.outbox], async () => {
    if (scope.match) {
      local.match_submissions = await db.scout_submissions.count();
      await db.scout_submissions.clear();
      await db.robot_reports.clear();
      await db.scout_events.clear();
      await db.video_reports.clear();
    }
    if (scope.pit) {
      local.pit_reports = await db.pit_reports.count();
      await db.pit_reports.clear();
    }
    // unsent copies of cleared rows must not be pushed back up
    await db.outbox
      .filter((o) => (scope.match && MATCH_OUTBOX.has(o.table)) || (scope.pit && o.table === 'pit_reports'))
      .delete();
  });
  const pending = await db.outbox.where('status').equals('pending').count();
  syncStatus.set({ pending });

  return server ? { ...counts, server } : { ...local, server };
}

export interface BackupInfo {
  id: number;
  at: string;
  label: string;
  counts: Record<string, number>;
}

function serverOrThrow() {
  if (!serverSyncActive()) throw new Error('Server backups need a connected Supabase project. Use Exports → full export on this device instead.');
  const sb = getSupabase();
  if (!sb) throw new Error('Not connected to the server.');
  return sb;
}

/** Admin: copy all scouting on the server into a backup (newest 10 are kept). */
export async function backupScouting(label = 'manual backup'): Promise<number> {
  const { data, error } = await serverOrThrow().rpc('admin_backup_scouting', { p_label: label });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No connection. Try again when online.' : error.message);
  return Number(data);
}

export async function listBackups(): Promise<BackupInfo[]> {
  const { data, error } = await serverOrThrow().rpc('admin_list_backups');
  if (error) throw new Error(error.message);
  return ((data ?? []) as BackupInfo[]).map((b) => ({ ...b, id: Number(b.id) }));
}
