/**
 * Scout leaderboard: volume + quality (accuracy vs the field system), with badges.
 *
 * Points
 *  - 10 per MATCH scouted. Watching 2–3 robots in one match earns the same as 1 robot
 *    (no reward for scouting several robots at once).
 *  - +10% on a match scouted in a row: the scout also scouted the previous match in the schedule.
 *  - 8 per pit profile, 2 per match with a written note (max 1 per match).
 *  - up to 50 for accuracy vs the Bunnybots Alliance field data.
 */
import type { MatchRow, PitReport, RobotReport, ScoutSubmission } from '@/data/types';
import { mean } from '@/lib/stats';

export interface ScoutRow {
  key: string;
  name: string;
  matches: number;
  robots: number;
  multiRobot: number;
  pit: number;
  reports: number;
  notes: number;
  accuracy: number | null;
  accuracyN: number;
  /** matches scouted right after another match this scout also scouted */
  streakMatches: number;
  /** longest run of back-to-back matches */
  bestStreak: number;
  points: number;
  badges: string[];
}

export const POINTS = { match: 10, streakBonus: 0.1, pit: 8, note: 2, accuracyMax: 50 } as const;

/** Schedule order of match keys (quals, then playoffs), falling back to the key's number. */
export function matchOrder(matches: readonly Pick<MatchRow, 'key' | 'comp_level' | 'match_number'>[], keys: Iterable<string>): string[] {
  const known = new Map(matches.map((m) => [m.key, m]));
  const all = new Set<string>([...matches.map((m) => m.key), ...keys]);
  const rank = (k: string) => {
    const m = known.get(k);
    const qm = m ? m.comp_level === 'qm' : /^Q/i.test(k);
    return [qm ? 0 : 1, m?.match_number ?? (Number(k.replace(/\D/g, '')) || 0)] as const;
  };
  return [...all].sort((a, b) => {
    const [la, na] = rank(a);
    const [lb, nb] = rank(b);
    return la - lb || na - nb || a.localeCompare(b);
  });
}

export function scoutKey(id: string | null, name: string) {
  return id ?? `name:${(name || 'unknown').trim().toLowerCase()}`;
}

export function buildLeaderboard(
  subs: readonly ScoutSubmission[],
  reports: readonly RobotReport[],
  pit: readonly PitReport[],
  accuracy: Map<string, number[]>,
  opts: { day?: string | null; matches?: readonly Pick<MatchRow, 'key' | 'comp_level' | 'match_number'>[] } = {},
): ScoutRow[] {
  const inDay = (iso: string | null | undefined) => {
    if (!opts.day) return true;
    if (!iso) return false;
    const d = new Date(iso);
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return local === opts.day;
  };
  const rows = new Map<string, ScoutRow & { acc: number[]; keys: Set<string>; noted: Set<string> }>();
  const get = (id: string | null, name: string) => {
    const k = scoutKey(id, name);
    let r = rows.get(k);
    if (!r) {
      r = {
        key: k, name: name || 'unknown', matches: 0, robots: 0, multiRobot: 0, pit: 0, reports: 0, notes: 0, accuracy: null, accuracyN: 0,
        streakMatches: 0, bestStreak: 0, points: 0, badges: [], acc: [], keys: new Set(), noted: new Set(),
      };
      rows.set(k, r);
    }
    if (name && r.name === 'unknown') r.name = name;
    return r;
  };
  const repBySub = new Map<string, RobotReport[]>();
  for (const r of reports) repBySub.set(r.submission_id, [...(repBySub.get(r.submission_id) ?? []), r]);
  for (const s of subs) {
    if (s.status !== 'submitted' || s.discarded || s.deleted_at || !inDay(s.submitted_at)) continue;
    const r = get(s.scout_id, s.scout_name);
    r.keys.add(s.match_key);
    r.robots += s.teams.length;
    if (s.teams.length > 1) r.multiRobot++;
    const reps = repBySub.get(s.id) ?? [];
    r.reports += reps.filter((x) => Object.keys(x.mechanisms ?? {}).length > 0 || x.note?.trim()).length;
    if (reps.some((x) => x.note?.trim())) r.noted.add(s.match_key);
    r.acc.push(...(accuracy.get(s.id) ?? []));
  }
  for (const p of pit) {
    if (p.deleted_at || !inDay(p.created_at)) continue;
    get(p.author_id, p.author_name).pit++;
  }
  const order = matchOrder(opts.matches ?? [], [...rows.values()].flatMap((r) => [...r.keys]));
  const out: ScoutRow[] = [];
  for (const r of rows.values()) {
    r.matches = r.keys.size; // one scout, one match = one match, however many robots
    r.notes = r.noted.size;
    let run = 0;
    for (const k of order) {
      if (r.keys.has(k)) {
        run++;
        if (run > 1) r.streakMatches++;
        r.bestStreak = Math.max(r.bestStreak, run);
      } else run = 0;
    }
    const accuracy = r.acc.length ? mean(r.acc) : null;
    const badges: string[] = [];
    for (const [n, label] of [
      [50, '🏆 50 matches'],
      [25, '🥇 25 matches'],
      [10, '🥈 10 matches'],
    ] as const) {
      if (r.matches >= n) {
        badges.push(label);
        break;
      }
    }
    if (r.pit >= 10) badges.push('🔧 Pit master');
    if (r.bestStreak >= 5) badges.push(`🔥 ${r.bestStreak} in a row`);
    if (r.notes >= 25) badges.push('📝 Note taker');
    if (accuracy !== null && r.acc.length >= 5 && accuracy >= 0.9) badges.push('🎯 Sharpshooter');
    const points = Math.round(
      r.matches * POINTS.match +
        r.streakMatches * POINTS.match * POINTS.streakBonus +
        r.pit * POINTS.pit +
        r.notes * POINTS.note +
        (accuracy !== null ? accuracy * POINTS.accuracyMax : 0),
    );
    out.push({
      key: r.key, name: r.name, matches: r.matches, robots: r.robots, multiRobot: r.multiRobot, pit: r.pit, reports: r.reports, notes: r.notes,
      accuracy, accuracyN: r.acc.length, streakMatches: r.streakMatches, bestStreak: r.bestStreak, points, badges,
    });
  }
  return out.sort((a, b) => b.points - a.points || b.matches - a.matches);
}
