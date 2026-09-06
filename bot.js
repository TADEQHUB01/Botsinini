const fs = require('fs');
const path = require('path');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const puppeteer = require('puppeteer');
const { getTime, mensajeEstadoHorario, CITAS_RECORDATORIO } = require('./indextime');
const db = require('./db');
const citas = require('./citas');
const stock = require('./stock');
const menusBot = require('./menus_bot');
const notificaciones = require('./notificaciones');
const asesor = require('./datos_solicitud_asesor');
const listaInfo = require('./lista_info');
const credentials = require('./credentials');
const phones = require('./phones');
const lineasAdmin = require('./lineas_admin');
const tickets = require('./tickets');
const ticketsAdmin = require('./ticketsadmin');
const comandosAdmin = require('./comandos_admin');
const checkbots = require('./checkbots');
const exclusivos = require('./telefonosexclusivos');
const fambot = require('./fambot');
const telfam = require('./telfambot');
const clientesbot = require('./clientesbot');
const pagos = require('./pagos');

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

const chromePath = rutaChrome();

// --- Tiempo de espera (inactividad) ---
const INACTIVIDAD_MS = 3 * 60 * 1000;
const CIERRE_ESPERA_MS = 2 * 60 * 1000;

const MENSAJE_CIERRE =
    '✨ Gracias por contactarnos.\n\n' +
    '¿Gustas continuar o *concluimos / cerramos el ticket*?\n' +
    'Escribe *SI* o *OK* para continuar, o *NO* para cerrar el ticket.';

const MENSAJE_CIERRE_NO =
    '✨ Gracias a ti. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

const MENSAJE_SATISFECHO =
    '✨ Nos alegra que hayas quedado satisfecho. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

const MENSAJE_CIERRE_SILENCIO =
    '✨ El ticket quedó cerrado por inactividad. Escribe *hola* cuando quieras volver.';

const MENSAJE_TICKET =
    '¿Necesitas algo más o cerramos el ticket?\n' +
    'Escribe *SI* para continuar, o *NO* para concluir / cerrar el ticket.';

const MENSAJE_TICKET_CERRADO =
    '✨ Ticket cerrado. Cuando necesites algo, escribe *hola*.';

const respondidos = new Set();
const colaResponder = new Map();
const esperaCitaCotizacion = new Set();
const esperaAsesor = new Set();
const esperaCierre = new Set(); // ticket / inactividad: ¿algo más o cerrar?
const esperaGracias = new Map(); // gracias: ¿terminar o continuar?
const esperaEncuesta = new Set();
const pausaPorChat = new Map(); // chatId -> bool; solo ese chat
const pausaPorDiez = new Map(); // últimos 10 dígitos -> pausado
const generacionChat = new Map(); // chatId -> n (abortar respuestas en vuelo)
const esperaConfirmCierre = new Map(); // diez dígitos -> { destinos, folio, telefono, nombre }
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

function esIdPropio(id) {
    const s = String(id || '');
    if (!s) return true;
    if (notificaciones.esAdmin(s)) return true;
    try {
        const wid = client.info?.wid;
        if (!wid) return false;
        if (String(wid._serialized) === s) return true;
        const user = String(wid.user || '');
        if (user && (s === `${user}@c.us` || s === `${user}@lid`)) return true;
        const lid = serializado(wid.lid);
        if (lid && lid === s) return true;
    } catch {
        return false;
    }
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
    return ids;
}

/** Resuelve @lid → @c.us (teléfono) y enlaza lid en fam bot si aplica. */
async function enriquecerIdsConTelefono(ids) {
    const set = ids instanceof Set ? ids : new Set(ids || []);
    const lids = [...set].filter((id) => String(id).endsWith('@lid'));
    if (!lids.length || typeof client.getContactLidAndPhone !== 'function') {
        return set;
    }
    try {
        const pares = await client.getContactLidAndPhone(lids);
        for (const p of pares || []) {
            const lid = serializado(p?.lid);
            const pn = serializado(p?.pn);
            if (lid) set.add(lid);
            if (pn) {
                set.add(pn);
                if (lid && (telfam.esFamBot(pn) || telfam.esFamBot(lid))) {
                    const r = telfam.vincularLid(pn, lid);
                    if (r.ok && !r.already) {
                        console.log(`[fambot] LID vinculado: ${pn} ↔ ${lid}`);
                    }
                }
            }
        }
    } catch (err) {
        console.warn('[fambot] No se pudo resolver LID→tel:', err.message || err);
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
    if (!id) return false;
    if (pausaPorChat.get(id) === true) return true;
    // Solo mapear por 10 dígitos si es teléfono real, no @lid (los LID no son números)
    if (String(id).endsWith('@lid')) return false;
    const diez = diezDeId(id);
    return Boolean(diez.length === 10 && pausaPorDiez.get(diez) === true);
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
    for (const id of ids || []) {
        const s = String(id || '');
        if (esperaConfirmCierre.has(s)) {
            return { clave: s, data: esperaConfirmCierre.get(s) };
        }
        const diez = diezDeId(id);
        if (diez.length === 10 && esperaConfirmCierre.has(diez)) {
            return { clave: diez, data: esperaConfirmCierre.get(diez) };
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

function destinosClienteReales(ids) {
    const propios = idsPropiosBot();
    const out = new Set();
    for (const id of ids || []) {
        const s = String(id || '');
        if (!esIdCliente(s)) continue;
        if (propios.has(s)) continue;
        if (esIdPropio(s)) continue;
        if (notificaciones.esAdmin(s) || notificaciones.esAdminPrincipal(s)) continue;
        const diez = diezDeId(s);
        if (diez.length === 10 && notificaciones.esAdminPrincipal(diez)) continue;
        out.add(s);
    }
    // Sin @c.us real no pausar (evita apagar el LID del bot / falsos teléfonos)
    const conTel = [...out].filter((x) => String(x).endsWith('@c.us'));
    if (!conTel.length) return new Set();
    return out;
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
        `Sesión local: *${sesionExiste ? 'detectada' : 'nueva'}*\n` +
        `Método de arranque: *${metodo}*\n` +
        `DB citas: *${db.tablaCitas()}*\n` +
        `DB tickets: *${db.tablaTickets()}*\n\n` +
        `Citas\n` +
        `• agendadas: ${resumen[db.ESTADO_CITAS.AGENDADA] || 0}\n` +
        `• concluidas: ${resumen[db.ESTADO_CITAS.CONCLUIDA] || 0}\n` +
        `• canceladas: ${resumen[db.ESTADO_CITAS.CANCELADA] || 0}\n\n` +
        `Tickets\n` +
        `• abiertos: ${tickets.abiertos || 0}\n` +
        `• cerrados: ${tickets.cerrados || 0}\n\n` +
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
            `Inactividad cliente: ${INACTIVIDAD_MS / 60000} min → pregunta si concluyen/cierran ticket.`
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
        `\n\nInactividad: ${INACTIVIDAD_MS / 60000} min → ¿continuar o cerrar ticket?`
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
        const chat = await msg.getChat();
        probar.push(chat?.id?._serialized);
    } catch {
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
        if (lid) set.add(lid);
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
    if (!menusBot.esBarberia()) return mensajeEstadoHorario();
    const ahora = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());
    const parts = Object.fromEntries(
        ahora.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value])
    );
    const dia = parts.weekday;
    const hora = Number(parts.hour);
    const minuto = Number(parts.minute);
    const horaTxt = `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
    const minutos = hora * 60 + minuto;
    const apertura = 9 * 60;
    const cierre = 19 * 60;
    const laboral = dia !== 'Sat' && dia !== 'Sun';
    const restante = cierre - minutos;

    if (!laboral || minutos < apertura || minutos >= cierre) {
        return `💈 Ahora mismo estamos fuera de horario de atención (lunes a viernes, 9:00 a 19:00, México). Hora actual: ${horaTxt}.`;
    }
    if (restante <= 30 && restante >= 15) {
        return `💈 Estamos por cerrar: quedan ${restante} minutos de atención (cerramos a las 19:00). Hora actual: ${horaTxt}.`;
    }
    if (restante < 15) {
        return `💈 Estamos a punto de cerrar: quedan ${restante} minutos (cerramos a las 19:00). Hora actual: ${horaTxt}.`;
    }
    return `💈 Aún estamos en horario de atención. Hora actual: ${horaTxt} (México).`;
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

function programarInactividad(from, ms = INACTIVIDAD_MS) {
    if (!from || estaPausado(from)) return;
    if (String(from).endsWith('@g.us')) return;
    if (telfam.esFamBot(from)) return;
    cancelarInactividad(from);
    const timer = setTimeout(() => {
        timersInactividad.delete(from);
        manejarInactividad(from).catch((err) => {
            console.error('Error al cerrar chat por inactividad:', err.message);
        });
    }, ms);
    timersInactividad.set(from, timer);
}

async function manejarInactividad(from) {
    if (!from || estaPausado(from)) return;
    if (esperaCierre.has(from)) {
        esperaCierre.delete(from);
        romperCiclo(from);
        await enviar(from, MENSAJE_CIERRE_SILENCIO);
        console.log(`Chat cerrado por inactividad: ${from}`);
        return;
    }
    romperCiclo(from);
    esperaCierre.add(from);
    await enviar(from, MENSAJE_CIERRE);
    programarInactividad(from, CIERRE_ESPERA_MS);
    console.log(`Pregunta de cierre por inactividad: ${from}`);
}

function textoMenu() {
    return conEstadoHorario(MENU);
}

function textoContinuarCiclo() {
    return '✨ Claro, seguimos.\n\n' + textoMenu();
}

function barberoAyuda(texto) {
    if (!menusBot.esBarberia()) return null;
    const t = normalizar(texto);
    if (t.includes('alex')) return 'Alex';
    if (t.includes('juan')) return 'Juan';
    if (t.includes('luis')) return 'Luis';
    return null;
}

function mensajeAyudaBarberia() {
    return (
        'Si requieres ayuda, dime con quién quieres hablar:\n' +
        '*Alex*, *Juan* o *Luis*.'
    );
}

function iniciarAyudaBarberia(from, nombreBarbero) {
    const nombre = nombreBarbero || 'Alex, Juan o Luis';
    return asesor.iniciar(from, {
        contactoLabel: `${nombre}`,
        primerPaso: 'descripcion',
        mensajeInicio:
            `Claro, te apoyo con *${nombre}*.\n\n` +
            'Cuéntame brevemente de qué quieres hablar.\n' +
            'Escribe *salir* para volver al menú.'
    });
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
        t.includes('Cita reagendada') ||
        t.includes('Cita cancelada') ||
        t.includes('Cita agregada') ||
        t.includes('No se guardó la cita') ||
        t.includes('No se canceló')
    );
}

function debePreguntarTicket(from, respuesta) {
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
        respuesta === MENSAJE_CIERRE ||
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

function esSaludoInicio(t) {
    if (esComandoPausar(t)) return false;
    return (
        t === 'hola' ||
        t.startsWith('hola ') ||
        t.includes('menu') ||
        t.includes('buenas') ||
        t === 'hi' ||
        t === 'inicio'
    );
}

function esSalir(t) {
    return t === 'salir' || t === 'exit' || t === 'salir menu';
}

function romperCiclo(from) {
    asesor.cerrarSesion(from);
    citas.cerrarSesion(from);
    citas.cerrarSesionAdmin(from);
    clientesbot.cerrarSesion(from);
    pagos.cerrarSesion(from);
    esperaAsesor.delete(from);
    esperaCitaCotizacion.delete(from);
    esperaCierre.delete(from);
    esperaGracias.delete(from);
    esperaEncuesta.delete(from);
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
    return (
        s === 'no solo reactivar' ||
        s === 'solo reactivar' ||
        s === 'reactivar' ||
        s === 'no cierro' ||
        s.startsWith('reactivar ') ||
        s.startsWith('no solo reactivar ') ||
        s.startsWith('solo reactivar ')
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
    if (idsEnviadosPorBot.has(id)) return true;
    const from = String(msg.from || '');
    const lid = serializado(client.info?.wid?.lid);
    if (lid && from === lid) return true;
    const body = String(msg.body || '');
    if (!body) return enviandoBot > 0;
    const ahora = Date.now();
    for (const u of ultimoEnvioBot.values()) {
        if (u && u.body === body && ahora - u.t < 12000) return true;
    }
    return false;
}

function pausarChat(id, motivo) {
    if (!esIdCliente(id)) return false;
    cancelarInactividad(id);
    romperCiclo(id);
    const ya = estaPausado(id);
    pausaPorChat.set(id, true);
    const raw = String(id);
    const diez = diezDeId(id);
    // No usar últimos 10 de un @lid (no son el teléfono real)
    if (!raw.endsWith('@lid') && diez.length === 10) {
        pausaPorDiez.set(diez, true);
        bumpGeneracion(`diez:${diez}`);
    }
    bumpGeneracion(id);
    if (!ya) console.log(`Pausa ON (${motivo}): ${id}`);
    else console.log(`Pausa refresh (${motivo}): ${id}`);
    return true;
}

function pausarChats(ids, motivo) {
    let ok = false;
    for (const id of ids) {
        if (pausarChat(id, motivo)) ok = true;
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
    const diez = diezDeId(id);
    const estaba = estaPausado(id);
    pausaPorChat.set(id, false);
    if (diez.length === 10) {
        pausaPorDiez.delete(diez);
        borrarEsperaCierre(diez);
        for (const [k] of pausaPorChat) {
            if (diezDeId(k) === diez) pausaPorChat.set(k, false);
        }
    }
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
    let sol =
        db.ultimaSolicitudPorTelefono(dest) ||
        [...lista].map((x) => db.ultimaSolicitudPorTelefono(x)).find(Boolean);
    if (!sol || sol.estado !== db.ESTADO_TICKETS.ABIERTO) {
        const r = db.asegurarTicketAbierto({
            telefono: dest,
            nombre: sol?.nombre || sol?.name || 'Cliente',
            descripcion: 'Atención admin / bot pausado en el chat'
        });
        if (r.ok) sol = r.ticket;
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
    const pregunta =
        `⏸ Bot apagado en este chat.\n\n` +
        `🎫 Ticket DB: folio *${folio}* | name *${nombre}* | estado *abierto*\n` +
        `WhatsApp: *${telefono}*\n\n` +
        `¿Cierro este ticket?\n` +
        `• *SI cierro* — cierra en DB (estado=cerrado) y reactiva el bot\n` +
        `• *NO solo reactivar* — reactiva el bot sin cerrar\n` +
        `• *seguir* — sigo atendiendo (bot sigue apagado)\n\n` +
        (esperaConfirmCierre.size > 3 ? `Si hay varios: *SI cierro folio ${folio}*\n` : '');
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
    if (!yaPendiente) {
        await pedirConfirmacionCierreTicket(clientes);
    } else if (!yaPausado) {
        console.log(`Pausa nueva con confirmación ya pendiente (${motivo})`);
    }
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

function elegirRespuesta(texto) {
    const t = normalizar(texto);

    if (menusBot.menuPorProducto()) {
        const prodMenu = menusBot.productoPorOpcion(t) || buscarProducto(t);
        if (prodMenu) {
            console.log('if -> producto', prodMenu.nombre);
            return textoProducto(prodMenu);
        }
    }

    if (esOpcion(t, 1) || t.includes('servicio')) {
        console.log('if -> servicios');
        return RESPUESTAS.servicios;
    } else if (t.includes('cotizacion') || t.includes('cotizar')) {
        console.log('if -> cotizacion');
        return RESPUESTAS.cotizacion;
    } else if (
        esOpcion(t, 2) ||
        t.includes('precio') ||
        t.includes('costo') ||
        t.includes('cuanto')
    ) {
        console.log('if -> precios');
        return RESPUESTAS.precios;
    } else if (
        esOpcion(t, 3) ||
        t.includes('horario') ||
        t.includes('cuando abren') ||
        t.includes('a que hora')
    ) {
        console.log('if -> horario');
        return conEstadoHorario(RESPUESTAS.horario);
    } else if (
        esOpcion(t, 4) ||
        t.includes('contacto') ||
        t.includes('correo') ||
        t.includes('asesor')
    ) {
        console.log('if -> asesor/contacto');
        return RESPUESTAS.asesor;
    } else if (menusBot.esDemo() && buscarProducto(t)) {
        const prod = buscarProducto(t);
        console.log('if -> producto', prod && prod.nombre);
        return textoProducto(prod);
    } else if (menusBot.esDemo() && menusBot.esPreguntaMarca(t)) {
        console.log('if -> descripcion');
        return RESPUESTAS.descripcion;
    } else if (
        !menusBot.esDemo() &&
        (t.includes('sitio web') ||
            t.includes('pagina web') ||
            t.includes('chatbot') ||
            t.includes('automatizacion') ||
            t.includes('contenido') ||
            t.includes('plan inicial') ||
            (t.includes('ads') && (t.includes('facebook') || t.includes('instagram') || t.includes('contenido') || t.includes('plan'))))
    ) {
        const prod = buscarProducto(t);
        console.log('if -> producto', prod && prod.nombre);
        return prod ? textoProducto(prod) : RESPUESTAS.servicios;
    } else if (
        !menusBot.esDemo() &&
        (t.includes('que ofrecen') ||
            t.includes('quienes son') ||
            t.includes('quien eres') ||
            t.includes('que es ajustech') ||
            t.includes('de que se trata') ||
            t.includes('a que se dedica'))
    ) {
        console.log('if -> descripcion');
        return RESPUESTAS.descripcion;
    } else if (
        t.includes('hola') ||
        t.includes('menu') ||
        t.includes('buenas') ||
        t === 'hi' ||
        t === 'inicio'
    ) {
        console.log('if -> menu');
        return conEstadoHorario(MENU);
    }

    console.log('if -> limitado (no coincidio)');
    return RESPUESTAS.limitado;
}

async function enviar(destino, texto, opts = {}) {
    // forzar = permite enviar a fam/exclusivos; respetarPausa = aún así calla si admin silenció el chat
    const ignoraPausa = Boolean(opts.forzar) && !opts.respetarPausa;
    if (!ignoraPausa && estaPausado(destino)) {
        console.log(`Envío bloqueado (chat pausado por admin): ${destino}`);
        return false;
    }
    if (!opts.forzar && (exclusivos.esExclusivo(destino) || telfam.esFamBot(destino))) {
        console.log(`Envío negocio bloqueado (exclusivo/fam): ${destino}`);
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
                if (ids.has(destino) || origen.from === destino) {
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
    const clave = msg.fromMe
        ? `me:${serializado(msg.to || msg.id?.remote || msg.from)}`
        : `in:${String(msg.from || '')}`;
    const prev = colaResponder.get(clave) || Promise.resolve();
    const next = prev.then(
        () => responder(msg),
        () => responder(msg)
    );
    colaResponder.set(clave, next.catch(() => {}));
    return next;
}


async function responder(msg) {
    if (yaRespondido(msg)) return;

    let texto = normalizar(msg.body);
    if (!texto) return;

    if (yaRespondido(msg)) return;
    marcarRespondido(msg);
    const id = idMensaje(msg);

    if (!msg.fromMe) ultimoMsgCliente = msg;

    if (msg.fromMe) {
        if (fueEnvioDelBot(msg)) return;
        notificaciones.registrarIdAdmin(msg.from);

        if (esComandoPausar(texto) || esComandoReanudar(texto)) {
            respondidos.add(id);
            const destinos = destinosClienteReales(await idsDeEsteMensaje(msg));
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

        if (idsEnviadosPorBot.has(id) || fueEnvioDelBot(msg)) return;
        const dest = chatId(msg);
        const destinosMsg = destinosClienteReales(await idsDeEsteMensaje(msg));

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
                const okC = await enviar(notificaciones.destino() || msg.from, out, {
                    forzar: true
                });
                if (!okC) respondidos.delete(id);
            }
            return;
        }

        if (citas.tieneEsperaLlegada() && notificaciones.esAdmin(dest)) {
            const outL = citas.manejarConfirmLlegadaAdmin(texto);
            if (outL) {
                respondidos.add(id);
                const okLleg = await enviar(notificaciones.destino() || msg.from, outL, {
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
                const okP = await enviar(notificaciones.destino() || msg.from, out, { forzar: true });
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
                const okCl = await enviar(notificaciones.destino() || msg.from, out, {
                    forzar: true
                });
                if (!okCl) respondidos.delete(id);
            }
            return;
        }

        if (menusBot.quiereVerComandosBot(texto)) {
            respondidos.add(id);
            const okCmdBot = await enviar(
                notificaciones.destino() || msg.from,
                menusBot.textoComandosBot(),
                { forzar: true }
            );
            if (!okCmdBot) respondidos.delete(id);
            return;
        }

        if (comandosAdmin.quiereVerComandos(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede ver los comandos.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: ver comandos (fromMe)');
            const okCmd = await enviar(
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
                textoHealthBot(),
                { forzar: true }
            );
            if (!okHb) respondidos.delete(id);
            return;
        }

        if (checkbots.debeInterceptar(texto)) {
            console.log('Admin principal: dar altas (fromMe)', texto);
            await manejarDarAltasAdmin(texto, notificaciones.chatAdmin(), id);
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
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede ver clientes.',
                    { forzar: true }
                );
                return;
            }
            const okC = await enviar(
                notificaciones.destino() || msg.from,
                clientesbot.textoListaAdmin(),
                { forzar: true }
            );
            if (!okC) respondidos.delete(id);
            return;
        }

        if (pagos.quiereVerPagos(texto) || pagos.quiereRegistrarPagos(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede ver o registrar pagos.',
                    { forzar: true }
                );
                return;
            }
            const destPago = notificaciones.destino() || msg.from;
            if (pagos.quiereRegistrarPagos(texto)) {
                const okP = await enviar(destPago, pagos.iniciar(destPago), { forzar: true });
                if (!okP) respondidos.delete(id);
                return;
            }
            const okP = await enviar(destPago, pagos.textoListaPagos(), { forzar: true });
            if (!okP) respondidos.delete(id);
            return;
        }

        if (lineasAdmin.esComandoLineas(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            // Solo el admin dueño (5652395987), aunque escriba fromMe en ESA línea
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                console.log('Comando bots denegado: no es admin principal', propio, msg.from);
                await enviar(
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede ver o cambiar bots activos/inactivos.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: comando líneas (fromMe)', texto);
            const respuestaLineas = await lineasAdmin.manejarComando(texto);
            const okL = await enviar(
                notificaciones.destino() || msg.from,
                respuestaLineas || 'No se pudo procesar el comando de líneas.',
                { forzar: true }
            );
            if (!okL) respondidos.delete(id);
            return;
        }

        if (tickets.quiereTickets(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdminPrincipal(propio) && !notificaciones.esAdminPrincipal(msg.from)) {
                await enviar(
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede ver tickets abiertos/cerrados.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: tickets (fromMe)');
            const okT = await enviar(
                notificaciones.destino() || msg.from,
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
                    notificaciones.destino() || msg.from,
                    'Solo el admin principal puede cerrar tickets.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin principal: cerrar tickets (fromMe)', texto);
            const okC = await enviar(
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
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
                    notificaciones.destino() || msg.from,
                    'Solo un admin puede agregar citas manuales.',
                    { forzar: true }
                );
                return;
            }
            const destCita = notificaciones.destino() || msg.from;
            console.log('Admin: agregar cita manual (fromMe)');
            const okA = await enviar(destCita, citas.iniciarAgregarCitaAdmin(destCita), {
                forzar: true
            });
            if (!okA) respondidos.delete(id);
            return;
        }

        if (citas.quiereChance(texto)) {
            respondidos.add(id);
            const propio = client.info?.wid?.user || '';
            if (!notificaciones.esAdmin(propio) && !notificaciones.esAdmin(msg.from)) {
                await enviar(
                    notificaciones.destino() || msg.from,
                    'Solo un admin puede usar el flujo *chance*.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin: chance (fromMe)', texto);
            const okCh = await enviar(
                notificaciones.destino() || msg.from,
                citas.iniciarChanceAdmin(notificaciones.destino() || msg.from, msg.body),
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
                    notificaciones.destino() || msg.from,
                    'Solo el operador de barbería puede iniciar esa cancelación.',
                    { forzar: true }
                );
                return;
            }
            const okCb = await enviar(
                notificaciones.destino() || msg.from,
                citas.iniciarCancelarBarberoAdmin(notificaciones.destino() || msg.from),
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
                    notificaciones.destino() || msg.from,
                    'Solo un admin puede cancelar citas por folio.',
                    { forzar: true }
                );
                return;
            }
            console.log('Admin: cancelar cita (fromMe)', texto);
            const okCa = await enviar(
                notificaciones.destino() || msg.from,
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
                notificaciones.destino() || msg.from,
                citas.textoCitasConcluidas(),
                { forzar: true }
            );
            if (!okCon) respondidos.delete(id);
            return;
        }

        if (esComandoBoletin(texto)) {
            respondidos.add(id);
            console.log('Admin: enviar info (boletín)');
            await mandarBoletinAdmin(notificaciones.destino() || msg.from);
            return;
        }
        if (esComandoVerLista(texto)) {
            respondidos.add(id);
            await enviar(notificaciones.destino() || msg.from, listaInfo.textoLista(), {
                forzar: true
            });
            return;
        }
        if (esComandoAgregarLista(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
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
            const reporte = notificaciones.destino() || msg.from;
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
            await enviar(notificaciones.destino() || msg.from, exclusivos.textoLista(), {
                forzar: true
            });
            return;
        }
        if (exclusivos.quiereAgregarExclusivo(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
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
                    ? `🚫 Exclusivo agregado → usa bot familiar (sin menú negocio). Total: ${r.total}`
                    : `🚫 ${r.error}`,
                { forzar: true }
            );
            return;
        }
        if (exclusivos.quiereQuitarExclusivo(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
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

        if (telfam.quiereVerFam(texto)) {
            respondidos.add(id);
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            await enviar(notificaciones.destino() || msg.from, telfam.textoLista(), {
                forzar: true
            });
            return;
        }
        if (telfam.quiereAgregarFam(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            const numCmd = telfam.extraerNumeroDeComando(texto);
            const target = numCmd || dest;
            if (!target || (!numCmd && notificaciones.esAdmin(dest))) {
                await enviar(
                    reporte,
                    'chat del contacto *agregar fam*, o usa *fam 5512345678* / *activar fambot 5512345678*.',
                    { forzar: true }
                );
                return;
            }
            const r = telfam.agregar(target);
            if (r.ok && String(dest).endsWith('@lid')) {
                const tel = numCmd || r.entry?.telefono;
                if (tel) telfam.vincularLid(tel, dest);
                else await enriquecerIdsConTelefono(new Set([dest]));
            }
            await enviar(
                reporte,
                r.ok
                    ? `👨‍👩‍👧 Fam bot agregado. Total: ${r.total}`
                    : `👨‍👩‍👧 ${r.error}`,
                { forzar: true }
            );
            return;
        }
        if (telfam.quiereQuitarFam(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
            if (!notificaciones.esAdmin(client.info?.wid?.user || '') && !notificaciones.esAdmin(msg.from)) {
                return;
            }
            const numCmd = telfam.extraerNumeroDeComando(texto);
            const target = numCmd || dest;
            if (!target || (!numCmd && notificaciones.esAdmin(dest))) {
                await enviar(reporte, 'Indica: *quitar fam 5512345678*', { forzar: true });
                return;
            }
            const r = telfam.quitar(target);
            await enviar(
                reporte,
                r.ok
                    ? `✨ Quitado de fam bot. Total: ${r.total}`
                    : `✨ ${r.error}`,
                { forzar: true }
            );
            return;
        }

        // Cualquier mensaje tuyo en el chat del cliente = bot se apaga SOLO ahí
        if (destinosMsg.size) {
            await pausarYAvisarAdmin(destinosMsg, 'admin escribe en el chat');
            await new Promise((r) => setTimeout(r, 250));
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

    const idsCliente = await enriquecerIdsConTelefono(idsDeEsteChat(msg));
    const genAntes = generacionDeIds(idsCliente);
    const actor = enGrupo ? msg.author || msg.from : msg.from;
    const pausado =
        algunIdPausado(idsCliente) ||
        algunIdPausado([actor]) ||
        chatEstaPausado(msg);

    // Fam bot / exclusivos → bot familiar (no menú de negocio)
    if (
        fambot.esFamilia(actor) ||
        fambot.algunoFamilia(idsCliente) ||
        exclusivos.esExclusivo(actor) ||
        exclusivos.algunoExclusivo(idsCliente)
    ) {
        respondidos.add(id);
        const esFam = fambot.esFamilia(actor) || fambot.algunoFamilia([actor, ...idsCliente]);
        if (!esFam) {
            console.log(`Exclusivo, sin bot: ${actor}`);
            return;
        }
        // Misma regla que negocio: si tú escribes en ese chat, el bot se calla
        if (pausado) {
            console.log(`Fam bot silenciado (pausa admin): ${actor} → ${msg.from}`);
            cancelarInactividad(msg.from);
            return;
        }
        if (enGrupo) {
            // En grupo, familia solo si mencionaron (ya validado)
        }
        console.log(`Fam bot: ${actor} → ${msg.from}`);
        const fam = fambot.manejar(actor, msg.body);
        if (fam) {
            const okF = await enviar(msg.from, fam, { forzar: true, respetarPausa: true });
            if (!okF) respondidos.delete(id);
        }
        return;
    }

    // Admin confirma cierre desde el chat de notificaciones (no fromMe en el cliente)
    if (notificaciones.esAdminPrincipal(msg.from) && (await intentarConfirmarCierreAdmin(texto, null))) {
        respondidos.add(id);
        return;
    }

    if (notificaciones.esAdminPrincipal(msg.from) && citas.tieneEsperaLlegada()) {
        const outL = citas.manejarConfirmLlegadaAdmin(texto);
        if (outL) {
            respondidos.add(id);
            const okLleg = await enviar(msg.from, outL, { forzar: true });
            if (!okLleg) respondidos.delete(id);
            return;
        }
    }

    if (pausado || chatEstaPausado(msg) || algunIdPausado(idsCliente)) {
        respondidos.add(id);
        console.log(`Silencio, admin atiende: ${msg.from}`);
        return;
    }
    if (menusBot.esDemo()) {
        if (menusBot.esEcoPropio(texto)) return;
    } else if (texto.includes('chatbot de ajustech')) return;

    if (
        esSaludoInicio(texto) &&
        !citas.tieneSesion(msg.from) &&
        !citas.tieneSesionAdmin(msg.from) &&
        !asesor.tieneSesion(msg.from) &&
        !clientesbot.tieneSesion(msg.from) &&
        !pagos.tieneSesion(msg.from)
    ) {
        romperCiclo(msg.from);
        cancelarInactividad(msg.from);
        respondidos.add(id);
        console.log('if -> hola / menu');
        const okHola = await enviar(msg.from, textoMenu());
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
                respuestaGracias =
                    '✨ Lamentamos no haberte ayudado del todo.\n\n' +
                    (menusBot.esBarberia()
                        ? mensajeAyudaBarberia()
                        : '¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.');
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
            console.log(`Ticket a encuesta: ${msg.from}`);
            try {
                db.cerrarTicketsAbiertosPorTelefono(msg.from);
            } catch (_) {
                /* ignore */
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
    if (esSalir(texto)) {
        romperCiclo(msg.from);
        console.log('if -> salir al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        if (ok) programarInactividad(msg.from);
        return;
    }
    const enProceso =
        asesor.tieneSesion(msg.from) ||
        citas.tieneSesion(msg.from) ||
        citas.tieneSesionAdmin(msg.from) ||
        clientesbot.tieneSesion(msg.from) ||
        pagos.tieneSesion(msg.from) ||
        esperaAsesor.has(msg.from) ||
        esperaCitaCotizacion.has(msg.from) ||
        esperaGracias.has(msg.from) ||
        esperaEncuesta.has(msg.from);
    if (texto === 'cancelar' && enProceso && !citas.enModoCancelar(msg.from)) {
        romperCiclo(msg.from);
        console.log('if -> cancelar al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const okSalir = await enviar(msg.from, respuesta);
        if (!okSalir) respondidos.delete(id);
        if (okSalir) programarInactividad(msg.from);
        return;
    }
    if (asesor.tieneSesion(msg.from)) {
        respuesta = asesor.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesion(msg.from)) {
        respuesta = citas.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesionAdmin(msg.from)) {
        respuesta = citas.manejarAdmin(msg.from, msg.body);
    }
    if (!respuesta && clientesbot.tieneSesion(msg.from)) {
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
    if (menusBot.quiereVerComandosBot(texto)) {
        respondidos.add(id);
        const okCmdBot = await enviar(msg.from, menusBot.textoComandosBot());
        if (!okCmdBot) respondidos.delete(id);
        return;
    }
    if (comandosAdmin.quiereVerComandos(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdminPrincipal(msg.from)) {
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
    if (quiereHealthBot(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const okHb = await enviar(msg.from, textoHealthBot(), { forzar: true });
        if (!okHb) respondidos.delete(id);
        return;
    }
    if (
        checkbots.debeInterceptar(texto) &&
        notificaciones.esAdminPrincipal(msg.from)
    ) {
        console.log('Admin principal: dar altas', texto);
        await manejarDarAltasAdmin(texto, notificaciones.chatAdmin(), id);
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
    if (pagos.quiereRegistrarPagos(texto) && notificaciones.esAdminPrincipal(msg.from)) {
        respondidos.add(id);
        const okP = await enviar(msg.from, pagos.iniciar(msg.from));
        if (!okP) respondidos.delete(id);
        if (okP) programarInactividad(msg.from);
        return;
    }
    if (pagos.quiereVerPagos(texto) && notificaciones.esAdminPrincipal(msg.from)) {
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
                ? `🚫 Exclusivo agregado → bot familiar (sin menú negocio). Total: ${r.total}`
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
    if (telfam.quiereVerFam(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const okF = await enviar(msg.from, telfam.textoLista());
        if (!okF) respondidos.delete(id);
        return;
    }
    if (telfam.quiereAgregarFam(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const numCmd = telfam.extraerNumeroDeComando(texto);
        if (!numCmd) {
            await enviar(msg.from, 'Para agregar: *fam 5512345678* o *activar fambot 5512345678*');
            return;
        }
        const r = telfam.agregar(numCmd);
        await enviar(
            msg.from,
            r.ok ? `👨‍👩‍👧 Fam bot agregado. Total: ${r.total}` : `👨‍👩‍👧 ${r.error}`
        );
        return;
    }
    if (telfam.quiereQuitarFam(texto) && notificaciones.esAdmin(msg.from)) {
        respondidos.add(id);
        const numCmd = telfam.extraerNumeroDeComando(texto);
        if (!numCmd) {
            await enviar(msg.from, 'Indica: *quitar fam 5512345678*');
            return;
        }
        const r = telfam.quitar(numCmd);
        await enviar(
            msg.from,
            r.ok ? `✨ Quitado de fam bot. Total: ${r.total}` : `✨ ${r.error}`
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
        if (notificaciones.esAdmin(msg.from)) {
            console.log('if -> agenda semana admin');
            respuesta = citas.textoAgendaSemanaAdmin();
        } else {
            respuesta =
                'Escribe *mis citas* para ver tus citas.\n\n' +
                (menusBot.esBarberia()
                    ? mensajeAyudaBarberia()
                    : '¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.');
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
        if (notificaciones.esAdmin(msg.from)) {
            console.log('if -> agenda mes admin');
            respuesta = citas.textoAgendaMesAdmin();
        } else {
            respuesta =
                'Escribe *mis citas* para ver tus citas.\n\n' +
                (menusBot.esBarberia()
                    ? mensajeAyudaBarberia()
                    : '¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.');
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
        if (notificaciones.esAdmin(msg.from)) {
            console.log('if -> agenda admin');
            respuesta = citas.textoAgendaAdmin();
        } else {
            respuesta =
                'Escribe *mis citas* para ver tus citas.\n\n' +
                (menusBot.esBarberia()
                    ? mensajeAyudaBarberia()
                    : '¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.');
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
        if (!notificaciones.esAdmin(msg.from)) {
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
        if (!notificaciones.esAdmin(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo un admin puede agregar citas manuales.\nEscribe *5* o *agendar* para reservar la tuya.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: agregar cita manual');
        const okA = await enviar(msg.from, citas.iniciarAgregarCitaAdmin(msg.from));
        if (!okA) respondidos.delete(id);
        return;
    }
    if (citas.quiereChance(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdmin(msg.from)) {
            const okDen = await enviar(
                msg.from,
                'Solo un admin puede usar *chance*.\nEscribe *5* o *agendar* si quieres reservar una cita.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        console.log('Admin: chance', texto);
        const okCh = await enviar(msg.from, citas.iniciarChanceAdmin(msg.from, msg.body));
        if (!okCh) respondidos.delete(id);
        return;
    }
    if (citas.quiereCancelarBarbero(texto)) {
        respondidos.add(id);
        const puedeOperarBarberia = menusBot.esBarberia() && (msg.fromMe || notificaciones.esAdmin(msg.from));
        if (!notificaciones.esAdmin(msg.from) && !puedeOperarBarberia) {
            const okDen = await enviar(
                msg.from,
                'Solo el operador de barbería puede iniciar esa cancelación.'
            );
            if (!okDen) respondidos.delete(id);
            return;
        }
        const okCb = await enviar(msg.from, citas.iniciarCancelarBarberoAdmin(msg.from));
        if (!okCb) respondidos.delete(id);
        return;
    }
    if (citas.quiereCancelarCitaAdmin(texto)) {
        respondidos.add(id);
        if (!notificaciones.esAdmin(msg.from)) {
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
        if (notificaciones.esAdmin(msg.from)) {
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
    if (asesor.tieneSesion(msg.from)) {
        respuesta = asesor.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesion(msg.from)) {
        respuesta = citas.manejar(msg.from, msg.body);
    }
    if (!respuesta && citas.tieneSesionAdmin(msg.from)) {
        respuesta = citas.manejarAdmin(msg.from, msg.body);
    }
    if (!respuesta && clientesbot.tieneSesion(msg.from)) {
        respuesta = clientesbot.manejar(msg.from, msg.body);
    }
    if (!respuesta && pagos.tieneSesion(msg.from)) {
        respuesta = pagos.manejar(msg.from, msg.body);
    }
    if (!respuesta && esperaAsesor.has(msg.from)) {
        esperaAsesor.delete(msg.from);
        const nombreBarbero = barberoAyuda(texto);
        if (nombreBarbero) {
            console.log('if -> ayuda barberia por nombre');
            respuesta = iniciarAyudaBarberia(msg.from, nombreBarbero);
        } else if (esConfirmacionContinuar(texto) || texto.includes('asesor')) {
            console.log('if -> asesor desde fuera de menu');
            respuesta = menusBot.esBarberia()
                ? mensajeAyudaBarberia()
                : asesor.iniciar(msg.from);
            if (menusBot.esBarberia()) esperaAsesor.add(msg.from);
        } else if (esSaludoInicio(texto) || texto === 'menu') {
            console.log('if -> menu desde fuera de opciones');
            respuesta = textoMenu();
        } else if (menusBot.esNegacion(texto)) {
            respuesta = menusBot.esBarberia()
                ? 'De acuerdo. Escribe *menú* para ver opciones o *mis citas* para revisar tus reservas.'
                : 'De acuerdo. Escribe *menú* para ver las opciones, o *SI* para un asesor.';
        } else if (menusBot.esBarberia()) {
            respuesta = mensajeAyudaBarberia();
            esperaAsesor.add(msg.from);
        }
    }
    if (!respuesta && esperaCitaCotizacion.has(msg.from)) {
        esperaCitaCotizacion.delete(msg.from);
        if (esConfirmacionContinuar(texto) || texto.includes('agendar')) {
            console.log('if -> cita desde cotizacion');
            respuesta = citas.iniciar(msg.from);
        } else if (menusBot.esNegacion(texto)) {
            respuesta = 'De acuerdo. Escribe *menú* si necesitas otra cosa.';
        }
    }
    if (!respuesta) {
        // --- Cancelar / agendar / reagendar ---
        respuesta = citas.cancelarPorFolio(msg.from, texto);
    }
    if (!respuesta) {
        if (citas.quiereMisCitas(texto)) {
            respuesta = citas.textoMisCitas(msg.from);
        } else if (menusBot.esDemo() && !notificaciones.esAdmin(msg.from) && pagos.quiereVerMisPagos(texto)) {
            respuesta = pagos.textoMisPagos(msg.from);
        } else if (citas.quiereCancelar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            respuesta = citas.iniciarCancelar(msg.from);
        } else if (
            menusBot.esBarberia() &&
            (texto === '7' || texto.includes('reagendar') || texto.includes('mover cita'))
        ) {
            respuesta = 'En esta barbería no manejamos reagendar.\n\nEscribe *6* para cancelar o *5* para sacar una cita nueva.';
        } else if (citas.quiereReagendar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            respuesta = citas.iniciarReagendar(msg.from);
        } else if (citas.quiereAgendar(texto)) {
            esperaCitaCotizacion.delete(msg.from);
            respuesta = citas.iniciar(msg.from);
        } else if (!menusBot.esDemo() && clientesbot.quiereYaSoyCliente(texto)) {
            console.log('if -> ya soy cliente');
            respuesta = clientesbot.iniciar(msg.from);
        } else if (
            (!menusBot.menuPorProducto() && esOpcion(texto, 4)) ||
            texto.includes('contacto') ||
            texto.includes('asesor')
        ) {
            console.log('if -> iniciar solicitud asesor');
            const nombreBarbero = barberoAyuda(texto);
            respuesta = menusBot.esBarberia()
                ? (nombreBarbero
                    ? iniciarAyudaBarberia(msg.from, nombreBarbero)
                    : mensajeAyudaBarberia())
                : asesor.iniciar(msg.from);
            if (menusBot.esBarberia() && !nombreBarbero) esperaAsesor.add(msg.from);
        } else {
            respuesta = elegirRespuesta(msg.body);
            if (respuesta === RESPUESTAS.limitado) {
                esperaAsesor.add(msg.from);
            }
            if (menusBot.esDemo()) {
                if (
                    texto.includes('cotizacion') ||
                    texto.includes('cotizar') ||
                    buscarProducto(texto) ||
                    menusBot.productoPorOpcion(texto)
                ) {
                    esperaCitaCotizacion.add(msg.from);
                }
            } else if (
                texto.includes('cotizacion') ||
                texto.includes('cotizar') ||
                texto.includes('sitio web') ||
                texto.includes('pagina') ||
                texto.includes('pagina web') ||
                texto.includes('chatbot') ||
                texto.includes('automatizacion') ||
                texto.includes('automatizar') ||
                texto.includes('contenido') ||
                texto.includes('plan inicial') ||
                texto.includes('ads')
            ) {
                esperaCitaCotizacion.add(msg.from);
            }
        }
    }

    if (!respuesta) {
        console.log('if -> limitado (sin respuesta)');
        respuesta = RESPUESTAS.limitado;
        esperaAsesor.add(msg.from);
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

    const ok = await enviar(msg.from, respuesta);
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
if (chromePath) {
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
const AUTH_PATH = phones.AUTH_ROOT;
phones.migrarSesionLegacy('bot1');
const sesionExiste = phones.sesionExiste(CLIENT_ID);
const pairPhone =
    linea.pairPhone || (CLIENT_ID === 'bot1' ? credentials.pairPhone() : '');
const forzarCodigo =
    process.env.WA_PAIRING === '1' ||
    process.env.WA_PAIRING === 'true' ||
    process.argv.includes('--pairing');
const usarCodigoEmparejamiento = Boolean(pairPhone) && (forzarCodigo || !sesionExiste);

console.log('[vinculacion] Producción multi-línea | máximo:', phones.MAX_PHONES);
console.log('[vinculacion] Línea:', CLIENT_ID, '|', linea.label);
console.log('[vinculacion] Sesión LocalAuth:', phones.sessionDir(CLIENT_ID));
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
        console.log(`[vinculacion][${CLIENT_ID}] Cargando WhatsApp Web... (${esperaSegundos}s)`);
    }
}, 8000);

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

const client = new Client(clientOptions);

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
    const bonito = String(code || '').replace(/(.{4})/g, '$1-').replace(/-$/, '');
    ultimoCodigo = bonito;
    vinculacionPendiente = true;
    console.log('\n========== CÓDIGO DE VINCULACIÓN ==========');
    console.log(`[vinculacion][${CLIENT_ID}] Línea: ${linea.label}`);
    console.log(`[vinculacion][${CLIENT_ID}] Número: ${pairPhone}`);
    console.log(`[vinculacion][${CLIENT_ID}] Código: ${bonito}`);
    console.log(`[vinculacion][${CLIENT_ID}] Código crudo:`, code);
    console.log('[vinculacion] En el celular:');
    console.log('  WhatsApp > Dispositivos vinculados > Vincular con número de teléfono');
    console.log(`  Escribe: ${bonito}`);
    console.log('[vinculacion] El código se renueva solo cada ~3 min si no lo usas.\n');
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
    console.log(`[vinculacion][${CLIENT_ID}] Método: ${usarCodigoEmparejamiento ? 'código de emparejamiento' : 'sesión/QR'}`);
    console.log('Hora México:', getTime());
    console.log(mensajeEstadoHorarioActual());
    console.log(
        menusBot.esDemo()
            ? `Menú demo: ${menusBot.resumen()}`
            : 'Menú: 1 Servicios | 2 Precios | 3 Horario | 4 Contacto | 5 Agendar | 6 Cancelar | 7 Reagendar'
    );
    console.log('Tablas por bot (citas/tickets separados):');
    console.table(db.resumenTablasBots());
    console.log('Citas agendadas en DB:', db.totalCitas(), `(${db.tablaCitas()})`);
    console.log('Estados:', db.ESTADO_CITAS);
    console.log('Resumen estados:', db.resumenEstados());
    console.log(`Tabla ${db.tablaCitas()} (id | name | hora | dia | estado):`);
    console.table(db.listarFilas());
    console.log(`Recordatorio de citas: ${CITAS_RECORDATORIO} min antes`);
    console.log(`Cierre por inactividad: ${INACTIVIDAD_MS / 60000} min. Luego pregunta si concluyen/cierran el ticket (espera ${CIERRE_ESPERA_MS / 60000} min).`);
    console.log('Admin: *comandos* / *ver comandos* = lista de comandos admin.');
    console.log('Admin: *bots* / *lineas* = ver prendidos/apagados. *prender bot2 52155... Sucursal* / *apagar bot2*.');
    console.log('Admin: *agregar info* en un chat lo mete a la lista. *ver lista* la muestra. *enviar info* manda el boletín SOLO a esa lista.');
    console.log('Admin: *exclusivos* = no entran al bot. *fam* / *familia* = bot familiar (telfambot).');
    console.log('Grupos: el bot ignora el chat; solo responde si lo *mencionan* (@).');
    console.log('Admin: *fam 55...* / *agregar fam* | *quitar fam 55...*');
    console.log('Admin: *clientes* = tabla clientesbots (nombre, negocio, fecha de pago, pago anterior).');
    console.log('Admin: *registrar pagos* = pide nombre, folio y teléfono. *pagos* = lista.');
    console.log('Admin: *citas* / *agenda* = agendadas. *horarios* / *horarios hoy*. *agregar cita* = alta manual.');
    console.log('Admin: *chance alex* / *chance juan* / *chance luis* = ocupa 15 min un espacio rápido.');
    console.log('Admin: a la hora de la cita pregunta si llegó (*SI*/*OK* o *NO*). Si no llegó, pregunta si libera el espacio.');
    console.log('Admin: *concluidas* / *estado citas* / *citas concluidas*.');
    console.log('Admin: *cancelar cita 5* / *cancelar citas 3 7* / *cancelarcitas 1,2* / *cancelar folio 5*.');
    console.log('Admin: *tickets* = abiertos y cerrados (solo tú).');
    console.log('Admin: *cerrar folio 5* / *cerrarfolios 1 2 3* = cerrar por folio.');
    console.log('Admin: *botchats* / *chats pausados* = ver chats con bot apagado.');
    console.log('Admin: *hola que tal* (o cualquier mensaje tuyo) apaga el bot SOLO en ese chat.');
    console.log('Admin: al terminar *quedo pendiente de mi parte es todo* → te pregunta cerrar ticket (número + folio).');
    console.log('Admin: responde *SI cierro* | *NO solo reactivar* | *seguir*\n');
    console.log('Admin: *dar altas* = elige bot2/bot3/bot4, te pide el teléfono y te manda el código a este chat.');
    console.log('Admin: *apagar altas* = cierra emparejamiento (bot2–bot4). *apagar altas bot2*.');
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

client.on('message', async (msg) => {
    console.log(`[message][${CLIENT_ID}] ${msg.from} tipo=${msg.type} body=${JSON.stringify(msg.body)}`);
    await encolarResponder(msg);
});

client.on('message_create', async (msg) => {
    console.log(`[create][${CLIENT_ID}] fromMe=${msg.fromMe} ${msg.from} body=${JSON.stringify(msg.body)}`);
    // Incoming ya entra por `message`. Si también pasa por create, el ciclo de citas
    // avanza dos pasos con un solo texto y se mandan mensajes duplicados.
    if (!msg.fromMe) return;
    await encolarResponder(msg);
});

console.log(`[vinculacion][${CLIENT_ID}] Llamando client.initialize()...`);
client.initialize().catch((err) => {
    clearInterval(waitTimer);
    console.error(`[vinculacion][${CLIENT_ID}] No se pudo iniciar el cliente:`, err);
});
