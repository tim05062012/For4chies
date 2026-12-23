/**
 * Generates the screenshots used in docs/ and README.md.
 * Requires the Vite dev server (npm run dev:renderer) and tests/tmp/demo-data.
 */
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
  const root = path.resolve(__dirname, '..', '..');
  const outDir = path.join(root, 'docs', 'screenshots');
  fs.mkdirSync(outDir, { recursive: true });
  const demoData = path.join(root, 'tests', 'tmp', 'demo-data');
  const userDir = path.join(root, 'tests', 'tmp', 'userdata-shots');
  fs.rmSync(userDir, { recursive: true, force: true });
  const env = {
    ...process.env,
    F4C_DEV: '1',
    F4C_DATA_DIR: demoData,
    F4C_USER_DATA: userDir,
    F4C_ENGINE_PYTHON: path.join(root, '.venv-dev', 'Scripts', 'python.exe'),
  };
  const app = await electron.launch({ args: ['.', '--disable-audio-output'], cwd: root, env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 90000 });
  page.on('pageerror', (err) => console.log('[pageerror]', err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[renderer-error]', msg.text());
  });
  await page.waitForSelector('.song-card', { timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(outDir, 'library.png') });

  // open real song (newest card, first)
  await page.locator('.song-card').first().click();
  await page.waitForSelector('.studio', { timeout: 30000 });
  await page.waitForFunction(() => window.__for4chiesEngine?.state?.ready, { timeout: 30000 });
  await page.waitForTimeout(700);
  await page.evaluate(() => window.__for4chiesEngine.seek(34.5, false));
  await page.waitForTimeout(350);
  await page.locator('.transport-play').click();
  await page.waitForTimeout(1700);
  await page.screenshot({ path: path.join(outDir, 'studio.png') });
  await page.locator('.transport-play').click();
  await page.waitForTimeout(250);

  // lyrics tab with active line
  await page.locator('.inspector-tab').nth(1).click();
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__for4chiesEngine.seek(34.2, false));
  await page.waitForTimeout(300);
  await page.locator('.transport-play').click();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(outDir, 'lyrics.png') });
  await page.locator('.transport-play').click();
  await page.waitForTimeout(250);

  // settings modal
  await page.locator('.lyrics-foot .link-btn').click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, 'settings.png') });
  await page.locator('.modal-close').click();
  await page.waitForTimeout(300);

  // export modal
  await page.locator('.studio-actions .btn--primary').click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, 'export.png') });

  await app.close();
  // processing.png is produced by test_ui_upload.cjs; copy if available
  const proc = path.join(root, 'tests', 'tmp', 'shot-processing.png');
  if (fs.existsSync(proc)) {
    fs.copyFileSync(proc, path.join(outDir, 'processing.png'));
  }
  console.log('screenshots written to', outDir);
})().catch((err) => {
  console.error('SCREENSHOTS FAILED:', err);
  process.exit(1);
});

