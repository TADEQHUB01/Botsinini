/**
 * Carga SOLO el archivo de conversación del bot activo.
 * bot1 → ajustech/functionAjustech | bot2 → barber20/functionBarber20 | bot3 → hangar66/functionHangar66
 */
const menusBot = require('./menus_bot');

const POR_PERFIL = Object.freeze({
    ajustech: './ajustech/functionAjustech',
    barberia: './barber20/functionBarber20',
    taller: './hangar66/functionHangar66',
    spa: './hangar66/functionHangar66',
    clinica: './hangar66/functionHangar66',
    linea: './functionLinea'
});

const archivo = POR_PERFIL[menusBot.perfilId()] || POR_PERFIL.linea;
module.exports = require(archivo);
