const fs = require('fs');
const path = require('path');
const { fechaHoyISO } = require('../indextime');

const FILE = path.join(__dirname, '..', 'data', 'barber_horario.json');

const APERTURA_SABADO = '11:00';
const CIERRE_SABADO = '18:30';
const APERTURA_DOMINGO = '11:00';
const CIERRE_DOMINGO = '15:00';

function leer() {
    try {
        return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
        return {
            saturdayDate: '',
            saturdayOpenHour: '',
            saturdayCloseHour: '',
            lastAskedDate: ''
        };
    }
}

function aHHMM(valor, fallback) {
    const s = String(valor || '').trim();
    if (/^\d{1,2}:\d{2}$/.test(s)) {
        const [hh, mm] = s.split(':');
        return `${String(hh).padStart(2, '0')}:${mm}`;
    }
    if (/^\d{1,2}$/.test(s)) return `${s.padStart(2, '0')}:00`;
    return fallback;
}

function guardar(data) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2), 'utf8');
}

function snapshot() {
    return {...leer() };
}

function diaSemanaISO(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

function esSabadoISO(iso) {
    return diaSemanaISO(iso) === 6;
}

function esDomingoISO(iso) {
    return diaSemanaISO(iso) === 0;
}

function esViernesISO(iso) {
    return diaSemanaISO(iso) === 5;
}

function agregarDiasISO(iso, dias) {
    const [y, m, d] = String(iso).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + dias));
    return dt.toISOString().slice(0, 10);
}

function siguienteSabadoDesde(iso) {
    for (let i = 0; i < 7; i += 1) {
        const next = agregarDiasISO(iso, i);
        if (esSabadoISO(next)) return next;
    }
    return agregarDiasISO(iso, 1);
}

function minutosActualesMexico() {
    const ahora = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Mexico_City',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(new Date());
    const [hh, mm] = String(ahora).split(':').map(Number);
    return (hh || 0) * 60 + (mm || 0);
}

function debePreguntarSabado() {
    const hoy = fechaHoyISO();
    const data = leer();
    return esViernesISO(hoy) && minutosActualesMexico() >= 22 * 60 && data.lastAskedDate !== hoy;
}

function marcarPregunta() {
    const data = leer();
    data.lastAskedDate = fechaHoyISO();
    guardar(data);
    return snapshot();
}

function fijarSabado(hora) {
    const data = leer();
    const base = fechaHoyISO();
    data.saturdayDate = esSabadoISO(base) ? base : siguienteSabadoDesde(base);
    data.saturdayOpenHour = String(hora || '');
    guardar(data);
    return snapshot();
}

function sabadoConfigurado(fecha) {
    const data = leer();
    if (!fecha || !esSabadoISO(fecha)) return null;
    if (data.saturdayDate && data.saturdayDate !== fecha) return null;
    return data;
}

function aperturaSabado(fecha) {
    const data = sabadoConfigurado(fecha);
    if (!data) return '';
    return aHHMM(data.saturdayOpenHour, APERTURA_SABADO);
}

function cierreSabado(fecha) {
    const data = sabadoConfigurado(fecha);
    if (!data) return '';
    return aHHMM(data.saturdayCloseHour || data.saturdaycloseHour, CIERRE_SABADO);
}

function aperturaDomingo(fecha) {
    return fecha && esDomingoISO(fecha) ? APERTURA_DOMINGO : '';
}

function cierreDomingo(fecha) {
    return fecha && esDomingoISO(fecha) ? CIERRE_DOMINGO : '';
}

module.exports = {
    snapshot,
    debePreguntarSabado,
    marcarPregunta,
    fijarSabado,
    aperturaSabado,
    cierreSabado,
    aperturaDomingo,
    cierreDomingo,
    esSabadoISO,
    esDomingoISO,
    esViernesISO
};