const menusBot = require('../menus_bot');

function textoMenuAdmin() {
    const bloqueTickets = menusBot.usaTickets()
        ? `*Tickets*\n` +
          `• tickets\n` +
          `• cerrar folio 5\n` +
          `• cerrarfolios 1 2 3\n\n`
        : '';
    return (
        `🛠️ *Comandos admin* (5652395987)\n\n` +
        `*Líneas / bots*\n` +
        `• bots / lineas\n` +
        `• dar altas — te pide el teléfono y te manda el código\n` +
        `• apagar altas — cierra emparejamiento (bot2–bot8)\n` +
        `• apagar altas bot2\n` +
        `• logs / logs bot2 — últimas respuestas de esa línea\n` +
        `• prender bot2 52155XXXXXXXX Sucursal\n` +
        `• apagar bot2\n` +
        `• admin bot2 / quitar admin bot2\n\n` +
        `*Citas*\n` +
        `• citas / agenda — agendadas (tabla de esta línea)\n` +
        `• citas semana / agenda semana — citas de esta semana\n` +
        `• citas mes / agenda mes — citas de este mes\n` +
        `• horarios / horarios hoy / horarios mañana — huecos libres\n` +
        `• agregar cita / añadir cita — alta manual (llamadas)\n` +
        `• (a la hora de la cita te pregunta si llegó; SI/OK o NO)\n` +
        `• si NO llegó: ¿liberar espacio? SI cancela y libera el horario\n` +
        `• concluidas / estado citas / citas concluidas\n` +
        `• cancelar cita 7\n` +
        `• cancelar citas 3 8\n` +
        `• cancelarcitas 1,2\n` +
        `• cancelar folio 7\n` +
        (menusBot.esBarberia()
            ? `• pendientes / solicitudes\n` +
              `• disponibilidad / disponibilidad hoy / disponibilidad alex\n` +
              `• confirmar 3 / confirmar 3 ricardo\n` +
              `• rechazar 4\n\n`
            : `\n`) +
        `*Clientes bot*\n` +
        `• clientes / ver clientes — tabla (nombre, negocio, fecha de pago, pago anterior)\n` +
        `• registrar cliente — guarda nombre y teléfono para reutilizarlo en citas\n` +
        (menusBot.esBarberia()
            ? '\n'
            : `• registrar pagos — pide nombre, folio y teléfono\n` +
              `• pagos — lista de pagos registrados\n\n`) +
        bloqueTickets +
        `*Atender un chat*\n` +
        `• cualquier mensaje tuyo en el chat del cliente pausa el bot *10 min* (solo ese chat)\n` +
        `• si sigues contestando, los 10 min se reinician\n` +
        `• *reactivar* / *NO solo reactivar* — enciende el bot otra vez\n` +
        `• *seguir* — sigues atendiendo (bot sigue pausado)\n` +
        `• botchats / chats pausados — ver chats apagados\n` +
        `• quedo pendiente de mi parte es todo\n` +
        `• SI cierro | NO solo reactivar | seguir\n\n` +
        `*Boletín*\n` +
        `• agregar info / quitar info (en el chat del contacto)\n` +
        `• ver lista\n` +
        `• enviar info\n\n` +
        `*Exclusivos*\n` +
        `• exclusivos\n` +
        `• exclusivo 55… / agregar exclusivo\n` +
        `• quitar exclusivo 55…\n\n` +
        `_Escribe *comandos admin* o *ver comandos* para ver esta lista._`
    );
}

module.exports = {
    textoMenuAdmin
};
