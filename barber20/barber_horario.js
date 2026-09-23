const fs = require('fs');
const path = require('path');
const { fechaHoyISO } = require('../indextime');

const FILE = path.join(__dirname, '..', 'data', 'barber_horario.json');

function leer() {
    try {
        return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
        return { saturdayDate: '', saturdayOpenHour: '', lastAskedDate: '' };
    }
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

function aperturaSabado(fecha) {
    const data = leer();
    if (!fecha || !esSabadoISO(fecha)) return '';
    if (data.saturdayDate !== fecha) return '';
    if (!data.saturdaycloseHour) return '18:30';
    return data.saturdayOpenHour === '11' ?
        `${data.saturdayOpenHour}:00` :
        '';
}

function aperturaDomingo(fecha) {
    return fecha && esDomingoISO(fecha) ? '11:00' : '';
}

module.exports = {
    snapshot,
    debePreguntarSabado,
    marcarPregunta,
    fijarSabado,
    aperturaSabado,
    aperturaDomingo,
    esSabadoISO,
    esDomingoISO,
    esViernesISO
};