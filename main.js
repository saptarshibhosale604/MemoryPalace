const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const path = require('path'), fs = require('fs');
const file = () => path.join(app.getPath('userData'), 'palace.json');
function write(data) { const f = file(), t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(data, null, 1)); fs.renameSync(t, f); return f; }
ipcMain.handle('load', () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return null; } });
ipcMain.handle('save', (_e, d) => write(d));
ipcMain.on('save-sync', (e, d) => { try { write(d); } catch {} e.returnValue = true; });
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const w = new BrowserWindow({
    width: 1280, height: 800, backgroundColor: '#0b0d14', title: 'Memory Palace',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  w.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
