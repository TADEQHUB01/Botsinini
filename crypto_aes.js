const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;
const PREFIX_RND = 'enc:v1:';
const PREFIX_DET = 'enc:d1:';

const KEY_PATH = process.env.AES_KEY_PATH || path.join(__dirname, '.db_master.key');

function parseKey(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
    if (/^[A-Za-z0-9+/=]+$/.test(s) && Buffer.from(s, 'base64').length === KEY_LEN) {
        return Buffer.from(s, 'base64');
    }
    return crypto.createHash('sha256').update(s, 'utf8').digest();
}

function loadOrCreateMasterKey() {
    if (process.env.DB_MASTER_KEY) {
        const k = parseKey(process.env.DB_MASTER_KEY);
        if (!k || k.length !== KEY_LEN) {
            throw new Error('DB_MASTER_KEY inválida (usa 64 hex o passphrase).');
        }
        return k;
    }
    if (fs.existsSync(KEY_PATH)) {
        const k = parseKey(fs.readFileSync(KEY_PATH, 'utf8'));
        if (!k || k.length !== KEY_LEN) {
            throw new Error('Archivo .db_master.key inválido.');
        }
        return k;
    }
    const k = crypto.randomBytes(KEY_LEN);
    fs.writeFileSync(KEY_PATH, k.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    console.log('Clave AES-256 creada:', KEY_PATH);
    return k;
}

let masterKey = null;

function getKey() {
    if (!masterKey) masterKey = loadOrCreateMasterKey();
    return masterKey;
}

function pack(iv, tag, data) {
    return Buffer.concat([iv, tag, data]).toString('base64');
}

function unpack(b64) {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < IV_LEN + TAG_LEN + 1) {
        throw new Error('Payload cifrado inválido.');
    }
    return {
        iv: buf.subarray(0, IV_LEN),
        tag: buf.subarray(IV_LEN, IV_LEN + TAG_LEN),
        data: buf.subarray(IV_LEN + TAG_LEN)
    };
}

/** AES-256-GCM (IV aleatorio). Para secretos / credenciales. */
function encrypt(plaintext) {
    const text = String(plaintext ?? '');
    const iv = crypto.randomBytes(IV_LEN);
    const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
    const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX_RND + pack(iv, tag, enc);
}

function decrypt(payload) {
    const raw = String(payload ?? '');
    if (!raw.startsWith(PREFIX_RND) && !raw.startsWith(PREFIX_DET)) {
        return raw;
    }
    const prefix = raw.startsWith(PREFIX_DET) ? PREFIX_DET : PREFIX_RND;
    const { iv, tag, data } = unpack(raw.slice(prefix.length));
    const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * AES-256-GCM determinista (mismo texto → mismo cifrado).
 * Sirve para buscar por telefono cifrado en SQLite.
 */
function encryptDeterministic(plaintext) {
    const text = String(plaintext ?? '');
    const iv = crypto
        .createHmac('sha256', getKey())
        .update('iv:' + text)
        .digest()
        .subarray(0, IV_LEN);
    const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
    const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX_DET + pack(iv, tag, enc);
}

function isEncrypted(value) {
    const s = String(value ?? '');
    return s.startsWith(PREFIX_RND) || s.startsWith(PREFIX_DET);
}

const BIN_MAGIC = Buffer.from('ENC1');

/** AES-256-GCM para comprobantes (jpg/png/pdf). */
function encryptBytes(buf) {
    const input = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const iv = crypto.randomBytes(IV_LEN);
    const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
    const enc = Buffer.concat([cipher.update(input), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([BIN_MAGIC, iv, tag, enc]);
}

function decryptBytes(buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    if (b.length < BIN_MAGIC.length + IV_LEN + TAG_LEN + 1) {
        throw new Error('Comprobante cifrado inválido.');
    }
    if (!b.subarray(0, BIN_MAGIC.length).equals(BIN_MAGIC)) {
        throw new Error('Comprobante no está cifrado.');
    }
    const iv = b.subarray(BIN_MAGIC.length, BIN_MAGIC.length + IV_LEN);
    const tagStart = BIN_MAGIC.length + IV_LEN;
    const tag = b.subarray(tagStart, tagStart + TAG_LEN);
    const data = b.subarray(tagStart + TAG_LEN);
    const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
}

function encryptCredentialsObject(obj) {
    return encrypt(JSON.stringify(obj));
}

function decryptCredentialsObject(payload) {
    return JSON.parse(decrypt(payload));
}

module.exports = {
    KEY_PATH,
    encrypt,
    decrypt,
    encryptDeterministic,
    isEncrypted,
    encryptCredentialsObject,
    decryptCredentialsObject,
    encryptBytes,
    decryptBytes,
    getKey
};
