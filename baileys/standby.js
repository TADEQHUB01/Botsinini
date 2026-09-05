const phones = require('../phones');
const transport = require('../transport');
const auth = require('./auth');

function estadoLinea(p) {
    return {
        id: p.id,
        label: p.label,
        perfil: p.perfil || '',
        enabled: Boolean(p.enabled),
        actual: 'whatsapp-web.js',
        target: 'baileys',
        transport: transport.transportActual(),
        wwebjs_session: phones.sesionExiste(p.id),
        baileys_auth_dir: auth.authDir(p.id),
        baileys_linked: auth.sesionVinculada(p.id)
    };
}

function main() {
    const lineas = phones.listPhones().map(estadoLinea);
    console.log('[standby] Preparacion de migracion a Baileys');
    console.log('[standby] Estado actual:', transport.transportActual());
    console.log('[standby] Produccion sigue sin cambios. Esta revision no activa Baileys.');
    console.table(lineas);
    console.log('Siguiente paso (cuando toque migrar):');
    console.log('1. Respaldar sesiones activas.');
    console.log('2. Probar primero bot2 en ventana controlada.');
    console.log('3. Cambiar WA_TRANSPORT=baileys solo durante la migracion.');
    console.log('4. Validar menu, citas, cancelaciones, chance y recordatorios.');
}

if (require.main === module) {
    main();
}

module.exports = {
    estadoLinea,
    main
};
