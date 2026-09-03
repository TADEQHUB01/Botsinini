const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'data', 'telefonos_exclusivos.json');

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function diez(v) {
    return digitos(v).slice(-10);
}

function leer() {
    try {
        const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

function guardar(lista) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(lista, null, 2), 'utf8');
}

function clave(entry) {
    if (typeof entry === 'string') return entry.trim();
    return String(entry?.id || entry?.telefono || '').trim();
}

function mismaEntrada(a, b) {
    const ka = clave(a);
    const kb = clave(b);
    if (ka && kb && ka === kb) return true;
    const da = diez(ka);
    const db = diez(kb);
    return da.length === 10 && da === db;
}

/** true = este número NO entra al bot (sin menú ni respuestas). */
function esExclusivo(idOrPhone) {
    const raw = clave(idOrPhone);
    if (!raw) return false;
    const d = diez(raw);
    const lista = leer();
    return lista.some((e) => {
        const k = clave(e);
        if (k && k === raw) return true;
        const ed = diez(k);
        return d.length === 10 && ed.length === 10 && d === ed;
    });
}

function algunoExclusivo(ids) {
    for (const id of ids || []) {
        if (esExclusivo(id)) return true;
    }
    return false;
}

function textoLista() {
    const lista = leer();
    if (!lista.length) {
        return (
            '👨‍👩‍👧 Teléfonos exclusivos / familia: ninguno.\n\n' +
            'Esos números *no usan el menú de negocio*; entran al *bot familiar*.\n' +
            'Si escriben *tacho*, te avisa.\n\n' +
            'En el chat del contacto: *agregar exclusivo*\n' +
            'O: *exclusivo 5512345678*\n' +
            'Quitar: *quitar exclusivo 5512345678*\n' +
            'Ver: *exclusivos*'
        );
    }
    const lineas = lista.map((e, i) => {
        const nombre = e.nombre ? `${e.nombre} — ` : '';
        const nota = e.nota ? ` (${e.nota})` : '';
        return `${i + 1}. ${nombre}${clave(e)}${nota}`;
    });
    return (
        `👨‍👩‍👧 Exclusivos / familia (${lista.length}) — bot familiar, sin menú negocio:\n\n` +
        lineas.join('\n')
    );
}

function agregar(id, nombre, nota) {
    const entry = {
        id: String(id || '').trim(),
        nombre: String(nombre || '').trim(),
        nota: String(nota || '').trim(),
        agregadoEn: new Date().toISOString()
    };
    if (!entry.id) return { ok: false, error: 'Sin número/chat para agregar.' };
    const d = diez(entry.id);
    if (!entry.id.includes('@') && d.length === 10) {
        entry.id = `521${d}@c.us`;
    }
    const lista = leer();
    if (lista.some((x) => mismaEntrada(x, entry))) {
        return { ok: false, error: 'Ese número ya es exclusivo.' };
    }
    lista.push(entry);
    guardar(lista);
    return { ok: true, total: lista.length, entry };
}

function quitar(id) {
    const lista = leer();
    const next = lista.filter((x) => !mismaEntrada(x, { id }));
    if (next.length === lista.length) {
        return { ok: false, error: 'Ese número no estaba en exclusivos.' };
    }
    guardar(next);
    return { ok: true, total: next.length };
}

function normalizarCmd(t) {
    return String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function quiereVerExclusivos(t) {
    const s = normalizarCmd(t);
    return (
        s === 'exclusivos' ||
        s === 'ver exclusivos' ||
        s === 'telefonos exclusivos' ||
        s === 'lista exclusivos'
    );
}

function quiereAgregarExclusivo(t) {
    const s = normalizarCmd(t);
    return (
        s === 'agregar exclusivo' ||
        s === 'exclusivo' ||
        s.startsWith('agregar exclusivo ') ||
        s.startsWith('exclusivo ')
    );
}

function quiereQuitarExclusivo(t) {
    const s = normalizarCmd(t);
    return (
        s === 'quitar exclusivo' ||
        s.startsWith('quitar exclusivo ') ||
        s === 'sacar exclusivo' ||
        s.startsWith('sacar exclusivo ')
    );
}

function extraerNumeroDeComando(t) {
    const s = String(t || '');
    const m = s.match(/(\d{10,15})/);
    return m ? m[1] : null;
}

module.exports = {
    FILE,
    leer,
    esExclusivo,
    algunoExclusivo,
    textoLista,
    agregar,
    quitar,
    quiereVerExclusivos,
    quiereAgregarExclusivo,
    quiereQuitarExclusivo,
    extraerNumeroDeComando
};
