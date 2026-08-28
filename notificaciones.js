const { formatearFecha } = require('./indextime');

const NUMERO_ADMIN = '5652395987';

let enviarFn = null;
let destinoAdmin = null;
const idsAdmin = new Set();

function digitos(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function diezDigitos(valor) {
    return digitos(valor).slice(-10);
}

function registrarIdAdmin(id) {
    if (!id) return;
    idsAdmin.add(String(id));
    const diez = diezDigitos(id);
    if (diez.length === 10) idsAdmin.add(diez);
}

function esAdmin(from) {
    const id = String(from || '');
    if (!id) return false;
    if (idsAdmin.has(id)) return true;
    return diezDigitos(id) === diezDigitos(NUMERO_ADMIN);
}

function destino() {
    return destinoAdmin;
}

function candidatosNumero(numero) {
    const diez = diezDigitos(numero);
    return [`521${diez}`, `52${diez}`, diez];
}

async function iniciar({ enviar, client }) {
    enviarFn = enviar;

    const propio = client.info?.wid?._serialized;
    const propioUser = client.info?.wid?.user || '';
    if (propio && diezDigitos(propioUser) === diezDigitos(NUMERO_ADMIN)) {
        destinoAdmin = propio;
    }

    if (!destinoAdmin && typeof client.getNumberId === 'function') {
        for (const n of candidatosNumero(NUMERO_ADMIN)) {
            try {
                const wid = await client.getNumberId(n);
                if (wid?._serialized) {
                    destinoAdmin = wid._serialized;
                    break;
                }
            } catch {
                // probar el siguiente formato
            }
        }
    }

    if (!destinoAdmin) {
        destinoAdmin = `521${diezDigitos(NUMERO_ADMIN)}@c.us`;
    }

    registrarIdAdmin(destinoAdmin);
    registrarIdAdmin(propio);
    registrarIdAdmin(propioUser);
    registrarIdAdmin(`521${diezDigitos(NUMERO_ADMIN)}@c.us`);
    registrarIdAdmin(`52${diezDigitos(NUMERO_ADMIN)}@c.us`);

    console.log('Notificaciones al admin:', destinoAdmin);
}

async function avisar(texto) {
    if (!enviarFn || !destinoAdmin || !texto) return false;
    try {
        const ok = await enviarFn(destinoAdmin, texto);
        if (ok) console.log('Notificación enviada al admin.');
        return ok;
    } catch (err) {
        console.error('No se pudo notificar al admin:', err.message);
        return false;
    }
}

function resumenCita(cita) {
    return (
        `Folio: ${cita.id}\n` +
        `Nombre: ${cita.nombre}\n` +
        `Fecha: ${formatearFecha(cita.fecha)}\n` +
        `Hora: ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}\n` +
        `WhatsApp: ${cita.telefono}`
    );
}

function avisarCita(tipo, cita) {
    if (!cita) return Promise.resolve(false);
    const titulos = {
        nueva: '🔔 Nueva cita agendada',
        reagendada: '🔔 Cita reagendada',
        cancelada: '🔔 Cita cancelada'
    };
    const titulo = titulos[tipo] || '🔔 Actualización de cita';
    return avisar(`${titulo}\n\n${resumenCita(cita)}`);
}

function avisarAsesor({ from, telefono, nombre, descripcion, body, id }) {
    const chat = telefono || from;
    if (esAdmin(chat)) return Promise.resolve(false);
    return avisar(
        '🔔 Solicitud de asesor\n\n' +
            (id ? `Folio: ${id}\n` : '') +
            `Nombre: ${nombre || '—'}\n` +
            `WhatsApp: ${chat}\n` +
            `Qué necesita: ${descripcion || body || '—'}\n\n` +
            'El bot quedó en espera SOLO en ese chat.\n' +
            'Saluda con *hola que tal* para atender tú.\n' +
            'Lo que escribas después no enciende el bot.\n' +
            'Al terminar escribe *quedo al pendiente*.'
    );
}

module.exports = {
    NUMERO_ADMIN,
    iniciar,
    esAdmin,
    registrarIdAdmin,
    destino,
    avisarCita,
    avisarAsesor
};
