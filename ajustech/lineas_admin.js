const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const phones = require('../phones');
const credentials = require('../credentials');

const ROOT = path.join(__dirname, '..');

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
            cwd: ROOT,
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
        const perfil = p.perfil && p.perfil !== 'linea' ? ` | ${p.perfil}` : '';
        const ses = phones.sesionExiste(p.id) ? 'sesión OK' : 'sin sesión';
        return `• *${p.id}* ${on}\n  ${p.label}: ${num}${adm}${perfil}\n  ${ses}`;
    });
    return (
        `📱 Líneas WhatsApp (máx ${phones.MAX_PHONES})\n\n` +
        lineas.join('\n\n') +
        '\n\nComandos (solo admin principal 5652395987):\n' +
        '• *bots* — ver prendidos/apagados\n' +
        '• *logs* / *logs bot2* — lo último que contestó esa línea\n' +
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

    if (s === 'logs' || s === 'ver logs' || s === 'log' || s === 'logs barberia') {
        return { ok: true, accion: 'logs', id: 'bot2' };
    }

    let mLog = s.match(/^(?:ver\s+)?logs?\s+(bot[1-8])$/);
    if (mLog) return { ok: true, accion: 'logs', id: mLog[1] };

    let m = s.match(/^(?:apagar|desactivar|off)\s+(bot[1-8])$/);
    if (m) return { ok: true, accion: 'apagar', id: m[1] };

    m = s.match(/^(?:prender|activar|on)\s+(bot[1-8])(?:\s+(\d{10,15}))?(?:\s+(.+))?$/);
    if (m) {
        return {
            ok: true,
            accion: 'prender',
            id: m[1],
            pairPhone: digitos(m[2] || ''),
            label: (m[3] || '').trim()
        };
    }

    m = s.match(/^admin\s+(bot[1-8])$/);
    if (m) return { ok: true, accion: 'admin_on', id: m[1] };

    m = s.match(/^(?:quitar admin|sin admin)\s+(bot[1-8])$/);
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

const PIDS_DIR = path.join(ROOT, 'data', 'pids');

function pidPath(id) {
    return path.join(PIDS_DIR, `${id}.pid`);
}

function leerPid(id) {
    try {
        const n = Number(fs.readFileSync(pidPath(id), 'utf8').trim());
        return Number.isInteger(n) && n > 0 ? n : 0;
    } catch {
        return 0;
    }
}

function escribirPid(id, pid) {
    fs.mkdirSync(PIDS_DIR, { recursive: true });
    fs.writeFileSync(pidPath(id), String(pid), 'utf8');
}

function matarPid(id) {
    const pid = leerPid(id);
    if (pid) {
        try {
            if (process.platform === 'win32') {
                execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
            } else {
                process.kill(pid);
            }
        } catch {
            /* already dead */
        }
    }
    try {
        fs.unlinkSync(pidPath(id));
    } catch {
        /* ignore */
    }
}

/** Hangar a veces corre con node directo, no con PM2. El comando *apagar* tiene que matar ese proceso. */
function matarPorLinea(id) {
    if (!/^bot[1-8]$/.test(String(id || ''))) return;
    if (process.platform !== 'win32') return;
    const script =
        `$id='${id}'; ` +
        `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like ('*WA_CLIENT_ID=' + $id + '*') } | ` +
        `ForEach-Object { & taskkill /F /T /PID $_.ProcessId }`;
    try {
        execFileSync('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, stdio: 'ignore' });
    } catch {
        /* ya no estaba */
    }
}

function envDeLinea(phone, forzarCodigo) {
    const id = phone.id;
    return {
        NODE_ENV: 'production',
        WA_CLIENT_ID: id,
        WA_PAIR_PHONE: phone.pairPhone,
        WA_BOT_OWNER: phones.ownerFijoDe(id, phone) || phone.ownerPhone || phone.pairPhone || '',
        WA_BOT_LABEL: phones.LABEL_POR_BOT[id] || phone.label || id,
        WA_BOT_PERFIL: phones.PERFIL_POR_BOT[id] || phone.perfil || '',
        WA_TRANSPORT: process.env.WA_TRANSPORT || 'baileys',
        WA_PAIRING: forzarCodigo ? '1' : '0'
    };
}

async function pm2Disponible() {
    const r = await pm2(['-v']);
    const txt = `${r.out || ''}\n${r.err || ''}`;
    return r.code === 0 && !/not recognized|no se reconoce|ENOENT/i.test(txt);
}

const LOGS_DIR = path.join(ROOT, 'data', 'logs');

function asegurarDirLogs() {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    return LOGS_DIR;
}

function logSpawnPath(id) {
    return path.join(asegurarDirLogs(), `${id}.log`);
}

function archivosLogLinea(id) {
    const name = appName(id);
    const home = process.env.PM2_HOME || path.join(process.env.USERPROFILE || '', '.pm2');
    return [
        logSpawnPath(id),
        path.join(LOGS_DIR, `${name}-out.log`),
        path.join(LOGS_DIR, `${name}-err.log`),
        path.join(home, 'logs', `${name}-out-0.log`),
        path.join(home, 'logs', `${name}-error-0.log`)
    ];
}

function leerArchivoLog(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return '';
    }
}

function filtrarLogsUtiles(txt, max = 35) {
    const ruido =
        /SessionEntry|chainKey|ephemeralKey|remoteIdentityKey|<Buffer|registrationId|currentRatchet|indexInfo|_chains|lastRemoteEphemeral|previousCounter|rootKey|baseKey|chainType|messageKeys|pubKey|privKey/;
    const lineas = String(txt || '')
        .split(/\r?\n/)
        .filter((l) => {
            const s = l.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*/, '').trim();
            if (!s) return false;
            if (ruido.test(s)) return false;
            if (/^[{}\[\],]+$/.test(s)) return false;
            if (/^\s*(used|created|closed):/.test(s)) return false;
            return true;
        });
    return lineas.slice(-max).join('\n');
}

async function textoLogsLinea(id) {
    const p = phones.phoneById(id) || { id, label: id };
    const r = await pm2(['logs', appName(id), '--lines', '200', '--nostream', '--raw']);
    let out = String(r.out || '');
    let err = String(r.err || '');
    for (const f of archivosLogLinea(id)) {
        const chunk = leerArchivoLog(f);
        if (/err|error/i.test(path.basename(f))) err += `\n${chunk}`;
        else out += `\n${chunk}`;
    }
    const utilesOut = filtrarLogsUtiles(out, 28);
    const utilesErr = filtrarLogsUtiles(err, 5);
    const cuerpo = [
        utilesOut,
        utilesErr ? `--- errores ---\n${utilesErr}` : ''
    ]
        .filter(Boolean)
        .join('\n\n');
    const on = p.enabled && p.pairPhone;
    return (
        `📋 *Logs ${id}* (${p.label || ''})\n` +
        `${on ? '🟢 prendido' : '🔴 apagado'} ${p.pairPhone || '(sin número)'}\n` +
        `En vivo (OTRA terminal, no la de npm start):\n` +
        `npm run logs:${id}\n\n` +
        (cuerpo || '(aún no hay líneas de esta línea)')
    ).slice(0, 3900);
}

function aplicarSpawn(phone, prender, forzarCodigo) {
    matarPid(phone.id);
    if (!prender) return { code: 0, out: 'spawn stopped', err: '' };
    const log = logSpawnPath(phone.id);
    const out = fs.openSync(log, 'a');
    const child = spawn(process.execPath, ['--use-system-ca', path.join(ROOT, 'bot.js')], {
        cwd: ROOT,
        env: { ...process.env, ...envDeLinea(phone, forzarCodigo) },
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true
    });
    child.unref();
    try {
        fs.closeSync(out);
    } catch {
        /* el hijo ya tiene el fd */
    }
    escribirPid(phone.id, child.pid);
    console.log(`[lineas] spawn ${phone.id} pid=${child.pid} logs=${log}`);
    return { code: 0, out: `spawn pid=${child.pid}`, err: '' };
}

async function detenerProceso(id) {
    matarPid(id);
    matarPorLinea(id);
    const name = appName(id);
    await pm2(['stop', name]);
    const r = await pm2(['delete', name]);
    return r.code === 0 ? r : { code: 0, out: r.out, err: r.err };
}

async function aplicarPm2(phone, prender, opts = {}) {
    const name = appName(phone.id);
    await pm2(['delete', `.pm2-${phone.id}`]);
    const baileysAuth = require('../baileys/auth');
    const forzarCodigo =
        Boolean(opts.forzarCodigo) || !baileysAuth.sesionVinculada(phone.id);
    if (!prender) {
        return detenerProceso(phone.id);
    }

    const dir = path.join(ROOT, 'pm2-apps');
    fs.mkdirSync(dir, { recursive: true });
    const cfgPath = path.join(dir, `${name}.config.cjs`);
    const app = {
        name,
        script: path.join(ROOT, 'bot.js'),
        cwd: ROOT,
        interpreter: 'node',
        interpreter_args: '--use-system-ca',
        instances: 1,
        exec_mode: 'fork',
        autorestart: true,
        watch: false,
        time: true,
        kill_timeout: 10000,
        out_file: path.join(asegurarDirLogs(), `${name}-out.log`),
        error_file: path.join(LOGS_DIR, `${name}-err.log`),
        env: envDeLinea(phone, forzarCodigo)
    };
    fs.writeFileSync(
        cfgPath,
        `module.exports = { apps: [${JSON.stringify(app)}] };\n`,
        'utf8'
    );
    if (!(await pm2Disponible())) {
        console.warn(`[lineas] PM2 no está; arranque directo de ${phone.id}`);
        return aplicarSpawn(phone, true, forzarCodigo);
    }
    await pm2(['delete', name]);
    await new Promise((r) => setTimeout(r, 2500));
    const r = await pm2(['start', cfgPath, '--update-env']);
    console.log(
        `[lineas] pm2 start ${name} code=${r.code}`,
        (r.out || '').slice(-400),
        (r.err || '').slice(-200)
    );
    if (r.code !== 0) {
        console.warn(`[lineas] PM2 falló; arranque directo de ${phone.id}`);
        return aplicarSpawn(phone, true, forzarCodigo);
    }
    await pm2(['save']);
    return r;
}

async function manejarComando(t) {
    const cmd = parseComandoLineas(t);
    if (!cmd.ok) return null;

    if (cmd.accion === 'listar') return textoEstadoLineas();
    if (cmd.accion === 'logs') return textoLogsLinea(cmd.id);

    const lista = phones.listPhones();
    const idx = lista.findIndex((p) => p.id === cmd.id);
    if (idx < 0) return `No existe la línea *${cmd.id}*. Usa bot1..bot8.`;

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
        delete lista[idx].demo;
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
    detenerProceso,
    pm2,
    textoLogsLinea,
    archivosLogLinea
};
