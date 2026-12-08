import createError from 'http-errors';
import type { Core } from '@strapi/strapi';
import type { Knex } from 'knex';
import { errors } from '@strapi/utils';

const FUNCTIONALITY = 'api::functionality.functionality';
const CASE = 'api::test-case.test-case';
const query = (strapi: Core.Strapi, trx: Knex.Transaction, table: string) =>
  strapi.db.getConnection(table).transacting(trx);
const documentColumn = (meta: any): string => meta.attributes.documentId.columnName;
// NumberField.toDB maps physical numeric strings (including leading zeros) to numbers.
const physicalId = (value: any) => typeof value === 'string' && value.trim() && Number.isSafeInteger(Number(value))
  ? Number(value) : value;

// Collect possible attachments, not a replacement for Strapi's relation validation.
// Installed mapRelation supports scalar/array short and long hands, including scalar set/connect.
function relationRefs(value: any): { ids: any[]; documents: string[] } {
  if (Array.isArray(value)) return value.reduce((refs, item) => {
    const next = relationRefs(item);
    return { ids: [...refs.ids, ...next.ids], documents: [...refs.documents, ...next.documents] };
  }, { ids: [], documents: [] });
  if (value && typeof value === 'object') {
    if (value.documentId) return { ids: [], documents: [value.documentId] };
    if (value.id) return { ids: [physicalId(value.id)], documents: [] };
    return relationRefs(value.set ?? value.connect);
  }
  if (typeof value === 'number') return { ids: [value], documents: [] };
  if (typeof value === 'string' && value) {
    const id = physicalId(value);
    // mapRelation's scalar ID predicate alone accepts partial numbers; require
    // NumberField's full integer conversion too, without rewriting documentIds.
    return typeof id === 'number' && !Number.isNaN(parseInt(value, 10))
      ? { ids: [id], documents: [] } : { ids: [], documents: [value] };
  }
  return { ids: [], documents: [] };
}

function caseRelation(strapi: Core.Strapi) {
  const meta = strapi.db.metadata.get(CASE);
  const relation = meta.attributes.functionality as any;
  // The installed many-to-one schema uses a join table. Never guess physical names.
  if (!relation.joinTable?.joinColumn || !relation.joinTable?.inverseJoinColumn) {
    throw new errors.ApplicationError('No se pudo comprobar la relación de funcionalidad.');
  }
  return { meta, link: relation.joinTable };
}

export async function lockFunctionalityRows(strapi: Core.Strapi, trx: Knex.Transaction, documentIds: string[], physicalIds: any[] = []) {
  const meta = strapi.db.metadata.get(FUNCTIONALITY);
  return query(strapi, trx, meta.tableName).whereIn(documentColumn(meta), documentIds)
    .orWhereIn('id', physicalIds).orderBy('id').forUpdate();
}

export async function withCaseFunctionalityLock(strapi: Core.Strapi, params: any, next: () => Promise<any>) {
  return strapi.db.transaction(async ({ trx }) => {
    const { meta, link } = caseRelation(strapi);
    const parentMeta = strapi.db.metadata.get(FUNCTIONALITY);
    const readParents = async (locking: boolean) => {
      if (!params.documentId) return [];
      const cases = query(strapi, trx, meta.tableName).where({ [documentColumn(meta)]: params.documentId }).orderBy('id');
      if (locking) cases.forUpdate();
      const rows = await cases;
      const links = query(strapi, trx, link.name).whereIn(link.joinColumn.name, rows.map(row => row.id))
        .orderBy(link.joinColumn.name).orderBy(link.inverseJoinColumn.name);
      if (locking) links.forUpdate();
      return (await links).map(row => row[link.inverseJoinColumn.name]);
    };
    // Discovery can be a snapshot. After locking parents, validate with CURRENT reads.
    // Never take related-row locks before parent locks (DELETE uses the same order).
    const oldIds = await readParents(false);
    const refs = relationRefs(params.data?.functionality);
    const byId = await query(strapi, trx, parentMeta.tableName).whereIn('id', [...oldIds, ...refs.ids]);
    const documents = [...new Set([...refs.documents, ...byId.map(row => row[documentColumn(parentMeta)])])];
    const locked = await lockFunctionalityRows(strapi, trx, documents, refs.ids);
    if (locked.some(row => !documents.includes(row[documentColumn(parentMeta)]))) {
      // A numeric target appeared after snapshot discovery: retry rather than lock
      // its other variants out of order or allow an attachment without those locks.
      throw new errors.ValidationError('La funcionalidad cambió. Actualiza e intenta de nuevo.');
    }
    if (refs.documents.some(id => !locked.some(row => row[documentColumn(parentMeta)] === id)) ||
        refs.ids.some(id => !locked.some(row => String(row.id) === String(id)))) {
      throw new errors.NotFoundError('Funcionalidad no encontrada.');
    }
    if (byId.some(row => !locked.some(parent => parent.id === row.id))) {
      throw new errors.NotFoundError('Funcionalidad no encontrada.');
    }
    const currentIds = await readParents(true);
    if (JSON.stringify(oldIds) !== JSON.stringify(currentIds)) {
      throw new errors.ValidationError('El caso de prueba cambió. Actualiza e intenta de nuevo.');
    }
    // Empty operations, removed relations and historic nulls remain framework-owned.
    return next();
  });
}

export async function assertFunctionalityEmpty(strapi: Core.Strapi, documentId: string, transaction?: Knex.Transaction) {
  const check = async (trx: Knex.Transaction) => {
    const parents = await lockFunctionalityRows(strapi, trx, [documentId]);
    const { meta, link } = caseRelation(strapi);
    // A plain count may inherit an old MySQL REPEATABLE READ snapshot. Read the
    // physical relation rows FOR UPDATE on the delete transaction instead. No join,
    // DISTINCT or aggregate: valid for PostgreSQL as well as MySQL locking reads.
    const rows = await query(strapi, trx, link.name)
      .whereIn(link.inverseJoinColumn.name, parents.map(parent => parent[link.inverseJoinColumn.referencedColumn]))
      .orderBy(link.joinColumn.name).orderBy(link.inverseJoinColumn.name).forUpdate();
    const childIds = [...new Set(rows.map(row => row[link.joinColumn.name]))];
    const childColumn = link.joinColumn.referencedColumn;
    const children = await query(strapi, trx, meta.tableName).whereIn(childColumn, childIds)
      .orderBy(childColumn).forUpdate();
    const documents = children.map(row => row[documentColumn(meta)]);
    if (children.length !== childIds.length || documents.some(id => typeof id !== 'string' || !id.trim())) {
      throw new errors.ApplicationError('No se pudo comprobar si la funcionalidad tiene casos de prueba.');
    }
    const caseCount = new Set(documents).size;
    if (caseCount > 0) {
      throw createError(409, 'No se puede eliminar la funcionalidad porque tiene casos de prueba asociados.', {
        details: { code: 'FUNCTIONALITY_HAS_TEST_CASES', caseCount, functionalityDocumentId: documentId },
      });
    }
  };
  return transaction ? check(transaction) : strapi.db.transaction(({ trx }) => check(trx));
}
