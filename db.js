const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const credentials = require('./credentials');
const { encrypt, decrypt, encryptDeterministic, isEncrypted } = require('./crypto_aes');
const { esFechaHoraPasada, citaYaPaso, minutosHastaCita, fechaHoyISO } = require('./indextime');

/** Estados posibles de una cita */
const ESTADO_CITAS = Object.freeze({
    PENDIENTE: 'pendiente',
    AGENDADA: 'agendada',
    CHANCE: 'chance',
    RECHAZADA: 'rechazada',
    CANCELADA: 'cancelada',
    CONCLUIDA: 'concluida'
});
const ESTADOS_OCUPAN_SLOT = Object.freeze([
    ESTADO_CITAS.PENDIENTE,
    ESTADO_CITAS.AGENDADA,
    ESTADO_CITAS.CHANCE
]);

/** Estados de tickets / solicitudes de asesor */
const ESTADO_TICKETS = Object.freeze({
    ABIERTO: 'abierto',
    CERRADO: 'cerrado'
});

/** Una tabla de citas y una de tickets por cada bot (sin mezclar líneas). */
const BOT_IDS = Object.freeze([
    'bot1',
    'bot2',
    'bot3',
    'bot4',
    'bot5',
    'bot6',
    'bot7',
    'bot8'
]);
const LLEGADA_TIMEOUT_MIN = 15;

const DB_PATH = credentials.dbPath();
const PAGOS_DB_PATH =
    process.env.PAGOS_DB_PATH ||
    path.join(path.dirname(DB_PATH), `${path.basename(DB_PATH, path.extname(DB_PATH))}_pagos.db`);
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

function tablaDisponibilidad(botId = botIdActual()) {
    return `disponibilidad_${safeBotId(botId)}`;
}

function sqlCrearCitas(nombre) {
    return `
    CREATE TABLE IF NOT EXISTS ${nombre} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        hora TEXT NOT NULL,
        horaFin TEXT NOT NULL DEFAULT '',
        dia TEXT NOT NULL,
        telefono TEXT NOT NULL DEFAULT '',
        servicio TEXT NOT NULL DEFAULT '',
        barbero TEXT NOT NULL DEFAULT '',
        estado TEXT NOT NULL DEFAULT 'agendada',
        creadaEn TEXT NOT NULL,
        canceladaEn TEXT,
        recordatorioEnviado INTEGER NOT NULL DEFAULT 0,
        recordatorioEn TEXT,
        llegadaPreguntada INTEGER NOT NULL DEFAULT 0,
        llegadaEstado TEXT NOT NULL DEFAULT '',
        folio INTEGER
    )`;
}

function sqlCrearBarberos() {
    return `
    CREATE TABLE IF NOT EXISTS barberos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL UNIQUE,
        dias TEXT NOT NULL,
        horaInicio TEXT NOT NULL,
        horaFin TEXT NOT NULL,
        telefono TEXT NOT NULL DEFAULT ''
    )`;
}

const HORARIOS_BARBEROS_SEED = Object.freeze([
    {
        id: 1,
        nombre: 'Hugo',
        dias: 'Lunes,Martes,Miércoles,Jueves,Viernes,Sábado,Domingo',
        horaInicio: '11:00',
        horaFin: '20:00',
        telefono: '3223487678'
    },
    {
        id: 2,
        nombre: 'Ricardo',
        dias: 'Lunes,Martes,Jueves,Viernes,Sábado,Domingo',
        horaInicio: '11:00',
        horaFin: '20:00',
        telefono: '6442367197'
    },
    {
        id: 3,
        nombre: 'Alex',
        dias: 'Lunes,Miércoles,Jueves,Viernes,Sábado,Domingo',
        horaInicio: '11:00',
        horaFin: '20:00',
        telefono: '3337272520'
    }
]);

function asegurarBarberos() {
    sqlite.exec(sqlCrearBarberos());
    const cols = sqlite.prepare(`PRAGMA table_info(barberos)`).all().map((c) => c.name);
    if (!cols.includes('telefono')) {
        sqlite.exec(`ALTER TABLE barberos ADD COLUMN telefono TEXT NOT NULL DEFAULT ''`);
    }
    sqlite.exec('BEGIN');
    sqlite.exec('DELETE FROM barberos');
    sqlite.exec(`DELETE FROM sqlite_sequence WHERE name = 'barberos'`);
    const ins = sqlite.prepare(
        `INSERT INTO barberos (id, nombre, dias, horaInicio, horaFin, telefono)
         VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const b of HORARIOS_BARBEROS_SEED) {
        ins.run(b.id, b.nombre, b.dias, b.horaInicio, b.horaFin, b.telefono || '');
    }
    sqlite.exec(`INSERT OR REPLACE INTO sqlite_sequence (name, seq) VALUES ('barberos', 3)`);
    sqlite.exec('COMMIT');
}

function horarioBarbero(nombre) {
    const row = sqlite
        .prepare(`SELECT nombre, dias, horaInicio, horaFin, telefono FROM barberos WHERE lower(nombre) = lower(?)`)
        .get(String(nombre || '').trim());
    return row || null;
}

function listarBarberos() {
    return sqlite
        .prepare(`SELECT nombre, dias, horaInicio, horaFin, telefono FROM barberos ORDER BY nombre`)
        .all();
}

function sqlCrearDisponibilidad(nombre) {
    return `
    CREATE TABLE IF NOT EXISTS ${nombre} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        barbero TEXT NOT NULL,
        dia TEXT NOT NULL,
        hora TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'libre',
        folio INTEGER,
        UNIQUE(barbero, dia, hora)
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

function sqlClientesAgenda() {
    return `
    CREATE TABLE IF NOT EXISTS clientes_agenda (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telefono TEXT NOT NULL,
        nombre TEXT NOT NULL DEFAULT '',
        negocio TEXT NOT NULL DEFAULT '',
        notas TEXT NOT NULL DEFAULT '',
        actualizadoEn TEXT NOT NULL DEFAULT ''
    )`;
}

function asegurarClientesBots() {
    sqlitePagos.exec(sqlclientesbots());
    const cols = columnasDeEn(sqlitePagos, 'clientesbots');
    const extras = [
        ['nombre', "TEXT NOT NULL DEFAULT ''"],
        ['negocio', "TEXT NOT NULL DEFAULT ''"],
        ['fecha_pago', "TEXT NOT NULL DEFAULT ''"],
        ['pago_anterior', "TEXT NOT NULL DEFAULT ''"],
        ['actualizadoEn', "TEXT NOT NULL DEFAULT ''"]
    ];
    for (const [name, def] of extras) {
        if (!cols.includes(name)) {
            sqlitePagos.exec(`ALTER TABLE clientesbots ADD COLUMN ${name} ${def}`);
        }
    }
}

function asegurarClientesAgenda() {
    sqlitePagos.exec(sqlClientesAgenda());
    const cols = columnasDeEn(sqlitePagos, 'clientes_agenda');
    const extras = [
        ['nombre', "TEXT NOT NULL DEFAULT ''"],
        ['negocio', "TEXT NOT NULL DEFAULT ''"],
        ['notas', "TEXT NOT NULL DEFAULT ''"],
        ['actualizadoEn', "TEXT NOT NULL DEFAULT ''"]
    ];
    for (const [name, def] of extras) {
        if (!cols.includes(name)) {
            sqlitePagos.exec(`ALTER TABLE clientes_agenda ADD COLUMN ${name} ${def}`);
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
    sqlitePagos.exec(sqlPagos());
    const cols = columnasDeEn(sqlitePagos, 'pagos');
    if (!cols.includes('folio')) {
        sqlitePagos.exec(`ALTER TABLE pagos ADD COLUMN folio TEXT NOT NULL DEFAULT ''`);
    }
}

if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, '');
}
if (!fs.existsSync(PAGOS_DB_PATH)) {
    fs.writeFileSync(PAGOS_DB_PATH, '');
}

const sqlite = new DatabaseSync(DB_PATH);
const sqlitePagos = new DatabaseSync(PAGOS_DB_PATH);
sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 8000;');
sqlitePagos.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 8000;');

function tablasExistenEn(db, nombre) {
    try {
        return Boolean(
            db
                .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
                .get(nombre)
        );
    } catch {
        return false;
    }
}

function tablasExisten(nombre) {
    return tablasExistenEn(sqlite, nombre);
}

function columnasDeEn(db, tabla) {
    try {
        return db.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name);
    } catch {
        return [];
    }
}

function columnasDe(tabla) {
    return columnasDeEn(sqlite, tabla);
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
        barbero: c.barbero || '',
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
            id, name, hora, dia, telefono, servicio, barbero, estado,
            creadaEn, canceladaEn, recordatorioEnviado, recordatorioEn
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                f.barbero,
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

function sqlIndicesCitas(nombre) {
    return `
    CREATE INDEX IF NOT EXISTS idx_${nombre}_dia_hora ON ${nombre} (dia, hora);
    CREATE INDEX IF NOT EXISTS idx_${nombre}_telefono ON ${nombre} (telefono);
    CREATE INDEX IF NOT EXISTS idx_${nombre}_estado ON ${nombre} (estado);
    CREATE INDEX IF NOT EXISTS idx_${nombre}_dia_estado ON ${nombre} (dia, estado);
    `;
}

function asegurarTablasPorBot() {
    for (const id of BOT_IDS) {
        sqlite.exec(sqlCrearCitas(tablaCitas(id)));
        sqlite.exec(sqlCrearTickets(tablaTickets(id)));
        sqlite.exec(sqlCrearDisponibilidad(tablaDisponibilidad(id)));
        const t = tablaCitas(id);
        const cols = columnasDe(t);
        if (!cols.includes('barbero')) {
            sqlite.exec(`ALTER TABLE ${t} ADD COLUMN barbero TEXT NOT NULL DEFAULT ''`);
        }
        if (!cols.includes('llegadaPreguntada')) {
            sqlite.exec(
                `ALTER TABLE ${t} ADD COLUMN llegadaPreguntada INTEGER NOT NULL DEFAULT 0`
            );
        }
        if (!cols.includes('llegadaEstado')) {
            sqlite.exec(`ALTER TABLE ${t} ADD COLUMN llegadaEstado TEXT NOT NULL DEFAULT ''`);
        }
        if (!cols.includes('horaFin')) {
            sqlite.exec(`ALTER TABLE ${t} ADD COLUMN horaFin TEXT NOT NULL DEFAULT ''`);
        }
        if (!cols.includes('folio')) {
            sqlite.exec(`ALTER TABLE ${t} ADD COLUMN folio INTEGER`);
            sqlite.exec(`UPDATE ${t} SET folio = id WHERE folio IS NULL`);
        }
        sqlite.exec(sqlIndicesCitas(t));
        try {
            require('./baileys/auth').asegurarAuthDir(id);
        } catch {
            /* auth dir es opcional si el módulo no está */
        }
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
    if (tablasExistenEn(sqlitePagos, 'clientesbots')) {
        const rows = sqlitePagos
            .prepare(`SELECT id, telefono, nombre, negocio FROM clientesbots`)
            .all();
        const upd = sqlitePagos.prepare(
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
    if (tablasExistenEn(sqlitePagos, 'clientes_agenda')) {
        const rows = sqlitePagos
            .prepare(`SELECT id, telefono, nombre, negocio, notas FROM clientes_agenda`)
            .all();
        const upd = sqlitePagos.prepare(
            `UPDATE clientes_agenda SET telefono = ?, nombre = ?, negocio = ?, notas = ? WHERE id = ?`
        );
        for (const row of rows) {
            const telefono = isEncrypted(row.telefono)
                ? row.telefono
                : cifrarTelefono(row.telefono);
            const nombre = isEncrypted(row.nombre) ? row.nombre : cifrarNombre(row.nombre);
            const negocio = isEncrypted(row.negocio) ? row.negocio : cifrarTexto(row.negocio);
            const notas = isEncrypted(row.notas) ? row.notas : cifrarTexto(row.notas);
            if (
                telefono !== row.telefono ||
                nombre !== row.nombre ||
                negocio !== row.negocio ||
                notas !== row.notas
            ) {
                upd.run(telefono, nombre, negocio, notas, row.id);
                n += 1;
            }
        }
    }
    if (n) console.log(`DB: ${n} registro(s) cifrados con AES-256-GCM.`);
}

function contarFilas(db, tabla) {
    try {
        return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get()?.n || 0);
    } catch {
        return 0;
    }
}

function migrarPrivadoADbPagos() {
    asegurarClientesBots();
    asegurarClientesAgenda();
    asegurarPagos();

    if (tablasExistenEn(sqlite, 'clientesbots')) {
        const origen = sqlite.prepare(`SELECT * FROM clientesbots ORDER BY id`).all();
        const destinoN = contarFilas(sqlitePagos, 'clientesbots');
        if (origen.length && destinoN < origen.length) {
            const ins = sqlitePagos.prepare(
                `INSERT OR REPLACE INTO clientesbots
                 (id, telefono, nombre, negocio, fecha_pago, pago_anterior, actualizadoEn)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
            );
            sqlitePagos.exec('BEGIN');
            try {
                for (const row of origen) {
                    ins.run(
                        row.id,
                        row.telefono || '',
                        row.nombre || '',
                        row.negocio || '',
                        row.fecha_pago || '',
                        row.pago_anterior || '',
                        row.actualizadoEn || ''
                    );
                }
                sqlitePagos.exec('COMMIT');
                console.log(`DB: clientesbots migrado a ${PAGOS_DB_PATH} (${origen.length}).`);
            } catch (err) {
                sqlitePagos.exec('ROLLBACK');
                throw err;
            }
        }
        if (contarFilas(sqlitePagos, 'clientesbots') >= origen.length) {
            sqlite.exec('DROP TABLE IF EXISTS clientesbots');
        }

        const agendaN = contarFilas(sqlitePagos, 'clientes_agenda');
        if (origen.length && agendaN < origen.length) {
            const insAgenda = sqlitePagos.prepare(
                `INSERT OR IGNORE INTO clientes_agenda
                 (telefono, nombre, negocio, notas, actualizadoEn)
                 VALUES (?, ?, ?, ?, ?)`
            );
            sqlitePagos.exec('BEGIN');
            try {
                for (const row of origen) {
                    insAgenda.run(
                        row.telefono || '',
                        row.nombre || '',
                        row.negocio || '',
                        '',
                        row.actualizadoEn || ''
                    );
                }
                sqlitePagos.exec('COMMIT');
                console.log(`DB: clientes_agenda inicializada desde clientesbots (${origen.length}).`);
            } catch (err) {
                sqlitePagos.exec('ROLLBACK');
                throw err;
            }
        }
    }

    if (tablasExistenEn(sqlite, 'pagos')) {
        const origen = sqlite.prepare(`SELECT * FROM pagos ORDER BY id`).all();
        const destinoN = contarFilas(sqlitePagos, 'pagos');
        if (origen.length && destinoN < origen.length) {
            const ins = sqlitePagos.prepare(
                `INSERT OR REPLACE INTO pagos
                 (id, folio, telefono, nombre, negocio, monto, fecha_pago, pago_anterior,
                  notas, archivo, mimetype, estado, creadaEn, registradoEn)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            sqlitePagos.exec('BEGIN');
            try {
                for (const row of origen) {
                    ins.run(
                        row.id,
                        row.folio || '',
                        row.telefono || '',
                        row.nombre || '',
                        row.negocio || '',
                        row.monto || '',
                        row.fecha_pago || '',
                        row.pago_anterior || '',
                        row.notas || '',
                        row.archivo || '',
                        row.mimetype || '',
                        row.estado || 'pendiente',
                        row.creadaEn || '',
                        row.registradoEn || ''
                    );
                }
                sqlitePagos.exec('COMMIT');
                console.log(`DB: pagos migrado a ${PAGOS_DB_PATH} (${origen.length}).`);
            } catch (err) {
                sqlitePagos.exec('ROLLBACK');
                throw err;
            }
        }
        if (contarFilas(sqlitePagos, 'pagos') >= origen.length) {
            sqlite.exec('DROP TABLE IF EXISTS pagos');
        }
    }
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
    asegurarBarberos();
    migrarPrivadoADbPagos();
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

/** Solo Ajustech (bot1) escribe tickets. Los demás bots no abren ni cierran. */
function ticketsHabilitados(botId = botIdActual()) {
    return safeBotId(botId) === 'bot1';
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
        barbero: row.barbero || '',
        estado: row.estado,
        creadaEn: row.creadaEn,
        canceladaEn: row.canceladaEn || undefined,
        recordatorioEnviado: Boolean(row.recordatorioEnviado),
        recordatorioEn: row.recordatorioEn || undefined,
        llegadaPreguntada: Boolean(row.llegadaPreguntada),
        llegadaEstado: row.llegadaEstado || '',
        horaFin: row.horaFin || '',
        folio: row.folio != null && row.folio !== '' ? Number(row.folio) : row.id
    };
}

function folioDe(c) {
    if (!c) return '—';
    if (c.folio != null && c.folio !== '') return Number(c.folio);
    return c.id;
}

function siguienteFolio(dia) {
    if (botIdActual() === 'bot2') {
        const row = sqlite.prepare(`SELECT MAX(COALESCE(folio, id)) AS n FROM ${C()}`).get();
        const n = Number(row && row.n);
        return Number.isFinite(n) && n > 0 ? n + 1 : 1;
    }
    const day = String(dia || fechaHoyISO());
    const ocupan = estadosOcupanSql();
    const row = sqlite
        .prepare(
            `SELECT MAX(folio) AS n FROM ${C()}
             WHERE dia = ? AND estado IN (${ocupan}) AND folio IS NOT NULL`
        )
        .get(day);
    const n = Number(row && row.n);
    return Number.isFinite(n) && n > 0 ? n + 1 : 1;
}

function mapSolicitud(row) {
    if (!row) return null;
    const nombre = descifrarCampo(row.name);
    return {
        id: row.id,
        folio: row.id,
        botId: botIdActual(),
        name: nombre,
        nombre,
        descripcion: descifrarCampo(row.descripcion),
        telefono: descifrarCampo(row.telefono),
        creadaEn: row.creadaEn,
        estado: row.estado || ESTADO_TICKETS.ABIERTO,
        cerradaEn: row.cerradaEn || undefined
    };
}

function asegurarSchemaTickets(botId = botIdActual()) {
    const t = tablaTickets(botId);
    sqlite.exec(sqlCrearTickets(t));
    const cols = columnasDe(t);
    if (!cols.includes('name')) {
        sqlite.exec(`ALTER TABLE ${t} ADD COLUMN name TEXT NOT NULL DEFAULT ''`);
    }
    if (!cols.includes('estado')) {
        sqlite.exec(
            `ALTER TABLE ${t} ADD COLUMN estado TEXT NOT NULL DEFAULT '${ESTADO_TICKETS.ABIERTO}'`
        );
    }
    if (!cols.includes('descripcion')) {
        sqlite.exec(`ALTER TABLE ${t} ADD COLUMN descripcion TEXT NOT NULL DEFAULT ''`);
    }
    if (!cols.includes('telefono')) {
        sqlite.exec(`ALTER TABLE ${t} ADD COLUMN telefono TEXT NOT NULL DEFAULT ''`);
    }
    if (!cols.includes('creadaEn')) {
        sqlite.exec(`ALTER TABLE ${t} ADD COLUMN creadaEn TEXT NOT NULL DEFAULT ''`);
    }
    if (!cols.includes('cerradaEn')) {
        sqlite.exec(`ALTER TABLE ${t} ADD COLUMN cerradaEn TEXT`);
    }
    return t;
}

function listarTicketsFilas(botId = botIdActual()) {
    asegurarSchemaTickets(botId);
    return sqlite
        .prepare(`SELECT id, name, estado, telefono, creadaEn, cerradaEn FROM ${tablaTickets(botId)} ORDER BY id DESC`)
        .all()
        .map((r) => ({
            folio: r.id,
            name: descifrarCampo(r.name),
            estado: r.estado || ESTADO_TICKETS.ABIERTO,
            telefono: String(descifrarCampo(r.telefono) || '')
                .replace(/\D/g, '')
                .slice(-10) || '—',
            creadaEn: r.creadaEn || '',
            cerradaEn: r.cerradaEn || ''
        }));
}

function crearSolicitudAsesor({ telefono, nombre, descripcion }) {
    if (!ticketsHabilitados()) {
        console.log('Ticket omitido: solo Ajustech usa tickets');
        return {
            id: null,
            folio: '—',
            botId: botIdActual(),
            name: String(nombre || 'Cliente').trim() || 'Cliente',
            nombre: String(nombre || 'Cliente').trim() || 'Cliente',
            descripcion: String(descripcion || '').trim(),
            telefono: String(telefono || '').trim(),
            creadaEn: new Date().toISOString(),
            estado: '',
            sinTicket: true
        };
    }
    asegurarSchemaTickets();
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

    const ticket = mapSolicitud(row);
    console.log(
        `Ticket DB creado folio=${ticket.folio} name=${ticket.name} estado=${ticket.estado}`
    );
    return ticket;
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

/**
 * Abre ticket si no hay uno abierto para ese chat.
 * Garantiza folio (id), name y estado=abierto en tickets_{bot}.
 */
function asegurarTicketAbierto({ telefono, nombre, descripcion }) {
    if (!ticketsHabilitados()) {
        return { ok: false, error: 'tickets_solo_ajustech' };
    }
    const tel = String(telefono || '').trim();
    if (!tel) return { ok: false, error: 'telefono' };
    const abierta = ultimaSolicitudPorTelefono(tel);
    if (abierta && abierta.estado === ESTADO_TICKETS.ABIERTO) {
        return { ok: true, creado: false, ticket: abierta };
    }
    const ticket = crearSolicitudAsesor({
        telefono: tel,
        nombre: String(nombre || 'Cliente').trim() || 'Cliente',
        descripcion:
            String(descripcion || 'Atención / chat con bot pausado').trim() ||
            'Atención / chat con bot pausado'
    });
    return { ok: true, creado: true, ticket };
}

function cerrarTicket(id) {
    if (!ticketsHabilitados()) return { ok: false, error: 'tickets_solo_ajustech' };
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
    const ticket = ticketPorId(n);
    console.log(
        `Ticket DB cerrado folio=${ticket.folio} name=${ticket.name} estado=${ticket.estado}`
    );
    return { ok: true, ticket };
}

function cerrarTicketsAbiertosPorTelefono(telefono) {
    if (!ticketsHabilitados()) return { ok: false, error: 'tickets_solo_ajustech', cerrados: [] };
    if (!telefono) return { ok: false, error: 'telefono', cerrados: [] };
    const abiertas = sqlite
        .prepare(`SELECT id FROM ${K()} WHERE telefono = ? AND estado = ?`)
        .all(cifrarTelefono(telefono), ESTADO_TICKETS.ABIERTO);
    // también por últimos 10 dígitos
    const diez = String(telefono).replace(/\D/g, '').slice(-10);
    const cerrados = [];
    const ids = new Set(abiertas.map((r) => r.id));
    if (diez.length === 10) {
        for (const row of sqlite
            .prepare(`SELECT id, telefono, estado FROM ${K()} WHERE estado = ?`)
            .all(ESTADO_TICKETS.ABIERTO)) {
            const tel = descifrarCampo(row.telefono);
            if (String(tel || '').replace(/\D/g, '').slice(-10) === diez) ids.add(row.id);
        }
    }
    for (const id of ids) {
        const r = cerrarTicket(id);
        if (r.ok) cerrados.push(r.ticket);
    }
    return { ok: true, cerrados };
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

function estadosOcupanSql() {
    return ESTADOS_OCUPAN_SLOT.map((e) => `'${e}'`).join(', ');
}

function hhmmAMinutos(hhmm) {
    const [hh, mm] = String(hhmm || '00:00').split(':').map(Number);
    return (hh || 0) * 60 + (mm || 0);
}

function minutosServicioCita(servicio) {
    const t = String(servicio || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    if (t.includes('premium')) return 80;
    if (t.includes('tinte')) return 40;
    if (t.includes('barba') && t.includes('corte')) return 40;
    return 20;
}

function finMinutosCita(c) {
    if (c.horaFin && /^\d{1,2}:\d{2}$/.test(c.horaFin)) return hhmmAMinutos(c.horaFin);
    return hhmmAMinutos(c.hora) + minutosServicioCita(c.servicio);
}

/** true si [a0,a1) se cruza con [b0,b1) */
function rangosCruzan(a0, a1, b0, b1) {
    return a0 < b1 && b0 < a1;
}

function cruceHorarioBarbero({ barbero, fecha, inicioMin, finMin, exceptId }) {
    const barber = String(barbero || '').trim();
    if (!barber || !fecha) return null;
    const rows = sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE dia = ? AND barbero = ? AND estado IN (${estadosOcupanSql()})`
        )
        .all(fecha, barber)
        .map(filaACita);
    for (const c of rows) {
        if (exceptId && Number(c.id) === Number(exceptId)) continue;
        if (rangosCruzan(inicioMin, finMin, hhmmAMinutos(c.hora), finMinutosCita(c))) {
            return c;
        }
    }
    return null;
}

function crearChance({ telefono, nombre, fecha, hora, horaFin, servicio, barbero }) {
    const cruce = cruceHorarioBarbero({
        barbero,
        fecha,
        inicioMin: hhmmAMinutos(hora),
        finMin: hhmmAMinutos(horaFin)
    });
    if (cruce) {
        return { ok: false, error: 'ocupado', cruce };
    }
    const folio = siguienteFolio(fecha);
    const info = sqlite
        .prepare(
            `INSERT INTO ${C()} (name, hora, horaFin, dia, telefono, servicio, barbero, estado, creadaEn, folio)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            cifrarNombre(nombre),
            hora,
            horaFin || '',
            fecha,
            cifrarTelefono(telefono || 'walk-in'),
            servicio || '',
            String(barbero || '').trim(),
            ESTADO_CITAS.CHANCE,
            new Date().toISOString(),
            folio
        );
    const cita = filaACita(
        sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(info.lastInsertRowid)
    );
    return { ok: true, cita };
}

function crearCita({ telefono, nombre, fecha, hora, servicio, barbero, estado }) {
    const inicio = hhmmAMinutos(hora);
    const fin = inicio + minutosServicioCita(servicio);
    const cruce = cruceHorarioBarbero({
        barbero,
        fecha,
        inicioMin: inicio,
        finMin: fin
    });
    if (cruce || slotOcupado(fecha, hora, undefined, barbero)) {
        return { ok: false, error: 'ocupado' };
    }
    const est =
        botIdActual() === 'bot2'
            ? ESTADO_CITAS.AGENDADA
            : estado === ESTADO_CITAS.PENDIENTE
              ? ESTADO_CITAS.PENDIENTE
              : ESTADO_CITAS.AGENDADA;

    const folio = siguienteFolio(fecha);
    const info = sqlite
        .prepare(
            `INSERT INTO ${C()} (name, hora, dia, telefono, servicio, barbero, estado, creadaEn, folio)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            cifrarNombre(nombre),
            hora,
            fecha,
            cifrarTelefono(telefono),
            servicio || '',
            String(barbero || '').trim(),
            est,
            new Date().toISOString(),
            folio
        );

    const cita = filaACita(
        sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(info.lastInsertRowid)
    );
    return { ok: true, cita };
}

function slotOcupado(fecha, hora, exceptId, barbero) {
    const barber = String(barbero || '').trim();
    const ocupan = estadosOcupanSql();
    let row = null;
    if (barber) {
        row = exceptId
            ? sqlite
                  .prepare(
                      `SELECT 1 AS n FROM ${C()}
                       WHERE dia = ? AND hora = ? AND estado IN (${ocupan}) AND barbero = ? AND id != ? LIMIT 1`
                  )
                  .get(fecha, hora, barber, exceptId)
            : sqlite
                  .prepare(
                      `SELECT 1 AS n FROM ${C()}
                       WHERE dia = ? AND hora = ? AND estado IN (${ocupan}) AND barbero = ? LIMIT 1`
                  )
                  .get(fecha, hora, barber);
    } else {
        row = exceptId
            ? sqlite
                  .prepare(
                      `SELECT 1 AS n FROM ${C()}
                       WHERE dia = ? AND hora = ? AND estado IN (${ocupan}) AND id != ? LIMIT 1`
                  )
                  .get(fecha, hora, exceptId)
            : sqlite
                  .prepare(
                      `SELECT 1 AS n FROM ${C()}
                       WHERE dia = ? AND hora = ? AND estado IN (${ocupan}) LIMIT 1`
                  )
                  .get(fecha, hora);
    }
    return Boolean(row);
}

function citaPorId(id, telefono) {
    return filaACita(
        sqlite
            .prepare(
                `SELECT * FROM ${C()}
                 WHERE id = ? AND telefono = ? AND estado IN (${estadosOcupanSql()})`
            )
            .get(id, cifrarTelefono(telefono))
    );
}

function reagendarCita(id, telefono, { fecha, hora, barbero }) {
    const cita = citaPorId(id, telefono);
    if (!cita) return { ok: false, error: 'no_encontrada' };
    const barber = String(barbero || cita.barbero || '').trim();
    if (slotOcupado(fecha, hora, id, barber)) {
        return { ok: false, error: 'ocupado' };
    }

    sqlite
        .prepare(
            `UPDATE ${C()}
             SET dia = ?, hora = ?, barbero = ?, recordatorioEnviado = 0, recordatorioEn = NULL
             WHERE id = ?`
        )
        .run(fecha, hora, barber, id);

    return { ok: true, cita: citaPorId(id, telefono) };
}

function citasPorTelefono(telefono) {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE telefono = ? AND estado IN (${estadosOcupanSql()})
             ORDER BY dia, hora`
        )
        .all(cifrarTelefono(telefono))
        .map(filaACita);
}

function citasPorFecha(fecha) {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE dia = ? AND estado IN (${estadosOcupanSql()})
             ORDER BY hora`
        )
        .all(fecha)
        .map(filaACita);
}

function citasEntreDias(desde, hasta) {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE dia >= ? AND dia <= ?
             ORDER BY dia, hora, id`
        )
        .all(String(desde || ''), String(hasta || ''))
        .map(filaACita);
}

function citasPendientes() {
    return sqlite
        .prepare(`SELECT * FROM ${C()} WHERE estado = ? ORDER BY dia, hora, id`)
        .all(ESTADO_CITAS.PENDIENTE)
        .map(filaACita);
}

function D() {
    return tablaDisponibilidad();
}

function upsertDisponibilidad({ barbero, dia, hora, estado, folio }) {
    const barber = String(barbero || '').trim();
    const day = String(dia || '').trim();
    const hh = String(hora || '').trim();
    if (!barber || !day || !hh) return { ok: false };
    sqlite
        .prepare(
            `INSERT INTO ${D()} (barbero, dia, hora, estado, folio)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(barbero, dia, hora)
             DO UPDATE SET estado = excluded.estado, folio = excluded.folio`
        )
        .run(barber, day, hh, String(estado || 'libre'), folio == null ? null : Number(folio));
    return { ok: true };
}

function listarDisponibilidad(dia, barbero) {
    const day = String(dia || '').trim();
    if (!day) return [];
    const barber = String(barbero || '').trim();
    const rows = barber
        ? sqlite
              .prepare(
                  `SELECT barbero, dia, hora, estado, folio FROM ${D()}
                   WHERE dia = ? AND barbero = ? ORDER BY hora`
              )
              .all(day, barber)
        : sqlite
              .prepare(
                  `SELECT barbero, dia, hora, estado, folio FROM ${D()}
                   WHERE dia = ? ORDER BY hora, barbero`
              )
              .all(day);
    return rows.map((r) => ({
        barbero: r.barbero,
        dia: r.dia,
        hora: r.hora,
        estado: r.estado || 'libre',
        folio: r.folio == null ? null : Number(r.folio)
    }));
}

function confirmarCitaPendiente(id, barbero) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'folio' };
    const cita = citaPorFolio(n);
    if (!cita) return { ok: false, error: 'no_existe' };
    if (cita.estado !== ESTADO_CITAS.PENDIENTE) {
        return { ok: false, error: 'estado', cita };
    }
    const barber = String(barbero || cita.barbero || '').trim();
    sqlite
        .prepare(`UPDATE ${C()} SET estado = ?, barbero = ? WHERE id = ?`)
        .run(ESTADO_CITAS.AGENDADA, barber, cita.id);
    return { ok: true, cita: filaACita(sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(cita.id)) };
}

function rechazarCitaPendiente(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'folio' };
    const cita = citaPorFolio(n);
    if (!cita) return { ok: false, error: 'no_existe' };
    if (cita.estado !== ESTADO_CITAS.PENDIENTE) {
        return { ok: false, error: 'estado', cita };
    }
    sqlite
        .prepare(`UPDATE ${C()} SET estado = ?, canceladaEn = ? WHERE id = ?`)
        .run(ESTADO_CITAS.RECHAZADA, new Date().toISOString(), cita.id);
    return { ok: true, cita: filaACita(sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(cita.id)) };
}

function cancelarCita(id, telefono) {
    const cita = filaACita(
        sqlite
            .prepare(
                `SELECT * FROM ${C()}
                 WHERE id = ? AND telefono = ? AND estado IN (${estadosOcupanSql()})`
            )
            .get(id, cifrarTelefono(telefono))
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

    const cita = citaPorFolio(n);
    if (!cita) return { ok: false, error: 'no_existe' };
    if (!ESTADOS_OCUPAN_SLOT.includes(cita.estado)) {
        return { ok: false, error: 'estado', cita };
    }

    const cuando = new Date().toISOString();
    sqlite
        .prepare(`UPDATE ${C()} SET estado = ?, canceladaEn = ? WHERE id = ?`)
        .run(ESTADO_CITAS.CANCELADA, cuando, cita.id);

    cita.estado = ESTADO_CITAS.CANCELADA;
    cita.canceladaEn = cuando;
    return { ok: true, cita };
}

function marcarCitasConcluidas(botId = botIdActual()) {
    const t = tablaCitas(botId);
    const filas = sqlite
        .prepare(
            `SELECT id, dia, hora, llegadaEstado, llegadaPreguntada FROM ${t} WHERE estado = ?`
        )
        .all(ESTADO_CITAS.AGENDADA);
    const upd = sqlite.prepare(`UPDATE ${t} SET estado = ? WHERE id = ?`);
    let n = 0;
    for (const f of filas) {
        if (!citaYaPaso(f.dia, f.hora)) continue;
        const llegada = String(f.llegadaEstado || '');
        if (llegada === 'llego' || llegada === 'liberado') {
            upd.run(ESTADO_CITAS.CONCLUIDA, f.id);
            n += 1;
            continue;
        }
        // no_llego: espera SI/NO de ¿liberar espacio? No cerrar.
        if (llegada === 'no_llego') continue;
        const min = minutosHastaCita(f.dia, f.hora);
        const diaVencido = String(f.dia || '') < fechaHoyISO();
        if (diaVencido || min <= -LLEGADA_TIMEOUT_MIN) {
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
        [ESTADO_CITAS.PENDIENTE]: 0,
        [ESTADO_CITAS.AGENDADA]: 0,
        [ESTADO_CITAS.RECHAZADA]: 0,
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
        .prepare(`SELECT id, folio, name, hora, dia, estado FROM ${t} ORDER BY id`)
        .all()
        .map((r) => ({
            bot: safeBotId(botId),
            id: r.id,
            folio: r.folio != null ? Number(r.folio) : r.id,
            name: descifrarCampo(r.name),
            hora: r.hora,
            dia: r.dia,
            estado: r.estado
        }));
}

function citaPorFolio(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return null;
    if (botIdActual() === 'bot2') {
        const porFolio = sqlite
            .prepare(`SELECT * FROM ${C()} WHERE folio = ? ORDER BY id DESC LIMIT 1`)
            .get(n);
        if (porFolio) return filaACita(porFolio);
        return filaACita(sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(n));
    }
    const ocupan = estadosOcupanSql();
    const hoy = fechaHoyISO();
    let row = sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE folio = ? AND dia = ? AND estado IN (${ocupan})
             ORDER BY id DESC LIMIT 1`
        )
        .get(n, hoy);
    if (row) return filaACita(row);
    row = sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE folio = ? AND estado IN (${ocupan})
             ORDER BY dia DESC, id DESC LIMIT 1`
        )
        .get(n);
    if (row) return filaACita(row);
    return filaACita(sqlite.prepare(`SELECT * FROM ${C()} WHERE id = ?`).get(n));
}

function limpiarChances(dia) {
    const t = C();
    const d = D();
    const day = dia ? String(dia) : '';
    const where = day ? ' WHERE estado = ? AND dia = ?' : ' WHERE estado = ?';
    const args = day ? [ESTADO_CITAS.CHANCE, day] : [ESTADO_CITAS.CHANCE];
    const info = sqlite.prepare(`DELETE FROM ${t}${where}`).run(...args);
    try {
        if (day) {
            sqlite.prepare(`DELETE FROM ${d} WHERE folio IS NOT NULL AND dia = ?`).run(day);
        }
    } catch {
        /* disponibilidad opcional */
    }
    return { ok: true, borrados: info.changes || 0, dia: day || 'todos' };
}

function resetFoliosDia(dia = fechaHoyISO()) {
    return limpiarChances(dia);
}

function citasEsperaLlegada() {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE estado = ?
               AND llegadaPreguntada = 1
               AND llegadaEstado IN ('preguntado', 'no_llego')`
        )
        .all(ESTADO_CITAS.AGENDADA)
        .map(filaACita);
}

function citasPendientesLlegada() {
    return sqlite
        .prepare(
            `SELECT * FROM ${C()}
             WHERE estado = ?
               AND (llegadaPreguntada IS NULL OR llegadaPreguntada = 0)`
        )
        .all(ESTADO_CITAS.AGENDADA)
        .map(filaACita)
        .filter((c) => citaYaPaso(c.fecha, c.hora));
}

function marcarLlegadaPreguntada(id) {
    const info = sqlite
        .prepare(
            `UPDATE ${C()} SET llegadaPreguntada = 1, llegadaEstado = 'preguntado' WHERE id = ?`
        )
        .run(id);
    return info.changes > 0;
}

function marcarLlegadaEstado(id, estado) {
    const info = sqlite
        .prepare(`UPDATE ${C()} SET llegadaEstado = ?, llegadaPreguntada = 1 WHERE id = ?`)
        .run(String(estado || ''), id);
    return info.changes > 0;
}

function marcarCitaConcluida(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'folio' };
    const cita = citaPorFolio(n);
    if (!cita) return { ok: false, error: 'no_existe' };
    if (cita.estado !== ESTADO_CITAS.AGENDADA) {
        return { ok: false, error: 'estado', cita };
    }
    sqlite
        .prepare(`UPDATE ${C()} SET estado = ? WHERE id = ?`)
        .run(ESTADO_CITAS.CONCLUIDA, n);
    cita.estado = ESTADO_CITAS.CONCLUIDA;
    return { ok: true, cita };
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

function mapClienteAgenda(row) {
    if (!row) return null;
    return {
        id: row.id,
        telefono: descifrarCampo(row.telefono),
        nombre: descifrarCampo(row.nombre),
        negocio: descifrarCampo(row.negocio),
        notas: descifrarCampo(row.notas),
        actualizadoEn: row.actualizadoEn || ''
    };
}

function clienteBotPorId(id) {
    return mapClienteBot(
        sqlitePagos.prepare(`SELECT * FROM clientesbots WHERE id = ?`).get(Number(id))
    );
}

function clienteBotPorTelefono(telefono) {
    if (!telefono) return null;
    const exact = sqlitePagos
        .prepare(`SELECT * FROM clientesbots WHERE telefono = ? ORDER BY id DESC LIMIT 1`)
        .get(cifrarTelefono(telefono));
    if (exact) return mapClienteBot(exact);

    const diez = String(telefono).replace(/\D/g, '').slice(-10);
    if (diez.length < 10) return null;
    const rows = sqlitePagos.prepare(`SELECT * FROM clientesbots ORDER BY id DESC`).all();
    for (const row of rows) {
        const tel = descifrarCampo(row.telefono);
        if (String(tel || '').replace(/\D/g, '').slice(-10) === diez) {
            return mapClienteBot(row);
        }
    }
    return null;
}

function normalizarNombreClave(nombre) {
    return String(nombre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function clienteBotPorNombre(nombre) {
    const clave = normalizarNombreClave(nombre);
    if (!clave || clave.length < 2) return null;
    const rows = sqlitePagos.prepare(`SELECT * FROM clientesbots ORDER BY id DESC`).all();
    for (const row of rows) {
        const actual = mapClienteBot(row);
        if (normalizarNombreClave(actual?.nombre) === clave) {
            return actual;
        }
    }
    return null;
}

function buscarClientesBots(nombre, limite = 5) {
    const clave = normalizarNombreClave(nombre);
    if (!clave || clave.length < 2) return [];
    const vistos = new Set();
    const out = [];
    const rows = sqlitePagos.prepare(`SELECT * FROM clientesbots ORDER BY id DESC`).all();
    for (const row of rows) {
        const actual = mapClienteBot(row);
        const nombreActual = normalizarNombreClave(actual?.nombre);
        if (!nombreActual || !nombreActual.includes(clave)) continue;
        if (vistos.has(actual.id)) continue;
        vistos.add(actual.id);
        out.push(actual);
        if (out.length >= limite) break;
    }
    return out;
}

function clienteAgendaPorId(id) {
    return mapClienteAgenda(
        sqlitePagos.prepare(`SELECT * FROM clientes_agenda WHERE id = ?`).get(Number(id))
    );
}

function clienteAgendaPorTelefono(telefono) {
    if (!telefono) return null;
    const exact = sqlitePagos
        .prepare(`SELECT * FROM clientes_agenda WHERE telefono = ? ORDER BY id DESC LIMIT 1`)
        .get(cifrarTelefono(telefono));
    if (exact) return mapClienteAgenda(exact);

    const diez = String(telefono).replace(/\D/g, '').slice(-10);
    if (diez.length < 10) return null;
    const rows = sqlitePagos.prepare(`SELECT * FROM clientes_agenda ORDER BY id DESC`).all();
    for (const row of rows) {
        const tel = descifrarCampo(row.telefono);
        if (String(tel || '').replace(/\D/g, '').slice(-10) === diez) {
            return mapClienteAgenda(row);
        }
    }
    return null;
}

function clienteAgendaPorNombre(nombre) {
    const clave = normalizarNombreClave(nombre);
    if (!clave || clave.length < 2) return null;
    const rows = sqlitePagos.prepare(`SELECT * FROM clientes_agenda ORDER BY id DESC`).all();
    for (const row of rows) {
        const actual = mapClienteAgenda(row);
        if (normalizarNombreClave(actual?.nombre) === clave) {
            return actual;
        }
    }
    return null;
}

function buscarClientesAgenda(nombre, limite = 5) {
    const clave = normalizarNombreClave(nombre);
    if (!clave || clave.length < 2) return [];
    const vistos = new Set();
    const out = [];
    const rows = sqlitePagos.prepare(`SELECT * FROM clientes_agenda ORDER BY id DESC`).all();
    for (const row of rows) {
        const actual = mapClienteAgenda(row);
        const nombreActual = normalizarNombreClave(actual?.nombre);
        if (!nombreActual || !nombreActual.includes(clave)) continue;
        if (vistos.has(actual.id)) continue;
        vistos.add(actual.id);
        out.push(actual);
        if (out.length >= limite) break;
    }
    return out;
}

function upsertClienteAgenda({ telefono, nombre, negocio, notas }) {
    const now = new Date().toISOString();
    const actual = clienteAgendaPorTelefono(telefono);
    if (actual) {
        sqlitePagos
            .prepare(
                `UPDATE clientes_agenda
                 SET nombre = ?, negocio = ?, notas = ?, actualizadoEn = ?, telefono = ?
                 WHERE id = ?`
            )
            .run(
                cifrarNombre(nombre != null && String(nombre).trim() ? nombre : actual.nombre),
                cifrarTexto(negocio != null && String(negocio).trim() ? negocio : actual.negocio),
                cifrarTexto(notas != null && String(notas).trim() ? notas : actual.notas),
                now,
                cifrarTelefono(telefono),
                actual.id
            );
        return { ok: true, creado: false, cliente: clienteAgendaPorId(actual.id) };
    }

    const info = sqlitePagos
        .prepare(
            `INSERT INTO clientes_agenda
             (telefono, nombre, negocio, notas, actualizadoEn)
             VALUES (?, ?, ?, ?, ?)`
        )
        .run(
            cifrarTelefono(telefono),
            cifrarNombre(nombre || ''),
            cifrarTexto(negocio || ''),
            cifrarTexto(notas || ''),
            now
        );
    return { ok: true, creado: true, cliente: clienteAgendaPorId(info.lastInsertRowid) };
}

function listarClientesAgenda() {
    return sqlitePagos
        .prepare(`SELECT * FROM clientes_agenda ORDER BY id DESC`)
        .all()
        .map((row) => {
            const c = mapClienteAgenda(row);
            return {
                id: c.id,
                nombre: c.nombre,
                telefono: c.telefono,
                negocio: c.negocio,
                notas: c.notas
            };
        });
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
        sqlitePagos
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

    const info = sqlitePagos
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
    return sqlitePagos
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
    return mapPago(sqlitePagos.prepare(`SELECT * FROM pagos WHERE id = ?`).get(Number(id)));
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
    const info = sqlitePagos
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
    return sqlitePagos
        .prepare(`SELECT * FROM pagos ORDER BY id DESC LIMIT ?`)
        .all(n)
        .map(mapPago);
}

function pagosPorTelefono(telefono, limite = 10) {
    const n = Math.max(1, Math.min(50, Number(limite) || 10));
    const exact = sqlitePagos
        .prepare(`SELECT * FROM pagos WHERE telefono = ? ORDER BY id DESC LIMIT ?`)
        .all(cifrarTelefono(telefono), n)
        .map(mapPago);
    if (exact.length) return exact;

    const diez = String(telefono || '').replace(/\D/g, '').slice(-10);
    if (diez.length < 10) return [];
    return sqlitePagos
        .prepare(`SELECT * FROM pagos ORDER BY id DESC`)
        .all()
        .map(mapPago)
        .filter((p) => String(p.telefono || '').replace(/\D/g, '').slice(-10) === diez)
        .slice(0, n);
}

function borrarPago(id) {
    const n = Number(id);
    const actual = pagoPorId(n);
    if (!actual) return { ok: false };
    sqlitePagos.prepare('DELETE FROM pagos WHERE id = ?').run(n);
    return { ok: true, pago: actual };
}

function borrarClienteBot(id) {
    const n = Number(id);
    const actual = clienteBotPorId(n);
    if (!actual) return { ok: false };
    sqlitePagos.prepare('DELETE FROM clientesbots WHERE id = ?').run(n);
    return { ok: true, cliente: actual };
}

const verTablasDb = require.main === module || process.env.LOG_DB === '1';
console.log(`DB lista: ${botIdActual()} → ${tablaCitas()}`);
if (verTablasDb) {
    console.log('DB SQLite habilitada:', DB_PATH);
    console.log('DB Pagos/Clientes:', PAGOS_DB_PATH);
    console.log('Tablas por bot (sin mezclar):');
    console.table(resumenTablasBots());
    console.log(`Citas de ${botIdActual()}:`);
    console.table(listarFilas());
    if (ticketsHabilitados()) {
        console.log('Tabla tickets (folio | name | estado):');
        console.table(listarTicketsFilas());
    }
    console.log('Tabla clientesbots (nombre | negocio | fecha_pago | pago_anterior):');
    console.table(listarClientesBots());
    console.log('Tabla clientes_agenda (nombre | telefono | negocio | notas):');
    console.table(listarClientesAgenda());
    console.log('Tabla barberos (nombre | dias | horaInicio | horaFin):');
    console.table(listarBarberos());
    console.log('citas.db listo (una tabla por bot).');
}

module.exports = {
    DB_PATH,
    PAGOS_DB_PATH,
    BOT_IDS,
    ESTADO_CITAS,
    ESTADO_TICKETS,
    botIdActual,
    tablaCitas,
    tablaTickets,
    tablaDisponibilidad,
    upsertDisponibilidad,
    listarDisponibilidad,
    horarioBarbero,
    listarBarberos,
    ticketsHabilitados,
    resumenTablasBots,
    crearCita,
    crearChance,
    folioDe,
    siguienteFolio,
    limpiarChances,
    resetFoliosDia,
    cruceHorarioBarbero,
    crearSolicitudAsesor,
    ultimaSolicitudPorTelefono,
    ticketPorId,
    cerrarTicket,
    cerrarTicketsAbiertosPorTelefono,
    asegurarTicketAbierto,
    asegurarSchemaTickets,
    listarTicketsFilas,
    ticketsAbiertos,
    ticketsCerrados,
    listarTickets,
    resumenTickets,
    slotOcupado,
    citasPorTelefono,
    citasPorFecha,
    citasEntreDias,
    cancelarCita,
    cancelarCitaPorId,
    citasPendientes,
    confirmarCitaPendiente,
    rechazarCitaPendiente,
    citasAgendadas,
    citasConcluidas,
    citasCanceladas,
    citasPorEstado,
    marcarCitasConcluidas,
    marcarCitasConcluidasTodas,
    resumenEstados,
    marcarRecordatorio,
    citaPorFolio,
    citasPendientesLlegada,
    citasEsperaLlegada,
    marcarLlegadaPreguntada,
    marcarLlegadaEstado,
    marcarCitaConcluida,
    totalCitas,
    listarFilas,
    citaPorId,
    reagendarCita,
    upsertClienteBot,
    clienteBotPorNombre,
    buscarClientesBots,
    clienteBotPorTelefono,
    clienteBotPorId,
    upsertClienteAgenda,
    clienteAgendaPorNombre,
    buscarClientesAgenda,
    clienteAgendaPorTelefono,
    clienteAgendaPorId,
    listarClientesAgenda,
    registrarPagoCliente,
    listarClientesBots,
    crearPagoRegistrado,
    pagoPorId,
    listarPagos,
    pagosPorTelefono,
    borrarPago,
    borrarClienteBot
};
