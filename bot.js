const fs = require('fs');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { getTime, mensajeEstadoHorario, CITAS_RECORDATORIO } = require('./indextime');
const db = require('./db');
const citas = require('./citas');
const stock = require('./stock');
const notificaciones = require('./notificaciones');
const asesor = require('./datos_solicitud_asesor');
const listaInfo = require('./lista_info');

function textoStock() {
    return Object.values(stock)
        .map((p) => `• ${p.nombre}: ${p.descripcion} — $${p.precio}`)
        .join('\n');
}

function textoProducto(p) {
    return (
        `✨ ${p.nombre}\n` +
        `${p.descripcion}\n` +
        `Precio de referencia: $${p.precio}\n\n` +
        '¿Te gustaría agendar una cita para cotizar? Escribe *SI* o *cotizar*.'
    );
}

function buscarProducto(t) {
    if (t.includes('sitio web') || t.includes('pagina web') || t.includes('pagina')) {
        return stock['3'];
    }
    if (t.includes('chatbot')) return stock['2'];
    if (t.includes('automatizacion') || t.includes('automatizar')) return stock['1'];
    return Object.values(stock).find((p) => t.includes(normalizar(p.nombre)));
}

const MENU =
    '✨ Hola, soy el chatbot de Ajustech. ¿En qué puedo ayudarte?\n\n' +
    'Escribe el número o la palabra:\n' +
    '1️⃣ 🛠️ Servicios\n' +
    '2️⃣ 💲 Precios\n' +
    '3️⃣ 🕰️ Horario\n' +
    '4️⃣ 📞 Contacto\n' +
    '5️⃣ 📅 Agendar cita\n' +
    '6️⃣ 📅 Cancelar cita\n' +
    '7️⃣ 📅 Reagendar cita\n\n' +
    'Si te equivocaste, escribe *salir* para volver al menú.';

const RESPUESTAS = {
    descripcion:
        '✨ Ajustech es una empresa de tecnología.\n\n' +
        'Desarrollamos:\n' +
        '• Sitios web\n' +
        '• Chatbots\n' +
        '• Automatizaciones para tu negocio\n\n' +
        'Dime qué necesitas y te orientamos.',
    servicios:
        '✨ En Ajustech desarrollamos sitios web, chatbots y automatizaciones.\n\n' +
        textoStock() +
        '\n\nDime qué necesitas y te orientamos.',
    cotizacion:
        '✨ ¿Te gustaría agendar una cita para realizar una cotización?\n\n' +
        'Escribe *SI* para agendar o *NO* para continuar en el chat.',
    precios:
        '💰 *Precios de referencia Ajustech*\n\n' +
        '🤖 *Chatbot*\n' +
        '💵 Configuración: *$2000 MXN*\n' +
        '💸 Renta mensual: *$600 MXN*\n' +
        '🔥 ¡No pierdas más clientes!\n\n' +
        '🌐 *Sitio web*\n' +
        '💵 Desde *$3,500 MXN*\n\n' +
        '⚙️ *Automatización*\n' +
        '💵 *$3,500 MXN*\n\n' +
        '📌 El costo final depende del proyecto.\n' +
        'Escribe *cotizar* para agendar una cotización.',
    horario:
        '✨ Nuestro horario de atención es de lunes a viernes, de 9:00 a 18:00 (hora de México).',
    contacto:
        '✨ Puedes escribirnos por este chat o dejar tu nombre y correo. Un asesor de Ajustech te contactará.',
    limitado:
        '✨ Esa opción no está en el menú.\n\n' +
        '¿Gustas hablar con un asesor?\n' +
        'Escribe *SI* o *NO*.',
    asesor:
        '✨ Claro, te contactamos con un asesor.\n\n' +
        'Dime tu nombre y luego una breve descripción de lo que necesitas.',
    graciasAclarar:
        '✨ Con gusto.\n\n' +
        '¿Ese *gracias* era para terminar, o gustas continuar con alguna tarea?\n' +
        'Escribe *OK* o *SI* para seguir, o *NO* si ya era todo.',
    satisfaccion:
        '✨ Perfecto.\n\n' +
        '¿Quedaste satisfecho con la atención?\n' +
        'Escribe *SI* o *NO*.',
    encuesta:
        '✨ ¿Qué calificación le da al servicio?\n' +
        'Del *1* al *5* (5 es excelente).'
};

const chromePath = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe'
].find((p) => p && fs.existsSync(p));

// --- Tiempo de espera (inactividad) ---
const INACTIVIDAD_MS = 10 * 60 * 1000;
const CIERRE_ESPERA_MS = 2 * 60 * 1000;

const MENSAJE_CIERRE =
    '✨ Gracias por contactarnos.\n\n' +
    '¿Gusta realizar o continuar alguna tarea?\n' +
    'Escribe *OK* o *SI* para continuar, o *NO* para cerrar el chat.';

const MENSAJE_CIERRE_NO =
    '✨ Gracias a ti. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

const MENSAJE_SATISFECHO =
    '✨ Nos alegra que hayas quedado satisfecho. Quedo al pendiente.\nCuando gustes, escribe *hola* y continuamos.';

const MENSAJE_CIERRE_SILENCIO =
    '✨ El chat quedó cerrado. Escribe *hola* cuando quieras volver.';

const MENSAJE_TICKET =
    '¿Necesitas algo más o cerramos el ticket?\n' +
    'Escribe *SI* para continuar, o *NO* para cerrar.';

const MENSAJE_TICKET_CERRADO =
    '✨ Ticket cerrado. Cuando necesites algo, escribe *hola*.';

// --- Boletín admin: *enviar info* ---
const BOLETIN =
    '✨ Aprovecha nuestros precios.\n\n' +
    'Configuración de chatbot: *$2,000 MXN*\n' +
    '(ahora da pena cobrarlo)\n' +
    'Renta mensual: *$600 MXN*\n\n' +
    'Sitios web se cotizan por separado.\n' +
    'Pide un *asesor* para obtener una cotización.';

const respondidos = new Set();
const esperaCitaCotizacion = new Set();
const esperaAsesor = new Set();
const esperaCierre = new Set(); // ticket / inactividad: ¿algo más o cerrar?
const esperaGracias = new Map(); // gracias: ¿terminar o continuar?
const esperaEncuesta = new Set();
const pausaPorChat = new Map(); // chatId -> bool; solo ese chat
const idsEnviadosPorBot = new Set();
const ultimoEnvioBot = new Map();
const timersInactividad = new Map();
let enviandoBot = 0;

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
    return msg.id?._serialized || `${msg.from}:${msg.timestamp}:${msg.body}`;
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
              d.peerRecipientLid
          ]
        : [msg.from, msg.id?.remote, d.from, d.senderLid, d.peerRecipientLid];
    for (const raw of candidatos) {
        const id = serializado(raw);
        if (esIdCliente(id)) ids.add(id);
    }
    return ids;
}

function estaPausado(id) {
    return pausaPorChat.get(id) === true;
}

function chatEstaPausado(msg) {
    for (const id of idsDeEsteChat(msg)) {
        if (estaPausado(id)) return true;
    }
    return false;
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

function esOpcion(t, numero) {
    const n = String(numero);
    return t === n || t.startsWith(n + '.') || t.startsWith(n + ')') || t.startsWith(n + ' ');
}

function conEstadoHorario(texto) {
    return `${mensajeEstadoHorario()}\n\n${texto}`;
}

function esConfirmacionContinuar(t) {
    return (
        t === 'si' ||
        t === 'ok' ||
        t === 'okey' ||
        t === 'okay' ||
        t === 'vale' ||
        t === 'simon'
    );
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

function debePreguntarTicket(from, respuesta) {
    if (!from || !respuesta) return false;
    if (estaPausado(from)) return false;
    if (citas.tieneSesion(from) || asesor.tieneSesion(from)) return false;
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
        t === 'no' ||
        t.startsWith('no ') ||
        t.startsWith('no,') ||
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
    return t === 'quedo pendiente de mi parte es todo';
}

function fueEnvioDelBot(msg) {
    const id = idMensaje(msg);
    if (idsEnviadosPorBot.has(id)) return true;
    const body = msg.body;
    if (!body) return enviandoBot > 0;
    const ahora = Date.now();
    const dest = chatId(msg);
    const candidatos = [ultimoEnvioBot.get(dest)];
    if (enviandoBot > 0) {
        for (const u of ultimoEnvioBot.values()) candidatos.push(u);
    }
    return candidatos.some((u) => u && u.body === body && ahora - u.t < 8000);
}

function pausarChat(id, motivo) {
    if (!esIdCliente(id) || estaPausado(id)) return false;
    cancelarInactividad(id);
    romperCiclo(id);
    pausaPorChat.set(id, true);
    console.log(`Pausa ON (${motivo}): ${id}`);
    return true;
}

function reanudarChat(id) {
    if (!estaPausado(id)) return false;
    pausaPorChat.set(id, false);
    console.log(`Pausa OFF: ${id}`);
    programarInactividad(id);
    return true;
}

function elegirRespuesta(texto) {
    const t = normalizar(texto);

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
    } else if (
        t.includes('sitio web') ||
        t.includes('pagina web') ||
        t.includes('chatbot') ||
        t.includes('automatizacion')
    ) {
        const prod = buscarProducto(t);
        console.log('if -> producto', prod && prod.nombre);
        return prod ? textoProducto(prod) : RESPUESTAS.servicios;
    } else if (
        t.includes('que ofrecen') ||
        t.includes('quienes son') ||
        t.includes('quien eres') ||
        t.includes('que es ajustech') ||
        t.includes('de que se trata') ||
        t.includes('a que se dedica')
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

async function enviar(destino, texto) {
    enviandoBot += 1;
    ultimoEnvioBot.set(destino, { body: texto, t: Date.now() });
    try {
        const sent = await client.sendMessage(destino, texto);
        const sid = sent?.id?._serialized;
        if (sid) idsEnviadosPorBot.add(sid);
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

async function responder(msg) {
    const id = idMensaje(msg);
    if (respondidos.has(id)) return;

    const texto = normalizar(msg.body);
    if (!texto) return;

    if (msg.fromMe) {
        notificaciones.registrarIdAdmin(msg.from);

        if (esComandoPausar(texto) || esComandoReanudar(texto)) {
            respondidos.add(id);
            const destinos = await idsDeEsteMensaje(msg);
            if (!destinos.size) {
                console.log(
                    `hola que tal: no es este chat (from=${msg.from} to=${msg.to} remote=${msg.id?.remote})`
                );
                return;
            }
            if (esComandoReanudar(texto)) {
                for (const d of destinos) reanudarChat(d);
                const dest = [...destinos][0];
                await enviar(
                    dest,
                    '✨ El chatbot volvió a estar activo. Escribe *menú* si necesitas algo más.'
                );
                return;
            }
            for (const d of destinos) pausarChat(d, 'hola que tal');
            console.log(`Pausa SOLO este chat (hola que tal): ${[...destinos].join(',')}`);
            return;
        }

        if (idsEnviadosPorBot.has(id) || fueEnvioDelBot(msg)) return;
        const dest = chatId(msg);

        if (citas.quiereAgendaAdmin(texto)) {
            respondidos.add(id);
            console.log('Admin pidió la agenda (fromMe)');
            const okAgenda = await enviar(notificaciones.destino() || msg.from, citas.textoAgendaAdmin());
            if (!okAgenda) respondidos.delete(id);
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
            await enviar(notificaciones.destino() || msg.from, listaInfo.textoLista());
            return;
        }
        if (esComandoAgregarLista(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
            if (!dest || notificaciones.esAdmin(dest)) {
                await enviar(reporte, 'Abre el chat del contacto y escribe *agregar info*.');
                return;
            }
            const r = listaInfo.agregar(dest);
            await enviar(
                reporte,
                r.ok ? `✨ Agregado a la lista de boletín. Total: ${r.total}` : `✨ ${r.error}`
            );
            return;
        }
        if (esComandoQuitarLista(texto)) {
            respondidos.add(id);
            const reporte = notificaciones.destino() || msg.from;
            if (!dest || notificaciones.esAdmin(dest)) {
                await enviar(reporte, 'Abre el chat del contacto y escribe *quitar info*.');
                return;
            }
            const r = listaInfo.quitar(dest);
            await enviar(
                reporte,
                r.ok ? `✨ Quitado de la lista. Total: ${r.total}` : `✨ ${r.error}`
            );
            return;
        }
        return;
    }

    if (!esChatPrivado(msg)) return;
    if (chatEstaPausado(msg)) {
        respondidos.add(id);
        console.log(`Silencio, admin atiende: ${msg.from}`);
        return;
    }
    if (texto.includes('chatbot de ajustech')) return;

    if (esSaludoInicio(texto)) {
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
                    '¿Gustas hablar con un asesor?\n' +
                    'Escribe *SI* o *NO*.';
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
    if (esComandoBoletin(texto)) {
        if (notificaciones.esAdmin(msg.from)) {
            respondidos.add(id);
            console.log('Admin: enviar info (boletín)');
            await mandarBoletinAdmin(msg.from);
            return;
        }
    }
    if (citas.quiereAgendaAdmin(texto)) {
        if (notificaciones.esAdmin(msg.from)) {
            console.log('if -> agenda admin');
            respuesta = citas.textoAgendaAdmin();
        } else {
            respuesta = 'Escribe *mis citas* para ver tus citas.\n\n¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.';
            esperaAsesor.add(msg.from);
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
    if (!respuesta && esperaAsesor.has(msg.from)) {
        esperaAsesor.delete(msg.from);
        if (esConfirmacionContinuar(texto) || texto.includes('asesor')) {
            console.log('if -> asesor desde fuera de menu');
            respuesta = asesor.iniciar(msg.from);
        } else if (texto === 'no') {
            respuesta = 'De acuerdo. Escribe *menú* para ver las opciones.';
        }
    }
    if (!respuesta && esperaCitaCotizacion.has(msg.from)) {
        esperaCitaCotizacion.delete(msg.from);
        if (esConfirmacionContinuar(texto) || texto.includes('agendar')) {
            console.log('if -> cita desde cotizacion');
            respuesta = citas.iniciar(msg.from);
        } else if (texto === 'no') {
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
        } else if (citas.quiereCancelar(texto)) {
            respuesta = citas.iniciarCancelar(msg.from);
        } else if (citas.quiereReagendar(texto)) {
            respuesta = citas.iniciarReagendar(msg.from);
        } else if (citas.quiereAgendar(texto)) {
            respuesta = citas.iniciar(msg.from);
        } else if (
            esOpcion(texto, 4) ||
            texto.includes('contacto') ||
            texto.includes('asesor')
        ) {
            console.log('if -> iniciar solicitud asesor');
            respuesta = asesor.iniciar(msg.from);
        } else {
            respuesta = elegirRespuesta(msg.body);
            if (respuesta === RESPUESTAS.limitado) {
                esperaAsesor.add(msg.from);
            }
            if (
                texto.includes('cotizacion') ||
                texto.includes('cotizar') ||
                texto.includes('sitio web') ||
                texto.includes('pagina') ||
                texto.includes('pagina web') ||
                texto.includes('chatbot') ||
                texto.includes('automatizacion') ||
                texto.includes('automatizar')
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

console.log('Iniciando el bot...');
if (chromePath) console.log('Usando Chrome:', chromePath);
console.log('Se abrirá Chrome (necesario para que WhatsApp Web reciba mensajes).\n');

const waitTimer = setInterval(() => {
    console.log('Sigue cargando WhatsApp Web, espera...');
}, 8000);

const client = new Client({
    authStrategy: new LocalAuth(),
    authTimeoutMs: 0,
    takeoverOnConflict: true,
    puppeteer: {
        headless: false,
        executablePath: chromePath,
        ignoreDefaultArgs: ['--enable-automation'],
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-extensions',
            '--disable-blink-features=AutomationControlled'
        ]
    }
});

client.on('qr', (qr) => {
    console.log('\nEscanea este código QR con WhatsApp:');
    console.log('WhatsApp > Dispositivos vinculados > Vincular un dispositivo\n');
    qrcode.generate(qr, { small: true });
});

client.on('loading_screen', (percent, message) => {
    console.log(`Cargando WhatsApp: ${percent}% - ${message}`);
});

client.on('authenticated', () => {
    console.log('Autenticado correctamente.');
});

client.on('ready', () => {
    clearInterval(waitTimer);
    const numero = client.info?.wid?.user || 'desconocido';
    console.log(`\nEl bot está listo. Número: ${numero}`);
    console.log('Hora México:', getTime());
    console.log(mensajeEstadoHorario());
    console.log('Menú: 1 Servicios | 2 Precios | 3 Horario | 4 Contacto | 5 Agendar | 6 Cancelar | 7 Reagendar');
    console.log('Citas agendadas en DB:', db.totalCitas());
    console.log('Tabla citas.db (id | name | hora | dia):');
    console.table(db.listarFilas());
    console.log(`Recordatorio de citas: ${CITAS_RECORDATORIO} min antes`);
    console.log(`Cierre por inactividad: ${INACTIVIDAD_MS / 60000} min. Luego pregunta si desean continuar (${CIERRE_ESPERA_MS / 60000} min).`);
    console.log('Admin: *agregar info* en un chat lo mete a la lista. *ver lista* la muestra. *enviar info* manda el boletín SOLO a esa lista.');
    console.log('Admin: *hola que tal* pausa SOLO el chat donde lo escribes. Los demás chats siguen con el bot.');
    console.log('Cuando termines: *quedo pendiente de mi parte es todo* para reactivar solo ese chat.\n');
    citas.iniciarRecordatorios(enviar);
    notificaciones.iniciar({ enviar, client }).catch((err) => {
        console.error('No se pudieron iniciar las notificaciones:', err.message);
    });
});

client.on('auth_failure', (msg) => {
    console.error('Error de autenticación:', msg);
});

client.on('disconnected', (reason) => {
    console.log('Cliente desconectado:', reason);
});

client.on('message', async (msg) => {
    console.log(`[message] ${msg.from} tipo=${msg.type} body=${JSON.stringify(msg.body)}`);
    await responder(msg);
});

client.on('message_create', async (msg) => {
    console.log(`[create] fromMe=${msg.fromMe} ${msg.from} body=${JSON.stringify(msg.body)}`);
    await responder(msg);
});

client.initialize().catch((err) => {
    clearInterval(waitTimer);
    console.error('No se pudo iniciar el cliente:', err);
});
