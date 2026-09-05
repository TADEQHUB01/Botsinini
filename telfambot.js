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
    return String(entry?.id || entry?.telefono || entry?.lid || '').trim();
}

function esLid(id) {
    return String(id || '').endsWith('@lid');
}

function mismaEntrada(a, b) {
    const ka = clave(a);
    const kb = clave(b);
    if (ka && kb && ka === kb) return true;
    const la = typeof a === 'object' ? String(a?.lid || '') : '';
    const lb = typeof b === 'object' ? String(b?.lid || '') : '';
    if (la && (la === kb || la === lb)) return true;
    if (lb && lb === ka) return true;
    if (esLid(ka) || esLid(kb)) return ka === kb;
    const da = diez(ka);
    const db = diez(kb);
    return da.length === 10 && da === db;
}

function esFamBot(idOrPhone) {
    const raw = String(idOrPhone || '').trim();
    if (!raw) return false;
    const lista = leer();
    if (lista.some((e) => e.id === raw || e.lid === raw)) return true;
    // @lid sin mapeo: no usar últimos 10 dígitos (no son teléfono real)
    if (esLid(raw)) return false;
    const d = diez(raw);
    if (d.length < 10) return false;
    return lista.some((e) => {
        const ed = diez(e.telefono || clave(e));
        return ed.length === 10 && ed === d;
    });
}

function algunoFamBot(ids) {
    for (const id of ids || []) {
        if (esFamBot(id)) return true;
    }
    return false;
}

function nombreDe(idOrPhone) {
    const raw = String(idOrPhone || '').trim();
    const lista = leer();
    const porId = lista.find((x) => x.id === raw || x.lid === raw);
    if (porId?.nombre) return porId.nombre;
    const d = diez(idOrPhone);
    const e = lista.find((x) => diez(x.telefono || clave(x)) === d);
    return e?.nombre || '';
}

/** Guarda el @lid de WhatsApp junto al teléfono fam (para reconocer chats LID). */
function vincularLid(telefonoOrId, lid) {
    const lidS = String(lid || '').trim();
    if (!esLid(lidS)) return { ok: false, error: 'LID inválido' };
    const lista = leer();
    const d = diez(telefonoOrId);
    let idx = lista.findIndex((x) => x.lid === lidS || x.id === lidS);
    if (idx < 0 && d.length === 10) {
        idx = lista.findIndex((x) => diez(x.telefono || clave(x)) === d);
    }
    if (idx < 0) return { ok: false, error: 'Ese número no está en fam bot.' };
    let cambio = false;
    if (lista[idx].lid !== lidS) {
        lista[idx].lid = lidS;
        cambio = true;
    }
    if (d.length === 10 && diez(lista[idx].telefono || '') !== d) {
        lista[idx].telefono = d;
        lista[idx].id = `521${d}@c.us`;
        cambio = true;
    } else if (!lista[idx].id || (!String(lista[idx].id).includes('@') && d.length === 10)) {
        lista[idx].id = `521${d}@c.us`;
        cambio = true;
    }
    if (!cambio) return { ok: true, already: true, entry: lista[idx] };
    guardar(lista);
    return { ok: true, entry: lista[idx] };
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
        const tel = diez(e.telefono || '') || (esLid(e.id) ? '(solo LID)' : diez(clave(e)));
        const lidOk = e.lid ? ' · lid✓' : '';
        return `${i + 1}. ${nombre}${tel}${lidOk}`;
    });
    return `👨‍👩‍👧 Fam bot (${lista.length}):\n\n` + lineas.join('\n');
}

function agregar(id, nombre) {
    const raw = String(id || '').trim();
    if (!raw) return { ok: false, error: 'Sin número/chat para agregar.' };

    // Chat actual en formato @lid (WhatsApp privacy) — se guarda y luego se resuelve a teléfono
    if (esLid(raw)) {
        const entry = {
            id: raw,
            lid: raw,
            telefono: '',
            nombre: String(nombre || '').trim(),
            agregadoEn: new Date().toISOString()
        };
        const lista = leer();
        if (lista.some((x) => mismaEntrada(x, entry))) {
            return { ok: false, error: 'Ese chat ya está en fam bot.' };
        }
        lista.push(entry);
        guardar(lista);
        return { ok: true, total: lista.length, entry };
    }

    const d = diez(raw);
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
        s === 'activar fambot' ||
        s === 'encender fambot' ||
        s.startsWith('agregar fam ') ||
        s.startsWith('activar fambot ') ||
        s.startsWith('encender fambot ') ||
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
    vincularLid,
    textoLista,
    agregar,
    quitar,
    quiereVerFam,
    quiereAgregarFam,
    quiereQuitarFam,
    extraerNumeroDeComando
};
