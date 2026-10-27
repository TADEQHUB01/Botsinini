require('./logs/silenciar');
const fs = require('fs');
const path = require('path');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const puppeteer = require('puppeteer');
const { getTime, mensajeEstadoHorario, CITAS_RECORDATORIO } = require('./indextime');
const db = require('./db');
const menusBot = require('./menus_bot');
const citas = menusBot.esBarberia() ? require('./barber20/citas_barberia') : require('./citas');
const notificaciones = require('./notificaciones');
const asesor = require('./ajustech/datos_solicitud_asesor');
const listaInfo = require('./ajustech/lista_info');
const credentials = require('./credentials');
const phones = require('./phones');
const lineasAdmin = require('./ajustech/lineas_admin');
const tickets = require('./ajustech/tickets');
const ticketsAdmin = require('./ajustech/ticketsadmin');
const comandosAdmin = require('./ajustech/comandos_admin');
const checkbots = require('./ajustech/checkbots');
const exclusivos = menusBot.esTaller()
    ? require('./hangar66/telexclusivoshangar66')
    : require('./ajustech/telefonosexclusivos');
const clientesbot = require('./ajustech/clientesbot');
const pagos = require('./ajustech/pagos');
const transport = require('./transport');
const conversacion = require('./conversacion_bot');
const mediaBot = require('./media_bot');
let client = null;

function textoStock() {
    return menusBot.textoStock();
}

function textoProducto(p) {
    return menusBot.textoProducto(p);
}

function buscarProducto(t) {
    return menusBot.buscarProducto(t);
}

const MENU = menusBot.menu();
const RESPUESTAS = menusBot.respuestas();
const BOLETIN = menusBot.boletin();

function rutaChrome() {
    const instalados = [
        process.env.CHROME_PATH,
        process.env.PUPPETEER_EXECUTABLE_PATH,
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/google-chrome',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        process.env.LOCALAPPDATA
            ? process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe'
            : '',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ];
    const delSistema = instalados.find((p) => p && fs.existsSync(p));
    if (delSistema) return delSistema;
    try {
        const bundled = puppeteer.executablePath();
        if (bundled && fs.existsSync(bundled)) return bundled;
    } catch (_) {
        /* sin Chrome empaquetado */
    }
    return undefined;
}

function limpiarLocksChrome(dir) {
    if (process.env.WA_CLEAN_CHROME_LOCKS === '0') return;
    for (const nombre of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
        const archivo = path.join(dir, nombre);
        try {
            if (fs.existsSync(archivo)) fs.rmSync(archivo, { force: true });
        } catch (err) {
            console.warn(`[vinculacion] No se pudo limpiar ${nombre}: ${err.message}`);
        }
    }
}

const chromePath = rutaChrome();

// --- Tiempo de espera (inactividad) ---
const INACTIVIDAD_MS = 10 * 60 * 1000;
const CIERRE_ESPERA_MS = 2 * 60 * 1000;

function usaTickets() {
    return menusBot.usaTickets();
}

const MENSAJE_CIERRE_TICKET =
    '✨ Gracias por contactarnos.\n\n' +
    '¿Gustas continuar o *concluimos / cerramos el ticket*?\n' +
    'Escribe *SI* o *OK* para continuar, o *NO* para cerrar el ticket.';

const MENSAJE_CIERRE_CHAT =
    '✨ Gracias por contactarnos.\n\n' +
    '¿Gustas continuar?\n' +
    'Escribe *SI* o *OK* para seguir, o *NO* si ya era todo.';

function mensajeCierre() {
    return usaTickets() ? MENSAJE_CIERRE_TICKET : MENSAJE_CIERRE_CHAT;
}

const MENSAJE_CIERRE_NO =
    '✨ Gracias a ti. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

const MENSAJE_SATISFECHO =
    '✨ Nos alegra que hayas quedado satisfecho. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

function mensajeCierreSilencio() {
    return usaTickets()
        ? '✨ El ticket quedó cerrado por inactividad. Escribe *hola* cuando quieras volver.'
        : '✨ Quedamos al pendiente. Escribe *hola* cuando quieras volver.';
}

const MENSAJE_TICKET =
    '¿Necesitas algo más o cerramos el ticket?\n' +
    'Escribe *SI* para continuar, o *NO* para concluir / cerrar el ticket.';

const MENSAJE_TICKET_CERRADO =
    '✨ Ticket cerrado. Cuando necesites algo, escribe *hola*.';

const respondidos = new Set();
const colaResponder = new Map();
const esperaCitaCotizacion = new Set();
const esperaCitaSalon = new Set();
const esperaAsesor = new Set();
const esperaCierre = new Set(); // ticket / inactividad: ¿algo más o cerrar?
const esperaGracias = new Map(); // gracias: ¿terminar o continuar?
const esperaEncuesta = new Set();
const pausaCtl = require('./pausa_chat').crearPausaChat({
    pausaMs: 10 * 60 * 1000,
    onAuto(ids, clave) {
        reanudarChats(ids || []);
        console.log(`[pausa] auto OFF 10 min: ${clave}`);
        const dest = notificaciones.destino() || notificaciones.chatAdmin();
        if (!dest || typeof enviar !== 'function') return;
        enviar(
            dest,
            `▶️ Bot reactivado en *${clave}* (pasaron 10 min sin que el dueño escribiera).`,
            { forzar: true }
        ).catch(() => {});
    }
});
const pausaPorChat = pausaCtl.porChat;
const pausaPorDiez = pausaCtl.porDiez;
const generacionChat = new Map(); // chatId -> n (abortar respuestas en vuelo)
const esperaConfirmCierre = new Map(); // diez dígitos -> { destinos, folio, telefono, nombre }
const aliasLidTel = new Map(); // lid:user ↔ tel:diez (mismo contacto WhatsApp)
const idsEnviadosPorBot = new Set();
const ultimoEnvioBot = new Map();
const timersInactividad = new Map();
let enviandoBot = 0;
let ultimoMsgCliente = null;

function digitosId(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function diezDeId(valor) {
    return digitosId(valor).slice(-10);
}

function normalizar(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .replace(/[\u00A0\u202F\u2007\u2009]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function serializado(valor) {
    if (!valor) return '';
    if (typeof valor === 'object') return String(valor._serialized || valor.id || '');
    return String(valor);
}

function esIdIgnorar(id) {
    return (
        !id ||
        id === 'status@broadcast' ||
        id.endsWith('@g.us') ||
        id.endsWith('@broadcast') ||
        id.endsWith('@newsletter')
    );
}

function lidBase(id) {
    return String(id || '')
        .split(':')[0]
        .replace(/@lid$/i, '')
        .replace(/@c\.us$/i, '')
        .replace(/@s\.whatsapp\.net$/i, '');
}

function recordarAliasChat(a, b) {
    const ids = [a, b].map((x) => String(x || '')).filter(Boolean);
    const lid = ids.find((x) => x.endsWith('@lid'));
    const pn = ids.find((x) => x.endsWith('@c.us') || x.endsWith('@s.whatsapp.net'));
    if (!lid || !pn) return;
    const user = lidBase(lid);
    const diez = diezDeId(pn);
    if (!user || diez.length !== 10) return;
    aliasLidTel.set(`lid:${user}`, diez);
    aliasLidTel.set(`tel:${diez}`, user);
}

function aliasesDe(id) {
    const out = new Set();
    const s = String(id || '');
    if (!s) return out;
    out.add(s);
    if (s.endsWith('@lid')) {
        const user = lidBase(s);
        if (user) out.add(`${user}@lid`);
        const diez = aliasLidTel.get(`lid:${user}`);
        if (diez) {
            out.add(`${diez}@c.us`);
            out.add(`521${diez}@c.us`);
            out.add(`52${diez}@c.us`);
        }
        return out;
    }
    const diez = diezDeId(s);
    if (diez.length === 10) {
        out.add(`${diez}@c.us`);
        out.add(`521${diez}@c.us`);
        out.add(`52${diez}@c.us`);
        const user = aliasLidTel.get(`tel:${diez}`);
        if (user) out.add(`${user}@lid`);
    }
    return out;
}

function yaTieneParLidTel(id) {
    const s = String(id || '');
    if (s.endsWith('@lid')) return Boolean(aliasLidTel.get(`lid:${lidBase(s)}`));
    const diez = diezDeId(s);
    return diez.length === 10 && Boolean(aliasLidTel.get(`tel:${diez}`));
}

function esIdPropio(id) {
    const s = String(id || '');
    if (!s) return true;
    if (notificaciones.esAdmin(s) || notificaciones.esAdminPrincipal(s)) return true;
    try {
        const wid = client.info?.wid;
        if (!wid) return false;
        if (String(wid._serialized) === s) return true;
        const user = String(wid.user || '');
        if (user && (s === `${user}@c.us` || s === `${user}@lid` || s === user)) return true;
        if (user && diezDeId(s) === diezDeId(user) && diezDeId(user).length === 10) return true;
        const lid = serializado(wid.lid);
        if (lid && (lid === s || lidBase(lid) === lidBase(s))) return true;
    } catch {
        return false;
    }
    return false;
}

function esMensajeHistorial(msg) {
    const ts = Number(msg.timestamp || msg._data?.t || 0);
    if (!ts) return false;
    const ms = ts > 1e12 ? ts : ts * 1000;
    return Date.now() - ms > 90 * 1000;
}

function esChatConmigoMismo(msg) {
    if (!msg?.fromMe) return false;
    const dest = chatId(msg);
    if (esIdPropio(dest) || notificaciones.esAdmin(dest) || notificaciones.esAdminPrincipal(dest)) {
        return true;
    }
    for (const id of idsDeEsteChat(msg)) {
        if (esIdPropio(id) || notificaciones.esAdmin(id) || notificaciones.esAdminPrincipal(id)) {
            return true;
        }
    }
    const from = String(msg.from || '');
    if (from && dest && (from === dest || diezDeId(from) === diezDeId(dest))) return true;
    return false;
}

function esIdCliente(id) {
    const s = String(id || '');
    if (esIdIgnorar(s) || esIdPropio(s)) return false;
    return s.endsWith('@c.us') || s.endsWith('@lid');
}

function idMensaje(msg) {
    return msg.id?._serialized || huellaMensaje(msg);
}

function huellaMensaje(msg) {
    const ts = msg.timestamp || msg._data?.t || '';
    return `${msg.fromMe ? 'me' : 'in'}|${msg.from || ''}|${ts}|${String(msg.body || '')}`;
}

function yaRespondido(msg) {
    const id = idMensaje(msg);
    const h = huellaMensaje(msg);
    return respondidos.has(id) || respondidos.has(h);
}

function marcarRespondido(msg) {
    respondidos.add(idMensaje(msg));
    respondidos.add(huellaMensaje(msg));
}

function chatId(msg) {
    if (msg.fromMe) {
        const candidatos = [msg.to, msg.id?.remote, msg._data?.to, msg._data?.id?.remote];
        for (const raw of candidatos) {
            const id = serializado(raw);
            if (esIdCliente(id)) return id;
        }
        return serializado(msg.to || msg.id?.remote || '');
    }
    return String(msg.from || msg.id?.remote || '');
}

function idsDeEsteChat(msg) {
    const ids = new Set();
    const d = msg._data || {};
    const candidatos = msg.fromMe
        ? [
              msg.to,
              msg.id?.remote,
              d.to,
              d.id?.remote,
              d.recipientLid,
              d.toLid,
              d.peerRecipientLid,
              d.recipientPn,
              d.peerRecipientPn,
              d.toPn
          ]
        : [
              msg.from,
              msg.id?.remote,
              d.from,
              d.senderLid,
              d.peerRecipientLid,
              d.senderPn,
              d.peerRecipientPn,
              d.fromPn
          ];
    for (const raw of candidatos) {
        const id = serializado(raw);
        if (esIdCliente(id)) ids.add(id);
    }
    const lids = [...ids].filter((x) => String(x).endsWith('@lid'));
    const tels = [...ids].filter((x) => String(x).endsWith('@c.us'));
    if (lids[0] && tels[0]) recordarAliasChat(lids[0], tels[0]);
    return ids;
}

function conTimeout(promesa, ms, fallback) {
    let done = false;
    return Promise.race([
        Promise.resolve(promesa).then((v) => {
            done = true;
            return v;
        }),
        new Promise((resolve) => {
            setTimeout(() => {
                if (!done) resolve(fallback);
            }, ms);
        })
    ]);
}

/** Resuelve @lid ↔ @c.us (mismo contacto). Nunca espera más de 300 ms. */
async function enriquecerIdsConTelefono(ids) {
    const set = ids instanceof Set ? ids : new Set(ids || []);
    for (const id of [...set]) {
        for (const alias of aliasesDe(id)) {
            if (esIdCliente(alias)) set.add(alias);
        }
    }
    const pendientes = [...set].filter(
        (id) =>
            (String(id).endsWith('@lid') || String(id).endsWith('@c.us')) &&
            !yaTieneParLidTel(id)
    );
    if (!pendientes.length || typeof client.getContactLidAndPhone !== 'function') {
        return set;
    }
    try {
        const pares = await conTimeout(client.getContactLidAndPhone(pendientes), 300, []);
        for (const p of pares || []) {
            const lid = serializado(p?.lid);
            const pn = serializado(p?.pn);
            if (lid) set.add(lid);
            if (pn) set.add(pn);
            if (lid && pn) recordarAliasChat(lid, pn);
        }
    } catch (err) {
        console.warn('No se pudo resolver LID→tel:', err.message || err);
    }
    return set;
}

function bumpGeneracion(id) {
    if (!id) return;
    generacionChat.set(id, (generacionChat.get(id) || 0) + 1);
}

function generacionDeIds(ids) {
    let g = 0;
    for (const id of ids) {
        g = Math.max(g, generacionChat.get(id) || 0);
        const diez = diezDeId(id);
        if (diez.length === 10) {
            g = Math.max(g, generacionChat.get(`diez:${diez}`) || 0);
        }
    }
    return g;
}

function estaPausado(id) {
    for (const alias of aliasesDe(id)) {
        if (pausaCtl.estaPausado(alias)) return true;
    }
    return pausaCtl.estaPausado(id);
}

function chatEstaPausado(msg) {
    for (const id of idsDeEsteChat(msg)) {
        if (estaPausado(id)) return true;
    }
    const fallback = chatId(msg);
    return estaPausado(fallback);
}

function algunIdPausado(ids) {
    for (const id of ids || []) {
        if (estaPausado(id)) return true;
    }
    return false;
}

function pendienteCierreDe(ids) {
    const buscados = new Set();
    for (const id of ids || []) {
        for (const alias of aliasesDe(id)) buscados.add(String(alias));
        const diez = diezDeId(id);
        if (diez.length === 10) buscados.add(diez);
    }
    for (const s of buscados) {
        if (esperaConfirmCierre.has(s)) {
            return { clave: s, data: esperaConfirmCierre.get(s) };
        }
    }
    for (const [clave, data] of esperaConfirmCierre.entries()) {
        for (const dest of data?.destinos || []) {
            if (buscados.has(String(dest))) return { clave, data };
        }
    }
    return null;
}

function claveTelefonoDeIds(ids) {
    let lid = null;
    for (const id of ids || []) {
        const s = String(id || '');
        if (s.endsWith('@c.us')) {
            const diez = diezDeId(s);
            if (diez.length === 10) return { clave: diez, preferido: s };
        } else if (s.endsWith('@lid') && !lid) {
            lid = s;
        }
    }
    if (lid) return { clave: lid, preferido: lid };
    const primero = [...(ids || [])][0];
    if (!primero) return null;
    const diez = diezDeId(primero);
    return { clave: diez.length === 10 ? diez : String(primero), preferido: String(primero) };
}

function mismoContacto(a, b) {
    const x = String(a || '');
    const y = String(b || '');
    if (!x || !y) return false;
    if (x === y) return true;
    if (x.endsWith('@lid') && y.endsWith('@lid')) return lidBase(x) === lidBase(y);
    const dx = diezDeId(x);
    const dy = diezDeId(y);
    if (dx.length === 10 && dy.length === 10) return dx === dy;
    return aliasesDe(x).has(y);
}

function destinosSoloEsteChat(msg, ids) {
    const dest = chatId(msg);
    const crudos = ids && ids.size ? ids : idsDeEsteChat(msg);
    const mismo = [...crudos].filter((id) => mismoContacto(id, dest) || mismoContacto(id, msg.to) || mismoContacto(id, msg.from));
    return destinosClienteReales(mismo.length ? mismo : dest ? [dest] : []);
}

function destinosClienteReales(ids) {
    const propios = idsPropiosBot();
    return pausaCtl.destinosPausables(ids, {
        skip(s) {
            if (!esIdCliente(s)) return true;
            if (propios.has(s) || esIdPropio(s)) return true;
            if (notificaciones.esAdmin(s) || notificaciones.esAdminPrincipal(s)) return true;
            const diez = diezDeId(s);
            return diez.length === 10 && notificaciones.esAdminPrincipal(diez);
        }
    });
}

function destinosDeFilaPausada(fila) {
    const dest = String(fila.id).startsWith('diez:')
        ? `${fila.telefono}@c.us`
        : fila.id;
    return [...aliasesDe(dest), dest, `${fila.telefono}@c.us`];
}

function reactivarFilasHangar(filas) {
    for (const fila of filas || []) {
        reanudarChats(destinosDeFilaPausada(fila));
    }
    return (filas || []).length;
}

function listarChatsPausados() {
    const vistos = new Set();
    const filas = [];
    for (const [id, on] of pausaPorChat.entries()) {
        if (!on) continue;
        const s = String(id);
        const clave = s.endsWith('@lid') ? s : diezDeId(s) || s;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        const pend = pendienteCierreDe([s]);
        filas.push({
            id: s,
            telefono: telefonoLegible(pend?.data?.telefono || s),
            nombre: pend?.data?.nombre || '—',
            folio: pend?.data?.folio ?? '—',
            esperaConfirm: Boolean(pend)
        });
    }
    for (const [diez, on] of pausaPorDiez.entries()) {
        if (!on) continue;
        if (vistos.has(diez)) continue;
        vistos.add(diez);
        const pend = pendienteCierreDe([diez]);
        filas.push({
            id: `diez:${diez}`,
            telefono: diez,
            nombre: pend?.data?.nombre || '—',
            folio: pend?.data?.folio ?? '—',
            esperaConfirm: Boolean(pend)
        });
    }
    return filas;
}

function quiereBotChats(t) {
    const s = fraseComando(t);
    return (
        s === 'botchats' ||
        s === 'bot chats' ||
        s === 'chats pausados' ||
        s === 'chats apagados' ||
        s === 'ver pausados' ||
        s === 'pausados'
    );
}

function quiereHealthBot(t) {
    const s = fraseComando(t);
    return (
        s === 'healthbot' ||
        s === 'heathbot' ||
        s === 'bothealth' ||
        s === 'health bot' ||
        s === 'estado bot'
    );
}

function textoHealthBot() {
    const resumen = db.resumenEstados();
    const tickets = db.resumenTickets();
    const chatsPausados = listarChatsPausados();
    const numero = client.info?.wid?.user || 'sin vincular';
    const metodo = usarCodigoEmparejamiento ? 'codigo' : (sesionExiste ? 'sesion guardada' : 'qr');
    return (
        `🩺 *Healthbot* — ${CLIENT_ID}\n\n` +
        `Línea: *${linea.label || CLIENT_ID}*\n` +
        `Número: *${numero}*\n` +
        `Perfil: *${linea.perfil || CLIENT_ID}*\n` +
        `Transporte: *${transport.transportActual()}*\n` +
        `Sesión local: *${sesionExiste ? 'detectada' : 'nueva'}*\n` +
        `Método de arranque: *${metodo}*\n` +
        `DB citas: *${db.tablaCitas()}*\n` +
        (usaTickets() ? `DB tickets: *${db.tablaTickets()}*\n\n` : '\n') +
        `Citas\n` +
        (menusBot.esBarberia()
            ? `• pendientes: ${resumen[db.ESTADO_CITAS.PENDIENTE] || 0}\n`
            : '') +
        `• agendadas: ${resumen[db.ESTADO_CITAS.AGENDADA] || 0}\n` +
        `• concluidas: ${resumen[db.ESTADO_CITAS.CONCLUIDA] || 0}\n` +
        `• canceladas: ${resumen[db.ESTADO_CITAS.CANCELADA] || 0}\n\n` +
        (usaTickets()
            ? `Tickets\n` +
              `• abiertos: ${tickets.abiertos || 0}\n` +
              `• cerrados: ${tickets.cerrados || 0}\n\n`
            : 'Tickets: *no aplica* (solo Ajustech)\n\n') +
        `Chats pausados: *${chatsPausados.length}*\n` +
        `Hora MX: *${getTime()}*`
    );
}

function textoBotChats() {
    const lista = listarChatsPausados();
    const pendientes = [...new Map(
        [...esperaConfirmCierre.values()].map((d) => [d.clave || d.telefono, d])
    ).values()];
    if (!lista.length && !pendientes.length) {
        return (
            '💬 *botchats* — ningún chat pausado.\n' +
            'El bot está activo en todos los chats.\n\n' +
            `Inactividad cliente: ${INACTIVIDAD_MS / 60000} min → pregunta si continúan.`
        );
    }
    const lineas = lista.map(
        (c, i) =>
            `${i + 1}. ⏸ *${c.telefono}* — ${c.nombre}\n` +
            `   Folio: ${c.folio} | confirm: ${c.esperaConfirm ? 'sí' : 'no'}\n` +
            `   id: ${c.id}`
    );
    const extra =
        pendientes.length && !lista.length
            ? pendientes.map(
                  (d) =>
                      `• espera confirm: *${d.telefono}* folio ${d.folio} (${d.nombre})`
              )
            : [];
    return (
        `💬 *botchats* — chats con bot apagado (${lista.length})\n\n` +
        (lineas.length ? lineas.join('\n\n') : extra.join('\n')) +
        `\n\nResponde: *SI cierro* | *NO solo reactivar* | *seguir*` +
        (lista.length > 1 ? `\nCon varios: *SI cierro folio X*` : '') +
        `\n\nInactividad: ${INACTIVIDAD_MS / 60000} min → ¿continuar?`
    );
}

function registrarEsperaCierre(data, ids) {
    const meta = claveTelefonoDeIds(ids);
    if (!meta) return null;
    data.clave = meta.clave;
    data.destinos = new Set([...(data.destinos || []), ...ids]);
    esperaConfirmCierre.set(meta.clave, data);
    for (const id of ids || []) {
        esperaConfirmCierre.set(String(id), data);
        const diez = diezDeId(id);
        if (diez.length === 10 && !String(id).endsWith('@lid')) {
            esperaConfirmCierre.set(diez, data);
        }
    }
    return meta.clave;
}

function borrarEsperaCierre(claveOData) {
    const data =
        typeof claveOData === 'object' && claveOData
            ? claveOData
            : esperaConfirmCierre.get(claveOData);
    if (!data) {
        if (typeof claveOData === 'string') esperaConfirmCierre.delete(claveOData);
        return;
    }
    for (const [k, v] of [...esperaConfirmCierre.entries()]) {
        if (v === data || k === data.clave) esperaConfirmCierre.delete(k);
    }
    for (const id of data.destinos || []) {
        esperaConfirmCierre.delete(String(id));
        const diez = diezDeId(id);
        if (diez.length === 10) esperaConfirmCierre.delete(diez);
    }
}

async function idsDeEsteMensaje(msg) {
    const ids = idsDeEsteChat(msg);
    const probar = [];
    try {
        const chat = await conTimeout(msg.getChat(), 250, null);
        if (chat?.id?._serialized) probar.push(chat.id._serialized);
    } catch {
        /* sin chat */
    }
    if (!probar.length) {
        for (const id of ids) probar.push(id);
        const fallback = serializado(msg.to || msg.id?.remote);
        if (esIdCliente(fallback)) probar.push(fallback);
    }
    for (const raw of probar) {
        const sid = serializado(raw);
        if (esIdCliente(sid)) ids.add(sid);
    }
    return ids;
}

function esChatPrivado(msg) {
    if (msg.isStatus) return false;
    const id = chatId(msg);
    if (!id || id === 'status@broadcast') return false;
    if (
        id.endsWith('@g.us') ||
        id.endsWith('@broadcast') ||
        id.endsWith('@newsletter')
    ) {
        return false;
    }
    if (msg.author) return false;
    return id.endsWith('@c.us') || id.endsWith('@lid');
}

function esGrupo(msg) {
    if (!msg || msg.isStatus) return false;
    const id = String(msg.from || '');
    return id.endsWith('@g.us');
}

function idsPropiosBot() {
    const set = new Set();
    try {
        const wid = client.info?.wid;
        if (!wid) return set;
        const ser = String(wid._serialized || '');
        const user = String(wid.user || '');
        if (ser) set.add(ser);
        if (user) {
            set.add(user);
            set.add(`${user}@c.us`);
            set.add(`${user}@lid`);
        }
        const lid = serializado(wid.lid);
        if (lid) {
            set.add(lid);
            const base = lidBase(lid);
            if (base) {
                set.add(base);
                set.add(`${base}@lid`);
            }
        }
    } catch {
        /* sin sesión */
    }
    return set;
}

function textoSinMenciones(body) {
    return String(body || '')
        .replace(/@\d{10,15}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** En grupos solo responde si lo mencionan (@). */
async function botFueMencionado(msg) {
    if (!msg) return false;
    const propios = idsPropiosBot();
    if (!propios.size) return false;

    const mencionados = msg.mentionedIds || msg._data?.mentionedJidList || [];
    for (const raw of mencionados) {
        const s = serializado(raw);
        const user = digitosId(s);
        if (propios.has(s)) return true;
        for (const p of propios) {
            if (user && digitosId(p).slice(-10) === user.slice(-10) && user.length >= 10) {
                return true;
            }
            if (s && p && s === p) return true;
        }
    }

    try {
        if (typeof msg.getMentions === 'function') {
            const mentions = await msg.getMentions();
            for (const c of mentions || []) {
                const sid = serializado(c?.id?._serialized || c?.id);
                if (propios.has(sid)) return true;
                const u = digitosId(sid).slice(-10);
                for (const p of propios) {
                    if (u.length === 10 && digitosId(p).slice(-10) === u) return true;
                }
            }
        }
    } catch {
        /* ignore */
    }

    const body = String(msg.body || '');
    for (const p of propios) {
        const u = digitosId(p);
        if (u.length >= 10 && body.includes(`@${u}`)) return true;
        if (u.length >= 10 && body.includes(`@${u.slice(-10)}`)) return true;
    }

    // Nombre del bot en texto (opcional): @ajustech / chatbot
    const t = normalizar(body);
    if (t.includes('@ajustech') || t.startsWith('ajustech ') || t.includes(' @ajustech')) {
        return true;
    }

    return false;
}

function esOpcion(t, numero) {
    const n = String(numero);
    return t === n || t.startsWith(n + '.') || t.startsWith(n + ')') || t.startsWith(n + ' ');
}

function mensajeEstadoHorarioActual() {
    if (typeof conversacion.mensajeEstadoHorarioActual === 'function') {
        return conversacion.mensajeEstadoHorarioActual();
    }
    return mensajeEstadoHorario();
}

function conEstadoHorario(texto) {
    return `${mensajeEstadoHorarioActual()}\n\n${texto}`;
}

function esConfirmacionContinuar(t) {
    return menusBot.esAfirmacion(t);
}

// --- Tiempo de espera: si no escriben, pregunta y cierra ---
function cancelarInactividad(from) {
    const timer = timersInactividad.get(from);
    if (timer) {
        clearTimeout(timer);
        timersInactividad.delete(from);
    }
}

function msInactividadCliente() {
    return menusBot.esTaller() ? 5 * 60 * 1000 : INACTIVIDAD_MS;
}

function esMediaCliente(msg) {
    if (!msg) return false;
    if (msg.hasMedia) return true;
    const t = String(msg.type || '').toLowerCase();
    return t === 'image' || t === 'sticker' || t === 'video' || t === 'document';
}

function programarInactividad(from, ms) {
    if (menusBot.esTaller()) return;
    if (!from || estaPausado(from)) return;
    if (String(from).endsWith('@g.us')) return;
    cancelarInactividad(from);
    const wait = ms == null ? msInactividadCliente() : ms;
    const timer = setTimeout(() => {
        timersInactividad.delete(from);
        manejarInactividad(from).catch((err) => {
            console.error('Error al cerrar chat por inactividad:', err.message);
        });
    }, wait);
    timersInactividad.set(from, timer);
}

async function manejarInactividad(from) {
    if (!from || estaPausado(from)) return;
    if (menusBot.esTaller()) return;
    if (esperaCierre.has(from)) {
        esperaCierre.delete(from);
        romperCiclo(from);
        await enviar(from, mensajeCierreSilencio());
        console.log(`Chat cerrado por inactividad: ${from}`);
        return;
    }
    romperCiclo(from);
    esperaCierre.add(from);
    await enviar(from, mensajeCierre());
    programarInactividad(from, CIERRE_ESPERA_MS);
    console.log(`Pregunta de cierre por inactividad: ${from}`);
}

function textoMenu() {
    if (menusBot.esTaller() || menusBot.esBarberia()) return MENU;
    return conEstadoHorario(MENU);
}

function textoNoEntendiHangar() {
    return 'Lo siento, no entendí bien tu petición. Si gustas, escribe *menú* para ver nuestras opciones.';
}

async function avisarNoEntendiHangar(from, id) {
    respondidos.add(id);
    console.log(`hangar66: no entendí, sin menú ${from}`);
    const ok = await enviar(from, textoNoEntendiHangar());
    if (!ok) respondidos.delete(id);
}

function textoContinuarCiclo() {
    return '✨ Claro, seguimos.\n\n' + textoMenu();
}

function extraerCalificacion(t) {
    const m = String(t || '').match(/\b([1-5])\b/);
    if (m) return Number(m[1]);
    if (t === 'uno' || t.includes('pesimo') || t.includes('muy mal')) return 1;
    if (t === 'dos' || t === 'malo' || t === 'mal') return 2;
    if (t === 'tres' || t === 'regular' || t === 'mas o menos') return 3;
    if (t === 'cuatro' || t === 'bien' || t === 'bueno') return 4;
    if (t === 'cinco' || t.includes('excelente') || t.includes('muy bien')) return 5;
    return null;
}

function textoEncuestaCerrada(n) {
    return (
        `✨ Gracias. Calificó el servicio con *${n}/5*.\n\n` + MENSAJE_TICKET_CERRADO
    );
}

function iniciarEncuesta(from) {
    romperCiclo(from);
    esperaEncuesta.add(from);
    return RESPUESTAS.encuesta;
}

function esCierreFlujoCitas(respuesta) {
    const t = String(respuesta || '');
    return (
        t.includes('Cita agendada') ||
        t.includes('Solicitud registrada') ||
        t.includes('Cita confirmada') ||
        t.includes('Cita reagendada') ||
        t.includes('Cita cancelada') ||
        t.includes('Cita agregada') ||
        t.includes('No se guardó la cita') ||
        t.includes('No se canceló')
    );
}

function debePreguntarTicket(from, respuesta) {
    if (!usaTickets()) return false;
    if (!from || !respuesta) return false;
    if (estaPausado(from)) return false;
    if (esCierreFlujoCitas(respuesta)) return false;
    if (citas.tieneSesion(from) || citas.tieneSesionAdmin(from) || asesor.tieneSesion(from) || clientesbot.tieneSesion(from) || pagos.tieneSesion(from)) return false;
    if (esperaAsesor.has(from) || esperaCitaCotizacion.has(from)) return false;
    if (esperaGracias.has(from) || esperaCierre.has(from) || esperaEncuesta.has(from)) {
        return false;
    }
    if (respuesta === RESPUESTAS.limitado) return false;
    if (respuesta === RESPUESTAS.cotizacion) return false;
    if (
        respuesta === RESPUESTAS.graciasAclarar ||
        respuesta === RESPUESTAS.satisfaccion ||
        respuesta === RESPUESTAS.encuesta
    ) {
        return false;
    }
    if (
        respuesta === MENSAJE_CIERRE_TICKET ||
        respuesta === MENSAJE_CIERRE_CHAT ||
        respuesta === MENSAJE_CIERRE_NO ||
        respuesta === MENSAJE_SATISFECHO ||
        respuesta === MENSAJE_TICKET_CERRADO ||
        (typeof respuesta === 'string' && respuesta.includes('Calificó el servicio'))
    ) {
        return false;
    }
    if (respuesta.includes('cerramos el ticket') || respuesta.includes('¿En qué puedo ayudarte?')) {
        return false;
    }
    return true;
}

function conPreguntaTicket(from, respuesta) {
    if (!debePreguntarTicket(from, respuesta)) return respuesta;
    esperaCierre.add(from);
    return `${respuesta}\n\n${MENSAJE_TICKET}`;
}

// --- Gracias: ¿era para terminar o para continuar? ---
function esAgradecimiento(t) {
    return (
        t === 'gracias' ||
        t === 'grax' ||
        t === 'thanks' ||
        t === 'thank you' ||
        t === 'thx' ||
        t.includes('gracias') ||
        t.includes('thank you')
    );
}

function restoTrasGracias(t) {
    return String(t || '')
        .replace(/muchas gracias/g, ' ')
        .replace(/mil gracias/g, ' ')
        .replace(/thank you/g, ' ')
        .replace(/gracias/g, ' ')
        .replace(/grax/g, ' ')
        .replace(/thanks/g, ' ')
        .replace(/thx/g, ' ')
        .replace(/[,.!:;¿?]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function esCierrePorGracias(t) {
    return (
        t.includes('eso es todo') ||
        t.includes('era todo') ||
        t.includes('ya es todo') ||
        t.includes('fue todo') ||
        t.includes('nada mas') ||
        t.includes('ya esta') ||
        t.includes('ya quedo') ||
        t.includes('adios') ||
        t.includes('hasta luego') ||
        t.includes('hasta pronto') ||
        t === 'bye' ||
        /(^|\s)bye(\s|$)/.test(t)
    );
}

function esIntentoContinuar(t) {
    return (
        esConfirmacionContinuar(t) ||
        t === 'continuar' ||
        t === 'seguir' ||
        t.includes('continuar') ||
        t.includes('seguir') ||
        t.includes('algo mas') ||
        t.includes('otra cosa') ||
        t.includes('otra tarea')
    );
}

function esIntentoTerminar(t) {
    return (
        menusBot.esNegacion(t) ||
        t === 'terminar' ||
        t === 'cerrar' ||
        t.includes('cerrar') ||
        t.includes('ticket') ||
        t === 'adios' ||
        t === 'nada' ||
        t === 'era todo' ||
        esCierrePorGracias(t)
    );
}

function fraseLibre(t) {
    return normalizar(t)
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function esSaludoInicio(t) {
    if (esComandoPausar(t) || esComandoPausar(fraseLibre(t))) return false;
    const s = fraseLibre(t);
    if (!s) return false;
    if (
        s === 'hola' ||
        s.startsWith('hola ') ||
        s.includes('menu') ||
        s === 'hi' ||
        s === 'hello' ||
        s === 'hey' ||
        s === 'ola' ||
        s === 'inicio' ||
        s === 'buenas' ||
        s === 'que tal' ||
        s.startsWith('que tal ') ||
        s === 'que onda' ||
        s.startsWith('que onda ')
    ) {
        return true;
    }
    return (
        s.includes('buenas tardes') ||
        s.includes('buenas noches') ||
        s.includes('buenos dias') ||
        s.includes('buen dia') ||
        s.startsWith('buenas ') ||
        s.startsWith('buenos ') ||
        s.startsWith('buen dia') ||
        s.startsWith('buen ')
    );
}

function esSalir(t) {
    return t === 'salir' || t === 'exit' || t === 'salir menu';
}

function romperCiclo(from) {
    const ids = [from, ...aliasesDe(from)];
    citas.cerrarSesion(from, ids);
    for (const id of ids) {
        asesor.cerrarSesion(id);
        citas.cerrarSesionAdmin(id);
        clientesbot.cerrarSesion(id);
        pagos.cerrarSesion(id);
        esperaAsesor.delete(id);
        esperaCitaCotizacion.delete(id);
        esperaCitaSalon.delete(id);
        esperaCierre.delete(id);
        esperaGracias.delete(id);
        esperaEncuesta.delete(id);
    }
}

function fraseComando(t) {
    return String(t || '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function esComandoPausar(t) {
    const s = fraseComando(t);
    return s === 'hola que tal' || s.startsWith('hola que tal ');
}

function esComandoReanudar(t) {
    const s = fraseComando(t);
    return (
        s === 'quedo pendiente de mi parte es todo' ||
        s === 'cerrar ticket' ||
        s === 'cierro ticket'
    );
}

function esConfirmSiCierro(t) {
    const s = fraseComando(t);
    return (
        s === 'si cierro' ||
        s === 'cierro' ||
        s.startsWith('si cierro ') ||
        /^cierro( el)? ticket/.test(s)
    );
}

function esConfirmSoloReactivar(t) {
    const s = fraseComando(t);
    if (
        s === 'no solo reactivar' ||
        s === 'solo reactivar' ||
        s === 'reactivar' ||
        s === 'no cierro' ||
        s.startsWith('reactivar ') ||
        s.startsWith('no solo reactivar ') ||
        s.startsWith('solo reactivar ')
    ) {
        return true;
    }
    if (!menusBot.esTaller()) return false;
    return (
        s === 'activar' ||
        s === 'on' ||
        s === 'encender' ||
        s === 'enciende' ||
        s === 'prender' ||
        s === 'prende' ||
        s === 'bot on'
    );
}

function esConfirmSeguirAtendiendo(t) {
    const s = fraseComando(t);
    return (
        s === 'seguir' ||
        s === 'sigo' ||
        s === 'sigo atendiendo' ||
        s.startsWith('seguir ') ||
        s.startsWith('sigo ')
    );
}

function telefonoLegible(id) {
    const s = String(id || '');
    if (s.endsWith('@lid')) return s;
    const d = digitosId(id);
    if (d.length >= 10) return d.slice(-10);
    return s.replace(/@c\.us$/i, '') || '—';
}

function fueEnvioDelBot(msg) {
    if (!msg.fromMe) return false;
    const id = idMensaje(msg);
    if (id && idsEnviadosPorBot.has(id)) return true;
    const body = String(msg.body || '');
    if (!body) return enviandoBot > 0;
    if (body.includes('Bot apagado en este chat')) return true;
    const ahora = Date.now();
    for (const u of ultimoEnvioBot.values()) {
        if (!u || ahora - u.t > 20000) continue;
        if (u.body === body) return true;
        if (u.body && u.body.length > 40 && body.startsWith(u.body.slice(0, 40))) return true;
    }
    return enviandoBot > 0 && body.length > 50;
}

function quiereComandoEstilistaBot2(texto) {
    if (!menusBot.esBarberia()) return false;
    const login = citas.loginEstilista;
    if (!login) return false;
    return Boolean(
        login.quiereLogin(texto) ||
            login.quiereLogout(texto) ||
            login.quiereMenuEstilista(texto) ||
            login.quiereMenuBarberia(texto) ||
            login.quiereMisCitasEstilista(texto) ||
            citas.quiereChance(texto) ||
            (typeof citas.quierePausaComida === 'function' && citas.quierePausaComida(texto)) ||
            citas.quiereConfirmarCitaEstilista(texto) ||
            citas.quiereRechazarCitaEstilista(texto) ||
            citas.quiereDisponibilidad(texto) ||
            require('./barber20/functionBarber20').quiereResumenVentas(texto)
    );
}

function quiereCancelarOperador(texto) {
    return Boolean(
        citas.quiereCancelarCitaAdmin(texto) || citas.quiereCancelarBarbero(texto)
    );
}

function esComandoDuenioRapido(texto, msg) {
    if (!texto) return false;
    if (CLIENT_ID === 'bot1' && checkbots.debeInterceptar(texto)) return true;
    if (lineasAdmin.esComandoLineas(texto)) return true;
    if (comandosAdmin.quiereVerComandos(texto)) return true;
    if (
        citas.quiereAgendaAdmin(texto) ||
        citas.quiereAgendaSemanaAdmin(texto) ||
        citas.quiereAgendaMesAdmin(texto) ||
        citas.quiereCitasConcluidas(texto) ||
        citas.quiereAgregarCitaAdmin(texto) ||
        citas.quiereHorariosDisponibles(texto) ||
        citas.quierePendientes(texto)
    ) {
        return true;
    }
    if (typeof tickets.quiereTickets === 'function' && tickets.quiereTickets(texto)) return true;
    if (typeof ticketsAdmin.quiereCerrarTickets === 'function' && ticketsAdmin.quiereCerrarTickets(texto)) {
        return true;
    }
    if (quiereHealthBot(texto) || quiereBotChats(texto)) return true;
    if (menusBot.quiereVerComandosBot(texto)) return true;
    if (quiereComandoEstilistaBot2(texto)) return true;
    if (esConfirmSoloReactivar(texto) || esConfirmSiCierro(texto) || esConfirmSeguirAtendiendo(texto)) {
        return true;
    }
    if (esComandoPausar(texto) || esComandoReanudar(texto)) return true;
    if (exclusivos.quiereVerExclusivos(texto) || exclusivos.quiereAgregarExclusivo(texto) || exclusivos.quiereQuitarExclusivo(texto)) {
        return true;
    }
    if (clientesbot.quiereVerClientes(texto) || clientesbot.quiereRegistrarCliente(texto)) return true;
    if (esComandoBoletin(texto) || esComandoVerLista(texto) || esComandoAgregarLista(texto) || esComandoQuitarLista(texto)) {
        return true;
    }
    if (msg && citas.sesionCancelarBarberoDe(idsChatActual(msg))) return true;
    return false;
}

function esOperadorMsg(msg, idsExtra) {
    if (!msg) return false;
    if (msg.fromMe) return true;
    const ids = [msg.from, chatId(msg), ...(idsExtra || [])];
    return ids.some(
        (id) =>
            phones.esDuenioLineaActual(id) ||
            notificaciones.esAdminLinea(id) ||
            notificaciones.esAdminPrincipal(id) ||
            notificaciones.esEstilistaBarbero(id)
    );
}

function idsOperadorLinea(msg, idsExtra) {
    return [
        destRespuestaLinea(msg),
        msg.from,
        chatId(msg),
        ...phones.jidsDuenioLinea(),
        ...(idsExtra || [])
    ].filter(Boolean);
}

function idsChatActual(msg, idsExtra) {
    return [msg.from, chatId(msg), destRespuestaLinea(msg), ...(idsExtra || [])].filter(Boolean);
}

function puedeUsarChance(msg, idsExtra) {
    if (!menusBot.esBarberia() || !citas.quiereChance) return false;
    if (msg.fromMe) return true;
    if (
        phones.esDuenioLineaActual(msg.from) ||
        notificaciones.esAdminLinea(msg.from) ||
        notificaciones.esEstilistaBarbero(msg.from)
    ) {
        return true;
    }
    const login = citas.loginEstilista;
    if (!login) return false;
    return idsChatActual(msg, idsExtra).some((id) => {
        const ses = login.sesionDe(id);
        return Boolean(ses && ses.menu === 'barberia');
    });
}

function puedeCancelarOperador(msg, idsExtra) {
    if (msg.fromMe) return true;
    if (notificaciones.esAdminLinea(msg.from) || notificaciones.esAdminPrincipal(msg.from)) {
        return true;
    }
    if (phones.esDuenioLineaActual(msg.from)) return true;
    return menusBot.esBarberia() && puedeUsarChance(msg, idsExtra);
}

function idEstilistaDelMsg(msg) {
    if (msg.fromMe || phones.esDuenioLineaActual(msg.from)) {
        return phones.jidsDuenioLinea()[0] || msg.from;
    }
    return msg.from;
}

async function responderComandosLinea(msg, texto, idsExtra) {
    const id = idMensaje(msg);
    const idsOp = idsOperadorLinea(msg, idsExtra);
    const destEst = destRespuestaLinea(msg);
    const quienEst = idEstilistaDelMsg(msg);
    if (menusBot.esBarberia() && citas.loginEstilista) {
        const login = citas.loginEstilista;
        const flagsEst = { fromMe: Boolean(msg.fromMe) };
        if (typeof login.asegurarSesionPorTelefono === 'function') {
            login.asegurarSesionPorTelefono(quienEst, flagsEst);
        }
        if (login.quiereLogin(texto) || login.quiereLogout(texto)) {
            respondidos.add(id);
            const outLog = login.quiereLogin(texto)
                ? login.login(quienEst, msg.body, flagsEst)
                : login.logout(quienEst, idsOp);
            console.log(`Login estilista ${msg.fromMe ? 'alex(fromMe)' : quienEst} → ${destEst}`);
            const okLog = await enviarAChatLinea(msg, outLog, idsExtra);
            if (!okLog) respondidos.delete(id);
            return true;
        }
    }
    if (puedeCancelarOperador(msg, idsExtra) && citas.quiereCancelarCitaAdmin(texto)) {
        respondidos.add(id);
        const destCa = destRespuestaLinea(msg);
        console.log(`Cancelar cita prioridad → ${destCa}`);
        const okCa = await enviarAChatLinea(msg, citas.manejarCancelarCitaAdmin(msg.body), idsExtra);
        if (!okCa) respondidos.delete(id);
        return true;
    }
    if (puedeCancelarOperador(msg, idsExtra) && citas.quiereCancelarBarbero(texto)) {
        respondidos.add(id);
        const destCb = destRespuestaLinea(msg);
        console.log(`Cancelar cita (barbero) prioridad → ${destCb}`);
        const okCb = await enviarAChatLinea(
            msg,
            citas.iniciarCancelarBarberoAdmin(destCb, idsChatActual(msg, idsExtra)),
            idsExtra
        );
        if (!okCb) respondidos.delete(id);
        return true;
    }
    if (puedeCancelarOperador(msg, idsExtra)) {
        const outCb = citas.manejarCancelarBarberoSiHaySesion(idsChatActual(msg, idsExtra), msg.body);
        if (outCb) {
            respondidos.add(id);
            console.log(`Cancelar cita (sigue) → ${destRespuestaLinea(msg)}`);
            const okSeg = await enviarAChatLinea(msg, outCb, idsExtra);
            if (!okSeg) respondidos.delete(id);
            return true;
        }
    }
    if (menusBot.esBarberia() && citas.quiereChance(texto) && puedeUsarChance(msg, idsExtra)) {
        respondidos.add(id);
        const ids = idsOperadorLinea(msg, idsExtra);
        const destCh = destRespuestaLinea(msg);
        console.log(`Chance prioridad → ${destCh}`);
        const outCh = citas.manejarChanceRapido(destCh, msg.body, ids);
        const okCh = await enviarAChatLinea(msg, outCh, idsExtra);
        if (!okCh) respondidos.delete(id);
        return true;
    }
    if (menusBot.quiereVerComandosBot(texto)) {
        respondidos.add(id);
        const destCmd = destRespuestaLinea(msg);
        console.log(`Comandos de esta línea → ${destCmd}`);
        const okCmdBot = await enviarAChatLinea(msg, menusBot.textoComandosBot(), idsExtra);
        if (!okCmdBot) respondidos.delete(id);
        return true;
    }
    const outEst = respuestaEstilistaBot2(quienEst, texto, msg.body, {
        duenio: Boolean(msg.fromMe || phones.esDuenioLineaActual(msg.from)),
        fromMe: Boolean(msg.fromMe),
        ids: msg.fromMe ? phones.jidsDuenioLinea() : [quienEst]
    });
    if (outEst) {
        respondidos.add(id);
        console.log(`Estilista → ${destEst}`);
        const okEst = await enviarAChatLinea(msg, outEst, idsExtra);
        if (!okEst) respondidos.delete(id);
        return true;
    }
    return false;
}

function pausarChat(id, motivo) {
    if (!esIdCliente(id)) return false;
    cancelarInactividad(id);
    for (const alias of aliasesDe(id)) cancelarInactividad(alias);
    romperCiclo(id);
    const ya = estaPausado(id);
    pausaCtl.pausar(id, motivo);
    for (const alias of aliasesDe(id)) {
        if (alias !== String(id)) pausaCtl.pausar(alias, motivo);
    }
    const raw = String(id);
    const diez = diezDeId(id);
    if (!raw.endsWith('@lid') && diez.length === 10) {
        bumpGeneracion(`diez:${diez}`);
    }
    bumpGeneracion(id);
    return true;
}

function pausarChats(ids, motivo) {
    const list = [...new Set([...(ids || [])].filter(Boolean))];
    let ok = false;
    let nueva = false;
    let principal = '';
    for (const id of list) {
        const ya = estaPausado(id);
        if (pausarChat(id, motivo)) {
            ok = true;
            if (!ya) nueva = true;
            if (!principal || String(id).endsWith('@lid')) principal = id;
        }
    }
    if (ok) {
        const grupo = [];
        for (const id of list) {
            grupo.push(id, ...aliasesDe(id));
        }
        if (typeof pausaCtl.unirGrupo === 'function') pausaCtl.unirGrupo(grupo);
        console.log(
            `${nueva ? 'Pausa ON' : 'Pausa'} 10 min (${motivo}): ${principal || list[0]}`
        );
    }
    return ok;
}

/** Pausa lid + teléfono resuelto (mismo contacto). */
async function pausarChatsEnriquecidos(ids, motivo) {
    const all = await enriquecerIdsConTelefono(new Set(ids || []));
    return pausarChats(all, motivo);
}

function reanudarChat(id) {
    if (!esIdCliente(id) && diezDeId(id).length !== 10) return false;
    const esLid = String(id).endsWith('@lid');
    const diez = esLid ? '' : diezDeId(id);
    const estaba = pausaCtl.reanudar(id);
    for (const alias of aliasesDe(id)) {
        if (alias !== String(id)) pausaCtl.reanudar(alias);
    }
    if (diez.length === 10) borrarEsperaCierre(diez);
    borrarEsperaCierre(String(id));
    bumpGeneracion(id);
    if (diez.length === 10) bumpGeneracion(`diez:${diez}`);
    if (estaba) console.log(`Pausa OFF: ${id}`);
    return estaba;
}

function reanudarChats(ids) {
    let ok = false;
    for (const id of ids) {
        if (reanudarChat(id)) ok = true;
    }
    return ok;
}

async function pedirConfirmacionCierreTicket(destinos) {
    const lista = [...destinosClienteReales(destinos)];
    if (!lista.length) return false;
    const meta = claveTelefonoDeIds(lista);
    const dest =
        [...lista].find((x) => String(x).endsWith('@c.us')) || meta?.preferido || lista[0];
    let sol = null;
    if (usaTickets()) {
        sol =
            db.ultimaSolicitudPorTelefono(dest) ||
            [...lista].map((x) => db.ultimaSolicitudPorTelefono(x)).find(Boolean);
        if (sol && sol.estado !== db.ESTADO_TICKETS.ABIERTO) sol = null;
    }
    const folio = sol?.folio ?? sol?.id ?? '—';
    const telefono = telefonoLegible(sol?.telefono || dest);
    const nombre = sol?.name || sol?.nombre || '—';
    const ya = pendienteCierreDe(lista);
    if (ya) {
        console.log(`Confirmación de cierre ya pendiente: ${telefono} folio=${ya.data.folio}`);
        return true;
    }
    registrarEsperaCierre(
        {
            destinos: new Set(lista),
            folio,
            telefono,
            nombre,
            preguntadoEn: Date.now()
        },
        lista
    );
    const pregunta = usaTickets() && sol
        ? (
            `⏸ Bot apagado en este chat.\n\n` +
            `🎫 Ticket ya abierto: folio *${folio}* | *${nombre}*\n` +
            `WhatsApp: *${telefono}*\n\n` +
            `¿Cierro este ticket?\n` +
            `• *SI cierro* — cierra el ticket y reactiva el bot\n` +
            `• *NO solo reactivar* — reactiva el bot sin cerrar\n` +
            `• *seguir* — sigo atendiendo (bot sigue apagado)\n`
        )
        : menusBot.esTaller()
          ? (
                `⏸ Bot callado en *${telefono}*.\n` +
                'Escribe *reactivar* (también *activar* o *on*).'
            )
          : (
            `⏸ Bot apagado en este chat.\n\n` +
            `WhatsApp: *${telefono}*\n` +
            `No se abrió ticket (solo se pausó este chat).\n\n` +
            `• *reactivar* — enciende el bot otra vez\n` +
            `• *seguir* — sigues atendiendo (bot sigue apagado)`
        );
    console.log(pregunta.replace(/\*/g, ''));
    const reporte = notificaciones.destino() || notificaciones.chatAdmin();
    if (reporte) {
        await enviar(reporte, pregunta, { forzar: true });
    }
    return true;
}

/** Pausa un chat de cliente y avisa al admin (una sola vez) para cerrar/reactivar. */
async function pausarYAvisarAdmin(destinos, motivo) {
    const enriched = await enriquecerIdsConTelefono(new Set(destinos || []));
    const clientes = destinosClienteReales(enriched);
    if (!clientes.size) {
        console.log(`Pausa omitida (sin chat cliente @c.us): ${[...(destinos || [])].join(',')}`);
        return false;
    }
    const yaPausado = algunIdPausado(clientes);
    const yaPendiente = Boolean(pendienteCierreDe(clientes));
    await pausarChatsEnriquecidos(clientes, motivo);
    if (yaPausado || yaPendiente) {
        if (!yaPausado) console.log(`Pausa nueva con confirmación ya pendiente (${motivo})`);
        return true;
    }
    await pedirConfirmacionCierreTicket(clientes);
    return true;
}

async function resolverConfirmacionCierre(texto, destinos) {
    let pend = pendienteCierreDe(destinos);
    if (!pend && (!destinos || ![...destinos].length) && esperaConfirmCierre.size === 1) {
        const data = [...esperaConfirmCierre.values()][0];
        pend = { clave: data.clave, data };
    }
    if (!pend) return false;
    const { data } = pend;
    const ids = data.destinos?.size ? data.destinos : destinos;

    if (esConfirmSeguirAtendiendo(texto)) {
        borrarEsperaCierre(data);
        const reporte = notificaciones.destino() || notificaciones.chatAdmin();
        if (reporte) {
            await enviar(
                reporte,
                `👌 Seguimos. Bot sigue *apagado* en ${data.telefono} (folio ${data.folio}).\n` +
                    'Cuando termines: *quedo pendiente de mi parte es todo*',
                { forzar: true }
            );
        }
        console.log(`Admin sigue atendiendo (pausa): folio ${data.folio}`);
        return true;
    }

    if (esConfirmSoloReactivar(texto)) {
        borrarEsperaCierre(data);
        reanudarChats(ids);
        const dest = [...ids].find((x) => String(x).endsWith('@c.us')) || [...ids][0];
        await enviar(
            dest,
            '✨ El chatbot volvió a estar activo. Escribe *menú* si necesitas algo más.',
            { forzar: true }
        );
        const reporte = notificaciones.destino() || notificaciones.chatAdmin();
        if (reporte) {
            await enviar(
                reporte,
                `▶️ Bot *reactivado* en ${data.telefono} (folio ${data.folio}). Ticket sigue abierto.`,
                { forzar: true }
            );
        }
        console.log(`Reactivado sin cerrar ticket folio=${data.folio}`);
        return true;
    }

    if (esConfirmSiCierro(texto)) {
        borrarEsperaCierre(data);
        reanudarChats(ids);
        const dest = [...ids].find((x) => String(x).endsWith('@c.us')) || [...ids][0];
        if (!usaTickets()) {
            await enviar(
                dest,
                '✨ El chatbot volvió a estar activo. Escribe *menú* si necesitas algo más.',
                { forzar: true }
            );
            const reporte = notificaciones.destino();
            if (reporte) {
                await enviar(
                    reporte,
                    `▶️ Bot *reactivado* en ${data.telefono}. Esta línea no usa tickets.`,
                    { forzar: true }
                );
            }
            return true;
        }
        let cerrado = null;
        if (data.folio != null && data.folio !== '—') {
            const r = db.cerrarTicket(data.folio);
            if (r.ok) cerrado = r.ticket;
        }
        if (!cerrado) {
            const r2 = db.cerrarTicketsAbiertosPorTelefono(dest);
            if (r2.ok && r2.cerrados?.length) cerrado = r2.cerrados[0];
        }
        const folioFinal = cerrado?.folio ?? data.folio;
        const nombreFinal = cerrado?.name || cerrado?.nombre || data.nombre;
        const estadoFinal = cerrado?.estado || db.ESTADO_TICKETS.CERRADO;
        await enviar(dest, MENSAJE_TICKET_CERRADO, { forzar: true });
        const reporte = notificaciones.destino();
        if (reporte) {
            await enviar(
                reporte,
                `✅ Ticket cerrado en DB.\n` +
                    `Folio: *${folioFinal}*\n` +
                    `Name: *${nombreFinal}*\n` +
                    `Estado: *${estadoFinal}*\n` +
                    `Número: ${data.telefono}`,
                { forzar: true }
            );
        }
        console.log(
            `Ticket cerrado folio=${folioFinal} name=${nombreFinal} estado=${estadoFinal} tel=${data.telefono}`
        );
        return true;
    }

    return false;
}

async function intentarConfirmarCierreAdmin(texto, destinosMsg) {
    if (
        !esperaConfirmCierre.size ||
        !(
            esConfirmSiCierro(texto) ||
            esConfirmSoloReactivar(texto) ||
            esConfirmSeguirAtendiendo(texto) ||
            /folio\s*\d+/.test(texto)
        )
    ) {
        return false;
    }
    let destinos = destinosMsg && destinosMsg.size ? destinosMsg : null;
    const folioMatch = String(texto || '').match(/folio\s*(\d+)/);
    if (folioMatch) {
        for (const data of esperaConfirmCierre.values()) {
            if (String(data.folio) === folioMatch[1]) {
                destinos = data.destinos;
                break;
            }
        }
    } else if (!destinos || !pendienteCierreDe(destinos)) {
        if (esperaConfirmCierre.size === 1) {
            destinos = [...esperaConfirmCierre.values()][0].destinos;
        } else if (destinosMsg && pendienteCierreDe(destinosMsg)) {
            destinos = destinosMsg;
        } else if (menusBot.esTaller() && esConfirmSoloReactivar(texto)) {
            for (const data of esperaConfirmCierre.values()) {
                reanudarChats(data.destinos);
            }
            esperaConfirmCierre.clear();
            reactivarFilasHangar(listarChatsPausados());
            const reporte = notificaciones.destino() || notificaciones.chatAdmin();
            if (reporte) {
                await enviar(reporte, '▶️ Bot *reactivado*.', { forzar: true });
            }
            console.log('Hangar66: reactivar todos (confirm)');
            return true;
        } else {
            const folios = [...new Set([...esperaConfirmCierre.values()].map((d) => d.folio))].join(
                ', '
            );
            const reporte = notificaciones.destino() || notificaciones.chatAdmin();
            if (reporte) {
                await enviar(
                    reporte,
                    `Hay varios chats apagados. Escribe *SI cierro folio X*, *reactivar folio X* o *seguir folio X*.\nFolios: ${folios}`,
                    { forzar: true }
                );
            }
            return true;
        }
    }
    return destinos ? resolverConfirmacionCierre(texto, destinos) : false;
}

function ctxConversacion() {
    return {
        normalizar,
        esOpcion,
        conEstadoHorario,
        MENU,
        RESPUESTAS,
        buscarProducto,
        textoProducto
    };
}

function elegirRespuesta(texto) {
    return conversacion.elegirRespuesta(texto, ctxConversacion());
}

/** Contesta en el chat donde escribieron. El dueño de la línea (alta) no se manda a Ajustech. */
function destinoComandosLinea(msg) {
    if (msg.fromMe) {
        const dest = chatId(msg);
        if (dest && !esIdIgnorar(dest)) return dest;
        if (phones.esDuenioLineaActual(msg.from) || esIdPropio(msg.from)) {
            return msg.from;
        }
        return dest || msg.from;
    }
    return msg.from;
}

/** bot1 sigue avisando a Ajustech. bot2…bot8 contestan en el chat del dueño de ESA línea. */
function destRespuestaLinea(msg) {
    if (CLIENT_ID === 'bot1') {
        return notificaciones.destino() || destinoComandosLinea(msg);
    }
    return destinoComandosLinea(msg);
}

function recordarDuenioSiAplica(ids) {
    const list = [...(ids || [])].filter(Boolean);
    if (!phones.esDuenioDeIds(list)) return false;
    for (const id of list) notificaciones.registrarIdAdmin(id);
    return true;
}

async function enviarAChatLinea(msg, texto, idsExtra) {
    const chat = destRespuestaLinea(msg);
    const ids = [chat, msg.from, ...(idsExtra || [])];
    const esDuenio = phones.esDuenioDeIds(ids) || recordarDuenioSiAplica(ids);
    const destinos = [];
    if (esDuenio || (msg.fromMe && CLIENT_ID !== 'bot1')) {
        destinos.push(...phones.jidsDuenioLinea());
    }
    if (chat && !String(chat).includes('@lid')) destinos.unshift(chat);
    else if (chat) destinos.push(chat);
    const seen = new Set();
    for (const d of destinos) {
        if (!d || seen.has(d) || esIdIgnorar(d)) continue;
        seen.add(d);
        const ok = await enviar(d, texto, { forzar: true });
        if (ok) {
            console.log(`Respuesta de esta línea → ${d}`);
            return true;
        }
    }
    return false;
}

function listaIds(ids) {
    if (!ids) return [];
    if (Array.isArray(ids)) return ids;
    if (typeof ids[Symbol.iterator] === 'function' && typeof ids !== 'string') {
        return [...ids];
    }
    return [ids];
}

function respuestaEstilistaBot2(from, texto, textoOriginal, opts = {}) {
    if (!menusBot.esBarberia()) return null;
    const login = citas.loginEstilista;
    if (!login) return null;
    const ids = listaIds(opts.ids);
    if (typeof login.asegurarSesionPorTelefono === 'function') {
        login.asegurarSesionPorTelefono(from, { fromMe: Boolean(opts.fromMe) });
    }
    if (citas.tieneSesionAdmin(from, ids)) {
        return citas.manejarAdmin(from, textoOriginal, ids);
    }
    if (login.quiereLogin(texto)) return login.login(from, textoOriginal, { fromMe: Boolean(opts.fromMe) });
    const ses = login.sesionDe(from) || login.sesionDe(String(from).replace(/\D/g, '').slice(-10));
    const operador = Boolean(opts.duenio || ses);
    if (!operador) return null;
    if (login.quiereLogout(texto)) return login.logout(from, ids);
    {
        const outNum = citas.manejarMenuNumeroAdmin(from, textoOriginal, ids);
        if (outNum) return outNum;
    }
    {
        const barber = require('./barber20/functionBarber20');
        if (barber.quiereResumenVentas(texto)) return barber.resumenventas();
    }
    if (login.quiereMenuEstilista(texto)) return login.textoMenuEstilista(login.sesionDe(from));
    if (login.quiereMenuBarberia(texto)) {
        if (!login.sesionDe(from)) return login.textoMenuEstilista(null);
        return login.textoMenuBarberiaServicios();
    }
    if (login.quiereMisCitasEstilista(texto)) {
        if (login.sesionDe(from)) return citas.textoMisCitasEstilista(from);
        if (opts.duenio) return login.textoMenuEstilista(null);
        return null;
    }
    if (citas.quiereChance(texto)) {
        return citas.manejarChanceRapido(from, textoOriginal, ids);
    }
    if (typeof citas.quierePausaComida === 'function' && citas.quierePausaComida(texto)) {
        return citas.manejarPausaComida(from, textoOriginal);
    }
    if (citas.quiereConfirmarCitaEstilista(texto)) {
        return citas.manejarConfirmarCitaEstilista(textoOriginal, from);
    }
    if (citas.quiereRechazarCitaEstilista(texto)) {
        return citas.manejarRechazarCitaEstilista(textoOriginal);
    }
    if (citas.quiereDisponibilidad(texto) && login.sesionDe(from)) {
        return citas.textoDisponibilidadAdmin(texto);
    }
    return null;
}

async function enviar(destino, texto, opts = {}) {
    if (Array.isArray(texto)) {
        let ok = false;
        for (const parte of texto) {
            if (parte && (await enviar(destino, parte, opts))) ok = true;
        }
        return ok;
    }
    if (texto && typeof texto === 'object' && Array.isArray(texto.mensajes)) {
        return enviar(destino, texto.mensajes, opts);
    }
    // forzar = permite enviar a exclusivos; respetarPausa = aún así calla si admin silenció el chat
    const ignoraPausa = Boolean(opts.forzar) && !opts.respetarPausa;
    if (!ignoraPausa && estaPausado(destino)) {
        console.log(`Envío bloqueado (chat pausado por admin): ${destino}`);
        return false;
    }
    if (!opts.forzar && exclusivos.esExclusivo(destino)) {
        console.log(`Envío negocio bloqueado (exclusivo): ${destino}`);
        return false;
    }
    enviandoBot += 1;
    ultimoEnvioBot.set(destino, { body: texto, t: Date.now() });
    try {
        let sent;
        const origen = ultimoMsgCliente;
        if (origen && !origen.fromMe) {
            try {
                const ids = idsDeEsteChat(origen);
                if (ids.has(destino) || origen.from === destino || mismoContacto(origen.from, destino)) {
                    const chat = await origen.getChat();
                    if (chat) {
                        if (!ignoraPausa && estaPausado(chat.id?._serialized)) {
                            console.log(
                                `Envío bloqueado (chat pausado): ${chat.id?._serialized}`
                            );
                            return false;
                        }
                        sent = await chat.sendMessage(texto);
                    }
                }
            } catch (_) {
                sent = null;
            }
        }
        if (!sent) sent = await client.sendMessage(destino, texto);
        const sid = sent?.id?._serialized;
        if (sid) idsEnviadosPorBot.add(sid);
        const remoto = serializado(sent?.to || sent?.id?.remote);
        if (remoto) ultimoEnvioBot.set(remoto, { body: texto, t: Date.now() });
        console.log('Respuesta enviada.');
        return true;
    } catch (err) {
        console.error('No se pudo responder:', err.message);
        return false;
    } finally {
        setTimeout(() => {
            enviandoBot = Math.max(0, enviandoBot - 1);
        }, 1500);
    }
}

function puedeEnviarA(destino, opts = {}) {
    const ignoraPausa = Boolean(opts.forzar) && !opts.respetarPausa;
    if (!ignoraPausa && estaPausado(destino)) return false;
    if (!opts.forzar && exclusivos.esExclusivo(destino)) return false;
    return true;
}

async function enviarImagen(destino, ruta, caption, opts = {}) {
    if (!ruta || !fs.existsSync(ruta) || !puedeEnviarA(destino, opts)) return false;
    enviandoBot += 1;
    ultimoEnvioBot.set(destino, { body: caption || '', t: Date.now() });
    try {
        let sent;
        if (transport.usaBaileys()) {
            sent = await client.sendMessage(destino, {
                image: fs.readFileSync(ruta),
                caption: caption || undefined
            });
        } else {
            const { MessageMedia } = require('whatsapp-web.js');
            sent = await client.sendMessage(destino, MessageMedia.fromFilePath(ruta), {
                caption: caption || undefined
            });
        }
        const sid = sent?.id?._serialized;
        if (sid) idsEnviadosPorBot.add(sid);
        console.log('Imagen enviada:', path.basename(ruta));
        return true;
    } catch (err) {
        console.error('No se pudo enviar imagen:', err.message);
        return false;
    } finally {
        setTimeout(() => {
            enviandoBot = Math.max(0, enviandoBot - 1);
        }, 1500);
    }
}

function esMenuPrincipal(texto) {
    const menu = String(MENU || '');
    return Boolean(menu && String(texto || '').includes(menu));
}

/** Menú de texto y, si hay foto en media/botN, la imagen después. */
async function enviarMenuPrincipal(destino, texto, opts = {}) {
    const ok = await enviar(destino, texto, opts);
    if (!ok) return false;
    const img = mediaBot.rutaBienvenida();
    if (img) await enviarImagen(destino, img, '', opts);
    return true;
}

function esComandoBoletin(t) {
    return t === 'enviar info' || t === 'boletin';
}

function esComandoAgregarLista(t) {
    return t === 'agregar info' || t === 'agregar lista';
}

function esComandoQuitarLista(t) {
    return t === 'quitar info' || t === 'quitar lista';
}

function esComandoVerLista(t) {
    return t === 'ver lista' || t === 'lista info' || t === 'ver info';
}

async function destinatariosBoletin() {
    return listaInfo.idsParaEnvio(client);
}

async function enviarBoletin() {
    const destinos = await destinatariosBoletin();
    if (!destinos.length) {
        return { total: 0, ok: 0 };
    }
    let ok = 0;
    for (const id of destinos) {
        const sent = await enviar(id, BOLETIN);
        if (sent) ok += 1;
        await new Promise((r) => setTimeout(r, 700));
    }
    return { total: destinos.length, ok };
}

async function mandarBoletinAdmin(reporteA) {
    const reporte = reporteA || notificaciones.destino();
    const destinos = await destinatariosBoletin();
    if (!destinos.length) {
        const vacia = listaInfo.textoLista();
        if (reporte) await enviar(reporte, vacia);
        return false;
    }
    if (reporte) {
        await enviar(reporte, `✨ Enviando boletín a ${destinos.length} contacto(s) de la lista…`);
    }
    try {
        const r = await enviarBoletin();
        const resumen = `✨ Boletín enviado: ${r.ok} de ${r.total} de la lista.`;
        console.log(resumen);
        if (reporte) await enviar(reporte, resumen);
        return true;
    } catch (err) {
        console.error('Boletín:', err.message);
        if (reporte) await enviar(reporte, 'No se pudo enviar el boletín.');
        return false;
    }
}

async function enviarAlAdmin(texto) {
    const destinos = [
        notificaciones.chatAdmin(),
        notificaciones.destino()
    ].filter(Boolean);
    const vistos = new Set();
    for (const d of destinos) {
        if (vistos.has(d)) continue;
        vistos.add(d);
        const ok = await enviar(d, texto, { forzar: true });
        if (ok) {
            console.log('Mensaje al chat admin:', d);
            return true;
        }
    }
    return notificaciones.avisar(texto);
}

async function manejarDarAltasAdmin(texto, _destino, id) {
    respondidos.add(id);
    const propio = client.info?.wid?.user || '';
    if (
        !notificaciones.esAdminPrincipal(propio) &&
        !notificaciones.esAdminPrincipal(_destino)
    ) {
        await enviarAlAdmin('Solo el admin principal puede gestionar altas.');
        return;
    }
    const paso = checkbots.tomarPaso(texto);
    if (paso.tipo === 'ninguno') {
        respondidos.delete(id);
        return;
    }
    if (paso.tipo === 'apagar') {
        const out = await checkbots.apagarProcesosAlta(paso.id);
        const ok = await enviarAlAdmin(out);
        if (!ok) respondidos.delete(id);
        return;
    }
    if (paso.tipo === 'pregunta' || paso.tipo === 'texto') {
        const ok = await enviarAlAdmin(paso.texto);
        if (!ok) respondidos.delete(id);
        return;
    }
    if (paso.tipo === 'generar') {
        const ok1 = await enviarAlAdmin(
            `✨ Número *${paso.pairPhone}* recibido.\n` +
                `Generando código de *${paso.id}*… te lo mando a este chat.\n\n` +
                'Tarda ~30–90 s. Si se renueva (~3 min), te llega el nuevo solo.\n' +
                `Cancelar: *apagar altas ${paso.id}*`
        );
        if (!ok1) respondidos.delete(id);
        void checkbots
            .generarConNumero(paso.id, paso.pairPhone, paso.label)
            .then(async (out) => {
                const ok2 = await enviarAlAdmin(out);
                const info = checkbots.leerCodigos()[paso.id];
                if (ok2 && info?.code) checkbots.marcarEnviado(paso.id, info.code);
            })
            .catch((err) =>
                enviarAlAdmin(`⚠️ No se pudo generar el código de *${paso.id}*.\n${err.message}`)
            );
    }
}

function encolarResponder(msg) {
    if (msg.fromMe && fueEnvioDelBot(msg)) return Promise.resolve();
    const texto = normalizar(msg.body);
    if (esComandoDuenioRapido(texto, msg)) {
        return responder(msg).catch((err) => {
            console.error('Comando rapido:', err.message || err);
        });
    }
    const clave = msg.fromMe
        ? `me:${serializado(msg.to || msg.id?.remote || msg.from)}`
        : `in:${String(msg.from || '')}`;
    const prev = colaResponder.get(clave) || Promise.resolve();
    const next = conTimeout(prev, 1200, null).then(
        () => responder(msg),
        () => responder(msg)
    );
    colaResponder.set(clave, next.catch(() => {}));
    return next;
}


async function responder(msg) {
    if (yaRespondido(msg)) return;

    if (!msg.fromMe && menusBot.esBarberia() && esChatPrivado(msg)) {
        const idsChat = idsDeEsteChat(msg);
        const lidChat = [...idsChat].find((x) => String(x).endsWith('@lid'));
        const telChat = [...idsChat].find((x) => String(x).endsWith('@c.us'));
        if (lidChat && telChat) {
            require('./barber20/logins_barberos').recordarLid(lidChat, telChat);
        }
    }

    let texto = normalizar(msg.body);
    if (!texto && !(menusBot.esTaller() && !msg.fromMe && esMediaCliente(msg))) return;

    if (yaRespondido(msg)) return;
    marcarRespondido(msg);
    const id = idMensaje(msg);

    if (!msg.fromMe) ultimoMsgCliente = msg;

    if (msg.fromMe) {
        if (fueEnvioDelBot(msg)) return;
        if (esMensajeHistorial(msg)) {
            console.log(`fromMe histórico, no pausa: ${chatId(msg) || msg.from}`);
            return;
        }
        notificaciones.registrarIdAdmin(msg.from);

        const destinosClienteFromMe = esChatConmigoMismo(msg)
            ? new Set()
            : destinosSoloEsteChat(msg, await idsDeEsteMensaje(msg));

        if (esComandoPausar(texto) || esComandoReanudar(texto)) {
            respondidos.add(id);
            if (esChatConmigoMismo(msg)) {
                console.log('hola que tal: chat propio, no se pausa ni se abre ticket');
                return;
            }
            const destinos = destinosClienteFromMe.size
                ? destinosClienteFromMe
                : destinosClienteReales(await idsDeEsteMensaje(msg));
            if (!destinos.size) {
                console.log(
                    `hola que tal: no es este chat (from=${msg.from} to=${msg.to} remote=${msg.id?.remote})`
                );
                return;
            }
            if (esComandoReanudar(texto)) {
                await pausarChatsEnriquecidos(destinos, 'cerrar ticket (espera confirm)');
                await pedirConfirmacionCierreTicket(destinos);
                return;
            }
            await pausarYAvisarAdmin(destinos, 'hola que tal');
            await new Promise((r) => setTimeout(r, 400));
            await pausarChatsEnriquecidos(destinos, 'hola que tal (lock)');
            console.log(`Pausa SOLO este chat (hola que tal): ${[...destinos].join(',')}`);
            return;
        }

        if (destinosClienteFromMe.size) {
            await pausarChatsEnriquecidos(destinosClienteFromMe, 'admin escribe (lock)');
            console.log(
                `Admin en chat → bot silenciado: ${[...destinosClienteFromMe].join(',')}`
            );
            return;
        }

        if (CLIENT_ID === 'bot1' && checkbots.debeInterceptar(texto)) {
            console.log('Admin principal: dar altas (fromMe)', texto);
            await manejarDarAltasAdmin(texto, notificaciones.chatAdmin(), id);
            return;
        }
        if (lineasAdmin.esComandoLineas(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                console.log('Comando bots denegado: no es admin principal', propio, msg.from);
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver o cambiar bots activos/inactivos.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: comando líneas (fromMe)', texto);
            const respuestaLineas = await lineasAdmin.manejarComando(texto);
            const okL = await enviar(
                destRespuestaLinea(msg),
                respuestaLineas || 'No se pudo procesar el comando de líneas.',
                { forzar: true }
            );
            if (!okL) respondidos.delete(id);
            return;
        }
        if (quiereHealthBot(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            console.log('Admin: health bot (fromMe)');
            const okHb = await enviar(
                destRespuestaLinea(msg),
                textoHealthBot(),
                { forzar: true }
            );
            if (!okHb) respondidos.delete(id);
            return;
        }
        if (quiereBotChats(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            console.log('Admin: botchats (fromMe)');
            const okBc = await enviar(
                destRespuestaLinea(msg),
                textoBotChats(),
                { forzar: true }
            );
            if (!okBc) respondidos.delete(id);
            return;
        }
        if (comandosAdmin.quiereVerComandos(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (
                !menusBot.esTaller() &&
                !notificaciones.esAdminPrincipal(propio) &&
                !notificaciones.esAdminPrincipal(msg.from)
            ) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver los comandos.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: ver comandos (fromMe)');
            const okCmd = await enviar(
                destRespuestaLinea(msg),
                comandosAdmin.checkComandos(propio || msg.from),
                { forzar: true }
            );
            if (!okCmd) respondidos.delete(id);
            return;
        }
        if (
            citas.quiereAgendaAdmin(texto) ||
            citas.quiereAgendaSemanaAdmin(texto) ||
            citas.quiereAgendaMesAdmin(texto)
        ) {
            respondidos.add(id);
            const outAgenda = citas.quiereAgendaSemanaAdmin(texto)
                ? citas.textoAgendaSemanaAdmin()
                : citas.quiereAgendaMesAdmin(texto)
                  ? citas.textoAgendaMesAdmin()
                  : citas.textoAgendaAdmin();
            console.log('Admin pidió agenda (fromMe)', texto);
            const okAgenda = await enviar(destRespuestaLinea(msg), outAgenda, { forzar: true });
            if (!okAgenda) respondidos.delete(id);
            return;
        }

        if (await responderComandosLinea(msg, texto)) return;

        if (idsEnviadosPorBot.has(id) || fueEnvioDelBot(msg)) return;
        const dest = chatId(msg);
        const destinosMsg = esChatConmigoMismo(msg)
            ? new Set()
            : destinosSoloEsteChat(msg, await idsDeEsteMensaje(msg));

        if (esConfirmSoloReactivar(texto) && destinosMsg.size && !pendienteCierreDe(destinosMsg)) {
            respondidos.add(id);
            reanudarChats(destinosMsg);
            const okR = await enviar(
                destRespuestaLinea(msg) || dest,
                `▶️ Bot *reactivado* en este chat. Ya vuelve a contestar.`,
                { forzar: true }
            );
            if (!okR) respondidos.delete(id);
            console.log(`Reactivar directo: ${[...destinosMsg].join(',')}`);
            return;
        }

        // Confirmación SI cierro / reactivar / seguir (también desde chat admin)
        if (await intentarConfirmarCierreAdmin(texto, destinosMsg)) {
            respondidos.add(id);
            return;
        }

        const claveCitaAdmin = [msg.from, dest, notificaciones.destino()].find(
            (x) => x && citas.tieneSesionAdmin(x)
        );
        if (claveCitaAdmin) {
            respondidos.add(id);
            const out = citas.manejarAdmin(claveCitaAdmin, msg.body);
            if (out) {
                const okC = await enviar(destRespuestaLinea(msg), out, {
                    forzar: true
                });
                if (!okC) respondidos.delete(id);
            }
            return;
        }

        if (
            citas.tieneEsperaLlegada() &&
            (notificaciones.esAdmin(dest) ||
                notificaciones.esAdminLinea(msg.from) ||
                notificaciones.esAdminLinea(dest))
        ) {
            const outL = citas.manejarConfirmLlegadaAdmin(texto);
            if (outL) {
                respondidos.add(id);
                const okLleg = await enviar(destRespuestaLinea(msg), outL, {
                    forzar: true
                });
                if (!okLleg) respondidos.delete(id);
                return;
            }
        }

        const clavePago = [msg.from, dest, notificaciones.destino()].find(
            (x) => x && pagos.tieneSesion(x)
        );
        if (clavePago) {
            respondidos.add(id);
            const out = pagos.manejar(clavePago, msg.body);
            if (out) {
                const okP = await enviar(destRespuestaLinea(msg), out, { forzar: true });
                if (!okP) respondidos.delete(id);
            }
            return;
        }

        const claveCliente = [msg.from, dest, notificaciones.destino()].find(
            (x) => x && clientesbot.tieneSesion(x)
        );
        if (claveCliente) {
            respondidos.add(id);
            const out = clientesbot.manejar(claveCliente, msg.body);
            if (out) {
                const okCl = await enviar(destRespuestaLinea(msg), out, {
                    forzar: true
                });
                if (!okCl) respondidos.delete(id);
            }
            return;
        }

        if (comandosAdmin.quiereVerComandos(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (
                !menusBot.esTaller() &&
                !notificaciones.esAdminPrincipal(propio) &&
                !notificaciones.esAdminPrincipal(msg.from)
            ) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver los comandos.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: ver comandos (fromMe)');
            const okCmd = await enviar(
                destRespuestaLinea(msg),
                comandosAdmin.checkComandos(propio || msg.from),
                { forzar: true }
            );
            if (!okCmd) respondidos.delete(id);
            return;
        }

        if (quiereBotChats(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            console.log('Admin: botchats (fromMe)');
            const okBc = await enviar(
                destRespuestaLinea(msg),
                textoBotChats(),
                { forzar: true }
            );
            if (!okBc) respondidos.delete(id);
            return;
        }

        if (quiereHealthBot(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            const okHb = await enviar(
                destRespuestaLinea(msg),
                textoHealthBot(),
                { forzar: true }
            );
            if (!okHb) respondidos.delete(id);
            return;
        }

        if (clientesbot.quiereRegistrarCliente(texto)) {
            respondidos.add(id);
            const chatSesion = msg.from;
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    chatSesion,
                    'Solo el admin principal puede registrar clientes.',
                    { forzar: true }
                );
                return;
            }
            const okC = await enviar(
                chatSesion,
                clientesbot.iniciarRegistroAdmin(chatSesion),
                { forzar: true }
            );
            if (!okC) respondidos.delete(id);
            return;
        }

        if (clientesbot.quiereVerClientes(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver clientes.',
                    { forzar: true }
                );
                return;
            }
            const okC = await enviar(
                destRespuestaLinea(msg),
                clientesbot.textoListaAdmin(),
                { forzar: true }
            );
            if (!okC) respondidos.delete(id);
            return;
        }

        if (!menusBot.esBarberia() && (pagos.quiereVerPagos(texto) || pagos.quiereRegistrarPagos(texto))) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver o registrar pagos.',
                    { forzar: true }
                );
                return;
            }
            const destPago = destRespuestaLinea(msg);
            if (pagos.quiereRegistrarPagos(texto)) {
                const okP = await enviar(destPago, pagos.iniciar(destPago), { forzar: true });
                if (!okP) respondidos.delete(id);
                return;
            }
            const okP = await enviar(destPago, pagos.textoListaPagos(), { forzar: true });
            if (!okP) respondidos.delete(id);
            return;
        }

        if (tickets.quiereTickets(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver tickets abiertos/cerrados.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: tickets (fromMe)');
            const okT = await enviar(
                destRespuestaLinea(msg),
                tickets.checkTickets(propio || msg.from),
                { forzar: true }
            );
            if (!okT) respondidos.delete(id);
            return;
        }

        if (ticketsAdmin.quiereCerrarTickets(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede cerrar tickets.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: cerrar tickets (fromMe)', texto);
            const okC = await enviar(
                destRespuestaLinea(msg),
                ticketsAdmin.manejarCerrarTickets(propio || msg.from, texto),
                { forzar: true }
            );
            if (!okC) respondidos.delete(id);
            return;
        }

        if (citas.quiereAgendaSemanaAdmin(texto)) {
            respondidos.add(id);
            console.log('Admin pidió citas semana (fromMe)');
            const okAgenda = await enviar(
                destRespuestaLinea(msg),
                citas.textoAgendaSemanaAdmin(),
                { forzar: true }
            );
            if (!okAgenda) respondidos.delete(id);
            return;
        }

        if (citas.quiereAgendaMesAdmin(texto)) {
            respondidos.add(id);
            console.log('Admin pidió citas mes (fromMe)');
            const okAgenda = await enviar(
                destRespuestaLinea(msg),
                citas.textoAgendaMesAdmin(),
                { forzar: true }
            );
            if (!okAgenda) respondidos.delete(id);
            return;
        }

        if (citas.quiereAgendaAdmin(texto)) {
            respondidos.add(id);
            console.log('Admin pidió la agenda (fromMe)');
            const okAgenda = await enviar(
                destRespuestaLinea(msg),
                citas.textoAgendaAdmin(),
                { forzar: true }
            );
            if (!okAgenda) respondidos.delete(id);
            return;
        }

        if (citas.quiereHorariosDisponibles(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            console.log('Admin: horarios disponibles (fromMe)', texto);
            const okH = await enviar(
                destRespuestaLinea(msg),
                citas.textoHorariosDisponibles(texto),
                { forzar: true }
            );
            if (!okH) respondidos.delete(id);
            return;
        }

        if (citas.quiereAgregarCitaAdmin(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo un admin puede agregar citas manuales.',
                    { forzar: true }
                );
                return;
            }
            const destCita = destRespuestaLinea(msg);
            console.log('Admin: agregar cita manual (fromMe)');
            const okA = await enviar(
                destCita,
                citas.iniciarAgregarCitaAdmin(destCita, idsOperadorLinea(msg)),
                { forzar: true }
            );
            if (!okA) respondidos.delete(id);
            return;
        }

        if (citas.quiereDisponibilidad(texto)) {
            respondidos.add(id);
            const okD = await enviar(
                destRespuestaLinea(msg),
                citas.textoDisponibilidadAdmin(texto),
                { forzar: true }
            );
            if (!okD) respondidos.delete(id);
            return;
        }
        if (citas.quierePendientes(texto)) {
            respondidos.add(id);
            const okP = await enviar(
                destRespuestaLinea(msg),
                citas.textoPendientesAdmin(),
                { forzar: true }
            );
            if (!okP) respondidos.delete(id);
            return;
        }
        if (citas.quiereConfirmarCitaEstilista(texto)) {
            respondidos.add(id);
            const okCf = await enviar(
                destRespuestaLinea(msg),
                citas.manejarConfirmarCitaEstilista(texto),
                { forzar: true }
            );
            if (!okCf) respondidos.delete(id);
            return;
        }
        if (citas.quiereRechazarCitaEstilista(texto)) {
            respondidos.add(id);
            const okRj = await enviar(
                destRespuestaLinea(msg),
                citas.manejarRechazarCitaEstilista(texto),
                { forzar: true }
            );
            if (!okRj) respondidos.delete(id);
            return;
        }

        if (citas.quiereChance(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo un admin puede usar el flujo *chance*.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin: chance (fromMe)', texto);
            const okCh = await enviar(
                destRespuestaLinea(msg),
                citas.manejarChanceRapido(
                    destRespuestaLinea(msg),
                    msg.body,
                    idsOperadorLinea(msg)
                ),
                { forzar: true }
            );
            if (!okCh) respondidos.delete(id);
            return;
        }

        if (citas.quiereCancelarBarbero(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            const puedeOperarBarberia =
                menusBot.esBarberia() && (msg.fromMe || notificaciones.esAdmin(msg.from));
            if (!notificaciones.esAdmin(propio) && !puedeOperarBarberia) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo el operador de barbería puede iniciar esa cancelación.',
                    { forzar: true }
                );
                return;
            }
            const okCb = await enviar(
                destRespuestaLinea(msg),
                citas.iniciarCancelarBarberoAdmin(destRespuestaLinea(msg)),
                { forzar: true }
            );
            if (!okCb) respondidos.delete(id);
            return;
        }

        if (citas.quiereCancelarCitaAdmin(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                await enviar(
                    destRespuestaLinea(msg),
                    'Solo un admin puede cancelar citas por folio.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin: cancelar cita (fromMe)', texto);
            const okCa = await enviar(
                destRespuestaLinea(msg),
                citas.manejarCancelarCitaAdmin(texto),
                { forzar: true }
            );
            if (!okCa) respondidos.delete(id);
            return;
        }

        if (citas.quiereCitasConcluidas(texto)) {
            respondidos.add(id);
            console.log('Admin pidió citas concluidas (fromMe)');
            const okCon = await enviar(
                destRespuestaLinea(msg),
                citas.textoCitasConcluidas(),
                { forzar: true }
            );
            if (!okCon) respondidos.delete(id);
            return;
        }

        if (esComandoBoletin(texto)) {
            respondidos.add(id);
            console.log('Admin: enviar info (boletín)');
            await mandarBoletinAdmin(destRespuestaLinea(msg));
            return;
        }
        if (esComandoVerLista(texto)) {
            respondidos.add(id);
            await enviar(destRespuestaLinea(msg), listaInfo.textoLista(), {
                forzar: true
            });
            return;
        }
        if (esComandoAgregarLista(texto)) {
            respondidos.add(id);
            const reporte = destRespuestaLinea(msg);
            if (!dest || notificaciones.esAdmin(dest)) {
                await enviar(reporte, 'Abre el chat del contacto y escribe *agregar info*.', {
                    forzar: true
                });
                return;
            }
            const r = listaInfo.agregar(dest);
            await enviar(
                reporte,
                r.ok ? `✨ Agregado a la lista de boletín. Total: ${r.total}` : `✨ ${r.error}`,
                { forzar: true }
            );
            return;
        }
        if (esComandoQuitarLista(texto)) {
            respondidos.add(id);
            const reporte = destRespuestaLinea(msg);
            if (!dest || notificaciones.esAdmin(dest)) {
                await enviar(reporte, 'Abre el chat del contacto y escribe *quitar info*.', {
                    forzar: true
                });
                return;
            }
            const r = listaInfo.quitar(dest);
            await enviar(
                reporte,
                r.ok ? `✨ Quitado de la lista. Total: ${r.total}` : `✨ ${r.error}`,
                { forzar: true }
            );
            return;
        }

        if (exclusivos.quiereVerExclusivos(texto)) {
            respondidos.add(id);
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            await enviar(destRespuestaLinea(msg), exclusivos.textoLista(), {
                forzar: true
            });
            return;
        }
        if (exclusivos.quiereAgregarExclusivo(texto)) {
            respondidos.add(id);
            const reporte = destRespuestaLinea(msg);
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            const numCmd = exclusivos.extraerNumeroDeComando(texto);
            const target = numCmd || dest;
            if (!target || (!numCmd && notificaciones.esAdmin(dest))) {
                await enviar(
                    reporte,
                    'Abre el chat del contacto y escribe *agregar exclusivo*, o *exclusivo 5512345678*.',
                    { forzar: true }
                );
                return;
            }
            const r = exclusivos.agregar(target);
            await enviar(
                reporte,
                r.ok
                    ? `🚫 Exclusivo agregado (sin menú negocio). Total: ${r.total}`
                    : `🚫 ${r.error}`,
                { forzar: true }
            );
            return;
        }
        if (exclusivos.quiereQuitarExclusivo(texto)) {
            respondidos.add(id);
            const reporte = destRespuestaLinea(msg);
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            const numCmd = exclusivos.extraerNumeroDeComando(texto);
            const target = numCmd || dest;
            if (!target || (!numCmd && notificaciones.esAdmin(dest))) {
                await enviar(
                    reporte,
                    'Abre el chat y escribe *quitar exclusivo*, o *quitar exclusivo 5512345678*.',
                    { forzar: true }
                );
                return;
            }
            const r = exclusivos.quitar(target);
            await enviar(
                reporte,
                r.ok
                    ? `✨ Quitado de exclusivos (ya puede usar el bot). Total: ${r.total}`
                    : `✨ ${r.error}`,
                { forzar: true }
            );
            return;
        }

        // Tú escribes en el chat del cliente = el bot se calla SOLO ahí. No contesta.
        if (esChatConmigoMismo(msg)) {
            console.log(`Pausa omitida (chat propio / admin): ${dest || msg.from}`);
            return;
        }
        if (destinosMsg.size) {
            await pausarChatsEnriquecidos(destinosMsg, 'admin escribe (lock)');
            console.log(`Admin en chat → bot silenciado: ${[...destinosMsg].join(',')}`);
        }
        return;
    }

    // Privado siempre; grupos SOLO si mencionan al bot
    const enGrupo = esGrupo(msg);
    if (enGrupo) {
        if (!(await botFueMencionado(msg))) {
            return;
        }
        texto = normalizar(textoSinMenciones(msg.body));
        console.log(`Grupo con mención: ${msg.from} autor=${msg.author || '—'}`);
        if (!texto) {
            respondidos.add(id);
            if (chatEstaPausado(msg)) {
                console.log(`Silencio (grupo pausado): ${msg.from}`);
                return;
            }
            await enviar(
                msg.from,
                '✨ ¿En qué te ayudo?\nEscribe *menú* o el número de la opción.',
                { respetarPausa: true }
            );
            return;
        }
    } else if (!esChatPrivado(msg)) {
        return;
    }

    if (esOperadorMsg(msg) || esComandoDuenioRapido(texto, msg)) {
        if (CLIENT_ID === 'bot1' && checkbots.debeInterceptar(texto) && esOperadorMsg(msg)) {
            console.log('Admin principal: dar altas', texto);
            await manejarDarAltasAdmin(texto, destRespuestaLinea(msg), id);
            return;
        }
        if (lineasAdmin.esComandoLineas(texto) && esOperadorMsg(msg)) {
            respondidos.add(id);
            if (!notificaciones.esAdminPrincipal(msg.from) && !msg.fromMe) {
                const okDen = await enviar(
                    destRespuestaLinea(msg),
                    'Solo el admin principal puede ver o cambiar bots activos/inactivos.',
                    { forzar: true }
                );
                if (!okDen) respondidos.delete(id);
                return;
            }
            console.log('Admin principal: comando líneas', texto);
            const respuestaLineas = await lineasAdmin.manejarComando(texto);
            const okL = await enviar(
                destRespuestaLinea(msg),
                respuestaLineas || 'No se pudo procesar el comando de líneas.',
                { forzar: true }
            );
            if (!okL) respondidos.delete(id);
            return;
        }
        if (comandosAdmin.quiereVerComandos(texto) && esOperadorMsg(msg)) {
            respondidos.add(id);
            const okCmd = await enviar(
                destRespuestaLinea(msg),
                comandosAdmin.checkComandos(msg.from),
                { forzar: true }
            );
            if (!okCmd) respondidos.delete(id);
            return;
        }
        if (
            esOperadorMsg(msg) &&
            (citas.quiereAgendaAdmin(texto) ||
                citas.quiereAgendaSemanaAdmin(texto) ||
                citas.quiereAgendaMesAdmin(texto))
        ) {
            respondidos.add(id);
            const outAgenda = citas.quiereAgendaSemanaAdmin(texto)
                ? citas.textoAgendaSemanaAdmin()
                : citas.quiereAgendaMesAdmin(texto)
                  ? citas.textoAgendaMesAdmin()
                  : citas.textoAgendaAdmin();
            const okAgenda = await enviar(destRespuestaLinea(msg), outAgenda, { forzar: true });
            if (!okAgenda) respondidos.delete(id);
            return;
        }
        if (esOperadorMsg(msg) && (await responderComandosLinea(msg, texto))) return;
    }

    const idsCliente = await enriquecerIdsConTelefono(idsDeEsteChat(msg));
    const genAntes = generacionDeIds(idsCliente);
    const actor = enGrupo ? msg.author || msg.from : msg.from;
    const esDuenioChat =
        recordarDuenioSiAplica([...idsCliente, actor]) ||
        phones.esDuenioDeIds([...idsCliente, actor]) ||
        notificaciones.esAdminLinea(actor);
    const pausado =
        !esDuenioChat &&
        (algunIdPausado(idsCliente) ||
            algunIdPausado([actor]) ||
            chatEstaPausado(msg));

    if (
        (citas.quiereChance(texto) && puedeUsarChance(msg, idsCliente)) ||
        (quiereCancelarOperador(texto) && puedeCancelarOperador(msg, idsCliente)) ||
        citas.sesionCancelarBarberoDe(idsChatActual(msg, idsCliente))
    ) {
        if (await responderComandosLinea(msg, texto, idsCliente)) return;
    }

    if (menusBot.quiereVerComandosBot(texto)) {
        respondidos.add(id);
        const destCmd = destRespuestaLinea(msg);
        console.log(`Comandos de esta línea → ${destCmd} (dueño=${esDuenioChat})`);
        const okCmdBot = await enviarAChatLinea(msg, menusBot.textoComandosBot(), idsCliente);
        if (!okCmdBot) respondidos.delete(id);
        return;
    }

    {
        const destEst = destRespuestaLinea(msg);
        const quienEst = idEstilistaDelMsg(msg);
        const outEst = respuestaEstilistaBot2(quienEst, texto, msg.body, {
            duenio: phones.esDuenioLineaActual(actor) || phones.esDuenioLineaActual(msg.from),
            fromMe: Boolean(msg.fromMe),
            ids: [quienEst]
        });
        if (outEst) {
            respondidos.add(id);
            console.log(`Estilista → ${destEst}`);
            const okEst = await enviarAChatLinea(msg, outEst, idsCliente);
            if (!okEst) respondidos.delete(id);
            return;
        }
    }

    if (!esDuenioChat && (exclusivos.esExclusivo(actor) || exclusivos.algunoExclusivo(idsCliente))) {
        respondidos.add(id);
        console.log(`Exclusivo, sin bot: ${actor}`);
        return;
    }

    // Dueño de ESTA línea (bot2 = 3337272520, no solo Ajustech) cierra / reactiva
    if (
        notificaciones.esAdminLinea(msg.from) &&
        (esConfirmSiCierro(texto) ||
            esConfirmSoloReactivar(texto) ||
            esConfirmSeguirAtendiendo(texto) ||
            /folio\s*\d+/.test(texto))
    ) {
        if (await intentarConfirmarCierreAdmin(texto, null)) {
            respondidos.add(id);
            return;
        }
        if (esConfirmSoloReactivar(texto)) {
            const pausados = listarChatsPausados();
            respondidos.add(id);
            if (pausados.length === 1) {
                const fila = pausados[0];
                reanudarChats(destinosDeFilaPausada(fila));
                const okR = await enviar(
                    destRespuestaLinea(msg),
                    `▶️ Bot *reactivado* en ${fila.telefono}. Ya vuelve a contestar.`,
                    { forzar: true }
                );
                if (!okR) respondidos.delete(id);
                console.log(`Reactivar (dueño línea, 1 chat): ${fila.telefono}`);
                return;
            }
            if (menusBot.esTaller() && pausados.length > 1) {
                reactivarFilasHangar(pausados);
                const okR = await enviar(
                    destRespuestaLinea(msg),
                    `▶️ Bot *reactivado* en ${pausados.length} chats.`,
                    { forzar: true }
                );
                if (!okR) respondidos.delete(id);
                console.log(`Hangar66: reactivar ${pausados.length} chats`);
                return;
            }
            const okLista = await enviar(
                destRespuestaLinea(msg),
                pausados.length
                    ? textoBotChats()
                    : 'No hay chats pausados. El bot ya está activo.',
                { forzar: true }
            );
            if (!okLista) respondidos.delete(id);
            return;
        }
    }

    if (notificaciones.esAdminLinea(msg.from) && citas.tieneEsperaLlegada()) {
        const outL = citas.manejarConfirmLlegadaAdmin(texto);
        if (outL) {
            respondidos.add(id);
            const okLleg = await enviar(msg.from, outL, { forzar: true });
            if (!okLleg) respondidos.delete(id);
            return;
        }
    }

    if (!esDuenioChat && (pausado || chatEstaPausado(msg) || algunIdPausado(idsCliente))) {
        respondidos.add(id);
        console.log(`Silencio, admin atiende: ${msg.from}`);
        return;
    }
    if (menusBot.esTaller() && esMediaCliente(msg)) {
        respondidos.add(id);
        console.log('hangar66 foto: sin menú automático');
        return;
    }
    if (menusBot.esDemo()) {
        if (menusBot.esEcoPropio(texto)) return;
    } else if (texto.includes('chatbot de ajustech')) return;

    if (
        esSaludoInicio(texto) &&
        !citas.tieneSesion(msg.from, idsCliente) &&
        !citas.tieneSesionAdmin(msg.from) &&
        !asesor.tieneSesion(msg.from) &&
        !clientesbot.tieneSesion(msg.from) &&
        !pagos.tieneSesion(msg.from)
    ) {
        romperCiclo(msg.from);
        cancelarInactividad(msg.from);
        respondidos.add(id);
        console.log('if -> hola / menu');
        const okHola = await enviarMenuPrincipal(msg.from, textoMenu());
        if (!okHola) respondidos.delete(id);
        if (okHola) programarInactividad(msg.from);
        return;
    }

    if (esperaEncuesta.has(msg.from)) {
        const n = extraerCalificacion(texto);
        respondidos.add(id);
        if (n == null) {
            console.log('if -> encuesta, pide 1-5');
            const okE = await enviar(msg.from, RESPUESTAS.encuesta);
            if (!okE) respondidos.delete(id);
            if (okE) programarInactividad(msg.from);
            return;
        }
        esperaEncuesta.delete(msg.from);
        romperCiclo(msg.from);
        console.log(`Encuesta ${n}/5: ${msg.from}`);
        notificaciones.avisar(`⭐ Calificación del servicio: ${n}/5\nWhatsApp: ${msg.from}`).catch(
            () => {}
        );
        const okE = await enviar(msg.from, textoEncuestaCerrada(n));
        if (!okE) respondidos.delete(id);
        cancelarInactividad(msg.from);
        return;
    }

    // --- Gracias ---
    if (esperaGracias.has(msg.from)) {
        const paso = esperaGracias.get(msg.from);
        esperaGracias.delete(msg.from);
        let respuestaGracias = null;
        if (paso === 'aclarar') {
            if (esIntentoTerminar(texto) || (esAgradecimiento(texto) && !restoTrasGracias(texto))) {
                console.log('if -> gracias era para terminar');
                respuestaGracias = iniciarEncuesta(msg.from);
            } else if (esIntentoContinuar(texto) || esConfirmacionContinuar(texto)) {
                console.log('if -> gracias era para continuar');
                respuestaGracias = textoContinuarCiclo();
            }
        } else if (paso === 'satisfaccion') {
            if (texto === 'no') {
                console.log('if -> no satisfecho, asesor');
                esperaAsesor.add(msg.from);
                respuestaGracias = conversacion.textoNoSatisfecho();
            } else if (esConfirmacionContinuar(texto) || esAgradecimiento(texto)) {
                console.log('if -> satisfecho, cierra ciclo');
                romperCiclo(msg.from);
                respuestaGracias = MENSAJE_SATISFECHO;
            } else {
                esperaGracias.set(msg.from, 'satisfaccion');
                respuestaGracias = RESPUESTAS.satisfaccion;
            }
        }
        if (respuestaGracias) {
            respondidos.add(id);
            const okG = await enviar(msg.from, respuestaGracias);
            if (!okG) respondidos.delete(id);
            if (okG && respuestaGracias === MENSAJE_SATISFECHO) {
                cancelarInactividad(msg.from);
            } else if (okG) {
                programarInactividad(msg.from);
            }
            return;
        }
    }

    if (esAgradecimiento(texto)) {
        esperaCierre.delete(msg.from);
        cancelarInactividad(msg.from);
        const resto = restoTrasGracias(texto);
        let respuestaGracias;
        if (esCierrePorGracias(texto) || esCierrePorGracias(resto)) {
            console.log('if -> gracias de finalizado');
            respuestaGracias = iniciarEncuesta(msg.from);
        } else {
            console.log('if -> gracias');
            esperaGracias.set(msg.from, 'aclarar');
            respuestaGracias = RESPUESTAS.graciasAclarar;
        }
        respondidos.add(id);
        const okG = await enviar(msg.from, respuestaGracias);
        if (!okG) respondidos.delete(id);
        if (okG) programarInactividad(msg.from);
        return;
    }

    // --- Tiempo de espera / ticket: ¿algo más o cerrar? ---
    let respuesta = null;
    if (esperaCierre.has(msg.from)) {
        esperaCierre.delete(msg.from);
        cancelarInactividad(msg.from);
        if (texto === 'no' || esIntentoTerminar(texto)) {
            respondidos.add(id);
            console.log(`Cierre a encuesta: ${msg.from}`);
            if (usaTickets()) {
                try {
                    db.cerrarTicketsAbiertosPorTelefono(msg.from);
                } catch (_) {
                    /* ignore */
                }
            }
            const okNo = await enviar(msg.from, iniciarEncuesta(msg.from));
            if (!okNo) respondidos.delete(id);
            if (okNo) programarInactividad(msg.from);
            return;
        }
        if (esConfirmacionContinuar(texto) || esIntentoContinuar(texto)) {
            romperCiclo(msg.from);
            respondidos.add(id);
            console.log(`Continúa tras cierre: ${msg.from}`);
            const okSi = await enviar(msg.from, textoContinuarCiclo());
            if (!okSi) respondidos.delete(id);
            if (okSi) programarInactividad(msg.from);
            return;
        }
    }
    if (
        CLIENT_ID === 'bot1' &&
        checkbots.debeInterceptar(texto) &&
        notificaciones.esAdminPrincipal(msg.from)
    ) {
        console.log('Admin principal: dar altas', texto);
        await manejarDarAltasAdmin(texto, notificaciones.chatAdmin(), id);
        return;
    }
    if (esSalir(texto)) {
        romperCiclo(msg.from);
        console.log('if -> salir al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const ok = await enviarMenuPrincipal(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    const enProceso =
        asesor.tieneSesion(msg.from) ||
        citas.tieneSesion(msg.from, idsCliente) ||
        citas.tieneSesionAdmin(msg.from) ||
        clientesbot.tieneSesion(msg.from) ||
        pagos.tieneSesion(msg.from) ||
        esperaAsesor.has(msg.from) ||
        esperaCitaCotizacion.has(msg.from) ||
        esperaCitaSalon.has(msg.from) ||
        esperaGracias.has(msg.from) ||
        esperaEncuesta.has(msg.from);
    if (texto === 'cancelar' && enProceso && !citas.enModoCancelar(msg.from, idsCliente)) {
        romperCiclo(msg.from);
        console.log('if -> cancelar al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const okSalir = await enviarMenuPrincipal(msg.from, respuesta);
        if (!okSalir) respondidos.delete(id);
        if (okSalir) programarInactividad(msg.from);
        return;
    }
    if (!menusBot.esBarberia() && asesor.tieneSesion(msg.from)) {
        respuesta = asesor.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesion(msg.from, idsCliente)) {
        respuesta = citas.manejar(msg.from, msg.body, idsCliente);
    }
    if (!respuesta && citas.tieneSesionAdmin(msg.from)) {
        respuesta = citas.manejarAdmin(msg.from, msg.body);
    }
    if (!respuesta && !menusBot.esBarberia() && clientesbot.tieneSesion(msg.from)) {
        respuesta = clientesbot.manejar(msg.from, msg.body);
    }
    if (!respuesta && pagos.tieneSesion(msg.from)) {
        respuesta = pagos.manejar(msg.from, msg.body);
    }
    if (respuesta) {
        respondidos.add(id);
        const okSesion = await enviar(msg.from, respuesta);
        if (!okSesion) respondidos.delete(id);
        if (okSesion) programarInactividad(msg.from);
        return;
    }
    if (esComandoBoletin(texto)) {
        if (notificaciones.esAdmin(msg.from)) {
            respondidos.add(id);
            console.log('Admin: enviar info (boletín)');
            await mandarBoletinAdmin(msg.from);
            return;
        }
    }
    if (comandosAdmin.quiereVerComandos(texto)) {
        respondidos.add(id);
        if (!menusBot.esTaller() && !notificaciones.esAdminPrincipal(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo el admin principal puede ver los comandos.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin principal: ver comandos');
        const okCmd = await enviar(msg.from, comandosAdmin.checkComandos(msg.from));
        if (!okCmd) respondidos.delete(id);
        return;
    }
    if (quiereBotChats(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        console.log('Admin: botchats');
        const okBc = await enviar(msg.from, textoBotChats(), { forzar: true });
        if (!okBc) respondidos.delete(id);
        return;
    }
    if (quiereHealthBot(texto) && notificaciones.esAdminLinea(msg.from)) {
        respondidos.add(id);
        const okHb = await enviar(msg.from, textoHealthBot(), { forzar: true });
        if (!okHb) respondidos.delete(id);
        return;
    }
    if (clientesbot.quiereRegistrarCliente(texto) && notificaciones.esAdminPrincipal(msg.from)) {
        respondidos.add(id);
        const okC = await enviar(msg.from, clientesbot.iniciarRegistroAdmin(msg.from));
        if (!okC) respondidos.delete(id);
        if (okC) programarInactividad(msg.from);
        return;
    }
    if (clientesbot.quiereVerClientes(texto) && notificaciones.esAdminPrincipal(msg.from)) {
        respondidos.add(id);
        const okC = await enviar(msg.from, clientesbot.textoListaAdmin());
        if (!okC) respondidos.delete(id);
        return;
    }
    if (!menusBot.esBarberia() && pagos.quiereRegistrarPagos(texto) && notificaciones.esAdminPrincipal(msg.from)) {
        respondidos.add(id);
        const okP = await enviar(msg.from, pagos.iniciar(msg.from));
        if (!okP) respondidos.delete(id);
        if (okP) programarInactividad(msg.from);
        return;
    }
    if (!menusBot.esBarberia() && pagos.quiereVerPagos(texto) && notificaciones.esAdminPrincipal(msg.from)) {
        respondidos.add(id);
        const okP = await enviar(msg.from, pagos.textoListaPagos());
        if (!okP) respondidos.delete(id);
        return;
    }
    if (exclusivos.quiereVerExclusivos(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const okE = await enviar(msg.from, exclusivos.textoLista());
        if (!okE) respondidos.delete(id);
        return;
    }
    if (exclusivos.quiereAgregarExclusivo(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const numCmd = exclusivos.extraerNumeroDeComando(texto);
        if (!numCmd) {
            await enviar(
                msg.from,
                'Para agregar: *exclusivo 5512345678*\nO ábrelo en el chat del contacto y escribe *agregar exclusivo* (desde la línea del bot).'
            );
            return;
        }
        const r = exclusivos.agregar(numCmd);
        await enviar(
            msg.from,
            r.ok
                ? `🚫 Exclusivo agregado (sin menú negocio). Total: ${r.total}`
                : `🚫 ${r.error}`
        );
        return;
    }
    if (exclusivos.quiereQuitarExclusivo(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const numCmd = exclusivos.extraerNumeroDeComando(texto);
        if (!numCmd) {
            await enviar(msg.from, 'Indica el número: *quitar exclusivo 5512345678*');
            return;
        }
        const r = exclusivos.quitar(numCmd);
        await enviar(
            msg.from,
            r.ok
                ? `✨ Quitado de exclusivos (ya puede usar el bot). Total: ${r.total}`
                : `✨ ${r.error}`
        );
        return;
    }
    if (lineasAdmin.esComandoLineas(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminPrincipal(msg.from)) {
            console.log('Comando bots denegado (no principal):', msg.from);
            const okDen = await enviar(
                msg.from,
                'Solo el admin principal puede ver o cambiar bots activos/inactivos.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin principal: comando líneas', texto);
        const respuestaLineas = await lineasAdmin.manejarComando(texto);
        const okL = await enviar(
            msg.from,
            respuestaLineas || 'No se pudo procesar el comando de líneas.'
        );
        if (!okL) respondidos.delete(id);
        if (okL) programarInactividad(msg.from);
        return;
    }
    if (tickets.quiereTickets(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminPrincipal(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo el admin principal puede ver tickets abiertos/cerrados.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin principal: tickets');
        const okT = await enviar(msg.from, tickets.checkTickets(msg.from));
        if (!okT) respondidos.delete(id);
        if (okT) programarInactividad(msg.from);
        return;
    }
    if (ticketsAdmin.quiereCerrarTickets(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminPrincipal(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo el admin principal puede cerrar tickets.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin principal: cerrar tickets', texto);
        const okC = await enviar(
            msg.from,
            ticketsAdmin.manejarCerrarTickets(msg.from, texto)
        );
        if (!okC) respondidos.delete(id);
        if (okC) programarInactividad(msg.from);
        return;
    }
    if (citas.quiereAgendaSemanaAdmin(texto)) {
        if (notificaciones.esAdminLinea(msg.from)) {
            console.log('if -> agenda semana admin');
            respuesta = citas.textoAgendaSemanaAdmin();
        } else {
            respuesta = conversacion.textoAgendaSoloMisCitas();
            esperaAsesor.add(msg.from);
        }
        respondidos.add(id);
        console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    if (citas.quiereAgendaMesAdmin(texto)) {
        if (notificaciones.esAdminLinea(msg.from)) {
            console.log('if -> agenda mes admin');
            respuesta = citas.textoAgendaMesAdmin();
        } else {
            respuesta = conversacion.textoAgendaSoloMisCitas();
            esperaAsesor.add(msg.from);
        }
        respondidos.add(id);
        console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    if (citas.quiereAgendaAdmin(texto)) {
        if (notificaciones.esAdminLinea(msg.from)) {
            console.log('if -> agenda admin');
            respuesta = citas.textoAgendaAdmin();
        } else {
            respuesta = conversacion.textoAgendaSoloMisCitas();
            esperaAsesor.add(msg.from);
        }
        respondidos.add(id);
        console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    if (citas.quiereHorariosDisponibles(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminLinea(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Ese comando es solo para admin.\nEscribe *3* o *horario* para el horario de atención.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: horarios disponibles', texto);
        const okH = await enviar(msg.from, citas.textoHorariosDisponibles(texto));
        if (!okH) respondidos.delete(id);
        return;
    }
    if (citas.quiereAgregarCitaAdmin(texto)) {
        respondidos.add(id);
        if (menusBot.esBarberia()) {
            console.log('Admin: agregar cita manual (Alex)');
            const okA = await enviar(
                msg.from,
                citas.iniciarAgregarCitaAdmin(msg.from, idsCliente)
            );
            if (!okA) respondidos.delete(id);
            return;
        }
        if (!notificaciones.esAdminLinea(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo un admin puede agregar citas manuales.\nEscribe *5* o *agendar* para reservar la tuya.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: agregar cita manual');
        const okA = await enviar(msg.from, citas.iniciarAgregarCitaAdmin(msg.from, idsCliente));
        if (!okA) respondidos.delete(id);
        return;
    }
    if (citas.quiereDisponibilidad(texto)) {
        respondidos.add(id);
        const okD = await enviar(msg.from, citas.textoDisponibilidadAdmin(texto));
        if (!okD) respondidos.delete(id);
        return;
    }
    if (citas.quierePendientes(texto)) {
        respondidos.add(id);
        const okP = await enviar(msg.from, citas.textoPendientesAdmin());
        if (!okP) respondidos.delete(id);
        return;
    }
    if (citas.quiereConfirmarCitaEstilista(texto)) {
        respondidos.add(id);
        const okCf = await enviar(msg.from, citas.manejarConfirmarCitaEstilista(texto));
        if (!okCf) respondidos.delete(id);
        return;
    }
    if (citas.quiereRechazarCitaEstilista(texto)) {
        respondidos.add(id);
        const okRj = await enviar(msg.from, citas.manejarRechazarCitaEstilista(texto));
        if (!okRj) respondidos.delete(id);
        return;
    }
    if (citas.quiereChance(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminLinea(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo un admin puede usar *chance*.\nEscribe *5* o *agendar* si quieres reservar una cita.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: chance', texto);
        const okCh = await enviar(
            msg.from,
            citas.manejarChanceRapido(msg.from, msg.body, [msg.from, ...phones.jidsDuenioLinea()])
        );
        if (!okCh) respondidos.delete(id);
        return;
    }
    if (
        citas.quiereCancelarBarbero(texto) &&
        (msg.fromMe ||
            notificaciones.esAdminLinea(msg.from) ||
            phones.esDuenioLineaActual(msg.from))
    ) {
        respondidos.add(id);
        const okCb = await enviar(msg.from, citas.iniciarCancelarBarberoAdmin(msg.from));
        if (!okCb) respondidos.delete(id);
        return;
    }
    if (citas.quiereCancelarCitaAdmin(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminLinea(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo un admin puede cancelar citas por folio.\nEscribe *6* o *cancelar* para cancelar las tuyas.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: cancelar cita', texto);
        const okCa = await enviar(msg.from, citas.manejarCancelarCitaAdmin(texto));
        if (!okCa) respondidos.delete(id);
        if (okCa) programarInactividad(msg.from);
        return;
    }
    if (citas.quiereCitasConcluidas(texto)) {
        if (notificaciones.esAdminLinea(msg.from)) {
            console.log('if -> citas concluidas admin');
            respuesta = citas.textoCitasConcluidas();
        } else {
            respuesta =
                'Solo el admin puede ver el estado de todas las citas.\n' +
                'Escribe *mis citas* para ver las tuyas.';
        }
        respondidos.add(id);
        console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    if (!menusBot.esBarberia() && asesor.tieneSesion(msg.from)) {
        respuesta = asesor.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesion(msg.from, idsCliente)) {
        respuesta = citas.manejar(msg.from, msg.body, idsCliente);
    }
    if (!respuesta && citas.tieneSesionAdmin(msg.from)) {
        respuesta = citas.manejarAdmin(msg.from, msg.body);
    }
    if (!respuesta && !menusBot.esBarberia() && clientesbot.tieneSesion(msg.from)) {
        respuesta = clientesbot.manejar(msg.from, msg.body);
    }
    if (!respuesta && pagos.tieneSesion(msg.from)) {
        respuesta = pagos.manejar(msg.from, msg.body);
    }
    if (!respuesta && esperaAsesor.has(msg.from)) {
        esperaAsesor.delete(msg.from);
        const rAyuda = conversacion.manejarEsperaAyuda({
            texto,
            from: msg.from,
            helpers: {
                asesor,
                esConfirmacionContinuar,
                esSaludoInicio,
                esNegacion: menusBot.esNegacion,
                textoMenu
            }
        });
        if (rAyuda?.respuesta) {
            respuesta = rAyuda.respuesta;
            if (rAyuda.seguirEsperando) esperaAsesor.add(msg.from);
        }
    }
    if (!respuesta && !menusBot.esBarberia() && esperaCitaCotizacion.has(msg.from)) {
        const eraSalon = esperaCitaSalon.has(msg.from);
        esperaCitaCotizacion.delete(msg.from);
        esperaCitaSalon.delete(msg.from);
        const diaSalon =
            eraSalon && conversacion.parsearDiaSemana ? conversacion.parsearDiaSemana(texto) : null;
        if (eraSalon && (esConfirmacionContinuar(texto) || texto.includes('agendar') || diaSalon)) {
            console.log('if -> solicitud salon');
            respuesta = citas.iniciarSalon(msg.from, msg.body, idsCliente);
        } else if (esConfirmacionContinuar(texto) || texto.includes('agendar')) {
            console.log('if -> cita desde cotizacion');
            respuesta = menusBot.esBarberia()
                ? citas.iniciarBarberia(msg.from, msg.body, idsCliente)
                : citas.iniciar(msg.from, idsCliente);
        } else if (menusBot.esNegacion(texto)) {
            respuesta = 'De acuerdo. Escribe *menú* si necesitas otra cosa.';
        } else if (menusBot.esTaller()) {
            await avisarNoEntendiHangar(msg.from, id);
            return;
        }
    }
    if (!respuesta) {
        respuesta = citas.cancelarPorFolio(msg.from, texto, idsCliente);
    }
    if (!respuesta && menusBot.esBarberia()) {
        if (citas.quiereMisCitas(texto)) {
            respuesta = citas.textoMisCitas(msg.from, idsCliente);
        } else if (citas.quiereCancelar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            respuesta = citas.iniciarCancelar(msg.from, idsCliente);
        } else if (
            texto === '7' ||
            texto.includes('reagendar') ||
            texto.includes('reagandar') ||
            texto.includes('mover cita')
        ) {
            respuesta = conversacion.mensajeSinReagendar;
        } else if (esOpcion(texto, 1) || conversacion.esIntentoBarberia(texto) || citas.quiereAgendar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            console.log('switch -> barberia');
            respuesta = citas.iniciarBarberia(
                msg.from,
                esOpcion(texto, 1) ? '' : msg.body,
                idsCliente
            );
        } else if (
            esOpcion(texto, 2) ||
            conversacion.esEntradaMenuSalon(texto) ||
            conversacion.esIntentoSalon(texto)
        ) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            console.log('switch -> salon');
            respuesta = citas.iniciarSalon(
                msg.from,
                esOpcion(texto, 2) ? '' : msg.body,
                idsCliente
            );
        } else {
            respuesta = elegirRespuesta(msg.body);
        }
    } else if (!respuesta) {
        if (citas.quiereMisCitas(texto)) {
            respuesta = citas.textoMisCitas(msg.from, idsCliente);
        } else if (citas.quiereCancelar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            respuesta = citas.iniciarCancelar(msg.from, idsCliente);
        } else if (
            !conversacion.permiteReagendar &&
            (texto === '7' || texto.includes('reagendar') || texto.includes('mover cita'))
        ) {
            respuesta = conversacion.mensajeSinReagendar;
        } else if (citas.quiereReagendar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            respuesta = citas.iniciarReagendar(msg.from);
        } else if (citas.quiereAgendar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            esperaCitaSalon.delete(msg.from);
            respuesta = citas.iniciar(msg.from, idsCliente);
        } else if (!menusBot.esDemo() && clientesbot.quiereYaSoyCliente(texto)) {
            console.log('if -> ya soy cliente');
            respuesta = clientesbot.iniciar(msg.from);
        } else if (
            !menusBot.esTaller() &&
            ((!menusBot.menuPorProducto() && esOpcion(texto, 4)) ||
                texto.includes('contacto') ||
                texto.includes('asesor'))
        ) {
            console.log('if -> iniciar solicitud asesor');
            const rContacto = conversacion.iniciarContacto({
                texto,
                from: msg.from,
                asesor
            });
            respuesta = rContacto?.respuesta || asesor.iniciar(msg.from);
            if (rContacto?.esperar) esperaAsesor.add(msg.from);
        } else {
            respuesta = elegirRespuesta(msg.body);
            if (menusBot.esTaller()) {
                if (!respuesta || respuesta === RESPUESTAS.limitado) {
                    await avisarNoEntendiHangar(msg.from, id);
                    return;
                }
            } else if (respuesta === RESPUESTAS.limitado) {
                esperaAsesor.add(msg.from);
            }
            if (conversacion.esIntentoCotizar(texto, { buscarProducto })) {
                esperaCitaCotizacion.add(msg.from);
            }
        }
    }

    if (!respuesta) {
        if (menusBot.esTaller()) {
            await avisarNoEntendiHangar(msg.from, id);
            return;
        }
        if (menusBot.esBarberia()) {
            respuesta = MENU;
        } else {
            console.log('if -> limitado (sin respuesta)');
            respuesta = RESPUESTAS.limitado;
            esperaAsesor.add(msg.from);
        }
    }

    respondidos.add(id);
    console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);

    respuesta = conPreguntaTicket(msg.from, respuesta);

    if (
        pausado ||
        chatEstaPausado(msg) ||
        algunIdPausado(idsCliente) ||
        generacionDeIds(idsCliente) !== genAntes
    ) {
        console.log(`Respuesta abortada (admin en el chat): ${msg.from}`);
        return;
    }

    const ok = esMenuPrincipal(respuesta)
        ? await enviarMenuPrincipal(msg.from, respuesta)
        : await enviar(msg.from, respuesta);
    if (!ok) respondidos.delete(id);
    if (
        ok &&
        (respuesta === MENSAJE_SATISFECHO ||
            respuesta === MENSAJE_TICKET_CERRADO ||
            (typeof respuesta === 'string' && respuesta.includes('Calificó el servicio')))
    ) {
        cancelarInactividad(msg.from);
    } else if (ok) {
        programarInactividad(msg.from);
    }
}

console.log('========== VINCULACIÓN WHATSAPP ==========');
console.log('Iniciando el bot...');
console.log('[vinculacion] Transporte:', transport.transportActual());
if (!transport.usaBaileys() && chromePath) {
    const nombre = !chromePath
        ? 'desconocido'
        : /chromium/i.test(chromePath)
          ? 'Chromium'
          : chromePath.toLowerCase().includes('msedge')
            ? 'Edge'
            : chromePath.toLowerCase().includes('.cache\\puppeteer') ||
                chromePath.toLowerCase().includes('.cache/puppeteer')
              ? 'Chromium de Puppeteer'
              : 'Google Chrome';
    console.log('[vinculacion] Navegador:', nombre);
    console.log('[vinculacion] Ruta:', chromePath);
}

const linea = phones.currentFromEnv();
const CLIENT_ID = linea.id;
console.log(
    `[${CLIENT_ID}] Dueño de esta línea: ${linea.ownerPhone || linea.pairPhone || '—'} (comandos en su chat)`
);
const AUTH_PATH = phones.AUTH_ROOT;
phones.migrarSesionLegacy('bot1');
const baileysAuth = transport.usaBaileys() ? require('./baileys/auth') : null;
if (!transport.usaBaileys()) limpiarLocksChrome(phones.sessionDir(CLIENT_ID));
const pairPhone =
    linea.pairPhone || (CLIENT_ID === 'bot1' ? credentials.pairPhone() : '');
const forzarCodigo =
    process.env.WA_PAIRING === '1' ||
    process.env.WA_PAIRING === 'true' ||
    process.argv.includes('--pairing');
const forzarQr =
    process.env.WA_QR === '1' ||
    process.env.WA_QR === 'true' ||
    process.argv.includes('--qr');
if (forzarCodigo && baileysAuth) {
    baileysAuth.borrarAuth(CLIENT_ID, { force: true });
    console.log(`[vinculacion][${CLIENT_ID}] Sesión borrada. Se va a pedir código nuevo.`);
}
const sesionExiste = transport.usaBaileys()
    ? baileysAuth.sesionVinculada(CLIENT_ID)
    : phones.sesionExiste(CLIENT_ID);
const usarCodigoEmparejamiento = !forzarQr && Boolean(pairPhone) && (forzarCodigo || !sesionExiste);

console.log('[vinculacion] Producción multi-línea | máximo:', phones.MAX_PHONES);
console.log('[vinculacion] Línea:', CLIENT_ID, '|', linea.label);
console.log(
    '[vinculacion] Sesión:',
    transport.usaBaileys() ? baileysAuth.authDir(CLIENT_ID) : phones.sessionDir(CLIENT_ID)
);
console.log('[vinculacion] Sesión existe:', sesionExiste);
console.log('[vinculacion] WA_PAIRING forzado:', forzarCodigo);
console.log('[vinculacion] Teléfono pair:', pairPhone || '(vacío)');
console.log(
    '[vinculacion] Líneas habilitadas:',
    phones.enabledPhones().map((p) => `${p.id}:${p.pairPhone}`).join(', ') || '(ninguna)'
);

if (!pairPhone) {
    console.warn('[vinculacion] Falta WA_PAIR_PHONE / pairPhone. No se puede vincular por código.');
}

if (usarCodigoEmparejamiento) {
    console.log('[vinculacion] Modo: CÓDIGO DE EMPAREJAMIENTO (sin QR)');
    console.log('[vinculacion] Número a vincular:', pairPhone);
    console.log('[vinculacion] Pasos en el celular:');
    console.log('  1) WhatsApp > Dispositivos vinculados');
    console.log('  2) Vincular con número de teléfono');
    console.log('  3) Escribe el código que aparecerá abajo\n');
} else if (sesionExiste) {
    console.log('[vinculacion] Modo: sesión guardada (ya vinculado).\n');
} else {
    console.log('[vinculacion] Modo: QR (no hay número de emparejamiento).\n');
}

let vinculacionPendiente = usarCodigoEmparejamiento;
let ultimoCodigo = null;
let esperaSegundos = 0;

const waitTimer = setInterval(() => {
    esperaSegundos += 8;
    if (usarCodigoEmparejamiento && vinculacionPendiente) {
        console.log(
            `[vinculacion][${CLIENT_ID}] Esperando confirmación... (${esperaSegundos}s)` +
                (ultimoCodigo ? ` | código: ${ultimoCodigo}` : '')
        );
    } else if (!usarCodigoEmparejamiento) {
        console.log(
            `[vinculacion][${CLIENT_ID}] ${
                transport.usaBaileys() ? 'Conectando Baileys' : 'Cargando WhatsApp Web'
            }... (${esperaSegundos}s)`
        );
    }
}, 8000);

if (transport.usaBaileys()) {
    const { crearClienteBaileys } = require('./baileys/wwebAdapter');
    client = crearClienteBaileys({
        id: CLIENT_ID,
        label: linea.label,
        pairPhone,
        preferPairing: usarCodigoEmparejamiento
    });
    console.log(`[vinculacion][${CLIENT_ID}] Cliente Baileys listo. Auth: ${baileysAuth.authDir(CLIENT_ID)}`);
} else {
    const clientOptions = {
        authStrategy: new LocalAuth({
            clientId: CLIENT_ID,
            dataPath: AUTH_PATH
        }),
        authTimeoutMs: 120000,
        qrMaxRetries: usarCodigoEmparejamiento ? 0 : 8,
        takeoverOnConflict: false,
        webVersionCache: { type: 'local' },
        deviceName: `Ajustech-${linea.label || CLIENT_ID}`,
        userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.7680.31 Safari/537.36',
        puppeteer: {
            headless: true,
            executablePath: chromePath,
            ignoreHTTPSErrors: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--disable-extensions',
                '--disable-background-networking',
                '--disable-sync',
                '--disable-translate',
                '--mute-audio',
                '--no-first-run',
                '--no-default-browser-check',
                '--memory-pressure-off'
            ]
        }
    };
    if (usarCodigoEmparejamiento) {
        clientOptions.pairWithPhoneNumber = {
            phoneNumber: pairPhone,
            showNotification: true,
            intervalMs: 180000
        };
        console.log(`[vinculacion][${CLIENT_ID}] pairWithPhoneNumber activado (refresco cada 180s)`);
    }
    client = new Client(clientOptions);
}

client.on('qr', (qr) => {
    if (usarCodigoEmparejamiento) {
        console.log(`[vinculacion][${CLIENT_ID}] Evento QR ignorado (modo código activo).`);
        return;
    }
    console.log('\n========== ESCANEA ESTE QR ==========');
    console.log('WhatsApp > Dispositivos vinculados > Vincular un dispositivo\n');
    qrcode.generate(qr, { small: true });
    console.log('\nSi el dibujo se ve mal, agranda la terminal y espera el siguiente QR.\n');
});

client.on('code', (code) => {
    const crudo = String(code || '').replace(/[^A-Za-z0-9]/g, '');
    const bonito = crudo.replace(/(.{4})/g, '$1-').replace(/-$/, '');
    ultimoCodigo = bonito;
    vinculacionPendiente = true;
    console.log('\n############################################################');
    console.log(`#  TOKEN ${CLIENT_ID} (${linea.label})  ${pairPhone}`);
    console.log(`#  ${bonito}`);
    console.log('#  WhatsApp → Dispositivos vinculados → con número de teléfono');
    console.log('############################################################\n');
    console.log(`[vinculacion][${CLIENT_ID}] Código: ${bonito}`);
    console.log(`[vinculacion][${CLIENT_ID}] Código crudo:`, crudo || code);
    try {
        checkbots.guardarCodigo({
            id: CLIENT_ID,
            code: bonito,
            crudo: String(code || ''),
            pairPhone,
            label: linea.label
        });
    } catch (err) {
        console.warn('[vinculacion] No se guardó el código:', err.message);
    }
});

client.on('loading_screen', (percent, message) => {
    console.log(`[vinculacion][${CLIENT_ID}] Cargando WhatsApp: ${percent}% - ${message}`);
});

client.on('change_state', (state) => {
    console.log(`[vinculacion][${CLIENT_ID}] Estado WhatsApp: ${state}`);
});

client.on('authenticated', () => {
    vinculacionPendiente = false;
    console.log(`[vinculacion][${CLIENT_ID}] Autenticado correctamente (sesión aceptada).`);
    if (ultimoCodigo) {
        console.log(`[vinculacion][${CLIENT_ID}] Vinculación con código ${ultimoCodigo} confirmada.`);
    }
});

client.on('ready', () => {
    clearInterval(waitTimer);
    vinculacionPendiente = false;
    const numero = client.info?.wid?.user || 'desconocido';
    console.log('\n========== VINCULACIÓN OK ==========');
    console.log(`[vinculacion][${CLIENT_ID}] El bot está listo. Número: ${numero}`);
    console.log(`[vinculacion][${CLIENT_ID}] Etiqueta: ${linea.label}`);
    console.log(
        `[vinculacion][${CLIENT_ID}] Método: ${
            transport.usaBaileys()
                ? usarCodigoEmparejamiento
                    ? 'baileys + código'
                    : 'baileys sesión'
                : usarCodigoEmparejamiento
                  ? 'código de emparejamiento'
                  : 'sesión/QR'
        }`
    );
    console.log('Hora México:', getTime());
    console.log(mensajeEstadoHorarioActual());
    console.log(
        menusBot.esBarberia()
            ? 'Menú barbería: 1 Barbería | 2 Salón | 3 Horario'
            : menusBot.esDemo()
                ? `Menú: ${menusBot.resumen()}`
                : 'Menú: 1 Servicios | 2 Precios | 3 Horario | 4 Contacto | 5 Agendar | 6 Cancelar | 7 Reagendar'
    );
    console.log(`Citas ${db.tablaCitas()}:`, db.resumenEstados());
    console.log(`Recordatorio de citas: ${CITAS_RECORDATORIO} min antes`);
    console.log(
        usaTickets()
            ? `Cierre por inactividad: ${INACTIVIDAD_MS / 60000} min. Luego pregunta si concluyen/cierran el ticket (espera ${CIERRE_ESPERA_MS / 60000} min).`
            : `Cierre por inactividad: ${INACTIVIDAD_MS / 60000} min. Esta línea no usa tickets.`
    );
    console.log(`Conversación: ${conversacion.id} (archivo propio, no mezclado con otros bots)`);
    if (CLIENT_ID === 'bot1') {
        console.log('Admin: *comandos* / *ver comandos* = lista de comandos admin.');
        console.log('Admin: *bots* / *lineas* = ver prendidos/apagados. *prender bot2 52155... Sucursal* / *apagar bot2*.');
        console.log('Admin: *agregar info* en un chat lo mete a la lista. *ver lista* la muestra. *enviar info* manda el boletín SOLO a esa lista.');
        console.log('Admin: *exclusivos* = no entran al bot.');
        console.log('Grupos: el bot ignora el chat; solo responde si lo *mencionan* (@).');
        console.log('Admin: *clientes* = tabla clientesbots (nombre, negocio, fecha de pago, pago anterior).');
        console.log('Admin: *registrar pagos* = pide nombre, folio y teléfono. *pagos* = lista.');
        console.log('Admin: *citas* / *agenda* = agendadas. *horarios* / *horarios hoy*. *agregar cita* = alta manual.');
        console.log('Admin: a la hora de la cita pregunta si llegó (*SI*/*OK* o *NO*). Si no llegó, pregunta si libera el espacio.');
        console.log('Admin: *concluidas* / *estado citas* / *citas concluidas*.');
        console.log('Admin: *cancelar cita 7* / *cancelar citas 3 8* / *cancelarcitas 1,2* / *cancelar folio 7*.');
        console.log('Admin: *tickets* = abiertos y cerrados (solo tú).');
        console.log('Admin: *cerrar folio 5* / *cerrarfolios 1 2 3* = cerrar por folio.');
        console.log('Admin: al terminar *quedo pendiente de mi parte es todo* → te pregunta cerrar ticket (número + folio).');
        console.log('Admin: responde *SI cierro* | *NO solo reactivar* | *seguir*');
        console.log('Admin: *botchats* / *chats pausados* = ver chats con bot apagado.');
        console.log('Admin: cualquier mensaje tuyo en un chat pausa el bot 10 min SOLO ahí. *reactivar* lo enciende.');
        console.log('Admin: *dar altas* = elige bot2…bot8, te pide el teléfono y te manda el código a este chat.');
        console.log('Admin: *apagar altas* = cierra emparejamiento (bot2–bot8). *apagar altas bot2*.');
        console.log('Admin: *logs* / *logs bot2* = últimas respuestas de la barbería. En otra terminal: npm run logs:bot2');
        console.log('Esta terminal es SOLO bot1. bot2 corre aparte (PM2) y no imprime aquí.');
    } else if (menusBot.esBarberia()) {
        console.log('Estilista: *login alex* | *chance Ana corte* | *pendientes* | *citas* | *reactivar*');
        console.log('Si escribes en un chat, el bot se calla 10 min SOLO ahí.');
        console.log(`[logs] Este proceso es ${CLIENT_ID} (barbería). Lo que conteste sale aquí.`);
    } else {
        console.log('Admin: *citas* / *agenda* | *reactivar* si apagaste el bot en un chat.');
        console.log(`[logs] Este proceso es ${CLIENT_ID}. Lo que conteste este bot sale aquí.`);
    }
    citas.iniciarRecordatorios(enviar);
    notificaciones.iniciar({ enviar, client }).then(() => {
        if (CLIENT_ID === 'bot1') checkbots.iniciarWatcher({ enviar });
    }).catch((err) => {
        console.error('No se pudieron iniciar las notificaciones:', err.message);
    });
});

client.on('auth_failure', (msg) => {
    vinculacionPendiente = true;
    console.error(`[vinculacion][${CLIENT_ID}] Error de autenticación:`, msg);
    console.error(`[vinculacion][${CLIENT_ID}] Vuelve a vincular con código (reinicia esa línea).`);
});

client.on('disconnected', (reason) => {
    vinculacionPendiente = true;
    console.log(`[vinculacion][${CLIENT_ID}] Cliente desconectado: ${reason}`);
    console.log(`[vinculacion][${CLIENT_ID}] Si se cae la sesión, reinicia y usa el nuevo código.`);
});

function textoLogMsg(body) {
    const s = String(body || '').replace(/\s+/g, ' ').trim();
    if (s.length <= 90) return s;
    return `${s.slice(0, 90)}…`;
}

client.on('message', async (msg) => {
    console.log(`[message][${CLIENT_ID}] ${msg.from} ${msg.type} "${textoLogMsg(msg.body)}"`);
    await encolarResponder(msg);
});

client.on('message_create', async (msg) => {
    console.log(`[create][${CLIENT_ID}] fromMe=${msg.fromMe} ${msg.from} "${textoLogMsg(msg.body)}"`);
    // Incoming ya entra por `message`. Si también pasa por create, el ciclo de citas
    // avanza dos pasos con un solo texto y se mandan mensajes duplicados.
    if (!msg.fromMe) return;
    await encolarResponder(msg);
});

console.log(
    `[vinculacion][${CLIENT_ID}] Llamando client.initialize() (${transport.transportActual()})...`
);
client.initialize().catch((err) => {
    clearInterval(waitTimer);
    console.error(`[vinculacion][${CLIENT_ID}] No se pudo iniciar el cliente:`, err);
});
