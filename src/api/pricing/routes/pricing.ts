export default {
  routes: [
    {
      method: 'GET',
      path: '/pricing',
      handler: 'pricing.growth',
      config: {
        auth: false,
        policies: [],
      },
    },
  ],
};
