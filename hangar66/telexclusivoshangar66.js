const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'telefonos_exclusivos_hangar66.json');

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

function esExclusivo(idOrPhone) {
    const raw = clave(idOrPhone);
    if (!raw) return false;
    const d = diez(raw);
    return leer().some((e) => {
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
            '🚫 Exclusivos Hangar66: ninguno.\n\n' +
            'Esos números no reciben menú ni respuestas.\n\n' +
            'En el chat: *agregar exclusivo*\n' +
            'O: *exclusivo 3334968514*\n' +
            'Quitar: *quitar exclusivo 3334968514*\n' +
            'Ver: *exclusivos*'
        );
    }
    const lineas = lista.map((e, i) => {
        const nombre = e.nombre ? `${e.nombre} — ` : '';
        return `${i + 1}. ${nombre}${clave(e)}`;
    });
    return `🚫 Exclusivos Hangar66 (${lista.length}):\n\n` + lineas.join('\n');
}

function agregar(id, nombre, nota) {
    const entry = {
        id: String(id || '').trim(),
        nombre: String(nombre || '').trim(),
        nota: String(nota || '').trim(),
        agregadoEn: new Date().toISOString()
    };
    if (!entry.id) return { ok: false, error: 'Sin número para agregar.' };
    const d = diez(entry.id);
    if (!entry.id.includes('@') && d.length === 10) {
        entry.id = `521${d}@c.us`;
    }
    const lista = leer();
    if (lista.some((x) => mismaEntrada(x, entry))) {
        return { ok: false, error: 'Ese número ya es exclusivo de Hangar66.' };
    }
    lista.push(entry);
    guardar(lista);
    return { ok: true, total: lista.length, entry };
}

function quitar(id) {
    const lista = leer();
    const next = lista.filter((x) => !mismaEntrada(x, { id }));
    if (next.length === lista.length) {
        return { ok: false, error: 'Ese número no está en exclusivos de Hangar66.' };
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
    const m = String(t || '').match(/(\d{10,15})/);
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
