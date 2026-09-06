const { respuestasComunes } = require('../menu_helpers');

/** bot3 Hangar66. Servicios: detallado y reparación. */
module.exports = function perfilHangar66() {
    const marca = 'Hangar66';
    const stock = {
        '1': {
            nombre: 'Detallado',
            descripcion: 'Detallado',
            precioTexto: 'requiere evaluación',
            keys: ['detallado']
        },
        '2': {
            nombre: 'Reparacion y pintura',
            descripcion: 'Reparacion y pintura',
            precioTexto: 'requiere evaluación',
            keys: ['reparacion y pintura']
        }
    };
    const cotizacion =
        'Para conocer el precio se requiere una evaluación previa.\n' +
        'Si desea una cotización, es necesario agendar una cita.\n' +
        'Escriba *SI* para agendar o *NO* para no continuar.';
    return {
        id: 'taller',
        marca,
        resumen: 'Hangar66',
        eco: ['bot 3', 'bot3', 'hangar66', 'hangar 66'],
        preguntaMarca: [],
        ctaProducto: cotizacion,
        menuPorProducto: false,
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Detallado', keys: ['detallado'] },
            { n: '2', nombre: 'Reparacion y pintura', keys: ['reparacion y pintura'] }
        ],
        pideServicio: 'Escribe *1* o *2*.',
        menu:
            `✨🚗 Hola, bienvenido al chatbot de *Hangar66* 🎨🛠️\n\n` +
            'Escribe el número:\n' +
            '1️⃣ Detallado\n' +
            '2️⃣ Reparacion y pintura\n' +
            '4️⃣ Cancelar cita\n' +
            '5️⃣ Mis citas\n\n' +
            'También: *agendar*, *cancelar*, *mis citas*.\n\n' +
            '📍 Ubicación: Hangar66, Av. Patria 3382 D, Rinconada de la Calma, 45086 Zapopan, Jal.\n\n' +
            'Escribe *salir* para volver al menú.',
        cotizacion,
        boletin: '',
        respuestas: {
            ...respuestasComunes(marca),
            cotizacion,
            horario:
                'Horario Hangar66:\n' +
                '• Lunes a viernes: *9:00 a 19:00*\n' +
                '• De *14:00 a 15:00* no se recibe a nadie\n' +
                '• Sábado: *9:00 a 13:00*\n' +
                '• Domingo: cerrado'
        }
    };
};
