const fs = require('fs');
const path = require('path');

const ESTILISTAS = Object.freeze([
    { user: 'hugo', nombre: 'Hugo', menu: 'barberia', telefono: '3223487678' },
    { user: 'ricardo', nombre: 'Ricardo', menu: 'barberia', telefono: '6442367197' },
    { user: 'alex', nombre: 'Alex', menu: 'barberia', telefono: '3337272520' },
    { user: 'luis', nombre: 'Luis', menu: 'salon', telefono: '3314731921' }
]);

const LIDS_PATH = path.join(__dirname, 'lids_barberos.json');
const LIDS_SEMILLA = {
    // Hugo
    // '249658513301543': '3223487678',
    // Ricardo
    // '178117326930102': '6442367197',
    '232357764325432': '3314731921'
};

let lids = cargarLids();

function diezDe(valor) {
    return String(valor || '').replace(/\D/g, '').slice(-10);
}

function lidUser(valor) {
    const s = String(valor || '').trim();
    if (!s.includes('@lid')) return '';
    return s.replace(/@lid$/i, '').split(':')[0].replace(/\D/g, '');
}

function cargarLids() {
    let disk = {};
    try {
        disk = JSON.parse(fs.readFileSync(LIDS_PATH, 'utf8'));
    } catch {
        disk = {};
    }
    return { ...LIDS_SEMILLA, ...(disk && typeof disk === 'object' ? disk : {}) };
}

function guardarLids() {
    try {
        fs.writeFileSync(LIDS_PATH, JSON.stringify(lids, null, 2));
    } catch {
        /* ignore */
    }
}

function recordarLid(lid, telefono) {
    const user = lidUser(lid);
    const diez = diezDe(telefono);
    if (!user || diez.length !== 10) return;
    // El lid de WhatsApp es un id largo. El teléfono (10 dígitos) nunca se guarda como lid.
    if (user.length < 13 || user === diez) return;
    if (!ESTILISTAS.some((e) => diezDe(e.telefono) === diez)) return;
    if (lids[user] === diez) return;
    lids[user] = diez;
    guardarLids();
    const nombre = ESTILISTAS.find((e) => diezDe(e.telefono) === diez)?.nombre || diez;
    console.log(`LID guardado: ${nombre} ${user}@lid → ${diez}`);
}

function checkloginPorTelefono(telefono) {
    const diez = diezDe(telefono);
    if (diez.length !== 10) return null;
    return ESTILISTAS.find((e) => diezDe(e.telefono) === diez) || null;
}

/** Jid @lid del estilista, si ya quedó guardado. Nunca usa el teléfono como lid. */
function lidJidDe(user) {
    const est = ESTILISTAS.find((e) => e.user === user);
    if (!est) return '';
    const diez = diezDe(est.telefono);
    const id = Object.keys(lids).find((k) => k.length >= 13 && diezDe(lids[k]) === diez);
    return id ? `${id}@lid` : '';
}

/** Teléfono registrado, o LID ya visto de ese barbero. */
function checklogin(telefono) {
    const lid = lidUser(telefono);
    if (lid && lids[lid]) return checkloginPorTelefono(lids[lid]);
    if (lid) return null;
    return checkloginPorTelefono(telefono);
}

module.exports = {
    ESTILISTAS,
    diezDe,
    checklogin,
    recordarLid,
    lidJidDe
};
