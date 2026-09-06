/**
 * Quita basura de Baileys (SessionEntry, buffers) de console y de npm run logs:bot2.
 */
const RUIDO =
    /SessionEntry|Closing session:|chainKey|ephemeralKey|remoteIdentityKey|<Buffer|currentRatchet|indexInfo|_chains|lastRemoteEphemeral|previousCounter|rootKey|baseKeyType|baseKey:|chainType|messageKeys|pubKey:|privKey:|registrationId:/;

function textoArgs(args) {
    return (args || [])
        .map((a) => {
            if (typeof a === 'string') return a;
            if (a && typeof a === 'object') {
                const name = a.constructor && a.constructor.name;
                if (name === 'SessionEntry') return 'SessionEntry';
            }
            return String(a);
        })
        .join(' ');
}

function esRuidoLog(...args) {
    const s = textoArgs(args);
    if (RUIDO.test(s)) return true;
    const t = s.trim();
    if (/^[{}\[\],]+$/.test(t)) return true;
    if (/^\s*(used|created|closed):/.test(t)) return true;
    return false;
}

function lineaUtil(line) {
    const s = String(line || '').replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*/, '');
    return !esRuidoLog(s);
}

function wrap(orig) {
    return function filtrado(...args) {
        if (esRuidoLog(...args)) return;
        return orig.apply(console, args);
    };
}

if (!console.__ajustechFiltro) {
    console.log = wrap(console.log.bind(console));
    console.info = wrap(console.info.bind(console));
    console.debug = wrap(console.debug.bind(console));
    console.dir = wrap(console.dir.bind(console));
    console.__ajustechFiltro = true;
}

module.exports = { esRuidoLog, lineaUtil };
