import test from 'node:test';
import assert from 'node:assert/strict';
import qs from 'qs';
import { errors } from '@strapi/utils';
import { assertCollaboratorQuery } from './collaborator-query-guard';
import { schemaGetModel } from './collaborator-test-fixture';

const strapi = { getModel: schemaGetModel };
const PROJECT = 'api::project.project';
const SPRINT = 'api::sprint.sprint';
const FUNCTIONALITY = 'api::functionality.functionality';

const allowed = (uid: string, query: unknown) => assertCollaboratorQuery(strapi, uid, query);
const denied = (uid: string, query: unknown) =>
  assert.throws(() => assertCollaboratorQuery(strapi, uid, query), (error: any) => {
    assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED');
    assert.ok(error instanceof errors.ForbiddenError);
    return true;
  });
const parse = (query: string) => qs.parse(query, { strictNullHandling: true, arrayLimit: 100, depth: 20 });

test('legitimate canvas and calendar queries pass', () => {
  allowed(PROJECT, { populate: { organization: { fields: ['name'] } }, fields: ['name'] });
  allowed(FUNCTIONALITY, {
    populate: { project: { fields: ['name'] }, organization: { fields: ['name'] }, module: { fields: ['name'] }, sprint: { fields: ['name'] } },
    filters: { project: { documentId: { $eq: 'p1' } } },
    sort: ['sortOrder:asc'],
    pagination: { pageSize: 100 },
  });
  allowed('api::test-plan.test-plan', {
    populate: { project: true, sprint: { fields: ['name'] }, organization: true },
    sort: 'date:asc',
    filters: { $and: [{ project: { documentId: 'p1' } }, { date: { $gte: '2026-01-01' } }] },
  });
  allowed(SPRINT, parse('populate[project][fields][0]=name&filters[project][documentId][$eq]=p1&sort=startDate:desc'));
  allowed(SPRINT, {});
  allowed(SPRINT, undefined);
  allowed(PROJECT, { populate: 'organization,modules.functionalities.module' });
});

test('populate: strings with commas and dots reject relations outside the allowed list', () => {
  denied(PROJECT, { populate: 'bugs' });
  denied(PROJECT, { populate: 'organization,bugs' });
  denied(PROJECT, { populate: 'modules.testCaseTemplates' });
  denied(PROJECT, { populate: ' testRuns ' });
  denied(PROJECT, { populate: 'organization.memberships' });
  denied(PROJECT, { populate: 'modules,' + 'sprints.testPlans.project.meetingNotes' });
});

test('populate: arrays, qs output and nested objects are inspected', () => {
  denied(PROJECT, { populate: ['organization', 'bugs'] });
  denied(PROJECT, parse('populate[0]=organization&populate[1]=bugs'));
  denied(PROJECT, parse('populate[bugs][fields][0]=title'));
  denied(PROJECT, { populate: { modules: { populate: { testCaseTemplates: true } } } });
  denied(PROJECT, { populate: { modules: { populate: 'testCaseTemplates' } } });
  denied(PROJECT, { populate: { modules: { populate: ['functionalities', 'testCaseTemplates'] } } });
  denied(PROJECT, { populate: { 'modules.testCaseTemplates': true } });
  denied(PROJECT, { populate: { modules: { on: { 'api::bug.bug': true } } } });
  denied(PROJECT, { populate: { modules: { on: 'x' } } });
  allowed(PROJECT, { populate: { bugs: false } });
  allowed(PROJECT, { populate: { modules: { populate: { functionalities: { fields: ['name'] } } } } });
});

test('populate: filters and sort nested in a populate are inspected too', () => {
  denied(PROJECT, { populate: { modules: { filters: { testCaseTemplates: { name: 'x' } } } } });
  denied(PROJECT, { populate: { modules: { sort: ['testCaseTemplates.name:asc'] } } });
  allowed(PROJECT, { populate: { modules: { filters: { name: 'x' }, sort: 'name:asc' } } });
});

test('populate: true and * are rejected when the model has any relation outside the list', () => {
  denied(PROJECT, { populate: '*' });
  denied(PROJECT, { populate: true });
  denied(PROJECT, { populate: 'true' });
  denied(PROJECT, { populate: { '*': true } });
  denied(PROJECT, { populate: { organization: { populate: '*' } } });
  // Todo modelo lleva createdBy/updatedBy (usuarios del panel), asi que `*` nunca es seguro.
  denied(SPRINT, { populate: '*' });
  // Sin esas relaciones de usuario, un modelo solo con destinos permitidos admite `*`.
  const custom = { getModel: () => ({ attributes: { project: { type: 'relation', target: PROJECT }, name: { type: 'string' } } }) };
  assert.doesNotThrow(() => assertCollaboratorQuery(custom, SPRINT, { populate: '*' }));
});

test('relations to panel users are rejected in populate, filters and sort', () => {
  denied(PROJECT, { populate: 'createdBy' });
  denied(PROJECT, { populate: { updatedBy: true } });
  denied(PROJECT, { filters: { createdBy: { email: { $contains: 'a' } } } });
  denied(PROJECT, { sort: 'createdBy.email:asc' });
  denied(PROJECT, { sort: { createdBy: { email: 'asc' } } });
});

test('filters: relations are checked including $and, $or and $not', () => {
  denied(PROJECT, { filters: { bugs: { status: 'open' } } });
  denied(PROJECT, parse('filters[testRuns][name][$contains]=x'));
  denied(PROJECT, { filters: { $and: [{ name: 'x' }, { bugs: { title: 'x' } }] } });
  denied(PROJECT, { filters: { $or: [{ name: 'x' }, { $and: [{ testRuns: { id: 1 } }] }] } });
  denied(PROJECT, { filters: { $not: { bugs: { id: 1 } } } });
  denied(PROJECT, { filters: { $not: { $or: [{ meetingNotes: { id: { $notNull: true } } }] } } });
  denied(PROJECT, { filters: { modules: { testCaseTemplates: { name: 'x' } } } });
  denied(PROJECT, { filters: { organization: { memberships: { user: { email: 'x' } } } } });
  denied(PROJECT, parse('filters[$or][0][name]=a&filters[$or][1][bugs][id]=1'));
  denied(PROJECT, { filters: 'bugs' });
  denied(PROJECT, { filters: { unknownField: 'x' } });
  allowed(PROJECT, { filters: { $or: [{ name: 'x' }, { organization: { documentId: 'o' } }], id: { $in: [1, 2] } } });
});

test('sort: strings, arrays and objects reach through relations', () => {
  denied(PROJECT, { sort: 'bugs.title:asc' });
  denied(PROJECT, { sort: 'name:asc,bugs.title:desc' });
  denied(PROJECT, { sort: ['name:asc', 'testRuns.name'] });
  denied(PROJECT, { sort: { bugs: { title: 'asc' } } });
  denied(PROJECT, { sort: [{ name: 'asc' }, { bugs: { title: 'asc' } }] });
  denied(PROJECT, { sort: { organization: { memberships: { id: 'asc' } } } });
  denied(PROJECT, { sort: { unknownField: 'asc' } });
  allowed(PROJECT, { sort: ['name:asc', 'organization.name:desc', 'createdAt:desc', 'id'] });
  allowed(PROJECT, { sort: { name: 'asc', organization: { name: 'desc' } } });
});

test('a root content type outside the allowed list and a missing schema both fail closed', () => {
  denied('api::bug.bug', {});
  denied('api::bug.bug', undefined);
  denied(PROJECT, 'populate=bugs');
  assert.throws(() => assertCollaboratorQuery({}, PROJECT, { populate: 'organization' }));
  assert.throws(() => assertCollaboratorQuery({ getModel: () => undefined }, PROJECT, { populate: 'organization' }));
});

test('absurdly deep queries are rejected instead of walked forever', () => {
  let populate: any = true;
  for (let i = 0; i < 40; i += 1) populate = { project: { populate } };
  denied(SPRINT, { populate });
});

test('filters and sort on commercial data are rejected, nested or not, to prevent guessing values', () => {
  for (const key of ['contractNumber', 'proposalNumber', 'proposalOwner', 'proposalType', 'proposalSentAt', 'paymentTermsDays', 'currency', 'serviceBillingPhases']) {
    denied(PROJECT, { filters: { [key]: { $eq: 'x' } } });
    denied(PROJECT, { sort: `${key}:asc` });
    denied(PROJECT, { sort: { [key]: 'desc' } });
    denied(SPRINT, { filters: { project: { [key]: { $contains: 'x' } } } });
    denied(SPRINT, { sort: [`project.${key}:asc`] });
    denied(SPRINT, { populate: { project: { filters: { [key]: 'x' } } } });
    denied(PROJECT, { filters: { $or: [{ name: 'a' }, { [key]: 'x' }] } });
  }
  denied(PROJECT, { filters: { organization: { billingNotes: { $contains: 'x' } } } });
  denied(PROJECT, { sort: 'organization.billingNotes' });
  denied('api::test-plan.test-plan', { filters: { project: { organization: { billingNotes: 'x' } } } });
  allowed(PROJECT, { filters: { name: { $contains: 'x' } }, sort: 'name:asc' });
});

test('operators with objects or arrays of objects are rejected; scalars and scalar arrays pass', () => {
  denied(PROJECT, { filters: { name: { $eq: { bugs: { id: 1 } } } } });
  denied(PROJECT, { filters: { name: { $in: [{ bugs: 1 }] } } });
  denied(PROJECT, { filters: { name: { $in: [['a']] } } });
  denied(PROJECT, { filters: { $eq: { bugs: 1 } } });
  denied(PROJECT, parse('filters[name][$contains][bugs][id]=1'));
  denied(PROJECT, { filters: { organization: { $eq: { memberships: 1 } } } });
  allowed(PROJECT, { filters: { name: { $in: ['a', 'b'] }, id: { $gt: 3 }, archivedAt: { $null: true }, organization: { documentId: { $in: ['o1'] } } } });
  allowed(PROJECT, parse('filters[name][$in][0]=a&filters[name][$in][1]=b&filters[id][$between][0]=1&filters[id][$between][1]=5'));
  allowed(PROJECT, { filters: { name: { $eqi: 'A' }, $or: [{ name: { $startsWith: 'x' } }] } });
});
