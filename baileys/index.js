/** Punto de entrada Baileys. Producción Ajustech (bot1) sigue en ../bot.js */
module.exports = {
    ...require('./auth'),
    ...require('./bridge'),
    createSock: (...args) => require('./createSock').createSock(...args),
    ...require('./sesiones')
};
