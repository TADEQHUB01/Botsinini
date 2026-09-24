const fs = require('fs');
const { EventEmitter } = require('events');
const { createSock, numeroLimpio } = require('./createSock');
const { sesionVinculada, authDir } = require('./auth');
const { normalizarInbound } = require('./bridge');

function payloadEnvio(contenido) {
    if (contenido && typeof contenido === 'object' && !Buffer.isBuffer(contenido)) {
        if (contenido.image) {
            const img = contenido.image;
            const image = Buffer.isBuffer(img)
                ? img
                : fs.existsSync(String(img))
                  ? fs.readFileSync(img)
                  : img;
            const out = { image };
            if (contenido.caption) out.caption = String(contenido.caption);
            return out;
        }
        if (contenido.text) return { text: String(contenido.text) };
    }
    return { text: String(contenido ?? '') };
}

function jidAWweb(jid = '') {
    const s = String(jid || '').trim();
    if (!s) return '';
    if (s.endsWith('@g.us') || s.endsWith('@lid') || s.endsWith('@broadcast') || s.endsWith('@newsletter')) {
        return s;
    }
    return s.replace(/@s\.whatsapp\.net$/i, '@c.us');
}

function jidABaileys(jid = '') {
    const s = String(jid || '').trim();
    if (!s) return '';
    if (s.endsWith('@g.us') || s.endsWith('@lid') || s.endsWith('@broadcast') || s.endsWith('@newsletter')) {
        return s;
    }
    if (!s.includes('@')) {
        const d = s.replace(/\D/g, '');
        return d ? `${d}@s.whatsapp.net` : s;
    }
    return s.replace(/@c\.us$/i, '@s.whatsapp.net');
}

function userDeJid(jid = '') {
    return String(jid || '')
        .split(':')[0]
        .replace(/@s\.whatsapp\.net$/i, '')
        .replace(/@c\.us$/i, '')
        .replace(/@lid$/i, '');
}

function jidCorto(jid = '') {
    const s = jidAWweb(jid);
    if (!s) return '';
    if (s.endsWith('@lid')) return `${userDeJid(s)}@lid`;
    if (s.endsWith('@c.us') || s.endsWith('@s.whatsapp.net')) {
        const u = userDeJid(s);
        return u ? `${u}@c.us` : s;
    }
    return s;
}

function inboundAMsg(inbound, sock, propioWweb) {
    const chat = jidCorto(inbound.chatId);
    const fromIn = jidCorto(inbound.from);
    const from = inbound.fromMe ? propioWweb || fromIn : fromIn;
    const to = inbound.fromMe ? chat : '';
    const alts = [inbound.remoteJidAlt, inbound.participantAlt, inbound.senderPn].map(jidCorto);
    const altLid = alts.find((x) => x.endsWith('@lid')) || '';
    const altPn = alts.find((x) => x.endsWith('@c.us')) || '';
    const chatLid = chat.endsWith('@lid') ? chat : altLid;
    const chatPn = chat.endsWith('@c.us') ? chat : altPn;
    return {
        transport: 'baileys',
        id: {
            id: inbound.id,
            _serialized: inbound.id,
            remote: chat,
            fromMe: inbound.fromMe
        },
        from,
        to,
        fromMe: inbound.fromMe,
        body: inbound.body,
        timestamp: Number(inbound.timestamp || inbound.messageTimestamp) || 0,
        type: inbound.type || (inbound.body ? 'chat' : 'notification_template'),
        hasMedia: Boolean(inbound.hasMedia),
        author: inbound.author ? jidCorto(inbound.author) : null,
        pushName: inbound.pushName || '',
        _data: {
            to: inbound.fromMe ? chat : '',
            id: { remote: chat, fromMe: inbound.fromMe },
            recipientLid: inbound.fromMe ? chatLid : '',
            toLid: inbound.fromMe ? chatLid : '',
            recipientPn: inbound.fromMe ? chatPn : '',
            toPn: inbound.fromMe ? chatPn : '',
            senderLid: inbound.fromMe ? '' : chatLid,
            senderPn: inbound.fromMe ? '' : chatPn,
            fromPn: inbound.fromMe ? '' : chatPn
        },
        getChat: async () => ({
            id: { _serialized: chat },
            sendMessage: async (contenido) =>
                sock.sendMessage(jidABaileys(chat), payloadEnvio(contenido))
        })
    };
}

function crearClienteBaileys(opts = {}) {
    const ev = new EventEmitter();
    const id = opts.id || process.env.WA_CLIENT_ID || 'bot1';
    const label = opts.label || process.env.WA_BOT_LABEL || id;
    const pairPhone = numeroLimpio(opts.pairPhone || process.env.WA_PAIR_PHONE || '');
    const preferPairing = opts.preferPairing !== false && Boolean(pairPhone) && process.env.WA_QR !== '1';

    const client = ev;
    client.info = { wid: { user: '', _serialized: '', lid: '' } };

    async function sendMessage(destino, contenido) {
        const sock = client._sock;
        if (!sock) throw new Error('Baileys aún no está conectado');
        const dest = jidABaileys(destino);
        const result = await sock.sendMessage(dest, payloadEnvio(contenido));
        return {
            id: {
                _serialized: result?.key?.id || '',
                remote: dest,
                fromMe: true
            },
            to: dest,
            key: result?.key
        };
    }

    async function getNumberId(numero) {
        const d = String(numero || '').replace(/\D/g, '');
        if (!d) return null;
        return { _serialized: `${d}@c.us`, user: d };
    }

    async function getContactLidAndPhone(ids) {
        const mapping = client._sock?.signalRepository?.lidMapping;
        const out = [];
        if (!mapping) return out;
        const lids = [...new Set((ids || []).map(jidCorto).filter((x) => x.endsWith('@lid')))];
        const busca = Promise.all(
            lids.map(async (corto) => {
                try {
                    const pn = await mapping.getPNForLID(`${userDeJid(corto)}@lid`);
                    if (pn) out.push({ lid: corto, pn: jidCorto(pn) });
                } catch {
                    /* sin mapeo en disco */
                }
            })
        );
        await Promise.race([busca, new Promise((r) => setTimeout(r, 400))]);
        return out;
    }

    function aplicarInfo(sock) {
        const raw = sock.user?.id || '';
        const user = userDeJid(raw);
        const lid = sock.user?.lid ? jidCorto(sock.user.lid) : '';
        client.info = {
            wid: {
                user,
                _serialized: user ? `${user}@c.us` : '',
                lid
            }
        };
    }

    async function abrir() {
        const { sock } = await createSock({
            id,
            label,
            pairPhone,
            preferPairing,
            includeFromMe: true,
            onPairingCode(codigo) {
                ev.emit('code', codigo);
            },
            onOpen(s) {
                const primera = !client._listo;
                client._sock = s;
                aplicarInfo(s);
                ev.emit('authenticated');
                if (primera) {
                    client._listo = true;
                    ev.emit('ready');
                } else {
                    console.log(`[vinculacion][${id}] Baileys reconectado.`);
                }
            },
            onClose(update) {
                ev.emit('disconnected', update?.lastDisconnect?.error?.message || 'close');
            },
            onMessage(inbound, ctx) {
                const propio = client.info?.wid?._serialized;
                const msg = inboundAMsg(inbound, ctx.sock, propio);
                if (msg.fromMe) ev.emit('message_create', msg);
                else ev.emit('message', msg);
            }
        });
        client._sock = sock;
        if (sock.user) aplicarInfo(sock);
        return sock;
    }

    client.sendMessage = sendMessage;
    client.getNumberId = getNumberId;
    client.getContactLidAndPhone = getContactLidAndPhone;
    client.initialize = async () => {
        console.log(`[vinculacion][${id}] Baileys initialize() auth=${authDir(id)}`);
        console.log(`[vinculacion][${id}] Sesión Baileys:`, sesionVinculada(id) ? 'detectada' : 'sin vincular');
        await abrir();
    };
    client.destroy = async () => {
        try {
            client._sock?.end(undefined);
        } catch {
            /* ignore */
        }
    };

    return client;
}

module.exports = {
    crearClienteBaileys,
    jidAWweb,
    jidABaileys,
    sesionVinculada
};
