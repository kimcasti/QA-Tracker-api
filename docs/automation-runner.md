# Protocolo de ejecutor local, versión 1

La detección y asignación de referencias desde Estrategia QA se documenta en [automation-catalog.md](automation-catalog.md).

La implementación está en `src/api/automation-runner`. Requiere publicar API, frontend y scripts del proyecto automatizado de forma coordinada. No se ha desplegado automáticamente.

## Persistencia y autorización

Strapi sincroniza dos nuevas tablas aditivas al arrancar la versión actualizada:
`automation_runners` y `automation_jobs`. No hay migración destructiva de resultados existentes.
Los tipos son internos, sin rutas CRUD públicas.

El ejecutor usa el bearer `qat_...` de la conexión existente. La política
`automation-token` comprueba caducidad, revocación, usuario activo y permisos actuales del proyecto.
La sesión efímera enviada por el proceso se guarda como hash y evita dos procesos simultáneos en la misma carpeta.
El selector muestra todas las conexiones activas y vigentes del proyecto, incluidas las de otros integrantes.
Las conexiones del usuario actual se marcan como «Tu conexión». Una conexión sin ejecutor registrado
o sin latidos aparece como «Ejecutor desconectado» y no puede recibir trabajos hasta iniciar `npm run qa:runner`.
Cada conexión independiente puede registrar su propio ejecutor en el mismo proyecto.
Los endpoints de interfaz usan `automation-session` más validación de rol de ingeniería, organización y acceso al proyecto de la ejecución.

## Endpoints

Todos los cuerpos POST usan `{ "data": { ... } }`; las respuestas usan `{ "data": ... }`.

| Método/ruta | Autorización | Datos |
| --- | --- | --- |
| POST /api/automation-runner/register | Conexión | session, catalog: referencias exactas, environments: local/test configurados |
| POST /api/automation-runner/poll | Conexión | session, claim: boolean, jobId opcional, completedCount opcional |
| POST /api/automation-runner/interrupt | Conexión | session, jobId |
| POST /api/automation-runner/complete | Conexión | session, jobId, results |
| GET /api/automation-runs/:runId/runner | Sesión web | Disponibilidad, casos, problemas de catálogo e historial sin imágenes |
| POST /api/automation-runs/:runId/jobs | Sesión web | runnerId, caseIds, environment: local/test, requestId único del intento |
| GET /api/automation-runs/:runId/jobs/:jobId | Sesión web | Detalle y evidencias, cargados bajo demanda |

Cada resultado contiene `automationReference`, `status` (passed/failed/skipped/unknown),
`notes` opcionales y `evidenceImage` opcional (PNG/JPEG/WebP como data URL).
Se rechazan resultados faltantes, ajenos, duplicados y capturas no válidas.
Las referencias se comparan exactamente, sin convertirlas a minúsculas.

## Atomicidad y recuperación

- La transacción bloquea la fila de conexión y, al crear/publicar, la ejecución.
- Índices únicos en activeRunner y activeRun impiden trabajos activos duplicados.
- requestKey hace idempotente un doble clic/reenvío de la solicitud de creación.
- El cambio pending -> running es condicional. Un latido sin claim nunca reserva trabajo.
- Estados del trabajo: pending, running, completed, interrupted. Son independientes del resultado de cada test.
- Un temporizador del backend revisa los trabajos cada 15 segundos; 90 segundos sin latido interrumpen el trabajo, sin reencolarlo.
- La publicación actualiza únicamente las filas seleccionadas que aún pertenecen a esa ejecución. Conserva orden, relaciones de bugs y resultados ajenos.
- Resultados y recibo se guardan en la misma transacción. Un reenvío idéntico no vuelve a escribir.
- Se acepta un reporte final retrasado de un trabajo interrumpido solo si la ejecución continúa en borrador y no tiene un trabajo posterior.
- El ejecutor conserva un diario por trabajo y una bandeja de reportes pendientes. Un trabajo sin reporte final nunca se vuelve a ejecutar por recuperación.

Mantener el campo `automationReference` único entre los casos Playwright automatizados del proyecto.
Al crear una ejecución, sus casos deben estar guardados como filas de resultados.

## Ambiente por trabajo

El diálogo «Ejecutar automatizados» permite elegir Local o Test. El ambiente se guarda
en cada trabajo y aparece en el historial y en la respuesta de `poll`, independientemente
del ambiente definido en la ejecución manual. Un reenvío con el mismo `requestId` y otro
ambiente se rechaza, para evitar ejecutar dos destinos bajo el mismo intento.

Configurar las URLs de la aplicación probada en `qa-automation/.env`:

```dotenv
PLAYWRIGHT_LOCAL_BASE_URL=http://localhost:3000
PLAYWRIGHT_TEST_BASE_URL=https://tu-aplicacion-test.example.com
```

Actualizar cada carpeta existente desde la raíz del repositorio `api` de QA Tracker:

```bash
node scripts/update-automation-runner.mjs "/ruta/al/proyecto/qa-automation"
```

El actualizador conserva un respaldo `qa-runner.mjs.before-environments.bak`, mantiene
la recuperación/publicación existente y agrega `runner-environment.mjs`. Reiniciar
`npm run qa:runner` después de actualizar o cambiar las URLs. Publicar frontend y API
juntos; Strapi agrega `automation_jobs.environment` y `automation_runners.environments`
al iniciar. Las conexiones antiguas admiten solamente Local hasta actualizar su ejecutor.

El ejecutor anuncia únicamente los ambientes que tienen URL configurada y valida otra vez
el ambiente al recibir el trabajo. La selección se aplica al descubrimiento, verificación
y ejecución de Playwright. Las URLs específicas tienen prioridad sobre `PLAYWRIGHT_BASE_URL`;
este override general sirve únicamente para el ambiente de inicio (`PLAYWRIGHT_ENV`, Local
por defecto). Nunca se usa como fallback de otro ambiente.

## Capturas de aprobados y fallidos

Las invocaciones del ejecutor usan `--config=playwright.qa-tracker.config.ts`, no
un flag `--screenshot` (no está disponible en el CLI instalado). Este wrapper se
instala en la raíz de `qa-automation`, junto a `playwright.e2e.config.ts`, e importa
esa configuración. Conserva sus opciones y rutas relativas, pero establece
`use.screenshot: 'on'` tanto globalmente como en cada proyecto, incluso si el
proyecto configuraba `'off'` o `'only-on-failure'`. No modifica la configuración
normal ni cambia los comandos Playwright ajenos a QA Tracker.

El actualizador anterior también instala el wrapper y actualiza
`scripts/playwright-evidence.mjs`. Se aplica a ejecutores anteriores a los ambientes,
a los que ya tienen ambientes y a los que ya admiten actualización de catálogo.
Una configuración CLI desconocida o ambigua se rechaza antes de escribir archivos;
no se sustituye silenciosamente un runner personalizado. El runner original se
conserva en `qa-runner.mjs.before-screenshots.bak`; el recolector anterior, incluidas
personalizaciones locales, queda en `playwright-evidence.mjs.before-screenshots.bak`.
Estos respaldos no se sobrescriben al repetir la actualización. Revisar y adaptar
las personalizaciones del recolector antes de volver a usarlo: el archivo activo
se reemplaza por la versión distribuida. El wrapper es un archivo administrado por
el actualizador; mantener las opciones propias en `playwright.e2e.config.ts`.

Para distribuir carpetas nuevas, instalar `scripts/automation-runner/qa-runner-template.mjs`
como `scripts/qa-runner.mjs` y ejecutar el mismo actualizador. La fuente del wrapper
se distribuye como `scripts/automation-runner/playwright.qa-tracker.config.ts.template`:
la extensión `.template` evita compilar una configuración del proyecto automatizado
dentro del servidor API. No basta con copiar solo el runner.

El recolector publica imágenes de resultados finales `passed` y `failed`, conserva
el orden del reporte y prioriza las capturas de fallidos al repartir el presupuesto.
Mantiene los límites existentes: 1 MiB por archivo de imagen y 3 MiB de data URLs
acumuladas. Las capturas de aprobados no agregan notas de error. Un retry recuperado
usa el último resultado, no la captura del fallo anterior. `skipped` y `unknown`
no adjuntan capturas. La evidencia sigue siendo opcional: un test sin página, una
página cerrada antes del cierre de fixtures, un archivo ausente o el presupuesto
agotado pueden impedir adjuntarla; no se fabrica una imagen ni se cambia el resultado.
La API ya acepta `evidenceImage` para aprobados y lo guarda en el resultado seleccionado
y el recibo del trabajo, sin necesidad de cambiar el esquema.

## Verificación

```bash
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm test
```

Las pruebas de servicio usan un adaptador en memoria con transacciones serializadas y rollback.
Comprueban permisos, doble clic, reserva, desconexión, resultados ajenos y publicación idempotente.
No sustituyen una prueba de despliegue sobre la base MySQL del ambiente de prueba.
Los tests del ejecutor usan una API HTTP local simulada y Playwright real, sin registros de negocio.
En el repositorio frontend, `node --test scripts/automation-runner-ui.test.mjs` valida el diálogo en Chromium con respuestas simuladas, incluida la selección entre módulos, referencias inválidas, desconexión y evidencias.

Antes de desplegar, aplicar el procedimiento habitual de respaldo y probar el flujo en QA Tracker de prueba:
abrir una ejecución con dos módulos, conservar una fila manual, ejecutar dos referencias, comprobar sus resultados y reenviar el mismo reporte.
