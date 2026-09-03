/**
 * Solo preparación / smoke test de Baileys.
 * NO reemplaza bot.js. Producción: npm start / PM2 → whatsapp-web.js
 *
 * Uso:
 *   node baileys/prep.js              → lista carpetas auth (no conecta)
 *   set BAILEYS_CONNECT=1 && node baileys/prep.js   → prueba conexión (opcional)
 */
const phones = require('../phones');
const { AUTH_ROOT, authDir, authExiste, asegurarAuthDir } = require('./auth');

async function main() {
    console.log('========== BAILEYS PREP (inactivo en producción) ==========');
    console.log('Auth root:', AUTH_ROOT);
    console.log('Producción actual: bot.js + whatsapp-web.js + .wwebjs_auth');
    console.log('');

    const lineas = phones.listPhones();
    const tabla = lineas.map((p) => {
        asegurarAuthDir(p.id);
        return {
            bot: p.id,
            label: p.label,
            pairPhone: p.pairPhone || '(vacío)',
            enabled: p.enabled ? 'sí' : 'no',
            baileys_auth: authDir(p.id),
            creds: authExiste(p.id) ? 'creds.json OK' : 'sin vincular'
        };
    });
    console.table(tabla);

    if (process.env.BAILEYS_CONNECT !== '1' && process.env.BAILEYS_CONNECT !== 'true') {
        console.log('');
        console.log('Listo: carpetas .baileys_auth/botN creadas.');
        console.log('Para probar conexión real (solo cuando quieras):');
        console.log('  set BAILEYS_CONNECT=1');
        console.log('  set WA_CLIENT_ID=bot1');
        console.log('  node baileys/prep.js');
        console.log('');
        console.log('PM2 sigue usando whatsapp-web.js. No cambia nada en vivo.');
        return;
    }

    const linea = phones.currentFromEnv();
    console.log(`Conectando Baileys de prueba: ${linea.id} (${linea.label})…`);
    const { createSock } = require('./createSock');
    await createSock({
        id: linea.id,
        pairPhone: linea.pairPhone,
        label: linea.label
    });
    console.log('Deja el proceso abierto. Ctrl+C para salir. (No afecta ajustech-bot1 en PM2)');
}

main().catch((err) => {
    console.error('[baileys/prep]', err);
    process.exit(1);
});
