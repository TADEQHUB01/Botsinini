const { textoDeStock, respuestasComunes } = require('../menu_helpers');

module.exports = function perfilAjustech() {
    const stock = {
        '1': {
            nombre: 'Automatización',
            descripcion: 'Flujos y procesos para tu negocio',
            precio: 3500,
            keys: ['automatizacion', 'automatizar']
        },
        '2': {
            nombre: 'Chatbot',
            descripcion: 'Atención por WhatsApp 24/7',
            precio: 2000,
            keys: ['chatbot']
        },
        '3': {
            nombre: 'Sitio web',
            descripcion: 'Página profesional a la medida',
            precio: 3500,
            keys: ['sitio web', 'pagina web', 'pagina', 'web']
        },
        '4': {
            nombre: 'Plan Inicial Contenido + Ads',
            descripcion:
                'Sesión de fotos/video, edición ligera, 3 posts y configuración básica de Ads (solo primera vez)',
            precio: 4000,
            precioTexto:
                '*$4,000 MXN* promo (primeros 2 meses) · *$5,500 MXN* regular (desde el 3er mes)',
            keys: ['plan inicial', 'contenido', 'ads', 'facebook', 'instagram', 'fotos', 'video', 'publicaciones', 'redes']
        }
    };
    const marca = 'Ajustech';
    return {
        id: 'ajustech',
        marca,
        resumen: 'Sitios web, chatbots, automatizaciones, contenido + ads y citas',
        eco: ['chatbot de ajustech', 'ajustech'],
        preguntaMarca: ['que es ajustech', 'de que se trata', 'a que se dedica', 'que ofrecen', 'quienes son'],
        ctaProducto: '¿Te gustaría agendar una cita para cotizar? Escribe *SI* o *cotizar*.',
        stock,
        serviciosCita: [
            { n: '1', nombre: 'Sitio web', keys: ['sitio web', 'pagina web', 'pagina', 'web'] },
            { n: '2', nombre: 'Chatbot', keys: ['chatbot'] },
            { n: '3', nombre: 'Automatización', keys: ['automatizacion', 'automatizar', 'automat'] },
            { n: '4', nombre: 'Plan Inicial Contenido + Ads', keys: ['plan inicial', 'contenido', 'ads', 'facebook', 'instagram', 'fotos', 'video', 'publicaciones', 'redes'] }
        ],
        pideServicio: 'Escribe el servicio: web, chatbot, automatización o contenido + ads.',
        menu:
            '✨ Hola, soy el chatbot de Ajustech. ¿En qué puedo ayudarte?\n\n' +
            'Escribe el número o la palabra:\n' +
            '1️⃣ 🛠️ Servicios\n' +
            '2️⃣ 💲 Precios\n' +
            '3️⃣ 🕰️ Horario\n' +
            '4️⃣ 📞 Contacto\n' +
            '5️⃣ 📅 Agendar cita\n' +
            '6️⃣ 📅 Cancelar cita\n' +
            '7️⃣ 📅 Reagendar cita\n\n' +
            'Si te equivocaste, escribe *salir* para volver al menú.\n\n' +
            'Si ya eres cliente, escribe *ya soy cliente*.',
        boletin:
            '✨ Aprovecha nuestros precios.\n\n' +
            'Configuración de chatbot: *$2,000 MXN*\n' +
            '(ahora da pena cobrarlo)\n' +
            'Renta mensual: *$600 MXN*\n\n' +
            '📸 *Plan Inicial Contenido + Ads*\n' +
            'Promo: *$4,000 MXN* (primeros 2 meses)\n' +
            'Regular: *$5,500 MXN* (desde el 3er mes)\n\n' +
            'Sitios web se cotizan por separado.\n' +
            'Pide un *asesor* para obtener una cotización.',
        respuestas: {
            ...respuestasComunes(marca),
            descripcion:
                '✨ Ajustech es una empresa de tecnología.\n\n' +
                'Desarrollamos:\n' +
                '• Sitios web\n' +
                '• Chatbots\n' +
                '• Automatizaciones para tu negocio\n' +
                '• Producción de contenido + Ads\n\n' +
                'Dime qué necesitas y te orientamos.',
            servicios:
                '✨ En Ajustech desarrollamos sitios web, chatbots, automatizaciones y contenido + Ads.\n\n' +
                textoDeStock(stock) +
                '\n\n📸 *Plan Inicial – Producción de Contenido + Ads* (solo primera vez)\n' +
                '• Sesión de fotos y video en sitio\n' +
                '• Edición ligera de imágenes y clips\n' +
                '• 3 publicaciones iniciales en redes sociales\n' +
                '• Configuración básica de campañas de Ads (Facebook/Instagram)\n\n' +
                '💵 Promo: *$4,000 MXN* (válido solo durante los primeros 2 meses)\n' +
                '💵 Regular: *$5,500 MXN* (a partir del tercer mes)\n\n' +
                'Dime qué necesitas y te orientamos.',
            cotizacion:
                '✨ ¿Te gustaría agendar una cita para realizar una cotización?\n\n' +
                'Escribe *SI* para agendar o *NO* para continuar en el chat.',
            precios:
                '💰 *Precios de referencia Ajustech*\n\n' +
                '🤖 *Chatbot*\n' +
                '💵 Configuración: *$2000 MXN*\n' +
                '💸 Renta mensual: *$600 MXN*\n' +
                '🔥 ¡No pierdas más clientes!\n\n' +
                '🌐 *Sitio web*\n' +
                '💵 Desde *$3,500 MXN*\n\n' +
                '⚙️ *Automatización*\n' +
                '💵 *$3,500 MXN*\n\n' +
                '📸 *Plan Inicial – Producción de Contenido + Ads*\n' +
                '(solo primera vez)\n' +
                '• Sesión de fotos y video en sitio\n' +
                '• Edición ligera de imágenes y clips\n' +
                '• 3 publicaciones iniciales en redes\n' +
                '• Configuración básica de Ads (Facebook/Instagram)\n' +
                '💵 Promo: *$4,000 MXN* (primeros 2 meses)\n' +
                '💵 Regular: *$5,500 MXN* (desde el 3er mes)\n\n' +
                '📌 El costo final depende del proyecto.\n' +
                'Escribe *cotizar* para agendar una cotización.',
            horario:
                '✨ Nuestro horario de atención es de lunes a viernes, de 9:00 a 18:00 (hora de México).',
            contacto:
                '✨ Puedes escribirnos por este chat o dejar tu nombre y correo. Un asesor de Ajustech te contactará.'
        }
    };
};
