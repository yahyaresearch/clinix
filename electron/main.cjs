'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow = null;
let startedPortal = null;

async function bootClinixDesktop() {
  let electronApi;
  try {
    electronApi = require('electron');
  } catch {
    console.error('[clinix-electron] Electron runtime is required to launch the desktop wrapper.');
    process.exit(1);
  }

  const { app, BrowserWindow, dialog } = electronApi;

  async function startEmbeddedBackend() {
    const bootstrapUrl = pathToFileURL(path.resolve(__dirname, '..', 'src', 'bootstrap.ts')).href;
    const mod = await import(bootstrapUrl);
    const dbPath = process.env.CLINIX_DB_PATH || path.join(app.getPath('userData'), 'clinix-hmis.sqlite');
    startedPortal = await mod.startClinixPortal({
      host: '127.0.0.1',
      port: Number(process.env.CLINIX_PORT || 0),
      dbPath,
      seed: true,
    });
    return startedPortal.url;
  }

  async function createMainWindow() {
    const portalUrl = await startEmbeddedBackend();
    mainWindow = new BrowserWindow({
      width: 1380,
      height: 900,
      minWidth: 960,
      minHeight: 680,
      title: 'Clinix MedCore HMIS Portal',
      backgroundColor: '#eff6fc',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    await mainWindow.loadURL(portalUrl);
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  }

  app.whenReady().then(async () => {
    try {
      await createMainWindow();
    } catch (err) {
      dialog.showErrorBox('Clinix Startup Error', err instanceof Error ? err.message : String(err));
      app.quit();
    }

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createMainWindow();
      }
    });
  });

  app.on('window-all-closed', async () => {
    if (startedPortal) {
      await startedPortal.close();
      startedPortal = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

if (require.main === module) {
  bootClinixDesktop();
}

module.exports = { bootClinixDesktop };
