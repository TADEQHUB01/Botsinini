const { respuestasComunes } = require('./menu_helpers');

module.exports = function perfilLinea(marca) {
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
};
