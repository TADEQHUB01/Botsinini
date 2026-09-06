/**
 * Login del dueño/estilista en bot2.
 * El número de alta es el dueño; login hugo|ricardo|alex|salon carga su menú.
 */
const sesiones = new Map();

const ESTILISTAS = Object.freeze([
    { user: 'hugo', nombre: 'Hugo', menu: 'barberia' },
    { user: 'ricardo', nombre: 'Ricardo', menu: 'barberia' },
    { user: 'alex', nombre: 'Alex', menu: 'barberia' },
    { user: 'salon', nombre: 'Salón', menu: 'salon' }
]);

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

function login(from, texto, idsExtra) {
    const est = parsearLogin(texto);
    if (!est) {
        return (
            'No reconocí ese usuario.\n\n' +
            'Usa:\n' +
            '• *login hugo*\n' +
            '• *login ricardo*\n' +
            '• *login alex*\n' +
            '• *login salon*'
        );
    }
    const key = claveChat(from);
    const ses = { ...est, from: key, loggedAt: Date.now() };
    for (const k of clavesSesion(from, idsExtra)) sesiones.set(k, ses);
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
            '• *login hugo*\n' +
            '• *login ricardo*\n' +
            '• *login alex* (admin, agenda a mano)'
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
            '14. Logout\n\n' +
            'El cliente agenda y ya quedó. No hay confirmar.\n' +
            'Guardar/cancelar en un flujo: *1* / *SI*  ·  *2* / *NO*'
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
        '13. Resumen ventas\n' +
        '14. Logout\n\n' +
        'La cita del cliente ya queda agendada. Solo *Alex* agrega citas a mano.'
    );
}

function textoMenuBarberiaServicios() {
    return (
        '💈 *Servicios barbería*\n\n' +
        '1. Barba y corte — *40 min*\n' +
        '2. Barba — *20 min*\n' +
        '3. Corte — *20 min*\n' +
        '4. Servicio premium — *80 min*\n' +
        '5. Tinte de barba — *40 min*\n\n' +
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
