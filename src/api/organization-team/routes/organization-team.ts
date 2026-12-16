export default {
  routes: [
    {
      method: 'GET',
      path: '/organization-team/invitations/:documentId/public',
      handler: 'organization-team.publicInvitation',
      config: {
        auth: false,
      },
    },
    {
      method: 'GET',
      path: '/organization-team',
      handler: 'organization-team.current',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/organization-team/invitations',
      handler: 'organization-team.invite',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'PUT',
      path: '/organization-team/members/:documentId/role',
      handler: 'organization-team.updateMemberRole',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'PUT',
      path: '/organization-team/members/:documentId/projects',
      handler: 'organization-team.updateMemberProjects',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'PUT',
      path: '/organization-team/members/:documentId/deactivate',
      handler: 'organization-team.deactivateMember',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'PUT',
      path: '/organization-team/members/:documentId/reactivate',
      handler: 'organization-team.reactivateMember',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'POST',
      path: '/organization-team/invitations/:documentId/resend',
      handler: 'organization-team.resendInvitation',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
    {
      method: 'PUT',
      path: '/organization-team/invitations/:documentId/cancel',
      handler: 'organization-team.cancelInvitation',
      config: {
        auth: {},
        policies: ['global::has-active-membership'],
      },
    },
  ],
};
