export default {
  routes: [
    ...(['GET', 'POST'] as const).map(method => ({
      method, path: '/ai/project/wireframes',
      handler: method === 'GET' ? 'ai.listProjectWireframes' : 'ai.generateProjectWireframe',
      config: { auth: {}, policies: ['global::has-active-membership'] },
    })),
    ...(['GET', 'POST'] as const).map(method => ({
      method, path: '/ai/project/wireframe-sketches',
      handler: method === 'GET' ? 'ai.listProjectWireframeSketches' : 'ai.generateProjectWireframeSketch',
      config: { auth: {}, policies: ['global::has-active-membership'] },
    })),
    ...(['wireframes', 'wireframe-sketches'] as const).map(collection => ({
      method: 'DELETE' as const, path: `/ai/project/${collection}/:versionId`,
      handler: collection === 'wireframes' ? 'ai.deleteProjectWireframe' : 'ai.deleteProjectWireframeSketch',
      config: { auth: {}, policies: ['global::has-active-membership'] },
    })),
    {
      method: 'POST',
      path: '/ai/execution-evidence/interpret',
      handler: 'ai.interpretExecutionEvidence',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'GET',
      path: '/ai/provider-status',
      handler: 'ai.providerStatus',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/test-cases/generate',
      handler: 'ai.generateTestCases',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/meeting-notes/improve',
      handler: 'ai.improveMeetingNotes',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/exploratory-conclusion/generate',
      handler: 'ai.generateExploratoryConclusion',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/execution-functionalities/recommend',
      handler: 'ai.recommendExecutionFunctionalities',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/qa-strategy/candidates/analyze',
      handler: 'ai.analyzeQaStrategyCandidates',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/project/analyze',
      handler: 'ai.analyzeProject',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/project/wireframe-brief',
      handler: 'ai.generateProjectWireframeBrief',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/delivery-units/summary',
      handler: 'ai.generateDeliveryUnitSummary',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/ai/reports/technical-analysis',
      handler: 'ai.analyzeTechnicalReport',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
  ],
};
