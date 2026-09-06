const notificaciones = require('../notificaciones');
const menubotadmin = require('./menubotadmin');
const menusBot = require('../menus_bot');

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function quiereVerComandos(t) {
    const s = normalizar(t);
    return (
        s === 'comandos' ||
        s === 'comando' ||
        s === 'ver comandos' ||
        s === 'lista comandos' ||
        s === 'ayuda admin' ||
        s === 'help admin' ||
        s === 'menu admin' ||
        s === 'comandos admin'
    );
}

function textoComandosAdmin() {
    return menubotadmin.textoMenuAdmin();
}

/** Ajustech: solo admin principal. Hangar66: admin de esa línea. */
function checkComandos(from) {
    if (menusBot.esTaller()) {
        return require('../hangar66/functionHangar66').comandosHangar66();
    }
    if (from && !notificaciones.esAdminPrincipal(from)) {
        return 'Solo el admin principal puede ver los comandos.';
    }
    return textoComandosAdmin();
}

module.exports = {
    quiereVerComandos,
    textoComandosAdmin,
    checkComandos
};
