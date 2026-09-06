const phones = require('./phones');
const baileysAuth = require('./baileys/auth');

const base = {
    script: 'bot.js',
    cwd: __dirname,
    interpreter: 'node',
    interpreter_args: '--use-system-ca',
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    max_restarts: 50,
    min_uptime: '10s',
    restart_delay: 8000,
    time: true,
    kill_timeout: 10000
};

const activos = phones.enabledPhones();

if (!activos.length) {
    console.warn(
        '[ecosystem] No hay teléfonos habilitados. Activa al menos bot1 en credentials (phones).'
    );
}

module.exports = {
    apps: activos.map((p) => {
        const tieneSesion = baileysAuth.sesionVinculada(p.id);
        return {
            ...base,
            name: `ajustech-${p.id}`,
            env: {
                NODE_ENV: 'production',
                WA_TRANSPORT: 'baileys',
                WA_CLIENT_ID: p.id,
                WA_PAIR_PHONE: p.pairPhone,
                WA_BOT_LABEL: p.label,
                WA_BOT_PERFIL: p.perfil || phones.PERFIL_POR_BOT[p.id] || '',
                // Solo pide código si aún no hay sesión de esa línea
                WA_PAIRING: tieneSesion ? '0' : '1'
            }
        };
    })
};
