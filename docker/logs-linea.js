/**
 * Logs de UNA línea (bot2, bot3…) desde el contenedor Docker.
 * Uso: node docker/logs-linea.js bot2
 */
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const id = String(process.argv[2] || 'bot2').replace(/[^\w-]/g, '') || 'bot2';
const name = `ajustech-${id}`;

function run(args) {
    return spawn('docker', args, {
        cwd: root,
        stdio: 'inherit',
        shell: process.platform === 'win32'
    });
}

console.log(`Logs solo ${id} (${name}). Ctrl+C para salir.`);
console.log('');

const child = run([
    'compose',
    'exec',
    '-T',
    '-e',
    'PM2_HOME=/app/var/pm2',
    'bot',
    'pm2',
    'logs',
    name,
    '--raw',
    '--lines',
    '80'
]);

child.on('exit', (code) => {
    if (code === 0) return;
    console.error('');
    console.error(`No salió el log de ${name}.`);
    console.error('1) El contenedor tiene que estar arriba: npm run docker:up');
    console.error('2) bot2 tiene que estar prendido (dar altas / prender bot2).');
    process.exit(code == null ? 1 : code);
});
