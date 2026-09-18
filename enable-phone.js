/**
 * Activa o actualiza una línea WhatsApp (máx. 8; bot5–bot8 arrancan en standby).
 * Uso:
 *   node enable-phone.js bot2 52155XXXXXXXX "Sucursal Norte"
 *   node enable-phone.js bot2 --off
 */
const phones = require('./phones');
const credentials = require('./credentials');

const id = process.argv[2];
const arg2 = process.argv[3];
const labelArg = process.argv[4];

if (!id) {
    console.log('Uso: node enable-phone.js <bot1…bot8> <numero|--off> [etiqueta]');
    console.table(phones.listPhones());
    process.exit(1);
}

const list = phones.listPhones();
const idx = list.findIndex((p) => p.id === id);
if (idx < 0) {
    console.error('ID inválido. Usa bot1..bot8');
    process.exit(1);
}

if (arg2 === '--off') {
    list[idx].enabled = false;
    credentials.save({ phones: list });
    console.log(`Deshabilitada: ${id}`);
} else {
    const pairPhone = String(arg2 || '').replace(/\D/g, '');
    if (pairPhone.length < 10) {
        console.error('Número inválido. Ejemplo: 5215512345678');
        process.exit(1);
    }
    list[idx].pairPhone = pairPhone;
    list[idx].enabled = true;
    if (labelArg) list[idx].label = labelArg;
    credentials.save({ phones: list });
    console.log(`Habilitada: ${id} → ${pairPhone} (${list[idx].label})`);
}

console.table(phones.listPhones());
console.log('Luego: npm run pm2:reload');
