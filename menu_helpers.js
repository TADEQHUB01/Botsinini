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

module.exports = {
    textoDeStock,
    respuestasComunes
};
