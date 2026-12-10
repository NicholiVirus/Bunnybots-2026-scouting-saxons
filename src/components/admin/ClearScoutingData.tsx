"use client";
import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/data/db";
import {
  backupScouting,
  clearScoutingData,
  listBackups,
  type BackupInfo,
} from "@/data/clearScouting";
import { serverSyncActive } from "@/data/repo";
import { Button, Card, Modal, inputCls } from "@/components/ui";

const CONFIRM_WORD = "CLEAR";

/** Admin: wipe match and/or pit scouting (e.g. after practice day). */
export function ClearScoutingData() {
  const counts = useLiveQuery(
    async () => ({
      match: await db.scout_submissions.count(),
      pit: await db.pit_reports.count(),
    }),
    [],
    { match: 0, pit: 0 },
  );
  const [match, setMatch] = useState(true);
  const [pit, setPit] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(
    null,
  );

  const what = [
    match &&
      `${counts.match} match scouting report${counts.match === 1 ? "" : "s"}`,
    pit && `${counts.pit} pit report${counts.pit === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" and ");

  const server = serverSyncActive();
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const refresh = useCallback(async () => {
    if (!serverSyncActive()) return;
    try {
      setBackups(await listBackups());
    } catch {
      setBackups(null);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the list from the server once
    void refresh();
  }, [refresh]);
  const backupNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const id = await backupScouting();
      setMsg({ tone: "good", text: `Backup #${id} saved on the server.` });
      void refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clearScoutingData({ match, pit });
      const parts = [
        match && `${r.match_submissions} match reports`,
        pit && `${r.pit_reports} pit reports`,
      ]
        .filter(Boolean)
        .join(" and ");
      setMsg({
        tone: "good",
        text: r.server
          ? `Cleared ${parts} for every device. Other devices update on their next sync.`
          : `Cleared ${parts} on this device.`,
      });
      setOpen(false);
      setTyped("");
      void refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card title="Scouting backups">
        <p className="mb-3 text-sm text-muted">
          The server keeps every earlier version of submitted scouting, and a
          backup is taken automatically before scouting is cleared. Take one
          before big changes too. The newest 10 are kept; restoring is done by a
          server admin in the Supabase SQL Editor (see README).
        </p>
        <Button
          data-testid="backup-now"
          disabled={busy || !server}
          onClick={() => void backupNow()}
        >
          Back up now
        </Button>
        {!server && (
          <p className="mt-2 text-xs text-muted">
            Not connected to a server: use Exports → full export to save this
            device&apos;s data.
          </p>
        )}
        {backups && backups.length > 0 && (
          <ul
            className="mt-3 divide-y divide-line text-sm"
            data-testid="backup-list"
          >
            {backups.map((b) => (
              <li key={b.id} className="flex flex-wrap gap-2 py-1">
                <span className="font-bold">#{b.id}</span>
                <span>{new Date(b.at).toLocaleString()}</span>
                <span className="text-muted">{b.label}</span>
                <span className="ml-auto text-xs text-muted">
                  {b.counts.scout_submissions ?? 0} matches ·{" "}
                  {b.counts.scout_events ?? 0} taps ·{" "}
                  {b.counts.pit_reports ?? 0} pit
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Clear scouting data" className="border-bad/40">
        <p className="mb-3 text-sm text-muted">
          Wipes scouting for everyone, e.g. after practice matches. Teams,
          schedule, results, pick lists, photos and users are kept.
        </p>
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              data-testid="clear-match"
              checked={match}
              onChange={(e) => setMatch(e.target.checked)}
            />
            Match scouting ({counts.match}, incl. video scouting)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              data-testid="clear-pit"
              checked={pit}
              onChange={(e) => setPit(e.target.checked)}
            />
            Pit scouting ({counts.pit})
          </label>
        </div>
        <Button
          variant="danger"
          data-testid="clear-open"
          disabled={!match && !pit}
          onClick={() => setOpen(true)}
        >
          Clear scouting data…
        </Button>
        {msg && (
          <p
            data-testid="clear-result"
            className={
              msg.tone === "good"
                ? "mt-2 text-sm text-good"
                : "mt-2 text-sm text-bad"
            }
          >
            {msg.text}
          </p>
        )}
        <Modal
          open={open}
          onClose={() => !busy && setOpen(false)}
          title="Clear scouting data?"
        >
          <p className="mb-2 text-sm">
            This deletes <b>{what}</b> from every device. Stats, rankings by
            scouting and the leaderboard start over.
          </p>
          <p className="mb-3 text-xs text-muted">
            A backup is taken first, so a server admin can bring it back (README
            → Restoring scouting).
          </p>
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
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              data-testid="clear-go"
              disabled={busy || typed.trim().toUpperCase() !== CONFIRM_WORD}
              onClick={() => void run()}
            >
              {busy ? "Clearing…" : "Clear"}
            </Button>
          </div>
        </Modal>
      </Card>
    </>
  );
}
