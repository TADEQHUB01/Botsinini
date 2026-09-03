/**
 * Menú, respuestas y stock por línea.
 * bot1 = Ajustech | bot2 = Demo Barbería | bot3 = Demo Spa | bot4 = plantilla
 */
const phones = require('./phones');

const PERFIL_POR_BOT = Object.freeze({
    bot1: 'ajustech',
    bot2: 'barberia',
    bot3: 'spa',
    bot4: 'linea'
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

/** Solo bot2/bot3 (barbería/spa). bot1 Ajustech nunca entra aquí. */
function esDemo(id = botId()) {
    if (id === 'bot1') return false;
    const p = perfilId(id);
    return id === 'bot2' || id === 'bot3' || phones.esPerfilDemo(p);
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
        .map((p) => `• ${p.nombre}: ${p.descripcion} — $${p.precio}`)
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
    const stock = {
        '1': {
            nombre: 'Automatización',
            descripcion: 'Flujos y procesos para tu negocio',
            precio: 3500,
            keys: ['automatizacion', 'automatizar']
        },
        '2': {
            nombre: 'Chatbot',
            descripcion: 'Atención por WhatsApp 24/7',
            precio: 2000,
            keys: ['chatbot']
        },
        '3': {
            nombre: 'Sitio web',
            descripcion: 'Página profesional a la medida',
            precio: 3500,
            keys: ['sitio web', 'pagina web', 'pagina', 'web']
        }
    };
    const marca = 'Ajustech';
    return {
        id: 'ajustech',
        marca,
        resumen: 'Sitios web, chatbots, automatizaciones y citas',
        eco: ['chatbot de ajustech', 'ajustech'],
        preguntaMarca: ['que es ajustech', 'de que se trata', 'a que se dedica', 'que ofrecen', 'quienes son'],
        ctaProducto: '¿Te gustaría agendar una cita para cotizar? Escribe *SI* o *cotizar*.',
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Sitio web', keys: ['sitio web', 'pagina web', 'pagina', 'web'] },
            { n: '2', nombre: 'Chatbot', keys: ['chatbot'] },
            { n: '3', nombre: 'Automatización', keys: ['automatizacion', 'automatizar', 'automat'] }
        ],
        pideServicio: 'Escribe el servicio: web, chatbot o automatización.',
        menu:
            '✨ Hola, soy el chatbot de Ajustech. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 🛠️ Servicios\n' +
            '2️⃣ 💲 Precios\n' +
            '3️⃣ 🕰️ Horario\n' +
            '4️⃣ 📞 Contacto\n' +
            '5️⃣ 📅 Agendar cita\n' +
            '6️⃣ 📅 Cancelar cita\n' +
            '7️⃣ 📅 Reagendar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.\n\n' +
            'Si ya eres cliente, escribe *ya soy cliente*.',
        boletin:
            '✨ Aprovecha nuestros precios.\n\n' +
            'Configuración de chatbot: *$2,000 MXN*\n' +
            '(ahora da pena cobrarlo)\n' +
            'Renta mensual: *$600 MXN*\n\n' +
            'Sitios web se cotizan por separado.\n' +
            'Pide un *asesor* para obtener una cotización.',
        respuestas: {
            ...respuestasComunes(marca),
            descripcion:
                '✨ Ajustech es una empresa de tecnología.\n\n' +
                'Desarrollamos:\n' +
                '• Sitios web\n' +
                '• Chatbots\n' +
                '• Automatizaciones para tu negocio\n\n' +
                'Dime qué necesitas y te orientamos.',
            servicios:
                '✨ En Ajustech desarrollamos sitios web, chatbots y automatizaciones.\n\n' +
                textoDeStock(stock) +
                '\n\nDime qué necesitas y te orientamos.',
            cotizacion:
                '✨ ¿Te gustaría agendar una cita para realizar una cotización?\n\n' +
                'Escribe *SI* para agendar o *NO* para continuar en el chat.',
            precios:
                '💰 *Precios de referencia Ajustech*\n\n' +
                '🤖 *Chatbot*\n' +
                '💵 Configuración: *$2000 MXN*\n' +
                '💸 Renta mensual: *$600 MXN*\n' +
                '🔥 ¡No pierdas más clientes!\n\n' +
                '🌐 *Sitio web*\n' +
                '💵 Desde *$3,500 MXN*\n\n' +
                '⚙️ *Automatización*\n' +
                '💵 *$3,500 MXN*\n\n' +
                '📌 El costo final depende del proyecto.\n' +
                'Escribe *cotizar* para agendar una cotización.',
            horario:
                '✨ Nuestro horario de atención es de lunes a viernes, de 9:00 a 18:00 (hora de México).',
            contacto:
                '✨ Puedes escribirnos por este chat o dejar tu nombre y correo. Un asesor de Ajustech te contactará.'
        }
    };
}

function perfilBarberia() {
    const stock = {
        '1': {
            nombre: 'Corte de cabello',
            descripcion: 'Estilo clásico o moderno',
            precio: 200,
            keys: ['corte', 'cabello', 'pelo']
        },
        '2': {
            nombre: 'Arreglo de barba',
            descripcion: 'Perfilado y cuidado',
            precio: 150,
            keys: ['barba', 'perfilado']
        },
        '3': {
            nombre: 'Afeitado clásico',
            descripcion: 'Con toalla caliente',
            precio: 150,
            keys: ['afeitado', 'rasurar', 'rasurado']
        }
    };
    const marca = 'Barbería';
    return {
        id: 'barberia',
        marca,
        resumen: 'Cortes, barba, afeitado y citas',
        eco: ['chatbot de barberia', 'chatbot de la barberia', 'barberia demo'],
        preguntaMarca: ['que es la barberia', 'que ofrecen', 'quienes son', 'de que se trata'],
        ctaProducto: '¿Quieres agendar una cita para este servicio? Escribe *SI* o *cita*.',
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Corte de cabello', keys: ['corte', 'cabello', 'pelo'] },
            { n: '2', nombre: 'Arreglo de barba', keys: ['barba', 'perfilado'] },
            { n: '3', nombre: 'Afeitado clásico', keys: ['afeitado', 'rasurar'] }
        ],
        pideServicio: 'Escribe el servicio: corte, barba o afeitado.',
        menu:
            '✨ Hola, soy el chatbot de la barbería. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 💈 Servicios\n' +
            '2️⃣ 💲 Precios\n' +
            '3️⃣ 🕰️ Horario\n' +
            '4️⃣ 📞 Contacto\n' +
            '5️⃣ 📅 Agendar cita\n' +
            '6️⃣ 📅 Cancelar cita\n' +
            '7️⃣ 📅 Reagendar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.',
        boletin:
            '💈 Promociones de la barbería:\n\n' +
            '✂️ Corte + Barba: *$250 MXN*\n' +
            '🪒 Afeitado clásico: *$150 MXN*\n' +
            '💇 Corte caballero: *$200 MXN*\n\n' +
            'Pregunta por paquetes o solicita un *asesor*.',
        respuestas: {
            ...respuestasComunes(marca),
            descripcion:
                '✨ Somos la barbería demo de Ajustech.\n\n' +
                'Servicios:\n' +
                '• Corte de cabello\n' +
                '• Arreglo de barba\n' +
                '• Afeitado clásico\n\n' +
                'Escribe *5* para agendar o el número del servicio.',
            servicios: '✨ Servicios de la barbería:\n\n' + textoDeStock(stock) + '\n\n¿Cuál te late? Escribe *5* para agendar.',
            cotizacion:
                '✨ ¿Agendamos tu cita?\n\n' +
                'Escribe *SI* para agendar o *NO* para seguir en el chat.',
            precios:
                '💰 *Precios barbería*\n\n' +
                '✂️ Corte de cabello: *$200 MXN*\n' +
                '🧔 Arreglo de barba: *$150 MXN*\n' +
                '🪒 Afeitado clásico: *$150 MXN*\n' +
                '🔥 Corte + barba: *$250 MXN*\n\n' +
                'Escribe *5* o *cita* para agendar.',
            horario: '✨ Abrimos lunes a sábado, de 10:00 a 20:00 (hora de México). Domingo cerrado.'
        }
    };
}

function perfilSpa() {
    const stock = {
        '1': {
            nombre: 'Manicure',
            descripcion: 'Cuidado y esmaltado de uñas',
            precio: 200,
            keys: ['manicure', 'unas', 'uñas', 'esmalte']
        },
        '2': {
            nombre: 'Pedicure',
            descripcion: 'Relajación y estética de pies',
            precio: 250,
            keys: ['pedicure', 'pies']
        },
        '3': {
            nombre: 'Facial',
            descripcion: 'Limpieza y relajación facial',
            precio: 350,
            keys: ['facial', 'cara', 'rostro']
        },
        '4': {
            nombre: 'Masaje',
            descripcion: 'Relajante o descontracturante',
            precio: 500,
            keys: ['masaje', 'relajante', 'descontracturante']
        }
    };
    const marca = 'Spa & Estética';
    return {
        id: 'spa',
        marca,
        resumen: 'Manicure, pedicure, facial, masaje y citas',
        eco: ['chatbot del spa', 'chatbot de spa', 'spa demo', 'estetica'],
        preguntaMarca: ['que es el spa', 'que ofrecen', 'quienes son', 'de que se trata'],
        ctaProducto: '¿Quieres agendar una cita para este servicio? Escribe *SI* o *cita*.',
        menuPorProducto: true,
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Manicure', keys: ['manicure', 'unas'] },
            { n: '2', nombre: 'Pedicure', keys: ['pedicure'] },
            { n: '3', nombre: 'Facial', keys: ['facial'] },
            { n: '4', nombre: 'Masaje', keys: ['masaje'] }
        ],
        pideServicio: 'Escribe el servicio: manicure, pedicure, facial o masaje.',
        menu:
            '✨ Hola, soy el chatbot del Spa & Estética. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 💅 Manicure\n' +
            '2️⃣ 🦶 Pedicure\n' +
            '3️⃣ 🌸 Facial\n' +
            '4️⃣ 💆 Masaje\n' +
            '5️⃣ 📅 Agendar cita\n' +
            '6️⃣ ❌ Cancelar cita\n' +
            '7️⃣ 🔄 Reagendar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.',
        boletin:
            '💅✨ Promociones del spa:\n\n' +
            '💅 Manicure + Pedicure: *$400 MXN*\n' +
            '🌸 Facial relajante: *$350 MXN*\n' +
            '💆 Masaje descontracturante: *$500 MXN*\n\n' +
            'Pregunta por paquetes especiales o solicita un *asesor*.',
        respuestas: {
            ...respuestasComunes(marca),
            descripcion:
                '✨ Somos el spa demo de Ajustech.\n\n' +
                'Servicios:\n' +
                '• Manicure\n' +
                '• Pedicure\n' +
                '• Facial\n' +
                '• Masaje\n\n' +
                'Escribe el número del servicio o *5* para agendar.',
            servicios: '✨ Servicios del spa:\n\n' + textoDeStock(stock) + '\n\n¿Cuál te late? Escribe el número o *5* para agendar.',
            cotizacion:
                '✨ ¿Agendamos tu cita?\n\n' +
                'Escribe *SI* para agendar o *NO* para seguir en el chat.',
            precios:
                '💰 *Precios spa*\n\n' +
                '💅 Manicure: *$200 MXN*\n' +
                '🦶 Pedicure: *$250 MXN*\n' +
                '🌸 Facial: *$350 MXN*\n' +
                '💆 Masaje: *$500 MXN*\n' +
                '🔥 Manicure + pedicure: *$400 MXN*\n\n' +
                'Escribe *5* o *cita* para agendar.',
            horario: '✨ Abrimos lunes a sábado, de 10:00 a 20:00 (hora de México). Domingo cerrado.'
        }
    };
}

function perfilLinea(id) {
    const marca = labelDe(id);
    const stock = {
        '1': {
            nombre: 'Servicio 1',
            descripcion: 'Opción principal',
            precio: 0,
            keys: ['servicio 1']
        }
    };
    return {
        id: 'linea',
        marca,
        resumen: `Plantilla ${marca}`,
        eco: [String(marca).toLowerCase()],
        preguntaMarca: ['que ofrecen', 'quienes son'],
        ctaProducto: '¿Agendamos? Escribe *SI* o *cita*.',
        stock,
        serviciosCita: [{ n: '1', nombre: 'Servicio general', keys: ['servicio'] }],
        pideServicio: 'Escribe el servicio que necesitas.',
        menu:
            `✨ Hola, soy el chatbot de ${marca}. ¿En qué puedo ayudarte?\n\n` +
            'Escribe el número o la palabra:\n' +
            '1️⃣ Servicios\n' +
            '2️⃣ Precios\n' +
            '3️⃣ Horario\n' +
            '4️⃣ Contacto\n' +
            '5️⃣ Agendar cita\n' +
            '6️⃣ Cancelar cita\n' +
            '7️⃣ Reagendar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.',
        boletin: `✨ Aviso de ${marca}. Pide un *asesor* o escribe *5* para agendar.`,
        respuestas: {
            ...respuestasComunes(marca),
            descripcion: `✨ Chatbot de ${marca}. Escribe *menú* para ver opciones.`,
            servicios: `✨ Servicios de ${marca}. Escribe *5* para agendar.`,
            cotizacion: '✨ ¿Agendamos? Escribe *SI* o *NO*.',
            precios: `✨ Precios de ${marca}: pide un asesor o agenda con *5*.`,
            horario: '✨ Horario: lunes a viernes, 9:00 a 18:00 (hora de México).'
        }
    };
}

const FABRICAS = {
    ajustech: perfilAjustech,
    barberia: perfilBarberia,
    spa: perfilSpa,
    clinica: perfilSpa,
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
    return `✨ ${p.nombre}\n${p.descripcion}\nPrecio: $${p.precio}\n\n${cta}`;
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
        { bot: 'bot1', perfil: 'ajustech', label: 'Principal / Ajustech', demo: false },
        { bot: 'bot2', perfil: 'barberia', label: 'Demo Barbería', demo: true },
        { bot: 'bot3', perfil: 'spa', label: 'Demo Spa', demo: true },
        { bot: 'bot4', perfil: 'linea', label: 'Línea 4', demo: false }
    ];
}

module.exports = {
    PERFIL_POR_BOT,
    botId,
    perfilId,
    esDemo,
    esAfirmacion,
    esNegacion,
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
