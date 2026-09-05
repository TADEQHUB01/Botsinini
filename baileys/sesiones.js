/**
 * Sesiones Baileys en memoria + código de emparejamiento.
 * bot1 (Ajustech) sigue en whatsapp-web.js / PM2.
 */
const pino = require('pino');
const baileys = require('@whiskeysockets/baileys');
const {
    asegurarAuthDir,
    safeBotId,
    authExiste,
    sesionVinculada,
    borrarAuth
} = require('./auth');

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    Browsers,
    fetchLatestBaileysVersion
} = baileys;
const { normalizarInbound, crearSender } = require('./bridge');

const activeSessions = new Map();

function numeroLimpio(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function codigoBonito(codigo) {
    return String(codigo || '')
        .replace(/\s+/g, '')
        .replace(/(.{4})/g, '$1-')
        .replace(/-$/, '');
}

function mostrarInstruccionesPairing(codigo, numero, id) {
    const verde = `\x1b[32m${codigoBonito(codigo)}\x1b[0m`;
    console.log(`\n🔑 CÓDIGO PARA ${id} (${numero}): ${verde}\n`);
}

async function iniciarBotCliente(clienteId, phoneNumber = null, opts = {}) {
    const id = safeBotId(clienteId);
    if (id === 'bot1' && opts.allowBot1 !== true) {
        throw new Error('bot1 es Ajustech (whatsapp-web.js). No se abre Baileys ahí.');
    }

    if (activeSessions.has(id) && !opts.force) {
        console.log(`El bot para el cliente ${id} ya está activo.`);
        return activeSessions.get(id);
    }

    if (activeSessions.has(id) && opts.force) {
        const prev = activeSessions.get(id);
        try {
            prev.sock?.end(undefined);
        } catch {
            /* ignore */
        }
        activeSessions.delete(id);
    }

    const sessionDir = asegurarAuthDir(id);
    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    const telefono = numeroLimpio(phoneNumber);

    let version;
    try {
        version = (await fetchLatestBaileysVersion()).version;
    } catch {
        version = undefined;
    }

    const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: false,
        syncFullHistory: false
    });
    const sender = crearSender(sock);

    sock.ev.on('creds.update', saveCreds);

    const entry = {
        sock,
        send: sender,
        id,
        phoneNumber: telefono,
        codigo: null,
        ready: false
    };
    activeSessions.set(id, entry);

    let pairingPedido = false;

    entry.codigoPromise = new Promise((resolve, reject) => {
        const t = setTimeout(() => {
            reject(new Error(`Timeout pidiendo código Baileys para ${id}`));
        }, 90000);

        const solicitarCodigo = async () => {
            if (pairingPedido || !telefono || sock.authState.creds.registered) return;
            pairingPedido = true;
            try {
                await new Promise((r) => setTimeout(r, 3000));
                const codigo = await sock.requestPairingCode(telefono);
                entry.codigo = codigo;
                mostrarInstruccionesPairing(codigo, telefono, id);
                if (typeof opts.onCodigo === 'function') {
                    await opts.onCodigo(codigoBonito(codigo), codigo);
                }
                clearTimeout(t);
                resolve(codigo);
            } catch (error) {
                pairingPedido = false;
                console.error(`Error al solicitar código para ${id}:`, error);
                clearTimeout(t);
                reject(error);
            }
        };

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect } = update;
            if (!sock.authState.creds.registered && telefono) {
                await solicitarCodigo();
            }
            if (connection === 'open') {
                entry.ready = true;
                console.log(`[baileys][${id}] Conectado`);
                clearTimeout(t);
                if (!entry.codigo) resolve(null);
            }
            if (connection === 'close') {
                const code = lastDisconnect?.error?.output?.statusCode;
                const loggedOut = code === DisconnectReason.loggedOut;
                console.log(`[baileys][${id}] Cerrado code=${code}`);
                if (loggedOut) activeSessions.delete(id);
            }
        });

        void solicitarCodigo();
    });

    sock.ev.on('messages.upsert', async ({ type, messages }) => {
        if (type !== 'notify' || typeof opts.onMessage !== 'function') return;
        for (const msg of messages) {
            const inbound = normalizarInbound(id, msg);
            if (inbound.fromMe || !inbound.body) continue;
            await opts.onMessage(inbound, { sock, send: sender, id });
        }
    });

    return entry;
}

async function pedirCodigoAlta(clienteId, phoneNumber, onCodigo) {
    const id = safeBotId(clienteId);
    if (id === 'bot1') {
        throw new Error('bot1 es Ajustech (whatsapp-web.js). No se abre Baileys ahí.');
    }
    const prev = activeSessions.get(id);
    if (prev) {
        try {
            prev.sock?.end(undefined);
        } catch {
            /* ignore */
        }
        activeSessions.delete(id);
    }
    if (!sesionVinculada(id)) borrarAuth(id);
    const entry = await iniciarBotCliente(id, phoneNumber, { force: true, onCodigo });
    const crudo = await entry.codigoPromise;
    if (!crudo) {
        throw new Error('Baileys no devolvió código (¿ya estaba vinculado?)');
    }
    return {
        id,
        codigo: codigoBonito(crudo),
        crudo: String(crudo),
        pairPhone: numeroLimpio(phoneNumber)
    };
}

function sesionActiva(clienteId) {
    return activeSessions.get(safeBotId(clienteId)) || null;
}

function cerrarSock(entry) {
    const sock = entry?.sock;
    if (!sock) return;
    try {
        sock.ev.removeAllListeners();
    } catch {
        /* ignore */
    }
    try {
        sock.end(undefined);
    } catch {
        /* ignore */
    }
    try {
        sock.ws?.close();
    } catch {
        /* ignore */
    }
}

async function apagarBotCliente(clienteId) {
    const id = safeBotId(clienteId);
    if (id === 'bot1') return false;
    const entry = activeSessions.get(id);
    if (!entry) return false;
    cerrarSock(entry);
    activeSessions.delete(id);
    console.log(`[baileys][${id}] Alta apagada`);
    return true;
}

async function apagarTodasLasAltas() {
    const ids = [...activeSessions.keys()].filter((id) => id !== 'bot1');
    const cerrados = [];
    for (const id of ids) {
        if (await apagarBotCliente(id)) cerrados.push(id);
    }
    return cerrados;
}

module.exports = {
    activeSessions,
    iniciarBotCliente,
    pedirCodigoAlta,
    sesionActiva,
    apagarBotCliente,
    apagarTodasLasAltas,
    authExiste,
    sesionVinculada,
    codigoBonito,
    numeroLimpio
};
