const db = require('./db');
const { parsearFecha, formatearFecha } = require('./indextime');

const sesiones = new Map();

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function quiereYaSoyCliente(t) {
    const s = normalizar(t);
    return (
        s.includes('ya soy cliente') ||
        s.includes('ya soy clinete') ||
        s === 'soy cliente'
    );
}

function quiereVerClientes(t) {
    const s = normalizar(t);
    return (
        s === 'clientes' ||
        s === 'ver clientes' ||
        s === 'clientes bot' ||
        s === 'tabla clientes'
    );
}

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    return sesiones.delete(from);
}

function fechaBonita(v) {
    const s = String(v || '').trim();
    if (!s) return '—';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return formatearFecha(s);
    return s;
}

function textoFicha(c) {
    return (
        `✨ *Cliente Ajustech*\n\n` +
        `Nombre: *${c.nombre || '—'}*\n` +
        `Negocio: *${c.negocio || '—'}*\n` +
        `Fecha de pago: *${fechaBonita(c.fecha_pago)}*\n` +
        `Pago anterior: *${c.pago_anterior || '—'}*`
    );
}

function textoListaAdmin() {
    const rows = db.listarClientesBots();
    if (!rows.length) {
        return '📋 *Clientes bot* — tabla vacía.\nCuando alguien escriba *ya soy cliente*, se guarda aquí.';
    }
    const body = rows
        .map(
            (c) =>
                `• ${c.nombre || '—'}\n` +
                `  Negocio: ${c.negocio || '—'}\n` +
                `  Fecha de pago: ${fechaBonita(c.fecha_pago)}\n` +
                `  Pago anterior: ${c.pago_anterior || '—'}`
        )
        .join('\n\n');
    return `📋 *Clientes bot* (${rows.length})\n\n${body}`;
}

function esVacioPagoAnterior(t) {
    const s = normalizar(t);
    return (
        s === 'no' ||
        s === 'ninguno' ||
        s === 'ninguna' ||
        s === 'n/a' ||
        s === 'na' ||
        s === '-' ||
        s === 'sin' ||
        s === 'no hay'
    );
}

function iniciar(from) {
    const actual = db.clienteBotPorTelefono(from);
    if (actual) {
        sesiones.set(from, { paso: 'pago_nuevo', datos: actual });
        return (
            textoFicha(actual) +
            '\n\n¿Registramos un pago nuevo?\nEscribe *SI* o *NO*.\n*salir* para volver al menú.'
        );
    }
    sesiones.set(from, { paso: 'nombre', datos: {} });
    return (
        '✨ Vamos a registrar tu cuenta de cliente.\n\n' +
        'Dime tu *nombre*.\n' +
        'Escribe *salir* para volver al menú.'
    );
}

function manejar(from, textoOriginal) {
    const sesion = sesiones.get(from);
    if (!sesion) return null;

    const t = normalizar(textoOriginal);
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
        if (nombre.length < 2) return 'Escribe tu nombre, por favor.';
        sesion.datos.nombre = nombre;
        sesion.paso = 'negocio';
        return `Gracias, ${nombre}.\n\n¿Cuál es el *nombre de tu negocio*?`;
    }

    if (sesion.paso === 'negocio') {
        const negocio = String(textoOriginal || '').trim();
        if (negocio.length < 2) return 'Escribe el nombre del negocio.';
        sesion.datos.negocio = negocio;
        sesion.paso = 'fecha_pago';
        return 'Fecha de pago (ejemplo *15/09/2026* o *hoy*).';
    }

    if (sesion.paso === 'fecha_pago' || sesion.paso === 'fecha_nuevo') {
        const fecha = parsearFecha(textoOriginal);
        if (!fecha) {
            return 'Fecha no válida. Usa *15/09/2026* o *hoy*.';
        }
        if (sesion.paso === 'fecha_nuevo') {
            const r = db.registrarPagoCliente(from, fecha);
            sesiones.delete(from);
            if (!r.ok) return 'No encontré tu registro. Escribe *ya soy cliente* otra vez.';
            return `✨ Pago actualizado.\n\n${textoFicha(r.cliente)}`;
        }
        sesion.datos.fecha_pago = fecha;
        sesion.paso = 'pago_anterior';
        return (
            'Pago anterior (fecha o monto).\n' +
            'Si no hay, escribe *no* o *ninguno*.'
        );
    }

    if (sesion.paso === 'pago_anterior') {
        const pagoAnterior = esVacioPagoAnterior(textoOriginal)
            ? ''
            : String(textoOriginal || '').trim();
        const r = db.upsertClienteBot({
            telefono: from,
            nombre: sesion.datos.nombre,
            negocio: sesion.datos.negocio,
            fecha_pago: sesion.datos.fecha_pago,
            pago_anterior: pagoAnterior
        });
        sesiones.delete(from);
        console.log(
            `[clientesbots] ${r.creado ? 'alta' : 'update'} id=${r.cliente.id} ${r.cliente.nombre}`
        );
        return `✨ Listo, ya estás en clientes.\n\n${textoFicha(r.cliente)}`;
    }

    if (sesion.paso === 'pago_nuevo') {
        if (t === 'si' || t === 'sí' || t.startsWith('si ')) {
            sesion.paso = 'fecha_nuevo';
            return 'Nueva fecha de pago (ejemplo *15/09/2026* o *hoy*).';
        }
        if (t === 'no') {
            sesiones.delete(from);
            return 'De acuerdo. Escribe *menú* si necesitas otra cosa.';
        }
        return 'Escribe *SI* para un pago nuevo o *NO* para salir.';
    }

    return 'Escribe *salir* para volver al menú.';
}

module.exports = {
    quiereYaSoyCliente,
    quiereVerClientes,
    tieneSesion,
    cerrarSesion,
    iniciar,
    manejar,
    textoListaAdmin,
    textoFicha
};
