/**
 * Demo Spa (bot3). Mismo motor que bot.js, menú distinto.
 *
 *   node botdemo2.js
 *   npm run demo2
 *
 * Para dar de alta: *dar altas* → bot3 → número real
 *   o: *dar alta bot3 52155XXXXXXXX*
 */
process.env.WA_CLIENT_ID = process.env.WA_CLIENT_ID || 'bot3';
process.env.WA_BOT_LABEL = process.env.WA_BOT_LABEL || 'Demo Spa';
process.env.WA_BOT_PERFIL = process.env.WA_BOT_PERFIL || 'spa';
if (!process.env.WA_PAIRING) process.env.WA_PAIRING = '1';

require('./bot.js');
