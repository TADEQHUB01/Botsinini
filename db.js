const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const credentials = require('./credentials');
const { encrypt, decrypt, encryptDeterministic, isEncrypted } = require('./crypto_aes');
const { esFechaHoraPasada, citaYaPaso } = require('./indextime');

/** Estados posibles de una cita */
const ESTADO_CITAS = Object.freeze({
    AGENDADA: 'agendada',
    CANCELADA: 'cancelada',
    CONCLUIDA: 'concluida'
});

/** Estados de tickets / solicitudes de asesor */
const ESTADO_TICKETS = Object.freeze({
    ABIERTO: 'abierto',
    CERRADO: 'cerrado'
});

/** Una tabla de citas y una de tickets por cada bot (sin mezclar líneas). */
const BOT_IDS = Object.freeze(['bot1', 'bot2', 'bot3', 'bot4']);

const DB_PATH = credentials.dbPath();
const JSON_PATH = path.join(__dirname, 'data', 'citas.json');

function cifrarNombre(v) {
    const s = String(v ?? '');
    if (!s || isEncrypted(s)) return s;
    return encrypt(s);
}

function cifrarTelefono(v) {
    const s = String(v ?? '');
    if (!s || isEncrypted(s)) return s;
    return encryptDeterministic(s);
}

function cifrarTexto(v) {
    const s = String(v ?? '');
    if (!s || isEncrypted(s)) return s;
    return encrypt(s);
}

function descifrarCampo(v) {
    if (v == null || v === '') return v;
    try {
        return decrypt(v);
    } catch {
        return v;
    }
}

function safeBotId(id) {
    const s = String(id || '').replace(/[^\w-]/g, '');
    return BOT_IDS.includes(s) ? s : 'bot1';
}

function botIdActual() {
    return safeBotId(process.env.WA_CLIENT_ID || 'bot1');
}

function tablaCitas(botId = botIdActual()) {
    return `citas_${safeBotId(botId)}`;
}

function tablaTickets(botId = botIdActual()) {
    return `tickets_${safeBotId(botId)}`;
}

function sqlCrearCitas(nombre) {
    return `
    CREATE TABLE IF NOT EXISTS ${nombre} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        hora TEXT NOT NULL,
        dia TEXT NOT NULL,
        telefono TEXT NOT NULL DEFAULT '',
        servicio TEXT NOT NULL DEFAULT '',
        estado TEXT NOT NULL DEFAULT 'agendada',
        creadaEn TEXT NOT NULL,
        canceladaEn TEXT,
        recordatorioEnviado INTEGER NOT NULL DEFAULT 0,
        recordatorioEn TEXT
    )`;
}

function sqlCrearTickets(nombre) {
    return `
    CREATE TABLE IF NOT EXISTS ${nombre} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        telefono TEXT NOT NULL,
        creadaEn TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'abierto',
        cerradaEn TEXT
    )`;
}

function sqlclientesbots() {
    return `
    CREATE TABLE IF NOT EXISTS clientesbots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telefono TEXT NOT NULL,
        nombre TEXT NOT NULL DEFAULT '',
        negocio TEXT NOT NULL DEFAULT '',
        fecha_pago TEXT NOT NULL DEFAULT '',
        pago_anterior TEXT NOT NULL DEFAULT '',
        actualizadoEn TEXT NOT NULL DEFAULT ''
    )`;
}

function asegurarClientesBots() {
    sqlite.exec(sqlclientesbots());
    const cols = columnasDe('clientesbots');
    const extras = [
        ['nombre', "TEXT NOT NULL DEFAULT ''"],
        ['negocio', "TEXT NOT NULL DEFAULT ''"],
        ['fecha_pago', "TEXT NOT NULL DEFAULT ''"],
        ['pago_anterior', "TEXT NOT NULL DEFAULT ''"],
        ['actualizadoEn', "TEXT NOT NULL DEFAULT ''"]
    ];
    for (const [name, def] of extras) {
        if (!cols.includes(name)) {
            sqlite.exec(`ALTER TABLE clientesbots ADD COLUMN ${name} ${def}`);
        }
    }
}

function sqlPagos() {
    return `
    CREATE TABLE IF NOT EXISTS pagos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        folio TEXT NOT NULL DEFAULT '',
        telefono TEXT NOT NULL,
        nombre TEXT NOT NULL DEFAULT '',
        negocio TEXT NOT NULL DEFAULT '',
        monto TEXT NOT NULL DEFAULT '',
        fecha_pago TEXT NOT NULL DEFAULT '',
        pago_anterior TEXT NOT NULL DEFAULT '',
        notas TEXT NOT NULL DEFAULT '',
        archivo TEXT NOT NULL DEFAULT '',
        mimetype TEXT NOT NULL DEFAULT '',
        estado TEXT NOT NULL DEFAULT 'pendiente',
        creadaEn TEXT NOT NULL,
        registradoEn TEXT
    )`;
}

function asegurarPagos() {
    sqlite.exec(sqlPagos());
    const cols = columnasDe('pagos');
    if (!cols.includes('folio')) {
        sqlite.exec(`ALTER TABLE pagos ADD COLUMN folio TEXT NOT NULL DEFAULT ''`);
    }
}

if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, '');
}

const sqlite = new DatabaseSync(DB_PATH);

function tablasExisten(nombre) {
    try {
        return Boolean(
            sqlite
                .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
                .get(nombre)
        );
    } catch {
        return false;
    }
}

function columnasDe(tabla) {
    try {
        return sqlite.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name);
    } catch {
        return [];
    }
}

function schemaCitasOk(tabla) {
    const cols = columnasDe(tabla);
    return (
        cols.includes('id') &&
        cols.includes('name') &&
        cols.includes('hora') &&
        cols.includes('dia')
    );
}

function mapearFilaAntigua(c) {
    return {
        id: c.id,
        name: cifrarNombre(c.name || c.nombre),
        hora: c.hora,
        dia: c.dia || c.fecha,
        telefono: cifrarTelefono(c.telefono || ''),
        servicio: c.servicio || '',
        estado: c.estado || ESTADO_CITAS.AGENDADA,
        creadaEn: c.creadaEn || new Date().toISOString(),
        canceladaEn: c.canceladaEn || null,
        recordatorioEnviado: c.recordatorioEnviado ? 1 : 0,
        recordatorioEn: c.recordatorioEn || null
    };
}

function insertarCitasEn(tabla, filas) {
    const insertar = sqlite.prepare(`
        INSERT INTO ${tabla} (
            id, name, hora, dia, telefono, servicio, estado,
            creadaEn, canceladaEn, recordatorioEnviado, recordatorioEn
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    sqlite.exec('BEGIN');
    try {
        for (const c of filas) {
            const f = mapearFilaAntigua(c);
            insertar.run(
                f.id,
                f.name,
                f.hora,
                f.dia,
                f.telefono,
                f.servicio,
                f.estado,
                f.creadaEn,
                f.canceladaEn,
                f.recordatorioEnviado,
                f.recordatorioEn
            );
        }
        sqlite.exec('COMMIT');
    } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
    }
}

function citasTablaCorrupta(tabla) {
    try {
        const row = sqlite.prepare(`SELECT name, hora FROM ${tabla} LIMIT 1`).get();
        if (!row) return false;
        if (String(row.hora || '').startsWith('enc:')) return true;
        const name = String(row.name || '');
        if (name.includes('@lid') || name.includes('@c.us')) return true;
        return false;
    } catch {
        return true;
    }
}

function copiarTablaCitas(origen, destino) {
    if (!tablasExisten(origen) || !tablasExisten(destino)) return 0;
    const nOrig = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${origen}`).get().n;
    if (!nOrig) return 0;
    const nDest = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${destino}`).get().n;
    if (nDest > 0 && !citasTablaCorrupta(destino)) return 0;
    sqlite.exec(`DELETE FROM ${destino}`);
    sqlite.exec(`
        INSERT INTO ${destino} (
            id, name, hora, dia, telefono, servicio, estado,
            creadaEn, canceladaEn, recordatorioEnviado, recordatorioEn
        )
        SELECT
            id, name, hora, dia, telefono, servicio, estado,
            creadaEn, canceladaEn, recordatorioEnviado, recordatorioEn
        FROM ${origen}
    `);
    console.log(`DB: migradas ${nOrig} cita(s) ${origen} → ${destino}`);
    return nOrig;
}

function copiarTablaTickets(origen, destino) {
    if (!tablasExisten(origen) || !tablasExisten(destino)) return 0;
    const nOrig = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${origen}`).get().n;
    if (!nOrig) return 0;
    const nDest = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${destino}`).get().n;
    if (nDest > 0) return 0;
    sqlite.exec(`DELETE FROM ${destino}`);
    sqlite.exec(`
        INSERT INTO ${destino} (
            id, name, descripcion, telefono, creadaEn, estado, cerradaEn
        )
        SELECT
            id, name, descripcion, telefono, creadaEn, estado, cerradaEn
        FROM ${origen}
    `);
    console.log(`DB: migradas ${nOrig} ticket(s) ${origen} → ${destino}`);
    return nOrig;
}

function asegurarTablasPorBot() {
    for (const id of BOT_IDS) {
        sqlite.exec(sqlCrearCitas(tablaCitas(id)));
        sqlite.exec(sqlCrearTickets(tablaTickets(id)));
    }
}

function migrarLegacyABot1() {
    if (tablasExisten('citas')) {
        const cols = columnasDe('citas');
        if (cols.includes('nombre') && !cols.includes('name')) {
            sqlite.exec('ALTER TABLE citas RENAME COLUMN nombre TO name');
        }
        if (cols.includes('fecha') && !cols.includes('dia')) {
            sqlite.exec('ALTER TABLE citas RENAME COLUMN fecha TO dia');
        }
        if (!schemaCitasOk('citas')) {
            let filas = [];
            try {
                filas = sqlite.prepare('SELECT * FROM citas').all();
            } catch {
                filas = [];
            }
            sqlite.exec('DROP TABLE IF EXISTS citas');
            sqlite.exec(sqlCrearCitas('citas'));
            if (filas.length) insertarCitasEn('citas', filas);
        }
        copiarTablaCitas('citas', tablaCitas('bot1'));
    }

    if (tablasExisten('solicitudes_asesor')) {
        const cols = columnasDe('solicitudes_asesor');
        if (!cols.includes('estado')) {
            sqlite.exec(
                `ALTER TABLE solicitudes_asesor ADD COLUMN estado TEXT NOT NULL DEFAULT 'abierto'`
            );
        }
        if (!cols.includes('cerradaEn')) {
            sqlite.exec(`ALTER TABLE solicitudes_asesor ADD COLUMN cerradaEn TEXT`);
        }
        sqlite
            .prepare(
                `UPDATE solicitudes_asesor SET estado = ? WHERE estado IS NULL OR TRIM(estado) = ''`
            )
            .run(ESTADO_TICKETS.ABIERTO);
        copiarTablaTickets('solicitudes_asesor', tablaTickets('bot1'));
    }
}

function migrarCifradoEnReposo() {
    let n = 0;
    for (const id of BOT_IDS) {
        const tc = tablaCitas(id);
        const tk = tablaTickets(id);
        const citas = sqlite.prepare(`SELECT id, name, telefono FROM ${tc}`).all();
        const updCita = sqlite.prepare(
            `UPDATE ${tc} SET name = ?, telefono = ? WHERE id = ?`
        );
        for (const row of citas) {
            const name = isEncrypted(row.name) ? row.name : cifrarNombre(row.name);
            const telefono = isEncrypted(row.telefono)
                ? row.telefono
                : cifrarTelefono(row.telefono);
            if (name !== row.name || telefono !== row.telefono) {
                updCita.run(name, telefono, row.id);
                n += 1;
            }
        }
        const sols = sqlite
            .prepare(`SELECT id, name, descripcion, telefono FROM ${tk}`)
            .all();
        const updSol = sqlite.prepare(
            `UPDATE ${tk} SET name = ?, descripcion = ?, telefono = ? WHERE id = ?`
        );
        for (const row of sols) {
            const name = isEncrypted(row.name) ? row.name : cifrarNombre(row.name);
            const descripcion = isEncrypted(row.descripcion)
                ? row.descripcion
                : cifrarTexto(row.descripcion);
            const telefono = isEncrypted(row.telefono)
                ? row.telefono
                : cifrarTelefono(row.telefono);
            if (
                name !== row.name ||
                descripcion !== row.descripcion ||
                telefono !== row.telefono
            ) {
                updSol.run(name, descripcion, telefono, row.id);
                n += 1;
            }
        }
    }
    if (tablasExisten('clientesbots')) {
        const rows = sqlite
            .prepare(`SELECT id, telefono, nombre, negocio FROM clientesbots`)
            .all();
        const upd = sqlite.prepare(
            `UPDATE clientesbots SET telefono = ?, nombre = ?, negocio = ? WHERE id = ?`
        );
        for (const row of rows) {
            const telefono = isEncrypted(row.telefono)
                ? row.telefono
                : cifrarTelefono(row.telefono);
            const nombre = isEncrypted(row.nombre) ? row.nombre : cifrarNombre(row.nombre);
            const negocio = isEncrypted(row.negocio) ? row.negocio : cifrarTexto(row.negocio);
            if (
                telefono !== row.telefono ||
                nombre !== row.nombre ||
                negocio !== row.negocio
            ) {
                upd.run(telefono, nombre, negocio, row.id);
                n += 1;
            }
        }
    }
    if (n) console.log(`DB: ${n} registro(s) cifrados con AES-256-GCM.`);
}

function importarJsonFaltantes() {
    if (!fs.existsSync(JSON_PATH)) return;
    let data;
    try {
        data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
    } catch {
        return;
    }
    if (!Array.isArray(data.citas)) return;

    const t = tablaCitas('bot1');
    const ids = new Set(sqlite.prepare(`SELECT id FROM ${t}`).all().map((r) => r.id));
    const nuevas = data.citas.filter((c) => c.id && !ids.has(c.id));
    if (!nuevas.length) return;
    insertarCitasEn(t, nuevas);
    console.log(`DB: se importaron ${nuevas.length} cita(s) extra desde JSON → ${t}`);
}

function iniciarBase() {
    asegurarTablasPorBot();
    asegurarClientesBots();
    asegurarPagos();
    migrarLegacyABot1();

    const t1 = tablaCitas('bot1');
    if (
        sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t1}`).get().n === 0 &&
        fs.existsSync(JSON_PATH)
    ) {
        try {
            const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
            if (Array.isArray(data.citas) && data.citas.length) {
                insertarCitasEn(t1, data.citas);
                console.log(
                    `DB: se migraron ${data.citas.length} cita(s) desde data/citas.json → ${t1}`
                );
            }
        } catch (err) {
            console.error('DB: no se pudo migrar el JSON:', err.message);
        }
    } else {
        importarJsonFaltantes();
    }

    migrarCifradoEnReposo();
    marcarCitasConcluidasTodas();
}

iniciarBase();

function C() {
    return tablaCitas();
}

function K() {
    return tablaTickets();
}

function filaACita(row) {
    if (!row) return null;
    return {
        id: row.id,
        botId: botIdActual(),
        nombre: descifrarCampo(row.name),
        fecha: row.dia,
        hora: row.hora,
        telefono: descifrarCampo(row.telefono),
        servicio: row.servicio,
        estado: row.estado,
        creadaEn: row.creadaEn,
        canceladaEn: row.canceladaEn || undefined,
        recordatorioEnviado: Boolean(row.recordatorioEnviado),
        recordatorioEn: row.recordatorioEn || undefined
    };
}

function mapSolicitud(row) {
    if (!row) return null;
    return {
        id: row.id,
        botId: botIdActual(),
        nombre: descifrarCampo(row.name),
        descripcion: descifrarCampo(row.descripcion),
        telefono: descifrarCampo(row.telefono),
        creadaEn: row.creadaEn,
        estado: row.estado || ESTADO_TICKETS.ABIERTO,
        cerradaEn: row.cerradaEn || undefined
    };
}

function crearSolicitudAsesor({ telefono, nombre, descripcion }) {
    const info = sqlite
        .prepare(
            `INSERT INTO ${K()} (name, descripcion, telefono, creadaEn, estado)
             VALUES (?, ?, ?, ?, ?)`
        )
        .run(
            cifrarNombre(nombre),
            cifrarTexto(descripcion),
            cifrarTelefono(telefono),
            new Date().toISOString(),
            ESTADO_TICKETS.ABIERTO
        );

    const row = sqlite
        .prepare(`SELECT * FROM ${K()} WHERE id = ?`)
        .get(info.lastInsertRowid);

    return mapSolicitud(row);
}

function ultimaSolicitudPorTelefono(telefono) {
    if (!telefono) return null;
    const exactOpen = sqlite
        .prepare(
            `SELECT * FROM ${K()} WHERE telefono = ? AND estado = ?
             ORDER BY id DESC LIMIT 1`
        )
        .get(cifrarTelefono(telefono), ESTADO_TICKETS.ABIERTO);
    if (exactOpen) return mapSolicitud(exactOpen);

    const exact = sqlite
        .prepare(`SELECT * FROM ${K()} WHERE telefono = ? ORDER BY id DESC LIMIT 1`)
        .get(cifrarTelefono(telefono));
    if (exact) return mapSolicitud(exact);

    const diez = String(telefono).replace(/\D/g, '').slice(-10);
    if (diez.length < 10) return null;
    const rows = sqlite.prepare(`SELECT * FROM ${K()} ORDER BY id DESC`).all();
    let fallback = null;
    for (const row of rows) {
        const tel = descifrarCampo(row.telefono);
        if (String(tel || '').replace(/\D/g, '').slice(-10) !== diez) continue;
        const sol = mapSolicitud(row);
        if (sol.estado === ESTADO_TICKETS.ABIERTO) return sol;
        if (!fallback) fallback = sol;
    }
    return fallback;
}

function ticketPorId(id) {
    const row = sqlite.prepare(`SELECT * FROM ${K()} WHERE id = ?`).get(Number(id));
    return mapSolicitud(row);
}

function cerrarTicket(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'folio' };
    const actual = ticketPorId(n);
    if (!actual) return { ok: false, error: 'no_existe' };
    if (actual.estado === ESTADO_TICKETS.CERRADO) {
        return { ok: true, yaCerrado: true, ticket: actual };
    }
    sqlite
        .prepare(`UPDATE ${K()} SET estado = ?, cerradaEn = ? WHERE id = ?`)
        .run(ESTADO_TICKETS.CERRADO, new Date().toISOString(), n);
    return { ok: true, ticket: ticketPorId(n) };
}

function ticketsPorEstado(estado) {
    return sqlite
        .prepare(`SELECT * FROM ${K()} WHERE estado = ? ORDER BY id DESC`)
        .all(estado)
        .map(mapSolicitud);
}

function ticketsAbiertos() {
    return ticketsPorEstado(ESTADO_TICKETS.ABIERTO);
}

function ticketsCerrados() {
    return ticketsPorEstado(ESTADO_TICKETS.CERRADO);
}

function listarTickets() {
    return sqlite.prepare(`SELECT * FROM ${K()} ORDER BY id DESC`).all().map(mapSolicitud);
}

function resumenTickets() {
    const rows = sqlite
        .prepare(`SELECT estado, COUNT(*) AS n FROM ${K()} GROUP BY estado`)
        .all();
    const out = {
        [ESTADO_TICKETS.ABIERTO]: 0,
        [ESTADO_TICKETS.CERRADO]: 0
    };
    for (const r of rows) {
        const e = r.estado || ESTADO_TICKETS.ABIERTO;
        out[e] = r.n;
    }
    return out;
}

function crearCita({ telefono, nombre, fecha, hora, servicio }) {
    if (slotOcupado(fecha, hora)) {
        return { ok: false, error: 'ocupado' };
    }

    const info = sqlite
        .prepare(
            `INSERT INTO ${C()} (name, hora, dia, telefono, servicio, estado, creadaEn)
             VALUES (?, ?, ?, ?, ?, '${ESTADO_CITAS.AGENDADA}', ?)`
        )
        .run(
            cifrarNombre(nombre),
            hora,
            fecha,
            cifrarTelefono(telefono),
            servicio || '',
            new Date().toISOString()
        );

    const cita = filaACita(
        sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(info.lastInsertRowid)
    );
    return { ok: true, cita };
}

function slotOcupado(fecha, hora, exceptId) {
    const row = exceptId
        ? sqlite
              .prepare(
                  `SELECT 1 AS n FROM ${C()}
                   WHERE dia = ? AND hora = ? AND estado = ? AND id != ? LIMIT 1`
              )
              .get(fecha, hora, ESTADO_CITAS.AGENDADA, exceptId)
        : sqlite
              .prepare(
                  `SELECT 1 AS n FROM ${C()}
                   WHERE dia = ? AND hora = ? AND estado = ? LIMIT 1`
              )
              .get(fecha, hora, ESTADO_CITAS.AGENDADA);
    return Boolean(row);
}

function citaPorId(id, telefono) {
    return filaACita(
        sqlite
            .prepare(
                `SELECT * FROM ${C()}
                 WHERE id = ? AND telefono = ? AND estado = ?`
            )
            .get(id, cifrarTelefono(telefono), ESTADO_CITAS.AGENDADA)
    );
}

function reagendarCita(id, telefono, { fecha, hora }) {
    const cita = citaPorId(id, telefono);
    if (!cita) return { ok: false, error: 'no_encontrada' };
    if (slotOcupado(fecha, hora, id)) {
        return { ok: false, error: 'ocupado' };
    }

    sqlite
        .prepare(
            `UPDATE ${C()}
             SET dia = ?, hora = ?, recordatorioEnviado = 0, recordatorioEn = NULL
             WHERE id = ?`
        )
        .run(fecha, hora, id);

    return { ok: true, cita: citaPorId(id, telefono) };
}

function citasPorTelefono(telefono) {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE telefono = ? AND estado = ?
             ORDER BY dia, hora`
        )
        .all(cifrarTelefono(telefono), ESTADO_CITAS.AGENDADA)
        .map(filaACita);
}

function citasPorFecha(fecha) {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE dia = ? AND estado = ?
             ORDER BY hora`
        )
        .all(fecha, ESTADO_CITAS.AGENDADA)
        .map(filaACita);
}

function cancelarCita(id, telefono) {
    const cita = filaACita(
        sqlite
            .prepare(
                `SELECT * FROM ${C()}
                 WHERE id = ? AND telefono = ? AND estado = ?`
            )
            .get(id, cifrarTelefono(telefono), ESTADO_CITAS.AGENDADA)
    );
    if (!cita) return { ok: false, error: 'no_encontrada' };

    sqlite
        .prepare(`UPDATE ${C()} SET estado = ?, canceladaEn = ? WHERE id = ?`)
        .run(ESTADO_CITAS.CANCELADA, new Date().toISOString(), id);

    cita.estado = ESTADO_CITAS.CANCELADA;
    cita.canceladaEn = new Date().toISOString();
    return { ok: true, cita };
}

function cancelarCitaPorId(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'folio' };

    const row = sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(n);
    if (!row) return { ok: false, error: 'no_existe' };

    const cita = filaACita(row);
    if (cita.estado !== ESTADO_CITAS.AGENDADA) {
        return { ok: false, error: 'estado', cita };
    }

    const cuando = new Date().toISOString();
    sqlite
        .prepare(`UPDATE ${C()} SET estado = ?, canceladaEn = ? WHERE id = ?`)
        .run(ESTADO_CITAS.CANCELADA, cuando, n);

    cita.estado = ESTADO_CITAS.CANCELADA;
    cita.canceladaEn = cuando;
    return { ok: true, cita };
}

function marcarCitasConcluidas(botId = botIdActual()) {
    const t = tablaCitas(botId);
    const filas = sqlite
        .prepare(`SELECT id, dia, hora FROM ${t} WHERE estado = ?`)
        .all(ESTADO_CITAS.AGENDADA);
    const upd = sqlite.prepare(`UPDATE ${t} SET estado = ? WHERE id = ?`);
    let n = 0;
    for (const f of filas) {
        if (citaYaPaso(f.dia, f.hora)) {
            upd.run(ESTADO_CITAS.CONCLUIDA, f.id);
            n += 1;
        }
    }
    return n;
}

function marcarCitasConcluidasTodas() {
    let n = 0;
    for (const id of BOT_IDS) n += marcarCitasConcluidas(id);
    if (n) console.log(`DB: ${n} cita(s) pasadas → concluida`);
    return n;
}

function citasAgendadas() {
    marcarCitasConcluidas();
    return sqlite
        .prepare(`SELECT * FROM ${C()} WHERE estado = ? ORDER BY dia, hora`)
        .all(ESTADO_CITAS.AGENDADA)
        .map(filaACita);
}

function citasConcluidas() {
    marcarCitasConcluidas();
    return sqlite
        .prepare(`SELECT * FROM ${C()} WHERE estado = ? ORDER BY dia DESC, hora DESC`)
        .all(ESTADO_CITAS.CONCLUIDA)
        .map(filaACita);
}

function citasCanceladas() {
    return sqlite
        .prepare(`SELECT * FROM ${C()} WHERE estado = ? ORDER BY dia DESC, hora DESC`)
        .all(ESTADO_CITAS.CANCELADA)
        .map(filaACita);
}

function citasPorEstado(estado) {
    if (estado === ESTADO_CITAS.AGENDADA || estado === ESTADO_CITAS.CONCLUIDA) {
        marcarCitasConcluidas();
    }
    return sqlite
        .prepare(`SELECT * FROM ${C()} WHERE estado = ? ORDER BY dia, hora`)
        .all(estado)
        .map(filaACita);
}

function resumenEstados() {
    marcarCitasConcluidas();
    const rows = sqlite
        .prepare(`SELECT estado, COUNT(*) AS n FROM ${C()} GROUP BY estado`)
        .all();
    const mapa = {
        [ESTADO_CITAS.AGENDADA]: 0,
        [ESTADO_CITAS.CANCELADA]: 0,
        [ESTADO_CITAS.CONCLUIDA]: 0
    };
    for (const r of rows) mapa[r.estado] = r.n;
    return mapa;
}

function listarFilas(botId = botIdActual()) {
    marcarCitasConcluidas(botId);
    const t = tablaCitas(botId);
    return sqlite
        .prepare(`SELECT id, name, hora, dia, estado FROM ${t} ORDER BY id`)
        .all()
        .map((r) => ({
            bot: safeBotId(botId),
            id: r.id,
            name: descifrarCampo(r.name),
            hora: r.hora,
            dia: r.dia,
            estado: r.estado
        }));
}

function marcarRecordatorio(id) {
    const info = sqlite
        .prepare(
            `UPDATE ${C()} SET recordatorioEnviado = 1, recordatorioEn = ? WHERE id = ?`
        )
        .run(new Date().toISOString(), id);
    return info.changes > 0;
}

function totalCitas() {
    marcarCitasConcluidas();
    return sqlite
        .prepare(`SELECT COUNT(*) AS n FROM ${C()} WHERE estado = ?`)
        .get(ESTADO_CITAS.AGENDADA).n;
}

/** Resumen de tablas por bot (para no revolver líneas). */
function resumenTablasBots() {
    return BOT_IDS.map((id) => {
        const tc = tablaCitas(id);
        const tk = tablaTickets(id);
        const citasN = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tc}`).get().n;
        const agendadas = sqlite
            .prepare(`SELECT COUNT(*) AS n FROM ${tc} WHERE estado = ?`)
            .get(ESTADO_CITAS.AGENDADA).n;
        const ticketsN = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tk}`).get().n;
        const abiertos = sqlite
            .prepare(`SELECT COUNT(*) AS n FROM ${tk} WHERE estado = ?`)
            .get(ESTADO_TICKETS.ABIERTO).n;
        return {
            bot: id,
            tabla_citas: tc,
            citas: citasN,
            agendadas,
            tabla_tickets: tk,
            tickets: ticketsN,
            tickets_abiertos: abiertos,
            activo_ahora: id === botIdActual() ? '← esta línea' : ''
        };
    });
}

function mapClienteBot(row) {
    if (!row) return null;
    return {
        id: row.id,
        telefono: descifrarCampo(row.telefono),
        nombre: descifrarCampo(row.nombre),
        negocio: descifrarCampo(row.negocio),
        fecha_pago: row.fecha_pago || '',
        pago_anterior: row.pago_anterior || '',
        actualizadoEn: row.actualizadoEn || ''
    };
}

function clienteBotPorId(id) {
    return mapClienteBot(
        sqlite.prepare(`SELECT * FROM clientesbots WHERE id = ?`).get(Number(id))
    );
}

function clienteBotPorTelefono(telefono) {
    if (!telefono) return null;
    const exact = sqlite
        .prepare(`SELECT * FROM clientesbots WHERE telefono = ? ORDER BY id DESC LIMIT 1`)
        .get(cifrarTelefono(telefono));
    if (exact) return mapClienteBot(exact);

    const diez = String(telefono).replace(/\D/g, '').slice(-10);
    if (diez.length < 10) return null;
    const rows = sqlite.prepare(`SELECT * FROM clientesbots ORDER BY id DESC`).all();
    for (const row of rows) {
        const tel = descifrarCampo(row.telefono);
        if (String(tel || '').replace(/\D/g, '').slice(-10) === diez) {
            return mapClienteBot(row);
        }
    }
    return null;
}

function upsertClienteBot({ telefono, nombre, negocio, fecha_pago, pago_anterior }) {
    const now = new Date().toISOString();
    const actual = clienteBotPorTelefono(telefono);
    if (actual) {
        const fecha =
            fecha_pago != null && String(fecha_pago).trim() !== ''
                ? String(fecha_pago).trim()
                : actual.fecha_pago;
        let anterior = pago_anterior;
        if (anterior == null || String(anterior).trim() === '') {
            anterior =
                fecha && fecha !== actual.fecha_pago
                    ? actual.fecha_pago || actual.pago_anterior
                    : actual.pago_anterior;
        }
        sqlite
            .prepare(
                `UPDATE clientesbots
                 SET nombre = ?, negocio = ?, fecha_pago = ?, pago_anterior = ?,
                     actualizadoEn = ?, telefono = ?
                 WHERE id = ?`
            )
            .run(
                cifrarNombre(nombre != null && String(nombre).trim() ? nombre : actual.nombre),
                cifrarTexto(negocio != null && String(negocio).trim() ? negocio : actual.negocio),
                fecha,
                String(anterior || ''),
                now,
                cifrarTelefono(telefono),
                actual.id
            );
        return { ok: true, creado: false, cliente: clienteBotPorId(actual.id) };
    }

    const info = sqlite
        .prepare(
            `INSERT INTO clientesbots
             (telefono, nombre, negocio, fecha_pago, pago_anterior, actualizadoEn)
             VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
            cifrarTelefono(telefono),
            cifrarNombre(nombre || ''),
            cifrarTexto(negocio || ''),
            fecha_pago || '',
            pago_anterior || '',
            now
        );
    return { ok: true, creado: true, cliente: clienteBotPorId(info.lastInsertRowid) };
}

function registrarPagoCliente(telefono, fechaNueva) {
    const actual = clienteBotPorTelefono(telefono);
    if (!actual) return { ok: false, error: 'no_existe' };
    return upsertClienteBot({
        telefono,
        nombre: actual.nombre,
        negocio: actual.negocio,
        fecha_pago: fechaNueva,
        pago_anterior: actual.fecha_pago || actual.pago_anterior
    });
}

function listarClientesBots() {
    return sqlite
        .prepare(`SELECT * FROM clientesbots ORDER BY id DESC`)
        .all()
        .map((row) => {
            const c = mapClienteBot(row);
            return {
                id: c.id,
                nombre: c.nombre,
                negocio: c.negocio,
                fecha_pago: c.fecha_pago,
                pago_anterior: c.pago_anterior
            };
        });
}

function mapPago(row) {
    if (!row) return null;
    return {
        id: row.id,
        folio: descifrarCampo(row.folio),
        telefono: descifrarCampo(row.telefono),
        nombre: descifrarCampo(row.nombre),
        negocio: descifrarCampo(row.negocio),
        monto: descifrarCampo(row.monto),
        fecha_pago: descifrarCampo(row.fecha_pago) || row.fecha_pago || '',
        pago_anterior: descifrarCampo(row.pago_anterior) || row.pago_anterior || '',
        notas: descifrarCampo(row.notas),
        archivo: descifrarCampo(row.archivo),
        mimetype: row.mimetype || '',
        estado: row.estado || 'pendiente',
        creadaEn: row.creadaEn,
        registradoEn: row.registradoEn || undefined
    };
}

function pagoPorId(id) {
    return mapPago(sqlite.prepare(`SELECT * FROM pagos WHERE id = ?`).get(Number(id)));
}

function crearPagoRegistrado({
    telefono,
    nombre,
    folio,
    negocio = '',
    monto = '',
    fecha_pago = '',
    pago_anterior = '',
    notas = ''
}) {
    const now = new Date().toISOString();
    const info = sqlite
        .prepare(
            `INSERT INTO pagos (
                folio, telefono, nombre, negocio, monto, fecha_pago, pago_anterior,
                notas, archivo, mimetype, estado, creadaEn, registradoEn
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?)`
        )
        .run(
            cifrarTexto(String(folio || '')),
            cifrarTelefono(telefono),
            cifrarNombre(nombre || ''),
            cifrarTexto(negocio || ''),
            cifrarTexto(String(monto || '')),
            cifrarTexto(String(fecha_pago || '')),
            cifrarTexto(String(pago_anterior || '')),
            cifrarTexto(notas || ''),
            'registrado',
            now,
            now
        );
    return { ok: true, pago: pagoPorId(info.lastInsertRowid) };
}

function listarPagos(limite = 30) {
    const n = Math.max(1, Math.min(100, Number(limite) || 30));
    return sqlite
        .prepare(`SELECT * FROM pagos ORDER BY id DESC LIMIT ?`)
        .all(n)
        .map(mapPago);
}

function borrarPago(id) {
    const n = Number(id);
    const actual = pagoPorId(n);
    if (!actual) return { ok: false };
    sqlite.prepare('DELETE FROM pagos WHERE id = ?').run(n);
    return { ok: true, pago: actual };
}

function borrarClienteBot(id) {
    const n = Number(id);
    const actual = clienteBotPorId(n);
    if (!actual) return { ok: false };
    sqlite.prepare('DELETE FROM clientesbots WHERE id = ?').run(n);
    return { ok: true, cliente: actual };
}

console.log('DB SQLite habilitada:', DB_PATH);
console.log('Credenciales cifradas AES-256-GCM:', credentials.CREDS_PATH);
console.log('Estados cita:', Object.values(ESTADO_CITAS).join(' | '));
console.log('Estados ticket:', Object.values(ESTADO_TICKETS).join(' | '));
console.log('Bot actual:', botIdActual(), '| tablas:', tablaCitas(), '+', tablaTickets());
console.log('Tablas por bot (sin mezclar):');
console.table(resumenTablasBots());
console.log(`Citas de ${botIdActual()}:`);
console.table(listarFilas());
console.log('Tabla clientesbots (nombre | negocio | fecha_pago | pago_anterior):');
console.table(listarClientesBots());

if (require.main === module) {
    console.log('citas.db listo (una tabla por bot).');
}

module.exports = {
    DB_PATH,
    BOT_IDS,
    ESTADO_CITAS,
    ESTADO_TICKETS,
    botIdActual,
    tablaCitas,
    tablaTickets,
    resumenTablasBots,
    crearCita,
    crearSolicitudAsesor,
    ultimaSolicitudPorTelefono,
    ticketPorId,
    cerrarTicket,
    ticketsAbiertos,
    ticketsCerrados,
    listarTickets,
    resumenTickets,
    slotOcupado,
    citasPorTelefono,
    citasPorFecha,
    cancelarCita,
    cancelarCitaPorId,
    citasAgendadas,
    citasConcluidas,
    citasCanceladas,
    citasPorEstado,
    marcarCitasConcluidas,
    marcarCitasConcluidasTodas,
    resumenEstados,
    marcarRecordatorio,
    totalCitas,
    listarFilas,
    citaPorId,
    reagendarCita,
    upsertClienteBot,
    clienteBotPorTelefono,
    clienteBotPorId,
    registrarPagoCliente,
    listarClientesBots,
    crearPagoRegistrado,
    pagoPorId,
    listarPagos,
    borrarPago,
    borrarClienteBot
};
