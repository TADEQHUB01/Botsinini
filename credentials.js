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
    /** Hasta 4 líneas WhatsApp en producción */
    maxPhones: 4,
    phones: [
        {
            id: 'bot1',
            pairPhone: '5215652395987',
            enabled: true,
            label: 'Principal',
            admin: true
        },
        { id: 'bot2', pairPhone: '', enabled: false, label: 'Demo Barbería', admin: false, demo: true, perfil: 'barberia' },
        { id: 'bot3', pairPhone: '', enabled: false, label: 'Demo Spa', admin: false, demo: true, perfil: 'spa' },
        { id: 'bot4', pairPhone: '', enabled: false, label: 'Línea 4', admin: false, demo: false, perfil: 'linea' }
    ],
    algo: 'aes-256-gcm'
};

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
        fs.writeFileSync(CREDS_PATH, encryptCredentialsObject(obj), 'utf8');
        return obj;
    }
    return { ...DEFAULTS, ...decryptCredentialsObject(raw) };
}

function save(partial) {
    const actual = { ...load(), ...partial, version: 1, algo: 'aes-256-gcm', maxPhones: 4 };
    if (Array.isArray(actual.phones)) {
        actual.phones = actual.phones.slice(0, 4);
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
