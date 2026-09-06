function textoMenuAdmin() {
    return (
        `🛠️ *Comandos admin* (5652395987)\n\n` +
        `*Líneas / bots*\n` +
        `• bots / lineas\n` +
        `• dar altas — te pide el teléfono y te manda el código\n` +
        `• apagar altas — cierra emparejamiento (bot2–bot4)\n` +
        `• apagar altas bot2\n` +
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
        `• cancelar cita 5\n` +
        `• cancelar citas 3 7\n` +
        `• cancelarcitas 1,2\n` +
        `• cancelar folio 5\n\n` +
        `*Clientes bot*\n` +
        `• clientes / ver clientes — tabla (nombre, negocio, fecha de pago, pago anterior)\n` +
        `• registrar cliente — guarda nombre y teléfono para reutilizarlo en citas\n` +
        `• registrar pagos — pide nombre, folio y teléfono\n` +
        `• pagos — lista de pagos registrados\n\n` +
        `*Tickets*\n` +
        `• tickets\n` +
        `• cerrar folio 5\n` +
        `• cerrarfolios 1 2 3\n\n` +
        `*Atender un chat*\n` +
        `• hola que tal — pausa bot solo ahí\n` +
        `• (cualquier mensaje tuyo en ese chat también lo silencia)\n` +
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
        `*Familia (fambot)*\n` +
        `• fam / familia\n` +
        `• fam 55… / agregar fam / activar fambot 55… / encender fambot 55…\n` +
        `• quitar fam 55…\n\n` +
        `_Escribe *comandos admin* o *ver comandos* para ver esta lista._`
    );
}

module.exports = {
    textoMenuAdmin
};
