/**
 * Submissions → one record per (match, team). When 2+ scouts covered the same
 * robot: counts are AVERAGED, cycle timestamps come from the scout who watched
 * the FEWEST robots (most precise), and big disagreements are flagged.
 *
 * Automatic video scouting (video_reports) is attached to each record for a
 * side-by-side view (`video`), and fills the gaps: a robot-match no human
 * scouted becomes a record from the video alone (`source: 'video'`), so stats
 * still count it but every screen can label it.
 */
import { CYCLE_WEIGHT_BY_ROBOT_COUNT } from '@/config/defaults';
import { INTAKE_SOURCES, SHELVES, type DefenseType, type Mechanism, type MechStatus, type ProblemFlag } from '@/game/harvestHavoc.config';
import type { Alliance, MatchRow, RobotReport, ScoutEvent, ScoutSubmission, Station, VideoReport } from '@/data/types';
import { normalizeTeamId } from '@/lib/teamIds';
import { reconcileWithOfficial } from './official';
import { cleanVideoEvent } from '@/sources/video';
import { computeCycles, type CycleOptions, type CycleResult } from './cycles';
import { emptyTotals, robotPoints, totalsFromEvents, totalsFromOverride, type RobotPoints, type RobotTotals } from './derive';

export interface ScoutedRobot {
  team: string;
  submission: ScoutSubmission;
  report: RobotReport | undefined;
  events: ScoutEvent[];
  totals: RobotTotals;
  points: RobotPoints;
  cycles: CycleResult | null;
}

/** The video scout's view of one robot-match, computed with the same code as a human scout's taps. */
export interface VideoSide {
  report: VideoReport;
  events: ScoutEvent[];
  totals: RobotTotals;
  points: RobotPoints;
  cycles: CycleResult | null;
  /** video total − human total (null for a video-only record) */
  diff: number | null;
  /** |diff| within the disagreement threshold (null for a video-only record) */
  agrees: boolean | null;
}

export interface TeamMatchRecord {
  key: string;
  /** 'video' = no human scouted this robot-match; everything comes from the video scout */
  source: 'human' | 'video';
  video: VideoSide | null;
  team: string;
  matchKey: string;
  matchNumber: number;
  compLevel: 'qm' | 'po';
  alliance: Alliance;
  station: Station | null;
  scouts: ScoutedRobot[];
  totals: RobotTotals;
  points: RobotPoints;
  /** Cycles from the most precise scout (fewest robots watched). */
  cycles: CycleResult | null;
  cycleRobotCount: number | null;
  cycleWeight: number;
  flags: ProblemFlag[];
  flagDisagree: boolean;
  defense: { played: boolean; type: DefenseType | null; rating: number | null };
  driverRating: number | null;
  notes: { scout: string; text: string; at: string }[];
  mechanisms: Partial<Record<Mechanism, MechStatus[]>>;
  /** Relative ranks this robot got from multi-robot scouts. */
  relRanks: { among: string[]; quickness: number | null; awareness: number | null; defenseResistance: number | null }[];
  pointsSpread: number;
  disagree: boolean;
  totalsOnly: boolean;
  /** What was scouted, before the field data (Bunnybots Alliance) corrected it. */
  scoutedTotals: RobotTotals;
  scoutedPoints: RobotPoints;
  /** true once the field's results for this match replaced / rescaled the scouted numbers */
  official: boolean;
}

export interface BuildRecordsInput {
  submissions: readonly ScoutSubmission[];
  reports: readonly RobotReport[];
  events: readonly ScoutEvent[];
  matches: readonly MatchRow[];
  cycleOpts: CycleOptions;
  disagreePoints: number;
  /** automatic video scouting; optional */
  video?: readonly VideoReport[];
}

/**
 * A video report's events as ScoutEvents (stable ids, a synthetic submission id). Rows the video PC pushes
 * straight to the server skip the file import's checks, so events are checked here too: one unexpected
 * piece (say "Carrot") would otherwise throw in totalsFromEvents and take down the whole analytics model.
 */
export function videoEvents(v: VideoReport): ScoutEvent[] {
  const out: ScoutEvent[] = [];
  (Array.isArray(v.events) ? v.events : []).forEach((raw, i) => {
    const e = cleanVideoEvent(raw);
    if (!e) return;
    out.push({
      id: `video:${v.id}:${i}`,
      submission_id: `video:${v.id}`,
      team_id: v.team_id,
      t_ms: e.t_ms,
      phase: e.phase,
      action: e.action,
      piece: e.piece ?? null,
      target: e.target ?? null,
      detail: e.detail ?? null,
    });
  });
  return out;
}

function videoSide(v: VideoReport, opts: CycleOptions, human: RobotPoints | null, disagreePoints: number): VideoSide {
  const events = videoEvents(v);
  const totals = totalsFromEvents(events);
  const points = robotPoints(totals);
  const diff = human ? points.total - human.total : null;
  return {
    report: v,
    events,
    totals,
    points,
    cycles: computeCycles(events, opts),
    diff,
    agrees: diff === null ? null : Math.abs(diff) <= disagreePoints,
  };
}

function avgTotals(list: RobotTotals[]): RobotTotals {
  if (list.length === 1) return list[0];
  const n = list.length;
  const t = emptyTotals();
  const avg = (f: (x: RobotTotals) => number) => list.reduce((a, x) => a + f(x), 0) / n;
  const maj = (f: (x: RobotTotals) => boolean | null) => {
    const known = list.map(f).filter((v) => v !== null);
    return known.length ? known.filter(Boolean).length * 2 >= known.length : null;
  };
  for (const s of SHELVES) {
    t.auto.pantry.carrot[s] = avg((x) => x.auto.pantry.carrot[s]);
    t.auto.pantry.cake[s] = avg((x) => x.auto.pantry.cake[s]);
    t.teleop.pantry.carrot[s] = avg((x) => x.teleop.pantry.carrot[s]);
    t.teleop.pantry.cake[s] = avg((x) => x.teleop.pantry.cake[s]);
  }
  t.auto.oven = { carrot: avg((x) => x.auto.oven.carrot), cake: avg((x) => x.auto.oven.cake) };
  t.teleop.oven = { carrot: avg((x) => x.teleop.oven.carrot), cake: avg((x) => x.teleop.oven.cake) };
  t.auto.unknownLevelCarrots = avg((x) => x.auto.unknownLevelCarrots);
  t.auto.taxi = maj((x) => x.auto.taxi);
  t.parked = maj((x) => x.parked);
  t.haul = { carrot: avg((x) => x.haul.carrot), cake: avg((x) => x.haul.cake) };
  for (const s of INTAKE_SOURCES) t.intakes[s] = avg((x) => x.intakes[s]);
  t.drops = avg((x) => x.drops);
  t.handoffs = avg((x) => x.handoffs);
  t.flags = [...new Set(list.flatMap((x) => x.flags))];
  return t;
}

function avgPoints(list: RobotPoints[]): RobotPoints {
  if (list.length === 1) return list[0];
  const keys = Object.keys(list[0]) as (keyof RobotPoints)[];
  return Object.fromEntries(keys.map((k) => [k, list.reduce((a, p) => a + p[k], 0) / list.length])) as unknown as RobotPoints;
}

export function scoutedRobots(input: BuildRecordsInput): ScoutedRobot[] {
  const live = input.submissions.filter((s) => s.status === 'submitted' && !s.discarded && !s.deleted_at);
  const reportsBy = new Map<string, RobotReport>();
  for (const r of input.reports) reportsBy.set(`${r.submission_id}:${r.team_id}`, r);
  const eventsBy = new Map<string, ScoutEvent[]>();
  for (const e of input.events) {
    const k = `${e.submission_id}:${e.team_id}`;
    const arr = eventsBy.get(k);
    if (arr) arr.push(e);
    else eventsBy.set(k, [e]);
  }
  const out: ScoutedRobot[] = [];
  for (const s of live) {
    for (const team of s.teams) {
      const report = reportsBy.get(`${s.id}:${team}`);
      const events = eventsBy.get(`${s.id}:${team}`) ?? [];
      const totals = report?.totals_override ? totalsFromOverride(report.totals_override) : totalsFromEvents(events);
      // flags confirmed post-match (report) win over the live taps
      if (report) totals.flags = [...new Set([...report.flags])];
      out.push({
        team,
        submission: s,
        report,
        events,
        totals,
        points: robotPoints(totals),
        cycles: report?.totals_override ? null : computeCycles(events, input.cycleOpts),
      });
    }
  }
  return out;
}

export function buildRecords(input: BuildRecordsInput): TeamMatchRecord[] {
  const matchBy = new Map(input.matches.map((m) => [m.key, m]));
  const groups = new Map<string, ScoutedRobot[]>();
  for (const r of scoutedRobots(input)) {
    const key = `${r.submission.match_key}:${r.team}`;
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }
  const videoBy = new Map<string, VideoReport>();
  for (const raw of input.video ?? []) {
    if (raw.deleted_at) continue;
    // rows the video PC pushes straight to the server (saxon-push) skip the file import's team-id cleanup
    const team = normalizeTeamId(raw.team_id) ?? raw.team_id;
    const v = team === raw.team_id ? raw : { ...raw, team_id: team };
    videoBy.set(`${v.match_key}:${v.team_id}`, v);
  }
  const records: TeamMatchRecord[] = [];
  for (const [key, scouts] of groups) {
    const [matchKey, team] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)];
    const m = matchBy.get(matchKey);
    const s0 = scouts[0].submission;
    const totals = avgTotals(scouts.map((s) => s.totals));
    const points = avgPoints(scouts.map((s) => s.points));
    const withCycles = scouts.filter((s) => s.cycles && s.events.length);
    const best = [...withCycles].sort(
      (a, b) =>
        a.submission.robot_count - b.submission.robot_count ||
        b.events.length - a.events.length ||
        String(a.submission.submitted_at).localeCompare(String(b.submission.submitted_at)),
    )[0];
    const flagSigs = scouts.map((s) => [...s.totals.flags].sort().join(','));
    const reports = scouts.map((s) => s.report).filter(Boolean) as RobotReport[];
    const defenseVotes = reports.filter((r) => r.defense_played).length;
    const defenseTypes = reports.map((r) => r.defense_type).filter(Boolean) as DefenseType[];
    const ratings = reports.map((r) => r.defense_rating).filter((x): x is number => x !== null && x !== undefined);
    const drivers = reports.map((r) => r.driver_rating).filter((x): x is number => x !== null && x !== undefined);
    const mech: Partial<Record<Mechanism, MechStatus[]>> = {};
    for (const r of reports)
      for (const [k, v] of Object.entries(r.mechanisms ?? {})) {
        if (!v) continue;
        (mech[k as Mechanism] ??= []).push(v.status);
      }
    const totalsList = scouts.map((s) => s.points.total);
    const spread = Math.max(...totalsList) - Math.min(...totalsList);
    const station = (scouts[0].report?.station ?? null) as Station | null;
    const alliance: Alliance = m ? (m.red.includes(team) ? 'red' : 'blue') : s0.alliance;
    const vr = videoBy.get(key);
    records.push({
      key,
      source: 'human',
      video: vr ? videoSide(vr, input.cycleOpts, points, input.disagreePoints) : null,
      team,
      matchKey,
      matchNumber: m?.match_number ?? (Number(matchKey.replace(/\D/g, '')) || 0),
      compLevel: m?.comp_level ?? (matchKey.startsWith('Q') ? 'qm' : 'po'),
      alliance,
      station,
      scouts,
      totals,
      points,
      cycles: best?.cycles ?? null,
      cycleRobotCount: best ? best.submission.robot_count : null,
      cycleWeight: best ? CYCLE_WEIGHT_BY_ROBOT_COUNT[best.submission.robot_count] ?? 0.35 : 0,
      flags: totals.flags,
      flagDisagree: new Set(flagSigs).size > 1,
      defense: {
        played: reports.length > 0 && defenseVotes * 2 >= reports.length && defenseVotes > 0,
        type: defenseTypes.sort((a, b) => defenseTypes.filter((x) => x === b).length - defenseTypes.filter((x) => x === a).length)[0] ?? null,
        rating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
      },
      driverRating: drivers.length ? drivers.reduce((a, b) => a + b, 0) / drivers.length : null,
      notes: reports
        .filter((r) => r.note?.trim())
        .map((r) => ({ scout: scouts.find((s) => s.report === r)?.submission.scout_name ?? '', text: r.note.trim(), at: r.updated_at })),
      mechanisms: mech,
      relRanks: scouts
        .filter((s) => s.submission.teams.length > 1 && s.report && (s.report.rank_quickness || s.report.rank_awareness || s.report.rank_defense_resistance))
        .map((s) => ({
          among: s.submission.teams,
          quickness: s.report!.rank_quickness,
          awareness: s.report!.rank_awareness,
          defenseResistance: s.report!.rank_defense_resistance,
        })),
      pointsSpread: spread,
      disagree: scouts.length > 1 && spread > input.disagreePoints,
      totalsOnly: scouts.every((s) => !!s.report?.totals_override),
      scoutedTotals: totals,
      scoutedPoints: points,
      official: false,
    });
  }
  // gaps: robot-matches only the video scout saw
  for (const [key, v] of videoBy) {
    if (groups.has(key)) continue;
    const m = matchBy.get(v.match_key);
    // a team the match's lineup doesn't have is a misread bumper number: counting it would invent stats for
    // a team that never played (or one not at the event). No lineup yet = nothing to check against.
    if (m && (m.red.length || m.blue.length) && !m.red.includes(v.team_id) && !m.blue.includes(v.team_id)) continue;
    const side = videoSide(v, input.cycleOpts, null, input.disagreePoints);
    const alliance: Alliance = m ? (m.red.includes(v.team_id) ? 'red' : m.blue.includes(v.team_id) ? 'blue' : v.alliance) : v.alliance;
    records.push({
      key,
      source: 'video',
      video: side,
      team: v.team_id,
      matchKey: v.match_key,
      matchNumber: m?.match_number ?? (Number(v.match_key.replace(/\D/g, '')) || 0),
      compLevel: m?.comp_level ?? (v.match_key.startsWith('Q') ? 'qm' : 'po'),
      alliance,
      station: (['1', '2', '3'].includes(v.station) ? `${alliance}${v.station}` : null) as Station | null,
      scouts: [],
      totals: side.totals,
      points: side.points,
      cycles: side.cycles,
      cycleRobotCount: null,
      // video cycle times are machine-timed but the shelf reader confirms fills ~0.5 s late: weigh them like a
      // scout watching three robots
      cycleWeight: CYCLE_WEIGHT_BY_ROBOT_COUNT[3] ?? 0.35,
      flags: [],
      flagDisagree: false,
      defense: { played: false, type: null, rating: null },
      driverRating: null,
      notes: [],
      mechanisms: {},
      relRanks: [],
      pointsSpread: 0,
      disagree: false,
      totalsOnly: false,
      scoutedTotals: side.totals,
      scoutedPoints: side.points,
      official: false,
    });
  }
  return reconcileWithOfficial(records, input.matches).sort((a, b) => (a.compLevel === b.compLevel ? a.matchNumber - b.matchNumber : a.compLevel === 'qm' ? -1 : 1));
}
