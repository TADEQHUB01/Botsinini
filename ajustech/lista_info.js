const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'lista_info.json');

function diez(valor) {
    return String(valor || '').replace(/\D/g, '').slice(-10);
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
    return String(entry.id || entry.telefono || '').trim();
}

function mismaEntrada(a, b) {
    const ka = clave(a);
    const kb = clave(b);
    if (ka && kb && ka === kb) return true;
    const da = diez(ka);
    const db = diez(kb);
    return da.length === 10 && da === db;
}

function textoLista() {
    const lista = leer();
    if (!lista.length) {
        return (
            '✨ La lista de boletín está vacía.\n\n' +
            'En el chat del contacto escribe *agregar info*.\n' +
            'Luego *enviar info* para mandar el boletín solo a esa lista.'
        );
    }
    const lineas = lista.map((e, i) => {
        const nombre = e.nombre ? `${e.nombre} — ` : '';
        return `${i + 1}. ${nombre}${clave(e)}`;
    });
    return `✨ Lista de boletín (${lista.length}):\n\n` + lineas.join('\n');
}

function agregar(id, nombre) {
    const entry = { id: String(id || ''), nombre: String(nombre || '').trim() };
    if (!entry.id) return { ok: false, error: 'Sin chat para agregar.' };
    const lista = leer();
    if (lista.some((x) => mismaEntrada(x, entry))) {
        return { ok: false, error: 'Ese contacto ya está en la lista.' };
    }
    lista.push(entry);
    guardar(lista);
    return { ok: true, total: lista.length };
}

function quitar(id) {
    const lista = leer();
    const next = lista.filter((x) => !mismaEntrada(x, { id }));
    if (next.length === lista.length) {
        return { ok: false, error: 'Ese contacto no estaba en la lista.' };
    }
    guardar(next);
    return { ok: true, total: next.length };
}

async function resolverId(entry, client) {
    const raw = clave(entry);
    if (!raw) return null;
    if (raw.includes('@')) return raw;
    const d = diez(raw);
    if (d.length !== 10) return null;
    if (typeof client.getNumberId === 'function') {
        for (const n of [`521${d}`, `52${d}`, d]) {
            try {
                const wid = await client.getNumberId(n);
                if (wid?._serialized) return wid._serialized;
            } catch {
                // probar el siguiente formato
            }
        }
    }
    return `521${d}@c.us`;
}

async function idsParaEnvio(client) {
    const ids = [];
    for (const entry of leer()) {
        const id = await resolverId(entry, client);
        if (id) ids.push(id);
    }
    return [...new Set(ids)];
}

module.exports = {
    leer,
    textoLista,
    agregar,
    quitar,
    idsParaEnvio
};
