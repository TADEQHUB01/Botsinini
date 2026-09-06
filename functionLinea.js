/**
 * Conversación plantilla bot4–bot8.
 */
function elegirRespuesta(texto, ctx) {
    const t = ctx.normalizar(texto);
    const { esOpcion, conEstadoHorario, MENU, RESPUESTAS, buscarProducto, textoProducto } = ctx;

    if (esOpcion(t, 1) || t.includes('servicio')) return RESPUESTAS.servicios;
    if (t.includes('cotizacion') || t.includes('cotizar')) return RESPUESTAS.cotizacion;
    if (esOpcion(t, 2) || t.includes('precio') || t.includes('costo') || t.includes('cuanto')) {
        return RESPUESTAS.precios;
    }
    if (esOpcion(t, 3) || t.includes('horario') || t.includes('cuando abren') || t.includes('a que hora')) {
        return conEstadoHorario(RESPUESTAS.horario);
    }
    if (esOpcion(t, 4) || t.includes('contacto') || t.includes('asesor')) return RESPUESTAS.asesor;
    const prod = buscarProducto(t);
    if (prod) return textoProducto(prod);
    if (t.includes('hola') || t.includes('menu') || t.includes('buenas') || t === 'hi' || t === 'inicio') {
        return conEstadoHorario(MENU);
    }
    return RESPUESTAS.limitado;
}

function manejarEsperaAyuda({ texto, from, helpers }) {
    if (helpers.esConfirmacionContinuar(texto) || texto.includes('asesor')) {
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

module.exports = {
    id: 'linea',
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
    iniciarContacto: ({ from, asesor }) => ({ respuesta: asesor.iniciar(from), esperar: false }),
    esIntentoCotizar: (texto, { buscarProducto }) => {
        const t = String(texto || '').toLowerCase();
        return t.includes('cotizacion') || t.includes('cotizar') || Boolean(buscarProducto(texto));
    }
};
