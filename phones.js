const path = require('path');
const fs = require('fs');
const credentials = require('./credentials');

const MAX_PHONES = 8;
const AUTH_ROOT = path.join(__dirname, '.wwebjs_auth');
const PERFIL_POR_BOT = Object.freeze({
    bot1: 'ajustech',
    bot2: 'barberia',
    bot3: 'taller',
    bot4: 'linea',
    bot5: 'linea',
    bot6: 'linea',
    bot7: 'linea',
    bot8: 'linea'
});
const LABEL_POR_BOT = Object.freeze({
    bot1: 'Principal',
    bot2: 'Barbería',
    bot3: 'Hangar66',
    bot4: 'Línea 4',
    bot5: 'Standby 5',
    bot6: 'Standby 6',
    bot7: 'Standby 7',
    bot8: 'Standby 8'
});

/** Admin fijo por línea (no se pisa con el número de prueba / de alta). */
const OWNER_FIJO_LINEA = Object.freeze({
    bot2: '3337272520',
    bot3: '3339579703'
});

function ownerFijoDe(id, entry = {}) {
    const fijo = OWNER_FIJO_LINEA[id];
    if (fijo) return digitos(fijo);
    return digitos(entry.ownerPhone || entry.pairPhone || entry.phone || '');
}

/** Perfil de negocio (no Ajustech / no plantilla). */
function esPerfilCliente(perfil) {
    const p = String(perfil || '');
    return p === 'barberia' || p === 'taller' || p === 'clinica' || p === 'spa';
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
    try {
        const transport = require('./transport');
        if (transport.usaBaileys()) {
            return require('./baileys/auth').sesionVinculada(clientId);
        }
    } catch {
        /* fallback wwebjs */
    }
    return fs.existsSync(sessionDir(clientId));
}

/** Nunca toca bot1. Borra carpeta wwebjs de bot2–bot8 para un alta limpia. */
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
    return {
        id,
        pairPhone: digitos(entry.pairPhone || entry.phone || ''),
        enabled: entry.enabled !== false,
        label: entry.label || LABEL_POR_BOT[id] || `Línea ${index + 1}`,
        admin: Boolean(entry.admin),
        ownerPhone: ownerFijoDe(id, entry),
        perfil,
        standby: Boolean(entry.standby) || /^bot[5-8]$/.test(id)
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

function diezDuenioLinea(cur = currentFromEnv()) {
    const owner = digitos(cur.ownerPhone || process.env.WA_BOT_OWNER || '').slice(-10);
    const pair = digitos(cur.pairPhone || '').slice(-10);
    return owner || pair;
}

function jidsDuenioLinea() {
    const diez = diezDuenioLinea();
    if (diez.length !== 10) return [];
    return [`521${diez}@c.us`, `52${diez}@c.us`, `${diez}@c.us`];
}

/** El dueño de ESTA línea: ownerPhone (alta) o el número vinculado. */
function esDuenioLineaActual(id) {
    const diez = digitos(id).slice(-10);
    if (diez.length !== 10) return false;
    const cur = currentFromEnv();
    const owner = digitos(cur.ownerPhone || process.env.WA_BOT_OWNER || '').slice(-10);
    const pair = digitos(cur.pairPhone || '').slice(-10);
    return Boolean((owner && diez === owner) || (pair && diez === pair));
}

function esDuenioDeIds(ids) {
    return [...(ids || [])].some((id) => esDuenioLineaActual(id));
}

function currentFromEnv() {
    const id = process.env.WA_CLIENT_ID || 'bot1';
    const fromList = phoneById(id);
    const pairPhone = digitos(process.env.WA_PAIR_PHONE || (fromList && fromList.pairPhone) || '');
    const ownerPhone = ownerFijoDe(id, {
        ownerPhone: process.env.WA_BOT_OWNER || (fromList && fromList.ownerPhone) || pairPhone || ''
    });
    return {
        id,
        pairPhone,
        ownerPhone,
        label: process.env.WA_BOT_LABEL || (fromList && fromList.label) || id,
        enabled: true,
        perfil: process.env.WA_BOT_PERFIL || (fromList && fromList.perfil) || PERFIL_POR_BOT[id] || id
    };
}

module.exports = {
    MAX_PHONES,
    PERFIL_POR_BOT,
    LABEL_POR_BOT,
    esPerfilCliente,
    esPerfilDemo: esPerfilCliente,
    AUTH_ROOT,
    sessionDir,
    sesionExiste,
    borrarSesion,
    migrarSesionLegacy,
    listPhones,
    enabledPhones,
    phoneById,
    OWNER_FIJO_LINEA,
    ownerFijoDe,
    esDuenioLineaActual,
    esDuenioDeIds,
    diezDuenioLinea,
    jidsDuenioLinea,
    currentFromEnv
};
