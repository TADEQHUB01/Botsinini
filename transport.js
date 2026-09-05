function transportActual() {
    const valor = String(process.env.WA_TRANSPORT || 'wwebjs').trim().toLowerCase();
    return valor === 'baileys' ? 'baileys' : 'wwebjs';
}

function usaBaileys() {
    return transportActual() === 'baileys';
}

function usaWhatsappWeb() {
    return transportActual() === 'wwebjs';
}

function modoStandby() {
    return !usaBaileys();
}

module.exports = {
    transportActual,
    usaBaileys,
    usaWhatsappWeb,
    modoStandby
};
