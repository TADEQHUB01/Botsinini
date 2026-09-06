const fs = require('fs');
const path = require('path');
const phones = require('../phones');
const lineasAdmin = require('./lineas_admin');
const notificaciones = require('../notificaciones');

const CODIGOS_PATH = path.join(__dirname, '..', 'data', 'codigos_vinculacion.json');
const yaEnviados = new Map();
let watcherTimer = null;

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function ensureDataDir() {
    fs.mkdirSync(path.dirname(CODIGOS_PATH), { recursive: true });
}

function leerCodigos() {
    try {
        const raw = fs.readFileSync(CODIGOS_PATH, 'utf8');
        const obj = JSON.parse(raw);
        return obj && typeof obj === 'object' ? obj : {};
    } catch {
        return {};
    }
}

function escribirCodigos(obj) {
    ensureDataDir();
    const tmp = `${CODIGOS_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    try {
        fs.renameSync(tmp, CODIGOS_PATH);
    } catch {
        fs.writeFileSync(CODIGOS_PATH, JSON.stringify(obj, null, 2), 'utf8');
        try {
            fs.unlinkSync(tmp);
        } catch {
            /* ignore */
        }
    }
}

function guardarCodigo({ id, code, crudo, pairPhone, label }) {
    const bot = String(id || '').replace(/[^\w-]/g, '');
    const bonito = String(code || '').trim();
    if (!bot || !bonito) return null;
    const all = leerCodigos();
    const prev = all[bot] || {};
    all[bot] = {
        id: bot,
        code: bonito,
        crudo: String(crudo || bonito),
        pairPhone: digitos(pairPhone || prev.pairPhone || ''),
        label: label || prev.label || bot,
        ts: Date.now()
    };
    escribirCodigos(all);
    return all[bot];
}

function codigoSinGuion(info) {
    return String(info?.crudo || info?.code || '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase();
}

function textoUnCodigo(id, info, opts = {}) {
    const n = info?.pairPhone || '—';
    const label = info?.label || id;
    const code = codigoSinGuion(info) || '—';
    const titulo = opts.renovado
        ? '🔄 *Código nuevo* (se renovó)'
        : '🔗 *Código de vinculación*';
    return (
        `${titulo}\n\n` +
        `Línea: *${id}* (${label})\n` +
        `Número: ${n}\n` +
        `Código: *${code}*\n\n` +
        'En el celular de ESE número:\n' +
        'WhatsApp → Dispositivos vinculados → Vincular con número de teléfono\n' +
        `Escribe las 8 letras *sin guion*: *${code}*\n\n` +
        '_Si no lo usas, caduca y te llega otro. El anterior ya no sirve._\n' +
        `Para cancelar: *apagar altas ${id}*`
    );
}

function textoCodigos(mapa) {
    const ids = Object.keys(mapa || {});
    if (!ids.length) return '';
    return ids.map((id) => textoUnCodigo(id, mapa[id])).join('\n\n————\n\n');
}

function parseDarAltas(t) {
    const s = normalizar(t);
    let m = s.match(
        /^(?:dar\s+altas?|daralta|daraltas)(?:\s+(bot[1-8]))?(?:\s+(\d{10,15}))?(?:\s+(.+))?$/
    );
    if (!m) return { ok: false };
    return {
        ok: true,
        id: m[1] || null,
        pairPhone: digitos(m[2] || ''),
        label: (m[3] || '').trim()
    };
}

function quiereDarAltas(t) {
    return parseDarAltas(t).ok;
}

function parseApagarAltas(t) {
    const s = normalizar(t);
    const m = s.match(
        /^(?:apagar|cerrar|cancelar|detener)\s+(?:los\s+)?(?:procesos?\s+(?:de\s+)?)?(?:dar\s+)?altas?(?:\s+(bot[1-8]))?$/
    );
    if (!m) return { ok: false };
    return { ok: true, id: m[1] || null };
}

function quiereApagarAltas(t) {
    return parseApagarAltas(t).ok;
}

function listar() {
    return phones.listPhones().map((p) => ({
        id: p.id,
        label: p.label,
        pairPhone: p.pairPhone || '',
        activo: Boolean(p.enabled && p.pairPhone),
        sesion: phones.sesionExiste(p.id),
        perfil: p.perfil || ''
    }));
}

function checkBots(from) {
    if (from && !notificaciones.esAdminPrincipal(from)) {
        return 'Solo el admin principal puede ver bots activos/inactivos.';
    }
    return lineasAdmin.textoEstadoLineas();
}

function numeroPair(num) {
    const d = digitos(num);
    if (d.length === 10) return `521${d}`;
    if (d.length === 12 && d.startsWith('52') && !d.startsWith('521')) return d;
    if (d.length === 13 && d.startsWith('521')) return d;
    return d;
}

function preguntaTelefono(linea) {
    const id = linea?.id || 'bot2';
    const label = linea?.label || id;
    const dueño = phones.ownerFijoDe(id, linea);
    const extra =
        dueño && id === 'bot3'
            ? `\nEl admin de Hangar66 sigue siendo *${dueño}*.\nEste número es solo el WhatsApp que se vincula.\n`
            : dueño && id === 'bot2'
              ? `\nEl dueño de la barbería sigue siendo *${dueño}*.\nEste número es el WhatsApp que se vincula.\n`
              : '';
    return (
        `📱 Número de WhatsApp para *${id}* (${label})?\n` +
        extra +
        '\nEjemplo:\n' +
        '*5215512345678* o *5512345678*\n\n' +
        '*salir* cancela.'
    );
}

function preguntaLinea() {
    const filas = phones
        .listPhones()
        .filter((p) => p.id !== 'bot1')
        .map((p) => `• *${p.id}* — ${p.label}`)
        .join('\n');
    return (
        `¿Cuál línea das de alta?\n\n` +
        `${filas}\n\n` +
        'Escribe *bot2* … *bot8*.\n*salir* cancela.'
    );
}

function siguienteLineaAlta(id) {
    if (id && id !== 'bot1') return phones.phoneById(id) || { id, label: id };
    return phones.phoneById('bot2') || { id: 'bot2', label: 'Barbería' };
}

/** Conversación: dar altas → elige línea → pide teléfono → código al chat admin. */
let esperaAlta = null;
let altaEnCurso = null;

function tieneEspera() {
    return Boolean(esperaAlta);
}

function debeInterceptar(texto) {
    if (quiereApagarAltas(texto) || quiereDarAltas(texto)) return true;
    if (!esperaAlta) return false;
    const s = normalizar(texto);
    if (s === 'salir' || s === 'cancelar') return true;
    if (esperaAlta.paso === 'linea' && /^bot[2-8]$/.test(s)) return true;
    const n = digitos(texto);
    return n.length >= 10 && n.length <= 15;
}

function cancelarEspera() {
    esperaAlta = null;
}

function tomarPaso(texto) {
    const apagar = parseApagarAltas(texto);
    if (apagar.ok) {
        return { tipo: 'apagar', id: apagar.id };
    }
    const cmd = parseDarAltas(texto);
    if (cmd.ok) {
        if (cmd.id === 'bot1') {
            cancelarEspera();
            return {
                tipo: 'texto',
                texto: 'bot1 es Ajustech (admin) y ya está de alta. Usa *dar altas* para bot2…bot8.'
            };
        }
        if (cmd.id && cmd.pairPhone) {
            cancelarEspera();
            return {
                tipo: 'generar',
                id: cmd.id,
                pairPhone: numeroPair(cmd.pairPhone),
                label: cmd.label
            };
        }
        if (cmd.pairPhone && !cmd.id) {
            esperaAlta = { paso: 'linea', pairPhone: numeroPair(cmd.pairPhone) };
            return { tipo: 'pregunta', texto: preguntaLinea() };
        }
        if (cmd.id) {
            const linea = siguienteLineaAlta(cmd.id);
            esperaAlta = { id: linea.id, paso: 'telefono' };
            return { tipo: 'pregunta', texto: preguntaTelefono(linea) };
        }
        esperaAlta = { paso: 'linea' };
        return { tipo: 'pregunta', texto: preguntaLinea() };
    }

    if (!esperaAlta) return { tipo: 'ninguno' };

    const s = normalizar(texto);
    if (s === 'salir' || s === 'cancelar') {
        cancelarEspera();
        return { tipo: 'texto', texto: 'Alta cancelada.' };
    }

    if (esperaAlta.paso === 'linea') {
        const m = s.match(/^(bot[2-8])$/);
        if (!m) {
            return {
                tipo: 'pregunta',
                texto: 'Escribe *bot2* … *bot8*. O *salir*.'
            };
        }
        const linea = siguienteLineaAlta(m[1]);
        const pairYa = esperaAlta.pairPhone;
        if (pairYa) {
            cancelarEspera();
            return { tipo: 'generar', id: linea.id, pairPhone: pairYa };
        }
        esperaAlta = { id: linea.id, paso: 'telefono' };
        return { tipo: 'pregunta', texto: preguntaTelefono(linea) };
    }

    const num = numeroPair(texto);
    if (num.length < 12) {
        return {
            tipo: 'pregunta',
            texto: 'Ese número no es válido. Mándame 10 dígitos o con 52.\nO escribe *salir*.'
        };
    }
    const id = esperaAlta.id;
    cancelarEspera();
    return { tipo: 'generar', id, pairPhone: num };
}

async function generarConNumero(id, pairPhone, label) {
    const phone = phones.phoneById(id) || { id, label: label || id };
    return (await darAltaLinea(phone, { pairPhone, label })).texto;
}

async function apagarProcesosAlta(idFiltro) {
    cancelarEspera();
    if (idFiltro === 'bot1') {
        return 'bot1 (Ajustech) no se apaga. Usa *apagar altas* o *apagar altas bot2*.';
    }

    const baileysSes = require('../baileys/sesiones');
    const baileysAuth = require('../baileys/auth');
    const ids = idFiltro
        ? [idFiltro]
        : phones.listPhones().map((p) => p.id).filter((id) => id !== 'bot1');

    const cerrados = [];
    for (const id of ids) {
        if (altaEnCurso === id) altaEnCurso = null;
        const baileys = await baileysSes.apagarBotCliente(id);
        await lineasAdmin.detenerProceso(id);
        baileysAuth.borrarAuth(id);
        if (baileys) cerrados.push(`${id} (emparejamiento cerrado)`);
        else cerrados.push(`${id}`);
    }

    const lista = cerrados.length
        ? cerrados.map((x) => `• ${x}`).join('\n')
        : '• (nada activo)';
    return (
        `🔴 *Altas apagadas*\n\n` +
        `${lista}\n\n` +
        'Se cerró el emparejamiento de esas líneas.\n' +
        'bot1 sigue prendido.\n' +
        'Para volver a vincular: *dar altas*'
    );
}

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

async function codigoDesdeLogs(id) {
    const r = await lineasAdmin.pm2([
        'logs',
        lineasAdmin.appName(id),
        '--lines',
        '120',
        '--nostream',
        '--raw'
    ]);
    const txt = `${r.out || ''}\n${r.err || ''}`;
    const m =
        txt.match(new RegExp(`\\[vinculacion\\]\\[${id}\\] Código: ([\\w-]+)`)) ||
        txt.match(/Código: ([A-Z0-9]{4}-[A-Z0-9]{4})/i) ||
        txt.match(/Código: ([A-Z0-9-]{8,20})/i);
    return m ? m[1] : '';
}

async function esperarCodigo(id, desdeTs, ms = 100000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        const info = leerCodigos()[id];
        if (info?.code && info.ts >= desdeTs - 2000) return info;
        const deLog = await codigoDesdeLogs(id);
        if (deLog) {
            const p = phones.phoneById(id);
            return guardarCodigo({
                id,
                code: deLog,
                pairPhone: p?.pairPhone,
                label: p?.label
            });
        }
        await sleep(2000);
    }
    const ultimo = leerCodigos()[id];
    return ultimo?.ts >= desdeTs - 2000 ? ultimo : null;
}

async function limpiarResiduosAlta(id) {
    if (!id || id === 'bot1') return;
    const baileysSes = require('../baileys/sesiones');
    const baileysAuth = require('../baileys/auth');
    await baileysSes.apagarBotCliente(id);
    await lineasAdmin.detenerProceso(id);
    await sleep(2000);
    try {
        phones.borrarSesion(id);
    } catch (err) {
        console.warn('[checkbots] No se pudo borrar sesión wwebjs', id, err.message);
        await sleep(2000);
        try {
            phones.borrarSesion(id);
        } catch (err2) {
            console.warn('[checkbots] Reintento borrar sesión:', err2.message);
        }
    }
    baileysAuth.borrarAuth(id);
    const all = leerCodigos();
    if (all[id]) {
        delete all[id];
        escribirCodigos(all);
    }
}

/**
 * Prende la línea con código de emparejamiento (mismo Chrome que producción).
 * El código se guarda en data/codigos_vinculacion.json y bot1 lo manda al chat admin.
 * No toca bot1.
 */
async function darAltaLinea(phone, { pairPhone, label } = {}) {
    if (!phone || phone.id === 'bot1') {
        return { ok: false, texto: 'bot1 (Ajustech) ya está de alta. Los códigos son para bot2…bot8.' };
    }
    const lista = phones.listPhones();
    const idx = lista.findIndex((p) => p.id === phone.id);
    if (idx < 0) return { ok: false, texto: `No existe *${phone.id}*.` };

    if (altaEnCurso && altaEnCurso !== phone.id) {
        return {
            ok: false,
            texto:
                `Ya hay un alta en curso (*${altaEnCurso}*).\n` +
                `Espera el código o escribe *apagar altas ${altaEnCurso}* y luego *dar altas*.`
        };
    }
    if (altaEnCurso === phone.id) {
        const actual = leerCodigos()[phone.id];
        if (actual?.code) {
            return { ok: true, info: actual, texto: textoUnCodigo(phone.id, actual) };
        }
        return {
            ok: true,
            pendiente: true,
            texto:
                `⏳ *${phone.id}* ya está pidiendo el código. Espéralo en este chat.\n` +
                `Cancelar: *apagar altas ${phone.id}*`
        };
    }

    if (pairPhone) lista[idx].pairPhone = numeroPair(pairPhone);
    if (label && phone.id !== 'bot2' && phone.id !== 'bot3') lista[idx].label = label;
    if (!lista[idx].pairPhone) {
        return {
            ok: false,
            texto:
                `Para dar de alta *${phone.id}* (${lista[idx].label}) indica el número:\n` +
                `*dar alta ${phone.id} 52155XXXXXXXX*`
        };
    }
    fijarPerfilAlta(lista[idx]);

    altaEnCurso = phone.id;
    lista[idx].enabled = true;
    delete lista[idx].demo;
    credentialsSave(lista);
    console.log(`[checkbots] dueño de ${phone.id}: ${lista[idx].ownerPhone} (comandos de esa línea)`);

    try {
        await limpiarResiduosAlta(phone.id);
        const desdeTs = Date.now();
        const r = await lineasAdmin.aplicarPm2(lista[idx], true, { forzarCodigo: true });
        console.log(`[checkbots] alta ${phone.id} pm2=${r.code}`);
        if (r.code !== 0) {
            const detalle = String(r.err || r.out || '').trim().slice(-500);
            throw new Error(`PM2 no pudo iniciar ${phone.id}${detalle ? `: ${detalle}` : '.'}`);
        }
        const info = await esperarCodigo(phone.id, desdeTs, 100000);
        if (info?.code) {
            return { ok: true, info, texto: textoUnCodigo(phone.id, info) };
        }
        return {
            ok: true,
            pendiente: true,
            texto:
                `⏳ *${phone.id}* ya está pidiendo el código.\n` +
                `Número: ${lista[idx].pairPhone}\n\n` +
                'Aún no sale. Te lo mando a este chat en cuanto aparezca (y otra vez si se renueva).\n' +
                `Cancelar: *apagar altas ${phone.id}*`
        };
    } catch (err) {
        console.error('[checkbots] Alta:', err.message);
        altaEnCurso = null;
        return {
            ok: false,
            texto:
                `⚠️ No se pudo generar el código de *${phone.id}*.\n` +
                `${err.message}\n` +
                'Vuelve a escribir *dar altas* e intenta con el número otra vez.'
        };
    }
}

function marcarEnviado(id, code) {
    if (id && code) yaEnviados.set(id, code);
}

function fijarPerfilAlta(entry) {
    if (!entry?.id) return entry;
    const fijo = phones.ownerFijoDe(entry.id, entry);
    if (fijo) entry.ownerPhone = fijo;
    else entry.ownerPhone = entry.ownerPhone || entry.pairPhone;
    entry.admin = false;
    if (entry.id === 'bot3') {
        entry.perfil = 'taller';
        entry.label = 'Hangar66';
    } else if (entry.id === 'bot2') {
        entry.perfil = 'barberia';
        entry.label = entry.label || 'Barbería';
    } else {
        entry.perfil = entry.perfil || phones.PERFIL_POR_BOT[entry.id] || entry.id;
    }
    return entry;
}

function credentialsSave(lista) {
    const credentials = require('../credentials');
    credentials.save({ phones: lista });
}

async function darAltas(texto) {
    const paso = tomarPaso(texto);
    if (paso.tipo === 'generar') {
        return generarConNumero(paso.id, paso.pairPhone, paso.label);
    }
    return paso.texto || 'Escribe *dar altas* y te pido el teléfono.';
}

async function avisarCodigoNuevo(enviar) {
    if (typeof enviar !== 'function') return;
    const dest = notificaciones.chatAdmin();
    const all = leerCodigos();
    for (const [id, info] of Object.entries(all)) {
        if (!info?.code || yaEnviados.get(id) === info.code) continue;
        if (Date.now() - Number(info.ts || 0) > 10 * 60 * 1000) continue;
        const renovado = yaEnviados.has(id) && yaEnviados.get(id) !== info.code;
        yaEnviados.set(id, info.code);
        try {
            await enviar(dest, textoUnCodigo(id, info, { renovado }), { forzar: true });
            console.log('[checkbots] Código enviado al chat admin:', id, dest);
        } catch (err) {
            yaEnviados.delete(id);
            console.warn('[checkbots] No se pudo enviar código:', err.message);
        }
    }
}

/** Solo en bot1 (admin): si otro proceso genera código, te lo manda a tu chat. */
function iniciarWatcher({ enviar }) {
    if (String(process.env.WA_CLIENT_ID || 'bot1') !== 'bot1') return;
    if (watcherTimer) return;
    const all = leerCodigos();
    for (const [id, info] of Object.entries(all)) {
        if (!info?.code) continue;
        if (Date.now() - Number(info.ts || 0) > 2 * 60 * 1000) {
            yaEnviados.set(id, info.code);
        }
    }
    const tick = () => avisarCodigoNuevo(enviar).catch(() => {});
    tick();
    watcherTimer = setInterval(tick, 3000);
    if (watcherTimer.unref) watcherTimer.unref();
    console.log('[checkbots] Watcher de códigos de vinculación activo (bot1 → chat admin).');
}

module.exports = {
    CODIGOS_PATH,
    checkBots,
    listar,
    quiereDarAltas,
    parseDarAltas,
    tieneEspera,
    debeInterceptar,
    tomarPaso,
    generarConNumero,
    apagarProcesosAlta,
    quiereApagarAltas,
    parseApagarAltas,
    darAltas,
    darAltaLinea,
    guardarCodigo,
    leerCodigos,
    textoUnCodigo,
    textoCodigos,
    iniciarWatcher,
    marcarEnviado,
    cancelarEspera
};
