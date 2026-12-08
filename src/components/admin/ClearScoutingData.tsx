'use client';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/data/db';
import { clearScoutingData } from '@/data/clearScouting';
import { Button, Card, Modal, inputCls } from '@/components/ui';

const CONFIRM_WORD = 'CLEAR';

/** Admin: wipe match and/or pit scouting (e.g. after practice day). */
export function ClearScoutingData() {
  const counts = useLiveQuery(
    async () => ({ match: await db.scout_submissions.count(), pit: await db.pit_reports.count() }),
    [],
    { match: 0, pit: 0 },
  );
  const [match, setMatch] = useState(true);
  const [pit, setPit] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);

  const what = [match && `${counts.match} match scouting report${counts.match === 1 ? '' : 's'}`, pit && `${counts.pit} pit report${counts.pit === 1 ? '' : 's'}`]
    .filter(Boolean)
    .join(' and ');

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clearScoutingData({ match, pit });
      const parts = [match && `${r.match_submissions} match reports`, pit && `${r.pit_reports} pit reports`].filter(Boolean).join(' and ');
      setMsg({
        tone: 'good',
        text: r.server ? `Cleared ${parts} for every device. Other devices update on their next sync.` : `Cleared ${parts} on this device.`,
      });
      setOpen(false);
      setTyped('');
    } catch (e) {
      setMsg({ tone: 'bad', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Clear scouting data" className="border-bad/40">
      <p className="mb-3 text-sm text-muted">
        Wipes scouting for everyone, e.g. after practice matches. Teams, schedule, results, pick lists, photos and users are kept.
      </p>
      <div className="mb-3 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="clear-match" checked={match} onChange={(e) => setMatch(e.target.checked)} />
          Match scouting ({counts.match}, incl. video scouting)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="clear-pit" checked={pit} onChange={(e) => setPit(e.target.checked)} />
          Pit scouting ({counts.pit})
        </label>
      </div>
      <Button variant="danger" data-testid="clear-open" disabled={!match && !pit} onClick={() => setOpen(true)}>
        Clear scouting data…
      </Button>
      {msg && (
        <p data-testid="clear-result" className={msg.tone === 'good' ? 'mt-2 text-sm text-good' : 'mt-2 text-sm text-bad'}>
          {msg.text}
        </p>
      )}
      <Modal open={open} onClose={() => !busy && setOpen(false)} title="Clear scouting data?">
        <p className="mb-2 text-sm">
          This deletes <b>{what}</b> from every device. Stats, rankings by scouting and the leaderboard start over.
        </p>
        <p className="mb-3 text-xs text-muted">A server admin can still recover it from the SQL Editor (see the 0006 migration).</p>
        <label className="mb-1 block text-sm">
          Type <b>{CONFIRM_WORD}</b> to confirm
        </label>
        <input
          className={inputCls}
          data-testid="clear-confirm"
          value={typed}
          autoCapitalize="characters"
          onChange={(e) => setTyped(e.target.value)}
        />
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" data-testid="clear-go" disabled={busy || typed.trim().toUpperCase() !== CONFIRM_WORD} onClick={() => void run()}>
            {busy ? 'Clearing…' : 'Clear'}
          </Button>
        </div>
      </Modal>
    </Card>
  );
}
