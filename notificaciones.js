const fs = require('fs');
const path = require('path');
const { formatearFecha } = require('./indextime');
const credentials = require('./credentials');
const phones = require('./phones');
const menusBot = require('./menus_bot');

const AVISOS_RETRASO_PATH = path.join(__dirname, 'data', 'avisos_retraso.json');
const DELAY_ASESOR_MS = 30 * 60 * 1000;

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
    // Solo el dueño de ESTA línea (owner/alta o el número vinculado). No mezclar otros bots.
    const cur = phones.currentFromEnv();
    const owner = diezDigitos(cur.ownerPhone || process.env.WA_BOT_OWNER || '');
    const pair = diezDigitos(cur.pairPhone || '');
    if (owner) set.add(owner);
    if (pair) set.add(pair);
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

/** Admin operativo de ESTA línea (dueño del alta), no Ajustech global. */
function esAdminLinea(from) {
    return esAdmin(from) || phones.esDuenioLineaActual(from);
}

function esEstilistaBarbero(from) {
    const diez = diezDigitos(from);
    if (diez.length !== 10) return false;
    try {
        return require('./db')
            .listarBarberos()
            .some((b) => diezDigitos(b.telefono) === diez);
    } catch {
        return false;
    }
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

    const cur = phones.currentFromEnv();
    const owner = phones.diezDuenioLinea(cur);
    registrarIdAdmin(cur.ownerPhone);
    registrarIdAdmin(cur.pairPhone);
    registrarIdAdmin(process.env.WA_BOT_OWNER);
    for (const jid of phones.jidsDuenioLinea()) registrarIdAdmin(jid);

    const propio = client.info?.wid?._serialized;
    const propioUser = client.info?.wid?.user || '';

    // bot1 = Ajustech. Otras líneas avisan al dueño de ESA línea, no al admin de Ajustech.
    const numeroDestino = cur.id === 'bot1' ? NUMERO_ADMIN : owner || NUMERO_ADMIN;

    if (cur.id === 'bot1' && propio && esAdminPrincipal(propioUser)) {
        destinoAdmin = propio;
    }

    if (!destinoAdmin && typeof client.getNumberId === 'function') {
        for (const n of candidatosNumero(numeroDestino)) {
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
        destinoAdmin =
            cur.id === 'bot1' ? chatAdmin() : `521${diezDigitos(numeroDestino)}@c.us`;
    }

    registrarIdAdmin(destinoAdmin);
    registrarIdAdmin(propio);
    registrarIdAdmin(propioUser);
    registrarIdAdmin(client.info?.wid?.lid);
    registrarIdAdmin(chatAdmin());
    registrarIdAdmin(`52${diezDigitos(NUMERO_ADMIN)}@c.us`);

    reanudarAvisosRetrasados();

    console.log(
        `Dueño de ${cur.id}: ${owner || '—'} | notificaciones: ${destinoAdmin} | Ajustech: ${chatAdmin()}`
    );
    console.log(
        'Admins de esta línea:',
        [...numerosAdminConfigurados()].join(', ')
    );
}

function jidDeTelefono(numero) {
    const diez = diezDigitos(numero);
    if (diez.length !== 10) return '';
    return `521${diez}@c.us`;
}

function telefonoLuis() {
    if (!menusBot.esBarberia()) return '';
    try {
        const { ESTILISTAS } = require('./barber20/logins_barberos');
        return ESTILISTAS.find((e) => e.user === 'luis')?.telefono || '';
    } catch {
        return '';
    }
}

function telefonoBarbero(nombre) {
    if (!nombre) return '';
    try {
        const row = require('./db').horarioBarbero(nombre);
        if (row?.telefono) return row.telefono;
    } catch {
        /* seguir con estilistas */
    }
    try {
        if (!menusBot.esBarberia()) return '';
        const { ESTILISTAS } = require('./barber20/logins_barberos');
        const est = ESTILISTAS.find(
            (e) => String(e.nombre).toLowerCase() === String(nombre).trim().toLowerCase()
        );
        return est?.telefono || '';
    } catch {
        return '';
    }
}

function destinosAvisoCita(cita) {
    const dests = [];
    const seen = new Set();
    const add = (id) => {
        const s = String(id || '').trim();
        if (!s || seen.has(s)) return;
        seen.add(s);
        dests.push(s);
    };
    if (menusBot.esBarberia()) {
        const diezAjustech = diezDigitos(NUMERO_ADMIN);
        const diez = diezDigitos(telefonoBarbero(cita?.barbero));
        if (diez.length === 10 && diez !== diezAjustech) {
            // Hugo y Ricardo: avisos desactivados. Descomentar add y quitar el if para reactivar.
            // add(`521${diez}@c.us`);
            // add(`52${diez}@c.us`);
            if (diez !== '3223487678' && diez !== '6442367197') {
                add(`521${diez}@c.us`);
                add(`52${diez}@c.us`);
            }
        }
        return dests;
    }
    add(destino());
    add(jidDeTelefono(telefonoBarbero(cita?.barbero)));
    return dests;
}

async function avisarA(dest, texto) {
    if (!enviarFn || !dest || !texto) return false;
    try {
        const ok = await enviarFn(dest, texto, { forzar: true });
        if (ok) console.log('Notificación enviada:', dest);
        return ok;
    } catch (err) {
        console.error('No se pudo notificar:', dest, err.message);
        return false;
    }
}

async function avisar(texto) {
    return avisarA(destinoAdmin || chatAdmin(), texto);
}

async function avisarLidLuis(texto) {
    let lid = '';
    try {
        lid = require('./barber20/logins_barberos').lidJidDe('luis');
    } catch {
        lid = '';
    }
    if (lid && (await avisarA(lid, texto))) return true;
    const tel = jidDeTelefono(telefonoLuis());
    if (tel) return avisarA(tel, texto);
    return false;
}

async function avisarStaffCita(cita, texto) {
    const ya = new Set();
    let ok = false;
    for (const dest of destinosAvisoCita(cita)) {
        const diez = diezDigitos(dest);
        if (diez && ya.has(diez)) continue;
        if (await avisarA(dest, texto)) {
            if (diez) ya.add(diez);
            ok = true;
        }
    }
    if (!ok && menusBot.esBarberia()) {
        console.warn(
            `[aviso] No se pudo avisar a ${cita?.barbero || '(sin barbero)'} ` +
                `(tel=${telefonoBarbero(cita?.barbero) || 'vacío'})`
        );
    }
    return ok;
}

function leerAvisosRetraso() {
    try {
        const raw = fs.readFileSync(AVISOS_RETRASO_PATH, 'utf8');
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
    } catch {
        return [];
    }
}

function guardarAvisosRetraso(lista) {
    try {
        fs.mkdirSync(path.dirname(AVISOS_RETRASO_PATH), { recursive: true });
        fs.writeFileSync(AVISOS_RETRASO_PATH, JSON.stringify(lista, null, 2));
    } catch (err) {
        console.error('No se pudieron guardar avisos retrasados:', err.message);
    }
}

function programarAvisoAsesor(texto) {
    if (!texto) return;
    const item = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        texto,
        at: Date.now() + DELAY_ASESOR_MS
    };
    const lista = leerAvisosRetraso();
    lista.push(item);
    guardarAvisosRetraso(lista);
    console.log('[hangar66] aviso asesor en 30 min');
    setTimeout(() => dispararAvisoRetrasado(item.id), DELAY_ASESOR_MS);
}

function dispararAvisoRetrasado(id) {
    const lista = leerAvisosRetraso();
    const item = lista.find((x) => x.id === id);
    if (!item) return;
    guardarAvisosRetraso(lista.filter((x) => x.id !== id));
    avisar(item.texto).catch(() => {});
}

function reanudarAvisosRetrasados() {
    const ahora = Date.now();
    for (const item of leerAvisosRetraso()) {
        const wait = Math.max(0, item.at - ahora);
        setTimeout(() => dispararAvisoRetrasado(item.id), wait);
    }
}

function retrasarAvisoAsesor() {
    return menusBot.esTaller();
}

function resumenCita(cita) {
    if (menusBot.esTaller()) {
        return (
            `Folio: ${cita.id}\n` +
            `Nombre: ${cita.nombre}\n` +
            `Servicio: ${cita.servicio || '—'}\n` +
            `Fecha: ${formatearFecha(cita.fecha)}\n` +
            `Hora: ${cita.hora}\n` +
            `WhatsApp: ${cita.telefono}`
        );
    }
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
        (menusBot.esBarberia()
            ? 'Si deseas agendar de nuevo, entra a *barbería* y elige un servicio.'
            : menusBot.esTaller()
              ? 'Si deseas agendar de nuevo, escribe *agendar* o *3*.'
              : 'Si deseas agendar de nuevo, escribe *agendar* o *5*.')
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

function mensajeCitaConfirmadaCliente(cita) {
    return (
        `✅ Tu cita fue *confirmada*.\n\n` +
        `Folio: ${cita.id}\n` +
        `Nombre: ${cita.nombre}\n` +
        `Fecha: ${formatearFecha(cita.fecha)}\n` +
        `Hora: ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}\n` +
        (cita.barbero ? `Estilista: ${cita.barbero}\n\n` : '\n') +
        'Te avisaremos antes de tu hora. Escribe *mis citas* para verla.'
    );
}

function mensajeCitaRechazadaCliente(cita) {
    return (
        `❌ No se pudo confirmar tu cita.\n\n` +
        `Folio: ${cita.id}\n` +
        `Fecha: ${formatearFecha(cita.fecha)} ${cita.hora}\n` +
        `Servicio: ${cita.servicio || '—'}\n\n` +
        'El estilista no la aceptó. Entra a *barbería* y elige un servicio para pedir otro horario.'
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
    } else if (tipo === 'confirmada') {
        texto = mensajeCitaConfirmadaCliente(cita);
    } else if (tipo === 'rechazada') {
        texto = mensajeCitaRechazadaCliente(cita);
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
        pendiente: '📩 Nueva solicitud de cita (pendiente)',
        confirmada: '✅ Cita confirmada',
        rechazada: '❌ Solicitud rechazada',
        reagendada: '🔔 Cita reagendada',
        cancelada: '🔔 Cita cancelada'
    };
    const titulo = titulos[tipo] || '🔔 Actualización de cita';
    const extra =
        tipo === 'pendiente'
            ? `\n\nRevisa: *10* o *pendientes*\nConfirmar: *2 ${cita.id}* o *confirmar ${cita.id}*\nRechazar: *3 ${cita.id}*`
            : '';
    const textoAdmin = `${titulo}\n\n${resumenCita(cita)}${extra}`;
    const esAlta = tipo === 'nueva' || tipo === 'pendiente' || tipo === 'agendada';
    let okAdmin = true;
    if (retrasarAvisoAsesor() && esAlta && !opts.inmediato) {
        programarAvisoAsesor(textoAdmin);
    } else {
        okAdmin = await avisarStaffCita(cita, textoAdmin);
    }
    const avisarCliente =
        tipo === 'cancelada' ||
        tipo === 'nueva' ||
        tipo === 'confirmada' ||
        tipo === 'rechazada';
    if (avisarCliente && opts.cliente !== false) {
        await avisarClienteCita(tipo, cita);
    }
    return okAdmin;
}

function avisarAsesor({ from, telefono, nombre, descripcion, body, id, barberoSolicitado }) {
    const chat = telefono || from;
    if (esAdmin(chat)) return Promise.resolve(false);
    const texto =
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
        (menusBot.usaTickets()
            ? 'Al terminar: *quedo pendiente de mi parte es todo*\n' +
              'y confirma *SI cierro* (te pregunta número + folio) o *NO solo reactivar*.'
            : 'Al terminar: *NO solo reactivar* para encender el bot otra vez, o *seguir* si sigues en el chat.');
    if (retrasarAvisoAsesor()) {
        programarAvisoAsesor(texto);
        return Promise.resolve(true);
    }
    return avisar(texto);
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
    esAdminLinea,
    esAdminPrincipal,
    esEstilistaBarbero,
    registrarIdAdmin,
    destino,
    chatAdmin,
    avisarCita,
    avisarClienteCita,
    avisarAsesor,
    notificarPagoAdmin,
    avisar,
    avisarLidLuis,
    avisarStaffCita,
    destinosAvisoCita
};
