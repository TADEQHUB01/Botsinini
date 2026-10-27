const db = require('./db');
const notificaciones = require('./notificaciones');
const asesor = require('./ajustech/datos_solicitud_asesor');
const menusBot = require('./menus_bot');
const barberHorario = require('./barber20/barber_horario');
const loginEstilista = require('./barber20/login_estilista');
const {
    fechaHoyISO,
    formatearFecha,
    parsearFecha,
    parsearHora,
    esFinDeSemanaISO,
    esHoraAtencion,
    horasDisponibles,
    esFechaHoraPasada,
    CITAS_RECORDATORIO,
    MINUTOS_ANTICIPACION,
    minutosHastaCita,
    citaEstaCerca,
    citaYaPaso,
    getTime
} = require('./indextime');

const { ESTADO_CITAS } = db;

// bot2 (barbería) entra por barber20/citas_barberia.js: sin reagendar y sin menú de Ajustech.

function folioDe(c) {
    return db.folioDe(c);
}

// ============================================================================
// AJUSTECH / FLUJO COMPARTIDO
// ============================================================================
const sesiones = new Map();
/** Admin: alta manual de citas (llaman por teléfono). */
const sesionesAdmin = new Map();
const CITA_TIMEOUT_MS = 6 * 60 * 1000;
// const BARBERIA_BUFFER_MIN = 1;

// ============================================================================
// BARBERIA: configuración y reglas específicas
// ============================================================================
const DURACION_SERVICIO = {
    CORTE: 20,
    BARBA: 20,
    BARBA_Y_CORTE: 40,
    PREMIUM: 80,
    BARBA_Y_TINTE: 40,
    CORTE_BARBA_TINTE: 40
};
const BARBEROS = Object.freeze([
    { nombre: 'Hugo', keys: ['hugo'], servicios: ['Barbería'] },
    { nombre: 'Ricardo', keys: ['ricardo'], servicios: ['Barbería', 'Evaluación de color', 'Diseño de color'] },
    { nombre: 'Alex', keys: ['alex'], servicios: ['Barbería', 'Diseño de color', 'Evaluación de color'] }
]);
const BARBEROS_CHANCE = Object.freeze(BARBEROS.filter((barbero) => barbero.servicios.includes('Barbería')));

function barberoCitasPausado() {
    return false;
}

function mensajeBarberoCitasPausado(nombre) {
    if (!barberoCitasPausado(nombre)) return null;
    return 'No está disponible para citas.\nElige a *Hugo* o *Ricardo*.';
}

function getDayBarbero(fecha) {
    return diaSemanaISO(fecha || fechaHoyISO());
}

function barberoDescansaDia(nombre, fecha) {
    if (!fecha) return false;
    const dia = getDayBarbero(fecha);
    const quien = normalizarTexto(nombre);
    if (quien === 'hugo' && dia === 3) return true;
    if (quien === 'ricardo' && dia === 2) return true;
    return false;
}

/** Alex ya no se ofrece para citas. Sigue en BARBEROS por admin y citas viejas. */
function barberosAgenda() {
    return BARBEROS.filter((b) => normalizarTexto(b.nombre) !== 'alex');
}

function barberosDisponiblesDia(fecha, servicio) {
    const base = servicio ? barberosPorServicio(servicio) : barberosAgenda();
    return base.filter((b) => !barberoDescansaDia(b.nombre, fecha));
}

function textoNoDisponibleBarbero(nombre, fecha) {
    if (!barberoDescansaDia(nombre, fecha)) return '';
    const disponibles = barberosDisponiblesDia(fecha);
    const nombres = disponibles.map((b) => `*${b.nombre}*`).join(' o ');
    const no_disponible =
        `*${nombre}* no está disponible ese día.\n\n` +
        `Disponibles: ${nombres}.\n` +
        textoOpcionesBarberos(fecha);
    return no_disponible;
}

function textoOpcionesBarberos(fecha) {
    const disponibles = barberosDisponiblesDia(fecha);
    return disponibles
        .map((b, i) => {
            const extra = barberoCitasPausado(b.nombre) ? ' (No disponible)' : '';
            return `${i + 1}. ${b.nombre}${extra}`;
        })
        .join('\n');
}
//dias de descanso de los barberos
const COMENTARIO_BARBERO = Object.freeze({
    hugo: 'descansa miércoles',
    ricardo: 'descansa martes'
});

function comentarioBarbero(nombre) {
    return COMENTARIO_BARBERO[normalizarTexto(nombre)] || '';
}

function textoOpcionesBarberosCita(lista) {
    return lista
        .map((b, i) => {
            const nota = comentarioBarbero(b.nombre);
            const extra = barberoCitasPausado(b.nombre) ? ' (No disponible)' : '';
            return nota
                ? `${i + 1}. ${b.nombre}${extra} — *${nota}*`
                : `${i + 1}. ${b.nombre}${extra}`;
        })
        .join('\n');
}

function textoEligeBarbero(lista) {
    return (
        '¿Con qué barbero quieres tu cita?\n' +
        textoOpcionesBarberosCita(lista) +
        '\n\nEscribe el nombre o el número.'
    );
}

function textoNombresBarberos(fecha) {
    const lista = fecha != null ? barberosDisponiblesDia(fecha) : BARBEROS;
    return lista.map((b) => `*${b.nombre}*`).join(', ');
}

function textoPideBarbero(fecha) {
    return textoEligeBarbero(barberosDisponiblesDia(fecha));
}

function textoDescansoBarberos() {
    return 'Ricardo descansa martes. Hugo descansa miércoles. Alex no está disponible.';
}
/**
 * Flujo manual de chance: el barbero registra el servicio ocupado y se bloquea su duración.
 */
const chanceActivos = new Map();
const pausasComida = new Map();
const PAUSA_COMIDA_MS = 60 * 60 * 1000;
const chancePendientes = new Map();
const esperaMenuAdmin = new Map();
let esperaHorarioSabado = false;

function digitosTel(v) {
    return String(v || '').replace(/\D/g, '');
}

function telCitaWa(telefono) {
    const d = digitosTel(telefono);
    const diez = d.slice(-10);
    if (diez.length !== 10) return null;
    return `521${diez}@c.us`;
}

function telefonosCliente(from, idsExtra) {
    const seen = new Set();
    const out = [];
    const add = (id) => {
        if (!id) return;
        const s = String(id);
        if (seen.has(s)) return;
        seen.add(s);
        out.push(s);
        const wa = telCitaWa(s);
        if (wa && !seen.has(wa)) {
            seen.add(wa);
            out.push(wa);
        }
    };
    add(from);
    for (const id of idsExtra || []) add(id);
    return out;
}

function citasDeCliente(from, idsExtra) {
    const seen = new Set();
    const lista = [];
    for (const tel of telefonosCliente(from, idsExtra)) {
        for (const c of db.citasPorTelefono(tel)) {
            if (!seen.has(c.id)) {
                seen.add(c.id);
                lista.push(c);
            }
        }
    }
    return lista;
}

function citaClientePorFolio(id, from, idsExtra) {
    for (const tel of telefonosCliente(from, idsExtra)) {
        const cita = db.citaPorId(id, tel);
        if (cita) return cita;
    }
    return null;
}

function cancelarCitaCliente(id, from, idsExtra) {
    for (const tel of telefonosCliente(from, idsExtra)) {
        const r = db.cancelarCita(id, tel);
        if (r.ok) return r;
    }
    return { ok: false, error: 'no_encontrada' };
}

function normalizarTexto(v) {
    return String(v || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function esBarberia() {
    return menusBot.esBarberia();
}

function esTaller() {
    return menusBot.esTaller();
}

function minutosAnticipacion() {
    if (esBarberia()) return 0;
    return esTaller() ? 60 : MINUTOS_ANTICIPACION;
}

function textoAnticipacion() {
    const min = minutosAnticipacion();
    if (min === 60) return '1 hora';
    if (min > 60 && min % 60 === 0) return `${min / 60} horas`;
    return `${min} minutos`;
}

function esUltimaCitaDelDia(fecha, hora) {
    const hh = parsearHora(hora) || hora;
    if (!hh || !esBarberia()) return false;
    return BARBEROS.some((b) => {
        const horario = horarioDe(b.nombre, fecha);
        return horario && hh === horario.horaFin;
    });
}

function horaMuyPronto(fecha, hora) {
    const hh = parsearHora(hora) || hora;
    if (esUltimaCitaDelDia(fecha, hh) && minutosHastaCita(fecha, hh) >= 0) return false;
    return esFechaHoraPasada(fecha, hora, minutosAnticipacion());
}

function esSabadoHangar(fecha) {
    return diaSemanaISO(fecha || fechaHoyISO()) === 6;
}

function horasDisponiblesHangar(fecha) {
    const tope = esSabadoHangar(fecha) ? 13 : 19;
    const horas = [];
    for (let h = 9; h <= tope; h += 1) {
        if (h === 14) continue;
        horas.push(`${String(h).padStart(2, '0')}:00`);
    }
    return horas;
}

function esHoraValidaHangar(hhmm, fecha) {
    const hh = parsearHora(hhmm) || hhmm;
    return Boolean(hh && horasDisponiblesHangar(fecha).includes(hh));
}

function textoRangoHora(fecha) {
    if (esBarberia()) {
        try {
            if (typeof barberHorario.esSabadoISO === 'function' && barberHorario.esSabadoISO(fecha)) {
                return '11:00 y 18:30 (sábado)';
            }
            if (typeof barberHorario.esDomingoISO === 'function' && barberHorario.esDomingoISO(fecha)) {
                return '11:00 y 3 pm (domingo)';
            }
        } catch (err) {
            console.warn('textoRangoHora:', err.message || err);
        }
        return '11:00 y 8 pm';
    }
    if (esTaller()) {
        if (esSabadoHangar(fecha)) return '9:00 y 13:00 (sábado)';
        return '9:00 y 19:00. De 14:00 a 15:00 no se recibe a nadie';
    }
    return '9:00 y 17:00';
}

function moduloBarberia() {
    return require('./barber20/functionBarber20');
}

function horaActualSlotMexico() {
    /* ajuste temp: mueve el chance al siguiente bloque de 20 minutos. */
    const ahora = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Mexico_City',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(new Date());
    let [hh, mm] = String(ahora).split(':').map(Number);
    if (!Number.isFinite(hh)) hh = 0;
    if (!Number.isFinite(mm)) mm = 0;
    const slotMin = Math.ceil(mm / 20) * 20;
    if (slotMin === 60) {
        hh = (hh + 1) % 24;
        return `${String(hh).padStart(2, '0')}:00`;
    }
    return `${String(hh).padStart(2, '0')}:${String(slotMin).padStart(2, '0')}`;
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

function horaAMinutos(hhmm) {
    const [hh, mm] = String(hhmm || '00:00').split(':').map(Number);
    return (hh || 0) * 60 + (mm || 0);
}

function bloquesCada20Minutos(inicio, fin) {
    const out = [];
    const tope = Math.round(fin * 60);
    for (let min = Math.round(inicio * 60); min <= tope; min += 20) {
        const hh = Math.floor(min / 60);
        const mm = min % 60;
        out.push(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    }
    const ultimoHh = Math.floor(tope / 60);
    const ultimoMm = tope % 60;
    const ultimo = `${String(ultimoHh).padStart(2, '0')}:${String(ultimoMm).padStart(2, '0')}`;
    if (out.length && out[out.length - 1] !== ultimo) out.push(ultimo);
    return out;
}

function servicioBarberia(servicio, textoOriginal) {
    const texto = normalizarTexto(`${servicio || ''} ${textoOriginal || ''}`);
    if (texto.includes('premium')) return 'Servicio premium';
    if ((texto.includes('corte') && texto.includes('barba') && texto.includes('tinte')) || texto.includes('corte + barba')) {
        return 'Corte + barba y tinte';
    }
    if (texto.includes('barba') && texto.includes('tinte')) return 'Tinte de barba';
    if (texto.includes('barba') && texto.includes('corte')) return 'Barba y corte';
    if (texto.includes('barba')) return 'Barba';
    if (texto.includes('corte')) return 'Corte';
    return 'Barbería';
}

// BARBERIA: duración de cada servicio para bloquear horarios.
function duracionServicio(servicio) {
    const t = normalizarTexto(servicio);
    if (t.includes('premium')) return DURACION_SERVICIO.PREMIUM;
    if ((t.includes('corte') && t.includes('barba') && t.includes('tinte')) || t.includes('corte + barba')) {
        return DURACION_SERVICIO.CORTE_BARBA_TINTE;
    }
    if (t.includes('barba') && t.includes('tinte')) return DURACION_SERVICIO.BARBA_Y_TINTE;
    if (t.includes('barba') && t.includes('corte')) return DURACION_SERVICIO.BARBA_Y_CORTE;
    return DURACION_SERVICIO.CORTE;
}

// BARBERIA: horarios y disponibilidad propios del negocio.
function horasDisponiblesPerfil() {
    if (esTaller()) return horasDisponiblesHangar(fechaHoyISO());
    if (!esBarberia()) return horasDisponibles();
    return horasDisponiblesEnFecha(fechaHoyISO());
}

function esHoraValidaPerfil(hhmm, fecha = fechaHoyISO()) {
    const hh = parsearHora(hhmm) || hhmm;
    if (!hh) return false;
    if (esTaller()) return esHoraValidaHangar(hh, fecha);
    if (!esBarberia()) return esHoraAtencion(hh);
    const minutos = hh.slice(-2);
    if (!['00', '20', '40'].includes(minutos)) return false;
    return barberosAgenda().some((b) => horaEnTurnoBarbero(b.nombre, fecha, hh));
}

function barberoPorTexto(texto) {
    const s = normalizarTexto(texto);
    return BARBEROS.find((b) => b.keys.some((k) => s.includes(k))) || null;
}

function barberoChancePorTexto(texto) {
    const s = normalizarTexto(texto);
    return BARBEROS_CHANCE.find((b) => b.keys.some((k) => s.includes(k))) || null;
}

function barberosPorServicio(servicio) {
    const serv = String(servicio || '').trim();
    if (!esBarberia()) return [];
    if (['barberia', 'barba', 'corte', 'barba y corte', 'barba y tinte', 'tinte de barba', 'corte + barba y tinte', 'corte barba y tinte', 'servicio premium'].includes(normalizarTexto(serv))) {
        return barberosAgenda().filter((b) => b.servicios.includes('Barbería') && horarioDe(b.nombre));
    }
    return barberosAgenda().filter((b) => b.servicios.includes(serv) && horarioDe(b.nombre));
}

function textoBarberosDisponibles(servicio) {
    const lista = barberosPorServicio(servicio);
    return lista.map((b, i) => `${i + 1}. ${b.nombre}`).join('\n');
}

function chanceClave(barbero) {
    return normalizarTexto(barbero);
}

function chanceActivoDe(barbero) {
    const item = chanceActivos.get(chanceClave(barbero));
    if (!item) return null;
    if (Date.now() >= item.hasta) {
        chanceActivos.delete(chanceClave(barbero));
        return null;
    }
    return item;
}

function barberoOcupadoPorChance(fecha, hora, barbero, duracionMin = 20) {
    if (!esBarberia()) return false;
    if (fecha !== fechaHoyISO()) return false;
    const activo = chanceActivoDe(barbero);
    if (!activo) return false;
    const inicio = horaAMinutos(hora);
    const chanceInicio = horaAMinutos(activo.slotHora);
    const chanceFin = chanceInicio + (activo.duracionMin || 20);
    return inicio < chanceFin && inicio + duracionMin > chanceInicio;
}

function horaExtraTurno(fn, fecha, fallback) {
    try {
        if (typeof fn !== 'function') return fallback;
        return fn.call(barberHorario, fecha) || fallback;
    } catch (err) {
        console.warn('barberHorario extra:', err.message || err);
        return fallback;
    }
}

function horarioDe(nombre, fecha) {
    const base = db.horarioBarbero(nombre);
    if (!base) return null;
    try {
        if (fecha && typeof barberHorario.esSabadoISO === 'function' && barberHorario.esSabadoISO(fecha)) {
            return {
                ...base,
                horaInicio: horaExtraTurno(barberHorario.aperturaSabado, fecha, '11:00'),
                horaFin: horaExtraTurno(barberHorario.cierreSabado, fecha, '18:30')
            };
        }
        if (fecha && typeof barberHorario.esDomingoISO === 'function' && barberHorario.esDomingoISO(fecha)) {
            return {
                ...base,
                horaInicio: horaExtraTurno(barberHorario.aperturaDomingo, fecha, '11:00'),
                horaFin: horaExtraTurno(barberHorario.cierreDomingo, fecha, '15:00')
            };
        }
    } catch (err) {
        console.warn('horarioDe:', err.message || err);
    }
    return base;
}

function diasTurnoBarbero(horario) {
    return String((horario && horario.dias) || '')
        .split(',')
        .map((d) => normalizarTexto(d))
        .filter(Boolean);
}

function barberoTrabajaDia(nombre, fecha) {
    if (!fecha) return false;
    if (barberoDescansaDia(nombre, fecha)) return false;
    const horario = horarioDe(nombre);
    if (!horario) return false;
    if (barberosAgenda().some((b) => normalizarTexto(b.nombre) === normalizarTexto(nombre))) {
        return true;
    }
    const dia = nombreDiaDesdeFecha(fecha);
    return diasTurnoBarbero(horario).includes(normalizarTexto(dia));
}

function horaEnTurnoBarbero(nombre, fecha, hora, duracionMin = 20) {
    const horario = horarioDe(nombre, fecha);
    if (!horario || !barberoTrabajaDia(nombre, fecha)) return false;
    const hh = parsearHora(hora) || hora;
    if (!hh) return false;
    if (hh < horario.horaInicio || hh > horario.horaFin) return false;
    const inicioMin = horaAMinutos(hh);
    const finMin = horaAMinutos(horario.horaFin);
    if (inicioMin === finMin) return true;
    return inicioMin + Number(duracionMin || 20) <= finMin;
}

function horasTurnoBarbero(nombre, fecha) {
    try {
        const horario = horarioDe(nombre, fecha);
        if (!horario || !barberoTrabajaDia(nombre, fecha)) return [];
        const inicio = horaAMinutos(horario.horaInicio) / 60;
        const fin = horaAMinutos(horario.horaFin) / 60;
        if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin <= inicio) return [];
        return bloquesCada20Minutos(inicio, fin);
    } catch (err) {
        console.warn('horasTurnoBarbero:', err.message || err);
        return [];
    }
}

function pausaComidaDe(barbero) {
    const key = normalizarTexto(barbero);
    const item = pausasComida.get(key);
    if (!item) return null;
    if (Date.now() >= item.hasta) {
        pausasComida.delete(key);
        return null;
    }
    return item;
}

function barberoEnPausaComida(fecha, hora, barbero, duracionMin = 20) {
    if (!esBarberia() || fecha !== fechaHoyISO()) return false;
    const p = pausaComidaDe(barbero);
    if (!p) return false;
    const inicio = horaAMinutos(hora);
    const fin = inicio + Number(duracionMin || 20);
    return inicio < p.finMin && fin > p.inicioMin;
}

function barberoDisponible(fecha, hora, barbero, exceptId, duracionMin = 20) {
    if (esBarberia() && !horaEnTurnoBarbero(barbero, fecha, hora, duracionMin)) return false;
    if (barberoEnPausaComida(fecha, hora, barbero, duracionMin)) return false;
    if (barberoOcupadoPorChance(fecha, hora, barbero, duracionMin)) return false;
    if (!esBarberia()) return !db.slotOcupado(fecha, hora, exceptId, barbero);
    const inicio = horaAMinutos(hora);
    const fin = inicio + Number(duracionMin || 20);
    return !db.cruceHorarioBarbero({
        barbero,
        fecha,
        inicioMin: inicio,
        finMin: fin,
        exceptId
    });
}

function fechaPermitida(fecha) {
    if (esTaller()) return diaSemanaISO(fecha) !== 0;
    if (!esBarberia()) return !esFinDeSemanaISO(fecha);
    return barberosAgenda().some((b) => barberoTrabajaDia(b.nombre, fecha));
}

function agregarDiasISO(iso, dias) {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + dias));
    return dt.toISOString().slice(0, 10);
}

function diaSemanaISO(fecha) {
    const [y, m, d] = String(fecha || '').split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12)).getUTCDay();
}

function siguienteFechaPorDia(textoOriginal) {
    const t = normalizarTexto(textoOriginal);
    const mapa = {
        domingo: 0,
        lunes: 1,
        martes: 2,
        miercoles: 3,
        jueves: 4,
        viernes: 5,
        sabado: 6
    };
    const objetivo = Object.entries(mapa).find(([nombre]) => t === nombre || t.includes(nombre));
    if (!objetivo) return null;

    const hoy = fechaHoyISO();
    for (let i = 0; i < 14; i += 1) {
        const fecha = agregarDiasISO(hoy, i);
        if (diaSemanaISO(fecha) === objetivo[1]) return fecha;
    }
    return null;
}

function parsearFechaFlexible(textoOriginal) {
    return parsearFecha(textoOriginal) || siguienteFechaPorDia(textoOriginal);
}

function horasDisponiblesEnFecha(fecha) {
    if (esTaller()) return horasDisponiblesHangar(fecha);
    if (!esBarberia()) return horasDisponibles();
    const horas = new Set();
    for (const b of barberosAgenda()) {
        for (const h of horasTurnoBarbero(b.nombre, fecha)) horas.add(h);
    }
    return [...horas].sort();
}

function sesionCitaExpirada(sesion) {
    if (!esBarberia()) return false;
    if (!sesion) return false;
    if (sesion.modo && sesion.modo !== 'salon') return false;
    const touchedAt = Number(sesion.touchedAt || 0);
    return touchedAt > 0 && Date.now() - touchedAt >= CITA_TIMEOUT_MS;
}

function clienteBarberRegistrado(from) {
    if (!esBarberia()) return null;
    const cli = db.clienteAgendaPorTelefono(from);
    if (!cli || !String(cli.nombre || '').trim()) return null;
    return cli;
}

/**
 * Horarios de atención (9:00–17:00). Si la lista base no existiera, se genera.
 * Luego quita ocupados y horas ya pasadas del día.
 */
function getHorariosDisponibles(fecha, barbero, duracionMin) {
    const dia = fecha || fechaHoyISO();
    const dur = Number(duracionMin || 20);
    const nombre = String(barbero || '').trim();
    let base;
    if (esBarberia() && nombre) {
        base = horasTurnoBarbero(nombre, dia);
    } else {
        base = horasDisponiblesEnFecha(dia);
    }
    if (!Array.isArray(base) || !base.length) {
        base = [];
        if (!esBarberia()) {
            for (let h = 9; h < 18; h += 1) {
                base.push(`${String(h).padStart(2, '0')}:00`);
            }
        }
    }
    const libres = base.filter((h) => {
        if (horaMuyPronto(dia, h)) return false;
        if (nombre) return barberoDisponible(dia, h, nombre, undefined, dur);
        if (!esBarberia()) {
            if (db.slotOcupado(dia, h)) return false;
            return true;
        }
        return barberosAgenda().some((b) => barberoDisponible(dia, h, b.nombre, undefined, dur));
    });
    return { fecha: dia, horas: libres, base };
}

function textoLibresPorBarbero(fecha, barberoFiltro, duracionMin) {
    const dur = Number(duracionMin || 20);
    const lista = barberoFiltro ?
        barberosAgenda().filter((b) => b.nombre === barberoFiltro) :
        barberosAgenda();
    return lista
        .map((b) => {
            if (!barberoTrabajaDia(b.nombre, fecha)) {
                return `*${b.nombre}*: no trabaja ese día`;
            }
            const { horas } = getHorariosDisponibles(fecha, b.nombre, dur);
            if (!horas.length) return `*${b.nombre}*: sin espacios libres`;
            return `*${b.nombre}*: ${horas.join(', ')}`;
        })
        .join('\n');
}

function textoHorariosDisponibles(textoCmd) {
    /* ajuste temp: flujo que calcula y muestra horarios disponibles. */
    const s = normalizarTexto(textoCmd);
    let fecha = fechaHoyISO();
    const resto = s.replace(/^horarios\s*(disponibles)?\s*/i, '').trim();
    const barbero = esBarberia() ? barberoPorTexto(resto) : null;
    const restoFecha = barbero ?
        resto.replace(new RegExp(`\\b(?:de\\s+)?${normalizarTexto(barbero.nombre)}\\b`, 'i'), '').trim() :
        resto;
    if (restoFecha && restoFecha !== 'hoy') {
        const p = parsearFecha(restoFecha);
        if (p) fecha = p;
    }
    if (!fechaPermitida(fecha)) {
        return (
            `📅 ${formatearFecha(fecha)} no está disponible.\n` +
            (esBarberia() ?
                `Turnos 11:00–8 pm. Domingo 11:00–3 pm. ${textoDescansoBarberos()}` :
                esTaller() ?
                'Lunes a viernes 9:00 a 19:00 (14:00–15:00 cerrado). Sábado 9:00 a 13:00.' :
                'Solo hay citas de lunes a viernes (9:00–17:00).'
            )
        );
    }
    if (esBarberia()) {
        const etiqueta = fecha === fechaHoyISO() ? 'hoy' : formatearFecha(fecha);
        return (
                `📅 Horarios *libres* ${barbero ? `de *${barbero.nombre}* ` : ''}*${etiqueta}* (${formatearFecha(fecha)}):\n\n` +
            textoLibresPorBarbero(fecha, barbero?.nombre) +
            '\n\nSolo salen espacios libres (ocupados y horas que ya pasaron no se muestran).'
        );
    }
    const { horas } = getHorariosDisponibles(fecha, barbero?.nombre);
    const etiqueta = fecha === fechaHoyISO() ? 'hoy' : formatearFecha(fecha);
    let horasMostrar = horas;
    let notaVentana = '';
    if (!esTaller() && fecha === fechaHoyISO() && horas.length > 4) {
        const ahoraMin = minutosActualesMexico();
        const desde = ahoraMin + 120;
        const hasta = ahoraMin + 240;
        const ventana = horas.filter((h) => {
            const min = horaAMinutos(h);
            return min >= desde && min <= hasta;
        });
        if (ventana.length) {
            horasMostrar = ventana;
            notaVentana =
                '\n\nTe muestro primero solo el siguiente lapso útil de *2 a 4 horas* para no saturar al cliente ni al barbero.';
        } else {
            horasMostrar = horas.slice(0, 4);
            notaVentana =
                '\n\nTe muestro solo los primeros horarios cercanos disponibles para no saturar al cliente.';
        }
    }
    if (!horas.length) {
        return (
            `📅 Sin horarios libres *${etiqueta}* (${formatearFecha(fecha)}).\n` +
            'Prueba *horarios mañana* u otro día.'
        );
    }
    return (
        `📅 Horarios disponibles *${etiqueta}* (${formatearFecha(fecha)}):\n\n` +
        horasMostrar.join(', ') +
        notaVentana +
        `\n\nAnticipación mínima: ${textoAnticipacion()}.\nAlta manual: *agregar cita*`
    );
}

// COMPARTIDO: alta directa en DB para Ajustech y barbería.
function añadirCita({ nombre, telefono, fecha, hora, servicio, barbero }) {
    const nom = String(nombre || '').trim();
    const tel = telCitaWa(telefono);
    const dia = fecha || fechaHoyISO();
    const hh = parsearHora(hora) || hora;
    const serv = String(servicio || 'Cita').trim() || 'Cita';
    const barber = String(barbero || '').trim();

    if (nom.length < 2) return { ok: false, error: 'Nombre inválido.' };
    if (!tel) return { ok: false, error: 'Teléfono inválido (10 dígitos).' };
    if (!dia || !fechaPermitida(dia)) {
        return {
            ok: false,
            error: esBarberia()
                ? `Fecha inválida. Turnos 11:00–8 pm. Domingo 11:00–3 pm. ${textoDescansoBarberos()}`
                : esTaller()
                  ? 'Fecha inválida. Hangar66: lunes a sábado (domingo cerrado).'
                  : 'Fecha inválida (solo lunes a viernes).'
        };
    }
    if (!hh || !esHoraValidaPerfil(hh, dia)) {
        return { ok: false, error: `Hora inválida (${textoRangoHora(dia)}).` };
    }
    if (horaMuyPronto(dia, hh)) {
        return {
            ok: false,
            error: esBarberia()
                ? 'Esa hora ya pasó. Elige una que aún no haya pasado.'
                : `Esa hora ya no está disponible (mínimo ${textoAnticipacion()} de anticipación).`
        };
    }
    if (esBarberia()) {
        const valido = barberosPorServicio(serv).some((b) => b.nombre === barber);
        if (!valido) {
            return { ok: false, error: 'Barbero inválido para ese servicio.' };
        }
    }
    const ocupado = esBarberia()
        ? !barberoDisponible(dia, hh, barber, undefined, duracionServicio(serv))
        : db.slotOcupado(dia, hh, undefined, barber);
    if (ocupado) {
        const libres = getHorariosDisponibles(dia, barber).horas;
        return {
            ok: false,
            error: `Horario ocupado. Libres: ${libres.join(', ') || 'ninguno'}`
        };
    }
        // Guarda en la base de datos la cita capturada por el flujo administrativo.
    const result = db.crearCita({
        telefono: tel,
        nombre: nom,
        fecha: dia,
        hora: hh,
        servicio: serv,
        barbero: barber
    });
    if (!result.ok) {
        return { ok: false, error: 'No se pudo guardar (slot ocupado).' };
    }
    notificaciones.avisarCita('agendada', result.cita).catch(() => {});
    if (esBarberia()) syncTablaDisponibilidad(dia);
    return { ok: true, cita: result.cita };
}

function anclarSesionAdmin(sesion, from, idsExtra) {
    const keys = new Set([from, ...(idsExtra || [])].map((id) => String(id || '')).filter(Boolean));
    for (const k of keys) sesionesAdmin.set(k, sesion);
    return sesion;
}

function sesionAdminDe(from, idsExtra) {
    const keys = [from, ...(idsExtra || [])].map((id) => String(id || '')).filter(Boolean);
    for (const k of keys) {
        if (sesionesAdmin.has(k)) return sesionesAdmin.get(k);
    }
    return null;
}

function tieneSesionAdmin(from, idsExtra) {
    return Boolean(sesionAdminDe(from, idsExtra));
}

function cerrarSesionAdmin(from) {
    return sesionesAdmin.delete(from);
}

function esAlexAdmin(from, idsExtra) {
    const ids = [from, ...(idsExtra || [])];
    const telAlex = String(db.horarioBarbero('Alex')?.telefono || '3337272520').replace(/\D/g, '').slice(-10);
    for (const id of ids) {
        const ses = loginEstilista.sesionDe(id);
        if (ses && ses.user === 'alex') return true;
        const diez = String(id || '').replace(/\D/g, '').slice(-10);
        if (diez.length === 10 && diez === telAlex) return true;
    }
    return false;
}

function iniciarAgregarCitaAdmin(from, idsExtra) {
    clearEsperaMenu(from);
    if (esBarberia() && !esAlexAdmin(from, idsExtra)) {
        return 'Solo *Alex* (admin) puede agregar citas a mano.';
    }
    // AJUSTECH: nombre, teléfono, fecha y servicio.
    if (!esBarberia()) {
        sesionesAdmin.set(from, { tipo: 'alta', paso: 'nombre', datos: {} });
        return (
            '📅 *Agregar cita* (manual / llamada)\n\n' +
            'Nombre del cliente?\n' +
            'Escribe *salir* para cancelar.'
        );
    }

    // BARBERIA: servicio, cliente, fecha, hora y barbero.
    sesionesAdmin.set(from, { tipo: 'alta', paso: 'servicio_inicial', datos: {} });
    return (
        '📅 *Agregar cita* (manual / llamada)\n\n' +
        'Selecciona el servicio:\n' +
        moduloBarberia().textoListaServiciosBarber({ incluirAdmin: true }) +
        '\n\nEl salón no se agenda aquí. Escribe el número o el nombre.'
    );
}

function quiereChance(t) {
    return normalizarTexto(t).startsWith('chance');
}

function textoMisCitasEstilista(from) {
    const ses = loginEstilista.sesionDe(from);
    if (!ses) {
        return loginEstilista.textoMenuEstilista(null);
    }
    const todas = [
        ...db.citasPendientes(),
        ...db.citasAgendadas(),
        ...db.citasPorEstado(ESTADO_CITAS.CHANCE)
    ];
    const mias = todas.filter((c) => {
        if (ses.menu === 'salon') {
            const s = normalizarTexto(c.servicio || '');
            return (
                s.includes('salon') ||
                s.includes('dama') ||
                s.includes('color') ||
                s.includes('alisado') ||
                s.includes('planchado') ||
                s.includes('maquillaje') ||
                s.includes('peinado')
            );
        }
        return normalizarTexto(c.barbero || '') === normalizarTexto(ses.nombre);
    });
    const pend = mias.filter((c) => c.estado === ESTADO_CITAS.PENDIENTE);
    const conf = mias.filter((c) => c.estado === ESTADO_CITAS.AGENDADA);
    const linea = (c) =>
        `• Folio *${folioDe(c)}* — ${c.nombre}\n` +
        `  ${formatearFecha(c.fecha)} ${c.hora}\n` +
        `  ${c.servicio}${c.barbero ? ` · ${c.barbero}` : ''}\n` +
        `  ${
            c.estado === ESTADO_CITAS.PENDIENTE
                ? '📩 pendiente'
                : c.estado === ESTADO_CITAS.CHANCE
                    ? '🟢 chance'
                    : '✅ agendada'
        }`;
    if (!mias.length) {
        return (
            `📋 *Citas de ${ses.nombre}*\n\n` +
            'No tienes citas agendadas.\n\n' +
            loginEstilista.textoMenuEstilista(ses)
        );
    }
    return (
        `📋 *Citas de ${ses.nombre}*\n\n` +
        (pend.length ? `📩 *Pendientes* (${pend.length})\n${pend.map(linea).join('\n\n')}\n\n` : '') +
        (conf.length ? `✅ *Agendadas* (${conf.length})\n${conf.map(linea).join('\n\n')}\n\n` : '') +
        `Cancelar folio: *4 19*\nMenú: *menu estilista*`
    );
}

function minutosAHora(minutos) {
    let m = Number(minutos) || 0;
    if (m < 0) m = 0;
    if (m >= 24 * 60) m = 24 * 60 - 1;
    const hh = Math.floor(m / 60);
    const mm = m % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function finMinutosDeCita(c) {
    if (c && c.horaFin) return horaAMinutos(c.horaFin);
    return horaAMinutos(c && c.hora) + duracionServicio(c && c.servicio);
}

function minutosMexicoAMs(minutos) {
    const ahora = Date.now();
    const actual = horaAMinutos(moduloBarberia().horaMexicoHHMM(ahora));
    return ahora + (minutos - actual) * 60000;
}

/** Siguiente hueco: ahora, o al acabar el último chance (memoria + DB). */
function proximoInicioChance(barbero, fecha, duracionMin) {
    const mem = moduloBarberia().checkchance(barbero, chanceActivos);
    let inicioMin = horaAMinutos(mem.horaInicio);
    let enCola = Boolean(mem.enCola);
    for (let i = 0; i < 24; i += 1) {
        const cruce = db.cruceHorarioBarbero({
            barbero,
            fecha,
            inicioMin,
            finMin: inicioMin + duracionMin
        });
        if (!cruce) {
            return {
                inicioMin,
                horaInicio: minutosAHora(inicioMin),
                inicio: minutosMexicoAMs(inicioMin),
                enCola
            };
        }
        if (cruce.estado !== ESTADO_CITAS.CHANCE) return { error: cruce };
        const fin = finMinutosDeCita(cruce);
        if (!(fin > inicioMin)) return { error: cruce };
        inicioMin = fin;
        enCola = true;
    }
    return { error: { nombre: 'Cola', servicio: 'chance', hora: minutosAHora(inicioMin), estado: 'ocupado' } };
}

/** Solo barbero. chance Luis corte → ahora + duración, guarda estado chance. */
function chance(cliente, servicio, barbero) {
    if (!esBarberia()) return '❌ Chance solo es función del barbero.';
    const serv = moduloBarberia().resolverServicioChance(servicio);
    if (!serv) {
        return `❌ Servicio "${servicio}" no existe.\nUsa: corte · barba · barba y corte · premium · tinte de barba · corte + barba y tinte`;
    }
    const barber = String(barbero || '').trim();
    if (!barber) return '❌ Falta el barbero. *login alex* y luego *chance Luis corte*.';
    const nombre = String(cliente || '').replace(/\s+/g, ' ').trim();
    const letras = loginEstilista.letrasNombre
        ? loginEstilista.letrasNombre(nombre)
        : nombre.replace(/[^\p{L}]/gu, '').length;
    if (letras < 3) {
        return '❌ El nombre del cliente son mínimo 3 letras. Ejemplo: *chance Ana corte*';
    }

    const enComida = pausaComidaDe(barber);
    if (enComida) {
        return (
            `🍔 *${barber}* está en pausa comida hasta las *${enComida.horaFin}*.\n` +
            `Escribe *fin comida* si ya volvió.`
        );
    }
    const fecha = fechaHoyISO();
    const when = proximoInicioChance(barber, fecha, serv.minutos);
    if (when.error) {
        const cruce = when.error;
        const hasta = cruce.horaFin || minutosAHora(horaAMinutos(cruce.hora) + duracionServicio(cruce.servicio));
        return (
            `❌ Horario ocupado.\n\n` +
            `${cruce.nombre} — ${cruce.servicio}\n` +
            `${cruce.hora} a ${hasta} (${cruce.estado})\n\n` +
            `No se registró el chance.`
        );
    }
    const horaInicio = when.horaInicio;
    const inicioMin = when.inicioMin;
    const finMin = inicioMin + serv.minutos;
    const horaFin = minutosAHora(finMin);
    if (when.enCola) {
        console.log(`[chance] cola automática ${barber} ${horaInicio}–${horaFin}`);
    }

    const guardado = db.crearChance({
        telefono: 'walk-in',
        nombre,
        fecha,
        hora: horaInicio,
        horaFin,
        servicio: serv.nombre,
        barbero: barber
    });
    if (!guardado.ok) {
        if (guardado.cruce) {
            return `❌ Horario ocupado. Folio ${guardado.cruce.id} (${guardado.cruce.hora}).`;
        }
        return '❌ No se pudo guardar el chance.';
    }

    const mem = moduloBarberia().registrarChance({
        cliente: nombre,
        servicio: serv.nombre,
        barbero: barber,
        slotHora: horaInicio,
        activos: chanceActivos,
        inicioMs: when.inicio
    });
    syncTablaDisponibilidad(fecha);
    return (
        `🟢 *Chance registrado*\n\n` +
        `Folio: *${folioDe(guardado.cita)}*\n` +
        `Barbero: *${barber}*\n` +
        `Cliente: *${nombre}*\n` +
        `Servicio: *${serv.nombre}*\n` +
        `De *${horaInicio}* a *${horaFin}* (${serv.minutos} min)\n` +
        (when.enCola ? 'En cola: empieza al terminar el chance anterior.\n' : '') +
        (mem.ok ? 'Quedó bloqueado en la agenda.' : '')
    );
}

function sesionBarberoEn(ids) {
    for (const id of ids || []) {
        const ses = loginEstilista.sesionDe(id);
        if (ses && ses.menu === 'barberia') return ses;
    }
    return null;
}

function manejarChanceRapido(from, textoOriginal, idsExtra) {
    if (!esBarberia()) return '❌ Chance solo es función del barbero.';
    const parsed = loginEstilista.parsearChanceClienteServicio(textoOriginal);
    const ses = sesionBarberoEn([from, ...(idsExtra || [])]);
    if (parsed && parsed.cliente && parsed.servicio && !parsed.vacio && !parsed.flujoViejo && !parsed.sinServicio) {
        const porTexto = parsed.barbero ? (barberoPorTexto(parsed.barbero) || {}).nombre : '';
        return chance(parsed.cliente, parsed.servicio, porTexto || (ses && ses.nombre) || '');
    }
    if (ses) return iniciarChanceAdmin(from, textoOriginal, idsExtra);
    if (!parsed || parsed.vacio || parsed.flujoViejo) {
        return 'Usa *chance Luis corte*\n(antes: *login hugo* o *login ricardo*)';
    }
    if (parsed.sinServicio) {
        return `❌ Servicio no existe.\nEjemplo: *chance Luis corte*`;
    }
    return chance(parsed.cliente, parsed.servicio, parsed.barbero ? (barberoPorTexto(parsed.barbero) || {}).nombre : '');
}

function quierePausaComida(t) {
    const s = normalizarTexto(t);
    return (
        s === 'pausa comida' ||
        s.startsWith('pausa comida ') ||
        s === 'fin comida' ||
        s === 'quitar pausa comida' ||
        s === 'fin pausa comida'
    );
}

function barberoDesdePausaComida(from, textoOriginal) {
    const t = normalizarTexto(textoOriginal).replace(/^(pausa comida|fin comida|quitar pausa comida|fin pausa comida)\s*/, '');
    const porTexto = t ? barberoPorTexto(t) || barberoChancePorTexto(t) : null;
    if (porTexto) return porTexto.nombre;
    const ses = loginEstilista.sesionDe(from);
    if (ses && ses.menu === 'barberia' && ses.nombre) return ses.nombre;
    return '';
}

function iniciarPausaComida(barbero) {
    const inicio = Date.now();
    const hasta = inicio + PAUSA_COMIDA_MS;
    const horaInicio = moduloBarberia().horaMexicoHHMM(inicio);
    const horaFin = moduloBarberia().horaMexicoHHMM(hasta);
    const item = {
        barbero,
        inicio,
        hasta,
        horaInicio,
        horaFin,
        inicioMin: horaAMinutos(horaInicio),
        finMin: horaAMinutos(horaInicio) + 60
    };
    pausasComida.set(normalizarTexto(barbero), item);
    syncTablaDisponibilidad(fechaHoyISO());
    return item;
}

function manejarPausaComida(from, textoOriginal) {
    if (!esBarberia()) return '❌ La pausa comida es de barbería.';
    const t = normalizarTexto(textoOriginal);
    const quitar =
        t === 'fin comida' || t === 'quitar pausa comida' || t === 'fin pausa comida' || t.startsWith('fin comida ');
    const barbero = barberoDesdePausaComida(from, textoOriginal);
    if (!barbero) {
        return (
            '¿Quién sale a comer?\n\n' +
            '• *login alex* y luego *pausa comida*\n' +
            '• o *pausa comida hugo* / *pausa comida ricardo*'
        );
    }
    if (quitar) {
        const habia = pausaComidaDe(barbero);
        pausasComida.delete(normalizarTexto(barbero));
        syncTablaDisponibilidad(fechaHoyISO());
        if (!habia) return `*${barbero}* no tenía pausa comida.`;
        return `▶️ *${barbero}* ya volvió. Se quitó la pausa comida.`;
    }
    const item = iniciarPausaComida(barbero);
    return (
        `🍔 *Pausa comida*\n\n` +
        `Barbero: *${barbero}*\n` +
        `De *${item.horaInicio}* a *${item.horaFin}* (1 hora)\n\n` +
        `No se agendan huecos ni chance en ese rato.\n` +
        `Si vuelve antes: *fin comida*.`
    );
}

function quierePendientes(t) {
    return esBarberia() && moduloBarberia().quiereVerPendientes(t);
}

function quiereConfirmarCitaEstilista(t) {
    return esBarberia() && Boolean(moduloBarberia().parsearConfirmarCita(t));
}

function quiereRechazarCitaEstilista(t) {
    return esBarberia() && Boolean(moduloBarberia().parsearRechazarCita(t));
}

function textoPendientesAdmin() {
    return 'La cita ya queda agendada. No hay pendientes ni confirmar.';
}

function slotsTablaBarberia(fecha) {
    return horasDisponiblesEnFecha(fecha);
}

function syncTablaDisponibilidad(fecha) {
    if (!esBarberia() || !fecha) return;
    try {
        const horas = slotsTablaBarberia(fecha);
        const citasDia = db.citasPorFecha(fecha);
        for (const barbero of barberosAgenda()) {
            for (const hora of horas) {
                if (!horaEnTurnoBarbero(barbero.nombre, fecha, hora)) {
                    db.upsertDisponibilidad({
                        barbero: barbero.nombre,
                        dia: fecha,
                        hora,
                        estado: 'ocupado',
                        folio: null
                    });
                    continue;
                }
                let estado = 'libre';
                let folio = null;
                const inicio = horaAMinutos(hora);
                const fin = inicio + 20;
                for (const cita of citasDia) {
                    if (cita.barbero !== barbero.nombre) continue;
                    const c0 = horaAMinutos(cita.hora);
                    const c1 = c0 + duracionServicio(cita.servicio);
                    if (inicio < c1 && fin > c0) {
                        estado = cita.estado === ESTADO_CITAS.PENDIENTE ? 'pendiente' : 'ocupado';
                        folio = cita.id;
                        break;
                    }
                }
                if (estado === 'libre' && barberoEnPausaComida(fecha, hora, barbero.nombre, 20)) {
                    estado = 'ocupado';
                }
                if (estado === 'libre' && barberoOcupadoPorChance(fecha, hora, barbero.nombre, 20)) {
                    estado = 'ocupado';
                }
                db.upsertDisponibilidad({
                    barbero: barbero.nombre,
                    dia: fecha,
                    hora,
                    estado,
                    folio
                });
            }
        }
    } catch (err) {
        console.warn('syncTablaDisponibilidad:', err.message || err);
    }
}

function armarCeldasDisponibilidad(fecha) {
    syncTablaDisponibilidad(fecha);
    const filas = db.listarDisponibilidad(fecha);
    const horas = [...new Set(filas.map((f) => f.hora))].sort();
    const celdas = {};
    for (const f of filas) {
        if (!celdas[f.hora]) celdas[f.hora] = {};
        celdas[f.hora][f.barbero] = f;
    }
    return { horas, celdas };
}

function quiereDisponibilidad(t) {
    return esBarberia() && moduloBarberia().quiereVerDisponibilidad(t);
}

function textoDisponibilidadAdmin(textoCmd) {
    try {
        const resto = moduloBarberia().parsearDisponibilidad(textoCmd);
        let fecha = fechaHoyISO();
        const barbero = barberoPorTexto(resto);
        let restoFecha = resto;
        if (barbero) {
            restoFecha = resto
                .replace(new RegExp(`\\b(?:de\\s+)?${normalizarTexto(barbero.nombre)}\\b`, 'i'), '')
                .trim();
        }
        if (restoFecha === 'manana' || restoFecha.includes('manana')) {
            fecha = agregarDiasISO(fechaHoyISO(), 1);
        } else if (restoFecha && restoFecha !== 'hoy') {
            const p = parsearFechaFlexible(restoFecha);
            if (p) fecha = p;
        }
        const { horas, celdas } = armarCeldasDisponibilidad(fecha);
        return moduloBarberia().textoTablaDisponibilidad({
            fecha,
            etiqueta: fecha === fechaHoyISO() ? 'hoy' : formatearFecha(fecha),
            barberos: barbero ? [barbero.nombre] : barberosAgenda().map((b) => b.nombre),
            horas,
            celdas
        });
    } catch (err) {
        console.warn('textoDisponibilidadAdmin:', err.message || err);
        return 'No pude armar la disponibilidad. Intenta de nuevo en un momento.';
    }
}

function manejarConfirmarCitaEstilista(texto, from) {
    if (esBarberia()) {
        return 'La cita ya queda agendada. El barbero no confirma.';
    }
    const parsed = moduloBarberia().parsearConfirmarCita(texto);
    if (!parsed) return 'Usa *confirmar 3*\nEjemplo: *confirmar 3*';
    let barbero = parsed.barbero;
    if (!barbero && from) {
        const ses = loginEstilista.sesionDe(from);
        if (ses && ses.menu === 'barberia') barbero = ses.nombre;
    }
    if (barbero) {
        const match = barberoPorTexto(barbero);
        barbero = match ? match.nombre : barbero;
    }
    const r = db.confirmarCitaPendiente(parsed.folio, barbero);
    if (!r.ok) {
        if (r.error === 'no_existe') return `No encontré el folio ${parsed.folio}.\nEscribe *mis_citas* para ver los números.`;
        if (r.error === 'estado') return `El folio ${parsed.folio} no está pendiente (estado: ${r.cita?.estado || '—'}).\nEscribe *mis_citas*.`;
        return `No se pudo confirmar el folio ${parsed.folio}.`;
    }
    notificaciones.avisarCita('confirmada', r.cita).catch(() => {});
    syncTablaDisponibilidad(r.cita.fecha);
    return (
        `✅ *Cita confirmada*\n\n` +
        `Folio: *${r.cita.id}*\n` +
        `Cliente: *${r.cita.nombre}*\n` +
        `Servicio: *${r.cita.servicio}*\n` +
        `Día: *${formatearFecha(r.cita.fecha)}*  ${r.cita.hora}\n` +
        (r.cita.barbero ? `Estilista: *${r.cita.barbero}*\n` : '') +
        `\nYa quedó *agendada*. El cliente fue avisado.\n\n` +
        `Siguiente: *1* mis citas  ·  *2 3* confirmar  ·  *4 7* cancelar  ·  *14* logout`
    );
}

function manejarRechazarCitaEstilista(texto) {
    if (esBarberia()) {
        return 'La cita ya queda agendada. El barbero no rechaza. Para cancelar: *4 19*.';
    }
    const parsed = moduloBarberia().parsearRechazarCita(texto);
    if (!parsed) return 'Usa *rechazar 4*.';
    const r = db.rechazarCitaPendiente(parsed.folio);
    if (!r.ok) {
        if (r.error === 'no_existe') return `No encontré el folio ${parsed.folio}.`;
        if (r.error === 'estado') return `El folio ${parsed.folio} no está pendiente (estado: ${r.cita?.estado || '—'}).`;
        return `No se pudo rechazar el folio ${parsed.folio}.`;
    }
    notificaciones.avisarCita('rechazada', r.cita).catch(() => {});
    syncTablaDisponibilidad(r.cita.fecha);
    return (
        `❌ Solicitud rechazada.\n\n` +
        `Folio: *${r.cita.id}*\n` +
        `${resumen(r.cita)}\n\n` +
        `El cliente fue notificado.`
    );
}

// ============================================================================
// BARBERIA: flujo chance y selección manual de barbero
// ============================================================================
function textoServiciosChance() {
    return moduloBarberia().textoListaServiciosBarber({ incluirAdmin: true });
}

function iniciarChanceAdmin(from, textoOriginal, idsExtra) {
    const ses = sesionBarberoEn([from, ...(idsExtra || [])]);
    const porTexto = barberoChancePorTexto(textoOriginal);
    const barbero = (ses && { nombre: ses.nombre }) || porTexto;
    const sesion = {
        tipo: 'chance',
        paso: barbero ? 'nombre' : 'barbero',
        datos: barbero ? { barbero: barbero.nombre } : {}
    };
    anclarSesionAdmin(sesion, from, idsExtra);
    if (barbero) {
        return `🟢 *Chance* — *${barbero.nombre}*\n\nNombre del cliente?`;
    }
    return `¿Qué barbero se ocupó?\n${textoOpcionesBarberos()}\n\nEscribe el nombre o el número.`;
}

function manejarAdmin(from, textoOriginal, idsExtra) {
    const sesion = sesionAdminDe(from, idsExtra);
    if (!sesion) return null;
    if (sesion.tipo === 'chance') return manejarChanceAdmin(from, textoOriginal, idsExtra);
    if (sesion.tipo === 'cancelar_barbero') return manejarCancelarBarberoAdmin(from, textoOriginal);
    return manejarAgregarCitaAdmin(from, textoOriginal);
}

function manejarAgregarCitaAdmin(from, textoOriginal) {
    const sesion = sesionesAdmin.get(from);
    if (!sesion) return null;

    const t = normalizarTexto(textoOriginal);

    if (t === 'salir' || t === 'exit' || t === 'cancelar') {
        sesionesAdmin.delete(from);
        return 'Alta de cita cancelada.';
    }

    if (sesion.paso === 'servicio_inicial') {
        const servicio =
            moduloBarberia().parsearServicioBarberNumero(textoOriginal) ||
            servicioBarberia(textoOriginal, textoOriginal);
        if (!['barba y corte', 'barba', 'corte', 'servicio premium', 'barba y tinte', 'tinte de barba', 'corte + barba y tinte', 'corte barba y tinte'].includes(normalizarTexto(servicio))) {
            return 'Elige 1 a 6: corte, barba, barba y corte, servicio premium, tinte de barba o corte + barba y tinte.';
        }
        sesion.datos.servicio = servicio;
        sesion.paso = 'barbero';
        return (
            `Servicio: *${servicio}*\n\n` +
            '¿Qué barbero atiende?\n' +
            textoOpcionesBarberos() +
            '\n\nEscribe el nombre o el número.'
        );
    }

    if (sesion.paso === 'nombre') {
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) return 'Escribe el nombre completo.';
        sesion.datos.nombre = nombre;
        const cliente = db.clienteAgendaPorNombre(nombre);
        const telRegistrado = telCitaWa(cliente?.telefono || '');
        if (telRegistrado) {
            sesion.datos.telefono = telRegistrado;
            sesion.paso = 'fecha';
            const ult4 = String(cliente.telefono || '').replace(/\D/g, '').slice(-4) || '----';
            return (
                'Ok, *' + (cliente.nombre || nombre) + '*\.\n\n' +
                'Ya encontré su teléfono registrado terminado en *' + ult4 + '*.\n' +
                '¿Qué día?\n' +
                'Escribe *hoy*, *mañana*, *lunes*, *viernes* o dd/mm/aaaa.'
            );
        }
        const sugerencias = db.buscarClientesAgenda(nombre, 5);
        if (sugerencias.length) {
            sesion.paso = 'cliente_existente';
            sesion.sugerencias = sugerencias.map((c) => c.id);
            return (
                'No encontré coincidencia exacta para *' + nombre + '*.\n\n' +
                'Tal vez es uno de estos clientes:\n' +
                sugerencias
                    .map((c, i) => {
                        const ult4 = String(c.telefono || '').replace(/\D/g, '').slice(-4) || '----';
                        return i + 1 + '. ' + (c.nombre || '—') + ' · termina en ' + ult4;
                    })
                    .join('\n') +
                '\n\nEscribe el número si es uno de la lista, o escribe *nuevo* para capturar otro teléfono.'
            );
        }
        sesion.paso = 'telefono';
        return 'Ok, *' + nombre + '*.' + '\n\nTeléfono (10 dígitos)?\nEjemplo: 5512345678';
    }

    if (sesion.paso === 'cliente_existente') {
        if (t === 'nuevo' || t === 'nueva' || t === 'otro') {
            sesion.paso = 'telefono';
            delete sesion.sugerencias;
            return 'Ok, *' + sesion.datos.nombre + '*.\n\nTeléfono (10 dígitos)?\nEjemplo: 5512345678';
        }
        const idx = Number(t);
        const clienteId = Number.isFinite(idx) ? sesion.sugerencias?.[idx - 1] : null;
        const cliente = clienteId ? db.clienteAgendaPorId(clienteId) : null;
        const telRegistrado = telCitaWa(cliente?.telefono || '');
        if (!cliente || !telRegistrado) {
            return 'Escribe un número de la lista o *nuevo* para capturar el teléfono.';
        }
        sesion.datos.nombre = cliente.nombre || sesion.datos.nombre;
        sesion.datos.telefono = telRegistrado;
        delete sesion.sugerencias;
        sesion.paso = 'fecha';
        return (
            'Ok, usaré a *' + sesion.datos.nombre + '*.\n\n' +
            '¿Qué día?\n' +
            'Escribe *hoy*, *mañana*, *lunes*, *viernes* o dd/mm/aaaa.'
        );
    }

    if (sesion.paso === 'telefono') {
        const tel = telCitaWa(textoOriginal);
        if (!tel) return 'Teléfono inválido. 10 dígitos. Ejemplo: 5512345678';
        sesion.datos.telefono = tel;
        sesion.paso = 'fecha';
        return (
            '¿Qué día?\n' +
            'Escribe *hoy*, *mañana*, *lunes*, *viernes* o dd/mm/aaaa.\n' +
            'También: *horarios hoy* en otro mensaje si solo quieres ver huecos.'
        );
    }

    if (sesion.paso === 'fecha') {
        const fecha = parsearFechaFlexible(textoOriginal);
        if (!fecha) return 'No entendí la fecha. Usa hoy, mañana, lunes, viernes o dd/mm/aaaa.';
        if (fecha < fechaHoyISO()) return 'Esa fecha ya pasó.';
        if (sesion.datos.barbero && !barberoTrabajaDia(sesion.datos.barbero, fecha)) {
            return `*${sesion.datos.barbero}* no trabaja ese día. ${textoDescansoBarberos()}`;
        }
        if (!fechaPermitida(fecha)) {
            return esBarberia()
                ? `Ese día no hay barbero de turno. ${textoDescansoBarberos()}`
                : esTaller()
                  ? 'Domingo no hay servicio. Elige lunes a sábado.'
                  : 'Solo lunes a viernes. Elige otro día.';
        }
        const { horas } = getHorariosDisponibles(
            fecha,
            sesion.datos.barbero,
            duracionServicio(sesion.datos.servicio)
        );
        if (!horas.length) {
            return `Sin horarios libres el ${formatearFecha(fecha)}. Elige otro día.`;
        }
        sesion.datos.fecha = fecha;
        sesion.paso = 'hora';
        return (
            `Día: ${formatearFecha(fecha)}` +
            (sesion.datos.barbero ? ` con *${sesion.datos.barbero}*` : '') +
            '\n\nHorarios libres:\n' +
            horas.join(', ') +
            '\n\nEscribe la hora. Ejemplo: 15:00'
        );
    }

    if (sesion.paso === 'hora') {
        const hora = parsearHora(textoOriginal);
        if (!hora) return 'No entendí la hora. Ejemplo: 15:00';
        if (!esHoraValidaPerfil(hora, sesion.datos.fecha)) {
            return `Debe ser entre ${textoRangoHora(sesion.datos.fecha)}.`;
        }
        if (horaMuyPronto(sesion.datos.fecha, hora)) {
            const libres = getHorariosDisponibles(
                sesion.datos.fecha,
                sesion.datos.barbero,
                duracionServicio(sesion.datos.servicio)
            ).horas;
            return esBarberia()
                ? `Esa hora ya pasó.\nLibres: ${libres.join(', ') || 'ninguno'}`
                : `Esa hora ya no está disponible (mínimo ${textoAnticipacion()}).\nLibres: ${libres.join(', ') || 'ninguno'}`;
        }
        if (!esBarberia() && db.slotOcupado(sesion.datos.fecha, hora)) {
            const libres = getHorariosDisponibles(sesion.datos.fecha).horas;
            return `Ocupado.\nLibres: ${libres.join(', ') || 'ninguno'}`;
        }
        sesion.datos.hora = hora;
        if (esBarberia() && sesion.datos.servicio && sesion.datos.barbero) {
            if (
                !barberoDisponible(
                    sesion.datos.fecha,
                    sesion.datos.hora,
                    sesion.datos.barbero,
                    undefined,
                    duracionServicio(sesion.datos.servicio)
                )
            ) {
                const libres = getHorariosDisponibles(
                sesion.datos.fecha,
                sesion.datos.barbero,
                duracionServicio(sesion.datos.servicio)
            ).horas;
                return `*${sesion.datos.barbero}* ya no está libre a esa hora.\nLibres: ${libres.join(', ') || 'ninguno'}`;
            }
            sesion.paso = 'confirmacion';
            return (
                'Confirma la cita manual:\n\n' +
                resumen(sesion.datos) +
                `\nBarbero: ${sesion.datos.barbero}` +
                `\nTel: ${sesion.datos.telefono}` +
                '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.'
            );
        }
        if (esBarberia() && sesion.datos.servicio) {
            const duracionMin = duracionServicio(sesion.datos.servicio);
            const disponibles = barberosPorServicio(sesion.datos.servicio).filter((b) =>
                barberoDisponible(sesion.datos.fecha, sesion.datos.hora, b.nombre, undefined, duracionMin)
            );
            if (!disponibles.length) {
                return 'No hay barberos libres para ese servicio en ese horario. Elige otra hora.';
            }
            sesion.paso = 'barbero';
            return (
                '¿Qué barbero lo atiende?\n' +
                disponibles.map((b, i) => `${i + 1}. ${b.nombre}`).join('\n') +
                '\n\nEscribe el nombre.'
            );
        }
        sesion.paso = 'servicio';
        if (esBarberia()) {
            sesion.paso = 'servicio_inicial';
            return (
                'Selecciona el servicio:\n' +
                moduloBarberia().textoListaServiciosBarber({ incluirAdmin: true }) +
                '\n\nEl salón no se agenda aquí. Escribe el número o el nombre.'
            );
        }
        if (menusBot.esDemo()) {
            return 'Servicio?\n' + menusBot.textoOpcionesServicio() + '\nO escribe el servicio.';
        }
        return (
            'Servicio?\n' +
            '1. Sitio web\n2. Chatbot\n3. Automatización\n' +
            '4. Plan Inicial Contenido + Ads\n' +
            'O escribe el servicio.'
        );
    }
    // Selección de servicio según el perfil del bot.
    if (sesion.paso === 'servicio') {
        if (esBarberia()) {
            sesion.paso = 'servicio_inicial';
            return manejarAgregarCitaAdmin(from, textoOriginal);
        }
        let servicio = String(textoOriginal || '').trim();
        if (menusBot.esDemo()) {
            servicio = menusBot.resolverServicio(t, textoOriginal);
            if (!servicio || servicio.length < 2) return menusBot.textoPideServicio();
        } else if (t === '1' || t.includes('sitio') || t.includes('web')) {
            servicio = 'Sitio web';
        } else if (t === '2' || t.includes('chatbot')) {
            servicio = 'Chatbot';
        } else if (t === '3' || t.includes('automat')) {
            servicio = 'Automatización';
        } else if (
            t === '4' ||
            t.includes('contenido') ||
            t.includes('ads') ||
            t.includes('plan inicial') ||
            t.includes('fotos') ||
            t.includes('redes')
        ) {
            servicio = 'Plan Inicial Contenido + Ads';
        }
        if (servicio.length < 2) {
            return 'Escribe el servicio (web, chatbot, automatización o contenido + ads).';
        }
        sesion.datos.servicio = esBarberia() ? servicioBarberia(servicio, textoOriginal) : servicio;
        if (esBarberia()) {
            const duracionMin = duracionServicio(sesion.datos.servicio);
            const disponibles = barberosPorServicio(servicio).filter((b) =>
                barberoDisponible(sesion.datos.fecha, sesion.datos.hora, b.nombre, undefined, duracionMin)
            );
            if (!disponibles.length) {
                return 'No hay barberos libres para ese servicio en ese horario. Elige otra hora.';
            }
            sesion.paso = 'barbero';
            return (
                '¿Qué barbero lo atiende?\n' +
                disponibles.map((b, i) => `${i + 1}. ${b.nombre}`).join('\n') +
                '\n\nEscribe el nombre.'
            );
        }
        sesion.paso = 'confirmacion';
        return (
            'Confirma la cita manual:\n\n' +
            resumen(sesion.datos) +
            `\nTel: ${sesion.datos.telefono}` +
            '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'barbero') {
        const opciones = barberosDisponiblesDia(sesion.datos.fecha, sesion.datos.servicio);
        const elegidoPorNumero = opciones[Number(t) - 1] || null;
        const elegido = elegidoPorNumero || barberoPorTexto(textoOriginal);
        if (elegido) {
            const pausado = mensajeBarberoCitasPausado(elegido.nombre);
            if (pausado) return pausado;
            if (normalizarTexto(elegido.nombre) === 'alex') {
                return 'Alex ya no está disponible para citas.\nElige a *Hugo* o *Ricardo*.';
            }
        }
        if (!elegido || !opciones.some((b) => b.nombre === elegido.nombre)) {
            const no_disponible = elegido ? textoNoDisponibleBarbero(elegido.nombre, sesion.datos.fecha) : '';
            if (no_disponible) return no_disponible;
            return `Escribe ${textoNombresBarberos(sesion.datos.fecha)} o el número.\n${textoOpcionesBarberos(sesion.datos.fecha)}`;
        }
        if (!sesion.datos.fecha) {
            sesion.datos.barbero = elegido.nombre;
            sesion.paso = 'nombre';
            return `Ok, *${elegido.nombre}*.\n\nNombre del cliente?\nEscribe *salir* para cancelar.`;
        }
        if (!barberoDisponible(
            sesion.datos.fecha,
            sesion.datos.hora,
            elegido.nombre,
            undefined,
            duracionServicio(sesion.datos.servicio)
        )) {
            return `${elegido.nombre} ya no está libre en ese horario. Elige otro barbero u otra hora.`;
        }
        sesion.datos.barbero = elegido.nombre;
        sesion.paso = 'confirmacion';
        return (
            'Confirma la cita manual:\n\n' +
            resumen(sesion.datos) +
            `\nBarbero: ${sesion.datos.barbero}` +
            `\nTel: ${sesion.datos.telefono}` +
            '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'confirmacion') {
        if (menusBot.esNegacionPaso(t)) {
            sesionesAdmin.delete(from);
            return 'No se guardó la cita.';
        }
        if (!menusBot.esAfirmacionPaso(t) && t !== 'confirmar') {
            return 'Escribe *1* / *SI* para guardar o *2* / *NO* para cancelar.';
        }
        const result = añadirCita(sesion.datos);
        sesionesAdmin.delete(from);
        if (!result.ok) return `⚠️ ${result.error}`;
        db.upsertClienteAgenda({
            telefono: result.cita.telefono,
            nombre: result.cita.nombre
        });
        notificaciones.avisarCita('nueva', result.cita).catch(() => {});
        console.log(
            `Cita manual DB folio=${folioDe(result.cita)} dia=${result.cita.fecha} hora=${result.cita.hora}`
        );
        return (
            `✨ Cita agregada (manual).\nFolio: *${folioDe(result.cita)}*\n\n` +
            resumen(result.cita) +
            `\n\nRecordatorio ${CITAS_RECORDATORIO} min antes.`
        );
    }

    return 'Escribe *salir* para cancelar el alta.';
}

function manejarChanceAdmin(from, textoOriginal, idsExtra) {
    const sesion = sesionAdminDe(from, idsExtra);
    if (!sesion) return null;
    const t = normalizarTexto(textoOriginal);
    if (t === 'salir' || t === 'exit' || t === 'cancelar') {
        for (const [k, v] of [...sesionesAdmin.entries()]) {
            if (v === sesion) sesionesAdmin.delete(k);
        }
        return 'Chance cancelado.';
    }

    if (sesion.paso === 'barbero') {
        const agenda = barberosAgenda();
        const elegido = agenda[Number(t) - 1] || barberoPorTexto(textoOriginal);
        if (!elegido || !agenda.some((b) => b.nombre === elegido.nombre)) {
            return `Escribe ${textoNombresBarberos()} o el número.`;
        }
        sesion.datos.barbero = elegido.nombre;
        sesion.paso = 'nombre';
        return `🟢 *Chance* — *${elegido.nombre}*\n\nNombre del cliente?`;
    }

    if (sesion.paso === 'nombre') {
        const nombre = String(textoOriginal || '').replace(/\s+/g, ' ').trim();
        if (loginEstilista.letrasNombre(nombre) < 3) {
            return 'Nombre del cliente? Mínimo 3 letras.';
        }
        sesion.datos.nombre = nombre;
        sesion.paso = 'servicio';
        return `Cliente: *${nombre}*.\n\nServicio?\n${textoServiciosChance()}`;
    }

    if (sesion.paso === 'servicio') {
        const servicio =
            moduloBarberia().parsearServicioBarberNumero(textoOriginal) ||
            servicioBarberia(textoOriginal, textoOriginal);
        if (!['corte', 'barba', 'barba y corte', 'servicio premium', 'barba y tinte', 'tinte de barba', 'corte + barba y tinte', 'corte barba y tinte'].includes(normalizarTexto(servicio))) {
            return `Servicio?\n${textoServiciosChance()}`;
        }
        for (const [k, v] of [...sesionesAdmin.entries()]) {
            if (v === sesion) sesionesAdmin.delete(k);
        }
        return chance(sesion.datos.nombre, servicio, sesion.datos.barbero);
    }

    return 'Escribe *chance*.';
}

function quiereCancelarBarbero(t) {
    const s = normalizarTexto(t);
    return esBarberia() && (s === 'cancelar cita' || s === 'cancelar citas');
}

function iniciarCancelarBarberoAdmin(from, idsExtra) {
    const ses = { tipo: 'cancelar_barbero', paso: 'barbero', datos: {} };
    sesionesAdmin.set(from, ses);
    for (const id of idsExtra || []) {
        if (id) sesionesAdmin.set(String(id), ses);
    }
    return `¿De qué barbero quieres cancelar una cita?\n${textoOpcionesBarberos()}\n\nEscribe el nombre.`;
}

function sesionCancelarBarberoDe(ids) {
    for (const id of ids || []) {
        const ses = sesionesAdmin.get(id);
        if (ses && ses.tipo === 'cancelar_barbero') return id;
    }
    return '';
}

function manejarCancelarBarberoSiHaySesion(ids, textoOriginal) {
    const clave = sesionCancelarBarberoDe(ids);
    if (!clave) return null;
    return manejarCancelarBarberoAdmin(clave, textoOriginal);
}

function manejarCancelarBarberoAdmin(from, textoOriginal) {
    const sesion = sesionesAdmin.get(from);
    if (!sesion) return null;
    const t = normalizarTexto(textoOriginal);
    if (t === 'salir' || t === 'exit') {
        sesionesAdmin.delete(from);
        return 'Cancelación por barbero cancelada.';
    }

    if (sesion.paso === 'barbero') {
        const agenda = barberosAgenda();
        const elegido = agenda[Number(t) - 1] || barberoPorTexto(textoOriginal);
        if (!elegido || !agenda.some((b) => b.nombre === elegido.nombre)) {
            return `Escribe ${textoNombresBarberos()} o el número.`;
        }
        const lista = db.citasAgendadas().filter((c) => normalizarTexto(c.barbero) === normalizarTexto(elegido.nombre));
        if (!lista.length) {
            sesionesAdmin.delete(from);
            return `No hay citas agendadas para *${elegido.nombre}*.`;
        }
        sesion.datos.barbero = elegido.nombre;
        sesion.paso = 'folio';
        return (
            `Citas de *${elegido.nombre}*:\n\n` +
            lista
                .map(
                    (c) =>
                        `• Folio ${c.id}: ${formatearFecha(c.fecha)} ${c.hora} — ${c.nombre} (${c.servicio || '—'})`
                )
                .join('\n') +
            '\n\n¿Qué cita quieres cancelar? Escribe el folio.'
        );
    }

    if (sesion.paso === 'folio') {
        const folio = Number(String(textoOriginal || '').trim());
        if (!folio) return 'Escribe el folio de la cita a cancelar.';
        const cita = db.citaPorFolio(folio);
        if (!cita || cita.estado !== ESTADO_CITAS.AGENDADA) {
            return `No encontré una cita agendada con folio ${folio}.`;
        }
        if (normalizarTexto(cita.barbero) !== normalizarTexto(sesion.datos.barbero)) {
            return `Ese folio no pertenece a *${sesion.datos.barbero}*.`;
        }
        const r = db.cancelarCitaPorId(folio);
        sesionesAdmin.delete(from);
        if (!r.ok) return `No se pudo cancelar el folio ${folio}.`;
        notificaciones.avisarCita('cancelada', r.cita).catch(() => {});
        return (
            `✅ Cita cancelada.\n\n` +
            `Barbero: *${sesion.datos.barbero}*\n` +
            `Folio: *${r.cita.id}*\n` +
            `${formatearFecha(r.cita.fecha)} ${r.cita.hora} — ${r.cita.nombre}`
        );
    }

    return `Escribe ${textoNombresBarberos()}.`;
}

// --- Agendar ---
function quiereAgendar(t) {
    if (quiereReagendar(t) || quiereCancelar(t)) return false;
    if (esBarberia()) {
        return (
            (t.includes('agendar') && !t.includes('reagendar')) ||
            t.includes('reservar') ||
            t === 'cita' ||
            t.includes('nueva cita')
        );
    }
    const nAgendar = esTaller() ? '3' : '5';
    return (
        t === nAgendar ||
        t.startsWith(`${nAgendar}.`) ||
        t.startsWith(`${nAgendar})`) ||
        t.startsWith(`${nAgendar} `) ||
        (t.includes('agendar') && !t.includes('reagendar')) ||
        t.includes('reservar') ||
        t === 'cita' ||
        t.includes('nueva cita')
    );
}

// --- Cancelar ---
function quiereCancelar(t) {
    if (esBarberia()) {
        return t === 'cancelar' || t.includes('cancelar cita') || /^cancelar\s+\d+/.test(t);
    }
    const nCancelar = esTaller() ? '4' : '6';
    return (
        t === nCancelar ||
        t.startsWith(`${nCancelar}.`) ||
        t.startsWith(`${nCancelar})`) ||
        t.startsWith(`${nCancelar} `) ||
        t === 'cancelar' ||
        t.includes('cancelar cita')
    );
}

function quiereReagendar(t) {
    if (esBarberia()) return false;
    return (
        t === '7' ||
        t.startsWith('7.') ||
        t.startsWith('7)') ||
        t.startsWith('7 ') ||
        t.includes('reagendar') ||
        t.includes('reagandar') ||
        t.includes('re agendar') ||
        t.includes('reagendar mi cita') ||
        t.includes('cambiar cita') ||
        t.includes('mover cita')
    );
}

function quiereMisCitas(t) {
    if (esTaller() && (t === '5' || t.startsWith('5.') || t.startsWith('5)') || t.startsWith('5 '))) {
        return true;
    }
    if (esBarberia() && (t === '4' || t.startsWith('4.') || t.startsWith('4)') || t.startsWith('4 '))) {
        return true;
    }
    return (
        t === 'mis_citas' ||
        t.includes('mis citas') ||
        t.includes('mi cita') ||
        t.includes('ver mis citas') ||
        t.includes('ver mi cita') ||
        t.includes('mis reservas') ||
        t.includes('mis turnos')
    );
}

function quiereAgendaAdmin(t) {
    return t === 'citas' || t === 'agenda';
}

function quiereAgendaSemanaAdmin(t) {
    return t === 'citas semana' || t === 'agenda semana' || t === 'citas de la semana';
}

function quiereAgendaMesAdmin(t) {
    return t === 'citas mes' || t === 'agenda mes' || t === 'citas del mes';
}

/** Admin: agregar cita / añadir cita (cuando llaman por teléfono). */
function quiereAgregarCitaAdmin(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    return (
        s === 'agregar cita' ||
        s === 'añadir cita' ||
        s === 'anadir cita' ||
        s === 'cita manual' ||
        s === 'nueva cita manual' ||
        s === 'agregar citas'
    );
}

/** Admin: horarios / horarios hoy / horarios disponibles / horarios mañana */
function quiereHorariosDisponibles(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    if (s === 'horarios' || s === 'horarios disponibles' || s === 'horarios hoy') return true;
    if (s.startsWith('horarios ')) return true;
    return false;
}

function quiereCitasConcluidas(t) {
    return (
        t === 'concluidas' ||
        t === 'citas concluidas' ||
        t === 'estado citas' ||
        t === 'citas estado' ||
        t.includes('citas concluidas') ||
        t.includes('ver concluidas')
    );
}

function quiereCancelarFolio(t) {
    return t.match(/^cancelar\s+(\d+)$/);
}

/** Admin: cancelar cita 7 | cancelar citas 3 8 | cancelarcitas 1,2 */
function quiereCancelarCitaAdmin(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    if (/^cancelarcitas?\b/.test(s)) return true;
    if (/^(cancelar|cancela)\s+folios?\b/.test(s) && /\d/.test(s)) return true;
    // plural = comando admin (con o sin folio)
    if (/^(cancelar|cancela)\s+(las\s+)?citas\b/.test(s)) return true;
    // singular solo si trae folio (si no, el cliente usa el flujo normal)
    if (/^(cancelar|cancela)\s+(la\s+)?cita\b/.test(s) && /\d/.test(s)) return true;
    return false;
}

function extraerFoliosCitaAdmin(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    const nums = [...s.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]));
    return [...new Set(nums.filter((n) => Number.isFinite(n) && n >= 1))];
}

function manejarCancelarCitaAdmin(texto) {
    const folios = extraerFoliosCitaAdmin(texto);
    if (!folios.length) {
        return (
            'Indica el folio de la cita.\n' +
            'Ejemplos:\n' +
            '• *cancelar cita 7*\n' +
            '• *cancelar citas 3 8*\n' +
            '• *cancelarcitas 1,2*\n\n' +
            'Escribe *citas* o *agenda* para ver folios.'
        );
    }

    const lineas = [];
    let okN = 0;
    let failN = 0;
    const canceladas = [];

    for (const folio of folios) {
        const r = db.cancelarCitaPorId(folio);
        if (!r.ok) {
            failN += 1;
            if (r.error === 'no_existe') {
                lineas.push(`• Folio ${folio}: no existe`);
            } else if (r.error === 'estado' && r.cita) {
                lineas.push(
                    `• Folio ${folio}: no se puede (estado *${r.cita.estado}*) — ${r.cita.nombre}`
                );
            } else {
                lineas.push(`• Folio ${folio}: no se pudo cancelar`);
            }
            continue;
        }
        okN += 1;
        canceladas.push(r.cita);
        lineas.push(
            `• Folio ${folio}: cancelada ✅ — ${r.cita.nombre}\n` +
                `  ${formatearFecha(r.cita.fecha)} ${r.cita.hora} — ${r.cita.telefono}\n` +
                `  Cliente notificado (folio ${r.cita.id}, ${r.cita.nombre})`
        );
        notificaciones.avisarCita('cancelada', r.cita).catch(() => {});
    }

    const resumen = db.resumenEstados();
    return (
        `📅 Cancelación de citas (admin)\n` +
        `Canceladas ahora: ${okN} | No aplicadas: ${failN}\n` +
        `Agenda: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]}\n\n` +
        lineas.join('\n\n')
    );
}

function clavesChatCita(from, idsExtra) {
    const out = new Set();
    const add = (id) => {
        const k = String(id || '').trim();
        if (!k) return;
        out.add(k);
        const diez = k.replace(/\D/g, '').slice(-10);
        if (diez.length === 10) {
            out.add(diez);
            out.add(`${diez}@c.us`);
            out.add(`521${diez}@c.us`);
            out.add(`52${diez}@c.us`);
        }
    };
    add(from);
    for (const id of idsExtra || []) add(id);
    return out;
}

function encontrarClaveSesion(from, idsExtra) {
    const keys = clavesChatCita(from, idsExtra);
    for (const k of keys) {
        if (sesiones.has(k)) return k;
    }
    const diezes = new Set();
    for (const k of keys) {
        const d = String(k).replace(/\D/g, '').slice(-10);
        if (d.length === 10) diezes.add(d);
    }
    if (diezes.size) {
        for (const [k] of sesiones) {
            const d = String(k).replace(/\D/g, '').slice(-10);
            if (d.length === 10 && diezes.has(d)) return k;
        }
    }
    return '';
}

function anclarSesionCliente(from, idsExtra) {
    const clave = encontrarClaveSesion(from, idsExtra);
    if (!clave) return '';
    const ses = sesiones.get(clave);
    if (!ses) return '';
    for (const k of clavesChatCita(from, idsExtra)) sesiones.set(k, ses);
    return from || clave;
}

function dropSesionObj(ses) {
    if (!ses) return false;
    let ok = false;
    for (const [k, v] of [...sesiones.entries()]) {
        if (v === ses) {
            sesiones.delete(k);
            ok = true;
        }
    }
    return ok;
}

function tieneSesion(from, idsExtra) {
    return Boolean(encontrarClaveSesion(from, idsExtra));
}

function cerrarSesion(from, idsExtra) {
    const clave = encontrarClaveSesion(from, idsExtra) || from;
    const ses = sesiones.get(clave);
    if (ses) return dropSesionObj(ses);
    return sesiones.delete(from);
}

function enModoCancelar(from, idsExtra) {
    const clave = encontrarClaveSesion(from, idsExtra);
    return Boolean(clave && sesiones.get(clave)?.modo === 'cancelar');
}

// Inicia el ciclo de cancelar cita (opción 6).
function iniciarCancelar(from, idsExtra) {
    const lista = citasDeCliente(from, idsExtra);
    if (!lista.length) {
        return esBarberia()
            ? 'No tienes citas en la base para cancelar. Entra a *barbería* y elige un servicio.'
            : 'No tienes citas en la base para cancelar. Escribe *5* para agendar.';
    }
    if (lista.length === 1) {
        sesiones.set(from, {
            paso: 'confirmacion_cancelar',
            modo: 'cancelar',
            citaId: lista[0].id,
            datos: lista[0]
        });
        anclarSesionCliente(from, idsExtra);
        return (
            `¿Cancelar esta cita?\n\n` +
            `Folio ${lista[0].id}\n` +
            resumen(lista[0]) +
            '\n\nEscribe *1* / *SI* para cancelar o *2* / *NO* para salir.'
        );
    }
    sesiones.set(from, { paso: 'elegir_folio', modo: 'cancelar', datos: {} });
    anclarSesionCliente(from, idsExtra);
    return textoMisCitas(from) + '\n\nEscribe el folio a cancelar. Ejemplo: 1';
}

function iniciarReagendar(from, idsExtra) {
    if (esBarberia()) {
        return moduloBarberia().mensajeSinReagendar;
    }
    const lista = citasDeCliente(from, idsExtra);
    if (!lista.length) {
        return 'No tienes citas para reagendar. Escribe *5* o *agendar* para reservar una.';
    }
    if (lista.length === 1) {
        return empezarReagendar(from, lista[0]);
    }
    sesiones.set(from, { paso: 'elegir_folio', modo: 'reagendar', datos: {} });
    return textoMisCitas(from) + '\n\nEscribe el folio a reagendar. Ejemplo: 1';
}

function empezarReagendar(from, cita) {
    if (esBarberia()) {
        return moduloBarberia().mensajeSinReagendar;
    }
    sesiones.set(from, {
        paso: 'fecha',
        modo: 'reagendar',
        citaId: cita.id,
        datos: { nombre: cita.nombre, servicio: cita.servicio }
    });
    return (
        `✨ Reagendar folio ${cita.id} (ahora: ${formatearFecha(cita.fecha)} a las ${cita.hora}).\n\n` +
        '¿Qué día quieres ahora?\n' +
        'Ejemplos: hoy, mañana, lunes, viernes, 29/08/2026'
    );
}

function nombreDiaDesdeFecha(fecha) {
    const nombres = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
    return nombres[diaSemanaISO(fecha)] || null;
}

function resolverDiaSalon(textoOriginal) {
    const porNombre = moduloBarberia().parsearDiaSemana(textoOriginal);
    if (porNombre) return porNombre;
    const fecha = parsearFechaFlexible(textoOriginal);
    if (!fecha) return null;
    return nombreDiaDesdeFecha(fecha);
}

function cerrarSolicitudSalon(from, sesion, extra) {
    const nombre =
        extra?.nombre ||
        sesion?.datos?.nombre ||
        clienteBarberRegistrado(from)?.nombre ||
        '';
    const servicio = extra?.servicio || sesion?.datos?.servicio || '';
    const telefonoContacto = extra?.telefonoContacto || sesion?.datos?.telContacto || '';
    const telOk = digitosTel(telefonoContacto).slice(-10);
    const formularioListo =
        String(nombre || '').trim().length >= 2 &&
        telOk.length === 10 &&
        String(servicio || '').trim().length > 0;
    if (sesion) dropSesionObj(sesion);
    else sesiones.delete(from);
    if (formularioListo) {
        const avisoSalon = moduloBarberia().textoAvisoSalonAdmin({
            nombre,
            telefono: from,
            telefonoContacto: telOk,
            servicio
        });
        notificaciones.avisarLidLuis(avisoSalon).catch(() => {});
    }
    return moduloBarberia().textoOkSalon(servicio);
}

function continuarSalon(from, sesion, extra, idsExtra) {
    const datos = { ...(sesion?.datos || {}), ...(extra || {}) };
    const base = sesion || { datos: {}, touchedAt: Date.now() };
    base.datos = datos;
    base.modo = 'salon';
    base.touchedAt = Date.now();
    if (!String(datos.nombre || '').trim()) {
        base.paso = 'nombre_salon';
        sesiones.set(from, base);
        if (idsExtra) anclarSesionCliente(from, idsExtra);
        return moduloBarberia().textoPideNombreSalon();
    }
    if (digitosTel(datos.telContacto || '').slice(-10).length !== 10) {
        base.paso = 'telefono_salon';
        sesiones.set(from, base);
        if (idsExtra) anclarSesionCliente(from, idsExtra);
        return moduloBarberia().textoPideTelSalon(datos.nombre);
    }
    sesiones.set(from, base);
    return cerrarSolicitudSalon(from, base, extra);
}

function textoMenuCiclo() {
    return menusBot.menu();
}

function textoPausaCita() {
    return (
        '⏳ Se pausó (pasaron 6 minutos sin respuesta).\n' +
        'Volviste al menú.\n\n' +
        textoMenuCiclo()
    );
}

function parsearServicioBarberDirecto(textoOriginal) {
    const t = normalizarTexto(textoOriginal);
    if (t === '1' || t.startsWith('1.') || t.startsWith('1)') || t.startsWith('1 ')) return null;
    if (t.includes('premium')) return 'Servicio premium';
    if ((t.includes('corte') && t.includes('barba') && t.includes('tinte')) || t.includes('corte + barba')) {
        return 'Corte + barba y tinte';
    }
    if (t.includes('barba') && t.includes('tinte')) return 'Tinte de barba';
    if (t.includes('barba') && t.includes('corte')) return 'Barba y corte';
    if (t === 'barba' || t.startsWith('barba ')) return 'Barba';
    if (t === 'corte' || t === 'cabello' || t === 'corte de cabello') return 'Corte';
    return null;
}

function resolverServicioBarberSesion(textoOriginal) {
    const porNumero = moduloBarberia().parsearServicioBarberNumero(textoOriginal);
    if (porNumero) return porNumero;
    return parsearServicioBarberDirecto(textoOriginal);
}

function textoServiciosBarber() {
    if (esBarberia() && typeof moduloBarberia().textoSubmenuBarberia === 'function') {
        return moduloBarberia().textoSubmenuBarberia();
    }
    return (
        '💈 *Barbería*\n\n' +
        moduloBarberia().textoListaServiciosBarber({ incluirAdmin: true }) +
        '\n\nElige un servicio.'
    );
}

function textoPreguntaAgendar(servicio) {
    const esPremium = String(servicio || '').toLowerCase().includes('premium');
    const extraPremium = esPremium
        ? '🌟 Servicio personalizado: ¡Tú armas tu paquete!\n' +
          '💵 Desde *$350*.\n\n' +
          'Incluye opciones como:\n' +
          '👁️ Cejas\n🎨 Tinte\n🧔 Barba\n✂️ Corte\n💆 Facial\n💦 Lavado de cabello + bebida\n\n' +
          'Selecciona tu paquete al llegar a la barbería.\n\n'
        : '';
    return (
        `✨ Servicio: *${servicio}* ✨\n\n` +
        extraPremium +
        '📅 ¿Quieres agendar?\n' +
        'Para agendar es de manera individual.\n' +
        'Escribe *1* / *SI* o *2* / *NO*.\n' +
        '⏳ Tienes *3 minutos*.'
    );
}

function diasDisponiblesBarber(exceptId, servicio, barbero) {
    const hoy = fechaHoyISO();
    const out = [];
    for (let i = 0; i < 14; i += 1) {
        try {
            const fecha = agregarDiasISO(hoy, i);
            if (barbero && !barberoTrabajaDia(barbero, fecha)) continue;
            if (!fechaPermitida(fecha)) continue;
            const horas = horasLibres(fecha, exceptId, servicio, barbero);
            if (!horas.length) continue;
            let etiqueta = moduloBarberia().etiquetaDiaSemana(nombreDiaDesdeFecha(fecha));
            if (i === 0) etiqueta = 'hoy';
            else if (i === 1) etiqueta = 'mañana';
            out.push({ fecha, etiqueta, horas });
        } catch (err) {
            console.warn('diasDisponiblesBarber:', err.message || err);
        }
    }
    return out;
}

function textoPideDiaBarber(sesion) {
    let dias = [];
    try {
        dias = diasDisponiblesBarber(
            sesion.modo === 'reagendar' ? sesion.citaId : undefined,
            sesion.datos?.servicio,
            sesion.datos?.barbero
        );
    } catch (err) {
        console.warn('textoPideDiaBarber:', err.message || err);
    }
    if (!dias.length) {
        return 'No hay días con horarios libres en las próximas 2 semanas. Escribe *salir* para volver al menú.';
    }
    const quien = sesion.datos?.barbero ? ` de *${sesion.datos.barbero}*` : '';
    return (
        `Días disponibles${quien}:\n\n` +
        dias.map((d) => `• *${d.etiqueta}* — ${formatearFecha(d.fecha)}`).join('\n') +
        '\n\nEscribe *hoy*, *mañana*, *lunes* o dd-mm-aaaa.\n' +
        'Tienes *3 minutos*.'
    );
}

function asignarBarberoLibre(sesion) {
    const duracion = duracionServicio(sesion.datos.servicio);
    const disponibles = barberosPorServicio(sesion.datos.servicio).filter((b) =>
        !barberoCitasPausado(b.nombre) &&
        barberoDisponible(
            sesion.datos.fecha,
            sesion.datos.hora,
            b.nombre,
            sesion.citaId,
            duracion
        )
    );
    if (!disponibles.length) return null;
    sesion.datos.barbero = disponibles[0].nombre;
    return disponibles[0];
}

function iniciarBarberia(from, textoInicial, idsExtra) {
    const serv = parsearServicioBarberDirecto(textoInicial);
    if (serv) {
        sesiones.set(from, {
            paso: 'quiere_agendar',
            datos: { servicio: serv },
            touchedAt: Date.now()
        });
        anclarSesionCliente(from, idsExtra);
        return textoPreguntaAgendar(serv);
    }
    sesiones.set(from, { paso: 'servicio_barber', datos: {}, touchedAt: Date.now() });
    anclarSesionCliente(from, idsExtra);
    return textoServiciosBarber();
}

function iniciar(from, idsExtra) {
    if (esBarberia()) return iniciarBarberia(from, '', idsExtra);
    sesiones.set(from, { paso: 'nombre', datos: {} });
    anclarSesionCliente(from, idsExtra);
    if (esTaller()) {
        return (
            'Vamos a agendar.\n' +
            'Mínimo *1 hora* de anticipación.\n\n' +
            'Nombre de la persona.\n' +
            'Escribe *salir* para volver al menú.'
        );
    }
    return (
        'Vamos a agendar una cita.\n\n' +
        'Dime tu nombre.\n' +
        'Escribe *salir* para volver al menú.'
    );
}

function iniciarSalon(from, textoInicial, idsExtra) {
    if (!esBarberia()) return iniciar(from);
    const colo = moduloBarberia().parsearColometria(textoInicial);
    const serv = moduloBarberia().parsearServicioSalon(textoInicial, { desdeMenuSalon: true });
    if (colo) {
        return continuarSalon(from, null, { servicio: `Diseño de color — ${colo}` }, idsExtra);
    }
    if (serv === 'Diseño de color') {
        sesiones.set(from, { paso: 'colometria', modo: 'salon', datos: {}, touchedAt: Date.now() });
        anclarSesionCliente(from, idsExtra);
        return moduloBarberia().textoMenuColometria();
    }
    if (serv) {
        return continuarSalon(from, null, { servicio: serv }, idsExtra);
    }
    sesiones.set(from, { paso: 'servicio_salon', datos: {}, touchedAt: Date.now() });
    anclarSesionCliente(from, idsExtra);
    return moduloBarberia().textoMenuSalon();
}

function horasLibres(fecha, exceptId, servicio, barbero) {
    try {
    /* ajuste temp: filtra horarios pasados, anticipación mínima y chances activos. */
    if (!esBarberia()) {
        const ocupadas = new Set(
            db
                .citasPorFecha(fecha)
                .filter((c) => c.id !== exceptId)
                .map((c) => c.hora)
        );
        const base = esTaller() ? horasDisponiblesHangar(fecha) : horasDisponibles();
        return base.filter((h) => {
            if (ocupadas.has(h)) return false;
            if (horaMuyPronto(fecha, h)) return false;
            return true;
        });
    }
    const duracion = duracionServicio(servicio);
    const nombreBarbero = String(barbero || '').trim();
    const base = nombreBarbero
        ? horasTurnoBarbero(nombreBarbero, fecha)
        : horasDisponiblesEnFecha(fecha);
    const horas = Array.isArray(base) ? base : [];
    return horas.filter((h) => {
        if (horaMuyPronto(fecha, h)) return false;
        if (nombreBarbero) return barberoDisponible(fecha, h, nombreBarbero, exceptId, duracion);
        return barberosAgenda().some((b) => barberoDisponible(fecha, h, b.nombre, exceptId, duracion));
    });
    } catch (err) {
        console.warn('horasLibres:', err.message || err);
        return [];
    }
}

function textoMisCitas(from, idsExtra) {
    const citas = citasDeCliente(from, idsExtra);
    if (!citas.length) {
        if (esBarberia()) {
            return 'No tienes citas agendadas en la barbería. Entra a *1* o *barbería* para reservar.';
        }
        if (esTaller()) {
            return 'No tienes citas agendadas. Escribe *3* o *agendar* para reservar.';
        }
        return 'No tienes citas agendadas. Escribe *5* o *agendar* para reservar una.';
    }
    const lineas = citas.map((c) => {
        const min = minutosHastaCita(c.fecha, c.hora);
        let extra = '';
        if (c.estado === ESTADO_CITAS.PENDIENTE) extra = ' — pendiente de estilista';
        else if (min === 0) extra = ' — es ahora';
        else if (citaEstaCerca(c.fecha, c.hora)) extra = ` — falta${min === 1 ? '' : 'n'} ${min} min`;
        const barber = c.barbero ? ` | ${c.barbero}` : '';
        return `• Folio ${c.id}: ${formatearFecha(c.fecha)} a las ${c.hora} — ${c.nombre} (${c.servicio}${barber})${extra}`;
    });
    return (
        (esBarberia() ? 'Tus citas:\n\n' : 'Tus citas agendadas:\n\n') +
        lineas.join('\n') +
        (esBarberia()
            ? '\n\nEscribe *cancelar* o *cancelar 1*.'
            : '\n\nEscribe *6* para cancelar o *7* para reagendar.\nTambién: cancelar 1  /  reagendar')
    );
}

function textoAgendaAdmin() {
    const lista = db
        .citasAgendadas()
        .slice()
        .sort((a, b) => Number(a.id) - Number(b.id));
    const bot = db.botIdActual();
    if (!lista.length) {
        return `📅 Agenda vacía en *${bot}* (${db.tablaCitas()}): no hay citas agendadas.`;
    }
    const lineas = lista.map((c) => {
        return (
            `• Folio ${c.id} | ${formatearFecha(c.fecha)} ${c.hora}\n` +
            `  ${c.nombre} — ${c.servicio || '—'}${c.barbero ? ` | ${c.barbero}` : ''}\n` +
            `  ${c.telefono}\n` +
            `  Estado: ${c.estado || ESTADO_CITAS.AGENDADA}`
        );
    });
    const resumen = db.resumenEstados();
    return (
        `📅 Agenda *${bot}* / ${db.tablaCitas()} (${lista.length} cita${lista.length === 1 ? '' : 's'} ${ESTADO_CITAS.AGENDADA})\n` +
        `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}\n\n` +
        lineas.join('\n\n') +
        '\n\nEscribe *concluidas* o *estado citas* para ver las que ya concluyeron.'
    );
}

function rangoSemanaActual() {
    const hoy = fechaHoyISO();
    const dia = diaSemanaISO(hoy);
    const offsetInicio = dia === 0 ? -6 : 1 - dia;
    const inicio = agregarDiasISO(hoy, offsetInicio);
    const fin = agregarDiasISO(inicio, 6);
    return { inicio, fin };
}

function rangoMesActual() {
    const hoy = fechaHoyISO();
    const [y, m] = hoy.split('-').map(Number);
    const inicio = `${y}-${String(m).padStart(2, '0')}-01`;
    const fin = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return { inicio, fin };
}

function textoAgendaRangoAdmin(etiqueta, inicio, fin) {
    const lista = db
        .citasAgendadas()
        .filter((c) => c.fecha >= inicio && c.fecha <= fin)
        .sort((a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`));
    const bot = db.botIdActual();
    if (!lista.length) {
        return `📅 Sin citas agendadas para *${etiqueta}* en *${bot}*.\nRango: ${formatearFecha(inicio)} al ${formatearFecha(fin)}.`;
    }
    const lineas = lista.map((c) => {
        return (
            `• Folio ${c.id} | ${formatearFecha(c.fecha)} ${c.hora}\n` +
            `  ${c.nombre} — ${c.servicio || '—'}${c.barbero ? ` | ${c.barbero}` : ''}\n` +
            `  ${c.telefono}`
        );
    });
    return (
        `📅 Citas de *${etiqueta}* en *${bot}*\n` +
        `Rango: ${formatearFecha(inicio)} al ${formatearFecha(fin)}\n` +
        `Total: ${lista.length}\n\n` +
        lineas.join('\n\n')
    );
}

function textoAgendaSemanaAdmin() {
    const { inicio, fin } = rangoSemanaActual();
    return textoAgendaRangoAdmin('la semana', inicio, fin);
}

function textoAgendaMesAdmin() {
    const { inicio, fin } = rangoMesActual();
    return textoAgendaRangoAdmin('el mes', inicio, fin);
}

function textoCitasConcluidas() {
    const lista = db.citasConcluidas();
    const resumen = db.resumenEstados();
    if (!lista.length) {
        return (
            `📅 No hay citas con estado *${ESTADO_CITAS.CONCLUIDA}*.\n` +
            `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
            `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
            `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}`
        );
    }
    const lineas = lista.map((c) => {
        return (
            `• Folio ${c.id} | ${formatearFecha(c.fecha)} ${c.hora}\n` +
            `  ${c.nombre} — ${c.servicio || '—'}${c.barbero ? ` | ${c.barbero}` : ''}\n` +
            `  ${c.telefono}\n` +
            `  Estado: ${ESTADO_CITAS.CONCLUIDA}`
        );
    });
    return (
        `✅ Citas concluidas (${lista.length})\n` +
        `Estados: ${Object.values(ESTADO_CITAS).join(' | ')}\n` +
        `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}\n\n` +
        lineas.join('\n\n')
    );
}

function resumen(datos) {
    if (esTaller()) {
        return (
            `Nombre: ${datos.nombre || '—'}\n` +
            `Modelo: ${datos.modelo || extraDeServicio(datos.servicio, 'Modelo') || '—'}\n` +
            `Teléfono: ${datos.telContacto || extraDeServicio(datos.servicio, 'Tel') || '—'}\n` +
            `Fecha: ${formatearFecha(datos.fecha)}\n` +
            `Hora: ${datos.hora}\n` +
            `Servicio: ${servicioCortoHangar(datos.servicio)}`
        );
    }
    return (
        `Nombre: ${datos.nombre}\n` +
        `Fecha: ${formatearFecha(datos.fecha)}\n` +
        `Hora: ${datos.hora}\n` +
        `Servicio: ${datos.servicio}` +
        (datos.barbero ? `\nBarbero: ${datos.barbero}` : '')
    );
}

function extraDeServicio(servicio, etiqueta) {
    const m = String(servicio || '').match(new RegExp(`${etiqueta}:\\s*([^|]+)`, 'i'));
    return m ? m[1].trim() : '';
}

function servicioCortoHangar(servicio) {
    const s = String(servicio || '').split('|')[0].trim();
    return s || servicio || '—';
}

function servicioHangarGuardar(datos) {
    return [
        datos.servicio,
        datos.modelo ? `Modelo: ${datos.modelo}` : '',
        datos.telContacto ? `Tel: ${datos.telContacto}` : ''
    ]
        .filter(Boolean)
        .join(' | ');
}

function manejar(from, textoOriginal, idsExtra) {
    anclarSesionCliente(from, idsExtra);
    const clave = encontrarClaveSesion(from, idsExtra) || from;
    const sesion = sesiones.get(clave);
    if (!sesion) return null;
    const drop = () => dropSesionObj(sesion);

    if (sesionCitaExpirada(sesion)) {
        drop();
        if (esBarberia() && moduloBarberia().esEntradaMenuSalon(textoOriginal)) {
            return iniciarSalon(from, textoOriginal, idsExtra);
        }
        return textoPausaCita();
    }
    sesion.touchedAt = Date.now();

    const t = String(textoOriginal || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (esBarberia() && sesion.modo === 'reagendar') {
        drop();
        return moduloBarberia().mensajeSinReagendar;
    }

    if (t.includes('asesor')) {
        if (esBarberia()) {
            return moduloBarberia().mensajeAyuda();
        }
        drop();
        return asesor.iniciar(from);
    }

    if (t === 'salir' || t === 'exit' || (t === 'cancelar' && sesion.modo !== 'cancelar')) {
        drop();
        return esBarberia() ? textoMenuCiclo() : null;
    }

    if (t.includes('menu') || t === 'hola' || t.includes('buenas')) {
        drop();
        return null;
    }

    if (sesion.paso === 'elegir_folio') {
        const id = Number(String(textoOriginal).trim());
        if (!id) {
            return 'Escribe el número de folio. Ejemplo: 1';
        }
        const cita = citaClientePorFolio(id, from, idsExtra);
        if (!cita) {
            return `No encontré el folio ${id}. Escribe *mis citas*.`;
        }
        if (sesion.modo === 'cancelar') {
            sesion.citaId = cita.id;
            sesion.datos = cita;
            sesion.paso = 'confirmacion_cancelar';
            return (
                `¿Cancelar esta cita?\n\nFolio ${cita.id}\n` +
                resumen(cita) +
                '\n\nEscribe *1* / *SI* para cancelar o *2* / *NO* para salir.'
            );
        }
        if (esBarberia()) {
            drop();
            return moduloBarberia().mensajeSinReagendar;
        }
        return empezarReagendar(from, cita);
    }

    if (sesion.paso === 'confirmacion_cancelar') {
        if (menusBot.esAfirmacionPaso(t)) {
            const result = cancelarCitaCliente(sesion.citaId, from, idsExtra);
            drop();
            if (!result.ok) {
                return 'No se pudo cancelar. Escribe *mis citas*.';
            }
            console.log(`Cita cancelada en DB folio=${result.cita.id}`);
            if (esBarberia()) syncTablaDisponibilidad(result.cita.fecha);
            notificaciones.avisarCita('cancelada', result.cita, { cliente: false }).catch(() => {});
            return (
                `✨ Cita cancelada.\nFolio: ${result.cita.id}\n` +
                `${formatearFecha(result.cita.fecha)} a las ${result.cita.hora}.`
            );
        }
        if (menusBot.esNegacionPaso(t)) {
            drop();
            return 'No se canceló. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *1* / *SI* para cancelar o *2* / *NO* para salir.';
    }

    if (sesion.paso === 'servicio_salon') {
        const serv = moduloBarberia().parsearServicioSalon(textoOriginal, { desdeMenuSalon: true });
        if (!serv) return moduloBarberia().textoMenuSalon();
        if (serv === 'Diseño de color') {
            sesion.paso = 'colometria';
            return moduloBarberia().textoMenuColometria();
        }
        return continuarSalon(from, sesion, { servicio: serv }, idsExtra);
    }

    if (sesion.paso === 'nombre_salon') {
        if (/^[1-7]$/.test(t)) return 'Escriba su nombre, no el número del menú.';
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) return 'Escriba su nombre, por favor.';
        sesion.datos.nombre = nombre;
        sesion.paso = 'telefono_salon';
        return moduloBarberia().textoPideTelSalon(nombre);
    }

    if (sesion.paso === 'telefono_salon') {
        const diez = digitosTel(textoOriginal).slice(-10);
        if (diez.length !== 10) {
            return 'Escriba un teléfono de 10 dígitos. Ejemplo: 3312345678';
        }
        sesion.datos.telContacto = diez;
        return cerrarSolicitudSalon(from, sesion);
    }

    if (sesion.paso === 'colometria') {
        const colo = moduloBarberia().parsearColometria(textoOriginal, { desdeMenu: true });
        if (!colo) return moduloBarberia().textoMenuColometria();
        return continuarSalon(from, sesion, {
            servicio: `Diseño de color — ${colo}`
        }, idsExtra);
    }

    if (sesion.paso === 'servicio_barber') {
        const servicio = resolverServicioBarberSesion(textoOriginal);
        if (!servicio) {
            return 'Elige 1 a 6: corte, barba, barba y corte, servicio premium, tinte de barba o corte + barba y tinte.\nSe agenda de manera individual.';
        }
        sesion.datos.servicio = servicio;
        sesion.paso = 'quiere_agendar';
        return textoPreguntaAgendar(servicio);
    }

    if (sesion.paso === 'quiere_agendar') {
        if (menusBot.esNegacionPaso(t)) {
            drop();
            return 'De acuerdo.\n\n' + textoMenuCiclo();
        }
        if (!menusBot.esAfirmacionPaso(t) && t !== 'cita') {
            return 'Escribe *1* / *SI* para agendar o *2* / *NO* para volver al menú.';
        }
        const cliente = clienteBarberRegistrado(from);
        if (cliente) sesion.datos.nombre = String(cliente.nombre).trim();
        sesion.paso = 'barbero';
        return textoPideBarbero();
    }

    if (sesion.paso === 'nombre') {
        if (/^[1-7]$/.test(t) || t === '5.' || t.startsWith('5)') || t === 'agendar') {
            return (
                'Dime tu *nombre* para la cita (no el número del menú).\n' +
                'Escribe *salir* para volver al menú.'
            );
        }
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) {
            return 'Escribe tu nombre completo, por favor.';
        }
        sesion.datos.nombre = nombre;
        if (esTaller()) {
            sesion.paso = 'modelo';
            return `Ok, *${nombre}*.\n\nModelo del carro.`;
        }
        if (sesion.modo === 'salon') {
            return continuarSalon(from, sesion, null, idsExtra);
        }
        if (!sesion.datos.barbero) {
            sesion.paso = 'barbero';
            return `Gracias, ${nombre}.\n\n${textoPideBarbero()}`;
        }
        sesion.paso = 'fecha';
        return `Gracias, ${nombre}.\n\n${textoPideDiaBarber(sesion)}`;
    }

    if (sesion.paso === 'modelo') {
        const modelo = String(textoOriginal || '').trim();
        if (modelo.length < 2 || /^[1-5]$/.test(t)) {
            return 'Escribe el modelo del carro. Ejemplo: Civic 2018';
        }
        sesion.datos.modelo = modelo;
        sesion.paso = 'telefono_contacto';
        return `Ok, *${modelo}*.\n\nTeléfono (10 dígitos).\nEjemplo: 3312345678`;
    }

    if (sesion.paso === 'telefono_contacto') {
        const diez = digitosTel(textoOriginal).slice(-10);
        if (diez.length !== 10) {
            return 'Escribe un teléfono de 10 dígitos. Ejemplo: 3312345678';
        }
        sesion.datos.telContacto = diez;
        sesion.paso = 'fecha';
        return (
            'Ok.\n\n¿Qué día?\n' +
            'Escribe *hoy*, *mañana*, *lunes* o dd/mm/aaaa.'
        );
    }

    if (sesion.paso === 'fecha' && sesion.modo === 'salon') {
        return continuarSalon(from, sesion, null, idsExtra);
    }

    if (sesion.paso === 'fecha') {
        const fecha = parsearFechaFlexible(textoOriginal);
        if (!fecha) {
            return 'No entendí la fecha. Usa hoy, mañana, lunes, viernes o dd/mm/aaaa. Ejemplo: 29/08/2026';
        }
        if (fecha < fechaHoyISO()) {
            return 'Esa fecha ya pasó. Elige hoy o un día posterior.';
        }
        if (sesion.datos.barbero && !barberoTrabajaDia(sesion.datos.barbero, fecha)) {
            return `*${sesion.datos.barbero}* no trabaja ese día. ${textoDescansoBarberos()}`;
        }
        if (!fechaPermitida(fecha)) {
            return esBarberia()
                ? `Ese día no hay barbero de turno. ${textoDescansoBarberos()}`
                : esTaller()
                  ? 'Domingo no hay servicio. Elige lunes a sábado.'
                  : 'Solo agendamos de lunes a viernes. Elige otro día.';
        }
        const exceptId = sesion.modo === 'reagendar' ? sesion.citaId : undefined;
        const libres = horasLibres(fecha, exceptId, sesion.datos.servicio, sesion.datos.barbero);
        if (!libres.length) {
            return `No hay horarios libres el ${formatearFecha(fecha)}. Elige otro día.\n\n${esBarberia() ? textoPideDiaBarber(sesion) : ''}`;
        }
        sesion.datos.fecha = fecha;
        sesion.paso = 'hora';
        return (
            `Día: ${formatearFecha(fecha)}` +
            (sesion.datos.barbero ? ` con *${sesion.datos.barbero}*` : '') +
            '\n\nHorarios libres:\n' +
            libres.join(', ') +
            (esBarberia() ? '' : `\n\nSe necesita agendar con ${textoAnticipacion()} de anticipación.`) +
            '\n\nEscribe la hora. Ejemplo: 15:00'
        );
    }

    if (sesion.paso === 'hora') {
        const hora = parsearHora(textoOriginal);
        if (!hora) {
            return 'No entendí la hora. Ejemplo: 15:00';
        }
        if (!esHoraValidaPerfil(hora, sesion.datos.fecha)) {
            return `La cita debe ser entre ${textoRangoHora(sesion.datos.fecha)}.`;
        }
        if (horaMuyPronto(sesion.datos.fecha, hora)) {
            const libres = horasLibres(
                sesion.datos.fecha,
                sesion.citaId,
                sesion.datos.servicio,
                sesion.datos.barbero
            );
            return (
                (esBarberia()
                    ? 'Esa hora ya pasó.\n'
                    : `Esa hora no está disponible. Hay que agendar con al menos ${textoAnticipacion()} de anticipación.\n`) +
                `Disponibles: ${libres.join(', ') || 'ninguno'}`
            );
        }
        if (!esBarberia() && db.slotOcupado(sesion.datos.fecha, hora, sesion.citaId)) {
            const libres = horasLibres(sesion.datos.fecha, sesion.citaId);
            return (
                `Ese horario ya está ocupado.\nDisponibles: ${libres.join(', ') || 'ninguno'}`
            );
        }
        sesion.datos.hora = hora;
        if (sesion.modo === 'reagendar') {
            if (esBarberia()) {
                drop();
                return moduloBarberia().mensajeSinReagendar;
            }
            sesion.paso = 'confirmacion';
            return (
                'Confirma el reagendado:\n\n' +
                `Folio: ${sesion.citaId}\n` +
                resumen(sesion.datos) +
                '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para salir.'
            );
        }
        if (esBarberia() && sesion.datos.servicio && sesion.datos.barbero) {
            if (
                !barberoDisponible(
                    sesion.datos.fecha,
                    sesion.datos.hora,
                    sesion.datos.barbero,
                    sesion.citaId,
                    duracionServicio(sesion.datos.servicio)
                )
            ) {
                const libres = horasLibres(
                    sesion.datos.fecha,
                    sesion.citaId,
                    sesion.datos.servicio,
                    sesion.datos.barbero
                );
                return `Esa hora ya no está libre con *${sesion.datos.barbero}*.\nDisponibles: ${libres.join(', ') || 'ninguno'}`;
            }
            sesion.paso = 'confirmacion';
            return (
                'Confirma tu cita:\n\n' +
                resumen(sesion.datos) +
                '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.\n' +
                'Tienes *3 minutos*.'
            );
        }
        sesion.paso = 'servicio';
        if (esBarberia()) {
            return (
                '¿Qué servicio de *barbería* necesitas?\n' +
                moduloBarberia().textoListaServiciosBarber({ incluirAdmin: true }) +
                '\n\nEl *salón* no se agenda aquí. Escribe *salir* y luego *salón*.'
            );
        }
        if (esTaller() || menusBot.esDemo()) {
            return (
                '¿Qué servicio necesitas?\n' +
                menusBot.textoOpcionesServicio() +
                '\n' +
                (menusBot.textoPideServicio() || 'O escribe el servicio.')
            );
        }
        return (
            '¿Qué servicio necesitas?\n' +
            '1. Sitio web\n' +
            '2. Chatbot\n' +
            '3. Automatización\n' +
            '4. Plan Inicial Contenido + Ads\n' +
            'O escribe el servicio.'
        );
    }

    if (sesion.paso === 'servicio') {
        if (esBarberia() && moduloBarberia().esServicioSalon(textoOriginal)) {
            return continuarSalon(from, sesion, { servicio: 'Salón' }, idsExtra);
        }
        let servicio = String(textoOriginal || '').trim();
        if (esBarberia()) {
            servicio =
                moduloBarberia().parsearServicioBarberNumero(textoOriginal) ||
                servicioBarberia(textoOriginal, textoOriginal);
            if (!['barba y corte', 'barba', 'corte', 'barberia', 'servicio premium', 'barba y tinte', 'tinte de barba', 'corte + barba y tinte', 'corte barba y tinte'].includes(normalizarTexto(servicio))) {
                return 'Elige 1 a 6 (corte, barba, barba y corte, servicio premium, tinte de barba o corte + barba y tinte). El salón se pide con *salón*.';
            }
            sesion.datos.servicio = normalizarTexto(servicio) === 'barberia' ? 'Corte' : servicio;
        } else if (menusBot.esDemo()) {
            servicio = menusBot.resolverServicio(t, textoOriginal);
            if (!servicio || servicio.length < 2) {
                return menusBot.textoPideServicio();
            }
        } else if (t === '1' || t.includes('sitio web') || t.includes('pagina web') || t.includes('web')) {
            servicio = 'Sitio web';
        } else if (t === '2' || t.includes('chatbot')) {
            servicio = 'Chatbot';
        } else if (t === '3' || t.includes('automat')) {
            servicio = 'Automatización';
        } else if (
            t === '4' ||
            t.includes('contenido') ||
            t.includes('ads') ||
            t.includes('plan inicial') ||
            t.includes('fotos') ||
            t.includes('redes')
        ) {
            servicio = 'Plan Inicial Contenido + Ads';
        }
        if (!esBarberia() && servicio.length < 2) {
            return menusBot.esDemo()
                ? menusBot.textoPideServicio()
                : 'Escribe el servicio: web, chatbot, automatización o contenido + ads.';
        }
        if (!esBarberia()) {
            sesion.datos.servicio = servicio;
        }
        if (esBarberia()) {
            const duracionMin = duracionServicio(sesion.datos.servicio);
            const disponibles = barberosPorServicio(sesion.datos.servicio).filter((b) =>
                !barberoCitasPausado(b.nombre) &&
                barberoDisponible(sesion.datos.fecha, sesion.datos.hora, b.nombre, sesion.citaId, duracionMin)
            );
            if (!disponibles.length) {
                return 'No hay barberos libres para ese servicio en ese horario. Elige otra hora.';
            }
            sesion.paso = 'barbero';
            return textoEligeBarbero(disponibles);
        }
        sesion.paso = 'confirmacion';
        return (
            'Confirma tu cita:\n\n' +
            resumen(sesion.datos) +
            '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'barbero') {
        const opciones = barberosDisponiblesDia(sesion.datos.fecha, sesion.datos.servicio);
        const elegidoPorNumero = opciones[Number(t) - 1] || null;
        const elegido = elegidoPorNumero || barberoPorTexto(textoOriginal);
        if (elegido) {
            const pausado = mensajeBarberoCitasPausado(elegido.nombre);
            if (pausado) return pausado;
            if (normalizarTexto(elegido.nombre) === 'alex') {
                return 'Alex ya no está disponible para citas.\nElige a *Hugo* o *Ricardo*.';
            }
        }
        if (!elegido || !opciones.some((b) => b.nombre === elegido.nombre)) {
            const no_disponible = elegido ? textoNoDisponibleBarbero(elegido.nombre, sesion.datos.fecha) : '';
            if (no_disponible) return no_disponible;
            return `Ese barbero no aplica. Elige ${textoNombresBarberos(sesion.datos.fecha)}.\n${textoOpcionesBarberos(sesion.datos.fecha)}`;
        }
        if (!sesion.datos.fecha) {
            sesion.datos.barbero = elegido.nombre;
            const cliente = clienteBarberRegistrado(from);
            if (cliente && !sesion.datos.nombre) {
                sesion.datos.nombre = String(cliente.nombre).trim();
            }
            if (!sesion.datos.nombre) {
                sesion.paso = 'nombre';
                return `Ok, *${elegido.nombre}*.\n\nDime tu nombre.\nTienes *6 minutos*.`;
            }
            sesion.paso = 'fecha';
            return `Ok, *${elegido.nombre}*.\n\n${textoPideDiaBarber(sesion)}`;
        }
        if (!barberoDisponible(
            sesion.datos.fecha,
            sesion.datos.hora,
            elegido.nombre,
            sesion.citaId,
            duracionServicio(sesion.datos.servicio)
        )) {
            return `${elegido.nombre} ya no está libre en ese horario. Elige otro barbero.`;
        }
        sesion.datos.barbero = elegido.nombre;
        sesion.paso = 'confirmacion';
        return (
            'Confirma tu cita:\n\n' +
            resumen(sesion.datos) +
            '\n\nEscribe *1* / *SI* para guardar o *2* / *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'confirmacion') {
        if (menusBot.esAfirmacionPaso(t) || t === 'confirmar') {
            if (
                esBarberia() &&
                !barberoDisponible(
                    sesion.datos.fecha,
                    sesion.datos.hora,
                    sesion.datos.barbero,
                    sesion.citaId,
                    duracionServicio(sesion.datos.servicio)
                )
            ) {
                return 'Ese horario se ocupó. Elige otra hora.';
            }
            if (sesion.modo === 'reagendar') {
                if (esBarberia()) {
                    drop();
                    return moduloBarberia().mensajeSinReagendar;
                }
                const result = db.reagendarCita(sesion.citaId, from, {
                    fecha: sesion.datos.fecha,
                    hora: sesion.datos.hora,
                    barbero: sesion.datos.barbero
                });
                drop();
                if (!result.ok) {
                    return result.error === 'ocupado'
                        ? 'Ese horario se ocupó. Escribe *7* para intentar otro.'
                        : 'No se pudo reagendar. Escribe *mis citas*.';
                }
                console.log(`Cita reagendada DB folio=${result.cita.id} dia=${result.cita.fecha} hora=${result.cita.hora}`);
                notificaciones.avisarCita('reagendada', result.cita).catch(() => {});
                return (
                    `✨ Cita reagendada.\nFolio: ${result.cita.id}\n\n` +
                    resumen(result.cita) +
                    `\n\nTe avisaremos ${CITAS_RECORDATORIO} minutos antes.`
                );
            }
            const result = db.crearCita({
                telefono: from,
                nombre: sesion.datos.nombre,
                fecha: sesion.datos.fecha,
                hora: sesion.datos.hora,
                servicio: esTaller() ? servicioHangarGuardar(sesion.datos) : sesion.datos.servicio,
                barbero: sesion.datos.barbero,
                estado: ESTADO_CITAS.AGENDADA
            });
            drop();
            if (!result.ok) {
                return esBarberia()
                    ? 'Ese horario se ocupó. Entra otra vez a *barbería* para intentar otro.'
                    : 'Ese horario se ocupó. Escribe *agendar* para intentar otro.';
            }
            if (esBarberia()) {
                db.upsertClienteAgenda({
                    telefono: from,
                    nombre: sesion.datos.nombre,
                    negocio: 'barberia'
                });
                console.log(`Cita agendada folio=${folioDe(result.cita)} fecha=${result.cita.fecha} hora=${result.cita.hora}`);
                notificaciones.avisarCita('nueva', result.cita, { cliente: false }).catch(() => {});
                syncTablaDisponibilidad(result.cita.fecha);
                return moduloBarberia().textoSolicitudCliente(result.cita);
            }
            console.log(`Cita guardada folio=${result.cita.id} fecha=${result.cita.fecha} hora=${result.cita.hora}`);
            notificaciones.avisarCita('nueva', result.cita).catch(() => {});
            return (
                `✨ Cita agendada.\nFolio: ${result.cita.id}\n\n` +
                resumen(result.cita) +
                `\n\nTe avisaremos ${CITAS_RECORDATORIO} minutos antes.\n` +
                'Para ver tus citas escribe *mis citas*.'
            );
        }
        if (menusBot.esNegacionPaso(t)) {
            drop();
            return esBarberia()
                ? 'No se guardó la cita.\n\n' + textoMenuCiclo()
                : 'No se guardó la cita. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *1* / *SI* para guardar o *2* / *NO* para cancelar.';
    }

    console.log('ciclo limitado | paso=', sesion.paso, '| texto=', t);
    return mensajeLimitadoCiclo(sesion);
}

function mensajeLimitadoCiclo(sesion) {
    const pistas = {
        servicio_salon: 'Elige el servicio de salón: 1 corte de dama, 2 diseño de color, 3 alisado, 4 planchado, 5 maquillaje o 6 peinado.',
        nombre_salon: 'Escriba su nombre para que Luis Gillen pueda contactarle.',
        telefono_salon: 'Escriba un teléfono de 10 dígitos. Ejemplo: 3312345678',
        colometria: 'Elige la colometría: 1 mechas, 2 balayage, 3 color completo, 4 fantasía o 5 corrección.',
        servicio_barber: 'Elige el servicio: 1 corte, 2 barba y corte, 3 barba, 4 servicio premium, 5 tinte de barba o 6 corte + barba y tinte.',
        quiere_agendar: 'Escribe *1* / *SI* para agendar o *2* / *NO* para volver al menú.',
        nombre: esTaller() ? 'Escribe el nombre de la persona.' : 'Ahora necesito tu nombre.',
        modelo: 'Escribe el modelo del carro. Ejemplo: Civic 2018',
        telefono_contacto: 'Escribe un teléfono de 10 dígitos. Ejemplo: 3312345678',
        fecha: 'Escribe *hoy*, *mañana*, *lunes* o dd-mm-aaaa.',
        hora: 'Ahora necesito la hora. Ejemplo: 15:00',
        servicio: esBarberia()
            ? 'Elige el servicio de barbería: 1 corte, 2 barba y corte, 3 barba, 4 servicio premium, 5 tinte de barba o 6 corte + barba y tinte.'
            : menusBot.esDemo()
                ? menusBot.textoPideServicio()
                : 'Ahora elige el servicio: 1 web, 2 chatbot, 3 automatización o 4 contenido + ads.',
        barbero: 'Ahora elige el barbero disponible para esa cita.',
        confirmacion: 'Escribe *1* / *SI* para guardar o *2* / *NO* para salir.',
        elegir_folio: 'Escribe el número de folio. Ejemplo: 1',
        confirmacion_cancelar: 'Escribe *1* / *SI* para cancelar o *2* / *NO* para salir.'
    };
    const pista = pistas[sesion.paso] || 'Sigue las opciones que te indiqué.';
    return (
        '✨ Este chatbot está limitado en este paso.\n\n' +
        pista +
        '\n\nEscribe *salir* para volver al menú.\n' +
        (esBarberia()
            ? `Si requieres ayuda, escribe ${textoNombresBarberos()}.`
            : '¿Gustas hablar con un asesor? Escribe *asesor*.')
    );
}

function cancelarPorFolio(from, t, idsExtra) {
    const m = quiereCancelarFolio(t);
    if (!m) return null;
    const id = Number(m[1]);
    const result = cancelarCitaCliente(id, from, idsExtra);
    if (!result.ok) {
        return `No encontré una cita tuya con folio ${id}. Escribe *mis citas* para verlas.`;
    }
    notificaciones.avisarCita('cancelada', result.cita, { cliente: false }).catch(() => {});
    return `Cita ${id} cancelada (${formatearFecha(result.cita.fecha)} a las ${result.cita.hora}).`;
}

function mensajeRecordatorio(cita, minutos) {
    const cuando =
        minutos <= 0
            ? 'Es hora de tu cita.'
            : `Tu cita está cerca: faltan ${minutos} minuto${minutos === 1 ? '' : 's'}.`;
    return `✨ ${cuando}\n\nFolio: ${cita.id}\n${resumen(cita)}`;
}

function citasParaRecordar() {
    return db.citasAgendadas()
        .filter((c) => !c.recordatorioEnviado && citaEstaCerca(c.fecha, c.hora))
        .map((c) => ({ cita: c, minutos: minutosHastaCita(c.fecha, c.hora) }));
}

/** Espera respuesta del admin: ¿llegó? / ¿liberar espacio? folio → { paso, citaId } */
const esperaLlegada = new Map();

function recargarEsperaLlegada() {
    for (const cita of db.citasEsperaLlegada()) {
        if (esperaLlegada.has(cita.id)) continue;
        const paso = cita.llegadaEstado === 'no_llego' ? 'liberar' : 'llegada';
        esperaLlegada.set(cita.id, { paso, citaId: cita.id });
    }
}

function tieneEsperaLlegada() {
    recargarEsperaLlegada();
    return esperaLlegada.size > 0;
}

function fichaLlegada(cita) {
    return (
        `Folio: *${cita.id}*\n` +
        `Nombre: *${cita.nombre}*\n` +
        `Fecha: ${formatearFecha(cita.fecha)}\n` +
        `Hora: ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}${cita.barbero ? `\nBarbero: ${cita.barbero}` : ''}`
    );
}

function mensajePreguntaLlegada(cita) {
    return (
        `📍 *¿Llegó el cliente?*\n\n` +
        fichaLlegada(cita) +
        `\n\nResponde *SI* / *OK* si ya llegó.\n` +
        `Responde *NO* si no llegó.`
    );
}

function mensajePreguntaLiberar(cita) {
    return (
        `No llegó *${cita.nombre}* (folio ${cita.id}, ${cita.hora}).\n\n` +
        `¿Quieres *liberar el espacio*?\n` +
        `*SI* = cancelar la cita y liberar el horario\n` +
        `*NO* = dejarla concluida (no llegó)`
    );
}

async function notificarConfirmarLlegada() {
    const lista = db.citasPendientesLlegada();
    for (const cita of lista) {
        if (esperaLlegada.has(cita.id)) continue;
        esperaLlegada.set(cita.id, { paso: 'llegada', citaId: cita.id });
        const ok = await notificaciones.avisarStaffCita(cita, mensajePreguntaLlegada(cita));
        if (!ok) {
            esperaLlegada.delete(cita.id);
            continue;
        }
        db.marcarLlegadaPreguntada(cita.id);
        console.log(`Llegada: pregunté folio=${cita.id} hora=${cita.hora} barbero=${cita.barbero || '—'}`);
    }
}

async function expirarSesionesCita(enviar) {
    if (!esBarberia()) return;
    for (const [from, sesion] of sesiones.entries()) {
        if (!sesionCitaExpirada(sesion)) continue;
        sesiones.delete(from);
        try {
            await enviar(
                from,
                textoPausaCita()
            );
        } catch {
            // si falla el aviso, igual se cierra la sesión
        }
    }
}

function mensajeChancePendiente(item) {
    return (
        `⏱️ *Chance por terminar*\n\n` +
        `Barbero: *${item.barbero}*\n` +
        `Cliente: *${item.nombre}*\n\n` +
        `¿Terminaste y libero el espacio?\n` +
        `Responde *SI ${item.barbero}* para liberar.\n` +
        `Responde *NO ${item.barbero}* para ocupar otros ${item.duracionMin} min.`
    );
}

async function notificarChancesPendientes() {
    for (const item of chanceActivos.values()) {
        if (Date.now() < item.hasta || item.avisoEnviado) continue;
        item.avisoEnviado = true;
        chanceActivos.set(chanceClave(item.barbero), item);
        chancePendientes.set(chanceClave(item.barbero), item);
        await notificaciones.avisar(mensajeChancePendiente(item));
    }
}

function pendienteChancePorTexto(texto) {
    const barbero = barberoChancePorTexto(texto);
    if (barbero) return chancePendientes.get(chanceClave(barbero.nombre)) || null;
    if (chancePendientes.size === 1) return [...chancePendientes.values()][0];
    return null;
}

function manejarChancePendiente(texto) {
    if (!chancePendientes.size) return null;
    const t = normalizarTexto(texto);
    const si = menusBot.esAfirmacionPaso(t);
    const no = menusBot.esNegacionPaso(t);
    if (!si && !no) return null;

    const item = pendienteChancePorTexto(texto);
    if (!item) {
        return `Hay varios chances pendientes. Responde *SI hugo* o *SI ricardo*.`;
    }

    if (si) {
        chanceActivos.delete(chanceClave(item.barbero));
        chancePendientes.delete(chanceClave(item.barbero));
        return `✅ Espacio liberado para *${item.barbero}*.`;
    }

    item.hasta = Date.now() + item.duracionMin * 60000;
    item.avisoEnviado = false;
    chanceActivos.set(chanceClave(item.barbero), item);
    chancePendientes.delete(chanceClave(item.barbero));
    return `⏱️ *${item.barbero}* sigue ocupado otros ${item.duracionMin} min.`;
}

async function preguntarHorarioSabado() {
    return;
}

function manejarHorarioSabadoAdmin(texto) {
    if (!esperaHorarioSabado || !esBarberia()) return null;
    const t = normalizarTexto(texto);
    if (t === '11' || t.includes('11 am') || t.includes('abre 11')) {
        const r = barberHorario.fijarSabado('11');
        esperaHorarioSabado = false;
        return `✅ Sábado habilitado desde las *11:00* hasta las *18:30*.\nFecha: ${r.saturdayDate}`;
    }
    return 'Responde *11* para habilitar el sábado de 11:00 a 18:30.';
}

function folioEnTexto(t) {
    const m = String(t || '').match(/folio\s*(\d+)/i);
    return m ? Number(m[1]) : null;
}

function pendientePorFolio(folio) {
    if (folio && esperaLlegada.has(folio)) return esperaLlegada.get(folio);
    if (!folio && esperaLlegada.size === 1) {
        return [...esperaLlegada.values()][0];
    }
    return null;
}

function manejarConfirmLlegadaAdmin(texto) {
    const horarioSabadoMsg = manejarHorarioSabadoAdmin(texto);
    if (horarioSabadoMsg) return horarioSabadoMsg;
    const chanceMsg = manejarChancePendiente(texto);
    if (chanceMsg) return chanceMsg;
    if (!esperaLlegada.size) return null;

    const t = String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const folioCmd = folioEnTexto(t);
    const pendiente = pendientePorFolio(folioCmd);
    const si = menusBot.esAfirmacionPaso(t) || t === 'llego' || t === 'si llego' || t === 'ya llego';
        const no = menusBot.esNegacionPaso(t) || t === 'no llego';

    if (!pendiente) {
        if (!si && !no) return null;
        const folios = [...esperaLlegada.keys()].join(', ');
        return `Hay varias citas pendientes. Escribe *SI folio X* o *NO folio X*.\nFolios: ${folios}`;
    }

    const cita = db.citaPorFolio(pendiente.citaId);
    if (!cita) {
        esperaLlegada.delete(pendiente.citaId);
        return 'Esa cita ya no está. Escribe *citas* para ver la agenda.';
    }

    if (pendiente.paso === 'llegada') {
        if (si) {
            db.marcarLlegadaEstado(cita.id, 'llego');
            const r = db.marcarCitaConcluida(cita.id);
            esperaLlegada.delete(cita.id);
            console.log(`Llegada: SÍ folio=${cita.id}`);
            return (
                `✅ Confirmado: *llegó* ${cita.nombre} (folio ${cita.id}).\n` +
                (r.ok ? 'Cita marcada como concluida.' : 'La cita ya no estaba agendada.')
            );
        }
        if (no) {
            db.marcarLlegadaEstado(cita.id, 'no_llego');
            pendiente.paso = 'liberar';
            esperaLlegada.set(cita.id, pendiente);
            console.log(`Llegada: NO folio=${cita.id} → ¿liberar espacio?`);
            return mensajePreguntaLiberar(cita);
        }
        return null;
    }

    if (pendiente.paso === 'liberar') {
        if (si) {
            const r = db.cancelarCitaPorId(cita.id);
            db.marcarLlegadaEstado(cita.id, 'liberado');
            esperaLlegada.delete(cita.id);
            console.log(`Llegada: espacio liberado folio=${cita.id}`);
            if (!r.ok) {
                return `No pude liberar el folio ${cita.id} (${r.error || 'error'}).`;
            }
            return (
                `🔓 *Espacio liberado.*\n\n` +
                `Cita folio ${cita.id} cancelada.\n` +
                `Horario ${cita.hora} (${formatearFecha(cita.fecha)}) queda libre.`
            );
        }
        if (no) {
            db.marcarLlegadaEstado(cita.id, 'no_llego');
            const r = db.marcarCitaConcluida(cita.id);
            esperaLlegada.delete(cita.id);
            console.log(`Llegada: no liberar folio=${cita.id} → concluida`);
            return (
                `Quedó *concluida* (no llegó): folio ${cita.id} ${cita.nombre}.\n` +
                (r.ok ? 'No se canceló; el espacio de hoy en esa hora ya pasó.' : '')
            ).trim();
        }
        return mensajePreguntaLiberar(cita);
    }

    return null;
}

let timerRecordatorios = null;
const recordatorioEnCurso = new Set();
let revisionRecordatorios = false;
let ultimoResetFolioDia = '';

function resetFoliosSiToca() {
    const hoy = fechaHoyISO();
    if (getTime() !== '23:59') return null;
    if (ultimoResetFolioDia === hoy) return null;
    if (esBarberia()) {
        const r = db.resetFoliosDia(hoy);
        chanceActivos.clear();
        chancePendientes.clear();
        ultimoResetFolioDia = hoy;
        syncTablaDisponibilidad(hoy);
        console.log(`[chances] limpios 23:59 ${hoy}: ${r.borrados}. Folio único no se reinicia.`);
        return r;
    }
    const r = db.resetFoliosDia(hoy);
    chanceActivos.clear();
    chancePendientes.clear();
    ultimoResetFolioDia = hoy;
    console.log(`[folios] reset 23:59 ${hoy}: chances borrados=${r.borrados}. Mañana el folio empieza en 1.`);
    return r;
}

// Tiempo de espera: avisa N minutos antes de la cita.
function iniciarRecordatorios(enviar) {
    recargarEsperaLlegada();
    if (esBarberia()) syncTablaDisponibilidad(fechaHoyISO());
    if (timerRecordatorios) {
        clearInterval(timerRecordatorios);
        timerRecordatorios = null;
    }
    const revisar = async () => {
        if (revisionRecordatorios) return;
        revisionRecordatorios = true;
        try {
            resetFoliosSiToca();
            await preguntarHorarioSabado();
            await expirarSesionesCita(enviar);
            await notificarChancesPendientes();
            await notificarConfirmarLlegada();
            db.marcarCitasConcluidasTodas();
            const lista = citasParaRecordar();
            for (const { cita, minutos } of lista) {
                if (recordatorioEnCurso.has(cita.id)) continue;
                recordatorioEnCurso.add(cita.id);
                try {
                    const ok = await enviar(cita.telefono, mensajeRecordatorio(cita, minutos));
                    if (ok) {
                        db.marcarRecordatorio(cita.id);
                        console.log(`Recordatorio enviado folio=${cita.id} faltan=${minutos} min`);
                    }
                } catch (err) {
                    console.error('Recordatorio cita:', err.message);
                } finally {
                    recordatorioEnCurso.delete(cita.id);
                }
            }
        } finally {
            revisionRecordatorios = false;
        }
    };

    revisar();
    timerRecordatorios = setInterval(revisar, 30000);
    return timerRecordatorios;
}

function textoMenuNumeroAdmin(from, ids) {
    const alex = esAlexAdmin(from, ids);
    return (
        '💈 *Menú estilista*\n\n' +
        '1. Mis citas\n' +
        '4. Cancelar folio  →  *4 19*\n' +
        '5. Chance\n' +
        '6. Disponibilidad\n' +
        (alex ? '7. Agregar cita (solo Alex)\n' : '') +
        '8. Horarios\n' +
        '9. Agenda\n' +
        '11. Pausa comida\n' +
        '12. Fin comida\n' +
        '13. Resumen ventas\n' +
        '14. Logout\n\n' +
        'La cita del cliente ya queda agendada. No hay confirmar ni rechazar.\n' +
        (alex ? 'Alta manual: *7* o *agregar cita*.\n' : '') +
        'Guardar/cancelar en un flujo: *1* / *SI*  ·  *2* / *NO*.'
    );
}

function keysEsperaMenu(from, ids) {
    return [from, ...(ids || [])].filter(Boolean).map(String);
}

function setEsperaMenu(from, ids, datos) {
    for (const k of keysEsperaMenu(from, ids)) esperaMenuAdmin.set(k, datos);
}

function clearEsperaMenu(from, ids) {
    for (const k of keysEsperaMenu(from, ids)) esperaMenuAdmin.delete(k);
}

function esperaMenuDe(from, ids) {
    for (const k of keysEsperaMenu(from, ids)) {
        if (esperaMenuAdmin.has(k)) return esperaMenuAdmin.get(k);
    }
    return null;
}

function ejecutarFolioAdmin(accion, folio, from) {
    if (accion === 'confirmar') return manejarConfirmarCitaEstilista(`confirmar ${folio}`, from);
    if (accion === 'rechazar') return manejarRechazarCitaEstilista(`rechazar ${folio}`);
    if (accion === 'cancelar') return manejarCancelarCitaAdmin(`cancelar cita ${folio}`);
    return 'Acción no válida.';
}

function manejarMenuNumeroAdmin(from, textoOriginal, ids) {
    if (!esBarberia()) return null;
    const t = normalizarTexto(textoOriginal);
    if (t === 'menu admin' || t === 'menu estilista' || t === 'opciones admin') {
        return textoMenuNumeroAdmin(from, ids);
    }

    const espera = esperaMenuDe(from, ids);
    if (espera) {
        if (t === 'salir' || t === 'menu') {
            clearEsperaMenu(from, ids);
            return textoMenuNumeroAdmin(from, ids);
        }
        const folio = Number(t);
        if (!folio) return 'Escribe el folio. Ejemplo: *19*';
        clearEsperaMenu(from, ids);
        return ejecutarFolioAdmin(espera.accion, folio, from);
    }

    const combo = t.match(/^([234])\s+(\d+)$/);
    if (combo) {
        if (combo[1] === '2' || combo[1] === '3') {
            return 'La cita ya queda agendada. El barbero no confirma ni rechaza.\nPara cancelar: *4 ' + combo[2] + '*.';
        }
        return ejecutarFolioAdmin('cancelar', Number(combo[2]), from);
    }

    if (!/^\d{1,2}$/.test(t)) return null;
    const n = Number(t);
    if (n < 1 || n > 14) return null;

    if (n === 1) {
        return loginEstilista.sesionDe(from) ? textoMisCitasEstilista(from) : textoAgendaAdmin();
    }
    if (n === 2 || n === 3 || n === 10) {
        return 'La cita ya queda agendada. El barbero no confirma, no rechaza y no hay pendientes.';
    }
    if (n === 4) {
        setEsperaMenu(from, ids, { accion: 'cancelar' });
        return 'Folio a *cancelar*?\nEjemplo: *19*\nTambién puedes escribir *4 19*.';
    }
    if (n === 5) return iniciarChanceAdmin(from, '', ids);
    if (n === 6) return textoDisponibilidadAdmin('disponibilidad hoy');
    if (n === 7) return iniciarAgregarCitaAdmin(from, ids);
    if (n === 8) return textoHorariosDisponibles('horarios hoy');
    if (n === 9) return textoAgendaAdmin();
    if (n === 11) return manejarPausaComida(from, 'pausa comida');
    if (n === 12) return manejarPausaComida(from, 'fin comida');
    if (n === 13) return moduloBarberia().resumenventas();
    if (n === 14) return loginEstilista.logout(from, ids);
    return null;
}

module.exports = {
    ESTADO_CITAS,
    quiereAgendar,
    quiereCancelar,
    quiereReagendar,
    quiereChance,
    quiereCancelarBarbero,
    quiereMisCitas,
    quiereAgendaAdmin,
    quiereAgendaSemanaAdmin,
    quiereAgendaMesAdmin,
    quiereAgregarCitaAdmin,
    quiereHorariosDisponibles,
    quiereCitasConcluidas,
    quiereCancelarCitaAdmin,
    manejarCancelarCitaAdmin,
    textoAgendaAdmin,
    textoAgendaSemanaAdmin,
    textoAgendaMesAdmin,
    textoCitasConcluidas,
    textoHorariosDisponibles,
    getHorariosDisponibles,
    añadirCita,
    tieneSesion,
    cerrarSesion,
    anclarSesionCliente,
    tieneSesionAdmin,
    cerrarSesionAdmin,
    iniciarAgregarCitaAdmin,
    iniciarChanceAdmin,
    chance,
    manejarChanceRapido,
    quierePausaComida,
    manejarPausaComida,
    textoMisCitasEstilista,
    loginEstilista,
    iniciarCancelarBarberoAdmin,
    sesionCancelarBarberoDe,
    manejarCancelarBarberoSiHaySesion,
    manejarAdmin,
    manejarAgregarCitaAdmin,
    notificarConfirmarLlegada,
    manejarConfirmLlegadaAdmin,
    tieneEsperaLlegada,
    enModoCancelar,
    iniciar,
    iniciarBarberia,
    iniciarSalon,
    iniciarCancelar,
    iniciarReagendar,
    manejar,
    textoMisCitas,
    cancelarPorFolio,
    iniciarRecordatorios,
    quierePendientes,
    quiereDisponibilidad,
    textoDisponibilidadAdmin,
    quiereConfirmarCitaEstilista,
    quiereRechazarCitaEstilista,
    textoPendientesAdmin,
    manejarConfirmarCitaEstilista,
    manejarRechazarCitaEstilista,
    textoMenuNumeroAdmin,
    manejarMenuNumeroAdmin
};