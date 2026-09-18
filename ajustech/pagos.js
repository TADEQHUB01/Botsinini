const db = require('../db');
const notificaciones = require('../notificaciones');

const sesiones = new Map();

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function numeroPair(num) {
    const d = digitos(num);
    if (d.length === 10) return `521${d}`;
    if (d.length === 12 && d.startsWith('52') && !d.startsWith('521')) {
        return `521${d.slice(2)}`;
    }
    return d;
}

function quiereRegistrarPagos(t) {
    const s = normalizar(t);
    return (
        s === 'registrar pagos' ||
        s === 'registrar pago' ||
        s === 'registra pagos' ||
        s === 'registra pago' ||
        s === 'registro pagos' ||
        s === 'registro pago'
    );
}

function quiereVerPagos(t) {
    const s = normalizar(t);
    return s === 'pagos' || s === 'ver pagos' || s === 'lista pagos';
}

function quiereVerMisPagos(t) {
    const s = normalizar(t);
    return s === 'mis pagos' || s === 'mi pago' || s === 'ver mis pagos';
}

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    return sesiones.delete(from);
}

function textoFicha(p) {
    return (
        `💰 *Pago registrado*\n\n` +
        `ID: *${p.id}*\n` +
        `Folio: *${p.folio || '—'}*\n` +
        `Nombre: *${p.nombre || '—'}*\n` +
        `Teléfono: *${p.telefono || '—'}*\n` +
        `Estado: *${p.estado}*`
    );
}

function textoListaPagos() {
    const rows = db.listarPagos(20);
    if (!rows.length) {
        return (
            '📋 *Pagos* — vacío.\n' +
            'Escribe *registrar pagos* para capturar uno (nombre, folio, teléfono).'
        );
    }
    const body = rows
        .map(
            (p) =>
                `• ID ${p.id} | Folio ${p.folio || '—'} | ${p.estado}\n` +
                `  ${p.nombre || '—'} · ${p.telefono || '—'}`
        )
        .join('\n\n');
    return `📋 *Pagos* (${rows.length})\n\n${body}`;
}

function textoMisPagos(from) {
    const rows = db.pagosPorTelefono(from, 10);
    if (!rows.length) {
        return '💰 No encontré pagos ligados a este número.';
    }
    const body = rows
        .map(
            (p) =>
                `• ID ${p.id} | Folio ${p.folio || '—'} | ${p.estado}\n` +
                `  Nombre: ${p.nombre || '—'}`
        )
        .join('\n\n');
    return `💰 *Tus pagos* (${rows.length})\n\n${body}`;
}

function esAdminPagos(from) {
    return notificaciones.esAdminPrincipal(from);
}

function iniciar(from) {
    if (!esAdminPagos(from)) {
        return 'Solo el admin principal puede registrar pagos.';
    }
    sesiones.set(from, { paso: 'nombre', datos: {} });
    return (
        '💰 *Registrar pago*\n\n' +
        'Nombre del cliente?\n' +
        'Escribe *salir* para cancelar.'
    );
}

function manejar(from, textoOriginal) {
    if (!esAdminPagos(from)) {
        sesiones.delete(from);
        return 'Solo el admin principal puede gestionar pagos.';
    }
    const sesion = sesiones.get(from);
    if (!sesion) return null;

    const t = normalizar(textoOriginal);
    if (t === 'salir' || t === 'exit' || t === 'cancelar') {
        sesiones.delete(from);
        return 'Registro de pago cancelado.';
    }

    if (sesion.paso === 'nombre') {
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) return 'Escribe el *nombre del cliente*.';
        sesion.datos.nombre = nombre;
        sesion.paso = 'folio';
        return 'Folio del pago?';
    }

    if (sesion.paso === 'folio') {
        const folio = String(textoOriginal || '').trim();
        if (!folio) return 'Escribe el *folio*.';
        sesion.datos.folio = folio;
        sesion.paso = 'telefono';
        return 'Teléfono del cliente? (10 dígitos o con 52)';
    }

    if (sesion.paso === 'telefono') {
        const tel = numeroPair(textoOriginal);
        if (tel.length < 12) {
            return 'Número no válido. Ejemplo: *5512345678* o *5215512345678*';
        }
        const r = db.crearPagoRegistrado({
            telefono: `${tel}@c.us`,
            nombre: sesion.datos.nombre,
            folio: sesion.datos.folio
        });
        sesiones.delete(from);
        if (!r.ok || !r.pago) {
            return 'No se pudo guardar el pago. Intenta de nuevo con *registrar pagos*.';
        }

        // Sincroniza ficha de cliente si ya existe / crea mínima
        try {
            const cli = db.clienteBotPorTelefono(`${tel}@c.us`);
            db.upsertClienteBot({
                telefono: `${tel}@c.us`,
                nombre: sesion.datos.nombre,
                negocio: cli?.negocio || '',
                fecha_pago: cli?.fecha_pago || '',
                pago_anterior: cli?.pago_anterior || ''
            });
        } catch {
            /* ignore sync */
        }

        notificaciones.notificarPagoAdmin(r.pago).catch(() => {});
        console.log(
            `[pagos] registrado id=${r.pago.id} folio=${r.pago.folio} nombre=${r.pago.nombre}`
        );
        return `✨ Listo.\n\n${textoFicha(r.pago)}`;
    }

    return 'Escribe *salir* para cancelar.';
}

module.exports = {
    quiereRegistrarPagos,
    quiereVerPagos,
    quiereVerMisPagos,
    tieneSesion,
    cerrarSesion,
    esAdminPagos,
    iniciar,
    manejar,
    textoListaPagos,
    textoMisPagos,
    textoFicha
};
