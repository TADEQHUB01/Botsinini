function transportActual() {
    const valor = String(process.env.WA_TRANSPORT || 'baileys').trim().toLowerCase();
    return valor === 'wwebjs' ? 'wwebjs' : 'baileys';
}

function usaBaileys() {
    return transportActual() === 'baileys';
}

module.exports = {
    transportActual,
    usaBaileys
};
