import createError from 'http-errors';
import type { Core } from '@strapi/strapi';
import type { Knex } from 'knex';
import { errors } from '@strapi/utils';

const SPRINT = 'api::sprint.sprint';

// None of these content types has draft & publish, so every row is a live document.
export const SPRINT_USAGES = [
  { uid: 'api::functionality.functionality', key: 'functionalityCount', one: 'funcionalidad', many: 'funcionalidades' },
  { uid: 'api::test-run.test-run', key: 'executionCount', one: 'ejecución', many: 'ejecuciones' },
  { uid: 'api::test-cycle.test-cycle', key: 'cycleCount', one: 'ciclo', many: 'ciclos' },
  { uid: 'api::test-plan.test-plan', key: 'planEventCount', one: 'evento del plan', many: 'eventos del plan' },
  { uid: 'api::bug.bug', key: 'bugCount', one: 'bug', many: 'bugs' },
] as const;

export type SprintUsageCounts = Record<(typeof SPRINT_USAGES)[number]['key'], number>;

const query = (strapi: Core.Strapi, trx: Knex.Transaction, table: string) =>
  strapi.db.getConnection(table).transacting(trx);
const documentColumn = (meta: any): string => meta.attributes.documentId.columnName;

export function describeSprintUsage(counts: SprintUsageCounts) {
  const parts = SPRINT_USAGES.filter(usage => counts[usage.key] > 0).map(
    usage => `${counts[usage.key]} ${counts[usage.key] === 1 ? usage.one : usage.many}`,
  );
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : parts[0];
  const verb = parts.length === 1 && counts[SPRINT_USAGES.find(usage => counts[usage.key] > 0)!.key] === 1 ? 'lo usa' : 'lo usan';
  return `No se puede eliminar el sprint: ${verb} ${list}.`;
}

export async function assertSprintUnused(strapi: Core.Strapi, documentId: string, transaction?: Knex.Transaction) {
  const check = async (trx: Knex.Transaction) => {
    const sprintMeta = strapi.db.metadata.get(SPRINT);
    // Lock the sprint first, then read the relation rows with locks: a concurrent attach
    // has to wait for this transaction instead of slipping in after the count.
    const sprints = await query(strapi, trx, sprintMeta.tableName)
      .where({ [documentColumn(sprintMeta)]: documentId }).orderBy('id').forUpdate();
    const counts = {} as SprintUsageCounts;
    for (const usage of SPRINT_USAGES) {
      const meta = strapi.db.metadata.get(usage.uid);
      const link = (meta.attributes.sprint as any)?.joinTable;
      if (!link?.joinColumn || !link?.inverseJoinColumn) {
        throw new errors.ApplicationError('No se pudo comprobar si el sprint está en uso.');
      }
      const rows = await query(strapi, trx, link.name)
        .whereIn(link.inverseJoinColumn.name, sprints.map(sprint => sprint[link.inverseJoinColumn.referencedColumn]))
        .orderBy(link.joinColumn.name).orderBy(link.inverseJoinColumn.name).forUpdate();
      const ownerIds = [...new Set(rows.map(row => row[link.joinColumn.name]))];
      const owners = ownerIds.length
        ? await query(strapi, trx, meta.tableName).whereIn(link.joinColumn.referencedColumn, ownerIds).orderBy('id')
        : [];
      if (owners.length !== ownerIds.length) {
        throw new errors.ApplicationError('No se pudo comprobar si el sprint está en uso.');
      }
      counts[usage.key] = new Set(owners.map(owner => owner[documentColumn(meta)])).size;
    }
    if (SPRINT_USAGES.some(usage => counts[usage.key] > 0)) {
      throw createError(409, describeSprintUsage(counts), {
        details: { code: 'SPRINT_IN_USE', ...counts, sprintDocumentId: documentId },
      });
    }
  };
  return transaction ? check(transaction) : strapi.db.transaction(({ trx }) => check(trx));
}
