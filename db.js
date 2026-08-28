const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.join(__dirname, 'citas.db');
const JSON_PATH = path.join(__dirname, 'data', 'citas.json');

const CREAR_TABLA = `
    CREATE TABLE IF NOT EXISTS citas (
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
    )
`;

const CREAR_SOLICITUDES = `
    CREATE TABLE IF NOT EXISTS solicitudes_asesor (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        telefono TEXT NOT NULL,
        creadaEn TEXT NOT NULL
    )
`;

if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, '');
}

const sqlite = new DatabaseSync(DB_PATH);

function columnas() {
    try {
        return sqlite.prepare('PRAGMA table_info(citas)').all().map((c) => c.name);
    } catch {
        return [];
    }
}

function schemaOk() {
    const cols = columnas();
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
        name: c.name || c.nombre,
        hora: c.hora,
        dia: c.dia || c.fecha,
        telefono: c.telefono || '',
        servicio: c.servicio || '',
        estado: c.estado || 'agendada',
        creadaEn: c.creadaEn || new Date().toISOString(),
        canceladaEn: c.canceladaEn || null,
        recordatorioEnviado: c.recordatorioEnviado ? 1 : 0,
        recordatorioEn: c.recordatorioEn || null
    };
}

function recrearConDatos(filas) {
    sqlite.exec('DROP TABLE IF EXISTS citas');
    sqlite.exec(CREAR_TABLA);

    const insertar = sqlite.prepare(`
        INSERT INTO citas (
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

function iniciarBase() {
    sqlite.exec(CREAR_TABLA);
    sqlite.exec(CREAR_SOLICITUDES);

    const cols = columnas();
    if (cols.includes('nombre') && !cols.includes('name')) {
        sqlite.exec('ALTER TABLE citas RENAME COLUMN nombre TO name');
    }
    if (cols.includes('fecha') && !cols.includes('dia')) {
        sqlite.exec('ALTER TABLE citas RENAME COLUMN fecha TO dia');
    }

    if (!schemaOk()) {
        let filas = [];
        try {
            filas = sqlite.prepare('SELECT * FROM citas').all();
        } catch {
            filas = [];
        }
        recrearConDatos(filas);
    }

    if (sqlite.prepare('SELECT COUNT(*) AS n FROM citas').get().n === 0 && fs.existsSync(JSON_PATH)) {
        try {
            const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
            if (Array.isArray(data.citas) && data.citas.length) {
                recrearConDatos(data.citas);
                console.log(`DB: se migraron ${data.citas.length} cita(s) desde data/citas.json`);
            }
        } catch (err) {
            console.error('DB: no se pudo migrar el JSON:', err.message);
        }
    } else {
        importarJsonFaltantes();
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

    const ids = new Set(sqlite.prepare('SELECT id FROM citas').all().map((r) => r.id));
    const nuevas = data.citas.filter((c) => c.id && !ids.has(c.id));
    if (!nuevas.length) return;

    const insertar = sqlite.prepare(`
        INSERT INTO citas (
            id, name, hora, dia, telefono, servicio, estado,
            creadaEn, canceladaEn, recordatorioEnviado, recordatorioEn
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    sqlite.exec('BEGIN');
    try {
        for (const c of nuevas) {
            const f = mapearFilaAntigua(c);
            insertar.run(
                f.id, f.name, f.hora, f.dia, f.telefono, f.servicio,
                f.estado, f.creadaEn, f.canceladaEn, f.recordatorioEnviado, f.recordatorioEn
            );
        }
        sqlite.exec('COMMIT');
        console.log(`DB: se importaron ${nuevas.length} cita(s) extra desde JSON`);
    } catch (err) {
        sqlite.exec('ROLLBACK');
        console.error('DB: no se pudieron importar citas JSON:', err.message);
    }
}

iniciarBase();

function filaACita(row) {
    if (!row) return null;
    return {
        id: row.id,
        nombre: row.name,
        fecha: row.dia,
        hora: row.hora,
        telefono: row.telefono,
        servicio: row.servicio,
        estado: row.estado,
        creadaEn: row.creadaEn,
        canceladaEn: row.canceladaEn || undefined,
        recordatorioEnviado: Boolean(row.recordatorioEnviado),
        recordatorioEn: row.recordatorioEn || undefined
    };
}

function crearSolicitudAsesor({ telefono, nombre, descripcion }) {
    const info = sqlite
        .prepare(
            `INSERT INTO solicitudes_asesor (name, descripcion, telefono, creadaEn)
             VALUES (?, ?, ?, ?)`
        )
        .run(nombre, descripcion, telefono, new Date().toISOString());

    const row = sqlite
        .prepare('SELECT * FROM solicitudes_asesor WHERE id = ?')
        .get(info.lastInsertRowid);

    return {
        id: row.id,
        nombre: row.name,
        descripcion: row.descripcion,
        telefono: row.telefono,
        creadaEn: row.creadaEn
    };
}

function crearCita({ telefono, nombre, fecha, hora, servicio }) {
    if (slotOcupado(fecha, hora)) {
        return { ok: false, error: 'ocupado' };
    }

    const info = sqlite
        .prepare(
            `INSERT INTO citas (name, hora, dia, telefono, servicio, estado, creadaEn)
             VALUES (?, ?, ?, ?, ?, 'agendada', ?)`
        )
        .run(nombre, hora, fecha, telefono, servicio || '', new Date().toISOString());

    const cita = filaACita(
        sqlite.prepare('SELECT * FROM citas WHERE id = ?').get(info.lastInsertRowid)
    );
    return { ok: true, cita };
}

function slotOcupado(fecha, hora, exceptId) {
    const row = exceptId
        ? sqlite
              .prepare(
                  `SELECT 1 AS n FROM citas
                   WHERE dia = ? AND hora = ? AND estado = 'agendada' AND id != ? LIMIT 1`
              )
              .get(fecha, hora, exceptId)
        : sqlite
              .prepare(
                  `SELECT 1 AS n FROM citas
                   WHERE dia = ? AND hora = ? AND estado = 'agendada' LIMIT 1`
              )
              .get(fecha, hora);
    return Boolean(row);
}

function citaPorId(id, telefono) {
    return filaACita(
        sqlite
            .prepare(
                `SELECT * FROM citas
                 WHERE id = ? AND telefono = ? AND estado = 'agendada'`
            )
            .get(id, telefono)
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
            `UPDATE citas
             SET dia = ?, hora = ?, recordatorioEnviado = 0, recordatorioEn = NULL
             WHERE id = ?`
        )
        .run(fecha, hora, id);

    return { ok: true, cita: citaPorId(id, telefono) };
}

function citasPorTelefono(telefono) {
    return sqlite
        .prepare(
            `SELECT * FROM citas
             WHERE telefono = ? AND estado = 'agendada'
             ORDER BY dia, hora`
        )
        .all(telefono)
        .map(filaACita);
}

function citasPorFecha(fecha) {
    return sqlite
        .prepare(
            `SELECT * FROM citas
             WHERE dia = ? AND estado = 'agendada'
             ORDER BY hora`
        )
        .all(fecha)
        .map(filaACita);
}

function cancelarCita(id, telefono) {
    const cita = filaACita(
        sqlite
            .prepare(
                `SELECT * FROM citas
                 WHERE id = ? AND telefono = ? AND estado = 'agendada'`
            )
            .get(id, telefono)
    );
    if (!cita) return { ok: false, error: 'no_encontrada' };

    sqlite
        .prepare(
            `UPDATE citas SET estado = 'cancelada', canceladaEn = ? WHERE id = ?`
        )
        .run(new Date().toISOString(), id);

    cita.estado = 'cancelada';
    cita.canceladaEn = new Date().toISOString();
    return { ok: true, cita };
}

function citasAgendadas() {
    return sqlite
        .prepare(`SELECT * FROM citas WHERE estado = 'agendada' ORDER BY dia, hora`)
        .all()
        .map(filaACita);
}

function listarFilas() {
    return sqlite.prepare('SELECT id, name, hora, dia FROM citas ORDER BY id').all();
}

function marcarRecordatorio(id) {
    const info = sqlite
        .prepare(
            `UPDATE citas SET recordatorioEnviado = 1, recordatorioEn = ? WHERE id = ?`
        )
        .run(new Date().toISOString(), id);
    return info.changes > 0;
}

function totalCitas() {
    return sqlite.prepare(`SELECT COUNT(*) AS n FROM citas WHERE estado = 'agendada'`).get().n;
}

console.log('DB SQLite habilitada:', DB_PATH);
console.log('Tabla citas: id | name | hora | dia');
console.table(listarFilas());

if (require.main === module) {
    console.log('citas.db creado y listo.');
}

module.exports = {
    DB_PATH,
    crearCita,
    crearSolicitudAsesor,
    slotOcupado,
    citasPorTelefono,
    citasPorFecha,
    cancelarCita,
    citasAgendadas,
    marcarRecordatorio,
    totalCitas,
    listarFilas,
    citaPorId,
    reagendarCita
};
