# Revisión de comandos — TS-Manager

> **Actualización, 2 de enero de 2027:** se conserva el selector `accion` de `/blacklist` en administración; asociaciones y encuestas usan subcomandos con sus propios campos. Boosters queda íntegramente para administradores, se retiran agenda y enviarguia, y revivirchat pasa a slash. Se corrigieron los errores prioritarios y retiraron los duplicados. Este documento conserva la auditoría previa: sus descripciones y propuestas corresponden al estado anterior a las correcciones. La lista vigente está en [comandos y permisos](../docs/comandos.md), y `revision-comandos.json` contiene el inventario actualizado de 15 comandos, todos slash.

Fecha: 1 de enero de 2027.

Se revisaron **19 comandos: 16 slash y 3 de prefijo**, sus definiciones, el cargador, los filtros generales de permisos y los servicios/componentes relacionados con sus acciones. No hay comandos de menú contextual implementados. El inventario extraído de los builders está en [revision-comandos.json](revision-comandos.json).

Esta auditoría conserva los comandos y permisos anteriores a la revisión. Se distingue entre errores comprobados, riesgos de configuración y decisiones que dependen del funcionamiento del equipo. No se dispone de las credenciales ni de la configuración real de roles en Discord; los permisos descritos son los que imponía el código. La autorización del backend del panel, externo a este repositorio, no se puede certificar aquí.

## Resultado prioritario

### 1. Alta: la configuración de staff acepta `@everyone`

`/staff añadir-rol` guarda cualquier rol seleccionado sin excluir el rol del servidor. `hasPermission` comprueba si alguno de los roles efectivos del miembro está en esa lista; la caché de roles de un `GuildMember` incluye `@everyone`.

**Efecto:** si un administrador registra accidentalmente `@everyone`, miembros normales pasan el filtro general de staff. No concede el permiso Discord Administrador ni el rango Instructor por sí mismo, pero abre las acciones y consultas reservadas al staff que dependen de ese filtro.

Se reprodujo con objetos reales de discord.js, sin conexión: un miembro sin roles explícitos pasó de `staff: false` a `staff: true` al registrar el ID del servidor como rol de staff.

**Propuesta:** rechazar `role.id === guild.id` antes de guardar y rechazar también esa entrada al evaluar permisos, para cubrir configuraciones antiguas. Revisar la lista actual en producción. No es un acceso sin intervención previa: requiere esa configuración peligrosa por un administrador.

Evidencia: `src/commands/slash/admin/staff.ts:60`, `src/commands/slash/admin/staff.ts:67`, `src/services/permissions.ts:41`.

### 2. Alta: los roles de clubes no tienen una validación segura para su asignación automática

`/clubes editar` permite resolver un rol por texto/ID y lo guarda sin validar sus permisos o que sea un rol de staff. El filtro del autocompletado solo limita por jerarquía y rol administrado; tampoco excluye permisos sensibles. `ensureClubRole` reutiliza un rol por nombre sin comprobar esas propiedades. La verificación añade después el rol configurado a los miembros del club.

**Efecto:** una configuración equivocada puede hacer que la verificación automática asigne un rol con permisos sensibles. La modificación de la configuración sigue siendo exclusiva de administradores; no se ha demostrado una escalada autónoma de un miembro normal.

**Propuesta:** usar un selector de rol y validar también en ejecución: rol específico del club, sin permisos sensibles, ajeno a staff, no `@everyone`, no administrado y por debajo del bot. Aplicar las comprobaciones también al reutilizar roles por nombre.

Evidencia: `src/commands/slash/admin/clubes.ts:81`, `src/commands/slash/admin/clubes.ts:337`, `src/commands/slash/admin/clubes.ts:444`, `src/services/clubs.ts:94`, `src/services/verification.ts:619`.

### 3. Media: `/clubes agregar` ignora el rol elegido

El comando ofrece `rol` y lo resuelve, pero la rama `accion:agregar` llama a `ensureClubRole` y guarda ese resultado sin usar `roleOption`. La opción sí se usa al editar.

**Efecto:** el administrador puede elegir un rol y recibir otro creado/reutilizado automáticamente. Si no se puede consultar el nombre del club, incluso puede guardarse sin rol pese a haber elegido uno.

**Propuesta:** convertir a `/clubes añadir tag [pais] [rol]`; usar el rol seleccionado tras validarlo o crear uno cuando se omita. Sustituir `tag`/`nombre` simultáneos para seleccionar un club existente por un único campo `club` con autocompletado.

Evidencia: `src/commands/slash/admin/clubes.ts:337`, `src/commands/slash/admin/clubes.ts:357`, `src/commands/slash/admin/clubes.ts:376`.

### 4. Media: varias interacciones pueden caducar antes de recibir respuesta

`/clubes` consulta MongoDB y puede consultar Brawl Stars antes de responder, sin `deferReply`. `/ticket ver|fijar` consulta el ticket antes de responder, y fijar espera además a editar mensajes; `/valoraciones` carga las valoraciones antes de responder. `/encuestas` consulta rango y API antes de `reply`; la API admite una espera de hasta diez segundos.

**Efecto:** funcionan con servicios rápidos, pero pueden fallar como interacción caducada cuando se ralentizan MongoDB o las APIs. Es un riesgo derivado del orden del código, no una latencia medida en producción.

Discord exige reconocer inicialmente las interacciones dentro de tres segundos; aplazar la respuesta permite completar después el trabajo. [Documentación oficial](https://docs.discord.com/developers/interactions/receiving-and-responding).

**Propuesta:** reconocer pronto la interacción y terminar con `editReply`, o usar `deferUpdate` en los componentes que corresponda. En los comandos que abren modales, conservar el flujo específico de `showModal`.

Evidencia: `src/commands/slash/admin/clubes.ts:218`, `src/commands/slash/admin/ticket.ts:48`, `src/commands/slash/admin/valoraciones.ts:19`, `src/services/surveys.ts:231`, `src/services/surveys.ts:247`, `src/services/staff.ts:25`.

### 5. Media: crear una asociación puede dejar un canal sobrante

La rama que crea un canal lo hace antes de comprobar si ya existe una asociación con ese nombre. Si encuentra el duplicado después, devuelve un error y no elimina el canal que acaba de crear. Tampoco hay compensación si falla la escritura posterior en MongoDB.

**Propuesta:** validar duplicados y datos antes de crear el canal y deshacer la creación si el registro no se puede guardar. Validar también que el encargado elegido sea staff, como ya se hace al editar mediante `persistAssociation`.

Evidencia: `src/commands/slash/staff/asociaciones.ts:213`, `src/commands/slash/staff/asociaciones.ts:240`, `src/commands/slash/staff/asociaciones.ts:249`, `src/commands/slash/staff/asociaciones.ts:258`, `src/services/asociaciones.ts:924`.

### 6. Media: el límite de `revivirchat` se pierde al reiniciar

El plazo de 24 horas se guarda en una variable de proceso. Reiniciar permite volver a mencionar el rol antes de que transcurran las 24 horas. Dos ejecuciones simultáneas pueden superar la comprobación antes de que se actualice la variable, porque se actualiza después del envío.

**Propuesta:** guardar una reserva atómica del envío en MongoDB y persistir la hora por servidor/canal. Mantener el límite a un canal y la lista cerrada de menciones permitidas, que ya son controles adecuados.

Evidencia: `src/commands/prefix/staff/revivirchat.ts:10`, `src/commands/prefix/staff/revivirchat.ts:29`, `src/commands/prefix/staff/revivirchat.ts:77`, `src/commands/prefix/staff/revivirchat.ts:83`.

## Inventario completo y propuesta por comando

“Admin” significa permiso Discord **Administrador**, no un nombre de rol. “Staff” significa al menos un rol registrado en `staffRoleIds`. “Instructor” exige además alcanzar el rol de referencia usado por `staffRank` dentro del servidor TS.

| Comando actual | Permiso efectivo | Evaluación y propuesta |
|---|---|---|
| `/blacklist` | Admin | Mantener. Sustituir `operacion` y los cinco campos opcionales actuales por `añadir`, `quitar`, `ver`, `lista`. En añadir exigir usuario, categoría, motivo y duración; en quitar solo usuario y categoría. La categoría se ofrece actualmente pero se ignora en consultar. Aclarar que añadir en torneos también retira inscripciones y puede borrar el equipo si el afectado es líder. |
| `/clubes` | Admin | Mantener. `añadir`, `editar`, `quitar`, `ver`; selector nativo para rol, un solo selector `club` para los existentes. Corregir el rol ignorado y las validaciones anteriores. |
| `/purgechannel` | Admin | Mantener. Nombre más claro en español: `/limpieza añadir|editar|quitar|ver`. Hoy cambiar intervalo requiere quitar y volver a agregar. Antes de activar, comprobar permisos del bot y explicar qué se borra; requiere decidir si se añade confirmación. |
| `/staff` | Admin | Mantener; es configuración de accesos. Simplificar a `añadir rol`, `quitar rol`, `ver`. Rechazar `@everyone`. La caché ya se actualiza tras los cambios; eso está bien implementado. |
| `/starboard` | Admin | Mantener `configurar estrellas` y `ver`; ya es corto y coherente. No hace falta añadir funciones ni fusionarlo. |
| `/ticket` | Admin; cierre además revalida Admin en el servicio | Mantener `ver`, `fijar estado`, `cerrar`. `fijar` es una corrección administrativa que puede saltar fases; debe seguir separada del flujo normal con botones y quedar descrita como tal. Aplazar respuesta antes de operaciones lentas. |
| `/tickets cerrar` | Admin; cierre además revalida Admin en el servicio | Duplicado funcional de `/ticket cerrar`: llama al mismo servicio. Retirar tras actualizar las referencias y avisar del nombre único. |
| `/torneos` | Admin | Mantener crear/editar/configurar/cancelar/lista. Crear tiene 11 opciones y 7 obligatorias, con límites condicionales. Propuesta: `nombre`, `fecha`, `hora`, `cupos`, y opcionales `modalidad`, `duracion`, `evento`; validar formato y zona Europe/Madrid. Usar `editar` en lugar de `actualizar`; actualizar paneles automáticamente al configurar sus canales para evitar otra bandera. |
| `/valoraciones` | Admin | Mantener como consulta global de servicios; no duplicar dentro de cada ticket solo por reducir nombres. Aplazar respuesta y calcular media/recuento en MongoDB, leyendo aparte solo las últimas cinco. |
| `/verificacion` | Admin | Mantener. Convertir `accion` en `ver`, `publicar-panel`, `cambiar-tag usuario tag`, `desverificar usuario`. Así Discord exige los campos necesarios para cada acción. `ver` puede seguir publicando el resumen si ese uso es deliberado; no cambiar su visibilidad sin decidirlo. |
| `/agenda` | Filtro general Staff/Admin; el backend puede exigir más | Mantener sin opciones: consulta personal útil y ya privada. Depende de `INTERNAL_API_KEY` y del panel. No se ha comprobado el backend. |
| `/asociaciones` | Staff real para mostrar; Instructor para crear/editar/eliminar; sin bypass Admin en `staffRank` | Mantener. Unificar `mostrar` a `ver`, selector `asociacion` en ver/editar/quitar y `dias` para frecuencia. No permitir simultáneamente asociación y staff si una opción se va a ignorar. Aclarar que eliminar retira el registro y no borra el canal. Corregir la creación antes de simplificar. |
| `/boosters` | Staff/Admin; configurar solo Admin | Mantener las cinco opciones actuales: configurar/rol/vincular/ajustar/ver. Se acaban de simplificar por petición del usuario. Mantener visible que el contador doble es estimado y que dos→uno requiere corrección del staff. No añadir comandos de mantenimiento otra vez. |
| `/encuestas` | Staff real para mis-turnos/semana; Instructor para asignar/editar/cancelar | Mantener mis-turnos, semana, editar y cancelar. Asignar y editar abren prácticamente el mismo editor; asignar fija alcance plantilla y un titular inicial. Se pueden fusionar en `editar dia alcance [titular]`, conservando los selectores y la confirmación. No eliminar la distinción entre esta semana y plantilla. |
| `/notas` | Filtro general Staff/Admin para ver, más autorización de la API; Instructor local para abrir añadir | Mantener añadir/ver. Usar `usuario` como nombre del destinatario para coherencia con otros comandos si se adopta esa convención. Revisar la comprobación de permisos al enviar el modal y al paginar; hoy la protección adicional depende del backend. |
| `/ping` | Miembros | Mantener como diagnóstico sencillo. Un pequeño límite por usuario evitaría respuestas repetitivas, pero no es un fallo de permisos. |
| `!enviarguia` | Admin | Mantener si se usa para publicar la guía. Se puede migrar a `/guia publicar` para que sea descubrible. Es una publicación en dos mensajes y borra la invocación, por lo que su restricción a Admin es razonable. La guía contiene menciones de comandos que habría que actualizar al renombrar. |
| `!revivirchat texto` | Staff/Admin; además solo canal general | Mantener la función; migrar a `/revivirchat mensaje` si se quiere una interfaz uniforme. Corregir la persistencia del límite antes de migrar. |
| `!ping` | Miembros | Duplica el diagnóstico de `/ping`. Se puede retirar si el equipo acepta usar slash para ello. |

Los prefijos `!` de la tabla son ejemplos: el prefijo efectivo viene de `PREFIX`. No hay datos de uso que permitan afirmar que un comando está abandonado; las retiradas propuestas se basan en duplicación funcional.

## Coherencia de opciones

1. Usar subcomandos para operaciones distintas. Evitar `accion`/`operacion` con todos los argumentos opcionales: blacklist, clubes y verificación son los casos más claros.
2. Elegir un vocabulario compartido: `ver`, `añadir` o `crear`, `editar`, `quitar`. Reservar `eliminar` para un borrado cuyo alcance se describa expresamente. No cambiar todos los nombres solo por estética.
3. Usar `usuario` para una persona genérica; conservar `representante`, `titular` o `encargado` cuando describen funciones diferentes. No mezclar selector del objeto con el nuevo valor: `asociacion` selecciona y `nombre` modifica.
4. Usar nombres con guiones para opciones compuestas: actualmente torneos usa `max_equipos`, `duracion_horas`, etc., mientras asociaciones y boosters usan guiones.
5. Si un campo se ignora en una operación, separarlo en otro subcomando o rechazar la combinación. Ejemplos: categoría al consultar blacklist, rol al agregar club, o staff cuando ya se ha elegido una asociación.
6. Usar selectores nativos para miembros, roles y canales. El campo rol de clubes es texto con autocompletado y validación manual; se puede reemplazar por un selector de rol.
7. Eliminar únicamente opciones que ya no aporten una decisión: por ejemplo actualizar paneles puede ser automático tras cambiar canales. Fecha, zona horaria, modalidad, alcance semanal y duración sí son decisiones reales.

## Política de permisos que debe quedar explícita

- El cargador asigna `admin`, `staff` o `member` según la carpeta. En ejecución, Administrador pasa el filtro general; `staffRank`, en cambio, exige siempre un rol de staff real. Por eso un Admin sin rol de staff pasa el primer filtro y puede ser rechazado después en asociaciones, encuestas o añadir notas. El comentario del helper muestra que la exigencia de rol real es deliberada: no conviene cambiarla por un bypass general sin decidirlo.
- Configurar accesos y automatizaciones destructivas debe seguir siendo Admin: staff, clubes, limpieza y configuración de paneles/beneficios.
- El staff básico puede consultar y realizar sus tareas. Las operaciones de gestión del equipo conservan Instructor donde ya está establecido: asociaciones, reparto de encuestas y creación de notas.
- Boosters permite crear/vincular/ajustar a cualquier staff registrado. Esa es la política actual elegida para esa función; el usuario puede decidir si ajustar debe subir de rango, pero la auditoría no lo cambia.
- Un rol con Gestionar roles no equivale por sí solo a staff ni a Admin en estos comandos. El bot realiza las operaciones con sus propios permisos.
- La visibilidad del comando en el menú no sustituye al filtro de ejecución. Los slash de Admin tienen permisos predeterminados de Discord; los de staff dependen además del filtro del bot y de la configuración de Integraciones del servidor.
- El autocompletado no aplica el filtro general del handler. Asociaciones lo revalida por su cuenta; clubes no. Conviene unificar la comprobación sin afirmar que se haya demostrado una fuga de datos, porque también intervienen los permisos de Discord.
- Los botones de asociaciones y encuestas revalidan rango. Los componentes de notas llaman a la API sin una comprobación equivalente en el bot; hay que verificar también las rutas del backend antes de afirmar que están autorizadas correctamente.
- La mayoría de comandos administrativos consulta o modifica información interna pero responde públicamente en el canal de invocación. Propuesta: respuestas privadas para gestión y moderación; mantener publicaciones expresas como guía, paneles y resumen de verificación donde sea necesario.
- El acceso de staff usa configuración del servidor de `GUILD_ID`, mientras `staffRank` y la API usan el servidor de `staffChannels.guild`. Verificar que coinciden al arrancar evita rechazos difíciles de explicar.

## Aspectos correctos que conservar

- El filtro de permisos existe tanto para slash como para prefijos; no se confía solo en ocultar comandos.
- `/staff` actualiza la caché después de añadir/quitar roles.
- Cerrar tickets exige Admin también en el servicio y tiene solicitud/confirmación; no conviene rebajarlo automáticamente a staff.
- Las asociaciones separan consulta de gestión y protegen sus componentes.
- Encuestas distingue cambios de la semana de los recurrentes, tiene borradores vinculados al actor y confirmación de guardado.
- Los roles personalizados de boosters no tienen permisos y no pueden confundirse con roles de staff, el rol doble o el separador.
- Las menciones de `revivirchat` están restringidas al rol previsto y el comando comprueba el canal.

## Orden de aplicación propuesto

1. Proteger roles de staff y clubes, corregir el rol ignorado y el reconocimiento de interacciones lentas.
2. Corregir la creación de asociaciones y la reserva persistente de revivirchat.
3. Acordar la política Admin frente a staff/Instructor y verificar la autorización de las rutas de notas en el backend.
4. Convertir blacklist, clubes y verificación a subcomandos; simplificar fechas/cupos de torneos y fusionar asignar/editar encuestas.
5. Retirar `/tickets` y, si se acepta usar slash, `!ping`: **19 → 17 entradas** sin quitar capacidades distintas. Las migraciones de guía/revivirchat cambian interfaz, no añaden funciones.
6. Actualizar guía, README, referencias y pruebas de builders/permisos antes del siguiente despliegue. Mantener temporalmente los nombres antiguos solo si el equipo necesita una transición.

## Validación de esta revisión

- Se importaron las 19 definiciones y se serializaron todos los builders sin ejecutar sus acciones, sin login y sin conectar MongoDB.
- Se extrajeron nombres, tipos, permisos de carpeta, opciones, obligatoriedad, límites y elecciones a `revision-comandos.json`.
- Se comprobó el caso de `@everyone` con `Client`, `Guild` y `GuildMember` de discord.js en memoria y configuración ficticia: `false → true` para el filtro staff.
- El resto de hallazgos proviene de lectura de handlers y servicios. No se probaron APIs de producción, roles actuales del servidor ni frecuencia real de uso.
- La simplificación de torneos y los cambios de nombres son propuestas; todavía requieren diseño/implementación y pruebas específicas. Las pruebas previas de boosters no demuestran la corrección del resto del bot.
