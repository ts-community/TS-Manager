# Comandos y permisos

Estado: 2 de enero de 2027. **15 comandos, todos slash.**

Los comandos administrativos conservan un comando por función y un selector `accion` cuando tienen varias operaciones, como `/blacklist`. Si se omite la acción, se hace una consulta; el bot valida los campos necesarios y rechaza opciones que no correspondan. No se agrupan todas las funciones en un único `/admin`.

`/asociaciones` y `/encuestas` usan subcomandos: cada tarea tiene campos distintos y Discord muestra solo los que corresponden. `/notas` conserva un selector pequeño de acciones. `/ping`, `/valoraciones` y `/revivirchat` realizan una sola operación y no necesitan selector.

Se retiraron `/agenda`, `/tickets`, `!ping` y `enviarguia`. Revivirchat pasa a `/revivirchat`; ya no hay comandos activos de prefijo.

## Administradores

Se exige el permiso real **Administrador de Discord**. Tener un rol llamado “Admin” sin ese permiso no basta.

| Comando | Acciones | Opciones según la acción |
|---|---|---|
| `/blacklist` | `lista` (defecto), `ver`, `añadir`, `quitar` | Añadir: usuario, categoría, motivo y duración. Quitar: usuario y categoría. Ver: usuario opcional (tú por defecto) y categoría opcional. Lista: categoría opcional. |
| `/boosters` | `ver` (defecto), `rol`, `vincular`, `ajustar`, `configurar` | Todas las acciones requieren Administrador. Configurar: rol-doble. Rol: usuario, nombre, color y opcionalmente color-secundario, icono, quitar-icono. Vincular: usuario y rol existente exclusivo de esa persona. Ajustar: usuario y cantidad. Ver admite usuario opcional y no modifica roles. |
| `/clubes` | `ver` (defecto), `añadir`, `editar`, `quitar` | Añadir: tag; país y rol opcionales. Editar/quitar: tag o nombre, nunca ambos. Editar admite país y/o rol. El rol es un selector nativo y debe ser decorativo, ajeno a staff y gestionable por el bot. |
| `/purgechannel` | `ver` (defecto), `añadir`, `editar`, `quitar` | Añadir: canal y minutos opcionales (5 por defecto). Editar: canal y minutos. Quitar: canal. Exige permisos para leer y borrar mensajes; respeta mensajes fijados y paneles protegidos. |
| `/staff` | `ver` (defecto), `añadir`, `quitar` | Añadir/quitar: rol. `@everyone` no puede registrarse y tampoco concede acceso si quedó en una configuración antigua. |
| `/starboard` | `ver` (defecto), `configurar` | Configurar: estrellas, entre 1 y 50. |
| `/ticket` | `ver` (defecto), `fijar`, `cerrar` | Se aplica al ticket del canal actual. Fijar: estado. Cerrar pide confirmación; una solicitud caducada no permite cerrar. Fijar es una corrección administrativa que puede saltar fases. |
| `/torneos` | `lista` (defecto), `crear`, `editar`, `configurar`, `cancelar` | Crear: nombre, fecha `DD/MM/AAAA`, hora `HH:mm` de España peninsular y cupos. Opcionales: modalidad (equipos), duración (2 horas), evento (sí). Editar: fecha/hora/cupos/duración, al menos uno. Configurar: canal-inscripciones y/o canal-inscritos; sincroniza los paneles. Cancelar: nombre opcional, torneo activo por defecto. Lista: incluir-cancelados opcional. |
| `/valoraciones` | Consulta única | Media, total y últimas cinco valoraciones de servicios, en privado. |
| `/verificacion` | `ver` (defecto), `publicar-panel`, `cambiar-tag`, `desverificar` | Cambiar-tag: usuario y tag. Desverificar: usuario. Ver conserva el resumen publicado en el canal; las operaciones sobre miembros responden en privado. |

`/verificacion` administra las cuentas vinculadas y los roles de otros miembros, por eso sigue reservado a administradores. Los miembros se verifican por sí mismos con el botón del panel; no necesitan acceso al comando.

Ejemplos:

```text
/blacklist accion:añadir usuario:@Persona categoria:Torneos motivo:Motivo duracion:1 semana
/clubes accion:añadir tag:#2ABC123 pais:ES rol:@MiembrosClub
/staff accion:añadir rol:@Moderadores
/torneos accion:crear nombre:Copa fecha:15/07/2027 hora:20:30 cupos:16
/ticket accion:cerrar
```

Los valores con elecciones (categoría, duración, modalidad, cupos, etc.) se seleccionan en Discord. Los ejemplos muestran sus etiquetas para que se puedan reconocer.

## Staff y administradores

El filtro general exige Administrador o un rol registrado mediante `/staff accion:añadir`. No se exige que el ejecutor tenga personalmente Gestionar roles; las operaciones las hace el bot con sus propios permisos.

| Comando | Acciones | Restricciones adicionales |
|---|---|---|
| `/revivirchat mensaje` | Envío único | Solo en el canal general configurado. Una mención al rol de avisos cada 24 horas por servidor/canal; otras menciones escritas en el texto no notifican. La reserva está en MongoDB, sobrevive al reinicio y evita envíos simultáneos. Si falla el envío, se libera para reintentar. La confirmación es privada. |

## Staff registrado del equipo

Estos comandos usan el rango operativo de TS. **Un administrador sin rol de staff registrado no sustituye ese rango.** Se conserva esta política, porque las operaciones del equipo trabajan con miembros del staff.

| Comando | Consultas accesibles al staff |
|---|---|
| `/asociaciones ver` | `asociacion` o `encargado` opcionales; no ambos. Sin esos campos abre el selector. |
| `/encuestas mis-turnos` y `/encuestas semana` | Consulta de los turnos propios o del reparto completo. Sin campos adicionales. |
| `/notas` | `accion:ver`, con `usuario` opcional (tú por defecto). |

## Instructor o superior

Se requiere un rol de staff registrado igual o superior al rol configurado en `PANEL_MIN_ROLE_ID` (o su referencia predeterminada). No basta un rol alto que no esté registrado como staff.

| Comando | Acciones de gestión |
|---|---|
| `/asociaciones` | `crear`: representante y dias; nombre/emoji para crear canal, o canal existente; encargado opcional. `editar`: asociacion y al menos un cambio entre nombre, representante, encargado, dias y canal. `quitar`: asociacion; pide confirmación y retira el registro, conservando el canal. |
| `/encuestas` | `editar` y `cancelar`: dia y alcance. Editar admite titular opcional y abre el editor de refuerzos. Se conserva la elección entre esta semana y plantilla recurrente, con confirmación de guardado. |
| `/notas` | `añadir`: usuario. Abre un formulario para la observación. El rango se vuelve a comprobar al enviar, no solo al abrir el formulario. |

Ejemplos con subcomandos:

```text
/asociaciones ver encargado:@Persona
/asociaciones crear representante:@Persona dias:7 nombre:Comunidad emoji:🤝
/asociaciones editar asociacion:Comunidad dias:14
/encuestas semana
/encuestas editar dia:Lunes alcance:Solo esta semana titular:@Persona
```

## Miembros

`/ping`: consulta de latencia. No exige staff ni Administrador.

## Automatizaciones y límites

- Los roles personales de boosters se colocan justo encima de `1358149399598858462` y se eliminan al terminar el boost o salir del servidor.
- El doble booster se estima contando mensajes automáticos del canal del sistema de Discord. Se recupera el historial sin otro comando. **Discord no comunica la bajada de dos boosts a uno**; tras comprobarlo, un administrador debe usar `/boosters accion:ajustar usuario:@Persona cantidad:1` para retirar el doble rol. La pérdida total sí se detecta automáticamente.
- La verificación no asigna ni retira roles de club inseguros aunque sigan guardados de una configuración antigua. Los avisos del log permiten localizar y corregir esos registros.
- Las asociaciones validan duplicados antes de crear canales y deshacen la creación si no se puede guardar el registro.
- El bot necesita los permisos y la jerarquía correspondientes en Discord. Esta documentación describe el código; las asignaciones reales y la autorización interna de la API del panel deben comprobarse en el entorno de despliegue.

Inventario técnico: `node --import tsx scripts/list-commands.mts`. Solo carga definiciones, no ejecuta acciones, y actualiza `qa/revision-comandos.json`.
