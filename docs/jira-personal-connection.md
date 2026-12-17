# Conexión personal de Jira con token de API

OAuth es ahora el flujo principal: ver [Jira OAuth](jira-oauth.md). El formulario de token manual se mantiene solo en desarrollo; el backend rechaza nuevos guardados manuales en producción. Las cuentas que ya usan OAuth se reemplazan mediante una nueva autorización OAuth.

## Uso

Menú del usuario → **Mis integraciones**. También está disponible en **Configuración → Integraciones** para los administradores de proyectos.

1. Completa URL del sitio (`https://empresa.atlassian.net`), correo Atlassian y token de API.
2. Para un token con ámbitos que requiera el gateway Atlassian, abre las opciones y completa el Cloud ID del mismo sitio.
3. Pulsa **Validar y guardar conexión**. La API consulta `GET /rest/api/3/myself`; para tokens con Cloud ID también consulta `GET /rest/api/3/serverInfo` para comprobar la correspondencia del sitio. Si falla, conserva la conexión anterior.
4. Un administrador configura el proyecto y tipo de incidencia en **Configuración → Integraciones → Destino de Jira para este proyecto** (también disponible en Editar Proyecto).
5. Cada persona crea reportes usando sus propias credenciales y los permisos de su cuenta de Jira. El destino del proyecto es compartido; debe pertenecer al mismo sitio que su cuenta.

Una cuenta Jira por usuario de QA Tracker en esta primera versión. Puede servir para varios proyectos del mismo sitio. Reemplazar el sitio requiere revisar los destinos de los proyectos.

Guardar credenciales no crea tickets ni envía evidencias. El reporte sigue requiriendo vista previa y clic manual. El bloqueo global `JIRA_ENABLE_WRITES` se conserva y no se cambia al guardar credenciales.

**Desconectar** elimina el token cifrado de QA Tracker y bloquea el uso del token anterior del entorno para ese usuario. No elimina tickets ni revoca el token en Atlassian: esa revocación se realiza desde Atlassian. Los destinos de los proyectos se conservan para una futura reconexión.

El estado muestra cuándo se validó por última vez, no una consulta permanente de vigencia. Si Jira rechaza un token vencido/revocado, se muestra el error y la persona debe reemplazarlo. No se renueva automáticamente.

## Enviar una exploración a un ticket existente

Con el mismo permiso que crear reportes (roles de ingeniería), `JIRA_ENABLE_WRITES=true`, destino configurado y el mismo sitio que la cuenta de la persona. Se publica como ella: un comentario con el resumen y, opcionalmente, el PDF como adjunto.

- `GET /api/jira-integration/:projectKey/issues/:issueKey?testRunId=<documentId>` devuelve `{ key, summary, status, projectKey, projectName, url, previousSends: [{ sentAt, attachment }] }` (envíos completados de esa ejecución a ese ticket, máx. 10, el más reciente primero). Si Jira responde 404: «No encontramos ese ticket en Jira o tu cuenta no puede verlo.»
- `POST /api/jira-integration/:projectKey/issues/:issueKey/comments` (`multipart/form-data`: `testRunId`, `sendId` UUID generado por el cliente, `comment` hasta 16000 caracteres y `files` opcional; el middleware de Strapi borra el temporal de ese campo aunque una política rechace antes la petición) devuelve `{ key, url, commentId, attachment, warning }`.
- Vale cualquier ejecución `exploratory` del proyecto, también finalizada: no modifica el cuaderno. La clave del ticket se normaliza a mayúsculas y puede ser de cualquier proyecto del sitio que la cuenta vea.
- El PDF (un solo archivo, hasta 25 MB) se valida por sus bytes (`%PDF-`), no por extensión ni MIME; el nombre se sanea en el servidor y el temporal se borra siempre. El cuerpo `multipart` no está limitado por `jsonLimit`.
- Orden: reserva en `jira-export` con `exportKey = <testRunId>:comment:<ISSUE>:<sendId>` (bloqueo único frente a doble clic), después adjunta el PDF y por último publica el comentario (ADF generado desde texto plano: primera línea en negrita, listas `- `, líneas que acaban en `:` en negrita, enlaces https). La fila usa los estados existentes; el id del comentario viaja en `issueUrl` (`...?focusedCommentId=<id>`), sin cambiar el esquema.
- Rechazo seguro (400/401/403/404/413/422/429): estado `rejected`, reintentable con el mismo `sendId`. Si el PDF ya subió y el comentario se rechaza, `attachmentState` queda `uploaded` y el reintento solo comenta. Timeout, red o 5xx: estado `uncertain`, bloqueado hasta que alguien revise el ticket en Jira. El mismo `sendId` ya completado devuelve el resultado guardado sin llamar a Jira; en curso responde «Este envío está en curso.»
- Códigos estables en `error.details.code` (los mensajes pueden cambiar): `JIRA_SEND_UNCERTAIN` (incierto, también el reintento de una fila `uncertain`), `JIRA_SEND_IN_PROGRESS` y `JIRA_SEND_REJECTED` (con `details.attachment`: `true` si el PDF ya está en el ticket). Una fila `rejected` admite el mismo `sendId` con un comentario editado o sin PDF; un PDF ya subido no se vuelve a subir.
- Si el ticket se movió, el GET responde con su clave canónica en `key`, `url` y `previousSends`.
- Los errores y registros no incluyen cuerpos de Jira, tokens ni el texto del comentario.

## Configuración del servidor

`JIRA_CREDENTIALS_ENCRYPTION_KEY`: 32 bytes aleatorios codificados en base64. Se configura solamente en el backend, nunca con prefijo `VITE_`. La base local ya tiene una clave configurada. En otro entorno hay que provisionarla en su gestor de secretos. Conservarla junto con el respaldo seguro del entorno: cambiarla sin recifrar las credenciales impide recuperarlas y exige reconectar las cuentas.

La nueva tabla `jira_accounts` contiene una fila por usuario y un token cifrado con AES-256-GCM, nonce aleatorio y asociación autenticada al ID del usuario. Las respuestas solo devuelven estado y metadatos. No existen rutas CRUD públicas del modelo, y los campos sensibles son privados. No se altera la tabla de proyectos.

Los endpoints `GET`, `PUT` y `DELETE /api/jira-account` verifican JWT de usuario, cuenta activa y membresía activa. El ID del propietario siempre proviene de la sesión; no se acepta en el cuerpo. Las credenciales de automatización no sirven para estos endpoints. Se limitan las validaciones a seis por minuto y usuario/proceso.

El formulario no guarda tokens en localStorage, sessionStorage ni en la caché de mutaciones. Limpia el campo después de cada intento. Las credenciales viajan al backend por HTTPS en producción, y de allí a Jira con Basic Auth. Se restringen destinos a sitios HTTPS `*.atlassian.net` y el gateway oficial, sin redirecciones.

Compatibilidad: si el usuario aún no tiene fila guardada y coincide con `JIRA_QA_USER_ID`, se conserva la conexión antigua del entorno. Al guardar desde el formulario tiene prioridad la nueva conexión. Al desconectar no hay retorno silencioso a las credenciales del entorno. No se migran ni se reemplazan automáticamente los tokens reales durante el desarrollo.

## Alcance temporal y despliegue

Esta es la implementación transitoria solicitada para evaluación interna. Atlassian documenta restricciones para aplicaciones cloud que recopilan tokens de sus usuarios y recomienda una aplicación OAuth 3LO distribuible: [documentación oficial](https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/). Resolver ese requisito mediante OAuth antes de ofrecer este método a clientes en producción. No se ha desplegado este cambio.

## Verificación

Pruebas con Jira simulado: cifrado aleatorio, rechazo de texto modificado/otro propietario, aislamiento por usuario, conservación de la conexión anterior ante credenciales inválidas, validación exclusiva mediante GET, correspondencia entre Cloud ID y sitio y eliminación al desconectar. Las pruebas existentes de idempotencia de tickets siguen usando un transporte simulado. No crear tickets reales para verificar este formulario.

Validación realizada: 74 pruebas del backend aprobadas, TypeScript de API y frontend sin errores, endpoint local de estado devuelve 401 sin sesión y 200 con sesión, y recorrido Chromium sobre la pantalla real con guardado/desconexión simulados. El recorrido comprueba que al reemplazar la conexión el token aparece vacío, que no se guarda en el almacenamiento del navegador y que no se llama al endpoint de creación de tickets. La cuenta real del entorno se conservó sin cambios.
