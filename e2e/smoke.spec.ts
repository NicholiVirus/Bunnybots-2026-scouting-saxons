import { expect, test } from '@playwright/test';
import { demoDevice, idbCount, waitForDemo } from './helpers';

const ROUTES: [string, RegExp][] = [
  ['/', /Saxon Robotics/],
  ['/scout/', /Scout/],
  ['/matches/', /Matches/],
  ['/match/?key=Q1', /Q1/],
  ['/rankings/', /Rankings/],
  ['/teams/', /Team catalog/],
  ['/team/?id=611', /611/],
  ['/pit/', /Pit scouting/],
  ['/pit/?id=526', /Pit scout 526/],
  ['/transfer/', /QR transfer/],
  ['/preview/', /Preview/],
  ['/selection/', /Alliance selection/],
  ['/compare/?teams=611,526,3504', /Compare teams/],
  ['/leaderboard/', /Scout leaderboard/],
  ['/admin/', /Admin/],
  ['/settings/', /Settings/],
];

test('every screen renders in demo mode without errors', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext();
  await demoDevice(ctx);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  await page.goto('/');
  await waitForDemo(page);
  for (const [route, heading] of ROUTES) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1 }).first(), route).toHaveText(heading, { timeout: 15_000 });
  }
  expect(errors).toEqual([]);
  await ctx.close();
});

test("tapping a switch's text flips it, like tapping the switch itself", async ({ browser }) => {
  const ctx = await browser.newContext();
  await demoDevice(ctx);
  const page = await ctx.newPage();
  await page.goto('/settings/');
  const haptics = page.getByRole('switch', { name: 'Haptic feedback on taps' });
  const before = await haptics.getAttribute('aria-checked');
  await page.getByText('Haptic feedback on taps', { exact: true }).click();
  await expect(haptics).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
  await haptics.click();
  await expect(haptics).toHaveAttribute('aria-checked', String(before));
  await ctx.close();
});

test('admin is locked behind the team passcode', async ({ browser }) => {
  const ctx = await browser.newContext();
  await demoDevice(ctx);
  const page = await ctx.newPage();
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Admin locked/);
  await expect(page.getByRole('button', { name: 'Reload demo' })).toHaveCount(0);
  await page.getByTestId('admin-passcode').fill('nope');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText(/Wrong passcode/)).toBeVisible();
  await page.getByTestId('admin-passcode').fill('ssti');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('button', { name: 'Reload demo' })).toBeVisible();
  // stays unlocked for the rest of the session
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reload demo' })).toBeVisible();
  await ctx.close();
});

test('a viewer becomes an admin by entering the passcode', async ({ browser }) => {
  const ctx = await browser.newContext();
  await demoDevice(ctx, { localRole: 'viewer' });
  const page = await ctx.newPage();
  await page.goto('/admin/');
  await page.getByTestId('admin-passcode').fill('SSTI');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Admin$/);
  await expect(page.getByRole('button', { name: 'Reload demo' })).toBeVisible();
  await ctx.close();
});

test('an admin can clear match scouting (typed confirmation)', async ({ browser }) => {
  const ctx = await browser.newContext();
  await demoDevice(ctx);
  const page = await ctx.newPage();
  await page.goto('/admin/');
  await waitForDemo(page);
  await page.getByTestId('admin-passcode').fill('SSTI');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('tab', { name: 'Raw scouting' }).click();
  await expect.poll(() => idbCount(page, 'scout_submissions'), { timeout: 30_000 }).toBeGreaterThan(0);
  const pitBefore = await idbCount(page, 'pit_reports');
  await page.getByTestId('clear-open').click();
  await expect(page.getByTestId('clear-go')).toBeDisabled();
  await page.getByTestId('clear-confirm').fill('clear');
  await page.getByTestId('clear-go').click();
  await expect(page.getByTestId('clear-result')).toContainText(/Cleared \d+ match reports on this device/, { timeout: 30_000 });
  await expect.poll(() => idbCount(page, 'scout_submissions')).toBe(0);
  expect(await idbCount(page, 'scout_events')).toBe(0);
  expect(await idbCount(page, 'pit_reports')).toBe(pitBefore); // pit not ticked → kept
  await ctx.close();
});

test('a new device must enter the team PIN once', async ({ browser }) => {
  const ctx = await browser.newContext();
  await demoDevice(ctx, {}, { hubLocked: true });
  const page = await ctx.newPage();
  await page.goto('/scout/');
  await expect(page.getByTestId('hub-pin')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Scout' })).toHaveCount(0);
  await page.getByTestId('hub-pin').fill('1234');
  await expect(page.getByTestId('hub-pin-error')).toBeVisible();
  await page.getByTestId('hub-pin').fill('0611');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Scout/);
  await page.reload(); // remembered on this device
  await expect(page.getByTestId('hub-pin')).toHaveCount(0);
  await ctx.close();
});
