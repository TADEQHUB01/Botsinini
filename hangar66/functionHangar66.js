/**
 * bot3 Hangar66.
 * El menú sale con hola, menú o salir. Otro texto no lo vuelve a mandar.
 */
function comandosHangar66() {
    return (
        '📋 *Comandos Hangar66*\n' +
        'Admin: *3339579703*\n\n' +
        '*Agenda*\n' +
        '• *citas* / *agenda*\n' +
        '• *citas semana* / *citas mes*\n' +
        '• *horarios* / *horarios hoy* / *horarios mañana*\n' +
        '• *agregar cita* — alta manual\n' +
        '• *cancelar cita 7*\n' +
        '• *concluidas*\n' +
        '• A la hora de la cita pregunta si *llegó* el cliente (*SI* / *NO*)\n' +
        '• Si *NO* llegó, pregunta si quieres *liberar el espacio*\n\n' +
        '*Atender un chat*\n' +
        '• Si escribes en el chat del cliente, el bot se calla *10 min* solo ahí\n' +
        '• *reactivar* / *activar* / *on* — enciende el bot (si hay varios, todos)\n' +
        '• *botchats* — chats pausados\n' +
        '• *exclusivos* / *exclusivo 3334968514* / *quitar exclusivo*\n\n' +
        '*Cliente*\n' +
        '• *1* Detallado\n' +
        '• *2* Reparacion y pintura\n' +
        '• *4* / *cancelar*\n' +
        '• *5* / *mis citas*\n' +
        '• *agendar*\n' +
        '• *salir*\n\n' +
        'Horario: lun–vie *9:00–19:00* (14:00–15:00 cerrado). Sábado *9:00–13:00*.\n' +
        'Citas: mínimo *1 hora* de anticipación.\n' +
        'El aviso al asesor llega *30 min* después.\n' +
        'Precio: se requiere evaluación previa.\n\n' +
        'Escribe *comandos* para ver esta lista.'
    );
}
function elegirRespuesta(texto, ctx) {
    const t = ctx.normalizar(texto);
    const { esOpcion, MENU, RESPUESTAS } = ctx;

    if (esOpcion(t, 1) || t === 'detallado') {
        return RESPUESTAS.cotizacion;
    }
    if (esOpcion(t, 2) || t === 'reparacion y pintura' || t === 'reparacion') {
        return RESPUESTAS.cotizacion;
    }
    if (pidePrecioOSimilar(t)) {
        return RESPUESTAS.cotizacion;
    }
    if (t.includes('horario') || t.includes('cuando abren') || t.includes('a que hora')) {
        return RESPUESTAS.horario;
    }
    return null;
}

function pidePrecioOSimilar(t) {
    return (
        t.includes('precio') ||
        t.includes('precios') ||
        t.includes('costo') ||
        t.includes('cuanto') ||
        t.includes('cuánto') ||
        t.includes('tarifa') ||
        t.includes('cotizacion') ||
        t.includes('cotizar') ||
        t.includes('evaluacion') ||
        t.includes('presupuesto')
    );
}

function textoMenuHangar() {
    return require('../menus_bot').menu();
}

module.exports = {
    id: 'taller',
    permiteReagendar: true,
    comandosHangar66,
    elegirRespuesta,
    mensajeAyuda: () => textoMenuHangar(),
    barberoAyuda: () => null,
    iniciarAyuda: () => textoMenuHangar(),
    mensajeSinReagendar: '',
    textoNoSatisfecho: () => textoMenuHangar(),
    textoAgendaSoloMisCitas: () => textoMenuHangar(),
    manejarEsperaAyuda: () => ({
        respuesta: textoMenuHangar(),
        seguirEsperando: false
    }),
    iniciarContacto: () => ({ respuesta: textoMenuHangar(), esperar: false }),
    esIntentoCotizar: (texto) => {
        const t = String(texto || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
        return (
            t === '1' ||
            t === '2' ||
            t === 'detallado' ||
            t === 'reparacion y pintura' ||
            t === 'reparacion' ||
            pidePrecioOSimilar(t)
        );
    }
};
