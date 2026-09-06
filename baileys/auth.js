const path = require('path');
const fs = require('fs');

/** Auth Baileys por línea (paralelo a .wwebjs_auth/session-botN). */
const AUTH_ROOT = path.join(__dirname, '..', '.baileys_auth');

function safeBotId(id) {
    const s = String(id || 'bot1').replace(/[^\w-]/g, '');
    return s || 'bot1';
}

function authDir(clientId) {
    return path.join(AUTH_ROOT, safeBotId(clientId));
}

function authExiste(clientId) {
    const dir = authDir(clientId);
    return fs.existsSync(dir) && fs.existsSync(path.join(dir, 'creds.json'));
}

function sesionVinculada(clientId) {
    if (!authExiste(clientId)) return false;
    try {
        const creds = JSON.parse(fs.readFileSync(path.join(authDir(clientId), 'creds.json'), 'utf8'));
        return creds.registered === true;
    } catch {
        return false;
    }
}

function borrarAuth(clientId, opts = {}) {
    const id = safeBotId(clientId);
    if (id === 'bot1' && !opts.force && sesionVinculada(id)) return;
    const dir = authDir(id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

function asegurarAuthDir(clientId) {
    const dir = authDir(clientId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

module.exports = {
    AUTH_ROOT,
    safeBotId,
    authDir,
    authExiste,
    sesionVinculada,
    borrarAuth,
    asegurarAuthDir
};
