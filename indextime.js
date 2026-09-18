const ZONA = 'America/Mexico_City';
const APERTURA_MIN = 9 * 60;
const CIERRE_MIN = 18 * 60;
// --- Tiempo de espera (citas) ---
const CITAS_RECORDATORIO = 10; // minutos antes de avisar
/* ajuste temp */
const MINUTOS_ANTICIPACION = 30; // no agendar más cerca que esto
function partesAhora() {
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: ZONA,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });
    const parts = Object.fromEntries(
        fmt
            .formatToParts(new Date())
            .filter((p) => p.type !== 'literal')
            .map((p) => [p.type, p.value])
    );
    return {
        weekday: parts.weekday,
        hour: Number(parts.hour),
        minute: Number(parts.minute)
    };
}

function getTime() {
    const { hour, minute } = partesAhora();
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function esDiaLaboral() {
    const dia = partesAhora().weekday;
    return dia !== 'Sat' && dia !== 'Sun';
}

function minutosDelDia() {
    const { hour, minute } = partesAhora();
    return hour * 60 + minute;
}

function estadoHorario() {
    const hora = getTime();
    const restante = CIERRE_MIN - minutosDelDia();
    const abierto =
        esDiaLaboral() &&
        minutosDelDia() >= APERTURA_MIN &&
        minutosDelDia() < CIERRE_MIN;

    if (!abierto) {
        return { clave: 'cerrado', restante: 0, hora };
    }

    if (restante <= 30 && restante >= 15) {
        return { clave: 'por_cerrar', restante, hora };
    }

    if (restante < 15) {
        return { clave: 'por_cerrar_ya', restante, hora };
    }

    return { clave: 'abierto', restante, hora };
}

function mensajeEstadoHorario() {
    const e = estadoHorario();

    if (e.clave === 'abierto') {
        return `✨ Aún estamos en horario de atención. Hora actual: ${e.hora} (México).`;
    } else if (e.clave === 'por_cerrar') {
        return `✨ Estamos por cerrar: quedan ${e.restante} minutos de atención (cerramos a las 18:00). Hora actual: ${e.hora}.`;
    } else if (e.clave === 'por_cerrar_ya') {
        return `✨ Estamos a punto de cerrar: quedan ${e.restante} minutos (cerramos a las 18:00). Hora actual: ${e.hora}.`;
    }

    return (
        `✨ Ahora mismo estamos fuera de horario de atención ` +
        `(lunes a viernes, 9:00 a 18:00, México). Hora actual: ${e.hora}.`
    );
}

if (require.main === module) {
    console.log(getTime());
    console.log(mensajeEstadoHorario());
}

function fechaHoyISO() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: ZONA,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function formatearFecha(iso) {
    const [y, m, d] = String(iso).split('-');
    return `${d}/${m}/${y}`;
}

function agregarDiasISO(iso, dias) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + dias));
    return dt.toISOString().slice(0, 10);
}

function diaSemanaISO(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

function esFinDeSemanaISO(iso) {
    const dia = diaSemanaISO(iso);
    return dia === 0 || dia === 6;
}

function parsearFecha(texto) {
    const t = String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (t === 'hoy') return fechaHoyISO();
    if (t === 'manana') return agregarDiasISO(fechaHoyISO(), 1);

    const m = t.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
    if (!m) return null;

    const dd = Number(m[1]);
    const mm = Number(m[2]);
    let yyyy = m[3] ? Number(m[3]) : Number(fechaHoyISO().slice(0, 4));
    if (yyyy < 100) yyyy += 2000;
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;

    const prueba = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (prueba.getUTCMonth() !== mm - 1 || prueba.getUTCDate() !== dd) return null;

    return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function parsearHora(texto) {
    const t = String(texto || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '');

    let h;
    let min = 0;
    const ampm = t.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)$/);
    if (ampm) {
        h = Number(ampm[1]);
        min = Number(ampm[2] || 0);
        if (ampm[3] === 'pm' && h < 12) h += 12;
        if (ampm[3] === 'am' && h === 12) h = 0;
    } else {
        const m = t.match(/^(\d{1,2})(?::(\d{2}))?(?:hrs?|h)?$/);
        if (!m) return null;
        h = Number(m[1]);
        min = Number(m[2] || 0);
    }

    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function horaAMinutos(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
}

function esHoraAtencion(hhmm) {
    const min = horaAMinutos(hhmm);
    return min >= APERTURA_MIN && min < CIERRE_MIN;
}

function horasDisponibles() {
    const horas = [];
    for (let m = APERTURA_MIN; m < CIERRE_MIN; m += 60) {
        const h = Math.floor(m / 60);
        horas.push(`${String(h).padStart(2, '0')}:00`);
    }
    return horas;
}

function esFechaHoraPasada(iso, hhmm, minAnt = MINUTOS_ANTICIPACION) {
    /* minAnt: Ajustech/barbería 30; Hangar66 pasa 60. */
    const min = Number(minAnt);
    const umbral = Number.isFinite(min) && min >= 0 ? min : MINUTOS_ANTICIPACION;
    return minutosHastaCita(iso, hhmm) < umbral;
}

/** La hora de la cita ya ocurrió (para cerrar como concluida). */
function citaYaPaso(iso, hhmm) {
    return minutosHastaCita(iso, hhmm) < 0;
}

function minutosHastaCita(fechaISO, hhmm) {
    const hoy = fechaHoyISO();
    const citaMin = horaAMinutos(hhmm);
    const ahoraMin = minutosDelDia();
    if (fechaISO < hoy) return -1;
    if (fechaISO === hoy) return citaMin - ahoraMin;

    const [y1, m1, d1] = hoy.split('-').map(Number);
    const [y2, m2, d2] = fechaISO.split('-').map(Number);
    const dias = Math.round(
        (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000
    );
    return dias * 24 * 60 + citaMin - ahoraMin;
}

function citaEstaCerca(fechaISO, hhmm) {
    const min = minutosHastaCita(fechaISO, hhmm);
    return min >= 0 && min <= CITAS_RECORDATORIO;
}

module.exports = {
    getTime,
    estadoHorario,
    mensajeEstadoHorario,
    fechaHoyISO,
    agregarDiasISO,
    diaSemanaISO,
    formatearFecha,
    parsearFecha,
    parsearHora,
    esFinDeSemanaISO,
    esHoraAtencion,
    horasDisponibles,
    esFechaHoraPasada,
    citaYaPaso,
    CITAS_RECORDATORIO,
    MINUTOS_ANTICIPACION,
    minutosHastaCita,
    citaEstaCerca
};
