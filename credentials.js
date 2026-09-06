const fs = require('fs');
const path = require('path');
const {
    encryptCredentialsObject,
    decryptCredentialsObject,
    isEncrypted,
    KEY_PATH
} = require('./crypto_aes');

const CREDS_PATH = path.join(__dirname, 'data', 'credentials.enc');

const DEFAULTS = {
    version: 1,
    dbPath: path.join(__dirname, 'citas.db'),
    adminNumber: '5652395987',
    /** Número legacy (se migra a phones[0]) */
    pairPhone: '5215652395987',
    /** bot1–bot4 activos/disponibles; bot5–bot8 solo standby */
    maxPhones: 8,
    phones: [
        {
            id: 'bot1',
            pairPhone: '5215652395987',
            enabled: true,
            label: 'Principal',
            admin: true
        },
        { id: 'bot2', pairPhone: '', enabled: false, label: 'Barbería', admin: false, ownerPhone: '3337272520', perfil: 'barberia' },
        { id: 'bot3', pairPhone: '', enabled: false, label: 'Hangar66', admin: false, ownerPhone: '3339579703', perfil: 'taller' },
        { id: 'bot4', pairPhone: '', enabled: false, label: 'Línea 4', admin: false, perfil: 'linea' },
        { id: 'bot5', pairPhone: '', enabled: false, label: 'Standby 5', admin: false, perfil: 'linea', standby: true },
        { id: 'bot6', pairPhone: '', enabled: false, label: 'Standby 6', admin: false, perfil: 'linea', standby: true },
        { id: 'bot7', pairPhone: '', enabled: false, label: 'Standby 7', admin: false, perfil: 'linea', standby: true },
        { id: 'bot8', pairPhone: '', enabled: false, label: 'Standby 8', admin: false, perfil: 'linea', standby: true }
    ],
    algo: 'aes-256-gcm'
};

function completarPhones(phones) {
    const list = Array.isArray(phones) ? phones.map((p) => ({ ...p })) : [];
    const have = new Set(list.map((p) => p.id));
    for (const slot of DEFAULTS.phones) {
        if (!have.has(slot.id)) list.push({ ...slot });
    }
    for (const p of list) {
        if (p.id === 'bot3' || p.perfil === 'spa' || p.perfil === 'clinica') {
            p.perfil = 'taller';
        }
    }
    return list.slice(0, DEFAULTS.maxPhones);
}

function ensureDir() {
    fs.mkdirSync(path.dirname(CREDS_PATH), { recursive: true });
}

function load() {
    ensureDir();
    if (!fs.existsSync(CREDS_PATH)) {
        const payload = encryptCredentialsObject(DEFAULTS);
        fs.writeFileSync(CREDS_PATH, payload, 'utf8');
        console.log('Credenciales DB cifradas (AES-256-GCM):', CREDS_PATH);
        return { ...DEFAULTS };
    }
    const raw = fs.readFileSync(CREDS_PATH, 'utf8').trim();
    if (!isEncrypted(raw)) {
        // Migrar JSON plano si alguien lo dejó abierto
        let obj;
        try {
            obj = { ...DEFAULTS, ...JSON.parse(raw) };
        } catch {
            obj = { ...DEFAULTS };
        }
        obj.maxPhones = DEFAULTS.maxPhones;
        obj.phones = completarPhones(obj.phones);
        fs.writeFileSync(CREDS_PATH, encryptCredentialsObject(obj), 'utf8');
        return obj;
    }
    const obj = { ...DEFAULTS, ...decryptCredentialsObject(raw) };
    obj.maxPhones = DEFAULTS.maxPhones;
    obj.phones = completarPhones(obj.phones);
    return obj;
}

function save(partial) {
    const actual = { ...load(), ...partial, version: 1, algo: 'aes-256-gcm', maxPhones: DEFAULTS.maxPhones };
    if (Array.isArray(actual.phones)) {
        actual.phones = completarPhones(actual.phones);
        if (actual.phones[0]?.pairPhone) {
            actual.pairPhone = String(actual.phones[0].pairPhone).replace(/\D/g, '');
        }
    }
    ensureDir();
    fs.writeFileSync(CREDS_PATH, encryptCredentialsObject(actual), 'utf8');
    Object.keys(creds).forEach((k) => delete creds[k]);
    Object.assign(creds, actual);
    return { ...actual };
}

const creds = load();
{
    const ids = new Set((creds.phones || []).map((p) => p.id));
    if (DEFAULTS.phones.some((s) => !ids.has(s.id))) {
        save({ phones: completarPhones(creds.phones) });
    }
}

module.exports = {
    CREDS_PATH,
    KEY_PATH,
    get: () => ({ ...creds }),
    dbPath: () => process.env.DB_PATH || creds.dbPath || DEFAULTS.dbPath,
    adminNumber: () => creds.adminNumber || DEFAULTS.adminNumber,
    pairPhone: () => {
        const raw = process.env.WA_PAIR_PHONE || creds.pairPhone || DEFAULTS.pairPhone || '';
        return String(raw).replace(/\D/g, '');
    },
    save,
    reload: () => {
        const next = load();
        Object.keys(creds).forEach((k) => delete creds[k]);
        Object.assign(creds, next);
        return getSnapshot();
    }
};

function getSnapshot() {
    return { ...creds };
}
