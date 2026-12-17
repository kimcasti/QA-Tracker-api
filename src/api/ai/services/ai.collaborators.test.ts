// El resto de la IA (todo lo que pasa por runAiAction) sigue pidiendo MANAGE_ROLES:
// developer y designer reciben ROLE_NOT_ALLOWED antes de que se llame a ningun proveedor.
import test from 'node:test';
import assert from 'node:assert/strict';
import createAiService from './ai';
import planAccess from '../../plan-access/services/plan-access';

function withStrapi(role: string) {
  let providerCalls = 0;
  (globalThis as any).strapi = {
    service: () => planAccess,
    documents(uid: string) {
      if (uid === 'api::organization-membership.organization-membership') {
        return { findMany: async () => [{ documentId: 'm1', isActive: true, organization: { documentId: 'org-1' }, organizationRole: { code: role } }] };
      }
      if (uid === 'api::project.project') return { findFirst: async () => ({ documentId: 'project-1', organization: { documentId: 'org-1', plan: 'growth', planStatus: 'active' } }) };
      throw new Error(`Unexpected documents uid: ${uid}`);
    },
  };
  (globalThis as any).fetch = async () => { providerCalls++; throw new Error('the provider must not be called'); };
  return () => providerCalls;
}

for (const role of ['developer', 'designer']) {
  test(`${role} gets ROLE_NOT_ALLOWED from every AI action that is not wireframe generation`, async () => {
    const previous = (globalThis as any).strapi;
    const previousFetch = (globalThis as any).fetch;
    const providerCalls = withStrapi(role);
    try {
      const ai: any = createAiService();
      const denied = (error: any) => { assert.equal(error.details?.code, 'ROLE_NOT_ALLOWED'); return true; };
      const projectId = 'project-1';
      await assert.rejects(ai.generateTestCases(1, { projectId, functionalityName: 'Login', moduleName: 'Auth' }), denied);
      await assert.rejects(ai.improveMeetingNotes(1, { projectId, notes: 'notas' }), denied);
      await assert.rejects(ai.interpretExecutionEvidence(1, { projectId, notes: 'notas', context: '', hasEvidence: false }), denied);
      await assert.rejects(ai.recommendExecutionFunctionalities(1, { projectId, testType: 'smoke', selectedModules: [], selectedFunctionalities: [], candidateFunctionalities: [] }), denied);
      await assert.rejects(ai.analyzeQaStrategyCandidates(1, { projectId, functionalities: [{ name: 'Login' }] }), denied);
      await assert.rejects(ai.analyzeProject(1, { projectId, input: { name: 'P', coreRequirements: [] } }), denied);
      await assert.rejects(ai.generateDeliveryUnitSummary(1, { projectId, input: { deliveryUnit: { name: 'U' }, activities: [], functionalities: [], metrics: {} } }), denied);
      await assert.rejects(ai.analyzeTechnicalReport(1, { projectId, input: { reportType: 'x', reportTitle: 'x', reportPurpose: 'x', scope: {}, metrics: {}, highlights: [], risks: [], details: {} } }), denied);
      assert.equal(providerCalls(), 0);
    } finally {
      (globalThis as any).strapi = previous;
      (globalThis as any).fetch = previousFetch;
    }
  });
}
