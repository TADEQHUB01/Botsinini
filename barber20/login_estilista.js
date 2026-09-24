/**
 * Login del dueño/estilista en bot2.
 * Entra solo el teléfono registrado de ese barbero (logins_barberos.js).
 */
const { ESTILISTAS, checklogin, recordarLid } = require('./logins_barberos');

const sesiones = new Map();

function normalizar(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function claveChat(from) {
    return String(from || '').trim();
}

function estilistaPorUser(user) {
    const u = normalizar(user);
    return ESTILISTAS.find((e) => e.user === u) || null;
}

function parsearLogin(texto) {
    const t = normalizar(texto);
    const m = t.match(/^(?:bot\s*)?2?\s*login\s+([a-z]+)$/) || t.match(/^login\s+([a-z]+)$/);
    if (!m) return null;
    return estilistaPorUser(m[1]);
}

function quiereLogin(texto) {
    const t = normalizar(texto);
    if (t === 'login' || t === 'log in' || t === 'iniciar sesion') return true;
    return Boolean(parsearLogin(texto));
}

function clavesSesion(from, idsExtra) {
    const out = new Set();
    const add = (id) => {
        const k = claveChat(id);
        if (!k) return;
        out.add(k);
        if (k.includes('@lid')) return;
        const diez = k.replace(/\D/g, '').slice(-10);
        if (diez.length === 10) out.add(diez);
    };
    add(from);
    for (const id of idsExtra || []) add(id);
    return out;
}

function quiereLogout(texto) {
    const t = normalizar(texto);
    return t === 'logout' || t === 'cerrar sesion' || t === 'cerrar sesión';
}

function ligarLids(est, from) {
    if (!est || typeof recordarLid !== 'function') return;
    if (String(from || '').includes('@lid')) recordarLid(from, est.telefono);
}

function claveSesionEst(est, from) {
    const diez = String(est?.telefono || '').replace(/\D/g, '').slice(-10);
    return diez.length === 10 ? diez : claveChat(from);
}

function abrirSesion(est, from) {
    const ses = { ...est, from: claveChat(from), loggedAt: Date.now() };
    ligarLids(est, from);
    const key = claveSesionEst(est, from);
    sesiones.set(key, ses);
    if (String(from || '').includes('@lid') && checklogin(from)?.user === est.user) {
        sesiones.set(claveChat(from), ses);
    }
    return ses;
}

/** fromMe (celular de la barbería) = Alex. El LID/teléfono del chat = Hugo o Ricardo. */
function quienEscribe(from, opts = {}) {
    if (opts.fromMe) {
        return ESTILISTAS.find((e) => e.user === 'alex') || null;
    }
    return checklogin(from) || null;
}

function flagsLogin(extra) {
    if (extra && typeof extra === 'object' && !Array.isArray(extra)) return extra;
    return {};
}

function asegurarSesionPorTelefono(from, extra) {
    const est = quienEscribe(from, flagsLogin(extra));
    if (!est) return null;
    return sesionDe(from) || sesionDe(est.telefono) || abrirSesion(est, from);
}

function login(from, texto, extra) {
    const porTel = quienEscribe(from, flagsLogin(extra));
    if (!porTel) {
        return 'Este número no está autorizado para login de barbero.';
    }
    const pedido = parsearLogin(texto);
    if (pedido && pedido.user !== porTel.user) {
        return `Este teléfono es de *${porTel.nombre}*. No puedes entrar como *${pedido.nombre}*.`;
    }
    const ses = abrirSesion(porTel, from);
    return textoMenuEstilista(ses);
}

function logout(from, idsExtra) {
    const ses = sesionDe(from);
    if (!ses) return 'No había sesión. Escribe *login alex*.';
    for (const [k, v] of [...sesiones.entries()]) {
        if (v === ses) sesiones.delete(k);
    }
    for (const k of clavesSesion(from, idsExtra)) sesiones.delete(k);
    return `Listo, *${ses.nombre}* cerró sesión.\n\nPara entrar otra vez: *login ${ses.user}*`;
}

function sesionDe(from) {
    const key = claveChat(from);
    if (sesiones.has(key)) return sesiones.get(key);
    const diez = key.replace(/\D/g, '').slice(-10);
    if (diez.length === 10) {
        if (sesiones.has(diez)) return sesiones.get(diez);
        for (const [k, v] of sesiones) {
            if (String(k).replace(/\D/g, '').slice(-10) === diez) return v;
        }
    }
    return null;
}

function textoMenuEstilista(ses) {
    if (!ses) {
        return (
            '💈 *Estilista*\n\n' +
            'Primero entra:\n' +
            'Escribe desde el teléfono registrado de Hugo, Ricardo o Alex.'
        );
    }
    if (ses.user === 'alex') {
        return (
            `💈 *Admin: ${ses.nombre}*\n\n` +
            '1. Mis citas\n' +
            '4. Cancelar folio  →  *4 19*\n' +
            '5. Chance\n' +
            '6. Disponibilidad\n' +
            '7. Agregar cita (manual)\n' +
            '8. Horarios\n' +
            '9. Agenda\n' +
            '11. Pausa comida\n' +
            '12. Fin comida\n' +
            '13. Resumen ventas\n' +
            '14. Logout\n\n'
        );
    }
    return (
        `💈 *Sesión: ${ses.nombre}*\n\n` +
        '1. Mis citas\n' +
        '4. Cancelar folio  →  *4 19*\n' +
        '5. Chance\n' +
        '6. Disponibilidad\n' +
        '8. Horarios\n' +
        '9. Agenda\n' +
        '11. Pausa comida\n' +
        '12. Fin comida\n' +
        '14. Logout\n\n' +
        'La cita del cliente ya queda agendada. Solo *Alex* agrega citas a mano.'
    );
}

function textoMenuBarberiaServicios() {
    return (
        '💈 *Servicios barbería*\n\n' +
        '1. Corte — *20 min*\n' +
        '2. Barba y corte — *40 min*\n' +
        '3. Barba — *20 min*\n' +
        '4. Servicio premium — *80 min*\n' +
        '5. Tinte de barba — *40 min*\n' +
        '6. Corte + barba y tinte — *40 min*\n\n' +
        'Walk-in:\n' +
        '*chance Nombre corte*\n' +
        'Ejemplo: *chance María barba y corte*'
    );
}

function quiereMenuBarberia(texto) {
    const t = normalizar(texto);
    return t === 'menu_barberia' || t === 'menu barberia' || t === 'menú barbería';
}

function quiereMisCitasEstilista(texto) {
    const t = normalizar(texto);
    return t === 'mis_citas' || t === 'mis citas' || t === 'mi_citas';
}

function quiereMenuEstilista(texto) {
    const t = normalizar(texto);
    return t === 'menu estilista' || t === 'menu_estilista' || t === 'mi menu';
}

const SERVICIOS_CHANCE = Object.freeze([
    { key: 'servicio premium', nombre: 'Servicio premium' },
    { key: 'corte + barba y tinte', nombre: 'Corte + barba y tinte' },
    { key: 'corte barba y tinte', nombre: 'Corte + barba y tinte' },
    { key: 'tinte de barba', nombre: 'Tinte de barba' },
    { key: 'barba y corte', nombre: 'Barba y corte' },
    { key: 'premium', nombre: 'Servicio premium' },
    { key: 'tinte', nombre: 'Tinte de barba' },
    { key: 'barba', nombre: 'Barba' },
    { key: 'corte', nombre: 'Corte' }
]);

function letrasNombre(nombre) {
    return String(nombre || '').replace(/[^\p{L}]/gu, '').length;
}

function extraerClienteChance(raw, barbero, servicioKey) {
    let s = String(raw || '').replace(/^chance\s+/i, '').trim();
    if (barbero) s = s.replace(new RegExp(`^${barbero}\\s+`, 'i'), '').trim();
    const reServ = new RegExp(`\\s*${servicioKey.replace(/\s+/g, '\\s+')}\\s*$`, 'i');
    return s.replace(reServ, '').replace(/\s+/g, ' ').trim();
}

function parsearChanceClienteServicio(texto) {
    const raw = String(texto || '').trim();
    const t = normalizar(raw);
    if (!t.startsWith('chance')) return null;
    let resto = t.replace(/^chance\s*/, '').trim();
    if (!resto) return { vacio: true };
    if (/^(hugo|ricardo|alex)$/.test(resto)) {
        return { flujoViejo: true, barbero: resto };
    }

    const tokens = resto.split(/\s+/).filter(Boolean);
    let barbero = '';
    // Solo "chance alex ana corte" (3+ palabras). "chance alex corte" = cliente Alex.
    if (tokens.length >= 3 && /^(hugo|ricardo|alex)$/.test(tokens[0])) {
        barbero = tokens[0];
        resto = tokens.slice(1).join(' ');
    }

    const servicios = [...SERVICIOS_CHANCE].sort((a, b) => b.key.length - a.key.length);
    for (const s of servicios) {
        const alFinal = new RegExp(`(?:^|\\s)(${s.key.replace(/\s+/g, '\\s+')})$`);
        const m = resto.match(alFinal);
        if (!m && resto !== s.key) continue;
        const cliente = extraerClienteChance(raw, barbero, s.key);
        return { cliente, servicio: s.nombre, barbero };
    }
    return { sinServicio: true, resto };
}

module.exports = {
    ESTILISTAS,
    checklogin,
    quienEscribe,
    asegurarSesionPorTelefono,
    quiereLogin,
    parsearLogin,
    login,
    logout,
    quiereLogout,
    sesionDe,
    textoMenuEstilista,
    textoMenuBarberiaServicios,
    quiereMenuBarberia,
    quiereMisCitasEstilista,
    quiereMenuEstilista,
    parsearChanceClienteServicio,
    letrasNombre
};
