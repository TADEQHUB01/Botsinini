const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const app = '/app';

function mkdirp(p) {
    fs.mkdirSync(p, { recursive: true });
}

function dieIfDir(p, hint) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        console.error(`[docker] ERROR: ${p} es un directorio.`);
        console.error(`[docker] ${hint}`);
        process.exit(1);
    }
}

mkdirp(path.join(app, 'data'));
mkdirp(path.join(app, '.wwebjs_auth'));
mkdirp(path.join(app, '.baileys_auth'));
mkdirp(path.join(app, 'pm2-apps'));
mkdirp(path.join(app, 'var'));

dieIfDir(path.join(app, 'citas.db'), 'No montes citas.db como archivo suelto. Usa ./var');
dieIfDir(path.join(app, '.db_master.key'), 'Usa ./var/.db_master.key');

process.env.TZ = process.env.TZ || 'America/Mexico_City';
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/chromium';
process.env.PUPPETEER_EXECUTABLE_PATH =
    process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH;
process.env.DB_PATH = process.env.DB_PATH || path.join(app, 'var', 'citas.db');
process.env.AES_KEY_PATH = process.env.AES_KEY_PATH || path.join(app, 'var', '.db_master.key');
process.env.PM2_HOME = process.env.PM2_HOME || path.join(app, 'var', 'pm2');
mkdirp(process.env.PM2_HOME);

console.log('[docker] TZ=', process.env.TZ);
console.log('[docker] Chrome=', process.env.CHROME_PATH);
console.log('[docker] DB=', process.env.DB_PATH);
console.log('[docker] Key=', process.env.AES_KEY_PATH);

const child = spawn('pm2-runtime', ['start', 'ecosystem.config.cjs'], {
    cwd: app,
    stdio: 'inherit',
    env: process.env
});

child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code == null ? 1 : code);
});
