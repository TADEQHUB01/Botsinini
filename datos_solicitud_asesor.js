const db = require('./db');
const notificaciones = require('./notificaciones');

const sesiones = new Map();
const pausarPendiente = new Set();

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    pausarPendiente.delete(from);
    return sesiones.delete(from);
}

function consumirPausaPendiente(from) {
    return pausarPendiente.delete(from);
}

function iniciar(from) {
    sesiones.set(from, { paso: 'nombre', datos: {} });
    return (
        '✨ Claro, te contactamos con un asesor.\n\n' +
        'Dime tu nombre.\n' +
        'Escribe *salir* para volver al menú.'
    );
}

function manejar(from, textoOriginal) {
    const sesion = sesiones.get(from);
    if (!sesion) return null;

    const t = String(textoOriginal || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (t === 'salir' || t === 'exit' || t === 'cancelar') {
        sesiones.delete(from);
        return null;
    }

    if (t.includes('menu') || t === 'hola' || t.includes('buenas')) {
        sesiones.delete(from);
        return null;
    }

    if (sesion.paso === 'nombre') {
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) {
            return 'Escribe tu nombre, por favor.';
        }
        sesion.datos.nombre = nombre;
        sesion.paso = 'descripcion';
        return (
            `Gracias, ${nombre}.\n\n` +
            'Describe brevemente qué necesitas.'
        );
    }

    if (sesion.paso === 'descripcion') {
        const descripcion = String(textoOriginal || '').trim();
        if (descripcion.length < 4) {
            return 'Escribe una breve descripción de lo que necesitas.';
        }
        sesion.datos.descripcion = descripcion;
        const solicitud = db.crearSolicitudAsesor({
            telefono: from,
            nombre: sesion.datos.nombre,
            descripcion
        });
        sesiones.delete(from);
        notificaciones.avisarAsesor(solicitud);
        pausarPendiente.add(from);
        console.log(
            `Solicitud de asesor folio=${solicitud.id} nombre=${solicitud.nombre}`
        );
        return (
            `✨ Listo, ${solicitud.nombre}. Un asesor de Ajustech te contactará.\n\n` +
            `Folio: ${solicitud.id}\n` +
            `Tu solicitud: ${solicitud.descripcion}`
        );
    }

    return 'Dime tu nombre o una breve descripción. Escribe *salir* para volver al menú.';
}

module.exports = {
    tieneSesion,
    cerrarSesion,
    consumirPausaPendiente,
    iniciar,
    manejar
};
