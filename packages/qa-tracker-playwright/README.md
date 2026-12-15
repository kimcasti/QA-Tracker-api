# @qa-tracker/playwright

Cliente de QA Tracker para proyectos de pruebas con Playwright. Reúne en un solo CLI (`qa-tracker`) los scripts que hasta ahora se copiaban a mano en cada carpeta `qa-automation`.

Mismo protocolo, mismas referencias (`ruta::título`) y misma ubicación de la conexión guardada que los scripts actuales. El paquete es `private` hasta decidir cómo se distribuye.

## Requisitos

- Node 22 o superior.
- `@playwright/test` 1.58 o superior instalado en el proyecto de pruebas (peer dependency).

## Comandos

Se ejecutan desde la carpeta del proyecto de pruebas (la que contiene su `package.json`).

| Comando | Qué hace |
|---|---|
| `qa-tracker connect [--api <url>] [--no-browser]` | Autoriza la carpeta en el navegador y guarda la conexión fuera del repositorio |
| `qa-tracker status` / `disconnect` | Consulta o revoca la conexión |
| `qa-tracker runner [--resend <id>]` | Ejecutor a demanda: detecta referencias y ejecuta los casos que pide QA Tracker |
| `qa-tracker run [--env local\|test] [-- <args>]` | Ejecuta Playwright y publica en una ejecución nueva |
| `qa-tracker publish [<reporte.json>] [--run <id>]` | Publica un reporte ya generado (exige conexión guardada) |
| `qa-tracker references [--out <archivo>]` | Lista las referencias que ve QA Tracker (por stdout; archivo solo con `--out`) |
| `qa-tracker doctor [--online]` | Diagnostica Node, Playwright, configuración, ambientes, referencias y conexión sin ejecutar pruebas |
| `qa-tracker init [--local <url>] [--test <url>] [--dry-run]` | Prepara el proyecto: configuración, scripts de `package.json` y `.gitignore` |
| `qa-tracker help` / `--version` | Ayuda y versión |

`qa-tracker init` añade estos alias al `package.json` del proyecto (solo los que falten) para conservar los textos de QA Tracker que mencionan `npm run qa:connect`:

```json
{
  "scripts": {
    "qa:connect": "qa-tracker connect",
    "qa:status": "qa-tracker status",
    "qa:disconnect": "qa-tracker disconnect",
    "qa:runner": "qa-tracker runner",
    "qa:doctor": "qa-tracker doctor",
    "qa:references": "qa-tracker references --out qa-references.txt",
    "test:local:publish": "qa-tracker run --env local",
    "test:test:publish": "qa-tracker run --env test"
  }
}
```

## Configuración

### Archivo `qa-tracker.config.mjs`

Opcional, en la carpeta del proyecto de pruebas. Sin él todo funciona con valores por defecto y variables de entorno.

```js
/** @type {import('@qa-tracker/playwright/config').QaTrackerConfig} */
export default {
  environments: { local: 'http://localhost:3001', test: 'https://app-test.example.com' },
  playwrightConfig: 'playwright.config.ts',
  project: 'chromium',
  reportPath: 'test-results/qa-tracker-results.json',
  keepReporters: false,
  runnerEnv: { E2E_API_MODE: 'real', PLAYWRIGHT_PROJECTS: 'chromium' },
};
```

La validación es estricta: una clave desconocida, un tipo incorrecto o un ambiente distinto de `local`/`test` detienen el comando con un mensaje que nombra la clave. `runnerEnv` no puede fijar `PLAYWRIGHT_ENV`, `PLAYWRIGHT_BASE_URL`, `QA_TRACKER_ENVIRONMENT`, `QA_TRACKER_CAPTURE_ALL`, `PLAYWRIGHT_JSON_OUTPUT_FILE`, `QA_TRACKER_REPORT_PATH`, `QA_TRACKER_JSON_REPORT` ni variables `QA_RUNNER_*`: las controla el CLI.

Precedencia, de mayor a menor: opción del comando, variable de entorno (incluido `.env`), archivo, valor por defecto.

| Clave | Variable de entorno | Por defecto |
|---|---|---|
| `project` | `QA_TRACKER_PLAYWRIGHT_PROJECT` | `chromium` |
| `playwrightConfig` | `QA_TRACKER_PLAYWRIGHT_CONFIG` | (ninguno) |
| `reportPath` | `QA_TRACKER_REPORT_PATH` | `test-results/qa-tracker-results.json` |
| `keepReporters` | `QA_TRACKER_KEEP_REPORTERS` (`true`/`false`) | `false` |
| `environments.local` / `environments.test` | `PLAYWRIGHT_LOCAL_BASE_URL` / `PLAYWRIGHT_TEST_BASE_URL` (la variable gana si está definida) | (ninguno) |
| `runnerEnv` | (ninguna) | `PLAYWRIGHT_HTML_OPEN=never`, `QA_TRACKER_CAPTURE_ALL=true` |

Cambio respecto a la versión 0.1: `runnerEnv` ya no incluye `E2E_API_MODE` ni `PLAYWRIGHT_PROJECTS` (eran convenciones de un proyecto concreto). Si tu proyecto las necesita, decláralas en `runnerEnv`. `runnerEnv` se aplica por encima del entorno heredado en `runner` y `references` (así el catálogo coincide con el del ejecutor) y no se aplica a `run`.

### `withQaTracker`

Envoltorio opcional de `playwright.config`. Cuando el CLI define `QA_TRACKER_CAPTURE_ALL=true` pone `use.screenshot: 'on'` de forma global y en cada proyecto, y cuando define `QA_TRACKER_JSON_REPORT` añade el reporter JSON si tu configuración no declara uno. En cualquier otra ejecución devuelve tu configuración intacta.

```ts
import { defineConfig } from '@playwright/test';
import { withQaTracker } from '@qa-tracker/playwright/config';

export default withQaTracker(defineConfig({ /* configuración del proyecto */ }));
```

### `keepReporters`

Por defecto `qa-tracker run` pasa `--reporter=list,json`. Con `keepReporters: true` conserva los reporters de tu configuración y exporta `QA_TRACKER_REPORT_PATH`, `QA_TRACKER_JSON_REPORT` y `PLAYWRIGHT_JSON_OUTPUT_FILE` con la ruta absoluta del reporte. Tu configuración debe generar ese JSON: envuélvela con `withQaTracker` o declara `['json', { outputFile: process.env.QA_TRACKER_REPORT_PATH }]`. Si no se genera un reporte válido, no se publica nada y el error lo recuerda.

### `doctor`

`qa-tracker doctor` imprime una línea por comprobación (`OK   `, `AVISO` o `FALLA`, con la forma de arreglarla debajo) y sale con 1 si hay alguna `FALLA`. Comprueba Node (22+), Playwright (1.58+), la configuración, los ambientes, el descubrimiento de tests (`playwright test --list`), referencias duplicadas o no ejecutables a demanda, y la conexión guardada (existencia, vencimiento y coincidencia con `QA_TRACKER_API_URL` / `QA_TRACKER_PROJECT_KEY`). Sin `--online` no hace ninguna petición de red; con `--online` hace una consulta `poll` para verificar que el servidor acepta la credencial. Nunca imprime la credencial.

### `init`

`qa-tracker init` es idempotente y no destructivo: crea `qa-tracker.config.mjs` solo si no existe (con las URLs de `--local` / `--test` o de `PLAYWRIGHT_LOCAL_BASE_URL` / `PLAYWRIGHT_TEST_BASE_URL`), añade a `package.json` solo los scripts que falten (uno existente con otro valor no se toca) y añade `test-results/` y `qa-references.txt` a `.gitignore`. Con `--dry-run` solo muestra lo que haría.

### Variables de entorno

El CLI carga `<carpeta>/.env` si existe; las variables ya definidas en el entorno tienen prioridad.

| Variable | Por defecto | Uso |
|---|---|---|
| `QA_TRACKER_PLAYWRIGHT_PROJECT` | `chromium` | Proyecto de Playwright que se descubre y ejecuta |
| `QA_TRACKER_PLAYWRIGHT_CONFIG` | (ninguno) | Si se define, se pasa `--config=<valor>` a Playwright |
| `QA_TRACKER_REPORT_PATH` | `test-results/qa-tracker-results.json` | Ruta del reporte JSON |
| `QA_TRACKER_API_URL`, `QA_TRACKER_PROJECT_KEY` | (de la conexión) | Si se definen, deben coincidir con la conexión guardada |
| `PLAYWRIGHT_ENV`, `PLAYWRIGHT_LOCAL_BASE_URL`, `PLAYWRIGHT_TEST_BASE_URL`, `PLAYWRIGHT_BASE_URL` | `local` | Ambientes y URLs que usan `runner` y `run` |
| `QA_TRACKER_ENVIRONMENT` | ambiente probado | Ambiente de la ejecución publicada: `test`, `local` o `production` |
| `QA_TRACKER_TEST_RUN_DOCUMENT_ID` | (ninguno) | Publica en una ejecución existente (equivale a `--run`) |

## Pruebas

```
npm install
npm test
```

Las pruebas no necesitan navegador ni red externa. Usan `QA_SECURITY_SCRATCH` (o el directorio temporal del sistema) para sus carpetas temporales.
