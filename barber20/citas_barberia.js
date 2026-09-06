/**
 * Citas de bot2 / Barbería.
 * No mezclar con Ajustech ni Hangar66.
 * Aquí no existe reagendar: se cancela y se saca otra.
 */
const citas = require('../citas');
const barber = require('./functionBarber20');

function quiereReagendar() {
    return false;
}

function iniciarReagendar() {
    return barber.mensajeSinReagendar;
}

function manejar(from, textoOriginal, idsExtra) {
    return citas.manejar(from, textoOriginal, idsExtra);
}

module.exports = {
    ...citas,
    quiereReagendar,
    iniciarReagendar,
    manejar
};
