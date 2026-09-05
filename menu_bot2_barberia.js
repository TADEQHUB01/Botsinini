const { textoDeStock, respuestasComunes } = require('./menu_helpers');

module.exports = function perfilBarberia() {
    const stock = {
        '1': {
            nombre: 'Barbería',
            descripcion: 'Corte y arreglo básico',
            precio: 150,
            keys: ['barberia', 'barbería', 'barba', 'perfilado']
        },
        '2': {
            nombre: 'Tintes',
            descripcion: 'Aplicación de tinte y acabado',
            precio: 300,
            keys: ['tinte', 'tintes', 'color']
        },
        '3': {
            nombre: 'Cortes de pelo',
            descripcion: 'Corte de pelo con estilo',
            precio: 220,
            keys: ['corte', 'cabello', 'pelo', 'cortes']
        }
    };
    const marca = 'Barbería';
    return {
        id: 'barberia',
        marca,
        resumen: 'Barbería, tintes, cortes y citas por barbero',
        eco: ['chatbot de barberia', 'chatbot de la barberia', 'barberia demo', 'barber bot1'],
        preguntaMarca: ['que es la barberia', 'que ofrecen', 'quienes son', 'de que se trata'],
        ctaProducto: '¿Quieres agendar una cita para este servicio? Escribe *SI* o *cita*.',
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Barbería', keys: ['barberia', 'barbería', 'barba', 'perfilado'] },
            { n: '2', nombre: 'Tintes', keys: ['tinte', 'tintes', 'color'] },
            { n: '3', nombre: 'Cortes de pelo', keys: ['corte', 'cabello', 'pelo', 'cortes'] }
        ],
        pideServicio: 'Escribe el servicio: barbería, tintes o cortes de pelo.',
        menu:
            '💈✨ Hola, soy el chatbot de la barbería. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 💈 Servicios\n' +
            '2️⃣ ✂️ Precios\n' +
            '3️⃣ 🕰️ Horario\n' +
            '4️⃣ 📞 Contacto\n' +
            '5️⃣ 🪑 Agendar cita\n' +
            '6️⃣ ❌ Cancelar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.\n\n' +
            'También puedes escribir: *barbería*, *tintes*, *cortes de pelo*, *mis citas* o *mis pagos*.',
        boletin:
            '💈 Promociones de la barbería:\n\n' +
            '💈 Barbería: *$150 MXN*\n' +
            '🎨 Tintes: *$300 MXN*\n' +
            '✂️ Cortes de pelo: *$220 MXN*\n\n' +
            'Si requieres ayuda, escribe con quién: *Alex*, *Juan* o *Luis*.',
        respuestas: {
            ...respuestasComunes(marca),
            descripcion:
                '💈 Somos la barbería de demo.\n\n' +
                'Servicios:\n' +
                '• 💈 Barbería\n' +
                '• 🎨 Tintes\n' +
                '• ✂️ Cortes de pelo\n\n' +
                'Escribe *5* para agendar, *mis citas* para revisar tus reservas o *mis pagos* para tus pagos.',
            servicios:
                '💈 Servicios de la barbería:\n\n' +
                textoDeStock(stock) +
                '\n\n¿Cuál te late? Escribe *5* para agendar, *mis citas* para tus reservas o *mis pagos* para tus pagos.',
            cotizacion:
                '🪑 ¿Agendamos tu cita?\n\n' +
                'Escribe *SI* para agendar o *NO* para seguir en el chat.',
            precios:
                '✂️ *Precios barbería*\n\n' +
                '💈 Barbería: *$200 MXN*\n' +
                '🎨 Tintes: *$300 MXN*\n' +
                '✂️ Cortes de pelo: *$220 MXN*\n\n' +
                'Escribe *5* o *cita* para agendar.',
            horario: '💈 Abrimos de lunes a viernes, de 9:00 a 19:00 (hora de México).',
            asesor:
                'Si requieres ayuda, dime con quién quieres hablar:\n' +
                '*Alex*, *Juan* o *Luis*.',
            contacto:
                'Si requieres ayuda, escribe el nombre de quien buscas:\n' +
                '*Alex*, *Juan* o *Luis*.'
        }
    };
};
