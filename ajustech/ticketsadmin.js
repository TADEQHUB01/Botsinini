const db = require('../db');
const notificaciones = require('../notificaciones');
const menusBot = require('../menus_bot');
const { ESTADO_TICKETS } = db;

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function telCorto(tel) {
    const d = digitos(tel);
    if (d.length >= 10) return d.slice(-10);
    return String(tel || '').replace(/@c\.us$|@lid$/i, '') || '—';
}

/** Detecta: cerrar folio 5 | cerrar ticket 5 | cerrar tickets 1 2 3 | cerrarfolios 4,5 */
function quiereCerrarTickets(t) {
    const s = normalizar(t);
    return (
        /^(cerrar|cierra)\s+(el\s+)?(folio|folios|ticket|tickets)\b/.test(s) ||
        /^cerrarfolios?\b/.test(s) ||
        /^cerrartickets?\b/.test(s)
    );
}

function extraerFolios(t) {
    const s = normalizar(t);
    const nums = [...s.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]));
    return [...new Set(nums.filter((n) => Number.isFinite(n) && n >= 1))];
}

function cerrarFolios(folios) {
    if (!folios.length) {
        return {
            ok: false,
            texto:
                'Indica el folio.\n' +
                'Ejemplos:\n' +
                '• *cerrar folio 5*\n' +
                '• *cerrar tickets 3 7*\n' +
                '• *cerrarfolios 1,2,4*'
        };
    }

    const lineas = [];
    let cerrados = 0;
    let ya = 0;
    let faltan = 0;

    for (const folio of folios) {
        const r = db.cerrarTicket(folio);
        if (!r.ok) {
            faltan += 1;
            lineas.push(`• Folio ${folio}: no existe`);
            continue;
        }
        const t = r.ticket;
        if (r.yaCerrado) {
            ya += 1;
            lineas.push(
                `• Folio ${folio}: ya estaba cerrado — ${t.nombre} (${telCorto(t.telefono)})`
            );
        } else {
            cerrados += 1;
            lineas.push(
                `• Folio ${folio}: cerrado ✅ — ${t.nombre} (${telCorto(t.telefono)})`
            );
        }
    }

    const resumen = db.resumenTickets();
    return {
        ok: true,
        texto:
            `🎫 Cierre de tickets\n` +
            `Cerrados ahora: ${cerrados} | Ya cerrados: ${ya} | No encontrados: ${faltan}\n` +
            `Abiertos: ${resumen[ESTADO_TICKETS.ABIERTO]} | Cerrados: ${resumen[ESTADO_TICKETS.CERRADO]}\n\n` +
            lineas.join('\n')
    };
}

/** Solo admin principal. */
function manejarCerrarTickets(from, texto) {
    if (!menusBot.usaTickets()) {
        return 'Tickets solo en Ajustech. Esta línea no cierra tickets.';
    }
    if (from && !notificaciones.esAdminPrincipal(from)) {
        return 'Solo el admin principal puede cerrar tickets.';
    }
    return cerrarFolios(extraerFolios(texto)).texto;
}

module.exports = {
    quiereCerrarTickets,
    manejarCerrarTickets,
    cerrarFolios,
    extraerFolios
};
