const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const path = require('path'), fs = require('fs');
const DATA_FILE = 'E:\\WORK\\PROJECT\\git\\PersonalAssistant\\CloudPII\\MemoryPalace\\data.json';
const SAMPLE_DATA = {
  rooms: [
    { id: 'room001', name: 'Entrance Hall', color: '#e8b86d', gx: 0, gz: 0, x: 0, z: 0 },
    { id: 'room002', name: 'Library', color: '#7cc4e8', gx: 1, gz: 0, x: 16, z: 0 }
  ],
  cards: [
    {
      id: 'card001',
      title: 'Welcome',
      body: 'Walk with WASD, aim at a wall or floor and press N to pin a card. Related: [[Method of Loci]].',
      tags: 'intro',
      links: [],
      p: [-3, 1.9, -4.88],
      n: [0, 0, 1],
      yaw: 0
    },
    {
      id: 'card002',
      title: 'Method of Loci',
      body: 'Place facts at imagined spots along a familiar route.',
      tags: 'memory,learning',
      links: ['card001'],
      p: [14, 1.9, -4.88],
      n: [0, 0, 1],
      yaw: 0
    }
  ]
};
const file = () => DATA_FILE;
function write(data) {
  const f = file(), t = f + '.tmp';
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(t, JSON.stringify(data, null, 1));
  fs.renameSync(t, f);
  return f;
}
function failLoad(code, error, f, sample) {
  console.error(error);
  console.error('Sample data.json:\n' + sample);
  return { ok: false, code, path: f, error, sample };
}
ipcMain.handle('load', () => {
  const f = file();
  const sample = JSON.stringify(SAMPLE_DATA, null, 2);
  if (!fs.existsSync(f)) return failLoad('ENOENT', `Error: Data file is not there: ${f}`, f, sample);
  try {
    return { ok: true, data: JSON.parse(fs.readFileSync(f, 'utf8')) };
  } catch (err) {
    return failLoad('READ_ERROR', `Error reading data file (${f}): ${err.message}`, f, sample);
  }
});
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
