/**
 * End-to-end smoke test for the For4chies desktop app.
 *
 * Prerequisites:
 *   - Vite dev server is running (`npm run dev:renderer`)
 *   - `.venv-dev` with engine dependencies + `engine/models` (see README)
 *   - `node node_modules/electron/install.js` has been run once
 *
 * Run: node tests/e2e/run.cjs
 */
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

const root = path.resolve(__dirname, '..', '..');
const outDir = path.join(root, 'tests', 'tmp');
fs.mkdirSync(outDir, { recursive: true });

function makeSyntheticWav(filePath) {
  const sr = 44100;
  const bpm = 120;
  const beat = 60 / bpm;
  const dur = 8;
  const n = sr * dur;
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const chords = {
    C: [48, 52, 55, 60],
    G: [43, 47, 50, 55],
    Am: [45, 48, 52, 57],
    F: [41, 45, 48, 53],
  };
  let seed = 123456789;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  ['C', 'G', 'Am', 'F'].forEach((name, bar) => {
    const st = Math.floor(bar * 4 * beat * sr);
    const en = Math.floor((bar + 1) * 4 * beat * sr);
    for (let i = 0; i < en - st; i++) {
      const t = i / sr;
      let v = 0;
      for (const note of chords[name]) {
        const f = 440 * Math.pow(2, (note - 69) / 12);
        const env = (1 - Math.exp(-t * 40)) * Math.exp(-t * 0.9);
        v += 0.09 * env * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t));
      }
      const fb = 440 * Math.pow(2, (chords[name][0] - 24 - 69) / 12);
      v += 0.16 * (1 - Math.exp(-t * 25)) * Math.exp(-t * 2.0) * Math.sin(2 * Math.PI * fb * t);
      L[st + i] += v;
      R[st + i] += v;
    }
  });
  for (let b = 0; b < 16; b++) {
    const pos = Math.floor(b * beat * sr);
    const m = Math.floor(0.1 * sr);
    for (let i = 0; i < m && pos + i < n; i++) {
      const t = i / sr;
      let v = 0;
      if (b % 2 === 0) {
        v += 0.5 * Math.sin(2 * Math.PI * (55 + 85 * Math.exp(-t * 35)) * t) * Math.exp(-t * 22);
      } else {
        v += 0.25 * rand() * Math.exp(-t * 38);
      }
      L[pos + i] += v;
      R[pos + i] += v;
    }
  }
  const dataSize = n * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(R[i] * 32767))), 44 + i * 4 + 2);
  }
  fs.writeFileSync(filePath, buf);
  return filePath;
}

let appRef = null;

(async () => {
  const dataDir = path.join(outDir, 'e2e-data');
  const userDir = path.join(outDir, 'e2e-user');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(userDir, { recursive: true, force: true });
  const inputWav = makeSyntheticWav(path.join(outDir, 'e2e-synthetic.wav'));
  const exportPath = path.join(outDir, 'e2e-export.wav');
  fs.rmSync(exportPath, { force: true });

  const env = {
    ...process.env,
    F4C_DEV: '1',
    F4C_DATA_DIR: dataDir,
    F4C_USER_DATA: userDir,
    F4C_ENGINE_PYTHON: path.join(root, '.venv-dev', 'Scripts', 'python.exe'),
  };
  const app = await electron.launch({ args: ['.', '--disable-audio-output'], cwd: root, env, timeout: 120000 });
  appRef = app;
  const page = await app.firstWindow({ timeout: 90000 });
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  // 1. Empty library boots.
  await page.waitForSelector('.shell', { timeout: 90000 });
  await page.waitForSelector('.empty-state', { timeout: 10000 });
  console.log('✓ библиотека загрузилась');

  // 2. Import audio through the real file input.
  await page.locator('input[type=file]').first().setInputFiles(inputWav);
  try {
    await page.waitForSelector('.processing-card, .studio', { timeout: 30000 });
  } catch (err) {
    console.log('page text after import:', (await page.locator('body').innerText()).slice(-700));
    console.log('renderer errors so far:', errors.join(' | '));
    throw err;
  }
  console.log('✓ импорт запущен');
  await page.waitForSelector('.studio', { timeout: 120000 });
  await page.waitForFunction(() => {
    const eng = window.__for4chiesEngine;
    return eng && eng.state && eng.state.ready;
  }, { timeout: 60000 });

  // 3. Analysis results.
  const chordNames = await page.locator('.chord-item-name').allInnerTexts();
  assert.deepStrictEqual(chordNames, ['C', 'G', 'Am', 'F']);
  const chips = await page.locator('.studio-chips').innerText();
  assert.ok(chips.includes('120 BPM'), `expected 120 BPM in chips, got: ${chips}`);
  assert.strictEqual(await page.locator('.stem-row').count(), 4);
  console.log('✓ анализ и стемы: 120 BPM, аккорды C G Am F, 4 дорожки');

  // 4. Seek by clicking waveform, then play; playback clock advances.
  const wave = page.locator('.stem-row').first().locator('.waveform');
  const box = await wave.boundingBox();
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height / 2);
  await page.waitForTimeout(350);
  assert.strictEqual(await page.locator('.now-chord').innerText(), 'C');
  await page.locator('.transport-play').click();
  await page.waitForTimeout(1400);
  const t1 = await page.evaluate(() => window.__for4chiesEngine.getTime());
  assert.ok(t1 > 1.0, `playback did not advance: ${t1}`);
  assert.ok(await page.locator('.chord-item.is-active').count() >= 1);
  console.log(`✓ воспроизведение идёт (${t1.toFixed(2)} с), активный аккорд подсвечен`);
  await page.locator('.transport-play').click(); // pause
  await page.waitForTimeout(250);

  // 5. Mute/solo, tempo, pitch (paused, at chord C).
  await page.evaluate(() => window.__for4chiesEngine.seek(1.0, false));
  await page.waitForTimeout(350);
  await page.locator('.stem-row').nth(0).locator('.ms-btn').nth(0).click();
  await page.locator('.stem-row').nth(0).locator('.ms-btn').nth(1).click();
  await page.locator('.stepper').nth(0).locator('button').nth(2).click(); // tempo +0.05
  await page.locator('.stepper').nth(1).locator('button').nth(2).click(); // pitch +1
  await page.waitForTimeout(350);
  const fx = await page.evaluate(() => {
    const e = window.__for4chiesEngine.getState();
    return { tempo: e.tempo, pitch: e.pitch, muted: e.muted.vocals, solo: e.solo.vocals };
  });
  assert.strictEqual(fx.tempo, 1.05);
  assert.strictEqual(fx.pitch, 1);
  assert.strictEqual(fx.muted, true);
  assert.strictEqual(fx.solo, true);
  assert.strictEqual(await page.locator('.now-chord').innerText(), 'C#');
  assert.ok((await page.locator('.studio-chips').innerText()).includes('A#m'));

  // 6. Loop A-B: set A at 1.0s, B at ~2.2s, play and confirm the clock wraps.
  await page.locator('.loop-point').nth(0).click(); // set A
  await page.evaluate(() => window.__for4chiesEngine.seek(2.2, false));
  await page.waitForTimeout(300);
  await page.locator('.loop-point').nth(1).click(); // set B
  await page.locator('.transport-play').click();
  await page.waitForTimeout(1800);
  const loop = await page.evaluate(() => {
    const s = window.__for4chiesEngine.getState();
    return { enabled: s.loopEnabled, a: s.loopA, b: s.loopB, t: window.__for4chiesEngine.getTime(), playing: s.playing };
  });
  assert.ok(loop.enabled && loop.playing && loop.a != null && loop.b != null);
  assert.ok(loop.t >= loop.a - 0.2 && loop.t <= loop.b + 0.3, `loop did not wrap: ${JSON.stringify(loop)}`);
  console.log('✓ mute/solo, темп 1.05×, транспонирование +1, повтор A–B работают');
  await page.locator('.transport-play').click();
  await page.waitForTimeout(250);

  // 7. Lyrics tab shows instrumental state.
  await page.locator('.inspector-tab').nth(1).click();
  await page.waitForSelector('.lyrics-empty h3', { timeout: 10000 });
  assert.ok((await page.locator('.lyrics-empty h3').innerText()).includes('вокал'));
  console.log('✓ вокал не обнаружен — ложный текст не генерируется');

  // 7. Export mix WAV through modal + mocked native save dialog.
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, exportPath);
  await page.locator('.studio-actions .btn--primary').click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.getByRole('button', { name: /Экспортировать микс/ }).click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 60000 });
  assert.ok(fs.existsSync(exportPath) && fs.statSync(exportPath).size > 500_000);
  console.log('✓ экспорт микса WAV сохраняется через диалог');

  // 8. Settings modal tabs + close (button in the studio header).
  await page.locator('.studio-actions button[title="Настройки"]').click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.getByRole('button', { name: /Обновления/ }).click();
  await page.getByRole('button', { name: /О приложении/ }).click();
  await page.locator('.modal-close').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  console.log('✓ настройки открываются и переключают вкладки');

  // 9. Rename.
  await page.locator('.studio-actions .icon-btn').nth(0).click();
  await page.waitForSelector('.modal input', { timeout: 10000 });
  await page.locator('.modal input').nth(0).fill('E2E Demo Song');
  await page.locator('.modal .btn--primary').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  assert.strictEqual(await page.locator('.studio-title h1').innerText(), 'E2E Demo Song');
  console.log('✓ переименование трека работает');

  // 10. Back to library and delete.
  await page.locator('.back-btn').click();
  await page.waitForSelector('.songs-grid', { timeout: 15000 });
  await page.locator('.song-card').first().hover();
  await page.locator('.song-card-delete').first().click();
  await page.waitForSelector('.confirm-actions', { timeout: 10000 });
  await page.locator('.btn--danger').click();
  await page.waitForSelector('.empty-state', { timeout: 15000 });
  console.log('✓ удаление трека из библиотеки работает');

  assert.strictEqual(errors.length, 0, `renderer errors: ${errors.join('\n')}`);
  await app.close();
  console.log('\nE2E OK — все проверки пройдены');
})().catch(async (err) => {
  console.error('\nE2E FAILED:', err);
  try {
    if (appRef) await appRef.close();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
