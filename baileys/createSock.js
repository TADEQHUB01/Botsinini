/**
 * Socket Baileys por línea (bot1…bot8).
 * Producción entra por baileys/wwebAdapter.js → bot.js
 */
const qrcode = require('qrcode-terminal');
const pino = require('pino');
const baileys = require('@whiskeysockets/baileys');
const { asegurarAuthDir, safeBotId, borrarAuth } = require('./auth');
const { normalizarInbound, crearSender } = require('./bridge');

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers
} = baileys;

const reconnectAt = new Map();

function numeroLimpio(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function codigoCrudo(codigo) {
    return String(codigo || '').replace(/[^A-Za-z0-9]/g, '');
}

function codigoBonito(codigo) {
    return codigoCrudo(codigo)
        .replace(/(.{4})/g, '$1-')
        .replace(/-$/, '');
}

function mostrarInstruccionesPairing(codigo, numero, id) {
    const bonito = codigoBonito(codigo);
    const verde = `\x1b[32m\x1b[1m${bonito}\x1b[0m`;
    console.log('\n');
    console.log('############################################################');
    console.log(`#  TOKEN ADMIN [${id}]  número ${numero}`);
    console.log(`#`);
    console.log(`#      ${verde}`);
    console.log(`#`);
    console.log('#  WhatsApp → Dispositivos vinculados');
    console.log('#  → Vincular con número de teléfono');
    console.log(`#  → escribe: ${bonito}`);
    console.log('############################################################');
    console.log('\n');
}

async function createSock(opts = {}) {
    const id = safeBotId(opts.id || process.env.WA_CLIENT_ID || 'bot1');
    const label = opts.label || process.env.WA_BOT_LABEL || id;
    const telefono = numeroLimpio(opts.pairPhone || process.env.WA_PAIR_PHONE || '');
    const preferPairing =
        opts.preferPairing !== false &&
        Boolean(telefono) &&
        process.env.BAILEYS_QR !== '1' &&
        process.env.WA_QR !== '1';
    const dir = asegurarAuthDir(id);

    const { state, saveCreds } = await useMultiFileAuthState(dir);
    let version;
    try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.isLatest ? latest.version : undefined;
        console.log(
            `[baileys][${id}] Versión ${version ? version.join('.') : 'incluida en Baileys'}`
        );
    } catch (err) {
        console.warn(`[baileys][${id}] No se pudo leer la versión de Baileys:`, err.message);
        version = undefined;
    }

    const registrado = Boolean(state.creds.registered);
    const sock = makeWASocket({
        version,
        auth: state,
        logger: opts.logger || pino({ level: 'silent' }),
        browser: registrado ? Browsers.macOS('Chrome') : Browsers.ubuntu('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        qrTimeout: 600000
    });
    const sender = crearSender(sock);

    sock.ev.on('creds.update', saveCreds);

    let pairingPedido = false;
    let yaCerro = false;

    const pedirCodigo = async () => {
        if (!preferPairing || pairingPedido || sock.authState.creds.registered) return;
        if (typeof sock.requestPairingCode !== 'function' || !telefono) return;
        pairingPedido = true;
        try {
            const previo = String(sock.authState?.creds?.pairingCode || '').replace(/[^A-Za-z0-9]/g, '');
            const mismo = previo.length === 8 ? previo : undefined;
            console.log(
                mismo
                    ? `[baileys][${id}] Socket reabierto. Mismo código para ${telefono}.`
                    : `[baileys][${id}] WhatsApp listo. Pidiendo código para ${telefono} (una sola vez)...`
            );
            const codigo = await sock.requestPairingCode(telefono, mismo);
            mostrarInstruccionesPairing(codigo, telefono, id);
            if (typeof opts.onPairingCode === 'function') {
                await opts.onPairingCode(codigo);
            }
        } catch (error) {
            console.error(
                `[baileys][${id}] Error al solicitar el código de emparejamiento:`,
                error.message || error
            );
        }
    };

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !sock.authState.creds.registered) {
            if (preferPairing) await pedirCodigo();
            else {
                console.log(`\n[baileys][${id}] QR (${label}). Escanea con WhatsApp:`);
                qrcode.generate(qr, { small: true });
            }
        }

        if (connection === 'open') {
            const me = sock.user?.id || sock.user?.lid || '?';
            console.log(`[baileys][${id}] Conectado (${label}) como ${me}`);
            console.log(`[baileys][${id}] Creds guardadas en: ${dir}`);
            if (typeof opts.onOpen === 'function') await opts.onOpen(sock);
        }

        if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            const loggedOut = code === DisconnectReason.loggedOut;
            const restartRequired = code === DisconnectReason.restartRequired;
            const conflicto = code === 440;
            console.log(
                `[baileys][${id}] Cerrado code=${code}. ${
                    loggedOut
                        ? 'Sesión inválida. Se borra y se pide código nuevo.'
                        : restartRequired
                          ? 'Emparejamiento aceptado. Reconectando…'
                          : 'Reabriendo.'
                }`
            );
            pairingPedido = true;
            if (yaCerro) return;
            yaCerro = true;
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
            if (typeof opts.onClose === 'function') await opts.onClose(update);
            if (loggedOut) {
                borrarAuth(id, { force: true });
            }
            if (opts.autoReconnect !== false && !loggedOut) {
                const delay = loggedOut ? 2000 : conflicto ? 8000 : 1500;
                if (reconnectAt.has(id)) clearTimeout(reconnectAt.get(id));
                reconnectAt.set(
                    id,
                    setTimeout(() => {
                        reconnectAt.delete(id);
                        createSock({
                            ...opts,
                            pairPhone: telefono,
                            autoReconnect: true
                        }).catch((err) => {
                            console.error(`[baileys][${id}] Reopen falló:`, err.message);
                        });
                    }, delay)
                );
            }
        }
    });

    sock.ev.on('messages.upsert', async ({ type, messages }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
            const inbound = normalizarInbound(id, msg);
            if (!opts.includeFromMe && inbound.fromMe) continue;
            if (!inbound.body && !inbound.fromMe) continue;
            if (typeof opts.onMessage === 'function') {
                await opts.onMessage(inbound, { sock, send: sender, id, label });
                continue;
            }
            if (inbound.body) {
                console.log(
                    `[baileys][${id}] msg ${inbound.chatId}: ${JSON.stringify(inbound.body).slice(0, 120)}`
                );
            }
        }
    });

    return { sock, saveCreds, authDir: dir, id, label, telefono, send: sender };
}

module.exports = {
    createSock,
    DisconnectReason,
    numeroLimpio,
    codigoCrudo,
    codigoBonito
};
