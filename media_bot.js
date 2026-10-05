const fs = require('fs');
const path = require('path');

const MEDIA_ROOT = path.join(__dirname, 'media');
const NOMBRES = ['baberactualizada', 'baber', 'bienvenida', 'menu', 'portada'];
const EXT = ['.jpg', '.jpeg', '.png', '.webp'];

function botId() {
    return String(process.env.WA_CLIENT_ID || 'bot1').replace(/[^\w-]/g, '') || 'bot1';
}

function carpetaDe(id = botId()) {
    return path.join(MEDIA_ROOT, id);
}

function esImagen(file) {
    return EXT.includes(path.extname(String(file || '')).toLowerCase());
}

function rutaBienvenida(id = botId()) {
    const dir = carpetaDe(id);
    if (!fs.existsSync(dir)) return '';
    for (const nombre of NOMBRES) {
        for (const ext of EXT) {
            const file = path.join(dir, `${nombre}${ext}`);
            if (fs.existsSync(file)) return file;
        }
    }
    const extras = fs
        .readdirSync(dir)
        .filter((name) => esImagen(name))
        .map((name) => path.join(dir, name))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return extras[0] || '';
}

module.exports = {
    MEDIA_ROOT,
    carpetaDe,
    rutaBienvenida
};
