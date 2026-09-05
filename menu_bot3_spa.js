const { textoDeStock, respuestasComunes } = require('./menu_helpers');

module.exports = function perfilSpa() {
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
            'Si te equivocaste, escribe *salir* para volver al menú.\n\n' +
            'También puedes escribir: *mis citas* o *mis pagos*.',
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
                'Escribe el número del servicio, *5* para agendar, *mis citas* o *mis pagos*.',
            servicios:
                '✨ Servicios del spa:\n\n' +
                textoDeStock(stock) +
                '\n\n¿Cuál te late? Escribe el número, *5* para agendar, *mis citas* o *mis pagos*.',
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
};
