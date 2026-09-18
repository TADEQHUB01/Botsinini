/**
 * Menú, respuestas y stock por línea.
 * bot1 = Ajustech | bot2 = Barbería | bot3 = Taller Hangar66 | bot4–bot8 = plantilla (5–8 standby)
 */
const phones = require('./phones');
const buildAjustech = require('./ajustech/menu_bot1_ajustech');
const buildBarberia = require('./barber20/menu_bot2_barberia');
const buildTaller = require('./hangar66/menu_bot3_Hangar66');
const buildLinea = require('./menu_bot4_linea');

const PERFIL_POR_BOT = Object.freeze({
    bot1: 'ajustech',
    bot2: 'barberia',
    bot3: 'taller',
    bot4: 'linea',
    bot5: 'linea',
    bot6: 'linea',
    bot7: 'linea',
    bot8: 'linea'
});

const AFIRMATIVOS = new Set([
    'si',
    'ok',
    'okey',
    'okay',
    'vale',
    'va',
    'claro',
    'yes',
    'sip',
    'simon',
    'dale',
    'confirmar'
]);
const NEGATIVOS = new Set(['no', 'nop', 'nel', 'nada', 'nah', 'nope']);

function botId() {
    return String(process.env.WA_CLIENT_ID || 'bot1').replace(/[^\w-]/g, '') || 'bot1';
}

/** Línea de negocio (barbería/taller). bot1 Ajustech no entra aquí. */
function esDemo(id = botId()) {
    if (id === 'bot1') return false;
    const p = perfilId(id);
    return id === 'bot2' || id === 'bot3' || phones.esPerfilCliente(p);
}

function perfilId(id = botId()) {
    const env = String(process.env.WA_BOT_PERFIL || '').replace(/[^\w-]/g, '');
    if (env) return env;
    const phone = phones.phoneById(id);
    if (phone?.perfil) return String(phone.perfil).replace(/[^\w-]/g, '');
    return PERFIL_POR_BOT[id] || 'linea';
}

function labelDe(id = botId()) {
    return process.env.WA_BOT_LABEL || phones.phoneById(id)?.label || id;
}

function textoDeStock(stock) {
    return Object.values(stock)
        .map((p) => {
            const precio = p.precioTexto || `$${p.precio}`;
            return `• ${p.nombre}: ${p.descripcion} — ${precio}`;
        })
        .join('\n');
}

function respuestasComunes(marca) {
    return {
        limitado:
            '✨ Esa opción no está en el menú.\n\n' +
            'Escribe *menú* para ver las opciones, o *SI* para hablar con un asesor.',
        asesor:
            '✨ Claro, te contactamos con un asesor.\n\n' +
            'Dime tu nombre y luego una breve descripción de lo que necesitas.',
        graciasAclarar:
            '✨ Con gusto.\n\n' +
            '¿Ese *gracias* era para terminar, o gustas continuar con alguna tarea?\n' +
            'Escribe *OK* o *SI* para seguir, o *NO* si ya era todo.',
        satisfaccion:
            '✨ Perfecto.\n\n' +
            '¿Quedaste satisfecho con la atención?\n' +
            'Escribe *SI* o *NO*.',
        encuesta:
            '✨ ¿Qué calificación le da al servicio?\n' +
            'Del *1* al *5* (5 es excelente).',
        contacto: `✨ Puedes escribirnos por este chat. Un asesor de ${marca} te contactará.`
    };
}

function perfilAjustech() {
    return buildAjustech();
}

function perfilBarberia() {
    return buildBarberia();
}

function perfilTaller() {
    return buildTaller();
}

function perfilLinea(id) {
    return buildLinea(labelDe(id));
}

const FABRICAS = {
    ajustech: perfilAjustech,
    barberia: perfilBarberia,
    taller: perfilTaller,
    spa: perfilTaller,
    clinica: perfilTaller,
    linea: perfilLinea
};

function perfil(id = botId()) {
    const key = perfilId(id);
    const fab = FABRICAS[key] || FABRICAS.linea;
    return fab(id);
}

function normalizar(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function fraseSiNo(t) {
    return normalizar(t)
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function esAfirmacion(t) {
    const s = fraseSiNo(t);
    if (!s || NEGATIVOS.has(s)) return false;
    if (AFIRMATIVOS.has(s)) return true;
    const toks = s.split(' ');
    if (toks.length <= 2 && AFIRMATIVOS.has(toks[0]) && !toks.some((x) => NEGATIVOS.has(x))) {
        return true;
    }
    return false;
}

function esNegacion(t) {
    const s = fraseSiNo(t);
    if (!s) return false;
    if (NEGATIVOS.has(s)) return true;
    const toks = s.split(' ');
    return toks.length <= 2 && NEGATIVOS.has(toks[0]);
}

function esAfirmacionPaso(t) {
    return fraseSiNo(t) === '1' || esAfirmacion(t);
}

function esNegacionPaso(t) {
    return fraseSiNo(t) === '2' || esNegacion(t);
}

function textoSiNo(si = 'guardar', no = 'cancelar') {
    return `Escribe *1* / *SI* para ${si} o *2* / *NO* para ${no}.`;
}

function esOpcionMenu(t, numero) {
    const n = String(numero);
    const s = String(t || '').trim();
    return s === n || s.startsWith(`${n}.`) || s.startsWith(`${n})`) || s.startsWith(`${n} `);
}

function menuPorProducto(id) {
    return Boolean(perfil(id).menuPorProducto);
}

function productoPorOpcion(t, id) {
    if (!menuPorProducto(id)) return null;
    const items = stock(id);
    for (const n of Object.keys(items)) {
        if (esOpcionMenu(t, n)) return items[n];
    }
    return null;
}

function stock(id) {
    return perfil(id).stock;
}

function textoStock(id) {
    return textoDeStock(stock(id));
}

function menu(id) {
    return perfil(id).menu;
}

function respuestas(id) {
    return perfil(id).respuestas;
}

function boletin(id) {
    return perfil(id).boletin;
}

function resumen(id) {
    const p = perfil(id);
    return `${p.marca} — ${p.resumen}`;
}

function textoProducto(p, id) {
    if (!p) return respuestas(id).servicios;
    const cta = perfil(id).ctaProducto;
    const precio = p.precioTexto || `$${p.precio}`;
    return `✨ ${p.nombre}\n${p.descripcion}\nPrecio: ${precio}\n\n${cta}`;
}

function buscarProducto(t, id) {
    const s = normalizar(t);
    const items = Object.values(stock(id));
    for (const p of items) {
        const keys = Array.isArray(p.keys) ? p.keys : [];
        if (keys.some((k) => s.includes(normalizar(k)))) return p;
        if (s.includes(normalizar(p.nombre))) return p;
    }
    return null;
}

function esEcoPropio(t, id) {
    const s = normalizar(t);
    return (perfil(id).eco || []).some((e) => s.includes(normalizar(e)));
}

function esPreguntaMarca(t, id) {
    const s = normalizar(t);
    return (perfil(id).preguntaMarca || []).some((e) => s.includes(normalizar(e)));
}

function textoOpcionesServicio(id) {
    return perfil(id)
        .serviciosCita.map((x) => `${x.n}. ${x.nombre}`)
        .join('\n');
}

function textoPideServicio(id) {
    return perfil(id).pideServicio;
}

function esBarberia(id = botId()) {
    return perfilId(id) === 'barberia';
}

function esTaller(id = botId()) {
    const p = perfilId(id);
    return p === 'taller' || p === 'spa' || p === 'clinica';
}

/** Solo Ajustech (bot1) usa tickets. Barbería y el resto no. */
function usaTickets(id = botId()) {
    return perfilId(id) === 'ajustech';
}

function admiteReagendar(id = botId()) {
    return !esBarberia(id);
}

function quiereVerComandosBot(t) {
    const s = normalizar(t);
    if (
        s === 'ayuda' ||
        s === 'help' ||
        s === 'comandos bot' ||
        s === 'comandos barberia' ||
        s === 'menu bot' ||
        s === 'menu comandos'
    ) {
        return true;
    }
    // En barbería / hangar / línea: *comandos* es la lista de ESE dueño, no la de Ajustech.
    return s === 'comandos' && perfilId() !== 'ajustech';
}

function textoComandosBot(id = botId()) {
    const key = perfilId(id);
    if (key === 'barberia') {
        return require('./barber20/functionBarber20').comandosbarberia();
    }
    if (key === 'taller' || key === 'spa' || key === 'clinica') {
        return require('./hangar66/functionHangar66').comandosHangar66();
    }
    return (
        '📋 *Comandos disponibles*\n\n' +
        '• hola / menu\n' +
        '• 1 servicios\n' +
        '• 2 precios\n' +
        '• 3 horario\n' +
        '• 4 contacto\n' +
        '• 5 agendar cita\n' +
        '• 6 cancelar cita\n' +
        '• 7 reagendar cita\n' +
        '• mis citas\n' +
        '• salir'
    );
}

function resolverServicio(t, textoOriginal, id) {
    const s = normalizar(t);
    const lista = perfil(id).serviciosCita || [];
    for (const item of lista) {
        if (s === item.n || s.startsWith(`${item.n}.`) || s.startsWith(`${item.n})`)) {
            return item.nombre;
        }
        if ((item.keys || []).some((k) => s.includes(normalizar(k)))) return item.nombre;
        if (s.includes(normalizar(item.nombre))) return item.nombre;
    }
    const raw = String(textoOriginal || '').trim();
    return raw.length >= 2 ? raw : '';
}

function listarPerfiles() {
    return [
        { bot: 'bot1', perfil: 'ajustech', label: 'Principal / Ajustech' },
        { bot: 'bot2', perfil: 'barberia', label: 'Barbería' },
        { bot: 'bot3', perfil: 'taller', label: 'Hangar66' },
        { bot: 'bot4', perfil: 'linea', label: 'Línea 4' },
        { bot: 'bot5', perfil: 'linea', label: 'Standby 5' },
        { bot: 'bot6', perfil: 'linea', label: 'Standby 6' },
        { bot: 'bot7', perfil: 'linea', label: 'Standby 7' },
        { bot: 'bot8', perfil: 'linea', label: 'Standby 8' }
    ];
}

module.exports = {
    PERFIL_POR_BOT,
    botId,
    perfilId,
    esDemo,
    esBarberia,
    esTaller,
    esSpa: esTaller,
    usaTickets,
    admiteReagendar,
    quiereVerComandosBot,
    textoComandosBot,
    esAfirmacion,
    esNegacion,
    esAfirmacionPaso,
    esNegacionPaso,
    textoSiNo,
    menuPorProducto,
    productoPorOpcion,
    perfil,
    stock,
    textoStock,
    menu,
    respuestas,
    boletin,
    resumen,
    textoProducto,
    buscarProducto,
    esEcoPropio,
    esPreguntaMarca,
    textoOpcionesServicio,
    textoPideServicio,
    resolverServicio,
    listarPerfiles
};
