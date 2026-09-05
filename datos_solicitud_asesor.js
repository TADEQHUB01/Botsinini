const db = require('./db');
const notificaciones = require('./notificaciones');

const sesiones = new Map();
const MENSAJE_INICIO_DEFAULT =
    '✨ Claro, te contactamos con un asesor.\n\n' +
    'Dime tu nombre.\n' +
    'Escribe *salir* para volver al menú.';

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    return sesiones.delete(from);
}

function iniciar(from, opciones = {}) {
    const meta = {
        contactoLabel: opciones.contactoLabel || 'Un asesor',
        mensajeInicio: opciones.mensajeInicio || MENSAJE_INICIO_DEFAULT,
        primerPaso: opciones.primerPaso === 'descripcion' ? 'descripcion' : 'nombre'
    };
    sesiones.set(from, { paso: meta.primerPaso, datos: {}, meta });
    return meta.mensajeInicio;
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
        if (sesion.datos.descripcion) {
            const contactoLabel = sesion.meta?.contactoLabel || 'Un asesor';
            const solicitud = db.crearSolicitudAsesor({
                telefono: from,
                nombre: sesion.datos.nombre,
                descripcion: sesion.datos.descripcion
            });
            sesiones.delete(from);
            notificaciones.avisarAsesor({
                ...solicitud,
                barberoSolicitado: contactoLabel
            });
            console.log(
                `Solicitud de asesor folio=${solicitud.id} nombre=${solicitud.nombre}`
            );
            return (
                `✨ Listo, ${solicitud.nombre}. ${contactoLabel} te contactará.\n\n` +
                `Folio: ${solicitud.id}\n` +
                `Tu solicitud: ${solicitud.descripcion}`
            );
        }
        sesion.paso = 'descripcion';
        return `Gracias, ${nombre}.\n\nDescribe brevemente qué necesitas.`;
    }

    if (sesion.paso === 'descripcion') {
        const descripcion = String(textoOriginal || '').trim();
        if (descripcion.length < 4) {
            return 'Escribe una breve descripción de lo que necesitas.';
        }
        sesion.datos.descripcion = descripcion;
        if (sesion.datos.nombre) {
            const contactoLabel = sesion.meta?.contactoLabel || 'Un asesor';
            const solicitud = db.crearSolicitudAsesor({
                telefono: from,
                nombre: sesion.datos.nombre,
                descripcion
            });
            sesiones.delete(from);
            notificaciones.avisarAsesor({
                ...solicitud,
                barberoSolicitado: contactoLabel
            });
            console.log(
                `Solicitud de asesor folio=${solicitud.id} nombre=${solicitud.nombre}`
            );
            return (
                `✨ Listo, ${solicitud.nombre}. ${contactoLabel} te contactará.\n\n` +
                `Folio: ${solicitud.id}\n` +
                `Tu solicitud: ${solicitud.descripcion}`
            );
        }
        sesion.paso = 'nombre';
        return 'Cuéntame tu nombre para pasarlo junto con tu mensaje.';
    }

    return 'Dime tu nombre o una breve descripción. Escribe *salir* para volver al menú.';
}

module.exports = {
    tieneSesion,
    cerrarSesion,
    iniciar,
    manejar
};
