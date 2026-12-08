/**
 * The Bunnybots Alliance (field system) always wins over scouting.
 *
 * Per robot the field reports taxi, park and haul → those replace what was scouted.
 * Per alliance it reports the FINAL Pantry and Oven counts. Pieces get shifted between
 * levels, knocked off, or fall out after a scout tapped them, so the scouted placements
 * for each piece + target are rescaled to the field's count:
 *  - all 3 robots scouted: shares are scaled so they add up to exactly the field count
 *  - some robots not scouted: scaled DOWN only (more than the field saw cannot have stayed;
 *    fewer may be the unscouted robot's)
 * Auto / teleop split is kept in proportion. Raw scouting stays on the record
 * (scoutedTotals / scoutedPoints) for scout accuracy and disagreement checks.
 */
import { PIECES, SHELVES, type Piece } from '@/game/harvestHavoc.config';
import type { MatchRow } from '@/data/types';
import { robotPoints, UNKNOWN_LEVEL_ASSUMED, type RobotTotals } from './derive';
import type { TeamMatchRecord } from './records';

type Tgt = (typeof SHELVES)[number] | 'oven';
const TARGETS: readonly Tgt[] = [...SHELVES, 'oven'];

function cloneTotals(t: RobotTotals): RobotTotals {
  return structuredClone(t);
}

const placed = (t: RobotTotals, piece: Piece, tgt: Tgt, phase: 'auto' | 'teleop') =>
  tgt === 'oven' ? t[phase].oven[piece] : t[phase].pantry[piece][tgt];

function scale(t: RobotTotals, piece: Piece, tgt: Tgt, f: number) {
  for (const phase of ['auto', 'teleop'] as const) {
    if (tgt === 'oven') t[phase].oven[piece] *= f;
    else t[phase].pantry[piece][tgt] *= f;
  }
}

/** Returns new records; ones from a match with field data are adjusted and marked `official`. */
export function reconcileWithOfficial(records: readonly TeamMatchRecord[], matches: readonly MatchRow[]): TeamMatchRecord[] {
  const by = new Map(records.map((r) => [r.key, r]));
  const out = new Map<string, TeamMatchRecord>();
  for (const m of matches) {
    if (!m.played || !m.breakdown) continue;
    for (const side of ['red', 'blue'] as const) {
      const b = m.breakdown[side];
      if (!b) continue;
      const idx = m[side].map((team) => by.get(`${m.key}:${team}`));
      if (!idx.some(Boolean)) continue;
      const totals = idx.map((r) => {
        if (!r) return null;
        const t = cloneTotals(r.totals);
        // auto carrots with no level (QRScout imports) count at the assumed level for the rescale
        t.auto.pantry.carrot[UNKNOWN_LEVEL_ASSUMED] += t.auto.unknownLevelCarrots;
        t.auto.unknownLevelCarrots = 0;
        return t;
      });
      // per robot: taxi / park / haul straight from the field
      totals.forEach((t, i) => {
        if (!t) return;
        if (typeof b.taxi?.[i] === 'boolean') t.auto.taxi = b.taxi[i];
        if (typeof b.park?.[i] === 'boolean') t.parked = b.park[i];
        if (b.haul) t.haul = { carrot: b.haul.carrot?.[i] ?? 0, cake: b.haul.cake?.[i] ?? 0 };
      });
      // per alliance: rescale placements to the final field count
      const allScouted = totals.length === 3 && totals.every(Boolean);
      for (const piece of PIECES) {
        for (const tgt of TARGETS) {
          const official = tgt === 'oven' ? b.oven[piece] : b.pantry[piece][tgt];
          if (typeof official !== 'number') continue;
          const scouted = totals.reduce((a, t) => a + (t ? placed(t, piece, tgt, 'auto') + placed(t, piece, tgt, 'teleop') : 0), 0);
          if (scouted <= 0) continue;
          if (!allScouted && scouted <= official) continue;
          const f = official / scouted;
          for (const t of totals) if (t) scale(t, piece, tgt, f);
        }
      }
      idx.forEach((r, i) => {
        if (!r) return;
        const t = totals[i]!;
        out.set(r.key, { ...r, totals: t, points: robotPoints(t), official: true });
      });
    }
  }
  return records.map((r) => out.get(r.key) ?? r);
}
