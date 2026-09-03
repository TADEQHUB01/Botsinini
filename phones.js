const path = require('path');
const fs = require('fs');
const credentials = require('./credentials');

const MAX_PHONES = 4;
const AUTH_ROOT = path.join(__dirname, '.wwebjs_auth');
const PERFIL_POR_BOT = Object.freeze({
    bot1: 'ajustech',
    bot2: 'barberia',
    bot3: 'spa',
    bot4: 'linea'
});
const LABEL_POR_BOT = Object.freeze({
    bot1: 'Principal',
    bot2: 'Demo Barbería',
    bot3: 'Demo Spa',
    bot4: 'Línea 4'
});

function esPerfilDemo(perfil) {
    const p = String(perfil || '');
    return p === 'barberia' || p === 'clinica' || p === 'spa';
}

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function sessionDir(clientId) {
    const id = String(clientId || '').trim();
    const name = id ? `session-${id}` : 'session';
    return path.join(AUTH_ROOT, name);
}

function sesionExiste(clientId) {
    return fs.existsSync(sessionDir(clientId));
}

/** Nunca toca bot1. Borra carpeta wwebjs de bot2–bot4 para un alta limpia. */
function borrarSesion(clientId) {
    const id = String(clientId || '').trim();
    if (!id || id === 'bot1') return false;
    const dir = sessionDir(id);
    if (!fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return !fs.existsSync(dir);
}

/** Migra la sesión vieja (sin clientId) a session-bot1 una sola vez. */
function migrarSesionLegacy(primerId) {
    const legacy = path.join(AUTH_ROOT, 'session');
    const destino = sessionDir(primerId);
    if (!fs.existsSync(legacy) || fs.existsSync(destino)) return false;
    try {
        fs.renameSync(legacy, destino);
        console.log(`[phones] Sesión legacy migrada → session-${primerId}`);
        return true;
    } catch (err) {
        try {
            fs.cpSync(legacy, destino, { recursive: true });
            console.log(`[phones] Sesión legacy copiada → session-${primerId} (${err.code || err.message})`);
            return true;
        } catch (err2) {
            console.warn(`[phones] No se pudo migrar sesión legacy: ${err2.message}`);
            return false;
        }
    }
}

function normalizePhone(entry, index) {
    const id = String(entry.id || `bot${index + 1}`).replace(/[^\w-]/g, '') || `bot${index + 1}`;
    const perfil = String(entry.perfil || PERFIL_POR_BOT[id] || 'linea').replace(/[^\w-]/g, '');
    const demo = entry.demo != null ? Boolean(entry.demo) : esPerfilDemo(perfil);
    return {
        id,
        pairPhone: digitos(entry.pairPhone || entry.phone || ''),
        enabled: entry.enabled !== false,
        label: entry.label || LABEL_POR_BOT[id] || `Línea ${index + 1}`,
        admin: Boolean(entry.admin),
        demo,
        perfil
    };
}

function listPhones() {
    const c = credentials.get();
    let raw = Array.isArray(c.phones) ? c.phones : null;

    if (!raw || !raw.length) {
        const legacy = digitos(c.pairPhone || process.env.WA_PAIR_PHONE || '5215652395987');
        raw = [
            {
                id: 'bot1',
                pairPhone: legacy,
                enabled: true,
                label: 'Principal',
                admin: true
            }
        ];
        // slots 2-4 listos para producción (deshabilitados hasta configurar número)
        for (let i = 2; i <= MAX_PHONES; i += 1) {
            const bid = `bot${i}`;
            raw.push({
                id: bid,
                pairPhone: '',
                enabled: false,
                label: LABEL_POR_BOT[bid] || `Línea ${i}`,
                admin: false,
                demo: bid === 'bot2' || bid === 'bot3',
                perfil: PERFIL_POR_BOT[bid] || 'linea'
            });
        }
        credentials.save({ phones: raw, pairPhone: legacy, maxPhones: MAX_PHONES });
    }

    return raw.slice(0, MAX_PHONES).map(normalizePhone);
}

function enabledPhones() {
    return listPhones().filter((p) => p.enabled && p.pairPhone);
}

function phoneById(id) {
    return listPhones().find((p) => p.id === id) || null;
}

function currentFromEnv() {
    const id = process.env.WA_CLIENT_ID || 'bot1';
    const fromList = phoneById(id);
    const pairPhone = digitos(process.env.WA_PAIR_PHONE || (fromList && fromList.pairPhone) || '');
    return {
        id,
        pairPhone,
        label: process.env.WA_BOT_LABEL || (fromList && fromList.label) || id,
        enabled: true,
        demo: Boolean(fromList && fromList.demo),
        perfil: process.env.WA_BOT_PERFIL || (fromList && fromList.perfil) || PERFIL_POR_BOT[id] || id
    };
}

module.exports = {
    MAX_PHONES,
    PERFIL_POR_BOT,
    LABEL_POR_BOT,
    esPerfilDemo,
    AUTH_ROOT,
    sessionDir,
    sesionExiste,
    borrarSesion,
    migrarSesionLegacy,
    listPhones,
    enabledPhones,
    phoneById,
    currentFromEnv
};
