# TS-Manager 🤖

Bot oficial de la comunidad de Brawl Stars, **TS Community Brawl**. Gestión de clubes, contratación de servicios con tickets por fases, starboard, postulaciones y utilidades de moderación.

> Hecho a partir de la plantilla [discord.js-bots-template](https://github.com/tumonulo/discord.js-bots-template), creada por el owner de la comunidad, tumonulo.

## ✨ Funcionalidades

Los comandos administrativos con varias operaciones usan un selector `accion`, como `/blacklist`. Asociaciones y encuestas usan subcomandos con sus propios campos. Las utilidades de una sola operación no tienen selector. Los 15 comandos son slash; consulta la [lista completa por permisos](docs/comandos.md).

### 🏆 Clubes de Brawl Stars
- `/clubes` – alta, baja y edición de clubes con tag y país (top local).
- Panel de clubes autoactualizado (trofeos, miembros, tops) y plantilla de promoción.

### 🎫 Servicios y tickets
- Panel de servicios (bots y webs) con catálogo, términos y preguntas frecuentes.
- Tickets `servicios-N` con fases: Solicitado (sin compromiso) → En curso → En revisión → Entregado → Cerrado.
- Formulario previo del cliente, condiciones acordadas por el staff, transcripción `.txt` al hilo y por MD, y valoraciones guardadas.
- Comandos: `/ticket accion:ver|fijar|cerrar` y `/valoraciones` (solo administradores).

### ⭐ Starboard
- Los mensajes con ⭐ suficientes se publican en el canal destacado. Umbral configurable con `/starboard`.

### 📝 Postulaciones y equipo
- Revisión de postulaciones con botones de aceptar/rechazar.
- Sticky de buscar equipo y rol automático por etiqueta del servidor.

### 🛡️ Moderación
- `/staff`, `/purgechannel` y `/revivirchat mensaje:Texto` (staff, solo en el canal general y una vez cada 24 horas, con reserva persistente).

### 💎 Boosters y roles personalizados
- `/boosters accion:configurar rol-doble:@DobleBooster` (administradores): selecciona el rol de doble booster. La posición de los personalizados está fijada en `src/config/boosters.ts`: cada nuevo rol se inserta **justo encima de `1358149399598858462`**, junto a los demás personalizados. El bot necesita **Gestionar roles**, con su rol por encima del separador y del rol doble. El rol doble debe ser decorativo, sin permisos y ajeno a los roles de staff.
- `/boosters accion:rol usuario:@Miembro nombre:MiRol color:#FF73FA`: un administrador crea o edita un único rol por booster activo. `color-secundario` activa un degradado si el servidor tiene `ENHANCED_ROLE_COLORS`; omitirlo restablece el color normal. `icono` admite PNG/JPEG/WebP de hasta 256 KB cuando el servidor tiene `ROLE_ICONS`; `quitar-icono:true` lo elimina. Los roles se crean sin permisos, sin mención y sin separar miembros.
- `/boosters accion:vincular usuario:@Miembro rol:@SuRol`: registra un rol personal ya existente, conservando nombre, colores e icono. El miembro debe ser booster activo y tener asignado ese rol; se comprueba que no esté compartido con otros miembros ni vinculado a otro dueño. Solo al vincularlo pasa a gestionarse su posición y eliminación automática. No se adoptan todos los roles de esa zona, porque no se puede deducir a quién pertenece cada uno.
- Para saber si alguien **es booster**, se consulta su `premiumSince` actual en Discord: si contiene una fecha, está boosteando; si es nulo, no. No es necesario guardar manualmente a los boosters actuales para darles un rol. El comando `/boosters accion:ver usuario:@Miembro` distingue este estado real del contador estimado.
- El doble booster se asigna automáticamente a partir de **dos boosts estimados por avisos de Discord**. Se cuentan los mensajes de sistema de boost y de subida de nivel, incluidos avisos agrupados con cantidad numérica. Sus IDs se guardan en MongoDB y los avisos repetidos/importados no se suman dos veces.
- Los **avisos** son los mensajes automáticos de Discord del tipo «X ha mejorado el servidor» (y los que anuncian que ese boost subió el nivel del servidor). El bot obtiene el canal directamente de la configuración de Discord: **Ajustes del servidor → Vista general → Canal de mensajes del sistema**. Activa los mensajes cuando alguien mejora el servidor y concede al bot **Ver canal** y **Leer historial de mensajes**. `/boosters accion:ver` muestra el canal detectado. Se revisan automáticamente hasta 1000 mensajes en la primera recuperación de cada arranque y los últimos 100 en las siguientes, cada 15 minutos; solo cuentan los avisos del período de boost actual. Los avisos desactivados, borrados, publicados en un canal anterior o fuera de ese historial no se pueden reconstruir.
- **Discord no expone el número de boosts activos por miembro ni avisa si pasa de dos a uno**: el contador es una estimación, no una comprobación exacta. Por tanto, en ese caso el bot **no retira automáticamente el rol doble**. Tras comprobar la cantidad real, `/boosters accion:ajustar usuario:@Miembro cantidad:1` lo corrige y retira el rol doble; desde ese momento solo se suman avisos posteriores. También sirve para registrar boosters anteriores sin avisos disponibles. Los miembros que ya tengan el rol doble necesitan avisos recuperables o un ajuste inicial para que el bot los gestione.
- Al dejar de boostear por completo o salir del servidor, se elimina el rol personalizado y se retira el rol doble gestionado. Un nuevo período de boost empieza con contador nuevo y sin reutilizar el rol personalizado anterior. La sincronización periódica recupera cambios mientras el bot estaba apagado y reintenta fallos de permisos/API conservando los registros pendientes.
- Todo se guarda en la misma **MongoDB configurada por `MONGO_URL`**. La colección `boosters` relaciona servidor, usuario, inicio del boost, rol personal, rol doble gestionado, contador estimado y último ajuste (cantidad, fecha y administrador responsable). `boostevents` guarda cada aviso con su ID único, usuario, servidor, fecha y cantidad; así un aviso importado o recibido otra vez no duplica el contador. `guilds` guarda el rol doble seleccionado. Los registros se crean automáticamente al procesar un aviso o usar los comandos; no se pierde el seguimiento al reiniciar.
- El selector `accion` tiene cinco valores: `configurar` (elegir el rol doble), `rol` (crear/editar), `vincular` (registrar uno existente), `ajustar` (corregir la cantidad) y `ver` (consultar). `ver` muestra el estado actual de Discord y el último recuento guardado **sin modificar roles ni registros**. La recuperación de historial y la sincronización son automáticas. **Todas las acciones de `/boosters` requieren Administrador de Discord.**

Pruebas del módulo: `node --import tsx --test tests/boosters.test.ts` (Discord y MongoDB simulados; no modifica el servidor).

## 🚀 Desarrollo

```bash
pnpm install
pnpm dev    # desarrollo con hot-reload
pnpm build  # compilar y verificar tipos
```

Copia `.env.example` a `.env` y rellena los valores. Los tokens e IDs de este repositorio son privados de TS Community: este código se publica como referencia, el despliegue en producción es interno.

Utilidad: `pnpm exec tsx scripts/clear-tickets.ts` vacía tickets y valoraciones (la numeración vuelve a `servicios-1`). Script de un solo uso: eliminarlo después.

## 📁 Estructura

```
src/
├── commands/slash/admin/   # blacklist, boosters, clubes, purgechannel, staff, starboard, ticket, torneos, valoraciones, verificacion
├── commands/slash/staff/   # asociaciones, encuestas, notas, revivirchat
├── commands/slash/member/  # ping
├── commands/prefix/        # soporte opcional de la plantilla; sin comandos activos
├── events/                 # clientReady, interacciones, reacciones, mensajes
├── interactions/           # botones, modals y selects (fases, briefing, valoración, cierre)
├── models/                 # Guild, Ticket, Review
├── services/               # services (panel), tickets (flujo), clubs, starboard, guild…
├── config/                 # env, países
└── index.ts
```

## 📝 Licencia

MIT. Ver `LICENSE`.
