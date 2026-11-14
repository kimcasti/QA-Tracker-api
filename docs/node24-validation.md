# Compatibilidad de QA Tracker con Node 24

## Alcance de esta rama

- Node objetivo: **24.22.3**. La versión mínima se declara en `package.json`; `.nvmrc`, `.node-version` y Docker fijan el parche validado.
- Administrador declarado: **Yarn 1.22.22**, con `yarn install --frozen-lockfile`.
- No se actualizan Strapi ni dependencias como parte de este cambio. `yarn.lock` debe conservarse; en `package-lock.json` solo se alinea la metadata de `engines` de la raíz.
- Trabajar desde una rama basada en el `main` remoto vigente. No cambiar Node global ni usar una base de datos real para las verificaciones.

## Verificación local reproducible

Usar el Node seleccionado explícitamente y asegurar que los procesos hijos reciben su directorio primero en PATH. Verificar `node --version` y `yarn --version` antes de instalar. Crear `node_modules` nuevo para cada sistema operativo y runtime; no copiarlo desde Windows a Linux ni reutilizar enlaces a una instalación de Node 20.

1. `yarn install --frozen-lockfile`
2. API: `yarn test --test-concurrency=2`
3. Frontend: `yarn test:unit --test-concurrency=1`
4. En ambos: `node node_modules/typescript/bin/tsc --noEmit --incremental false`
5. Compilar las imágenes Docker con la versión fijada. El frontend requiere los argumentos públicos del destino; nunca pasar claves privadas mediante `VITE_*`.

Las suites unitarias bloquean sockets. `QA_SECURITY_SCRATCH` debe apuntar a un directorio externo existente y distinto del prefijo del repositorio. Para pruebas de navegador, también dirigir TEMP/TMP fuera de Git.

En frontend, ejecutar las regresiones offline de Stitch, Canvas y evidencia. El harness geométrico de evidencia desactiva únicamente las animaciones de su fixture de Ant Design: no cambia el comportamiento de la aplicación.

## Integración

- Usar exclusivamente una nueva base MySQL sintética y claves de prueba propias.
- Verificar login real, relaciones de proyecto/módulo/funcionalidad/caso, resultados, evidencia, metadata de Canvas y ciclo público UAT, con lectura posterior de cada escritura.
- En Linux, ejecutar las suites con `NODE_ENV=test`; una imagen final de API declara producción y ese valor no debe heredarse accidentalmente en pruebas que verifican rutas de desarrollo.
- El contexto Docker de API excluye `node_modules`, `dist`, Git y archivos dotenv para evitar copiar binarios del host o secretos.

### Condición previa de permisos UAT en una base vacía

La base sintética nueva requirió configurar las acciones ya existentes `api::public-uat-session.public-uat-session.activate`, `.status` y `.revoke` en el rol Authenticated. El bootstrap de la versión base no las provisiona junto a reopen/expiration. Esto se trató como configuración explícita del fixture, sin cambiar el código de autorización, cuentas reales ni el rol Public.

En una instalación nueva, revisar los permisos exactos con el administrador y probar los controles de organización/rol. No corregir este caso concediendo permisos generales. Este hallazgo es independiente del cambio de Node.

## Límites y publicación

Una suite offline no verifica credenciales ni disponibilidad comercial de Cloudinary, Jira, correo, IA o Stitch. Cualquier prueba real de proveedores necesita un destino aprobado y autorización de consumo/envío de datos.

Los resultados completos de esta validación se conservan fuera de Git. No hay push, integración a main ni despliegue implícitos. Publicar requiere una confirmación aparte; conservar el commit anterior para rollback y no mezclar esta migración de runtime con una migración de datos o cambios funcionales.
