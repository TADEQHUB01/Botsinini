const notificaciones = require('./notificaciones');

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
        s === 'ver comandos' ||
        s === 'lista comandos' ||
        s === 'ayuda admin' ||
        s === 'help admin' ||
        s === 'menu admin' ||
        s === 'comandos admin'
    );
}

function textoComandosAdmin() {
    return (
        `🛠️ *Comandos admin* (5652395987)\n\n` +
        `*Líneas / bots*\n` +
        `• bots / lineas\n` +
        `• dar altas — te pide el teléfono y te manda el código\n` +
        `• apagar altas — cierra emparejamiento (bot2–bot4)\n` +
        `• apagar altas bot2\n` +
        `• prender bot2 52155XXXXXXXX Sucursal\n` +
        `• apagar bot2\n` +
        `• admin bot2 / quitar admin bot2\n\n` +
        `*Citas*\n` +
        `• citas / agenda — agendadas (tabla de esta línea)\n` +
        `• concluidas / estado citas / citas concluidas\n` +
        `• cancelar cita 5\n` +
        `• cancelar citas 3 7\n` +
        `• cancelarcitas 1,2\n` +
        `• cancelar folio 5\n\n` +
        `*Clientes bot*\n` +
        `• clientes / ver clientes — tabla (nombre, negocio, fecha de pago, pago anterior)\n` +
        `• registrar pagos — pide nombre, folio y teléfono\n` +
        `• pagos — lista de pagos registrados\n\n` +
        `*Tickets*\n` +
        `• tickets\n` +
        `• cerrar folio 5\n` +
        `• cerrarfolios 1 2 3\n\n` +
        `*Atender un chat*\n` +
        `• hola que tal — pausa bot solo ahí\n` +
        `• (cualquier mensaje tuyo en ese chat también lo silencia)\n` +
        `• quedo pendiente de mi parte es todo\n` +
        `• SI cierro | NO solo reactivar | seguir\n\n` +
        `*Boletín*\n` +
        `• agregar info / quitar info (en el chat del contacto)\n` +
        `• ver lista\n` +
        `• enviar info\n\n` +
        `*Exclusivos*\n` +
        `• exclusivos\n` +
        `• exclusivo 55… / agregar exclusivo\n` +
        `• quitar exclusivo 55…\n\n` +
        `*Familia (fambot)*\n` +
        `• fam / familia\n` +
        `• fam 55… / agregar fam\n` +
        `• quitar fam 55…\n\n` +
        `_Escribe *comandos* o *ver comandos* para ver esta lista._`
    );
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
