const { textoDeStock, respuestasComunes } = require('../menu_helpers');

module.exports = function perfilBarberia() {
    const stock = {
        '1': {
            nombre: 'Barbería',
            descripcion: 'Corte, barba, barba y corte, servicio premium, tinte de barba',
            keys: ['barberia', 'barbería', 'barba', 'corte', 'cabello', 'barber', 'premium']
        },
        '2': {
            nombre: 'Salón',
            descripcion: 'Corte de dama, diseño de color(previo evaluacion), alisado, planchado, maquillaje y peinado',
            keys: ['salon', 'salón', 'dama', 'color', 'alisado', 'planchado', 'maquillaje', 'peinado']
        }
    };
    const marca = 'Barbería';
    return {
        id: 'barberia',
        marca,
        resumen: 'Barbería agenda cita. Salón: Luis Gillen se pondrá en contacto.',
        eco: ['chatbot de barberia', 'chatbot de la barberia', 'barber bot2'],
        preguntaMarca: ['que es la barberia', 'que ofrecen', 'quienes son', 'de que se trata'],
        ctaProducto: 'Elige *1* barbería o *2* salón.',
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Barbería', keys: ['corte', 'barba y corte', 'barba'] },
            { n: '2', nombre: 'Salón', keys: ['salón', 'salon', 'diseño de color', 'corte de dama'] }
        ],
        pideServicio: 'Barbería agenda hora. Salón: Luis Gillen se pondrá en contacto con usted.',
        menu: '💈✨ Hola, un Gusto soy el chatbot de la barbería. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 💈 Barbería\n' +
            '2️⃣ ✂️ Salón\n' +
            '3️⃣ 🕰️ Horario\n' +
            '4️⃣ 📅 Mis Citas\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.\n\n' +
            'También puedes escribir: *barbería*, *salón* o *mis citas*.\n\n' +
            '📍 *Ubicación:* 5271 Av. Sierra de Tapalpa',
        boletin: '💈 Promociones:\n\n' +
            '💈 Barbería: *$150 MXN*\n' +
            '🎨 Salón / color: *$300 MXN*\n' +
            '✂️ Corte de dama: *$220 MXN*\n\n',
        respuestas: {
            ...respuestasComunes(marca),
            limitado: 'Esa opción no está en el menú.\n\n' +
                'Escribe *menú* o el número: *1* barbería, *2* salón, *3* horario, *4* mis citas.',
            descripcion: '💈 Barberia 2.0 Cerro de tapalpa.\n\n' +
                'Dos áreas:\n' +
                '• 💈 Barbería — agenda hora (ya queda, nadie confirma)\n' +
                '• ✂️ Salón — *Luis Gillen* se pondrá en contacto con usted\n\n' +
                'Escribe *1* o *2*.',
            servicios: '💈 Servicios:\n\n' +
                textoDeStock(stock) +
                '\n\n*Barbería*: elige servicio y agenda.\n*Salón*: *Luis Gillen* se pondrá en contacto con usted.',
            cotizacion: '🪑 ¿Quieres agendar?\n\n' +
                'Entra a *barbería*, elige el servicio y responde *SI* o *NO*.',
            horario: '💈 Horario: *11:00 a 20:00* de lunes a viernes. Última cita: *20:00*.\n' +
                'Sábado: última cita *18:30*.\n' +
                'Domingo: última cita *15:00*.\n' +
                'Ricardo descansa *martes*. Hugo descansa *miércoles*.\n' +
                '*Alex* no está disponible.',
            asesor: 'Si requieres ayuda, dime con quién quieres hablar:\n' +
                '*Hugo* o *Ricardo*. *Alex* no está disponible.',
            contacto: 'Si requieres ayuda, escribe el nombre de quien buscas:\n' +
                '*Hugo* o *Ricardo*. *Alex* no está disponible.'
        }
    };
};


