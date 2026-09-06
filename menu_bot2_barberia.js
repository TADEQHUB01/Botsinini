const { textoDeStock, respuestasComunes } = require('./menu_helpers');

module.exports = function perfilBarberia() {
    const stock = {
        '1': {
            nombre: 'Barbería',
            descripcion: 'Corte de cabello ' + 'corte y Barba',
            keys: ['barberia', 'barbería', 'barba', 'corte', 'cabello', 'barber']
        },
        '2': {
            nombre: 'Diseño de color',
            descripcion: 'Aplicación de tinte y acabado',
            keys: ['tinte', 'Diseño de color']
        },
        '3': {
            nombre: 'Evaluación de cabello y asesoramiento',
            descripcion: 'Evaluación de color y asesoría',
            keys: ['Evaluación de color', 'asesoría de color']
        },
        '4': {
            nombre: 'Cortes de cabello de dama',
            descripcion: 'Cortes de pelo para dama',
            keys: ['cortes de pelo', 'corte de pelo',]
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
            { n: '1', nombre: 'Barbería', keys: ['corte', 'barba y corte', 'barba'] },
            { n: '2', nombre: 'Evaluación de color', keys: ['evaluación de color', 'evaluación del cabello'] },
            { n: '3', nombre: 'Cortes de cabello de dama', keys: ['cortes de cabello de dama'] },
            { n: '4', nombre: 'Diseño de color', keys: [ 'diseño de color'] }

        ],
        pideServicio: 'Escribe el servicio: barbería, Servicios de dama.',
        menu:
            '💈✨ Hola, un Gusto soy el chatbot de la barbería. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 💈 Barbería\n' +
            '2️⃣ ✂️ Servicios de Dama\n' +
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
                '💈 Barberia 2.0 Cerro de tapalpa.\n\n' +
                'Servicios:\n' +
                '• 💈 Barbería\n' +
                '• 🎨 Servicios de dama\n' +
                '• ✂️ Cortes de pelo\n\n' +
                'Escribe *5* para agendar, *mis citas* para revisar tus reservas o *mis pagos* para tus pagos.',
            servicios:
                '💈 Servicios de la barbería:\n\n' +
                textoDeStock(stock) +
                '\n\n¿Cuál te late? Escribe *5* para agendar, *mis citas* para tus reservas o *mis pagos* para tus pagos.',
            cotizacion:
                '🪑 ¿Agendamos tu cita?\n\n' +
                'Escribe *SI* para agendar o *NO* para seguir en el chat.',
                
            asesor:
                'Si requieres ayuda, dime con quién quieres hablar:\n' +
                '*Alex*, *Juan* o *Luis*.',
            contacto:
                'Si requieres ayuda, escribe el nombre de quien buscas:\n' +
                '*Alex*, *Juan* o *Luis*'
        }
    };
};
