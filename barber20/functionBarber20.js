/**
 * Conversación de bot2 / Barbería 2.0.
 * No mezclar con Ajustech ni con admin.
 */
const menusBot = require('../menus_bot');


const SERVICIOS_BARBER_POR_NUMERO = Object.freeze({
    '1': 'Corte',
    '2': 'Barba',
    '3': 'Barba y corte',
    '4': 'Servicio premium',
    '5': 'Tinte de barba',
    '6': 'Corte + barba y tinte'
});

function parsearServicioBarberNumero(texto) {
    const n = opcionMenuNumero(texto);
    return n && SERVICIOS_BARBER_POR_NUMERO[n] ? SERVICIOS_BARBER_POR_NUMERO[n] : null;
}

function textoListaServiciosBarber({ incluirAdmin, duraciones } = {}) {
    const items = [
        { n: '1', nombre: 'Corte', min: 20 },
        { n: '2', nombre: 'Barba', min: 20 },
        { n: '3', nombre: 'Barba y corte', min: 40 },
        { n: '4', nombre: 'Servicio premium', min: 80 },
        { n: '5', nombre: 'Tinte de barba', min: 40 }
    ];
    if (incluirAdmin) items.push({ n: '6', nombre: 'Corte + barba y tinte', min: 40 });
    return items
        .map((s) => (duraciones ? `${s.n}. ${s.nombre} — *${s.min} min*` : `${s.n}. ${s.nombre}`))
        .join('\n');
}

function comandosBarberos() {
    return (
        '📋 *Comandos Barbería*\n\n' +
        '*Cliente*\n' +
        '• *hola* / *menú*\n' +
        '• *1* / *barbería* — elige servicio y te pregunta si agendar (*SI* / *NO*)\n' +
        '   1️⃣ Corte (20)\n' +
        '   2️⃣ Barba (20)\n' +
        '   3️⃣ Barba y corte (40)\n' +
        '   4️⃣ Servicio premium (80)\n' +
        '   5️⃣ Tinte de barba (40)\n\n' +
        '• *3* / *horario*\n' +
        '• *mis citas*\n' +
        '• *cancelar* / *cancelar 12*\n' +
        '• *salir* — vuelve al menú\n\n' +
        '*Estilista*\n' +
        '• *login hugo* / *login ricardo* — sus citas, chance, horarios\n' +
        '• *login alex* — admin: agenda a mano (*7* / *agregar cita*)\n' +
        '• *1* mis citas  ·  *4* cancelar folio  ·  *5* chance\n' +
        '• *6* disponibilidad  ·  *8* horarios  ·  *9* agenda\n' +
        '• *11* pausa comida  ·  *12* fin comida  ·  *13* resumen  ·  *14* logout\n' +
        '• El barbero *no confirma*: el cliente agenda y ya quedó\n\n' +
        '🕒 *Turnos*\n' +
        '• Hugo descansa *miércoles*\n' +
        '• Ricardo descansa *martes*\n' +
        '• *Alex* no está disponible para citas\n' +
        '• Horario: lunes a viernes última cita *20:00*. Sábado última cita *18:30*. Domingo última cita *15:00*\n\n' +
        '❌ Aquí no hay *reagendar*.'
    );
}

function comandosbarberia() {
    return comandosBarberos();
}




function normalizarLocal(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

const DURACIONES_CHANCE = Object.freeze({
    corte: 20,
    barba: 20,
    'barba y corte': 40,
    'tinte de barba': 40,
    'servicio premium': 80
});

function claveChance(barbero) {
    return normalizarLocal(barbero);
}

function duracionChance(servicio) {
    const key = normalizarLocal(servicio);
    if (key.includes('premium')) return DURACIONES_CHANCE['servicio premium'];
    if (key.includes('barba') && key.includes('tinte')) return DURACIONES_CHANCE['tinte de barba'];
    if (key.includes('barba') && key.includes('corte')) return DURACIONES_CHANCE['barba y corte'];
    if (key.includes('barba')) return DURACIONES_CHANCE.barba;
    if (key.includes('corte')) return DURACIONES_CHANCE.corte;
    return 0;
}

function resolverServicioChance(servicio) {
    const key = normalizarLocal(servicio);
    if (!key) return null;
    if (key.includes('premium')) return { nombre: 'Servicio premium', minutos: 80 };
    if (key.includes('tinte')) return { nombre: 'Tinte de barba', minutos: 40 };
    if (key.includes('barba') && key.includes('corte')) return { nombre: 'Barba y corte', minutos: 40 };
    if (key === 'barba' || key.startsWith('barba ')) return { nombre: 'Barba', minutos: 20 };
    if (key === 'corte' || key.includes('corte')) return { nombre: 'Corte', minutos: 20 };
    return null;
}

function horaMexicoHHMM(ms = Date.now()) {
    return new Date(ms).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'America/Mexico_City'
    });
}

/** Walk-in: ocupa al barbero esos minutos. No se guarda en la tabla de citas. */
function registrarChance({ cliente, servicio, barbero, slotHora, activos }) {
    const nombre = String(cliente || '').trim() || 'Sin nombre';
    const serv = String(servicio || '').trim();
    const barber = String(barbero || '').trim();
    if (!barber) return { ok: false, error: 'Falta el barbero (Hugo o Ricardo).' };
    if (!serv) return { ok: false, error: 'Falta el servicio (corte, barba, barba y corte, tinte de barba o servicio premium).' };

    const duracionMin = duracionChance(serv);
    const inicio = Date.now();
    const hasta = inicio + duracionMin * 60000;
    const item = {
        barbero: barber,
        nombre,
        servicio: serv,
        tipo: 'chance',
        inicio,
        hasta,
        horaInicio: horaMexicoHHMM(inicio),
        horaFin: horaMexicoHHMM(hasta),
        horaActual: horaMexicoHHMM(hasta),
        slotHora: slotHora || horaMexicoHHMM(inicio),
        avisoEnviado: false,
        duracionMin
    };
    if (activos && typeof activos.set === 'function') {
        activos.set(claveChance(barber), item);
    }
    return {
        ok: true,
        item,
        mensaje: `🟢 *Chance registrado*\n\n` +
            `Barbero: *${barber}*\n` +
            `Cliente: *${nombre}*\n` +
            `Servicio: *${serv}*\n` +
            `Ocupado: *${duracionMin} min* (${item.horaInicio}–${item.horaFin})\n\n` +
            `Se preguntará al terminar si ya quedó libre.`
    };
}

function textoSolicitudCliente(cita) {
    const folio = cita.folio != null ? cita.folio : cita.id;
    return (
        `✨ *Listo, quedó tu cita.*\n\n` +
        `Folio: *${folio}*\n` +
        `Servicio: *${cita.servicio}*\n` +
        `Día: *${cita.fecha}* ${cita.hora}\n` +
        (cita.barbero ? `Barbero: *${cita.barbero}*\n` : '') +
        `\nEscribe *mis citas* si la quieres ver o *cancelar* si ya no puedes.`
    );
}

function textoPendientes(lista) {
    if (!lista.length) {
        return (
            '📩 No hay solicitudes pendientes.\n\n' +
            'Cuando un cliente pida cita, llega aquí.\n' +
            'Confirmar: *2 3* o *confirmar 3*\n' +
            'Rechazar: *3 4*'
        );
    }
    const lineas = lista.map(
            (c) =>
            `• Folio *${c.folio != null ? c.folio : c.id}* — ${c.nombre}\n` +
            `  ${c.fecha} ${c.hora} | ${c.servicio}${c.barbero ? ` | ${c.barbero}` : ''}`
    );
    return (
        `📩 *Solicitudes pendientes* (${lista.length})\n\n` +
        lineas.join('\n\n') +
        '\n\nConfirmar: *2 3* o *confirmar 3*\n' +
        'Rechazar: *3 4*'
    );
}

function parsearConfirmarCita(texto) {
    const t = normalizarLocal(texto);
    const m = t.match(/^confirmar(?:\s+cita)?\s+(\d+)(?:\s+(.+))?$/);
    if (!m) return null;
    return { folio: Number(m[1]), barbero: String(m[2] || '').trim() };
}

function parsearRechazarCita(texto) {
    const t = normalizarLocal(texto);
    const m = t.match(/^rechazar(?:\s+cita)?\s+(\d+)/);
    if (!m) return null;
    return { folio: Number(m[1]) };
}

function quiereVerPendientes(texto) {
    const t = normalizarLocal(texto);
    return t === 'pendientes' || t === 'solicitudes' || t === 'citas pendientes';
}

function quiereVerDisponibilidad(texto) {
    const t = normalizarLocal(texto);
    return (
        t === 'disponibilidad' ||
        t === 'tabla' ||
        t === 'tabla disponibilidad' ||
        t.startsWith('disponibilidad ')
    );
}

function parsearDisponibilidad(texto) {
    const t = normalizarLocal(texto).replace(/^disponibilidad\s*/, '').replace(/^tabla\s*(disponibilidad)?\s*/, '').trim();
    return t;
}

function iconoDisponibilidad(estado) {
    if (estado === 'ocupado') return '❌';
    if (estado === 'pendiente') return '📩';
    return '✅';
}

function textoTablaDisponibilidad({ fecha, etiqueta, barberos, horas, celdas }) {
    const nombres = barberos.length ? barberos : ['Hugo', 'Ricardo'];
    if (!horas.length) {
        return `📋 *Disponibilidad ${etiqueta || fecha}*\n\nSin horarios abiertos ese día.`;
    }
    const lineas = horas.map((hora) => {
        const celdasHora = nombres
            .map((b) => {
                const celda = celdas[hora] && celdas[hora][b] ? celdas[hora][b] : { estado: 'libre' };
                return `${b} ${iconoDisponibilidad(celda.estado)}`;
            })
            .join('  |  ');
        return `*${hora}*  ${celdasHora}`;
    });
    return (
        `📋 *Tabla de disponibilidad* — ${etiqueta || fecha}\n` +
        `Fecha: ${fecha}\n\n` +
        lineas.join('\n') +
        `\n\n✅ libre   📩 pendiente   ❌ ocupado\n` +
        `Confirmar: *2 3*   Rechazar: *3 4*   Cancelar: *4 7*`
    );
}

function servicioDamaAyuda(texto) {
    const t = normalizarLocal(texto);
    if (
        t.includes('servicio de dama') ||
        t.includes('servicios de dama') ||
        t.includes('corte de dama') ||
        t.includes('cortes de dama') ||
        t.includes('corte de cabello de dama') ||
        t.includes('cortes de cabello de dama')
    ) {
        return 'Servicio de dama';
    }
    return null;
}

const DIAS_SEMANA = Object.freeze([
    { n: '1', nombre: 'lunes' },
    { n: '2', nombre: 'martes' },
    { n: '3', nombre: 'miercoles', etiqueta: 'miércoles' },
    { n: '4', nombre: 'jueves' },
    { n: '5', nombre: 'viernes' },
    { n: '6', nombre: 'sabado', etiqueta: 'sábado' },
    { n: '7', nombre: 'domingo' }
]);

function etiquetaDiaSemana(clave) {
    const d = DIAS_SEMANA.find((x) => x.nombre === clave);
    return d ? (d.etiqueta || d.nombre) : clave;
}

function esTinteDeBarba(texto) {
    const t = normalizarLocal(texto);
    return (
        t.includes('tinte de barba') ||
        t.includes('tinte y barba') ||
        t.includes('barba y tinte') ||
        (t.includes('barba') && t.includes('tinte'))
    );
}

const SERVICIOS_SALON = Object.freeze([
    { n: '1', nombre: 'Corte de dama', keys: ['corte de dama', 'cortes de dama', 'corte de cabello de dama', 'cortes de pelo', 'corte de pelo'] },
    { n: '2', nombre: 'Diseño de color', keys: ['diseno de color', 'diseno', 'colometria', 'color'] },
    { n: '3', nombre: 'Alisado permanente', keys: ['alisado', 'alizado'] },
    { n: '4', nombre: 'Planchado express', keys: ['planchado', 'plancaho'] },
    { n: '5', nombre: 'Maquillaje', keys: ['maquillaje'] },
    { n: '6', nombre: 'Peinado', keys: ['peinado'] }
]);

const COLOMETRIA = Object.freeze([
    { n: '1', nombre: 'Mechas luminosas', keys: ['mechas'] },
    { n: '2', nombre: 'Balayage degradado', keys: ['balayage'] },
    { n: '3', nombre: 'Color completo', keys: ['color completo'] },
    { n: '4', nombre: 'Fantasía', keys: ['fantasia', 'rosa', 'azul', 'violeta'] },
    { n: '5', nombre: 'Corrección de color', keys: ['correccion'] }
]);

function coincideKeys(texto, keys) {
    return keys.some((k) => texto.includes(normalizarLocal(k)));
}

function esServicioSalon(texto) {
    const t = normalizarLocal(texto);
    if (esTinteDeBarba(texto)) return false;
    if (t === 'salon' || t.includes('salon')) return true;
    if (servicioDamaAyuda(texto)) return true;
    if (SERVICIOS_SALON.some((s) => coincideKeys(t, s.keys))) return true;
    if (COLOMETRIA.some((s) => coincideKeys(t, s.keys))) return true;
    return Boolean(
        t.includes('evaluacion de color') ||
        t.includes('evaluacion de cabello') ||
        t.includes('evaluacion del cabello')
    );
}

function opcionMenuNumero(texto) {
    const t = normalizarLocal(texto);
    if (/^[1-9]$/.test(t)) return t;
    const conPunto = t.match(/^([1-9])[.)\s]/);
    if (conPunto) return conPunto[1];
    const soloDigito = t.replace(/[^\d]/g, '');
    return soloDigito.length === 1 ? soloDigito : '';
}

function esEntradaMenuSalon(texto) {
    const t = normalizarLocal(texto);
    if (t === 'salon') return true;
    return opcionMenuNumero(texto) === '2';
}

function esIntentoSalon(texto) {
    const t = normalizarLocal(texto);
    if (esTinteDeBarba(texto)) return false;
    if (esEntradaMenuSalon(texto)) return true;
    return esServicioSalon(texto);
}

function esIntentoBarberia(texto) {
    const t = normalizarLocal(texto);
    if (esTinteDeBarba(texto)) return true;
    if (esIntentoSalon(texto)) return false;
    if (t === '1' || t.startsWith('1.') || t.startsWith('1)') || t.startsWith('1 ')) return true;
    if (t.includes('barberia')) return true;
    if (
        t === 'barba' ||
        t === 'corte' ||
        t === 'cabello' ||
        t.includes('barba y corte') ||
        esTinteDeBarba(texto) ||
        t.includes('premium')
    ) {
        return true;
    }
    return false;
}

function parsearServicioSalon(texto, { desdeMenuSalon } = {}) {
    const t = normalizarLocal(texto);
    if (!desdeMenuSalon && (t === '2' || t.startsWith('2.') || t.startsWith('2)') || t.startsWith('2 ') || t === 'salon')) {
        return null;
    }
    const porNumero = SERVICIOS_SALON.find((s) => t === s.n || t.startsWith(`${s.n}.`) || t.startsWith(`${s.n})`));
    if (porNumero) return porNumero.nombre;
    const porKey = SERVICIOS_SALON.find((s) => coincideKeys(t, s.keys) || t.includes(normalizarLocal(s.nombre)));
    return porKey ? porKey.nombre : null;
}

function parsearColometria(texto, { desdeMenu } = {}) {
    const t = normalizarLocal(texto);
    if (!desdeMenu && /^[1-5]([.)]\s*)?$/.test(t)) return null;
    const porNumero = COLOMETRIA.find((s) => t === s.n || t.startsWith(`${s.n}.`) || t.startsWith(`${s.n})`));
    if (porNumero) return porNumero.nombre;
    const porKey = COLOMETRIA.find((s) => coincideKeys(t, s.keys) || t.includes(normalizarLocal(s.nombre)));
    return porKey ? porKey.nombre : null;
}

function textoMenuSalon() {
    return (
        '✂️ *Salón*\n\n' +
        'Aquí no se agenda la hora. Elige el servicio:\n\n' +
        '1. 💇‍♀️ Corte de dama\n' +
        '2. 🎨 Diseño de color (previo evaluacion)\n' +
        '3. ✨ Alisado permanente\n' +
        '4. ⚡️ Planchado express\n' +
        '5. 💄 Maquillaje\n' +
        '6. 👑 Peinado\n\n' +
        'Escribe el número o el nombre.'
    );
}

function textoMenuColometria() {
    return (
        '🌟 *Colometría* — Diseño de color\n\n' +
        '1. 🎨 Mechas luminosas\n' +
        '2. 🌅 Balayage degradado\n' +
        '3. 🌈 Color completo\n' +
        '4. 💜 Fantasía (rosa, azul, violeta…)\n' +
        '5. 🩶 Corrección de color\n\n' +
        'Escribe el número o el nombre.'
    );
}

function parsearDiaSemana(texto) {
    const t = normalizarLocal(texto);
    const porNumero = DIAS_SEMANA[Number(t) - 1];
    if (porNumero) return porNumero.nombre;
    const exacto = DIAS_SEMANA.find((d) => t === d.nombre || t === (d.etiqueta || ''));
    if (exacto) return exacto.nombre;
    const incluido = DIAS_SEMANA.find((d) => t.includes(d.nombre) || (d.etiqueta && t.includes(d.etiqueta)));
    return incluido ? incluido.nombre : null;
}

function textoPideDiaSalon(nombre, servicio) {
    const extra = servicio ? `Servicio: *${servicio}*\n\n` : '';
    const saludo = nombre ? `Ok.\n\n` : '';
    return (
        `${saludo}` +
        extra +
        'No se agenda la hora. Elige un *día de la semana*:\n\n' +
        '1. Lunes\n' +
        '2. Martes\n' +
        '3. Miércoles\n' +
        '4. Jueves\n' +
        '5. Viernes\n' +
        '6. Sábado\n' +
        '7. Domingo\n\n' +
        'Escribe el día o el número.\n' +
        '*Luis Gillen* se pondrá en contacto con usted para los detalles.'
    );
}

function quiereResumenVentas(texto) {
    const t = normalizarLocal(texto);
    return (
        t === 'resumen ventas' ||
        t === 'resumenventas' ||
        t === 'ventas semana' ||
        t === 'ventas de la semana' ||
        t === 'resumen de ventas'
    );
}

function rangoSemanaActual() {
    const { fechaHoyISO, agregarDiasISO, diaSemanaISO, formatearFecha } = require('../indextime');
    const hoy = fechaHoyISO();
    const dow = diaSemanaISO(hoy);
    const aLunes = dow === 0 ? -6 : 1 - dow;
    const desde = agregarDiasISO(hoy, aLunes);
    const hasta = agregarDiasISO(desde, 6);
    return { desde, hasta, etiqueta: `${formatearFecha(desde)} – ${formatearFecha(hasta)}` };
}

function resumenventas() {
    const { ESTILISTAS } = require('./login_estilista');
    const db = require('../db');
    const { desde, hasta, etiqueta } = rangoSemanaActual();
    const venden = new Set([db.ESTADO_CITAS.CONCLUIDA, db.ESTADO_CITAS.CHANCE]);
    const citas = (typeof db.citasEntreDias === 'function' ? db.citasEntreDias(desde, hasta) : [])
        .filter((c) => venden.has(c.estado));

    const ESTILISTAS_VENTA = ESTILISTAS.map((est) => {
        const mias = citas.filter((c) => {
            const barbero = normalizarLocal(c.barbero);
            if (est.menu === 'salon') {
                return !barbero || barbero === 'salon' || barbero === normalizarLocal(est.nombre);
            }
            return barbero === normalizarLocal(est.nombre);
        });
        const servicios = {};
        for (const c of mias) {
            const nom = String(c.servicio || 'Servicio').trim() || 'Servicio';
            servicios[nom] = (servicios[nom] || 0) + 1;
        }
        return { ...est, ventas: mias.length, servicios, n: mias.length };
    });

    const total = ESTILISTAS_VENTA.reduce((acc, est) => acc + est.ventas, 0);
    const lineasEst = ESTILISTAS_VENTA.map((est) => {
        const detalle = Object.entries(est.servicios)
            .map(([nom, n]) => `  • ${nom} ×${n}`)
            .join('\n');
        return (
            `*${est.nombre}* — ${est.n}\n` +
            (detalle || '  • sin servicios')
        );
    });

    return (
        `📊 *Ventas de la semana*\n` +
        `${etiqueta}\n\n` +
        `${lineasEst.join('\n\n')}\n\n` +
        `*Total: ${total}*`
    );
}

function textoInicioSalon() {
    return textoMenuSalon();
}

function textoPideNombreSalon() {
    return 'Para que *Luis Gillen* pueda contactarle, escriba su *nombre*.';
}

function textoPideTelSalon(nombre) {
    const saludo = nombre ? `Gracias, *${nombre}*.\n\n` : '';
    return `${saludo}Escriba su *teléfono* a 10 dígitos.\nEjemplo: 3312345678`;
}

function textoOkSalon(servicio) {
    return (
        'Listo. *Luis Gillen* se pondrá en contacto con usted.\n\n' +
        (servicio && servicio !== 'Salón' ? `Servicio: *${servicio}*\n\n` : '') +
        'No se agenda hora por aquí.'
    );
}

function textoAvisoSalonAdmin({ nombre, telefono, telefonoContacto, servicio }) {
    return (
        `📩 *Salón — contactar*\n\n` +
        `Cliente: *${nombre || '—'}*\n` +
        `Teléfono: *${telefonoContacto || '—'}*\n` +
        `WhatsApp: ${telefono}\n` +
        (servicio ? `Servicio: *${servicio}*\n` : '') +
        `\nLuis Gillen debe ponerse en contacto. No se agendó hora.`
    );
}

function barberoAyuda(texto) {
    const t = normalizarLocal(texto);
    if (t.includes('hugo')) return 'Hugo';
    if (t.includes('ricardo')) return 'Ricardo';
    if (t.includes('alex')) return 'Alex';
    return null;
}

function mensajeAlexNoDisponible() {
    return 'Alex no está disponible.\nElige a *Hugo* o *Ricardo*.';
}

function mensajeAyuda() {
    return 'Si requieres ayuda, dime con quién quieres hablar:\n*Hugo* o *Ricardo*. *Alex* no está disponible.';
}

function iniciarAyuda(from, nombreBarbero, asesor) {
    const nombre = nombreBarbero || 'Hugo o Ricardo';
    return asesor.iniciar(from, {
        contactoLabel: `${nombre}`,
        primerPaso: 'descripcion',
        mensajeInicio:
            `Claro, te apoyo con *${nombre}*.\n\n` +
            'Cuéntame brevemente de qué quieres hablar.\n' +
            'Escribe *salir* para volver al menú.'
    });
}

function mensajeEstadoHorarioActual() {
    const ahora = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());
    const parts = Object.fromEntries(
        ahora.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value])
    );
    const hora = Number(parts.hour);
    const minuto = Number(parts.minute);
    const horaTxt = `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
    const minutos = hora * 60 + minuto;
    const apertura = 11 * 60;
    const dia = String(parts.weekday || '').toLowerCase();
    const cierre = dia.startsWith('sun') ? 15 * 60 : dia.startsWith('sat') ? 18 * 60 + 30 : 20 * 60;
    const cierreTxt = dia.startsWith('sun') ? '15:00' : dia.startsWith('sat') ? '18:30' : '20:00';
    const restante = cierre - minutos;

    if (minutos < apertura || minutos > cierre) {
        return `💈 Ahora mismo estamos fuera de horario. Última cita: lunes a viernes 20:00, sábado 18:30, domingo 15:00. Hora actual: ${horaTxt}.`;
    }
    if (restante <= 30 && restante >= 15) {
        return `💈 Estamos por cerrar: quedan ${restante} minutos. La última cita es a las ${cierreTxt}. Hora actual: ${horaTxt}.`;
    }
    if (restante < 15) {
        return `💈 Aún se puede agendar la última cita de las ${cierreTxt}. Hora actual: ${horaTxt}.`;
    }
    return `💈 Aún estamos en horario de atención. Hora actual: ${horaTxt} (México).`;
}

function textoSubmenuBarberia() {
    return (
        '💈 *Barbería*\n\n' +
        textoListaServiciosBarber() +
        '\n\n*Elige un solo servicio.*'
    );
}

function elegirRespuesta(texto, ctx) {
    const t = ctx.normalizar(texto);
    const { conEstadoHorario, MENU, RESPUESTAS, buscarProducto, textoProducto } = ctx;
    const opcion = opcionMenuNumero(texto);

    switch (opcion) {
        case '2':
            console.log('switch -> salon contacto');
            return textoOkSalon('Salón');
        case '1':
            console.log('switch -> barberia submenu');
            return textoSubmenuBarberia();
        case '3':
            console.log('switch -> barberia horario');
            return conEstadoHorario(RESPUESTAS.horario || '💈 Horario: 11:00 a 20:00. Ricardo descansa martes. Hugo descansa miércoles. Alex no está disponible.');
        default:
            break;
    }

    if (t === 'salon' || t.includes('salon') || servicioDamaAyuda(texto) || esServicioSalon(texto)) {
        console.log('if -> barberia salon contacto');
        return textoOkSalon(parsearServicioSalon(texto, { desdeMenuSalon: true }) || 'Salón');
    }
    if (t.includes('barberia') || t === 'barba' || t === 'corte') {
        console.log('if -> barberia servicios');
        return textoSubmenuBarberia();
    }
    if (t.includes('horario') || t.includes('cuando abren') || t.includes('a que hora')) {
        console.log('if -> barberia horario');
        return conEstadoHorario(RESPUESTAS.horario || '💈 Horario: 11:00 a 20:00. Ricardo descansa martes. Hugo descansa miércoles. Alex no está disponible.');
    }
    if (t.includes('contacto') || t.includes('asesor')) {
        console.log('if -> barberia contacto');
        return RESPUESTAS.asesor || mensajeAyuda();
    }
    const prod = buscarProducto(t);
    if (prod) {
        console.log('if -> barberia producto', prod.nombre);
        return textoProducto(prod);
    }
    if (menusBot.esPreguntaMarca(t)) {
        console.log('if -> barberia descripcion');
        return RESPUESTAS.descripcion;
    }
    if (
        t.includes('hola') ||
        t.includes('menu') ||
        t.includes('buenas') ||
        t.includes('buenos') ||
        t.includes('buen dia') ||
        t === 'hi' ||
        t === 'hello' ||
        t === 'hey' ||
        t === 'ola' ||
        t === 'inicio' ||
        t === 'que tal' ||
        t === 'hola como estas' ||
        t === 'tienes chance' ||
        t.startsWith('que tal ')
    ) {
        console.log('if -> barberia menu');
        return conEstadoHorario(MENU);
    }
    console.log('if -> barberia limitado');
    return RESPUESTAS.limitado;
}

function manejarEsperaAyuda({ texto, from, helpers }) {
    const nombre = barberoAyuda(texto);
    if (nombre === 'Alex') {
        return { respuesta: mensajeAlexNoDisponible(), seguirEsperando: true };
    }
    if (nombre) {
        console.log('if -> ayuda barberia por nombre');
        return { respuesta: iniciarAyuda(from, nombre, helpers.asesor), seguirEsperando: false };
    }
    if (helpers.esConfirmacionContinuar(texto) || texto.includes('asesor')) {
        console.log('if -> ayuda barberia, pide barbero');
        return { respuesta: mensajeAyuda(), seguirEsperando: true };
    }
    if (helpers.esSaludoInicio(texto) || texto === 'menu') {
        return { respuesta: helpers.textoMenu(), seguirEsperando: false };
    }
    if (helpers.esNegacion(texto)) {
        return {
            respuesta: 'De acuerdo. Escribe *menú* para ver opciones o *mis citas* para revisar tus reservas.',
            seguirEsperando: false
        };
    }
    return { respuesta: mensajeAyuda(), seguirEsperando: true };
}

function iniciarContacto({ texto, from, asesor }) {
    const nombre = barberoAyuda(texto);
    if (nombre === 'Alex') {
        return { respuesta: mensajeAlexNoDisponible(), esperar: true };
    }
    if (nombre) {
        return { respuesta: iniciarAyuda(from, nombre, asesor), esperar: false };
    }
    return { respuesta: mensajeAyuda(), esperar: true };
}

function esIntentoCotizar(texto, { buscarProducto }) {
    const t = normalizarLocal(texto);
    return (
        t.includes('cotizacion') ||
        t.includes('cotizar') ||
        Boolean(buscarProducto(texto)) ||
        Boolean(servicioDamaAyuda(texto))
    );
}

module.exports = {
    id: 'barberia',
    comandosBarberos,
    comandosbarberia,
    permiteReagendar: false,
    mensajeEstadoHorarioActual,
    elegirRespuesta,
    mensajeAyuda,
    barberoAyuda,
    iniciarAyuda,
    servicioDamaAyuda,
    esServicioSalon,
    esIntentoSalon,
    esEntradaMenuSalon,
    opcionMenuNumero,
    parsearServicioSalon,
    parsearColometria,
    textoMenuSalon,
    textoMenuColometria,
    textoSubmenuBarberia,
    SERVICIOS_BARBER_POR_NUMERO,
    parsearServicioBarberNumero,
    textoListaServiciosBarber,
    esIntentoBarberia,
    parsearDiaSemana,
    etiquetaDiaSemana,
    textoInicioSalon,
    textoPideDiaSalon,
    textoPideNombreSalon,
    textoPideTelSalon,
    textoOkSalon,
    textoAvisoSalonAdmin,
    mensajeSinReagendar:
        'En esta barbería no manejamos reagendar.\n\nEscribe *cancelar* o entra a *barbería* para sacar una cita nueva.',
    textoNoSatisfecho: () =>
        '✨ Lamentamos no haberte ayudado del todo.\n\n' + mensajeAyuda(),
    textoAgendaSoloMisCitas: () =>
        'Escribe *mis citas* para ver tus citas.\n\n' + mensajeAyuda(),
    manejarEsperaAyuda,
    iniciarContacto,
    esIntentoCotizar,
    DURACIONES_CHANCE,
    duracionChance,
    resolverServicioChance,
    claveChance,
    horaMexicoHHMM,
    registrarChance,
    textoSolicitudCliente,
    textoPendientes,
    parsearConfirmarCita,
    parsearRechazarCita,
    quiereVerPendientes,
    quiereVerDisponibilidad,
    parsearDisponibilidad,
    textoTablaDisponibilidad,
    quiereResumenVentas,
    resumenventas
};