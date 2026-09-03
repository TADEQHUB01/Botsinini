const db = require('./db');
const notificaciones = require('./notificaciones');
const asesor = require('./datos_solicitud_asesor');
const menusBot = require('./menus_bot');
const {
    fechaHoyISO,
    formatearFecha,
    parsearFecha,
    parsearHora,
    esFinDeSemanaISO,
    esHoraAtencion,
    horasDisponibles,
    esFechaHoraPasada,
    CITAS_RECORDATORIO,
    MINUTOS_ANTICIPACION,
    minutosHastaCita,
    citaEstaCerca
} = require('./indextime');

const { ESTADO_CITAS } = db;


const sesiones = new Map();

// --- Agendar ---
function quiereAgendar(t) {
    if (quiereReagendar(t) || quiereCancelar(t)) return false;
    return (
        t === '5' ||
        t.startsWith('5.') ||
        t.startsWith('5)') ||
        t.startsWith('5 ') ||
        (t.includes('agendar') && !t.includes('reagendar')) ||
        t.includes('reservar') ||
        t === 'cita' ||
        t.includes('nueva cita')
    );
}

// --- Cancelar ---
function quiereCancelar(t) {
    return (
        t === '6' ||
        t.startsWith('6.') ||
        t.startsWith('6)') ||
        t.startsWith('6 ') ||
        t === 'cancelar' ||
        t.includes('cancelar cita')
    );
}

function quiereReagendar(t) {
    return (
        t === '7' ||
        t.startsWith('7.') ||
        t.startsWith('7)') ||
        t.startsWith('7 ') ||
        t.includes('reagendar') ||
        t.includes('reagandar') ||
        t.includes('re agendar') ||
        t.includes('reagendar mi cita') ||
        t.includes('cambiar cita') ||
        t.includes('mover cita')
    );
}

function quiereMisCitas(t) {
    return t.includes('mis citas') || t.includes('mi cita');
}

function quiereAgendaAdmin(t) {
    return t === 'citas' || t === 'agenda';
}

function quiereCitasConcluidas(t) {
    return (
        t === 'concluidas' ||
        t === 'citas concluidas' ||
        t === 'estado citas' ||
        t === 'citas estado' ||
        t.includes('citas concluidas') ||
        t.includes('ver concluidas')
    );
}

function quiereCancelarFolio(t) {
    return t.match(/^cancelar\s+(\d+)$/);
}

/** Admin: cancelar cita 5 | cancelar citas 3 7 | cancelarcitas 1,2 */
function quiereCancelarCitaAdmin(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    if (/^cancelarcitas?\b/.test(s)) return true;
    if (/^(cancelar|cancela)\s+folios?\b/.test(s) && /\d/.test(s)) return true;
    // plural = comando admin (con o sin folio)
    if (/^(cancelar|cancela)\s+(las\s+)?citas\b/.test(s)) return true;
    // singular solo si trae folio (si no, el cliente usa el flujo normal)
    if (/^(cancelar|cancela)\s+(la\s+)?cita\b/.test(s) && /\d/.test(s)) return true;
    return false;
}

function extraerFoliosCitaAdmin(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[,.!:;¿?¡]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    const nums = [...s.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]));
    return [...new Set(nums.filter((n) => Number.isFinite(n) && n >= 1))];
}

function manejarCancelarCitaAdmin(texto) {
    const folios = extraerFoliosCitaAdmin(texto);
    if (!folios.length) {
        return (
            'Indica el folio de la cita.\n' +
            'Ejemplos:\n' +
            '• *cancelar cita 5*\n' +
            '• *cancelar citas 3 7*\n' +
            '• *cancelarcitas 1,2*\n\n' +
            'Escribe *citas* o *agenda* para ver folios.'
        );
    }

    const lineas = [];
    let okN = 0;
    let failN = 0;
    const canceladas = [];

    for (const folio of folios) {
        const r = db.cancelarCitaPorId(folio);
        if (!r.ok) {
            failN += 1;
            if (r.error === 'no_existe') {
                lineas.push(`• Folio ${folio}: no existe`);
            } else if (r.error === 'estado' && r.cita) {
                lineas.push(
                    `• Folio ${folio}: no se puede (estado *${r.cita.estado}*) — ${r.cita.nombre}`
                );
            } else {
                lineas.push(`• Folio ${folio}: no se pudo cancelar`);
            }
            continue;
        }
        okN += 1;
        canceladas.push(r.cita);
        lineas.push(
            `• Folio ${folio}: cancelada ✅ — ${r.cita.nombre}\n` +
                `  ${formatearFecha(r.cita.fecha)} ${r.cita.hora} — ${r.cita.telefono}\n` +
                `  Cliente notificado (folio ${r.cita.id}, ${r.cita.nombre})`
        );
        notificaciones.avisarCita('cancelada', r.cita).catch(() => {});
    }

    const resumen = db.resumenEstados();
    return (
        `📅 Cancelación de citas (admin)\n` +
        `Canceladas ahora: ${okN} | No aplicadas: ${failN}\n` +
        `Agenda: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]}\n\n` +
        lineas.join('\n\n')
    );
}

function tieneSesion(from) {
    return sesiones.has(from);
}

function cerrarSesion(from) {
    return sesiones.delete(from);
}

function enModoCancelar(from) {
    return sesiones.get(from)?.modo === 'cancelar';
}

// Inicia el ciclo de cancelar cita (opción 6).
function iniciarCancelar(from) {
    const lista = db.citasPorTelefono(from);
    if (!lista.length) {
        return 'No tienes citas en la base para cancelar. Escribe *5* para agendar.';
    }
    if (lista.length === 1) {
        sesiones.set(from, {
            paso: 'confirmacion_cancelar',
            modo: 'cancelar',
            citaId: lista[0].id,
            datos: lista[0]
        });
        return (
            `¿Cancelar esta cita en citas.db?\n\n` +
            `Folio ${lista[0].id}\n` +
            resumen(lista[0]) +
            '\n\nEscribe *SI* para cancelar o *NO* para salir.'
        );
    }
    sesiones.set(from, { paso: 'elegir_folio', modo: 'cancelar', datos: {} });
    return textoMisCitas(from) + '\n\nEscribe el folio a cancelar. Ejemplo: 1';
}

function iniciarReagendar(from) {
    const lista = db.citasPorTelefono(from);
    if (!lista.length) {
        return 'No tienes citas para reagendar. Escribe *5* o *agendar* para reservar una.';
    }
    if (lista.length === 1) {
        return empezarReagendar(from, lista[0]);
    }
    sesiones.set(from, { paso: 'elegir_folio', modo: 'reagendar', datos: {} });
    return textoMisCitas(from) + '\n\nEscribe el folio a reagendar. Ejemplo: 1';
}

function empezarReagendar(from, cita) {
    sesiones.set(from, {
        paso: 'fecha',
        modo: 'reagendar',
        citaId: cita.id,
        datos: { nombre: cita.nombre, servicio: cita.servicio }
    });
    return (
        `✨ Reagendar folio ${cita.id} (ahora: ${formatearFecha(cita.fecha)} a las ${cita.hora}).\n\n` +
        '¿Qué día quieres ahora?\n' +
        'Ejemplos: hoy, mañana, 29/08/2026'
    );
}

// Inicia el ciclo de agendar cita (opción 5).
function iniciar(from) {
    sesiones.set(from, { paso: 'nombre', datos: {} });
    return (
        'Vamos a agendar una cita.\n\n' +
        'Dime tu nombre.\n' +
        'Escribe *salir* para volver al menú.'
    );
}

function horasLibres(fecha, exceptId) {
    const ocupadas = new Set(
        db
            .citasPorFecha(fecha)
            .filter((c) => c.id !== exceptId)
            .map((c) => c.hora)
    );
    return horasDisponibles().filter((h) => {
        if (ocupadas.has(h)) return false;
        if (esFechaHoraPasada(fecha, h)) return false;
        return true;
    });
}

function textoMisCitas(from) {
    const citas = db.citasPorTelefono(from);
    if (!citas.length) {
        return 'No tienes citas agendadas. Escribe *5* o *agendar* para reservar una.';
    }
    const lineas = citas.map((c) => {
        const min = minutosHastaCita(c.fecha, c.hora);
        let extra = '';
        if (min === 0) extra = ' — es ahora';
        else if (citaEstaCerca(c.fecha, c.hora)) extra = ` — falta${min === 1 ? '' : 'n'} ${min} min`;
        return `• Folio ${c.id}: ${formatearFecha(c.fecha)} a las ${c.hora} — ${c.nombre} (${c.servicio})${extra}`;
    });
    return (
        'Tus citas agendadas:\n\n' +
        lineas.join('\n') +
        '\n\nEscribe *6* para cancelar o *7* para reagendar.\n' +
        'También: cancelar 1  /  reagendar'
    );
}

function textoAgendaAdmin() {
    const lista = db
        .citasAgendadas()
        .slice()
        .sort((a, b) => Number(a.id) - Number(b.id));
    const bot = db.botIdActual();
    if (!lista.length) {
        return `📅 Agenda vacía en *${bot}* (${db.tablaCitas()}): no hay citas agendadas.`;
    }
    const lineas = lista.map((c) => {
        return (
            `• Folio ${c.id} | ${formatearFecha(c.fecha)} ${c.hora}\n` +
            `  ${c.nombre} — ${c.servicio || '—'}\n` +
            `  ${c.telefono}\n` +
            `  Estado: ${c.estado || ESTADO_CITAS.AGENDADA}`
        );
    });
    const resumen = db.resumenEstados();
    return (
        `📅 Agenda *${bot}* / ${db.tablaCitas()} (${lista.length} cita${lista.length === 1 ? '' : 's'} ${ESTADO_CITAS.AGENDADA})\n` +
        `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}\n\n` +
        lineas.join('\n\n') +
        '\n\nEscribe *concluidas* o *estado citas* para ver las que ya concluyeron.'
    );
}

function textoCitasConcluidas() {
    const lista = db.citasConcluidas();
    const resumen = db.resumenEstados();
    if (!lista.length) {
        return (
            `📅 No hay citas con estado *${ESTADO_CITAS.CONCLUIDA}*.\n` +
            `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
            `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
            `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}`
        );
    }
    const lineas = lista.map((c) => {
        return (
            `• Folio ${c.id} | ${formatearFecha(c.fecha)} ${c.hora}\n` +
            `  ${c.nombre} — ${c.servicio || '—'}\n` +
            `  ${c.telefono}\n` +
            `  Estado: ${ESTADO_CITAS.CONCLUIDA}`
        );
    });
    return (
        `✅ Citas concluidas (${lista.length})\n` +
        `Estados: ${Object.values(ESTADO_CITAS).join(' | ')}\n` +
        `Resumen: agendadas ${resumen[ESTADO_CITAS.AGENDADA]} | ` +
        `concluidas ${resumen[ESTADO_CITAS.CONCLUIDA]} | ` +
        `canceladas ${resumen[ESTADO_CITAS.CANCELADA]}\n\n` +
        lineas.join('\n\n')
    );
}

function resumen(datos) {
    return (
        `Nombre: ${datos.nombre}\n` +
        `Fecha: ${formatearFecha(datos.fecha)}\n` +
        `Hora: ${datos.hora}\n` +
        `Servicio: ${datos.servicio}`
    );
}

function manejar(from, textoOriginal) {
    const sesion = sesiones.get(from);
    if (!sesion) return null;

    const t = String(textoOriginal || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (t.includes('asesor')) {
        sesiones.delete(from);
        return asesor.iniciar(from);
    }

    if (t === 'salir' || t === 'exit' || (t === 'cancelar' && sesion.modo !== 'cancelar')) {
        sesiones.delete(from);
        return null;
    }

    if (t.includes('menu') || t === 'hola' || t.includes('buenas')) {
        sesiones.delete(from);
        return null;
    }

    if (sesion.paso === 'elegir_folio') {
        const id = Number(String(textoOriginal).trim());
        if (!id) {
            return 'Escribe el número de folio. Ejemplo: 1';
        }
        const cita = db.citaPorId(id, from);
        if (!cita) {
            return `No encontré el folio ${id} en citas.db. Escribe *mis citas*.`;
        }
        if (sesion.modo === 'cancelar') {
            sesion.citaId = cita.id;
            sesion.datos = cita;
            sesion.paso = 'confirmacion_cancelar';
            return (
                `¿Cancelar esta cita en citas.db?\n\nFolio ${cita.id}\n` +
                resumen(cita) +
                '\n\nEscribe *SI* para cancelar o *NO* para salir.'
            );
        }
        return empezarReagendar(from, cita);
    }

    if (sesion.paso === 'confirmacion_cancelar') {
        if (menusBot.esAfirmacion(t)) {
            const result = db.cancelarCita(sesion.citaId, from);
            sesiones.delete(from);
            if (!result.ok) {
                return 'No se pudo cancelar. Escribe *mis citas*.';
            }
            console.log(`Cita cancelada en DB folio=${result.cita.id}`);
            notificaciones.avisarCita('cancelada', result.cita);
            return (
                `✨ Cita cancelada en citas.db.\nFolio: ${result.cita.id}\n` +
                `${formatearFecha(result.cita.fecha)} a las ${result.cita.hora}.`
            );
        }
        if (menusBot.esNegacion(t)) {
            sesiones.delete(from);
            return 'No se canceló. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *SI* para cancelar o *NO* para salir.';
    }

    if (sesion.paso === 'nombre') {
        const nombre = String(textoOriginal || '').trim();
        if (nombre.length < 2) {
            return 'Escribe tu nombre completo, por favor.';
        }
        sesion.datos.nombre = nombre;
        sesion.paso = 'fecha';
        return (
            `Gracias, ${nombre}.\n\n` +
            '¿Qué día quieres la cita?\n' +
            'Ejemplos: hoy, mañana, 29/08/2026'
        );
    }

    if (sesion.paso === 'fecha') {
        const fecha = parsearFecha(textoOriginal);
        if (!fecha) {
            return 'No entendí la fecha. Usa hoy, mañana o dd/mm/aaaa. Ejemplo: 29/08/2026';
        }
        if (fecha < fechaHoyISO()) {
            return 'Esa fecha ya pasó. Elige hoy o un día posterior.';
        }
        if (esFinDeSemanaISO(fecha)) {
            return 'Solo agendamos de lunes a viernes. Elige otro día.';
        }
        const exceptId = sesion.modo === 'reagendar' ? sesion.citaId : undefined;
        const libres = horasLibres(fecha, exceptId);
        if (!libres.length) {
            return `No hay horarios libres el ${formatearFecha(fecha)}. Elige otro día.`;
        }
        sesion.datos.fecha = fecha;
        sesion.paso = 'hora';
        return (
            `Día: ${formatearFecha(fecha)}\n\n` +
            'Horarios disponibles:\n' +
            libres.join(', ') +
            `\n\nSe necesita agendar con ${MINUTOS_ANTICIPACION} minutos de anticipación.\n` +
            'Escribe la hora. Ejemplo: 15:00'
        );
    }

    if (sesion.paso === 'hora') {
        const hora = parsearHora(textoOriginal);
        if (!hora) {
            return 'No entendí la hora. Ejemplo: 15:00';
        }
        if (!esHoraAtencion(hora)) {
            return 'La cita debe ser entre 9:00 y 17:00 (cerramos a las 18:00).';
        }
        if (esFechaHoraPasada(sesion.datos.fecha, hora)) {
            const libres = horasLibres(sesion.datos.fecha, sesion.citaId);
            return (
                `Esa hora no está disponible. Hay que agendar con al menos ${MINUTOS_ANTICIPACION} minutos de anticipación.\n` +
                `Disponibles: ${libres.join(', ') || 'ninguno'}`
            );
        }
        if (db.slotOcupado(sesion.datos.fecha, hora, sesion.citaId)) {
            const libres = horasLibres(sesion.datos.fecha, sesion.citaId);
            return (
                `Ese horario ya está ocupado.\nDisponibles: ${libres.join(', ') || 'ninguno'}`
            );
        }
        sesion.datos.hora = hora;
        if (sesion.modo === 'reagendar') {
            sesion.paso = 'confirmacion';
            return (
                'Confirma el reagendado en citas.db:\n\n' +
                `Folio: ${sesion.citaId}\n` +
                resumen(sesion.datos) +
                '\n\nEscribe *SI* para guardar o *NO* para salir.'
            );
        }
        sesion.paso = 'servicio';
        if (menusBot.esDemo()) {
            return (
                '¿Qué servicio necesitas?\n' +
                menusBot.textoOpcionesServicio() +
                '\nO escribe el servicio.'
            );
        }
        return (
            '¿Qué servicio necesitas?\n' +
            '1. Sitio web\n' +
            '2. Chatbot\n' +
            '3. Automatización\n' +
            'O escribe el servicio.'
        );
    }

    if (sesion.paso === 'servicio') {
        let servicio = String(textoOriginal || '').trim();
        if (menusBot.esDemo()) {
            servicio = menusBot.resolverServicio(t, textoOriginal);
            if (!servicio || servicio.length < 2) {
                return menusBot.textoPideServicio();
            }
        } else if (t === '1' || t.includes('sitio web') || t.includes('pagina web') || t.includes('web')) {
            servicio = 'Sitio web';
        } else if (t === '2' || t.includes('chatbot')) {
            servicio = 'Chatbot';
        } else if (t === '3' || t.includes('automat')) {
            servicio = 'Automatización';
        }
        if (servicio.length < 2) {
            return menusBot.esDemo()
                ? menusBot.textoPideServicio()
                : 'Escribe el servicio: web, chatbot o automatización.';
        }
        sesion.datos.servicio = servicio;
        sesion.paso = 'confirmacion';
        return (
            'Confirma tu cita:\n\n' +
            resumen(sesion.datos) +
            '\n\nEscribe *SI* para guardar o *NO* para cancelar.'
        );
    }

    if (sesion.paso === 'confirmacion') {
        if (menusBot.esAfirmacion(t) || t === 'confirmar') {
            if (sesion.modo === 'reagendar') {
                const result = db.reagendarCita(sesion.citaId, from, {
                    fecha: sesion.datos.fecha,
                    hora: sesion.datos.hora
                });
                sesiones.delete(from);
                if (!result.ok) {
                    return result.error === 'ocupado'
                        ? 'Ese horario se ocupó. Escribe *7* para intentar otro.'
                        : 'No se pudo reagendar. Escribe *mis citas*.';
                }
                console.log(`Cita reagendada DB folio=${result.cita.id} dia=${result.cita.fecha} hora=${result.cita.hora}`);
                notificaciones.avisarCita('reagendada', result.cita);
                return (
                    `✨ Cita reagendada en citas.db.\nFolio: ${result.cita.id}\n\n` +
                    resumen(result.cita) +
                    `\n\nTe avisaremos ${CITAS_RECORDATORIO} minutos antes.`
                );
            }
            const result = db.crearCita({
                telefono: from,
                ...sesion.datos
            });
            sesiones.delete(from);
            if (!result.ok) {
                return 'Ese horario se ocupó. Escribe *agendar* para intentar otro.';
            }
            console.log(`Cita guardada folio=${result.cita.id} fecha=${result.cita.fecha} hora=${result.cita.hora}`);
            notificaciones.avisarCita('nueva', result.cita);
            return (
                `✨ Cita agendada.\nFolio: ${result.cita.id}\n\n` +
                resumen(result.cita) +
                `\n\nTe avisaremos ${CITAS_RECORDATORIO} minutos antes.\n` +
                'Para ver tus citas escribe *mis citas*.'
            );
        }
        if (menusBot.esNegacion(t)) {
            sesiones.delete(from);
            return 'No se guardó la cita. Escribe *menú* para ver opciones.';
        }
        return 'Escribe *SI* para guardar o *NO* para cancelar.';
    }

    console.log('ciclo limitado | paso=', sesion.paso, '| texto=', t);
    return mensajeLimitadoCiclo(sesion);
}

function mensajeLimitadoCiclo(sesion) {
    const pistas = {
        nombre: 'Ahora necesito tu nombre.',
        fecha: 'Ahora necesito el día (hoy, mañana o dd/mm/aaaa).',
        hora: 'Ahora necesito la hora. Ejemplo: 15:00',
        servicio: menusBot.esDemo()
            ? menusBot.textoPideServicio()
            : 'Ahora elige el servicio: 1 web, 2 chatbot o 3 automatización.',
        confirmacion: 'Escribe *SI* para guardar o *NO* para salir.',
        elegir_folio: 'Escribe el número de folio. Ejemplo: 1',
        confirmacion_cancelar: 'Escribe *SI* para cancelar o *NO* para salir.'
    };
    const pista = pistas[sesion.paso] || 'Sigue las opciones que te indiqué.';
    return (
        '✨ Este chatbot está limitado en este paso.\n\n' +
        pista +
        '\n\nEscribe *salir* para volver al menú.\n' +
        '¿Gustas hablar con un asesor? Escribe *asesor*.'
    );
}

function cancelarPorFolio(from, t) {
    const m = quiereCancelarFolio(t);
    if (!m) return null;
    const id = Number(m[1]);
    const result = db.cancelarCita(id, from);
    if (!result.ok) {
        return `No encontré una cita tuya con folio ${id}. Escribe *mis citas* para verlas.`;
    }
    notificaciones.avisarCita('cancelada', result.cita);
    return `Cita ${id} cancelada (${formatearFecha(result.cita.fecha)} a las ${result.cita.hora}).`;
}

function mensajeRecordatorio(cita, minutos) {
    const cuando =
        minutos <= 0
            ? 'Es hora de tu cita.'
            : `Tu cita está cerca: faltan ${minutos} minuto${minutos === 1 ? '' : 's'}.`;
    return `✨ ${cuando}\n\nFolio: ${cita.id}\n${resumen(cita)}`;
}

function citasParaRecordar() {
    return db.citasAgendadas()
        .filter((c) => !c.recordatorioEnviado && citaEstaCerca(c.fecha, c.hora))
        .map((c) => ({ cita: c, minutos: minutosHastaCita(c.fecha, c.hora) }));
}

// Tiempo de espera: avisa N minutos antes de la cita.
function iniciarRecordatorios(enviar) {
    const revisar = async () => {
        db.marcarCitasConcluidasTodas();
        const lista = citasParaRecordar();
        for (const { cita, minutos } of lista) {
            const ok = await enviar(cita.telefono, mensajeRecordatorio(cita, minutos));
            if (ok) {
                db.marcarRecordatorio(cita.id);
                console.log(`Recordatorio enviado folio=${cita.id} faltan=${minutos} min`);
            }
        }
    };

    revisar();
    return setInterval(revisar, 30000);
}

module.exports = {
    ESTADO_CITAS,
    quiereAgendar,
    quiereCancelar,
    quiereReagendar,
    quiereMisCitas,
    quiereAgendaAdmin,
    quiereCitasConcluidas,
    quiereCancelarCitaAdmin,
    manejarCancelarCitaAdmin,
    textoAgendaAdmin,
    textoCitasConcluidas,
    tieneSesion,
    cerrarSesion,
    enModoCancelar,
    iniciar,
    iniciarCancelar,
    iniciarReagendar,
    manejar,
    textoMisCitas,
    cancelarPorFolio,
    iniciarRecordatorios
};
