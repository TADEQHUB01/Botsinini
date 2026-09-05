/**
 * Demo Barbería (bot2). Mismo motor que bot.js, menú distinto.
 * Arranca con código de vinculación si no hay sesión.
 *
 *   node botdemo1.js
 *   npm run demo1
 *
 * Para dar de alta mañana:
 *   En WhatsApp (admin): *dar altas* → bot2 → número real (no el de prueba)
 *   o: *dar alta bot2 52155XXXXXXXX*
 */
process.env.WA_CLIENT_ID = process.env.WA_CLIENT_ID || 'bot2';
process.env.WA_BOT_LABEL = process.env.WA_BOT_LABEL || 'Demo Barbería';
process.env.WA_BOT_PERFIL = process.env.WA_BOT_PERFIL || 'barberia';
process.env.WA_TRANSPORT = process.env.WA_TRANSPORT || 'wwebjs';
if (!process.env.WA_PAIRING) process.env.WA_PAIRING = '1';

require('./bot.js');
