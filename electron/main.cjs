'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  shell,
  nativeTheme,
} = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const APP_NAME = 'For4chies';
const GITHUB_OWNER = 'tim05062012';
const GITHUB_REPO = 'For4chies';
const IS_DEV = process.env.F4C_DEV === '1' || !app.isPackaged;
const DEV_URL = IS_DEV ? process.env.F4C_DEV_URL || 'http://127.0.0.1:5173' : '';
const PROJECT_ROOT = path.resolve(__dirname, '..');

app.setName(APP_NAME);
if (process.env.F4C_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.F4C_USER_DATA));
}

let mainWindow = null;
let engineProc = null;
let engineLog = null;
let bridgeInfo = { apiBase: '', token: '', version: app.getVersion(), platform: process.platform, isPackaged: app.isPackaged };
let engineDataDir = '';
let engineExportsDir = '';
let engineRunning = false;
let quitting = false;
let manualUpdateCheck = false;
let availableVersion = '';
let autoUpdater = null;
let updateCheckInFlight = false;

// ------------------------------------------------------------------ utilities
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`;
  try {
    if (engineLog) engineLog.write(line + '\n');
    if (IS_DEV) console.log(line);
  } catch {
    /* ignore logging errors */
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveEnginePaths() {
  const packaged = app.isPackaged;
  const engineDir = packaged
    ? path.join(process.resourcesPath, 'engine')
    : process.env.F4C_ENGINE_DIR || path.join(PROJECT_ROOT, 'engine');
  const dataDir = process.env.F4C_DATA_DIR
    ? path.resolve(process.env.F4C_DATA_DIR)
    : packaged
      ? app.getPath('userData')
      : path.join(PROJECT_ROOT, '.dev-data');
  const entry = packaged ? path.join(engineDir, 'app', 'server.py') : path.join(engineDir, 'server.py');
  const webDir = packaged ? path.join(engineDir, 'web') : '';
  let python = '';
  if (packaged) {
    python = path.join(engineDir, 'python', 'python.exe');
    if (!fs.existsSync(python)) python = path.join(engineDir, 'python', 'python');
  } else if (process.env.F4C_ENGINE_PYTHON) {
    python = process.env.F4C_ENGINE_PYTHON;
  } else {
    const candidates = [
      path.join(PROJECT_ROOT, '.venv-dev', 'Scripts', 'python.exe'),
      path.join(PROJECT_ROOT, '.venv', 'Scripts', 'python.exe'),
    ];
    python = candidates.find((p) => fs.existsSync(p)) || 'python';
  }
  return { packaged, engineDir, dataDir, entry, webDir, python };
}

// ------------------------------------------------------------------ engine lifecycle
async function startEngine() {
  const { packaged, engineDir, dataDir, entry, webDir, python } = resolveEnginePaths();
  engineDataDir = dataDir;
  engineExportsDir = path.join(dataDir, 'exports');
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  fs.mkdirSync(engineExportsDir, { recursive: true });
  engineLog = fs.createWriteStream(path.join(dataDir, 'logs', 'engine.log'), { flags: 'a' });
  log(`Starting engine (packaged=${packaged})`);

  if (!fs.existsSync(entry)) {
    throw new Error(`Не найден файл движка: ${entry}`);
  }
  if (packaged && python && !fs.existsSync(python)) {
    throw new Error(`Не найден встроенный Python: ${python}`);
  }

  const port = await findFreePort();
  const token = crypto.randomBytes(18).toString('hex');
  const args = [
    entry,
    '--port', String(port),
    '--data-dir', dataDir,
    '--engine-dir', engineDir,
    '--token', token,
    '--version', app.getVersion(),
  ];
  if (webDir) args.push('--web-dir', webDir);
  if (!packaged) args.push('--dev');

  const env = {
    ...process.env,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    HF_HOME: path.join(dataDir, 'models', 'hf'),
    TORCH_HOME: path.join(dataDir, 'models', 'torch'),
    HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
  };
  // Allow the packaged app's FFmpeg to be found through PATH-independent lookup.
  if (packaged) {
    const binDir = path.join(engineDir, 'bin');
    env.PATH = `${binDir}${path.delimiter}${env.PATH || ''}`;
  }

  const recentErrors = [];
  let resolveExit;
  const exitPromise = new Promise((resolve) => {
    resolveExit = resolve;
  });

  try {
    engineProc = spawn(python, args, {
      cwd: engineDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    throw new Error(`Не удалось запустить движок (${python}): ${err.message}`);
  }

  engineProc.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) log('[engine]', text);
  });
  engineProc.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (!text) return;
    log('[engine:err]', text);
    recentErrors.push(text);
    if (recentErrors.length > 30) recentErrors.shift();
  });
  engineProc.on('error', (err) => {
    log('[engine] spawn error', err.message);
    recentErrors.push(err.message);
  });
  engineProc.on('exit', (code, signal) => {
    log(`[engine] exited code=${code} signal=${signal}`);
    engineRunning = false;
    engineProc = null;
    resolveExit({ code, signal });
    if (!quitting && code !== 0 && mainWindow && !mainWindow.isDestroyed()) {
      // Engine crashed while app is running; offer a restart.
      dialog
        .showMessageBox(mainWindow, {
          type: 'error',
          title: APP_NAME,
          message: 'Аудиодвижок неожиданно остановился',
          detail: 'Перезапустите приложение, чтобы продолжить работу. Треки и результаты сохранены.',
          buttons: ['Перезапустить приложение', 'Закрыть'],
          defaultId: 0,
        })
        .then((res) => {
          if (res.response === 0) {
            app.relaunch();
          }
          app.quit();
        })
        .catch(() => undefined);
    }
  });

  const apiBase = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120000;
  let lastError = '';
  while (Date.now() < deadline) {
    const exited = await Promise.race([exitPromise.then((r) => r), sleep(250).then(() => null)]);
    if (exited) {
      const tail = recentErrors.join('\n').slice(-1600);
      throw new Error(`Движок завершился при запуске (код ${exited.code}).\n${tail}`);
    }
    try {
      const res = await fetch(`${apiBase}/api/health`, {
        headers: { 'X-F4C-Token': token },
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.status === 'ok') {
          engineRunning = true;
          bridgeInfo = {
            apiBase,
            token,
            version: app.getVersion(),
            platform: process.platform,
            isPackaged: app.isPackaged,
          };
          log(`Engine ready on ${apiBase} (engine ${data.version})`);
          return;
        }
      }
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
    }
    await sleep(350);
  }
  const tail = recentErrors.join('\n').slice(-1600);
  throw new Error(`Движок не ответил за отведённое время. ${lastError}\n${tail}`);
}

function stopEngine() {
  if (engineProc && !engineProc.killed) {
    try {
      engineProc.kill();
    } catch {
      /* ignore */
    }
  }
  engineProc = null;
  engineRunning = false;
}

// ------------------------------------------------------------------ updater
function sendUpdater(status) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', status);
  }
}

function setupUpdater() {
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    log('electron-updater not available', err.message);
    return;
  }
  autoUpdater.logger = {
    info: (m) => log('[updater]', String(m)),
    warn: (m) => log('[updater:warn]', String(m)),
    error: (m) => log('[updater:err]', String(m)),
    debug: () => undefined,
  };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => {
    sendUpdater({ state: 'checking', version: app.getVersion(), manual: manualUpdateCheck });
  });
  autoUpdater.on('update-available', (info) => {
    availableVersion = info && info.version ? info.version : '';
    sendUpdater({ state: 'available', version: availableVersion, manual: manualUpdateCheck });
  });
  autoUpdater.on('update-not-available', () => {
    sendUpdater({ state: 'not-available', version: app.getVersion(), manual: manualUpdateCheck });
    manualUpdateCheck = false;
  });
  autoUpdater.on('download-progress', (p) => {
    sendUpdater({
      state: 'downloading',
      version: availableVersion || app.getVersion(),
      percent: typeof p.percent === 'number' ? p.percent : 0,
      transferred: p.transferred,
      total: p.total,
      manual: manualUpdateCheck,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    const version = info && info.version ? info.version : availableVersion;
    sendUpdater({ state: 'downloaded', version, manual: manualUpdateCheck });
    manualUpdateCheck = false;
  });
  autoUpdater.on('error', (err) => {
    log('[updater] error', err && err.message ? err.message : String(err));
    sendUpdater({
      state: 'error',
      version: app.getVersion(),
      message: err && err.message ? String(err.message).split('\n')[0] : String(err),
      manual: manualUpdateCheck,
    });
    manualUpdateCheck = false;
  });

  if (!app.isPackaged) return;

  const check = (manual) => {
    if (updateCheckInFlight) return;
    updateCheckInFlight = true;
    if (manual) manualUpdateCheck = true;
    autoUpdater
      .checkForUpdates()
      .catch((err) => {
        log('[updater] check failed', err && err.message ? err.message : String(err));
        if (manual) {
          sendUpdater({
            state: 'error',
            version: app.getVersion(),
            message: err && err.message ? String(err.message).split('\n')[0] : String(err),
            manual: true,
          });
          manualUpdateCheck = false;
        }
      })
      .finally(() => {
        updateCheckInFlight = false;
      });
  };

  // Auto-check after startup and every 4 hours (silent on network errors).
  setTimeout(() => check(false), 7000);
  setInterval(() => check(false), 4 * 60 * 60 * 1000);
}

// ------------------------------------------------------------------ IPC
function setupIpc() {
  ipcMain.on('bridge:init', (event) => {
    event.returnValue = bridgeInfo;
  });

  ipcMain.handle('export:save', async (_event, payload) => {
    try {
      const sourcePath = path.resolve(String(payload && payload.sourcePath ? payload.sourcePath : ''));
      const exportsRoot = path.resolve(engineExportsDir) + path.sep;
      if (!sourcePath.startsWith(exportsRoot) || !fs.existsSync(sourcePath)) {
        return { saved: false, error: 'Файл экспорта не найден' };
      }
      const defaultName = path.basename(String(payload && payload.defaultName ? payload.defaultName : path.basename(sourcePath)));
      const ext = path.extname(sourcePath).replace('.', '').toLowerCase() || 'wav';
      const filters = [
        { name: ext.toUpperCase(), extensions: [ext] },
        { name: 'Все файлы', extensions: ['*'] },
      ];
      let defaultDir = app.getPath('music');
      try {
        if (!fs.existsSync(defaultDir)) defaultDir = app.getPath('documents');
      } catch {
        defaultDir = app.getPath('documents');
      }
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Сохранить экспорт For4chies',
        defaultPath: path.join(defaultDir, defaultName),
        filters,
      });
      if (result.canceled || !result.filePath) return { saved: false };
      fs.mkdirSync(path.dirname(result.filePath), { recursive: true });
      await fs.promises.copyFile(sourcePath, result.filePath);
      shell.showItemInFolder(result.filePath);
      return { saved: true, path: result.filePath };
    } catch (err) {
      log('export:save failed', err && err.message ? err.message : String(err));
      return { saved: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('path:reveal', async (_event, target) => {
    try {
      const resolved = path.resolve(String(target || ''));
      const dataRoot = path.resolve(engineDataDir || '');
      const musicRoot = app.getPath('music');
      const allowed = [dataRoot, musicRoot].filter(Boolean).some((root) => {
        const withSep = root.endsWith(path.sep) ? root : root + path.sep;
        return resolved === root || resolved.startsWith(withSep);
      });
      if (!allowed || !fs.existsSync(resolved)) return false;
      const stat = await fs.promises.stat(resolved);
      if (stat.isDirectory()) {
        await shell.openPath(resolved);
      } else {
        shell.showItemInFolder(resolved);
      }
      return true;
    } catch (err) {
      log('path:reveal failed', err && err.message ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle('shell:open-external', async (_event, rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ''));
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      await shell.openExternal(u.toString());
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('updater:check', async () => {
    if (!app.isPackaged) {
      sendUpdater({ state: 'development', version: app.getVersion(), manual: true });
      return { ok: false, reason: 'development' };
    }
    if (!autoUpdater) {
      sendUpdater({ state: 'error', version: app.getVersion(), message: 'Модуль обновлений недоступен', manual: true });
      return { ok: false };
    }
    if (updateCheckInFlight) return { ok: true, inFlight: true };
    manualUpdateCheck = true;
    updateCheckInFlight = true;
    sendUpdater({ state: 'checking', version: app.getVersion(), manual: true });
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      sendUpdater({
        state: 'error',
        version: app.getVersion(),
        message: err && err.message ? String(err.message).split('\n')[0] : String(err),
        manual: true,
      });
      manualUpdateCheck = false;
      return { ok: false };
    } finally {
      updateCheckInFlight = false;
    }
  });

  ipcMain.handle('updater:install', async () => {
    if (!autoUpdater || !app.isPackaged) return false;
    try {
      // Defer slightly so the IPC call can resolve before the app quits.
      setTimeout(() => {
        try {
          autoUpdater.quitAndInstall(true, true);
        } catch (err) {
          log('quitAndInstall failed', err && err.message ? err.message : String(err));
        }
      }, 150);
      return true;
    } catch {
      return false;
    }
  });
}

// ------------------------------------------------------------------ window
function createWindow() {
  nativeTheme.themeSource = 'dark';
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    backgroundColor: '#080a0f',
    title: APP_NAME,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#080a0f',
      symbolColor: '#aab2c8',
      height: 42,
    },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        shell.openExternal(u.toString()).catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowedPrefixes = [];
    if (IS_DEV) allowedPrefixes.push(DEV_URL);
    if (engineRunning && bridgeInfo.apiBase) allowedPrefixes.push(bridgeInfo.apiBase);
    if (allowedPrefixes.some((prefix) => url.startsWith(prefix))) return;
    event.preventDefault();
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString()).catch(() => undefined);
    } catch {
      /* ignore */
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
      if (IS_DEV) {
        mainWindow.webContents.reload();
      }
      event.preventDefault();
    }
    if (input.key === 'F12' && IS_DEV) {
      mainWindow.webContents.toggleDevTools();
    }
  });

  if (IS_DEV) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadURL(`${bridgeInfo.apiBase}/`);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ------------------------------------------------------------------ app lifecycle
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    setupIpc();
    try {
      await startEngine();
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      log('Engine startup failed:', message);
      try {
        if (engineLog) engineLog.end();
      } catch {
        /* ignore */
      }
      dialog.showErrorBox('For4chies — ошибка запуска', message);
      app.quit();
      return;
    }
    setupUpdater();
    createWindow();
  });

  app.on('before-quit', () => {
    quitting = true;
    stopEngine();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && engineRunning) {
      createWindow();
    }
  });
}

process.on('exit', () => {
  stopEngine();
});
