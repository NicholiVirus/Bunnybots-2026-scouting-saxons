import { describe, expect, it } from 'vitest';
import type { MatchRow, ScoutEvent, ScoutSubmission, Station } from '@/data/types';
import { emptyBreakdown } from '@/game/scoring';
import { buildRecords } from './records';
import { totalsFromEvents } from './derive';

const RED = ['611', '449', '321'];
const sub = (id: string, teams: string[]): ScoutSubmission => ({
  id, match_key: 'Q1', alliance: 'red', teams, stations: teams.map((_, i) => `red${i + 1}` as Station), robot_count: teams.length,
  scout_id: null, scout_name: 'S', device_id: 'd', status: 'submitted', started_at: 0, submitted_at: '2026-12-12T10:00:00Z', source: 'app',
  discarded: false, discard_reason: null, app_version: 't', created_at: '', updated_at: '',
});
let n = 0;
const ev = (sid: string, team: string, action: ScoutEvent['action'], piece: ScoutEvent['piece'] = null, target: ScoutEvent['target'] = null, t = 30): ScoutEvent => ({
  id: `e${n++}`, submission_id: sid, team_id: team, t_ms: t * 1000, phase: t < 15 ? 'auto' : 'teleop', action, piece, target, detail: null,
});
const match = (bd: ReturnType<typeof emptyBreakdown> | null): MatchRow => ({
  key: 'Q1', comp_level: 'qm', match_number: 1, label: 'Q1', red: RED, blue: ['526', '3504', '686'], played: !!bd, red_score: 0, blue_score: 0,
  source: 'api', updated_at: '', breakdown: bd ? { red: bd, blue: emptyBreakdown() } : null,
});
const opts = { cycleOpts: { burstWindowMs: 0, outlierCapMs: 60_000 }, disagreePoints: 5, reports: [] };

describe('field data wins over scouting', () => {
  // scouts saw 611: 4 carrots on L2, 449: 2 carrots on L2, 321: 1 cake in the oven
  const events = [
    ...Array.from({ length: 4 }, () => ev('A', '611', 'score', 'carrot', 'L2')),
    ...Array.from({ length: 2 }, () => ev('A', '449', 'score', 'carrot', 'L2')),
    ev('A', '321', 'score', 'cake', 'oven'),
    ev('A', '611', 'haul', 'carrot', 'haul'),
  ];

  it('rescales placements to the final field count (pieces shifted / fell off) and takes taxi, park, haul per robot', () => {
    const bd = emptyBreakdown();
    bd.pantry.carrot.L2 = 3; // 6 scouted, 3 stayed
    bd.oven.cake = 1;
    bd.taxi = [true, false, true];
    bd.park = [false, true, true];
    bd.haul = { carrot: [0, 2, 0], cake: [0, 0, 1] };
    const recs = buildRecords({ ...opts, submissions: [sub('A', RED)], events, matches: [match(bd)] });
    const r611 = recs.find((r) => r.team === '611')!;
    const r449 = recs.find((r) => r.team === '449')!;
    expect(r611.official).toBe(true);
    expect(r611.totals.teleop.pantry.carrot.L2).toBe(2); // 4 × 3/6
    expect(r449.totals.teleop.pantry.carrot.L2).toBe(1);
    expect(r611.scoutedTotals.teleop.pantry.carrot.L2).toBe(4); // raw kept for accuracy
    expect(r611.totals.auto.taxi).toBe(true);
    expect(r611.totals.parked).toBe(false);
    expect(r611.totals.haul).toEqual({ carrot: 0, cake: 0 }); // scout said 1, field says 0
    expect(r449.totals.parked).toBe(true);
    expect(r449.totals.haul.carrot).toBe(2);
    expect(r611.points.total).toBeLessThan(r611.scoutedPoints.total);
  });

  it('with a robot unscouted, only scales DOWN (the missing robot may have scored the rest)', () => {
    const bd = emptyBreakdown();
    bd.pantry.carrot.L2 = 10;
    const two = events.filter((e) => e.team_id !== '321');
    const recs = buildRecords({ ...opts, submissions: [sub('A', ['611', '449'])], events: two, matches: [match(bd)] });
    expect(recs.find((r) => r.team === '611')!.totals.teleop.pantry.carrot.L2).toBe(4);
    bd.pantry.carrot.L2 = 3;
    const down = buildRecords({ ...opts, submissions: [sub('A', ['611', '449'])], events: two, matches: [match(bd)] });
    expect(down.find((r) => r.team === '611')!.totals.teleop.pantry.carrot.L2).toBe(2);
  });

  it('before the field data arrives, the scouting stands', () => {
    const recs = buildRecords({ ...opts, submissions: [sub('A', RED)], events, matches: [match(null)] });
    const r = recs.find((x) => x.team === '611')!;
    expect(r.official).toBe(false);
    expect(r.totals.teleop.pantry.carrot.L2).toBe(4);
  });

  it('scouts no longer report parking: a haul implies parked, otherwise unknown', () => {
    expect(totalsFromEvents([ev('A', '611', 'haul', 'cake', 'haul')]).parked).toBe(true);
    expect(totalsFromEvents([ev('A', '611', 'score', 'carrot', 'L1')]).parked).toBeNull();
  });
});
