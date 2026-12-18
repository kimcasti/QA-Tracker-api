export default {
  routes: [
    {
      method: 'GET',
      path: '/test-plan-availability',
      handler: 'test-plan.availability',
      config: {
        auth: {},
        // The controller authorizes against the organization of the requested project.
        policies: ['global::has-active-membership'],
      },
    },
  ],
};
