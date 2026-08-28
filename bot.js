const fs = require('fs');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { getTime, mensajeEstadoHorario, CITAS_RECORDATORIO } = require('./indextime');
const db = require('./db');
const citas = require('./citas');
const stock = require('./stock');
const notificaciones = require('./notificaciones');
const asesor = require('./datos_solicitud_asesor');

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
        '✨ Estos son nuestros servicios y precios de referencia:\n\n' +
        textoStock() +
        '\n\nEl costo final depende del proyecto. Escribe *cotizar* para agendar una cotización.',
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
        'Dime tu nombre y luego una breve descripción de lo que necesitas.'
};

const chromePath = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe'
].find((p) => p && fs.existsSync(p));

const respondidos = new Set();
const esperaCitaCotizacion = new Set();
const esperaAsesor = new Set();
const chatsEnEspera = new Set();
const idsEnviadosPorBot = new Set();
const ultimoEnvioBot = new Map();
let enviandoBot = 0;

function normalizar(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .trim()
        .toLowerCase();
}

function idMensaje(msg) {
    return msg.id?._serialized || `${msg.from}:${msg.timestamp}:${msg.body}`;
}

function chatId(msg) {
    return msg.fromMe ? String(msg.to || '') : String(msg.from || '');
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

function textoMenu() {
    return conEstadoHorario(MENU);
}

function esSalir(t) {
    return t === 'salir' || t === 'exit' || t === 'salir menu';
}

function romperCiclo(from) {
    asesor.cerrarSesion(from);
    citas.cerrarSesion(from);
    esperaAsesor.delete(from);
    esperaCitaCotizacion.delete(from);
}

function esComandoPausar(t) {
    return (
        t === 'hola que tal' ||
        t.startsWith('hola que tal') ||
        t === 'stop'
    );
}

function esComandoReanudar(t) {
    return (
        t === 'listo' ||
        t === 'quedo al pendiente' ||
        t.startsWith('quedo al pendiente') ||
        t === 'ya conteste'
    );
}

function fueEnvioDelBot(msg) {
    const id = idMensaje(msg);
    if (idsEnviadosPorBot.has(id)) return true;
    if (enviandoBot > 0) return true;
    const dest = chatId(msg);
    const ultimo = ultimoEnvioBot.get(dest);
    if (!ultimo) return false;
    return ultimo.body === msg.body && Date.now() - ultimo.t < 8000;
}

function pausarChat(id, motivo) {
    if (!id || chatsEnEspera.has(id)) return;
    romperCiclo(id);
    chatsEnEspera.add(id);
    console.log(`Espera admin ON: ${id} (${motivo})`);
}

function reanudarChat(id) {
    const habia = chatsEnEspera.delete(id);
    if (habia) console.log(`Espera admin OFF: ${id}`);
    return habia;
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

async function responder(msg) {
    const id = idMensaje(msg);
    if (respondidos.has(id)) return;

    const texto = normalizar(msg.body);
    if (!texto) return;

    if (msg.fromMe) {
        if (idsEnviadosPorBot.has(id) || fueEnvioDelBot(msg)) return;
        notificaciones.registrarIdAdmin(msg.from);
        const dest = chatId(msg);

        if (citas.quiereAgendaAdmin(texto)) {
            respondidos.add(id);
            console.log('Admin pidió la agenda (fromMe)');
            const okAgenda = await enviar(notificaciones.destino() || msg.from, citas.textoAgendaAdmin());
            if (!okAgenda) respondidos.delete(id);
            return;
        }

        if (!esChatPrivado(msg) || notificaciones.esAdmin(dest)) return;

        respondidos.add(id);
        if (esComandoReanudar(texto)) {
            reanudarChat(dest);
            await enviar(
                dest,
                '✨ El chatbot volvió a estar activo. Escribe *menú* si necesitas algo más.'
            );
            return;
        }
        if (esComandoPausar(texto)) {
            pausarChat(dest, 'hola que tal');
            console.log(`Pausa este chat: ${dest}`);
            return;
        }
        if (!chatsEnEspera.has(dest)) {
            pausarChat(dest, 'admin contestando');
        }
        return;
    }

    if (!esChatPrivado(msg)) return;
    if (chatsEnEspera.has(msg.from)) {
        respondidos.add(id);
        console.log(`Silencio, admin atiende: ${msg.from}`);
        return;
    }
    if (texto.includes('chatbot de ajustech')) return;

    let respuesta = null;
    if (esSalir(texto)) {
        romperCiclo(msg.from);
        console.log('if -> salir al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const ok = await enviar(msg.from, respuesta);
        if (!ok) respondidos.delete(id);
        return;
    }
    const enProceso =
        asesor.tieneSesion(msg.from) ||
        citas.tieneSesion(msg.from) ||
        esperaAsesor.has(msg.from) ||
        esperaCitaCotizacion.has(msg.from);
    if (texto === 'cancelar' && enProceso && !citas.enModoCancelar(msg.from)) {
        romperCiclo(msg.from);
        console.log('if -> cancelar al menu');
        respuesta = 'Listo, volviste al menú.\n\n' + textoMenu();
        respondidos.add(id);
        const okSalir = await enviar(msg.from, respuesta);
        if (!okSalir) respondidos.delete(id);
        return;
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
        if (texto === 'si' || texto === 'ok' || texto.includes('asesor')) {
            console.log('if -> asesor desde fuera de menu');
            respuesta = asesor.iniciar(msg.from);
        } else if (texto === 'no') {
            respuesta = 'De acuerdo. Escribe *menú* para ver las opciones.';
        }
    }
    if (!respuesta && esperaCitaCotizacion.has(msg.from)) {
        esperaCitaCotizacion.delete(msg.from);
        if (texto === 'si' || texto === 'ok' || texto.includes('agendar')) {
            console.log('if -> cita desde cotizacion');
            respuesta = citas.iniciar(msg.from);
        } else if (texto === 'no') {
            respuesta = 'De acuerdo. Escribe *menú* si necesitas otra cosa.';
        }
    }
    if (!respuesta) {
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

    respondidos.add(id);
    console.log(`Respondiendo a ${msg.from} | texto="${msg.body}" | normalizado="${texto}"`);

    const ok = await enviar(msg.from, respuesta);
    if (!ok) respondidos.delete(id);
    if (ok && asesor.consumirPausaPendiente(msg.from)) {
        pausarChat(msg.from, 'solicitud asesor');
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
    console.log('Admin: *hola que tal* pausa ese chat. Lo que escribas después NO reactiva el bot.');
    console.log('Cuando termines: *quedo al pendiente* (o *listo*) para reactivar solo ese chat.\n');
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
