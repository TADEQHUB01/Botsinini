/**
 * Conversación de bot1 / Ajustech (admin).
 * No mezclar con barbería.
 */
function elegirRespuesta(texto, ctx) {
    const t = ctx.normalizar(texto);
    const { esOpcion, conEstadoHorario, MENU, RESPUESTAS, buscarProducto, textoProducto } = ctx;

    if (esOpcion(t, 1) || t.includes('servicio')) {
        console.log('if -> ajustech servicios');
        return RESPUESTAS.servicios;
    }
    if (t.includes('cotizacion') || t.includes('cotizar')) {
        console.log('if -> ajustech cotizacion');
        return RESPUESTAS.cotizacion;
    }
    if (esOpcion(t, 2) || t.includes('precio') || t.includes('costo') || t.includes('cuanto')) {
        console.log('if -> ajustech precios');
        return RESPUESTAS.precios;
    }
    if (
        esOpcion(t, 3) ||
        t.includes('horario') ||
        t.includes('cuando abren') ||
        t.includes('a que hora')
    ) {
        console.log('if -> ajustech horario');
        return conEstadoHorario(RESPUESTAS.horario);
    }
    if (esOpcion(t, 4) || t.includes('contacto') || t.includes('correo') || t.includes('asesor')) {
        console.log('if -> ajustech asesor/contacto');
        return RESPUESTAS.asesor;
    }
    if (
        t.includes('sitio web') ||
        t.includes('pagina web') ||
        t.includes('chatbot') ||
        t.includes('automatizacion') ||
        t.includes('contenido') ||
        t.includes('plan inicial') ||
        (t.includes('ads') &&
            (t.includes('facebook') || t.includes('instagram') || t.includes('contenido') || t.includes('plan')))
    ) {
        const prod = buscarProducto(t);
        console.log('if -> ajustech producto', prod && prod.nombre);
        return prod ? textoProducto(prod) : RESPUESTAS.servicios;
    }
    if (
        t.includes('que ofrecen') ||
        t.includes('quienes son') ||
        t.includes('quien eres') ||
        t.includes('que es ajustech') ||
        t.includes('de que se trata') ||
        t.includes('a que se dedica')
    ) {
        console.log('if -> ajustech descripcion');
        return RESPUESTAS.descripcion;
    }
    if (t.includes('hola') || t.includes('menu') || t.includes('buenas') || t === 'hi' || t === 'inicio') {
        console.log('if -> ajustech menu');
        return conEstadoHorario(MENU);
    }
    console.log('if -> ajustech limitado');
    return RESPUESTAS.limitado;
}

function manejarEsperaAyuda({ texto, from, helpers }) {
    if (helpers.esConfirmacionContinuar(texto) || texto.includes('asesor')) {
        console.log('if -> asesor ajustech');
        return { respuesta: helpers.asesor.iniciar(from), seguirEsperando: false };
    }
    if (helpers.esSaludoInicio(texto) || texto === 'menu') {
        return { respuesta: helpers.textoMenu(), seguirEsperando: false };
    }
    if (helpers.esNegacion(texto)) {
        return {
            respuesta: 'De acuerdo. Escribe *menú* para ver las opciones, o *SI* para un asesor.',
            seguirEsperando: false
        };
    }
    return null;
}

function iniciarContacto({ from, asesor }) {
    return { respuesta: asesor.iniciar(from), esperar: false };
}

function esIntentoCotizar(texto) {
    const t = String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    return (
        t.includes('cotizacion') ||
        t.includes('cotizar') ||
        t.includes('sitio web') ||
        t.includes('pagina') ||
        t.includes('pagina web') ||
        t.includes('chatbot') ||
        t.includes('automatizacion') ||
        t.includes('automatizar') ||
        t.includes('contenido') ||
        t.includes('plan inicial') ||
        t.includes('ads')
    );
}

module.exports = {
    id: 'ajustech',
    permiteReagendar: true,
    elegirRespuesta,
    mensajeAyuda: () => '¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.',
    barberoAyuda: () => null,
    iniciarAyuda: (from, _nombre, asesor) => asesor.iniciar(from),
    mensajeSinReagendar: 'Escribe *7* o *reagendar* para mover tu cita.',
    textoNoSatisfecho: () =>
        '✨ Lamentamos no haberte ayudado del todo.\n\n¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.',
    textoAgendaSoloMisCitas: () =>
        'Escribe *mis citas* para ver tus citas.\n\n¿Gustas hablar con un asesor?\nEscribe *SI* o *NO*.',
    manejarEsperaAyuda,
    iniciarContacto,
    esIntentoCotizar
};
