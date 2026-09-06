const db = require('./db');
const notificaciones = require('./notificaciones');
const asesor = require('./datos_solicitud_asesor');
const menusBot = require('./menus_bot');
const barberHorario = require('./barber_horario');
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
    citaYaPaso
} = require('./indextime');

const { ESTADO_CITAS } = db;

// ============================================================================
// AJUSTECH / FLUJO COMPARTIDO
// ============================================================================
const sesiones = new Map();
/** Admin: alta manual de citas (llaman por teléfono). */
const sesionesAdmin = new Map();
const CITA_TIMEOUT_MS = 2 * 60 * 1000;
// const BARBERIA_BUFFER_MIN = 1;

// ============================================================================
// BARBERIA: configuración y reglas específicas
// ============================================================================
const DURACION_SERVICIO = {
    CORTE: 20,
    BARBA: 20,
    BARBA_Y_CORTE: 40
};
const BARBEROS = Object.freeze([
    { nombre: 'Alex', keys: ['alex'], servicios: ['Barbería', 'Diseño de color', 'Evaluación de color'] },
    { nombre: 'Juan', keys: ['juan'], servicios: ['Barbería'] },
    { nombre: 'Luis', keys: ['luis'], servicios: ['Evaluación de color', 'Diseño de color'] }
]);
const BARBEROS_CHANCE = Object.freeze(BARBEROS.filter((barbero) => barbero.servicios.includes('Barbería')));
/**
 * Flujo manual de chance: el barbero registra el servicio ocupado y se bloquea su duración.
 */
const chanceActivos = new Map();
const chancePendientes = new Map();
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

function horaActualSlotMexico() {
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
    for (let min = inicio * 60; min < fin * 60; min += 20) {
        const hh = Math.floor(min / 60);
        const mm = min % 60;
        out.push(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    }
    return out;
}

function servicioBarberia(servicio, textoOriginal) {
    const texto = normalizarTexto(`${servicio || ''} ${textoOriginal || ''}`);
    if (texto.includes('barba') && texto.includes('corte')) return 'Barba y corte';
    if (texto.includes('barba')) return 'Barba';
    if (texto.includes('corte')) return 'Corte';
    if (texto.includes('diseno') && texto.includes('color')) return 'Diseño de color';
    if (texto.includes('evaluacion') && texto.includes('color')) return 'Evaluación de color';
    return 'Barbería';
}

// BARBERIA: duración de cada servicio para bloquear horarios.
function duracionServicio(servicio) {
    return normalizarTexto(servicio).includes('barba') && normalizarTexto(servicio).includes('corte')
    ? DURACION_SERVICIO.BARBA_Y_CORTE
    : DURACION_SERVICIO.CORTE;
}

// BARBERIA: horarios y disponibilidad propios del negocio.
function horasDisponiblesPerfil() {
    if (!esBarberia()) return horasDisponibles();
    const aperturaSabado = barberHorario.aperturaSabado(fechaHoyISO());
    if (aperturaSabado && barberHorario.esSabadoISO(fechaHoyISO())) {
        return bloquesCada20Minutos(Number(aperturaSabado.slice(0, 2)), 18);
    }
    if (barberHorario.aperturaDomingo(fechaHoyISO())) {
        return bloquesCada20Minutos(11, 14);
    }
    // Horario de lunes a viernes desactivado temporalmente.
    // const out = [];
    // for (let h = 11; h < 20; h += 1) {
    //     out.push(`${String(h).padStart(2, '0')}:00`);
    // }
    // return out;
    return [];
}

function esHoraValidaPerfil(hhmm, fecha = fechaHoyISO()) {
    const hh = parsearHora(hhmm) || hhmm;
    if (!hh) return false;
    if (!esBarberia()) return esHoraAtencion(hh);
    if (barberHorario.esSabadoISO(fecha)) return hh >= '11:00' && hh < '18:00' && ['00', '20', '40'].includes(hh.slice(-2));
    if (barberHorario.aperturaDomingo(fecha)) return hh >= '11:00' && hh < '14:00' && ['00', '20', '40'].includes(hh.slice(-2));
    // Horario de lunes a viernes desactivado temporalmente.
    // return hh >= '11:00' && hh < '20:00' && hh.endsWith(':00');
    return false;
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
    if (['barberia', 'barba', 'corte', 'barba y corte'].includes(normalizarTexto(serv))) {
        return BARBEROS.filter((b) => b.servicios.includes('Barbería'));
    }
    return BARBEROS.filter((b) => b.servicios.includes(serv));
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

function barberoDisponible(fecha, hora, barbero, exceptId, duracionMin = 20) {
    if (barberoOcupadoPorChance(fecha, hora, barbero, duracionMin)) return false;
    if (!esBarberia()) return !db.slotOcupado(fecha, hora, exceptId, barbero);
    const inicio = horaAMinutos(hora);
    const fin = inicio + duracionMin;
    return !db.citasPorFecha(fecha).some((cita) => {
        if (cita.id === exceptId || cita.barbero !== barbero) return false;
        const citaInicio = horaAMinutos(cita.hora);
        const citaFin = citaInicio + duracionServicio(cita.servicio);
        return inicio < citaFin && fin > citaInicio;
    });
}

function fechaPermitida(fecha) {
    if (!esBarberia()) return !esFinDeSemanaISO(fecha);
    if (barberHorario.aperturaDomingo(fecha)) return true;
    if (!barberHorario.esSabadoISO(fecha)) return !esFinDeSemanaISO(fecha);
    return Boolean(barberHorario.aperturaSabado(fecha));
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
    if (!esBarberia()) return horasDisponibles();
    const aperturaDomingo = barberHorario.aperturaDomingo(fecha);
    if (aperturaDomingo) {
        const outDom = [];
        return bloquesCada20Minutos(Number(aperturaDomingo.slice(0, 2)), 14);
    }
    const aperturaSabado = barberHorario.aperturaSabado(fecha);
    const inicio = aperturaSabado ? Number(aperturaSabado.slice(0, 2)) : 11;
    if (!barberHorario.esSabadoISO(fecha)) return [];
    return bloquesCada20Minutos(inicio, 18);
}

function sesionCitaExpirada(sesion) {
    if (!esBarberia()) return false;
    if (!sesion || sesion.modo) return false;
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
function getHorariosDisponibles(fecha, barbero) {
    const dia = fecha || fechaHoyISO();
    let base = horasDisponiblesEnFecha(dia);
    if (!Array.isArray(base) || !base.length) {
        base = [];
        for (let h = 9; h < 18; h += 1) {
            base.push(`${String(h).padStart(2, '0')}:00`);
        }
    }
    const libres = base.filter((h) => {
        if (esFechaHoraPasada(dia, h)) return false;
        if (barbero) return barberoDisponible(dia, h, barbero);
        if (!esBarberia()) {
            if (db.slotOcupado(dia, h)) return false;
            return true;
        }
        return BARBEROS.some((b) => barberoDisponible(dia, h, b.nombre));
        return true;
    });
    return { fecha: dia, horas: libres, base };
}

function textoHorariosDisponibles(textoCmd) {
    const s = normalizarTexto(textoCmd);
    let fecha = fechaHoyISO();
    const resto = s.replace(/^horarios\s*(disponibles)?\s*/i, '').trim();
    const barbero = esBarberia() ? barberoPorTexto(resto) : null;
    const restoFecha = barbero
        ? resto.replace(new RegExp(`\\b(?:de\\s+)?${normalizarTexto(barbero.nombre)}\\b`, 'i'), '').trim()
        : resto;
    if (restoFecha && restoFecha !== 'hoy') {
        const p = parsearFecha(restoFecha);
        if (p) fecha = p;
    }
    if (!fechaPermitida(fecha)) {
        return (
            `📅 ${formatearFecha(fecha)} no está disponible.\n` +
            (esBarberia()
                ? 'La barbería atiende sábados de 11:00 a 18:00 y domingos de 11:00 a 14:00.'
                : 'Solo hay citas de lunes a viernes (9:00–17:00).'
            )
        );
    }
    const { horas } = getHorariosDisponibles(fecha, barbero?.nombre);
    const etiqueta = fecha === fechaHoyISO() ? 'hoy' : formatearFecha(fecha);
    let horasMostrar = horas;
    let notaVentana = '';
    if (fecha === fechaHoyISO() && horas.length > 4) {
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
            `📅 Sin horarios libres ${barbero ? `para *${barbero.nombre}* ` : ''}*${etiqueta}* (${formatearFecha(fecha)}).\n` +
            'Prueba *horarios mañana* u otro día.'
        );
    }
    return (
        `📅 Horarios disponibles ${barbero ? `de *${barbero.nombre}* ` : ''}*${etiqueta}* (${formatearFecha(fecha)}):\n\n` +
        horasMostrar.join(', ') +
        notaVentana +
        `\n\nAnticipación mínima: ${MINUTOS_ANTICIPACION} min.\n` +
        (esBarberia()
            ? `Barberos activos: ${BARBEROS.map((b) => b.nombre).join(', ')}.\nAlta manual: *agregar cita* | Flujo rápido: *chance alex*`
            : 'Alta manual: *agregar cita*')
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
                ? 'Fecha inválida. La barbería abre de lunes a viernes, y el sábado solo si se confirmó horario.'
                : 'Fecha inválida (solo lunes a viernes).'
        };
    }
    if (!hh || !esHoraValidaPerfil(hh, dia)) {
        return { ok: false, error: `Hora inválida (${esBarberia() ? '9:00–19:00' : '9:00–17:00'}).` };
    }
    if (esFechaHoraPasada(dia, hh)) {
        return { ok: false, error: 'Esa hora ya no está disponible.' };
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
    return { ok: true, cita: result.cita };
}

function tieneSesionAdmin(from) {
    return sesionesAdmin.has(from);
}

function cerrarSesionAdmin(from) {
    return sesionesAdmin.delete(from);
}

function iniciarAgregarCitaAdmin(from) {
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
        '1. Barba y corte\n' +
        '2. Barba\n' +
        '3. Diseño de color\n' +
        '4. Corte\n' +
        '5. Evaluación de color\n\n' +
        'Escribe el número o el nombre del servicio.'
    );
}

function quiereChance(t) {
    return normalizarTexto(t).startsWith('chance');
}

// ============================================================================
// BARBERIA: flujo chance y selección manual de barbero
// ============================================================================
function iniciarChanceAdmin(from, textoOriginal) {
    const barbero = barberoChancePorTexto(textoOriginal);
    sesionesAdmin.set(from, {
        tipo: 'chance',
        paso: barbero ? 'servicio' : 'barbero',
        datos: barbero ? { barbero: barbero.nombre } : {}
    });
    if (barbero) {
        return `*Chance* para *${barbero.nombre}*.\n\n¿Qué servicio se ocupó?\n1. *Corte*\n2. *Barba*\n3. *Barba y corte*`;
    }
    return '¿Qué barbero se ocupó?\n1. *Alex*\n2. *Juan*\n\nEscribe el nombre o el número.';
}

function manejarAdmin(from, textoOriginal) {
    const sesion = sesionesAdmin.get(from);
    if (!sesion) return null;
    if (sesion.tipo === 'chance') return manejarChanceAdmin(from, textoOriginal);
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
        const servicios = {
            '1': 'Barba y corte',
            '2': 'Barba',
            '3': 'Diseño de color',
            '4': 'Corte',
            '5': 'Evaluación de color'
        };
        const servicio =
            servicios[t] ||
            (t.includes('diseño') || t.includes('diseno')
                ? 'Diseño de color'
                : servicioBarberia(textoOriginal, textoOriginal));
        if (!['barba y corte', 'barba', 'diseno de color', 'corte', 'evaluacion de color'].includes(normalizarTexto(servicio))) {
            return 'Selecciona 1, 2, 3, 4 o 5, o escribe el nombre del servicio.';
        }
        sesion.datos.servicio = servicio;
        sesion.paso = 'nombre';
        return 'Nombre del cliente?\nEscribe *salir* para cancelar.';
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
        if (!fechaPermitida(fecha)) {
            return esBarberia()
                ? 'Ese día no está habilitado. El sábado solo se abre si el barbero confirma horario.'
                : 'Solo lunes a viernes. Elige otro día.';
        }
        const { horas } = getHorariosDisponibles(fecha);
        if (!horas.length) {
            return `Sin horarios libres el ${formatearFecha(fecha)}. Elige otro día.`;
        }
        sesion.datos.fecha = fecha;
        sesion.paso = 'hora';
        return (
            `Día: ${formatearFecha(fecha)}\n\n` +
            'Horarios disponibles:\n' +
            horas.join(', ') +
            '\n\nEscribe la hora. Ejemplo: 15:00'
        );
    }

    if (sesion.paso === 'hora') {
        const hora = parsearHora(textoOriginal);
        if (!hora) return 'No entendí la hora. Ejemplo: 15:00';
        if (!esHoraValidaPerfil(hora, sesion.datos.fecha)) {
            return `Debe ser entre ${esBarberia() ? '9:00 y 19:00' : '9:00 y 17:00'}.`;
        }
        if (esFechaHoraPasada(sesion.datos.fecha, hora)) {
            const libres = getHorariosDisponibles(sesion.datos.fecha).horas;
            return `Esa hora ya no está disponible.\nLibres: ${libres.join(', ') || 'ninguno'}`;
        }
        if (!esBarberia() && db.slotOcupado(sesion.datos.fecha, hora)) {
            const libres = getHorariosDisponibles(sesion.datos.fecha).horas;
            return `Ocupado.\nLibres: ${libres.join(', ') || 'ninguno'}`;
        }
        sesion.datos.hora = hora;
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
            '\n\nEscribe *SI* para guardar o *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'barbero') {
        const opciones = barberosPorServicio(sesion.datos.servicio);
        const elegidoPorNumero = opciones[Number(t) - 1] || null;
        const elegido = elegidoPorNumero || barberoPorTexto(textoOriginal);
        if (!elegido || !opciones.some((b) => b.nombre === elegido.nombre)) {
            return 'Escribe Alex, Juan o Luis según el servicio.';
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
            '\n\nEscribe *SI* para guardar o *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'confirmacion') {
        if (menusBot.esNegacion(t)) {
            sesionesAdmin.delete(from);
            return 'No se guardó la cita.';
        }
        if (!menusBot.esAfirmacion(t) && t !== 'confirmar') {
            return 'Escribe *SI* para guardar o *NO* para cancelar.';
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
            `Cita manual DB folio=${result.cita.id} dia=${result.cita.fecha} hora=${result.cita.hora}`
        );
        return (
            `✨ Cita agregada (manual).\nFolio: *${result.cita.id}*\n\n` +
            resumen(result.cita) +
            `\n\nRecordatorio ${CITAS_RECORDATORIO} min antes.`
        );
    }

    return 'Escribe *salir* para cancelar el alta.';
}

function manejarChanceAdmin(from, textoOriginal) {
    const sesion = sesionesAdmin.get(from);
    if (!sesion) return null;
    const t = normalizarTexto(textoOriginal);
    if (t === 'salir' || t === 'exit' || t === 'cancelar') {
        sesionesAdmin.delete(from);
        return 'Chance cancelado.';
    }

    if (sesion.paso === 'barbero') {
        const elegido = BARBEROS[Number(t) - 1] || barberoPorTexto(textoOriginal);
        if (!elegido) return 'Escribe Alex, Juan ';
        sesion.datos.barbero = elegido.nombre;
        sesion.paso = 'servicio';
        return `Ok, *${elegido.nombre}*.\n\n¿Qué servicio se ocupó?\n1. *Corte*\n2. *Barba*\n3. *Barba y corte*`;
    }

    if (sesion.paso === 'servicio') {
        const opciones = {
            '1': 'Corte',
            '2': 'Barba',
            '3': 'Barba y corte'
        };
        const servicio = opciones[t] || servicioBarberia(textoOriginal, textoOriginal);
        if (!['corte', 'barba', 'barba y corte'].includes(normalizarTexto(servicio))) {
            return 'Escribe *corte*, *barba* o *barba y corte*.';
        }
        sesion.datos.servicio = servicio;
        sesion.paso = 'nombre';
        return 'Nombre del cliente (opcional)?\nEscribe *omitir* para activar el *chance*.';
    }

    if (sesion.paso === 'nombre') {
        const nombre = t === 'omitir' ? 'Sin nombre' : String(textoOriginal || '').trim();
        if (nombre.length < 2) return 'Escribe el nombre del cliente u *omitir*.';
        const barber = sesion.datos.barbero;
        const servicio = sesion.datos.servicio;
        const duracionMin = duracionServicio(servicio);
        const hasta = Date.now() + duracionMin * 60000;
        const hora = new Date(hasta).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: 'America/Mexico_City'
        });
        const item = {
            barbero: barber,
            nombre,
            inicio: Date.now(),
            hasta,
            horaActual: hora,
            slotHora: horaActualSlotMexico(),
            avisoEnviado: false,
            servicio,
            duracionMin
        };
        chanceActivos.set(chanceClave(barber), item);
        sesionesAdmin.delete(from);
        return (
            `*Chance activo* para *${barber}*.\n` +
            `*Cliente:* ${nombre === 'Sin nombre' ? '*Sin nombre*' : `*${nombre}*`}\n` +
            `*Servicio:* *${servicio}*\n` +
            `*Espacio ocupado:* *${duracionMin} min.*\n` +
            `Se preguntará al terminar si ya quedó libre.`
        );
    }

    return 'Escribe *chance alex* o *chance juan*.';
}

function quiereCancelarBarbero(t) {
    const s = normalizarTexto(t);
    return esBarberia() && (s === 'cancelar cita' || s === 'cancelar citas');
}

function iniciarCancelarBarberoAdmin(from) {
    sesionesAdmin.set(from, { tipo: 'cancelar_barbero', paso: 'barbero', datos: {} });
    return '¿De qué barbero quieres cancelar una cita?\n1. Alex\n2. Juan\n3. Luis\n\nEscribe el nombre.';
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
        const elegido = BARBEROS_CHANCE[Number(t) - 1] || barberoChancePorTexto(textoOriginal);
        if (!elegido) return 'Escribe Alex, Juan o el número 1 o 2.';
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

    return 'Escribe Alex, Juan o Luis.';
}

// --- Agendar ---
function quiereAgendar(t) {
    if (quiereReagendar(t) || quiereCancelar(t)) return false;
    return (
        t === '5' ||
        t.startsWith('5.') ||
        t.startsWith('5)') ||
        t.startsWith('5 ') ||
        (t.includes('agendar') && !t.includes('reagendar')) ||
        t.includes('reservar') ||
        t === 'cita' ||
        t.includes('nueva cita')
    );
}

// --- Cancelar ---
function quiereCancelar(t) {
    return (
        t === '6' ||
        t.startsWith('6.') ||
        t.startsWith('6)') ||
        t.startsWith('6 ') ||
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
    return (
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

/** Admin: cancelar cita 5 | cancelar citas 3 7 | cancelarcitas 1,2 */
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
            '• *cancelar cita 5*\n' +
            '• *cancelar citas 3 7*\n' +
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

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    return sesiones.delete(from);
}

function enModoCancelar(from) {
    return sesiones.get(from)?.modo === 'cancelar';
}

// Inicia el ciclo de cancelar cita (opción 6).
function iniciarCancelar(from) {
    const lista = db.citasPorTelefono(from);
    if (!lista.length) {
        return 'No tienes citas en la base para cancelar. Escribe *5* para agendar.';
    }
    if (lista.length === 1) {
        sesiones.set(from, {
            paso: 'confirmacion_cancelar',
            modo: 'cancelar',
            citaId: lista[0].id,
            datos: lista[0]
        });
        return (
            `¿Cancelar esta cita en citas.db?\n\n` +
            `Folio ${lista[0].id}\n` +
            resumen(lista[0]) +
            '\n\nEscribe *SI* para cancelar o *NO* para salir.'
        );
    }
    sesiones.set(from, { paso: 'elegir_folio', modo: 'cancelar', datos: {} });
    return textoMisCitas(from) + '\n\nEscribe el folio a cancelar. Ejemplo: 1';
}

function iniciarReagendar(from) {
    if (esBarberia()) {
        return 'En esta barbería no está disponible reagendar. Si necesitas moverla, cancélala con *6* y agenda otra con *5*.';
    }
    const lista = db.citasPorTelefono(from);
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
        return 'En esta barbería no está disponible reagendar. Si necesitas moverla, cancélala con *6* y agenda otra con *5*.';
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

// Inicia el ciclo de agendar cita (opción 5).
function iniciar(from) {
    const cliente = clienteBarberRegistrado(from);
    if (cliente) {
        sesiones.set(from, {
            paso: 'fecha',
            datos: { nombre: String(cliente.nombre).trim() },
            touchedAt: Date.now()
        });
        return (
            `💈 Hola de nuevo, *${String(cliente.nombre).trim()}*.\n\n` +
            'Vamos a agendar tu cita.\n' +
            '¿Qué día quieres?\n' +
            'Ejemplos: hoy, mañana, lunes, viernes, 29/08/2026\n\n' +
            'Si no respondes en 2 minutos, la cita no se concretará.'
        );
    }
    sesiones.set(from, { paso: 'nombre', datos: {}, touchedAt: Date.now() });
    return (
        'Vamos a agendar una cita.\n\n' +
        'Dime tu nombre.\n' +
        'Si no respondes en 2 minutos, la cita no se concretará.\n' +
        'Escribe *salir* para volver al menú.'
    );
}

function horasLibres(fecha, exceptId) {
    if (!esBarberia()) {
        const ocupadas = new Set(
            db
                .citasPorFecha(fecha)
                .filter((c) => c.id !== exceptId)
                .map((c) => c.hora)
        );
        return horasDisponibles().filter((h) => {
            if (ocupadas.has(h)) return false;
            if (esFechaHoraPasada(fecha, h)) return false;
            return true;
        });
    }
    return horasDisponiblesPerfil().filter((h) => {
        if (esFechaHoraPasada(fecha, h)) return false;
        return BARBEROS.some((b) => barberoDisponible(fecha, h, b.nombre, exceptId));
    });
}

function textoMisCitas(from) {
    const citas = db.citasPorTelefono(from);
    if (!citas.length) {
        return esBarberia()
            ? 'No tienes citas agendadas en la barbería. Escribe *5* o *agendar* para reservar una.'
            : 'No tienes citas agendadas. Escribe *5* o *agendar* para reservar una.';
    }
    const lineas = citas.map((c) => {
        const min = minutosHastaCita(c.fecha, c.hora);
        let extra = '';
        if (min === 0) extra = ' — es ahora';
        else if (citaEstaCerca(c.fecha, c.hora)) extra = ` — falta${min === 1 ? '' : 'n'} ${min} min`;
        const barber = c.barbero ? ` | ${c.barbero}` : '';
        return `• Folio ${c.id}: ${formatearFecha(c.fecha)} a las ${c.hora} — ${c.nombre} (${c.servicio}${barber})${extra}`;
    });
    return (
        'Tus citas agendadas:\n\n' +
        lineas.join('\n') +
        (esBarberia()
            ? '\n\nEscribe *6* para cancelar.\nTambién: cancelar 1'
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
    return (
        `Nombre: ${datos.nombre}\n` +
        `Fecha: ${formatearFecha(datos.fecha)}\n` +
        `Hora: ${datos.hora}\n` +
        `Servicio: ${datos.servicio}` +
        (datos.barbero ? `\nBarbero: ${datos.barbero}` : '')
    );
}

function manejar(from, textoOriginal) {
    const sesion = sesiones.get(from);
    if (!sesion) return null;

    if (sesionCitaExpirada(sesion)) {
        sesiones.delete(from);
        return '⏳ No se concretó tu cita porque no recibimos respuesta a tiempo.\n\nEscribe *5* o *agendar* para intentarlo de nuevo.';
    }
    sesion.touchedAt = Date.now();

    const t = String(textoOriginal || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (t.includes('asesor')) {
        sesiones.delete(from);
        return asesor.iniciar(from);
    }

    if (t === 'salir' || t === 'exit' || (t === 'cancelar' && sesion.modo !== 'cancelar')) {
        sesiones.delete(from);
        return null;
    }

    if (t.includes('menu') || t === 'hola' || t.includes('buenas')) {
        sesiones.delete(from);
        return null;
    }

    if (sesion.paso === 'elegir_folio') {
        const id = Number(String(textoOriginal).trim());
        if (!id) {
            return 'Escribe el número de folio. Ejemplo: 1';
        }
        const cita = db.citaPorId(id, from);
        if (!cita) {
            return `No encontré el folio ${id} en citas.db. Escribe *mis citas*.`;
        }
        if (sesion.modo === 'cancelar') {
            sesion.citaId = cita.id;
            sesion.datos = cita;
            sesion.paso = 'confirmacion_cancelar';
            return (
                `¿Cancelar esta cita en citas.db?\n\nFolio ${cita.id}\n` +
                resumen(cita) +
                '\n\nEscribe *SI* para cancelar o *NO* para salir.'
            );
        }
        return empezarReagendar(from, cita);
    }

    if (sesion.paso === 'confirmacion_cancelar') {
        if (menusBot.esAfirmacion(t)) {
            const result = db.cancelarCita(sesion.citaId, from);
            sesiones.delete(from);
            if (!result.ok) {
                return 'No se pudo cancelar. Escribe *mis citas*.';
            }
            console.log(`Cita cancelada en DB folio=${result.cita.id}`);
            notificaciones.avisarCita('cancelada', result.cita, { cliente: false }).catch(() => {});
            return (
                `✨ Cita cancelada en citas.db.\nFolio: ${result.cita.id}\n` +
                `${formatearFecha(result.cita.fecha)} a las ${result.cita.hora}.`
            );
        }
        if (menusBot.esNegacion(t)) {
            sesiones.delete(from);
            return 'No se canceló. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *SI* para cancelar o *NO* para salir.';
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
        sesion.paso = 'fecha';
        return (
            `Gracias, ${nombre}.\n\n` +
            '¿Qué día quieres la cita?\n' +
            'Ejemplos: hoy, mañana, 29/08/2026'
        );
    }

    if (sesion.paso === 'fecha') {
        const fecha = parsearFechaFlexible(textoOriginal);
        if (!fecha) {
            return 'No entendí la fecha. Usa hoy, mañana, lunes, viernes o dd/mm/aaaa. Ejemplo: 29/08/2026';
        }
        if (fecha < fechaHoyISO()) {
            return 'Esa fecha ya pasó. Elige hoy o un día posterior.';
        }
        if (!fechaPermitida(fecha)) {
            return esBarberia()
                ? 'Solo agendamos de lunes a viernes. El sábado solo se abre si el barbero confirma horario.'
                : 'Solo agendamos de lunes a viernes. Elige otro día.';
        }
        const exceptId = sesion.modo === 'reagendar' ? sesion.citaId : undefined;
        const libres = horasLibres(fecha, exceptId);
        if (!libres.length) {
            return `No hay horarios libres el ${formatearFecha(fecha)}. Elige otro día.`;
        }
        sesion.datos.fecha = fecha;
        sesion.paso = 'hora';
        return (
            `Día: ${formatearFecha(fecha)}\n\n` +
            'Horarios disponibles:\n' +
            libres.join(', ') +
            `\n\nSe necesita agendar con ${MINUTOS_ANTICIPACION} minutos de anticipación.\n` +
            'Escribe la hora. Ejemplo: 15:00'
        );
    }

    if (sesion.paso === 'hora') {
        const hora = parsearHora(textoOriginal);
        if (!hora) {
            return 'No entendí la hora. Ejemplo: 15:00';
        }
        if (!esHoraValidaPerfil(hora, sesion.datos.fecha)) {
            return `La cita debe ser entre ${esBarberia() ? '9:00 y 19:00' : '9:00 y 17:00'}.`;
        }
        if (esFechaHoraPasada(sesion.datos.fecha, hora)) {
            const libres = horasLibres(sesion.datos.fecha, sesion.citaId);
            return (
                `Esa hora no está disponible. Hay que agendar con al menos ${MINUTOS_ANTICIPACION} minutos de anticipación.\n` +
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
            sesion.paso = 'confirmacion';
            return (
                'Confirma el reagendado en citas.db:\n\n' +
                `Folio: ${sesion.citaId}\n` +
                resumen(sesion.datos) +
                '\n\nEscribe *SI* para guardar o *NO* para salir.'
            );
        }
        sesion.paso = 'servicio';
        if (menusBot.esDemo()) {
            return (
                '¿Qué servicio necesitas?\n' +
                menusBot.textoOpcionesServicio() +
                '\nO escribe el servicio.'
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
        let servicio = String(textoOriginal || '').trim();
        if (menusBot.esDemo()) {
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
        if (servicio.length < 2) {
            return menusBot.esDemo()
                ? menusBot.textoPideServicio()
                : 'Escribe el servicio: web, chatbot, automatización o contenido + ads.';
        }
        sesion.datos.servicio = esBarberia() ? servicioBarberia(servicio, textoOriginal) : servicio;
        if (esBarberia()) {
            const duracionMin = duracionServicio(sesion.datos.servicio);
            const disponibles = barberosPorServicio(servicio).filter((b) =>
                barberoDisponible(sesion.datos.fecha, sesion.datos.hora, b.nombre, sesion.citaId, duracionMin)
            );
            if (!disponibles.length) {
                return 'No hay barberos libres para ese servicio en ese horario. Elige otra hora.';
            }
            sesion.paso = 'barbero';
            return (
                '¿Con qué barbero quieres tu cita?\n' +
                disponibles.map((b, i) => `${i + 1}. ${b.nombre}`).join('\n') +
                '\n\nEscribe el nombre o el número.'
            );
        }
        sesion.paso = 'confirmacion';
        return (
            'Confirma tu cita:\n\n' +
            resumen(sesion.datos) +
            '\n\nEscribe *SI* para guardar o *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'barbero') {
        const opciones = barberosPorServicio(sesion.datos.servicio);
        const elegidoPorNumero = opciones[Number(t) - 1] || null;
        const elegido = elegidoPorNumero || barberoPorTexto(textoOriginal);
        if (!elegido || !opciones.some((b) => b.nombre === elegido.nombre)) {
            return 'Ese barbero no aplica para ese servicio. Elige Alex, Juan o Luis.';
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
            '\n\nEscribe *SI* para guardar o *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'confirmacion') {
        if (menusBot.esAfirmacion(t) || t === 'confirmar') {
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
                const result = db.reagendarCita(sesion.citaId, from, {
                    fecha: sesion.datos.fecha,
                    hora: sesion.datos.hora,
                    barbero: sesion.datos.barbero
                });
                sesiones.delete(from);
                if (!result.ok) {
                    return result.error === 'ocupado'
                        ? 'Ese horario se ocupó. Escribe *7* para intentar otro.'
                        : 'No se pudo reagendar. Escribe *mis citas*.';
                }
                console.log(`Cita reagendada DB folio=${result.cita.id} dia=${result.cita.fecha} hora=${result.cita.hora}`);
                notificaciones.avisarCita('reagendada', result.cita).catch(() => {});
                return (
                    `✨ Cita reagendada en citas.db.\nFolio: ${result.cita.id}\n\n` +
                    resumen(result.cita) +
                    `\n\nTe avisaremos ${CITAS_RECORDATORIO} minutos antes.`
                );
            }
            const result = db.crearCita({
                telefono: from,
                ...sesion.datos
            });
            sesiones.delete(from);
            if (!result.ok) {
                return 'Ese horario se ocupó. Escribe *agendar* para intentar otro.';
            }
            if (esBarberia()) {
                db.upsertClienteAgenda({
                    telefono: from,
                    nombre: sesion.datos.nombre,
                    negocio: 'barberia'
                });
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
        if (menusBot.esNegacion(t)) {
            sesiones.delete(from);
            return 'No se guardó la cita. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *SI* para guardar o *NO* para cancelar.';
    }

    console.log('ciclo limitado | paso=', sesion.paso, '| texto=', t);
    return mensajeLimitadoCiclo(sesion);
}

function mensajeLimitadoCiclo(sesion) {
    const pistas = {
        nombre: 'Ahora necesito tu nombre.',
        fecha: 'Ahora necesito el día (hoy, mañana, lunes, viernes o dd/mm/aaaa).',
        hora: 'Ahora necesito la hora. Ejemplo: 15:00',
        servicio: menusBot.esDemo()
            ? menusBot.textoPideServicio()
            : 'Ahora elige el servicio: 1 web, 2 chatbot, 3 automatización o 4 contenido + ads.',
        barbero: 'Ahora elige el barbero disponible para esa cita.',
        confirmacion: 'Escribe *SI* para guardar o *NO* para salir.',
        elegir_folio: 'Escribe el número de folio. Ejemplo: 1',
        confirmacion_cancelar: 'Escribe *SI* para cancelar o *NO* para salir.'
    };
    const pista = pistas[sesion.paso] || 'Sigue las opciones que te indiqué.';
    return (
        '✨ Este chatbot está limitado en este paso.\n\n' +
        pista +
        '\n\nEscribe *salir* para volver al menú.\n' +
        (esBarberia()
            ? 'Si requieres ayuda, escribe *Alex*, *Juan* o *Luis*.'
            : '¿Gustas hablar con un asesor? Escribe *asesor*.')
    );
}

function cancelarPorFolio(from, t) {
    const m = quiereCancelarFolio(t);
    if (!m) return null;
    const id = Number(m[1]);
    const result = db.cancelarCita(id, from);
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
        const ok = await notificaciones.avisar(mensajePreguntaLlegada(cita));
        if (!ok) {
            esperaLlegada.delete(cita.id);
            continue;
        }
        db.marcarLlegadaPreguntada(cita.id);
        console.log(`Llegada: pregunté al admin folio=${cita.id} hora=${cita.hora}`);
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
                '⏳ No se concretó tu cita porque no respondiste dentro de los 2 minutos.\n\nCuando gustes, escribe *5* o *agendar* para empezar de nuevo.'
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
    const si = menusBot.esAfirmacion(t);
    const no = menusBot.esNegacion(t);
    if (!si && !no) return null;

    const item = pendienteChancePorTexto(texto);
    if (!item) {
        return `Hay varios chances pendientes. Responde *SI alex* o *SI juan*.`;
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
    if (!esBarberia() || !barberHorario.debePreguntarSabado()) return;
    barberHorario.marcarPregunta();
    esperaHorarioSabado = true;
    await notificaciones.avisar(
        '💈 Mañana es sábado.\n\n¿Confirmas apertura de la barbería a las *11*?\nResponde *11* para habilitarla.'
    );
}

function manejarHorarioSabadoAdmin(texto) {
    if (!esperaHorarioSabado || !esBarberia()) return null;
    const t = normalizarTexto(texto);
    if (t === '11' || t.includes('11 am') || t.includes('abre 11')) {
        const r = barberHorario.fijarSabado('11');
        esperaHorarioSabado = false;
        return `✅ Sábado habilitado desde las *11:00*.\nFecha: ${r.saturdayDate}`;
    }
    return 'Responde *11* para habilitar el sábado de 11:00 a 18:00.';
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
    const si = menusBot.esAfirmacion(t) || t === 'llego' || t === 'si llego' || t === 'ya llego';
        const no = menusBot.esNegacion(t) || t === 'no llego';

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

// Tiempo de espera: avisa N minutos antes de la cita.
function iniciarRecordatorios(enviar) {
    recargarEsperaLlegada();
    if (timerRecordatorios) {
        clearInterval(timerRecordatorios);
        timerRecordatorios = null;
    }
    const revisar = async () => {
        if (revisionRecordatorios) return;
        revisionRecordatorios = true;
        try {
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
    tieneSesionAdmin,
    cerrarSesionAdmin,
    iniciarAgregarCitaAdmin,
    iniciarChanceAdmin,
    iniciarCancelarBarberoAdmin,
    manejarAdmin,
    manejarAgregarCitaAdmin,
    notificarConfirmarLlegada,
    manejarConfirmLlegadaAdmin,
    tieneEsperaLlegada,
    enModoCancelar,
    iniciar,
    iniciarCancelar,
    iniciarReagendar,
    manejar,
    textoMisCitas,
    cancelarPorFolio,
    iniciarRecordatorios
};
