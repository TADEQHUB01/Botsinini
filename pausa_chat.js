/**
 * Pausa el bot por chat cuando el dueño contesta.
 * 10 min por chat (se refresca si sigue escribiendo). *reactivar* lo enciende.
 */
const PAUSA_CHAT_MS = 10 * 60 * 1000;

function digitos(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function diezDeId(valor) {
    return digitos(valor).slice(-10);
}

function clavePausa(id) {
    const s = String(id || '');
    if (s.endsWith('@lid')) return s;
    const diez = diezDeId(s);
    return diez.length === 10 ? diez : s;
}

function destinosPausables(ids, { skip } = {}) {
    const out = new Set();
    for (const raw of ids || []) {
        const s = String(raw || '');
        if (!s) continue;
        if (typeof skip === 'function' && skip(s)) continue;
        if (s.endsWith('@c.us') || s.endsWith('@lid')) out.add(s);
    }
    return out;
}

function crearPausaChat(opts = {}) {
    const pausaMs = Number(opts.pausaMs) > 0 ? Number(opts.pausaMs) : PAUSA_CHAT_MS;
    const schedule = typeof opts.schedule === 'function' ? opts.schedule : setTimeout;
    const unschedule = typeof opts.unschedule === 'function' ? opts.unschedule : clearTimeout;
    const onAuto = typeof opts.onAuto === 'function' ? opts.onAuto : null;

    const porChat = new Map();
    const porDiez = new Map();
    const timers = new Map();
    const grupos = new Map();

    function estaPausado(id) {
        if (!id) return false;
        if (porChat.get(id) === true) return true;
        if (String(id).endsWith('@lid')) return false;
        const diez = diezDeId(id);
        return Boolean(diez.length === 10 && porDiez.get(diez) === true);
    }

    function cancelarTimer(id) {
        const clave = clavePausa(id);
        const prev = timers.get(clave);
        if (prev) unschedule(prev);
        timers.delete(clave);
    }

    function idsDeClave(clave) {
        const grupo = grupos.get(clave);
        if (grupo && grupo.size) return [...grupo];
        const out = [];
        for (const [id, on] of porChat.entries()) {
            if (on && clavePausa(id) === clave) out.push(id);
        }
        if (!String(clave).includes('@') && clave.length === 10) {
            out.push(`${clave}@c.us`);
        }
        return out;
    }

    function unirGrupo(ids) {
        const all = new Set();
        for (const raw of ids || []) {
            const id = String(raw || '');
            if (!id) continue;
            all.add(id);
            const prev = grupos.get(clavePausa(id));
            if (prev) for (const x of prev) all.add(x);
        }
        if (!all.size) return;
        for (const id of all) grupos.set(clavePausa(id), all);
        programarAutoGrupo(all);
    }

    function programarAutoGrupo(ids) {
        const list = [...ids].filter(Boolean);
        const claves = [...new Set(list.map((id) => clavePausa(id)))];
        for (const c of claves) {
            const prev = timers.get(c);
            if (prev) unschedule(prev);
            timers.delete(c);
        }
        const handle = schedule(() => {
            for (const c of claves) timers.delete(c);
            for (const id of list) reanudar(id, { silencioso: true });
            if (onAuto) onAuto(list, claves[0]);
        }, pausaMs);
        for (const c of claves) timers.set(c, handle);
    }

    function programarAuto(id) {
        const clave = clavePausa(id);
        cancelarTimer(id);
        const handle = schedule(() => {
            timers.delete(clave);
            const ids = idsDeClave(clave);
            for (const x of ids) reanudar(x, { silencioso: true });
            if (onAuto) onAuto(ids, clave);
        }, pausaMs);
        timers.set(clave, handle);
    }

    function pausar(id, motivo) {
        const s = String(id || '');
        if (!s.endsWith('@c.us') && !s.endsWith('@lid')) return false;
        const ya = estaPausado(s);
        porChat.set(s, true);
        if (!s.endsWith('@lid')) {
            const diez = diezDeId(s);
            if (diez.length === 10) porDiez.set(diez, true);
        }
        programarAuto(s);
        return !ya;
    }

    function reanudar(id, { silencioso } = {}) {
        const s = String(id || '');
        if (!s) return false;
        const grupo = grupos.get(clavePausa(s));
        const ids = grupo && grupo.size ? [...grupo] : [s];
        let estaba = false;
        for (const x of ids) {
            if (estaPausado(x) || porChat.get(x) === true) estaba = true;
            porChat.set(x, false);
            cancelarTimer(x);
            grupos.delete(clavePausa(x));
            if (!String(x).endsWith('@lid')) {
                const diez = diezDeId(x);
                if (diez.length === 10) {
                    porDiez.delete(diez);
                    for (const [k] of porChat) {
                        if (!String(k).endsWith('@lid') && diezDeId(k) === diez) {
                            porChat.set(k, false);
                        }
                    }
                }
            }
        }
        return estaba;
    }

    function pausarMuchos(ids, motivo) {
        let ok = false;
        const list = [];
        for (const id of ids || []) {
            list.push(id);
            if (pausar(id, motivo)) ok = true;
            else if (estaPausado(id)) ok = true;
        }
        if (list.length) unirGrupo(list);
        return ok;
    }

    function reanudarMuchos(ids) {
        let ok = false;
        for (const id of ids || []) {
            if (reanudar(id)) ok = true;
        }
        return ok;
    }

    return {
        PAUSA_CHAT_MS: pausaMs,
        porChat,
        porDiez,
        timers,
        clavePausa,
        estaPausado,
        pausar,
        reanudar,
        pausarMuchos,
        reanudarMuchos,
        unirGrupo,
        destinosPausables
    };
}

module.exports = {
    PAUSA_CHAT_MS,
    diezDeId,
    clavePausa,
    destinosPausables,
    crearPausaChat
};
