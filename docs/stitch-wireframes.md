# Wireframes lo-fi con Stitch

## Alcance del MVP

En **Acerca de → Insights con IA y brief de wireframe**:

1. Opcionalmente generar el análisis de IA como apoyo; no es un requisito previo para el brief.
2. Completar o revisar la información de **Acerca de**: descripción, objetivo, requisitos básicos y normas empresariales. No hay un campo de confirmación manual del análisis.
3. Generar el brief. El servidor lee la información guardada del proyecto autorizado como fuente principal y usa el análisis de IA, si existe, como apoyo. También puede generar el brief sin análisis previo; los supuestos permanecen identificados como tales. Ambos proveedores reciben la política lo-fi y los mismos criterios de UI/UX.
4. Revisar el brief y pulsar **Generar flujo lo-fi**. Confirmar el envío a Stitch únicamente si no contiene secretos o información confidencial.
5. Consultar el recorrido propuesto del brief y el conjunto ordenado de pantallas en una versión de la galería, ampliar sus imágenes o usar **Abrir en Stitch**. Las versiones anteriores se conservan.

Cada solicitud realiza **cinco generaciones MCP secuenciales**, una pantalla independiente por llamada, en el mismo proyecto privado de Stitch de esa versión. El orden y los títulos son fijos: **Login, Menú principal, Listado, Formulario, Revisión/envío**. Nunca se solicita el recorrido combinado en pestañas ni en una sola imagen. Éxito y descarga son estados/acciones contextuales; la descarga solo se propone cuando los requisitos del dominio la justifican. El menú conserva todos los módulos sugeridos y justificados por Acerca de; no se impone un dashboard ni pantallas de estado irrelevantes. Si hay muchos módulos, se priorizan formularios y se declaran módulos/escenas pendientes, sin prometer cobertura total. Solo cinco identificadores distintos con sus cinco PNG persistidos y verificados permiten completar un trabajo nuevo. Un resultado menor se conserva como parcial, no se declara completo; las galerías históricas mantienen su estado y lectura. La galería se adapta a móvil; esto no equivale a generar un diseño mobile. El MVP no incluye el editor de Stitch embebido ni ejecuta HTML generado.

## Configuración local

El backend lee `STITCH_API_KEY` desde su entorno. No colocar la clave en variables `VITE_*`, frontend, Git, capturas ni logs. Si cambia el entorno de un backend ya iniciado, hace falta reiniciar ese proceso para que lo reciba.

La función agrega el tipo privado `api::stitch-wireframe.stitch-wireframe`. Su tabla, índices y sincronización se deben verificar en una base aislada antes de usarla con datos reales. No iniciar Strapi contra una base desconocida para “probar”: el arranque puede sincronizar esquema.

Se agregan `api::ai.ai.listProjectWireframes` y `api::ai.ai.generateProjectWireframe` al registro de acciones; el bootstrap existente gestiona el rol Authenticated. Roles locales personalizados pueden requerir sus grants exactos. Nunca conceder acceso Public ni cambiar roles de cuentas como solución genérica. El controlador exige usuario autenticado y el servicio verifica organización/proyecto y roles; generación requiere roles de gestión y acceso al plan IA.

## API

- GET `/api/ai/project/wireframes?projectId=<documentId>` devuelve `{data:{configured,versions}}`.
- POST `/api/ai/project/wireframes` recibe `{data:{projectId,requestId,confirmedExternalSend:true}}`. `requestId` es UUID; se conserva para reconciliar resultados inciertos, no se genera otro automáticamente ante un timeout.
- **Actualizar diseño** usa el mismo POST y los mismos permisos, añadiendo **ambos** campos: `operation:'revision'` y `sourceVersionId:<requestKey de la última versión autorizada>`. Requiere un UUID nuevo para esa intención confirmada; un replay conserva ese mismo UUID y fuente. No acepta instrucciones adicionales, ni crea un endpoint o grant nuevo. No confundir esta operación con GET/recargar galería.

### Confirmación de una nueva versión

Antes de confirmar, explicar que se enviarán a Stitch los valores **guardados actuales** de Acerca de: nombre, descripción, objetivo, requisitos básicos y normas empresariales. El servidor aplica el normalizador existente, conserva un snapshot privado y usa directamente el builder compartido del flujo. No necesita ni reescribe `aiWireframeBrief`, no genera un brief/análisis con otra IA y no modifica los requisitos. Los campos opcionales malformados se rechazan en lugar de inventar contenido.

La confirmación autoriza **otras cinco llamadas de generación**, con posible cuota/costo de Stitch mayor que una sola pantalla y un uso IA interno si completa correctamente. Crea una versión y un proyecto remoto privados **nuevos**; no edita el proyecto remoto anterior in-place, no reintenta el intento anterior y no concilia su gasto. Conservar historial y enlaces anteriores. La lectura GET sigue siendo read-only.

### Claims, idempotencia y límites de revisión

La revisión valida la fuente más reciente dentro de una transacción Strapi. Un CAS de la claim de origen y el índice único de claim activa serializan revisiones de diferentes UUID; la generación ordinaria también usa CAS sobre su predecesor para no saltarse esta exclusión. La claim histórica no se borra: su clave se archiva en una clave única de historial y se preservan clave original/owner, estado, pantallas y accounting en metadatos privados. `revisionOf`/`supersededBy` vinculan los registros privados; el DTO público permanece igual. Si falla crear/releer la nueva versión, la transacción revierte también el archivo de la claim original. Se agenda el worker únicamente después de confirmar el commit.

Un UUID ya utilizado solo devuelve el intento de **igual propósito y fuente**. Cambiar de propósito/fuente lo rechaza, incluso si terminó. La pérdida de ACK después de commit conserva el intento; un replay jamás agenda otra generación ni cobra de nuevo. Si el proceso no alcanzó a agendarlo, queda bloqueado para conciliación: no existe recuperación automática de ese huérfano.

Se admiten fuentes terminales `completed`, `partial`, `uncertain` (también `error`) cuando no hay otra operación activa ni accounting ambiguo. Una revisión deliberada de `partial`/`uncertain` no declara completado ni vuelve a cobrar el original. `accountingStatus:pending|uncertain` bloquea **siempre**, incluso en una fila histórica; generar otra versión nunca es un mecanismo para resolver ese accounting.

**Limitación importante del legado:** una fila con estado SQL/raw `generating` se rechaza, aunque GET la proyecte `uncertain`, tenga pantallas/imágenes y su antigüedad exceda el plazo del proveedor. La edad y el Set local no prueban que otro proceso haya terminado. Este cambio incorpora CAS en todas las escrituras/callbacks y chequeo de autoridad justo antes de `create_project` y `generate_screen_from_text`, pero no puede imponer esos fences a binarios antiguos ya en ejecución. Por ello **no libera ni archiva una claim raw-generating huérfana**; falla cerrado. El caso legado `generating` con cinco pantallas y tres previews sigue bloqueado, sin alterar historial, generar ni cobrar. Habilitarlo exige un protocolo de conciliación/quiescencia verificable para todos los workers; no está implementado y no se debe editar la base como atajo.

Los registros e imágenes son privados y se proyectan en DTOs autorizados. No existe CRUD público del tipo interno. Las pantallas nuevas se almacenan en el JSON privado existente `metadata.screens` (identificador, título e imagen PNG base64 validada), sin nueva migración de esquema. Se conservan la lectura de `metadata.screenName`/`title` y `imageDataUrl` de las versiones históricas de una pantalla. `flowSummary` es un párrafo propuesto en español de máximo 400 caracteres, sin diagrama ni campos de dominio inventados, tanto al generar como al revisar. No requiere otra llamada IA. Los resúmenes históricos con diagramas o demasiado largos se compactan solo al proyectar el DTO, sin modificar almacenamiento ni pantallas. La secuencia nueva es el orden fijo de las cinco llamadas, no conexiones verificadas ni transiciones automáticas; la galería es estática, no un prototipo navegable. Cada pantalla se proyecta con una allowlist, sin HTML ni metadatos privados; no se depende de cookies del navegador para verla. El enlace a Stitch sí requiere acceso a ese proyecto en la cuenta del proveedor.

## Sistema de diseño de referencia

Configuración opcional, común a Stitch (`POST /ai/project/wireframes`) y a los bocetos (`POST /ai/project/wireframe-sketches`):

```ts
type DesignSystem = {
  library: 'antd' | 'mui' | 'chakra' | 'custom';
  version: string | null;
  customLibrary: string | null; // solo con library 'custom'
};
```

- La petición acepta `designSystem?: DesignSystem | null`. Se valida en `wireframe-design-system.ts` antes de cualquier efecto (cuota, proveedor, escritura); una configuración no válida responde 400 sin cobrar.
- Se añade al prompt un bloque «SISTEMA DE DISEÑO DE REFERENCIA» con equivalencias de componentes. Sigue siendo baja fidelidad en escala de grises y las reglas del prompt prevalecen. Sin librería el prompt queda idéntico al anterior.
- Revisiones de Stitch: `undefined` hereda la configuración de la versión fuente (la última); `null` la quita; un objeto la sustituye. La herencia se resuelve dentro de la transacción.
- Dónde se guarda, sin columnas nuevas: `metadata.designSystem` en Stitch y `spec.designSystem` en bocetos, solo si hay librería. Lo guardado se relee con validación y un valor corrupto equivale a «sin librería». La respuesta de la IA nunca puede fijarlo.
- Cada versión (POST y GET) devuelve `designSystem` en el primer nivel solo si tiene librería; si no, la clave se omite. El replay por `requestId` devuelve la configuración guardada.
- Orden de despliegue: la API debe desplegarse antes que el cliente, porque una API anterior rechazaría la clave `designSystem` en la petición.

## Ampliar boceto

Mismo endpoint de bocetos (`POST /ai/project/wireframe-sketches`) con `sourceVersionId` (UUID de una versión listada, distinto de `requestId`) y `request` (3 a 500 caracteres, obligatorio solo en ampliación y prohibido en generación; sin caracteres de control salvo saltos de línea). La IA genera solo las pantallas nuevas (de 1 a 4, hasta 20 en total) y el servidor las une a las existentes, que se copian sin cambios, en una versión nueva; la fuente no se modifica.

- La fuente se busca por `requestKey` dentro del proyecto y la organización; si no existe, 404 «Boceto no encontrado.». Con 20 pantallas ya no se puede ampliar (400, sin IA ni cobro). La generación normal sigue en 12.
- `designSystem`: clave ausente hereda el de la fuente; `null` lo quita; un objeto lo sustituye.
- El brief ya no es obligatorio; si existe, se pasa como contexto. La fuente, el brief y la petición viajan al prompt como datos, no como instrucciones.
- Unión: ids `s1..sN`; menú común = ítems de la fuente + ítems nuevos (sin duplicar, máx. 10) aplicado a las pantallas con `nav` y `active` recalculado por nombre; las pantallas sin `nav` siguen sin él. `pending`: el de la IA si es válido, si no el de la fuente, sin los que coincidan con la petición.
- `spec.expansion = { sourceVersionId, request, addedScreens }` lo asigna el servicio (la IA no puede fijarlo) y se devuelve en POST y GET.
- Un `requestId` ya usado con otro propósito (generación frente a ampliación, otra fuente u otra petición) responde 400 sin cobrar; el mismo propósito es idempotente. El consumo es el de una generación (1), tras guardar.

## Errores y consumo

Doble clic usa una sola solicitud. Si la respuesta se pierde, no se repite automáticamente la generación. Los intentos parciales/inciertos conservan su claim y su historial; solo una revisión nueva, deliberada y confirmada puede superseder una fuente terminal elegible conforme al protocolo anterior. Recargar galería solo consulta el estado guardado. **Actualizar diseño** no es una recarga ni un reintento: solicita otra versión y otro posible consumo.

La conciliación de estados parciales/inciertos es manual en este MVP y no existe aún un endpoint de recuperación. Abrir el proyecto de Stitch sirve para revisar el resultado, pero no libera por sí solo el bloqueo local. No editar directamente la base sin investigar el intento y su consumo.

Un flujo completo puede consumir más cuota del proveedor que una pantalla; se explica antes de confirmar, sin inventar límites ni precios. Se registra un uso IA interno por solicitud completada, no uno por pantalla. La cuota de Stitch y el contador IA de QA Tracker son mecanismos distintos. La configuración de una clave no establece límites/costos comerciales del proveedor.

## Límites y verificación

- El historial todavía no tiene paginación: no hay corte funcional en la versión 101, pero antes de escalar conviene paginar imágenes/versiones en servidor y cliente.
- El trabajo tiene un plazo global máximo de 1500 segundos para las cinco etapas; cada petición remota dispone como máximo de 300 segundos dentro de ese presupuesto total. Cada respuesta tiene un máximo de 5,5 MB y cada imagen/DTO un máximo de 4 millones de caracteres. Cada llamada de generación debe devolver exactamente una pantalla válida y distinta de las anteriores. Cero, múltiples o duplicadas detienen el trabajo sin reintentos.
- Cada identificador se valida contra el proyecto y se guarda antes de consultar sus detalles y descargar su imagen. Ambos checkpoints se guardan y releen antes de cualquier generación posterior; falla de descarga o de persistencia detiene el trabajo y conserva lo guardado. Se comprueba autoridad durable justo antes de crear el proyecto y antes de cada una de las cinco generaciones. El servidor solo envía la clave al origen exacto `https://stitch.googleapis.com`, rechaza redirecciones y valida base64 canónico y firma PNG. Nunca se regenera automáticamente.
- Política lo-fi obligatoria en el prompt no garantiza obediencia visual del modelo; revisar la salida.
- Pruebas unitarias bloquean sockets y la regresión de navegador usa HTTP sintético; no prueban persistencia SQL, autenticación de una cuenta real ni sincronización de esquema.
- La generación secuencial nueva está verificada con transportes MCP sintéticos JSON/SSE y persistencia simulada, no con Stitch real. Los prompts no garantizan obediencia visual ni transiciones funcionales: se requiere revisión humana. No usar credenciales ni generar remotamente como parte de pruebas de rutina.
- No publicar ni desplegar como parte de una comprobación local.

### Comandos de verificación offline

Ejecutar desde cada repositorio con un directorio externo existente en `QA_SECURITY_SCRATCH`:

```bash
# api
npm test -- --test-concurrency=1
node node_modules/typescript/bin/tsc --noEmit --incremental false

# client
npm run test:unit -- --test-concurrency=1
node scripts/test-stitch-gallery.test.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

La regresión de navegador cubre versiones históricas de una pantalla, generación de una versión de varias pantallas, recorrido propuesto, orden, lectura, ampliación disponible, enlace, cancelación, doble envío, viewer, brief requerido, fallo de lectura, resultado incierto/parcial, contenido no confiable y confirmación a 390px. No usa una clave real.


## Estándares de UI/UX del prompt

El brief y la instrucción directa a Stitch comparten la misma política: objetivo/actor, login → menú principal → listado → formulario de captura → confirmación/resultado para las tareas priorizadas. El acceso incluye identificador, contraseña y recuperación; registro solo cuando lo exigen los requisitos. Es una convención de la propuesta, no evidencia de que el cliente confirmó autenticación ni de que exista implementada. No se inventan roles o permisos; el tipo de identificador y la recuperación no definidos quedan pendientes.

Cada módulo del menú debe indicar qué descripción, objetivo, requisito básico o regla de negocio de Acerca de lo sustenta y por qué es necesario. Se conserva el inventario completo del menú, pero dentro de las cinco pantallas se priorizan listados y formularios centrales, declarando módulos/escenas pendientes y el motivo. Los nuevos apartados del brief son «Módulos sugeridos y justificación» y «Priorización y pendientes»; el bloque final en inglés conserva el contrato. Un brief histórico no puede anular la estructura al enviarse a Stitch; si le falta contexto, se declara, no se inventa.

Se piden navegación y componentes consistentes; jerarquía clara y una acción primaria por contexto; agrupación de campos mínimos, tipo de control y divulgación progresiva. Cada formulario detalla etiquetas persistentes, ayuda, requerido/opcional, validaciones sustentadas en reglas y acciones Guardar/Cancelar con resultado. Campos, catálogos, datos y decisiones sin respaldo se separan como supuestos, nunca como información confirmada. Se conserva validación inline y resumen de errores accionable, volver/cancelar sin pérdida de datos y revisión antes de envíos irreversibles/destructivos cuando corresponda. Los estados vacío/cargando/error/éxito se representan donde aporten valor, no como pantallas obligatorias separadas.

Se solicitan anotaciones de teclado, foco lógico/visible y contraste suficiente en grises; interfaz en español, bordes finos y controles básicos sin color de marca ni acabado visual pulido. Sin patrones oscuros ni integraciones inventadas. Los datos aportados por el cliente guían el flujo; el análisis de IA no los sustituye ni inventa aprobaciones. Estas instrucciones no certifican WCAG ni garantizan calidad visual; la revisión humana del flujo sigue siendo necesaria.

Referencias de diseño (adaptar al dominio; no son una solución universal):
- W3C WAI, formularios: https://www.w3.org/WAI/tutorials/forms/
- W3C WAI, notificaciones: https://www.w3.org/WAI/tutorials/forms/notifications/
- W3C WAI, formularios por pasos: https://www.w3.org/WAI/tutorials/forms/multi-page/
- GOV.UK, revisión de respuestas: https://design-system.service.gov.uk/patterns/check-answers/
- GOV.UK, confirmación: https://design-system.service.gov.uk/patterns/confirmation-pages/


## Sistema de diseño del proyecto

El proyecto guarda su sistema de diseño (campo json opcional `designSystem`: librería, versión y nombre si es personalizada) en su contexto. Se escribe con `POST/PUT /projects` por presencia de clave: ausente conserva, `null` limpia, un objeto se normaliza y uno inválido se rechaza con un error de validación en español. Strapi añade la columna al arrancar sin tocar datos existentes.

- **Brief**: el servicio lee la librería guardada del proyecto y, si existe, añade al prompt el bloque «SISTEMA DE DISEÑO DE REFERENCIA» y pide nombrarla y usar sus componentes. Sin librería el prompt es idéntico al anterior.
- **Bocetos**: una generación nueva sin clave `designSystem` usa la del proyecto; si la petición trae la clave (objeto o `null`) se respeta. Una ampliación sin clave sigue heredando la de la versión fuente, para que las pantallas nuevas combinen con las existentes.
- **Stitch**: una generación nueva sin clave usa la del proyecto. Una revisión sin clave usa la del proyecto si tiene una; si no, hereda la de la versión origen. Un valor explícito (incluido `null`) se respeta.
