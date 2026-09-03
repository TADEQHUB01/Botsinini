/**
 * Copia citas.db y la clave AES a ./var para montarlas en Docker
 * (evita que Compose cree carpetas si el archivo no existía).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const varDir = path.join(root, 'var');
fs.mkdirSync(varDir, { recursive: true });
fs.mkdirSync(path.join(root, '.wwebjs_auth'), { recursive: true });
fs.mkdirSync(path.join(root, '.baileys_auth'), { recursive: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.mkdirSync(path.join(root, 'pm2-apps'), { recursive: true });

const pares = [
    ['citas.db', 'citas.db'],
    ['.db_master.key', '.db_master.key']
];

for (const [srcName, destName] of pares) {
    const from = path.join(root, srcName);
    const to = path.join(varDir, destName);
    if (!fs.existsSync(from) || !fs.statSync(from).isFile()) {
        console.log('sin origen (ok):', srcName);
        continue;
    }
    if (fs.existsSync(to)) {
        console.log('ya existe, no se pisa:', path.join('var', destName));
        continue;
    }
    fs.copyFileSync(from, to);
    console.log('copiado →', path.join('var', destName));
}

console.log('Listo. Siguiente: docker compose up -d --build');
