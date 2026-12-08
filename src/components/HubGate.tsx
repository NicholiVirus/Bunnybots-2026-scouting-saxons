'use client';
/**
 * Team PIN screen shown the first time the app is opened on a device. Once the
 * right PIN is entered the device stays unlocked (localStorage), so scouts only
 * type it once. This keeps strangers out of the hub; the real data protection is
 * still Supabase sign-in + row-level security.
 *
 * Change the PIN: put the SHA-256 of the new PIN in HUB_PIN_SHA256
 * (node -e "console.log(require('crypto').createHash('sha256').update('1234').digest('hex'))").
 * Devices already unlocked with the old PIN are asked again.
 */
import { useEffect, useState, type ReactNode } from 'react';
import brand from '@/generated/brand.json';
import { Button } from './ui';

const HUB_PIN_SHA256 = 'a2ce0d31c0cc004975216cd3f7339d949d29bc93e283ddfa64f763c827786cfd';
export const HUB_UNLOCK_KEY = 'hh:hub-unlocked';
const PIN_LENGTH = 4;

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readUnlocked(): boolean {
  try {
    return localStorage.getItem(HUB_UNLOCK_KEY) === HUB_PIN_SHA256;
  } catch {
    return false;
  }
}

export function HubGate({ children }: { children: ReactNode }) {
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage after hydration
  useEffect(() => setUnlocked(readUnlocked()), []);

  if (unlocked === null) return <div className="min-h-dvh bg-bg" />;
  if (unlocked) return <>{children}</>;

  const check = async (value: string) => {
    setError(null);
    try {
      const hash = await sha256Hex(value.trim());
      if (hash !== HUB_PIN_SHA256) {
        setError('Wrong PIN. Ask your scouting lead.');
        setPin('');
        return;
      }
      try {
        localStorage.setItem(HUB_UNLOCK_KEY, hash);
      } catch {
        /* private mode: unlocked until the tab closes */
      }
      setUnlocked(true);
    } catch {
      setError('This browser cannot check the PIN. Open the app over https.');
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-bg px-6 text-center">
      <img src={brand.still ?? '/icons/icon-192.png'} alt="" className="mb-6 h-28 w-28" />
      <h1 className="text-2xl font-black text-saxon">Saxon Scout</h1>
      <p className="mt-1 text-sm text-muted">Enter the team PIN to open the scouting hub.</p>
      <form
        className="mt-6 w-full max-w-[16rem] space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void check(pin);
        }}
      >
        <input
          className="h-16 w-full rounded-2xl border border-line bg-surface-2 text-center text-3xl font-black tracking-[0.5em] tnum"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={PIN_LENGTH}
          aria-label="Team PIN"
          data-testid="hub-pin"
          value={pin}
          autoFocus
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
            setPin(v);
            if (v.length === PIN_LENGTH) void check(v);
          }}
        />
        {error && (
          <p className="text-sm text-bad" data-testid="hub-pin-error">
            {error}
          </p>
        )}
        <Button variant="primary" className="w-full" type="submit" disabled={pin.length !== PIN_LENGTH}>
          Enter
        </Button>
      </form>
      <p className="mt-6 text-xs text-muted">You only need to do this once on each device.</p>
    </div>
  );
}
