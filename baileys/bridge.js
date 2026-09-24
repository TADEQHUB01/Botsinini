function extraerTexto(message = {}) {
    return (
        message.conversation ||
        message.extendedTextMessage?.text ||
        message.imageMessage?.caption ||
        message.videoMessage?.caption ||
        message.documentMessage?.caption ||
        message.buttonsResponseMessage?.selectedDisplayText ||
        message.listResponseMessage?.title ||
        message.listResponseMessage?.singleSelectReply?.selectedRowId ||
        message.templateButtonReplyMessage?.selectedDisplayText ||
        message.interactiveResponseMessage?.body?.text ||
        ''
    );
}

function tipoInbound(message = {}) {
    if (message.imageMessage) return 'image';
    if (message.stickerMessage) return 'sticker';
    if (message.videoMessage) return 'video';
    if (message.documentMessage) return 'document';
    if (message.audioMessage) return 'ptt';
    return extraerTexto(message) ? 'chat' : 'chat';
}

function esMediaInbound(message = {}) {
    return Boolean(
        message.imageMessage ||
            message.stickerMessage ||
            message.videoMessage ||
            message.documentMessage
    );
}

function jidAChatId(jid = '') {
    return String(jid || '').trim();
}

function jidANumero(jid = '') {
    return jidAChatId(jid).replace(/@s\.whatsapp\.net$/i, '').replace(/@c\.us$/i, '');
}

function normalizarInbound(id, raw = {}) {
    const key = raw.key || {};
    const remoteJid = jidAChatId(key.remoteJid);
    const participant = jidAChatId(key.participant);
    const from = participant || remoteJid;
    const texto = extraerTexto(raw.message || {});
    return {
        transport: 'baileys',
        clientId: id,
        id: key.id || '',
        from,
        chatId: remoteJid,
        remoteJidAlt: jidAChatId(key.remoteJidAlt || ''),
        participantAlt: jidAChatId(key.participantAlt || ''),
        senderPn: jidAChatId(key.senderPn || raw.senderPn || ''),
        fromMe: Boolean(key.fromMe),
        author: participant || null,
        body: texto,
        type: tipoInbound(raw.message || {}),
        hasMedia: esMediaInbound(raw.message || {}),
        messageTimestamp: Number(raw.messageTimestamp) || 0,
        timestamp: Number(raw.messageTimestamp) || 0,
        numero: jidANumero(from),
        raw
    };
}

function crearSender(sock) {
    return async function enviar(destino, texto) {
        if (!destino || !texto) return null;
        return sock.sendMessage(destino, { text: String(texto) });
    };
}

module.exports = {
    extraerTexto,
    tipoInbound,
    esMediaInbound,
    jidAChatId,
    jidANumero,
    normalizarInbound,
    crearSender
};
