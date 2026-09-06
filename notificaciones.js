const { formatearFecha } = require('./indextime');
const credentials = require('./credentials');
const phones = require('./phones');

const NUMERO_ADMIN = credentials.adminNumber();

let enviarFn = null;
let destinoAdmin = null;
const idsAdmin = new Set();

function digitos(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function diezDigitos(valor) {
    return digitos(valor).slice(-10);
}

function numerosAdminConfigurados() {
    const set = new Set();
    const principal = diezDigitos(NUMERO_ADMIN);
    if (principal) set.add(principal);
    for (const p of phones.listPhones()) {
        if (p.admin && p.pairPhone) set.add(diezDigitos(p.pairPhone));
        // la línea misma también cuenta como admin operativo si está marcada admin
        if (p.admin && p.pairPhone) {
            set.add(digitos(p.pairPhone));
        }
    }
    return set;
}

function registrarIdAdmin(id) {
    if (!id) return;
    idsAdmin.add(String(id));
    const diez = diezDigitos(id);
    if (diez.length === 10) idsAdmin.add(diez);
    const all = digitos(id);
    if (all) idsAdmin.add(all);
}

function esAdmin(from) {
    const id = String(from || '');
    if (!id) return false;
    if (idsAdmin.has(id)) return true;
    const diez = diezDigitos(id);
    if (idsAdmin.has(diez)) return true;
    const admins = numerosAdminConfigurados();
    if (diez && admins.has(diez)) return true;
    const full = digitos(id);
    return Boolean(full && admins.has(full));
}

/** Solo el dueño: 5652395987 (credentials.adminNumber). Nadie más ve/prende/apaga bots. */
function esAdminPrincipal(from) {
    const diez = diezDigitos(from);
    return Boolean(diez && diez === diezDigitos(NUMERO_ADMIN));
}

function destino() {
    return destinoAdmin || chatAdmin();
}

function chatAdmin() {
    return `521${diezDigitos(NUMERO_ADMIN)}@c.us`;
}

function candidatosNumero(numero) {
    const diez = diezDigitos(numero);
    return [`521${diez}`, `52${diez}`, diez];
}

async function iniciar({ enviar, client }) {
    enviarFn = enviar;

    for (const p of phones.listPhones()) {
        if (p.admin && p.pairPhone) {
            registrarIdAdmin(p.pairPhone);
            registrarIdAdmin(`521${diezDigitos(p.pairPhone)}@c.us`);
            registrarIdAdmin(`52${diezDigitos(p.pairPhone)}@c.us`);
        }
    }

    const propio = client.info?.wid?._serialized;
    const propioUser = client.info?.wid?.user || '';
    if (propio && esAdmin(propioUser)) {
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
        destinoAdmin = chatAdmin();
    }

    registrarIdAdmin(destinoAdmin);
    registrarIdAdmin(propio);
    registrarIdAdmin(propioUser);
    registrarIdAdmin(chatAdmin());
    registrarIdAdmin(`52${diezDigitos(NUMERO_ADMIN)}@c.us`);

    console.log('Notificaciones al admin:', destinoAdmin, '| chatAdmin:', chatAdmin());
    console.log(
        'Admins configurados:',
        [...numerosAdminConfigurados()].join(', ')
    );
}

async function avisar(texto) {
    if (!enviarFn || !texto) return false;
    const dest = destinoAdmin || chatAdmin();
    try {
        const ok = await enviarFn(dest, texto, { forzar: true });
        if (ok) console.log('Notificación enviada al admin:', dest);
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
        (cita.barbero ? `Barbero: ${cita.barbero}\n` : '') +
        `WhatsApp: ${cita.telefono}`
    );
}

function mensajeCancelacionCliente(cita) {
    return (
        `✨ Tu cita fue *cancelada*.\n\n` +
        `Folio: ${cita.id}\n` +
        `Nombre: ${cita.nombre}\n` +
        `Fecha: ${formatearFecha(cita.fecha)}\n` +
        `Hora: ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}\n` +
        (cita.barbero ? `Barbero: ${cita.barbero}\n\n` : '\n') +
        'Si deseas agendar de nuevo, escribe *agendar* o *5*.'
    );
}

function mensajeNuevaCitaCliente(cita) {
    return (
        `✨ Tu cita fue *agendada*.\n\n` +
        `Folio: ${cita.id}\n` +
        `Nombre: ${cita.nombre}\n` +
        `Fecha: ${formatearFecha(cita.fecha)}\n` +
        `Hora: ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}\n` +
        (cita.barbero ? `Barbero: ${cita.barbero}\n\n` : '\n') +
        'Si necesitas verla después, escribe *mis citas*.'
    );
}

/** Avisa al cliente de la cita (usa telefono / folio / nombre de la cita). */
async function avisarClienteCita(tipo, cita) {
    if (!cita || !enviarFn) return false;
    let dest = String(cita.telefono || '').trim();
    if (!dest || esAdmin(dest)) return false;

    // Asegurar chat id de WhatsApp si solo vienen dígitos
    if (!dest.includes('@')) {
        const d = digitos(dest);
        const diez = d.slice(-10);
        if (diez.length === 10) {
            dest = d.startsWith('52') ? `${d}@c.us` : `521${diez}@c.us`;
        } else {
            return false;
        }
    }

    let texto = null;
    if (tipo === 'cancelada') {
        texto = mensajeCancelacionCliente(cita);
    } else if (tipo === 'nueva') {
        texto = mensajeNuevaCitaCliente(cita);
    } else {
        return false;
    }

    try {
        const ok = await enviarFn(dest, texto);
        if (ok) {
            console.log(
                `Cliente notificado (${tipo}) folio=${cita.id} tel=${dest} nombre=${cita.nombre}`
            );
        }
        return ok;
    } catch (err) {
        console.error('No se pudo notificar al cliente de la cita:', err.message);
        return false;
    }
}

async function avisarCita(tipo, cita, opts = {}) {
    if (!cita) return false;
    const titulos = {
        nueva: '🔔 Nueva cita agendada',
        reagendada: '🔔 Cita reagendada',
        cancelada: '🔔 Cita cancelada'
    };
    const titulo = titulos[tipo] || '🔔 Actualización de cita';
    const okAdmin = await avisar(`${titulo}\n\n${resumenCita(cita)}`);
    // Si el cliente acaba de cancelar en el chat, ya recibió la respuesta del ciclo.
    if ((tipo === 'cancelada' || tipo === 'nueva') && opts.cliente !== false) {
        await avisarClienteCita(tipo, cita);
    }
    return okAdmin;
}

function avisarAsesor({ from, telefono, nombre, descripcion, body, id, barberoSolicitado }) {
    const chat = telefono || from;
    if (esAdmin(chat)) return Promise.resolve(false);
    return avisar(
        '🔔 Solicitud de asesor\n\n' +
            (id ? `Folio: ${id}\n` : '') +
            `Nombre: ${nombre || '—'}\n` +
            `WhatsApp: ${chat}\n` +
            (barberoSolicitado && barberoSolicitado !== 'Un asesor'
                ? `Barbero solicitado: ${barberoSolicitado}\n`
                : '') +
            `Qué necesita: ${descripcion || body || '—'}\n\n` +
            'Si quieres atender tú, escribe *hola que tal* en ESE chat (o escribe cualquier cosa).\n' +
            'Eso apaga el bot SOLO ahí. Los demás chats siguen.\n' +
            'Al terminar: *quedo pendiente de mi parte es todo*\n' +
            'y confirma *SI cierro* (te pregunta número + folio) o *NO solo reactivar*.'
    );
}

function notificarPagoAdmin(pago) {
    if (!pago) return Promise.resolve(false);
    const tel = String(pago.telefono || '').replace(/@c\.us$/i, '');
    return avisar(
        `💰 *Pago registrado*\n\n` +
            `ID: ${pago.id}\n` +
            `Folio: ${pago.folio || '—'}\n` +
            `Nombre: ${pago.nombre || '—'}\n` +
            `Teléfono: ${tel || '—'}\n` +
            `Estado: ${pago.estado || 'registrado'}`
    );
}

module.exports = {
    NUMERO_ADMIN,
    iniciar,
    esAdmin,
    esAdminPrincipal,
    registrarIdAdmin,
    destino,
    chatAdmin,
    avisarCita,
    avisarClienteCita,
    avisarAsesor,
    notificarPagoAdmin,
    avisar
};
