const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const phones = require('./phones');
const credentials = require('./credentials');

function pm2Bin() {
    if (process.env.PM2_BIN) return process.env.PM2_BIN;
    if (process.platform === 'win32' && process.env.APPDATA) {
        return path.join(process.env.APPDATA, 'npm', 'pm2.cmd');
    }
    return 'pm2';
}

function pm2(args) {
    return new Promise((resolve) => {
        const bin = pm2Bin();
        const win = process.platform === 'win32';
        const child = spawn(win ? `"${bin}"` : bin, args, {
            cwd: __dirname,
            windowsHide: true,
            shell: win
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => {
            out += d.toString();
        });
        child.stderr.on('data', (d) => {
            err += d.toString();
        });
        child.on('close', (code) => resolve({ code, out, err }));
        child.on('error', (e) => resolve({ code: 1, out, err: e.message }));
    });
}

function digitos(v) {
    return String(v || '').replace(/\D/g, '');
}

function appName(id) {
    return `ajustech-${id}`;
}

function textoEstadoLineas() {
    const lista = phones.listPhones();
    const lineas = lista.map((p) => {
        const on = p.enabled && p.pairPhone ? '🟢 PRENDIDO' : '🔴 APAGADO';
        const num = p.pairPhone || '(sin número)';
        const adm = p.admin ? ' | admin' : '';
        const demo = p.demo ? ` | demo ${p.perfil || ''}` : '';
        const ses = phones.sesionExiste(p.id) ? 'sesión OK' : 'sin sesión';
        return `• *${p.id}* ${on}\n  ${p.label}: ${num}${adm}${demo}\n  ${ses}`;
    });
    return (
        `📱 Líneas WhatsApp (máx ${phones.MAX_PHONES})\n\n` +
        lineas.join('\n\n') +
        '\n\nComandos (solo admin principal 5652395987):\n' +
        '• *bots* — ver prendidos/apagados\n' +
        '• *prender bot2 52155XXXXXXXX Sucursal*\n' +
        '• *apagar bot2*\n' +
        '• *admin bot2* / *quitar admin bot2*'
    );
}

function parseComandoLineas(t) {
    const s = String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (
        s === 'bots' ||
        s === 'lineas' ||
        s === 'ver bots' ||
        s === 'ver lineas' ||
        s === 'estado bots' ||
        s === 'estado lineas'
    ) {
        return { ok: true, accion: 'listar' };
    }

    let m = s.match(/^(?:apagar|desactivar|off)\s+(bot[1-4])$/);
    if (m) return { ok: true, accion: 'apagar', id: m[1] };

    m = s.match(/^(?:prender|activar|on)\s+(bot[1-4])(?:\s+(\d{10,15}))?(?:\s+(.+))?$/);
    if (m) {
        return {
            ok: true,
            accion: 'prender',
            id: m[1],
            pairPhone: digitos(m[2] || ''),
            label: (m[3] || '').trim()
        };
    }

    m = s.match(/^admin\s+(bot[1-4])$/);
    if (m) return { ok: true, accion: 'admin_on', id: m[1] };

    m = s.match(/^(?:quitar admin|sin admin)\s+(bot[1-4])$/);
    if (m) return { ok: true, accion: 'admin_off', id: m[1] };

    return { ok: false };
}

function esComandoLineas(t) {
    return parseComandoLineas(t).ok;
}

function guardarLista(lista) {
    credentials.save({ phones: lista });
    return phones.listPhones();
}

async function aplicarPm2(phone, prender, opts = {}) {
    const name = appName(phone.id);
    await pm2(['delete', `.pm2-${phone.id}`]);
    if (!prender) {
        await pm2(['stop', name]);
        return pm2(['delete', name]);
    }

    const dir = path.join(__dirname, 'pm2-apps');
    fs.mkdirSync(dir, { recursive: true });
    const cfgPath = path.join(dir, `${name}.config.cjs`);
    const forzarCodigo = Boolean(opts.forzarCodigo) || !phones.sesionExiste(phone.id);
    const app = {
        name,
        script: path.join(__dirname, 'bot.js'),
        cwd: __dirname,
        interpreter: 'node',
        interpreter_args: '--use-system-ca',
        instances: 1,
        exec_mode: 'fork',
        autorestart: true,
        watch: false,
        time: true,
        kill_timeout: 10000,
        env: {
            NODE_ENV: 'production',
            WA_CLIENT_ID: phone.id,
            WA_PAIR_PHONE: phone.pairPhone,
            WA_BOT_LABEL: phone.label,
            WA_BOT_PERFIL: phone.demo ? phone.perfil || '' : '',
            WA_PAIRING: forzarCodigo ? '1' : '0'
        }
    };
    fs.writeFileSync(
        cfgPath,
        `module.exports = { apps: [${JSON.stringify(app)}] };\n`,
        'utf8'
    );
    await pm2(['delete', name]);
    await new Promise((r) => setTimeout(r, 2500));
    const r = await pm2(['start', cfgPath, '--update-env']);
    console.log(
        `[lineas] pm2 start ${name} code=${r.code}`,
        (r.out || '').slice(-400),
        (r.err || '').slice(-200)
    );
    await pm2(['save']);
    return r;
}

async function manejarComando(t) {
    const cmd = parseComandoLineas(t);
    if (!cmd.ok) return null;

    if (cmd.accion === 'listar') return textoEstadoLineas();

    const lista = phones.listPhones();
    const idx = lista.findIndex((p) => p.id === cmd.id);
    if (idx < 0) return `No existe la línea *${cmd.id}*. Usa bot1..bot4.`;

    if (cmd.accion === 'apagar') {
        const activos = lista.filter((p) => p.enabled && p.pairPhone);
        if (activos.length <= 1 && lista[idx].enabled) {
            return 'No puedes apagar la única línea activa. Prende otra antes.';
        }
        lista[idx].enabled = false;
        guardarLista(lista);
        const r = await aplicarPm2(lista[idx], false);
        console.log(`[lineas] apagar ${cmd.id} code=${r.code}`);
        return `🔴 *${cmd.id}* APAGADO (${lista[idx].label}).\n\n` + textoEstadoLineas();
    }

    if (cmd.accion === 'prender') {
        if (cmd.pairPhone) lista[idx].pairPhone = cmd.pairPhone;
        if (!lista[idx].pairPhone) {
            return (
                `Para prender *${cmd.id}* indica el número:\n` +
                `*prender ${cmd.id} 52155XXXXXXXX Sucursal*`
            );
        }
        if (cmd.label) lista[idx].label = cmd.label;
        else if (phones.LABEL_POR_BOT[cmd.id]) lista[idx].label = lista[idx].label || phones.LABEL_POR_BOT[cmd.id];
        lista[idx].perfil = lista[idx].perfil || phones.PERFIL_POR_BOT[cmd.id] || cmd.id;
        lista[idx].demo = phones.esPerfilDemo(lista[idx].perfil);
        lista[idx].enabled = true;
        guardarLista(lista);
        const r = await aplicarPm2(lista[idx], true);
        console.log(`[lineas] prender ${cmd.id} code=${r.code}`);
        const ses = phones.sesionExiste(cmd.id);
        return (
            `🟢 *${cmd.id}* PRENDIDO (${lista[idx].label})\n` +
            `Número: ${lista[idx].pairPhone}\n` +
            (ses
                ? 'Sesión guardada: debería entrar solo.'
                : 'Sin sesión: revisa `npm run pm2:logs` para el código de vinculación.') +
            '\n\n' +
            textoEstadoLineas()
        );
    }

    if (cmd.accion === 'admin_on') {
        lista[idx].admin = true;
        guardarLista(lista);
        return `✅ *${cmd.id}* marcado como admin.\n\n` + textoEstadoLineas();
    }

    if (cmd.accion === 'admin_off') {
        lista[idx].admin = false;
        guardarLista(lista);
        return `✅ *${cmd.id}* ya no es admin.\n\n` + textoEstadoLineas();
    }

    return null;
}

module.exports = {
    esComandoLineas,
    parseComandoLineas,
    manejarComando,
    textoEstadoLineas,
    appName,
    aplicarPm2,
    pm2
};
