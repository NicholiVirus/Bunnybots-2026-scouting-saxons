// Records docs/scout-tutorial.mp4: npm run build; node scripts/serve.mjs 4321 &; node scripts/record-tutorial.cjs
// then: ffmpeg -i tmp-tutorial/raw/<main page>.webm -vf scale=824:1720:flags=lanczos,fps=30 -c:v libx264 -crf 22 -pix_fmt yuv420p -movflags +faststart docs/scout-tutorial.mp4
// (--shots writes screenshots instead of a video, for a quick check)
const { chromium, devices } = require('playwright');
const path = require('node:path');
const OUT = path.join(__dirname, '..', 'tmp-tutorial');
const BASE = process.env.BASE_URL || 'http://localhost:4321';
const SHOTS = process.argv.includes('--shots');
const W = 412, H = 860;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    recordVideo: SHOTS ? undefined : { dir: OUT + '/raw', size: { width: W, height: H } },
  });
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('hh:prefs:v1'))
      localStorage.setItem('hh:prefs:v1', JSON.stringify({ demo: true, splashEnabled: false, scoutName: 'Alex', localRole: 'scout' }));
    // skip the team PIN screen: the PIN must never appear in the tutorial video
    localStorage.setItem('hh:hub-unlocked', 'a2ce0d31c0cc004975216cd3f7339d949d29bc93e283ddfa64f763c827786cfd');
  });
  // warm up demo data in a throwaway page so the recording starts clean
  const warm = await ctx.newPage();
  await warm.goto(BASE + '/scout/');
  await warm.waitForTimeout(7000);
  await warm.close();

  const page = await ctx.newPage();
  let shot = 0;
  const overlay = async () => {
    await page.evaluate(() => {
      if (document.getElementById('tut-cap')) return;
      const cap = document.createElement('div');
      cap.id = 'tut-cap';
      cap.style.cssText =
        'position:fixed;left:10px;right:10px;bottom:84px;z-index:99999;background:rgba(6,38,31,.94);color:#fff;border:2px solid #d4a53a;' +
        'border-radius:14px;padding:10px 14px;font:600 17px/1.3 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);transition:opacity .25s;opacity:0;pointer-events:none';
      document.body.appendChild(cap);
      const dot = document.createElement('div');
      dot.id = 'tut-dot';
      dot.style.cssText = 'position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:4px solid #d4a53a;background:rgba(212,165,58,.35);z-index:99998;pointer-events:none;opacity:0;transition:opacity .15s, transform .3s;transform:scale(.6)';
      document.body.appendChild(dot);
    });
  };
  const say = async (html, ms = 2600, pos = 'bottom') => {
    await overlay();
    await page.evaluate(({ html, pos }) => {
      const c = document.getElementById('tut-cap');
      c.innerHTML = html;
      c.style.bottom = pos === 'bottom' ? '84px' : 'auto';
      c.style.top = pos === 'top' ? '70px' : 'auto';
      c.style.opacity = '1';
    }, { html, pos });
    if (SHOTS) await page.screenshot({ path: `${OUT}/s${String(++shot).padStart(2, '0')}.png` });
    await page.waitForTimeout(SHOTS ? 100 : ms);
  };
  const hide = () => page.evaluate(() => { const c = document.getElementById('tut-cap'); if (c) c.style.opacity = '0'; });
  const tap = async (loc, wait = 650) => {
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    await overlay();
    if (box) {
      await page.evaluate(({ x, y }) => {
        const d = document.getElementById('tut-dot');
        d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.opacity = '1'; d.style.transform = 'scale(1)';
      }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await page.waitForTimeout(SHOTS ? 50 : 380);
    }
    await loc.click();
    await page.evaluate(() => { const d = document.getElementById('tut-dot'); if (d) { d.style.opacity = '0'; d.style.transform = 'scale(.6)'; } });
    await page.waitForTimeout(SHOTS ? 50 : wait);
  };
  const point = async (loc) => {
    await overlay();
    const box = await loc.boundingBox();
    if (!box) return;
    await page.evaluate(({ x, y }) => {
      const d = document.getElementById('tut-dot');
      d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.opacity = '1'; d.style.transform = 'scale(1)';
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(SHOTS ? 50 : 700);
    await page.evaluate(() => { const d = document.getElementById('tut-dot'); d.style.opacity = '0'; d.style.transform = 'scale(.6)'; });
  };
  const card = async (title, sub, ms = 3200) => {
    await page.evaluate(({ title, sub }) => {
      let c = document.getElementById('tut-card');
      if (!c) { c = document.createElement('div'); c.id = 'tut-card'; document.body.appendChild(c); }
      c.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#06261f;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;font-family:system-ui,sans-serif';
      c.innerHTML = `<img src="/brand/logo-still.png" style="width:150px;margin-bottom:22px" onerror="this.remove()"><div style="font:900 30px/1.15 system-ui;color:#d4a53a">${title}</div><div style="margin-top:14px;font:500 18px/1.4 system-ui;color:#cfe0d8">${sub}</div>`;
    }, { title, sub });
    if (SHOTS) await page.screenshot({ path: `${OUT}/s${String(++shot).padStart(2, '0')}.png` });
    await page.waitForTimeout(SHOTS ? 100 : ms);
    await page.evaluate(() => document.getElementById('tut-card')?.remove());
  };

  // ── Intro ──────────────────────────────────────────────────────────────────
  await page.goto(BASE + '/');
  await page.waitForTimeout(1500);
  await card('Scouting a match', 'Harvest Havoc Scouting System<br>Saxon Robotics · 611 + 526<br><br><span style="color:#a3bcb2;font-size:15px">How to scout in about 2 minutes</span>', 3800);
  await say('This is the <b>home screen</b>. Your name is set in the menu so your scouting gets credit.', 3200);
  await say('Tap <b>Scout</b> at the bottom to start a match.', 2200);
  await tap(page.getByRole('link', { name: 'Scout' }).last(), 1200);

  // ── Setup ──────────────────────────────────────────────────────────────────
  await say('<b>Step 1 · Setup.</b> Pick the match. Use the arrows or the list.', 2800, 'top');
  const sel = page.locator('select').first();
  const opts = await sel.locator('option').allTextContents();
  const target = opts.find((o) => !/played/i.test(o)) ?? opts[1] ?? opts[0];
  await point(sel);
  await sel.selectOption({ label: target });
  await page.waitForTimeout(900);
  await say('Pick your alliance: <b>Red</b> or <b>Blue</b>.', 2200, 'top');
  await tap(page.getByRole('button', { name: /^red$/i }), 800);
  await say('Tap the robot you were assigned. Experienced scouts can watch 2 or 3, but you get the <b>same points</b> either way, so 1 robot done well is best.', 4200, 'top');
  const first = page.locator('[data-testid^="robot-"]').first();
  const team = (await first.getAttribute('data-testid')).replace('robot-', '');
  await tap(first, 900);
  await say('<b>Live coverage</b> shows who is watching which robot, so no robot gets missed.', 3000, 'top');
  await page.getByTestId('coverage').scrollIntoViewIfNeeded();
  await page.waitForTimeout(SHOTS ? 50 : 1500);
  await say('When the buzzer sounds, tap <b>Start at the buzzer</b>.', 2400, 'top');
  await hide();
  await tap(page.getByTestId('start'), 1200);

  // ── Live ───────────────────────────────────────────────────────────────────
  await say('<b>Step 2 · Live.</b> The clock runs for you. Auto, Teleop and Endgame switch on their own.', 3600, 'bottom');
  await say('Did it drive out of its starting zone in auto? Tap <b>Taxi</b>.', 2600, 'top');
  await tap(page.getByTestId(`${team}-taxi`), 900);
  await say('Every time it scores, tap <b>+</b> on the level it scored: <b>L1, L2, L3</b> or the <b>Oven</b>.', 3200, 'top');
  for (let i = 0; i < 3; i++) await tap(page.getByTestId(`${team}-carrot-L3-plus`), 500);
  await say('Tapped one too many? Tap <b>−</b> to undo.', 2400, 'top');
  await tap(page.getByTestId(`${team}-carrot-L3-minus`), 900);
  await say('Cakes count separately. Here it puts a <b>cake on L2</b>.', 2400, 'top');
  await tap(page.getByTestId(`${team}-cake-L2-plus`), 900);
  await tap(page.getByTestId(`${team}-carrot-oven-plus`), 700);
  await say('Each level holds <b>5 carrots per alliance</b>. When it is full, the + turns off.', 3200, 'top');
  await say('Don\'t worry if pieces <b>shift or fall off</b> later. The app checks your taps against the official field results.', 3800, 'top');
  const intake = page.locator(`[data-testid^="${team}-intake-"]`).first();
  if (await intake.count()) {
    await say('Optional: tap <b>where it picked up</b> pieces. This tracks cycle times.', 2800, 'top');
    await tap(intake, 900);
  }
  await say('<b>Endgame:</b> count how many pieces it is <b>holding</b> (the haul). There is no Park button. Parking comes from the field system.', 4200, 'top');
  await tap(page.getByTestId(`${team}-haul-cake-plus`), 900);
  await say('Robot <b>died, tipped or lost parts</b>? Tap the red problem buttons.', 3000, 'top');
  const died = page.getByTestId(`${team}-flag-died`);
  await died.scrollIntoViewIfNeeded();
  await page.waitForTimeout(SHOTS ? 50 : 1200);
  await say('When the match ends, tap <b>Match ended</b> (it also ends on its own).', 2800, 'top');
  await hide();
  await tap(page.getByTestId('match-ended'), 1400);

  // ── Post-match ────────────────────────────────────────────────────────────
  await say('<b>Step 3 · Post-match.</b> Check the counts, rate the driver and answer the quick questions.', 3400, 'top');
  const note = page.getByTestId('note');
  await say('Add a <b>short note</b>: anything a stat can\'t show. Example: "fast L3, slow to line up".', 3200, 'top');
  await tap(note, 300);
  await note.pressSequentially('Fast L3 scorer, slow to line up at the oven', { delay: SHOTS ? 0 : 35 });
  await page.waitForTimeout(SHOTS ? 50 : 700);
  const tabs = page.locator('[data-testid^="post-tab-"]');
  const n = await tabs.count();
  for (let i = 1; i < n; i++) await tap(tabs.nth(i), 600);
  if (n > 1) await tap(tabs.nth(0), 600);
  await say('Tap <b>Submit</b>. It saves on your phone first, so it works with <b>no Wi-Fi</b>, and syncs when you\'re back online.', 3800, 'top');
  await hide();
  await tap(page.getByTestId('submit'), 1600);
  await say('Saved! You\'re ready for the next match. Matches scouted <b>back to back</b> earn a <b>10% bonus</b> on the leaderboard.', 3800, 'top');

  // ── Offline QR ────────────────────────────────────────────────────────────
  await hide();
  await page.goto(BASE + '/transfer/');
  await page.waitForTimeout(1500);
  await say('<b>No signal at all?</b> Open <b>QR transfer</b> from the menu and show your code to the lead\'s phone.', 3600, 'top');

  // ── Pit scouting ──────────────────────────────────────────────────────────
  await hide();
  await page.goto(BASE + '/pit/?id=526');
  await page.waitForTimeout(1800);
  await say('<b>Pit scouting:</b> visit a team\'s pit and fill in their robot\'s profile. Each profile is worth 8 points.', 3400, 'top');
  const grid = page.locator('[data-testid^="auto-carrot-"][data-testid$="-plus"]').first();
  if (await grid.count()) {
    await say('Record what their <b>auto</b> scores, then tap the field map where the auto <b>ends</b>.', 3000, 'top');
    await tap(grid, 600);
    await tap(page.getByTestId('field-map'), 1000);
  }

  // ── Leaderboard ───────────────────────────────────────────────────────────
  await hide();
  await page.goto(BASE + '/leaderboard/');
  await page.waitForTimeout(1500);
  await say('Check the <b>Leaderboard</b> to see your points, streak and accuracy.', 3200, 'top');

  // ── Outro ─────────────────────────────────────────────────────────────────
  await card('You\'re ready!', '① Setup: match, alliance, robot<br>② Live: tap what it scores<br>③ Post-match: note, then Submit<br><br><span style="color:#a3bcb2;font-size:15px">Questions? Ask your scouting lead.</span>', 4500);

  const v = page.video();
  await ctx.close();
  await browser.close();
  if (v) console.log('VIDEO', await v.path());
})().catch((e) => { console.error(e); process.exit(1); });
