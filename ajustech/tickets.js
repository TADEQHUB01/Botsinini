const db = require('../db');
const notificaciones = require('../notificaciones');
const menusBot = require('../menus_bot');

const { ESTADO_TICKETS } = db;

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function telCorto(tel) {
    const d = digitos(tel);
    if (d.length >= 10) return d.slice(-10);
    return String(tel || '').replace(/@c\.us$|@lid$/i, '') || '—';
}

function lineaTicket(t) {
    const desc = String(t.descripcion || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
    const cierre = t.cerradaEn ? `\n  Cerrado: ${t.cerradaEn}` : '';
    return (
        `• Folio ${t.folio || t.id} | estado: ${t.estado}\n` +
        `  name: ${t.name || t.nombre || '—'} — ${telCorto(t.telefono)}\n` +
        `  ${desc || '—'}\n` +
        `  Creado: ${t.creadaEn || '—'}${cierre}`
    );
}

function textoTickets() {
    const abiertos = db.ticketsAbiertos();
    const cerrados = db.ticketsCerrados();
    const resumen = db.resumenTickets();

    const bloqueAbiertos = abiertos.length
        ? abiertos.map(lineaTicket).join('\n\n')
        : 'Ninguno.';
    const bloqueCerrados = cerrados.length
        ? cerrados.slice(0, 30).map(lineaTicket).join('\n\n')
        : 'Ninguno.';

    const extraCerrados =
        cerrados.length > 30
            ? `\n\n(…y ${cerrados.length - 30} cerrado(s) más)`
            : '';

    return (
        `🎫 Tickets *${db.botIdActual()}* (${db.tablaTickets()})\n` +
        `Abiertos: ${resumen[ESTADO_TICKETS.ABIERTO]} | ` +
        `Cerrados: ${resumen[ESTADO_TICKETS.CERRADO]}\n\n` +
        `🟢 *Abiertos* (${abiertos.length})\n${bloqueAbiertos}\n\n` +
        `⚫ *Cerrados* (${cerrados.length})\n${bloqueCerrados}${extraCerrados}`
    );
}

/** Solo el admin principal (5652395987) puede ver tickets. */
function checkTickets(from) {
    if (!menusBot.usaTickets()) {
        return 'Tickets solo en Ajustech. Esta línea no abre ni lista tickets.';
    }
    if (from && !notificaciones.esAdminPrincipal(from)) {
        return 'Solo el admin principal puede ver tickets abiertos/cerrados.';
    }
    return textoTickets();
}

function quiereTickets(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
    return (
        s === 'tickets' ||
        s === 'ticket' ||
        s === 'tickes' ||
        s === 'ver tickets' ||
        s === 'estado tickets'
    );
}

module.exports = {
    checkTickets,
    textoTickets,
    quiereTickets,
    ESTADO_TICKETS
};
