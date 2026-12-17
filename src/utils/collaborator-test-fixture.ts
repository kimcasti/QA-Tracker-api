import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// `getModel` de pruebas basado en los esquemas reales. Strapi anade `createdBy` y `updatedBy`
// (usuarios del panel) a todo content type, asi que se replican aqui.
export function schemaGetModel(uid: string) {
  const name = uid.split('.')[1];
  const schema = JSON.parse(readFileSync(resolve(`src/api/${name}/content-types/${name}/schema.json`), 'utf8'));
  return {
    uid,
    attributes: {
      ...schema.attributes,
      createdBy: { type: 'relation', target: 'admin::user' },
      updatedBy: { type: 'relation', target: 'admin::user' },
    },
  };
}
