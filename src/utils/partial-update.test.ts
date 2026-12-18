import test from 'node:test';
import assert from 'node:assert/strict';
import { keepPresentKeys } from './partial-update';
import { buildTestRunUpdateData } from '../api/test-run/controllers/test-run';
import { buildTestCycleUpdateData } from '../api/test-cycle/controllers/test-cycle';
import { buildTestPlanUpdateData } from '../api/test-plan/controllers/test-plan';
import { buildTestCaseUpdateData } from '../api/test-case/controllers/test-case';
import { buildProjectUpdateData } from '../api/project/controllers/project';
import { buildMeetingNoteUpdateData } from '../api/meeting-note/controllers/meeting-note';
import { buildDeliveryUnitUpdateData } from '../api/delivery-unit/controllers/delivery-unit';
import { buildProjectPersonaRoleUpdateData } from '../api/project-persona-role/controllers/project-persona-role';
import { buildProposalUpdateData } from '../api/project-proposal/controllers/project-proposal';
import { buildProjectStoryMapUpdateData } from '../api/project-story-map/controllers/project-story-map';
import { buildTemplateUpdateData } from '../api/test-case-template/controllers/test-case-template';
import { buildDeliveryActivityTemplateUpdateData } from '../api/delivery-activity-template/controllers/delivery-activity-template';
import { buildParticipantUpdateData } from '../api/external-participant/controllers/external-participant';
import { buildBugUpdateData } from '../api/bug/controllers/bug';
import { buildTestRunResultUpdateData } from '../api/test-run-result/services/test-run-result';
import { buildSprintUpdateData } from '../api/sprint/controllers/sprint';

type Case = {
  name: string;
  build: (payload: any) => Record<string, unknown>;
  // One sample value per payload key the controller understands.
  payload: Record<string, unknown>;
  // Saved keys other than the payload key itself that a given key may bring along.
  extra?: Record<string, string[]>;
  // Keys the controller computes whatever the payload says.
  always?: string[];
  // Keys that cannot be emptied: invalid input, or ignored on create too (sprint dates).
  noEmpty?: string[];
};

const cases: Case[] = [
  { name: 'sprint', build: p => buildSprintUpdateData(p), payload: { name: 'S', startDate: '2026-01-01', endDate: '2026-01-14', status: 'planned', objective: 'o' }, noEmpty: ['startDate', 'endDate'] },
  { name: 'test-run', build: p => buildTestRunUpdateData(p, 'spr'), payload: { title: 't', description: 'd', executionDate: '2026-01-01', status: 'draft', testType: 'functional', priority: 'high', tester: 'x', buildVersion: '1', environment: 'test', browser: 'chrome', deviceType: 'desktop', operatingSystem: 'linux', browserVersion: '1', osVersion: '1', resolution: '1x1', identifiedRisks: ['r'], exitCriteria: ['c'], selectedModules: ['m'], selectedFunctionalities: ['f'], sprint: 'spr' } },
  { name: 'test-cycle', build: p => buildTestCycleUpdateData(p, 'CY-1'), payload: { code: 'CY-1', cycleType: 'smoke', date: '2026-01-01', totalTests: 3, passed: 1, failed: 1, blocked: 1, pending: 0, passRate: 33, note: 'n', status: 'completed', tester: 'x', buildVersion: '1', environment: 'test', browser: 'chrome', deviceType: 'desktop', operatingSystem: 'linux', browserVersion: '1', osVersion: '1', resolution: '1x1', identifiedRisks: ['r'], exitCriteria: ['c'], sprint: 'spr' } },
  { name: 'test-plan', build: p => buildTestPlanUpdateData(p, 'test'), payload: { eventType: 'test', title: 't', scope: 'partial', impactModules: ['m'], date: '2026-01-01', testType: 'smoke', priority: 'high', jiraId: 'J-1', description: 'd', time: '10:00', endTime: '11:00', timezone: 'America/Bogota', attendees: 'a', owner: 'o', attendeeIds: ['1'], ownerId: '1' } },
  { name: 'test-case', build: p => buildTestCaseUpdateData(p, { sortOrder: 4 }), payload: { title: 't', description: 'd', preconditions: 'p', testSteps: 's', expectedResult: 'e', testType: 'smoke', priority: 'high', isAutomated: true, automationStatus: 'candidate', automationType: 'ui', automationTool: 'cypress', automationReference: 'r', automationOwner: 'o', lastAutomationStatus: 'passed', lastAutomationRunAt: '2026-01-01', sortOrder: 2 }, extra: { isAutomated: ['automationStatus'], automationStatus: ['isAutomated'] } },
  { name: 'project', build: p => buildProjectUpdateData(p, { aiProjectInsights: 'old', aiWireframeBrief: 'old' }), payload: { name: 'n', key: 'K', description: 'd', version: '1', status: 'paused', icon: 'i', logoDataUrl: 'data:x', teamMembers: ['a'], purpose: 'p', coreRequirements: ['r'], businessRules: 'b', aiProjectInsights: 'ai', aiWireframeBrief: 'ai', aiProjectInsightsContextHash: 'abcdef12', aiWireframeBriefContextHash: 'abcdef12', applicationType: 'web', serviceBillingPhases: [{ a: 1 }], proposalType: 'phases', proposalSentAt: '2026-01-01', projectStartAt: '2026-01-01', applicationCreatedAt: '2026-01-01', environments: [{ id: 'env-0001', name: 'QA', url: 'https://qa.example.com' }], contractNumber: 'c', proposalNumber: 'p', currency: 'USD', paymentTermsDays: 30, proposalOwner: 'o' },
    extra: { aiProjectInsights: ['aiProjectInsightsContextHash'], aiWireframeBrief: ['aiWireframeBriefContextHash'] }, noEmpty: ['environments'] },
  { name: 'meeting-note', build: p => buildMeetingNoteUpdateData(p), payload: { title: 't', date: '2026-01-01', time: '10:00', participants: 'p', notes: 'n', aiSummary: 's', aiDecisions: 'd', aiActions: 'a', aiNextSteps: 'x' } },
  { name: 'delivery-unit', build: p => buildDeliveryUnitUpdateData(p), payload: { name: 'n', type: 'service', baseDescription: 'b', startDate: '2026-01-01', estimatedEndDate: '2026-02-01', periodLabel: 'p', amount: 5, status: 'paused', sortOrder: 2, activities: [{ documentId: 'a1' }], proposal: 'prop' } },
  { name: 'project-persona-role', build: p => buildProjectPersonaRoleUpdateData(p), payload: { name: 'n', description: 'd' } },
  { name: 'project-proposal', build: p => buildProposalUpdateData(p), payload: { name: 'n', status: 'sent', serviceBillingPhases: [{ a: 1 }], proposalType: 'mixed', proposalSentAt: '2026-01-01', projectStartAt: '2026-01-01', contractNumber: 'c', proposalNumber: 'p', currency: 'USD', paymentTermsDays: 30, proposalOwner: 'o' } },
  { name: 'project-story-map', build: p => buildProjectStoryMapUpdateData(p), payload: { snapshot: '{}' } },
  { name: 'test-case-template', build: p => buildTemplateUpdateData(p), payload: { name: 'n', description: 'd', preconditions: 'p', testSteps: 's', expectedResult: 'e', testType: 'smoke', priority: 'high', isAutomated: true, automationStatus: 'candidate', automationType: 'ui', automationTool: 'cypress', automationReference: 'r', automationOwner: 'o' }, extra: { isAutomated: ['automationStatus'], automationStatus: ['isAutomated'] } },
  { name: 'delivery-activity-template', build: p => buildDeliveryActivityTemplateUpdateData(p), payload: { name: 'n', category: 'c', isActive: false } },
  { name: 'external-participant', build: p => buildParticipantUpdateData(p), payload: { name: 'n', role: 'r', email: 'a@b.c' } },
  { name: 'bug', build: p => buildBugUpdateData(p, 'proj', 'fn', 'spr', 'tc', 'run', 'cy'), always: ['project'], payload: { internalBugId: 'B-1', externalBugId: 'E', title: 't', description: 'd', severity: 'high', bugLink: 'l', evidenceImage: 'i', origin: 'smoke_cycle', functionalityName: 'f', moduleName: 'm', detectedAt: '2026-01-01', reportedBy: 'r', status: 'qa', testCaseTitle: 't', linkedSourceId: 's', functionality: 'fn', sprint: 'spr', testCase: 'tc', testRun: 'run', testCycle: 'cy' } },
  { name: 'test-run-result', build: p => buildTestRunResultUpdateData(p, 'proj', 'fn', 'tc', 'bug'), always: ['project'], payload: { orderIndex: 1, result: 'skipped', notes: 'n', evidenceImage: 'i', bugTitle: 'b', bugLink: 'l', severity: 'high', linkedBugId: 'x', testRun: 'run', functionality: 'fn', testCase: 'tc', bug: 'bug' } },
];

for (const item of cases) {
  test(`${item.name}: a PUT with one key only saves that key`, () => {
    for (const [key, value] of Object.entries(item.payload)) {
      const saved = Object.keys(item.build({ [key]: value })).sort();
      const expected = [...new Set([key, ...(item.extra?.[key] ?? []), ...(item.always ?? [])])].sort();
      assert.deepEqual(saved, expected, `${item.name}.${key}`);
    }
  });

  test(`${item.name}: an empty PUT saves nothing but the computed keys`, () => {
    assert.deepEqual(Object.keys(item.build({})).sort(), [...(item.always ?? [])].sort());
  });

  test(`${item.name}: an explicit null or empty value is still saved`, () => {
    for (const key of Object.keys(item.payload)) {
      for (const empty of [null, '']) {
        if (item.noEmpty?.includes(key)) continue;
        // sprint ids resolve outside the builder; here only the presence of the key matters.
        assert.ok(Object.hasOwn(item.build({ [key]: empty }), key), `${item.name}.${key}=${JSON.stringify(empty)}`);
      }
    }
  });

  test(`${item.name}: the full payload keeps every key (nothing is lost on a full form)`, () => {
    const saved = item.build(item.payload);
    for (const key of Object.keys(item.payload)) assert.ok(Object.hasOwn(saved, key), `${item.name}.${key}`);
  });
}

test('nulls keep their historic normalised value', () => {
  assert.equal(buildMeetingNoteUpdateData({ aiSummary: null } as any).aiSummary, null);
  assert.equal(buildMeetingNoteUpdateData({ notes: null } as any).notes, '');
  assert.equal(buildTestRunResultUpdateData({ notes: null } as any, 'p').notes, null);
  assert.equal(buildTestRunResultUpdateData({ result: null } as any, 'p').result, 'not_executed');
  assert.equal(buildBugUpdateData({ severity: null } as any, 'p').severity, null);
});

test('a partial PUT of test-run-result no longer resets the result', () => {
  assert.deepEqual(buildTestRunResultUpdateData({ notes: 'x' } as any, 'p'), { notes: 'x', project: 'p' });
});

test('test-plan: a partial PUT does not turn a meeting into a test', () => {
  assert.deepEqual(buildTestPlanUpdateData({ title: 'Kick-off' } as any, 'client_meeting'), { title: 'Kick-off' });
  // A test-only field sent for a meeting is still blanked, as on create.
  assert.equal(buildTestPlanUpdateData({ scope: 'partial' } as any, 'client_meeting').scope, null);
});

test('test-plan: changing the event type recomputes the dependent fields', () => {
  assert.deepEqual(buildTestPlanUpdateData({ eventType: 'demo' } as any, 'test'), {
    eventType: 'demo', scope: null, impactModules: [], testType: null, priority: null, jiraId: null,
  });
  assert.deepEqual(buildTestPlanUpdateData({ eventType: 'test' } as any, 'demo'), {
    eventType: 'test', scope: 'total', impactModules: [], testType: 'regression', priority: 'medium', jiraId: null,
  });
  // Same type: nothing else is touched.
  assert.deepEqual(buildTestPlanUpdateData({ eventType: 'test' } as any, 'test'), { eventType: 'test' });
  // A null event type keeps the stored one instead of falling back to "test".
  assert.deepEqual(buildTestPlanUpdateData({ eventType: null } as any, 'demo').eventType, 'demo');
});

test('project: context hashes follow their text, not the payload alone', () => {
  const hash = 'abcdef1234';
  // Hash alone is validated against the stored text.
  assert.equal(buildProjectUpdateData({ aiProjectInsightsContextHash: hash } as any, { aiProjectInsights: 'txt' }).aiProjectInsightsContextHash, hash);
  assert.equal(buildProjectUpdateData({ aiProjectInsightsContextHash: hash } as any, {}).aiProjectInsightsContextHash, '');
  // New text without a new hash invalidates the stored hash.
  assert.equal(buildProjectUpdateData({ aiProjectInsights: 'new' } as any, { aiProjectInsights: 'old' }).aiProjectInsightsContextHash, '');
  // Unrelated PUTs leave both hashes alone.
  assert.deepEqual(Object.keys(buildProjectUpdateData({ name: 'x' } as any, { aiProjectInsights: 'old' })), ['name']);
});

test('project-proposal never writes isPrimary through the generic builder', () => {
  assert.equal(Object.hasOwn(buildProposalUpdateData({ isPrimary: true, name: 'x' } as any), 'isPrimary'), false);
});

test('keepPresentKeys honours explicit always keys and aliases', () => {
  const data = { a: 1, b: 2, c: 3 };
  assert.deepEqual(keepPresentKeys(data, {}, { always: ['c'] }), { c: 3 });
  assert.deepEqual(keepPresentKeys(data, { x: 1 }, { aliases: { a: 'x' } }), { a: 1 });
  assert.deepEqual(keepPresentKeys(data, { b: undefined }), { b: 2 });
});
