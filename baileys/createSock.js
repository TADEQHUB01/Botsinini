/**
 * Preparación Baileys (NO activo en PM2 todavía).
 * Producción sigue en bot.js + whatsapp-web.js.
 *
 * Equivalente a:
 *   sock.ev.on('creds.update', saveCreds);
 */
const qrcode = require('qrcode-terminal');
const pino = require('pino');
const baileys = require('@whiskeysockets/baileys');
const { asegurarAuthDir, safeBotId } = require('./auth');
const { normalizarInbound, crearSender } = require('./bridge');

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers
} = baileys;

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
    console.log(`\n========== VINCULACIÓN BAILEYS [${id}] ==========`);
    console.log(`Número: ${numero}`);
    console.log(`\n🔑 CÓDIGO DE VINCULACIÓN: ${verde}\n`);
    console.log('Instrucciones:');
    console.log('1. Abre WhatsApp en el teléfono.');
    console.log('2. Ve a Ajustes / Configuración > Dispositivos vinculados > Vincular dispositivo.');
    console.log('3. Toca en "Vincular con el número de teléfono en su lugar".');
    console.log('4. Introduce el código de 8 dígitos mostrado arriba.\n');
}

/**
 * Crea un socket Baileys por línea (bot1…bot4).
 * @param {{ id: string, pairPhone?: string, label?: string, logger?: object, preferPairing?: boolean }} opts
 */
async function createSock(opts = {}) {
    const id = safeBotId(opts.id || process.env.WA_CLIENT_ID || 'bot1');
    const label = opts.label || process.env.WA_BOT_LABEL || id;
    const telefono = numeroLimpio(opts.pairPhone || process.env.WA_PAIR_PHONE || '');
    const preferPairing =
        opts.preferPairing !== false &&
        Boolean(telefono) &&
        process.env.BAILEYS_QR !== '1';
    const dir = asegurarAuthDir(id);

    const { state, saveCreds } = await useMultiFileAuthState(dir);
    let version;
    try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
    } catch {
        version = undefined;
    }

    const sock = makeWASocket({
        version,
        auth: state,
        logger: opts.logger || pino({ level: 'silent' }),
        browser: Browsers.ubuntu('Chrome'),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false
    });
    const sender = crearSender(sock);

    // Persistencia de sesión
    sock.ev.on('creds.update', saveCreds);

    let pairingPedido = false;

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            // Preferir código de emparejamiento (como en producción wwebjs)
            if (preferPairing && !pairingPedido && typeof sock.requestPairingCode === 'function') {
                pairingPedido = true;
                try {
                    const codigo = await sock.requestPairingCode(telefono);
                    mostrarInstruccionesPairing(codigo, telefono, id);
                } catch (error) {
                    console.error(
                        `[baileys][${id}] Error al solicitar el código de emparejamiento:`,
                        error
                    );
                    pairingPedido = false;
                    console.log(`[baileys][${id}] Fallback QR (${label}):`);
                    qrcode.generate(qr, { small: true });
                }
            } else if (!preferPairing) {
                console.log(`\n[baileys][${id}] QR (${label}). Escanea con WhatsApp:`);
                qrcode.generate(qr, { small: true });
            }
            // Si ya pedimos pairing, ignoramos QR siguientes hasta conectar
        }

        if (connection === 'open') {
            const me = sock.user?.id || sock.user?.lid || '?';
            console.log(`[baileys][${id}] Conectado (${label}) como ${me}`);
            console.log(`[baileys][${id}] Creds guardadas en: ${dir}`);
        }

        if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            const reiniciar = code !== DisconnectReason.loggedOut;
            console.log(
                `[baileys][${id}] Cerrado code=${code}. ${
                    reiniciar ? 'Se puede reabrir.' : 'Logged out — borra .baileys_auth/' + id + ' y vuelve a vincular.'
                }`
            );
            pairingPedido = false;
        }
    });

    // Stub: más adelante enrutar a la misma lógica de negocio / fambot
    sock.ev.on('messages.upsert', async ({ type, messages }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
            const inbound = normalizarInbound(id, msg);
            if (inbound.fromMe) continue;
            const texto = inbound.body;
            if (!texto) continue;
            if (typeof opts.onMessage === 'function') {
                await opts.onMessage(inbound, { sock, send: sender, id, label });
                continue;
            }
            console.log(
                `[baileys][${id}] msg ${inbound.chatId}: ${JSON.stringify(texto).slice(0, 120)}`
            );
        }
    });

    return { sock, saveCreds, authDir: dir, id, label, telefono, send: sender };
}

module.exports = {
    createSock,
    makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    numeroLimpio,
    mostrarInstruccionesPairing
};
