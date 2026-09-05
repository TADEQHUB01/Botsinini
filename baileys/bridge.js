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
        fromMe: Boolean(key.fromMe),
        author: participant || null,
        body: texto,
        pushName: raw.pushName || '',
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
    jidAChatId,
    jidANumero,
    normalizarInbound,
    crearSender
};
