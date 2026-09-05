const notificaciones = require('./notificaciones');
const menubotadmin = require('./menubotadmin');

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

/** Solo admin principal. */
function checkComandos(from) {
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
