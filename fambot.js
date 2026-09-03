const notificaciones = require('./notificaciones');
const telfam = require('./telfambot');

/**
 * Bot familiar (no de negocio).
 * Números en telfambot.js / data/telefonos_fambot.json.
 * Mencionar tacho/Tachito → pregunta confirmación → si SI, avisa al admin.
 */

/** Seed de conversación: respuestas más orgánicas (no menú de negocio). */
const seed = {
    saludos: [
        'Hola, ¿cómo estás?',
        '¿Qué tal?',
        'Hey, ¿cómo andas?',
        'Hola 👋 ¿todo bien?',
        'Ey, qué gusto. ¿Cómo vas?'
    ],
    charla: [
        '¿Qué te gustaría hacer?',
        'Cuéntame, ¿en qué andas?',
        'Aquí ando. ¿Qué necesitas?',
        'Dime y te ayudo en lo que pueda.',
        'Estoy al pendiente, ¿qué hubo?'
    ],
    seguimiento: [
        '¿Y eso cómo va?',
        'Cuéntame un poco más.',
        'Ok ok, te escucho.',
        'Jaja dale, sigue.',
        '¿En serio? Cuéntame.'
    ],
    preguntaTacho: [
        '¿Quieres hablar con Tacho??',
        '¿Quieres que llame a Tacho??',
        '¿Te paso con Tacho??'
    ],
    confirmaTacho: [
        'Ya le digo.',
        'Ok, ya le aviso a Tacho.',
        'Listo, ya le digo a Tacho.',
        'Se lo paso a Tacho ahorita.'
    ],
    cancelaTacho: [
        'Va, no le digo nada.',
        'Ok, aquí seguimos entonces.',
        'De acuerdo, no molesto a Tacho.'
    ],
    tacho: [
        'Ya le aviso a Tacho.',
        'Ok, le mando mensaje a Tacho.',
        'Listo, Tacho queda enterado.',
        'Se lo paso a Tacho ahorita.'
    ],
    gracias: [
        'Con gusto. Cuando ocupes algo, aquí estoy.',
        'De nada. Aquí andamos.',
        'Para eso estamos 💚'
    ],
    despedida: [
        'Hasta luego. Cualquier cosa me escribes.',
        'Nos vemos. Aquí estoy si ocupas algo.',
        'Cuídate. Escríbeme cuando quieras.'
    ],
    pistaTacho: 'Si necesitas a Tacho, escribe *tacho*.'
};

const SALUDOS = seed.saludos;
const CHARLA = seed.charla;
const TACHO = seed.tacho;

/** Memoria corta por chat. */
const reciente = new Map(); // from -> { paso, t, pendiente }

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/** Detecta tacho / tachito / Tacho en el texto (palabra completa). */
function mencionaTacho(t) {
    const s = normalizar(t);
    return (
        /\btacho\b/.test(s) ||
        /\btachito\b/.test(s) ||
        /\btachin\b/.test(s) ||
        s.includes('avisar a tacho') ||
        s.includes('llama a tacho') ||
        s.includes('habla con tacho') ||
        s.includes('hablar con tacho')
    );
}

function esSi(t) {
    const s = normalizar(t);
    return (
        s === 'si' ||
        s === 'sí' ||
        s === 'yes' ||
        s === 'ok' ||
        s === 'okay' ||
        s === 'okey' ||
        s === 'dale' ||
        s === 'va' ||
        s === 'simon' ||
        s === 'claro' ||
        s.startsWith('si ') ||
        s.startsWith('sí ') ||
        s.includes('si por favor') ||
        s.includes('si quiero') ||
        s.includes('ya le digo') ||
        s === 'y'
    );
}

function esNo(t) {
    const s = normalizar(t);
    return (
        s === 'no' ||
        s === 'nop' ||
        s === 'nel' ||
        s === 'nah' ||
        s.startsWith('no ') ||
        s.includes('no gracias') ||
        s.includes('mejor no')
    );
}

function alAzar(lista, evitar) {
    if (!Array.isArray(lista) || !lista.length) return '';
    if (lista.length === 1) return lista[0];
    let pick = lista[Math.floor(Math.random() * lista.length)];
    if (evitar && pick === evitar) {
        pick = lista[Math.floor(Math.random() * lista.length)];
    }
    return pick;
}

function esFamilia(idOrPhone) {
    return telfam.esFamBot(idOrPhone);
}

function algunoFamilia(ids) {
    return telfam.algunoFamBot(ids);
}

function recordar(from, paso, extra = {}) {
    reciente.set(from, { paso, t: Date.now(), ...extra });
}

function estadoDe(from) {
    const u = reciente.get(from);
    if (!u) return null;
    if (Date.now() - u.t > 30 * 60 * 1000) {
        reciente.delete(from);
        return null;
    }
    return u;
}

function ultimoPaso(from) {
    return estadoDe(from)?.paso || null;
}

function avisarTacho(from, body, quien) {
    return notificaciones
        .avisar(
            `👨‍👩‍👧 Familia pide a Tacho\n\n` +
                (quien ? `Quién: ${quien}\n` : '') +
                `De: ${from}\n` +
                `Mensaje: ${String(body || '').trim()}`
        )
        .catch(() => {});
}

function manejar(from, body) {
    const t = normalizar(body);
    if (!t) return null;

    const quien = telfam.nombreDe(from);
    const saludoNom = quien ? `Hola ${quien}. ` : '';
    const estado = estadoDe(from);
    const pasoAntes = estado?.paso || null;

    // Esperando confirmación: ¿quieres hablar con Tacho?
    if (pasoAntes === 'espera_tacho') {
        if (esSi(t)) {
            const pendiente = estado.pendiente || body;
            avisarTacho(from, pendiente, quien);
            recordar(from, 'tacho_ok');
            return alAzar(seed.confirmaTacho);
        }
        if (esNo(t)) {
            recordar(from, 'tacho_no');
            return alAzar(seed.cancelaTacho);
        }
        // No entendió: vuelve a preguntar
        return `${alAzar(seed.preguntaTacho)}\nEscribe *SI* o *NO*.`;
    }

    // Cualquier texto que contenga tacho / tachito → preguntar primero
    if (mencionaTacho(t)) {
        recordar(from, 'espera_tacho', { pendiente: String(body || '').trim() });
        return alAzar(seed.preguntaTacho);
    }

    if (
        t === 'hola' ||
        t.startsWith('hola ') ||
        t.includes('buenas') ||
        t === 'hi' ||
        t === 'hey' ||
        t.includes('que tal') ||
        t.includes('como estas') ||
        t.includes('como andas')
    ) {
        recordar(from, 'saludo');
        return `${saludoNom}${alAzar(seed.saludos)}\n\n${alAzar(seed.charla)}`;
    }

    if (t.includes('gracias') || t === 'grax' || t === 'thanks') {
        recordar(from, 'gracias');
        return alAzar(seed.gracias);
    }

    if (t === 'adios' || t === 'bye' || t.includes('hasta luego') || t.includes('nos vemos')) {
        recordar(from, 'adios');
        return alAzar(seed.despedida);
    }

    if (pasoAntes === 'saludo' || pasoAntes === 'charla' || pasoAntes === 'seguimiento') {
        recordar(from, 'seguimiento');
        const extra = Math.random() < 0.35 ? `\n\n${seed.pistaTacho}` : '';
        return `${alAzar(seed.seguimiento)}${extra}`;
    }

    recordar(from, 'charla');
    return `${alAzar(seed.charla)}\n\n${seed.pistaTacho}`;
}

module.exports = {
    seed,
    mencionaTacho,
    esSi,
    esNo,
    esFamilia,
    algunoFamilia,
    manejar,
    SALUDOS,
    CHARLA,
    TACHO
};
