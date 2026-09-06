/**
 * Logs EN VIVO de una línea (bot2, bot3…), sin basura de Baileys.
 * npm start solo muestra bot1. Barbería: npm run logs:bot2
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { lineaUtil } = require('./silenciar');

const root = path.join(__dirname, '..');
const id = String(process.argv[2] || 'bot2').replace(/[^\w-]/g, '') || 'bot2';
const name = `ajustech-${id}`;

function pm2Bin() {
    if (process.env.PM2_BIN) return process.env.PM2_BIN;
    if (process.platform === 'win32' && process.env.APPDATA) {
        return path.join(process.env.APPDATA, 'npm', 'pm2.cmd');
    }
    return 'pm2';
}

function escribirFiltrado(chunk) {
    const txt = String(chunk || '');
    for (const line of txt.split(/\r?\n/)) {
        if (!line) continue;
        if (!lineaUtil(line)) continue;
        process.stdout.write(`${line}\n`);
    }
}

console.log(`========== LOGS ${id} ==========`);
console.log('Sin SessionEntry / buffers. Ctrl+C para salir.\n');

const bin = pm2Bin();
const win = process.platform === 'win32';
const child = spawn(win ? `"${bin}"` : bin, ['logs', name, '--raw', '--lines', '60'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: win,
    windowsHide: true
});

child.stdout.on('data', escribirFiltrado);
child.stderr.on('data', escribirFiltrado);

child.on('error', () => {
    console.error(`No pude abrir PM2. Revisa que ${id} esté prendido.`);
    process.exit(1);
});

child.on('exit', (code) => {
    if (code === 0) return;
    const fallback = path.join(root, 'data', 'logs', `${id}.log`);
    if (fs.existsSync(fallback)) {
        console.log(`PM2 no respondió. Últimas líneas de ${fallback}:\n`);
        escribirFiltrado(fs.readFileSync(fallback, 'utf8').slice(-8000));
        return;
    }
    console.error(`No salió el log de ${name}.`);
    process.exit(code == null ? 1 : code);
});
