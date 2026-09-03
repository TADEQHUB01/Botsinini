const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'data', 'telefonos_fambot.json');

/** Números de familia → bot familiar (fambot), no menú de negocio. */
const INICIALES = [
    { telefono: '7223546893', nombre: 'Ale mami' },
    { telefono: '4431030801', nombre: 'abu' },
    { telefono: '5566985848', nombre: '' },
    { telefono: '4432022412', nombre: 'Titi' },
    { telefono: '7222863384', nombre: '' },
    { telefono: '7299730851', nombre: 'juan' }, // 9 dígitos: falta 1 (WhatsApp pide 10)
    { telefono: '3112049783', nombre: 'fer' }
];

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

function entradaDesdeSeed(e) {
    const d = diez(e.telefono);
    return {
        id: `521${d}@c.us`,
        telefono: d,
        nombre: e.nombre || '',
        agregadoEn: new Date().toISOString()
    };
}

/** Crea o fusiona el seed: agrega faltantes y actualiza nombres del seed. */
function sincronizarSeed() {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const lista = leer();
    let cambio = false;

    for (const ini of INICIALES) {
        const d = diez(ini.telefono);
        if (d.length !== 10) {
            console.warn(
                `[telfambot] Seed inválido "${ini.nombre || ini.telefono}": tiene ${d.length} dígitos (se necesitan 10).`
            );
            continue;
        }
        const idx = lista.findIndex((x) => diez(clave(x)) === d);
        if (idx < 0) {
            lista.push(entradaDesdeSeed(ini));
            cambio = true;
            continue;
        }
        // Actualiza nombre del seed si venía vacío o cambió en INICIALES
        if (ini.nombre && lista[idx].nombre !== ini.nombre) {
            lista[idx].nombre = ini.nombre;
            cambio = true;
        }
    }

    if (!fs.existsSync(FILE) || cambio) guardar(lista);
    return lista;
}

function clave(entry) {
    if (typeof entry === 'string') return entry.trim();
    return String(entry?.id || entry?.telefono || '').trim();
}

function mismaEntrada(a, b) {
    const da = diez(clave(a));
    const db = diez(clave(b));
    return da.length === 10 && da === db;
}

function esFamBot(idOrPhone) {
    const d = diez(idOrPhone);
    if (d.length < 10) return false;
    return leer().some((e) => diez(clave(e)) === d);
}

function algunoFamBot(ids) {
    for (const id of ids || []) {
        if (esFamBot(id)) return true;
    }
    return false;
}

function nombreDe(idOrPhone) {
    const d = diez(idOrPhone);
    const e = leer().find((x) => diez(clave(x)) === d);
    return e?.nombre || '';
}

function textoLista() {
    const lista = leer();
    if (!lista.length) {
        return (
            '👨‍👩‍👧 Teléfonos fam bot: ninguno.\n\n' +
            'Esos usan el *bot familiar* (sin menú Ajustech).\n' +
            'Agregar: *fam 5512345678* o *agregar fam*\n' +
            'Quitar: *quitar fam 5512345678*\n' +
            'Ver: *fam* / *familia*'
        );
    }
    const lineas = lista.map((e, i) => {
        const nombre = e.nombre ? `${e.nombre} — ` : '';
        return `${i + 1}. ${nombre}${diez(clave(e))}`;
    });
    return `👨‍👩‍👧 Fam bot (${lista.length}):\n\n` + lineas.join('\n');
}

function agregar(id, nombre) {
    const d = diez(id);
    if (d.length !== 10) return { ok: false, error: 'Número inválido (10 dígitos).' };
    const entry = {
        id: `521${d}@c.us`,
        telefono: d,
        nombre: String(nombre || '').trim(),
        agregadoEn: new Date().toISOString()
    };
    const lista = leer();
    if (lista.some((x) => mismaEntrada(x, entry))) {
        return { ok: false, error: 'Ese número ya está en fam bot.' };
    }
    lista.push(entry);
    guardar(lista);
    return { ok: true, total: lista.length, entry };
}

function quitar(id) {
    const lista = leer();
    const next = lista.filter((x) => !mismaEntrada(x, { id }));
    if (next.length === lista.length) {
        return { ok: false, error: 'Ese número no estaba en fam bot.' };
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

function quiereVerFam(t) {
    const s = normalizarCmd(t);
    return s === 'fam' || s === 'familia' || s === 'ver fam' || s === 'fambot' || s === 'tel fam';
}

function quiereAgregarFam(t) {
    const s = normalizarCmd(t);
    return (
        s === 'agregar fam' ||
        s === 'agregar familia' ||
        s.startsWith('agregar fam ') ||
        s.startsWith('fam ') ||
        s.startsWith('familia ')
    );
}

function quiereQuitarFam(t) {
    const s = normalizarCmd(t);
    return (
        s === 'quitar fam' ||
        s.startsWith('quitar fam ') ||
        s === 'quitar familia' ||
        s.startsWith('quitar familia ')
    );
}

function extraerNumeroDeComando(t) {
    const m = String(t || '').match(/(\d{10,15})/);
    return m ? m[1] : null;
}

// Seed / merge al cargar el módulo
sincronizarSeed();

module.exports = {
    FILE,
    INICIALES,
    leer,
    sincronizarSeed,
    esFamBot,
    algunoFamBot,
    nombreDe,
    textoLista,
    agregar,
    quitar,
    quiereVerFam,
    quiereAgregarFam,
    quiereQuitarFam,
    extraerNumeroDeComando
};
