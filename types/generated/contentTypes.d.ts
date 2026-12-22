import type { Schema, Struct } from '@strapi/strapi';

export interface AdminApiToken extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_api_tokens';
  info: {
    description: '';
    displayName: 'Api Token';
    name: 'Api Token';
    pluralName: 'api-tokens';
    singularName: 'api-token';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    accessKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }> &
      Schema.Attribute.DefaultTo<''>;
    encryptedKey: Schema.Attribute.Text &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    expiresAt: Schema.Attribute.DateTime;
    lastUsedAt: Schema.Attribute.DateTime;
    lifespan: Schema.Attribute.BigInteger;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::api-token'> &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'admin::api-token-permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    type: Schema.Attribute.Enumeration<['read-only', 'full-access', 'custom']> &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'read-only'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminApiTokenPermission extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_api_token_permissions';
  info: {
    description: '';
    displayName: 'API Token Permission';
    name: 'API Token Permission';
    pluralName: 'api-token-permissions';
    singularName: 'api-token-permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::api-token-permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    token: Schema.Attribute.Relation<'manyToOne', 'admin::api-token'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminPermission extends Struct.CollectionTypeSchema {
  collectionName: 'admin_permissions';
  info: {
    description: '';
    displayName: 'Permission';
    name: 'Permission';
    pluralName: 'permissions';
    singularName: 'permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    actionParameters: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<{}>;
    conditions: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<[]>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::permission'> &
      Schema.Attribute.Private;
    properties: Schema.Attribute.JSON & Schema.Attribute.DefaultTo<{}>;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.Relation<'manyToOne', 'admin::role'>;
    subject: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminRole extends Struct.CollectionTypeSchema {
  collectionName: 'admin_roles';
  info: {
    description: '';
    displayName: 'Role';
    name: 'Role';
    pluralName: 'roles';
    singularName: 'role';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    code: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::role'> &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<'oneToMany', 'admin::permission'>;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    users: Schema.Attribute.Relation<'manyToMany', 'admin::user'>;
  };
}

export interface AdminSession extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_sessions';
  info: {
    description: 'Session Manager storage';
    displayName: 'Session';
    name: 'Session';
    pluralName: 'sessions';
    singularName: 'session';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
    i18n: {
      localized: false;
    };
  };
  attributes: {
    absoluteExpiresAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    childId: Schema.Attribute.String & Schema.Attribute.Private;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    deviceId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    expiresAt: Schema.Attribute.DateTime &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::session'> &
      Schema.Attribute.Private;
    origin: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    sessionId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    status: Schema.Attribute.String & Schema.Attribute.Private;
    type: Schema.Attribute.String & Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
  };
}

export interface AdminTransferToken extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_transfer_tokens';
  info: {
    description: '';
    displayName: 'Transfer Token';
    name: 'Transfer Token';
    pluralName: 'transfer-tokens';
    singularName: 'transfer-token';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    accessKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }> &
      Schema.Attribute.DefaultTo<''>;
    expiresAt: Schema.Attribute.DateTime;
    lastUsedAt: Schema.Attribute.DateTime;
    lifespan: Schema.Attribute.BigInteger;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token-permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminTransferTokenPermission
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_transfer_token_permissions';
  info: {
    description: '';
    displayName: 'Transfer Token Permission';
    name: 'Transfer Token Permission';
    pluralName: 'transfer-token-permissions';
    singularName: 'transfer-token-permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'admin::transfer-token-permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    token: Schema.Attribute.Relation<'manyToOne', 'admin::transfer-token'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface AdminUser extends Struct.CollectionTypeSchema {
  collectionName: 'admin_users';
  info: {
    description: '';
    displayName: 'User';
    name: 'User';
    pluralName: 'users';
    singularName: 'user';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    blocked: Schema.Attribute.Boolean &
      Schema.Attribute.Private &
      Schema.Attribute.DefaultTo<false>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    firstname: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    isActive: Schema.Attribute.Boolean &
      Schema.Attribute.Private &
      Schema.Attribute.DefaultTo<false>;
    lastname: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'admin::user'> &
      Schema.Attribute.Private;
    password: Schema.Attribute.Password &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    preferedLanguage: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    registrationToken: Schema.Attribute.String & Schema.Attribute.Private;
    resetPasswordToken: Schema.Attribute.String & Schema.Attribute.Private;
    roles: Schema.Attribute.Relation<'manyToMany', 'admin::role'> &
      Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    username: Schema.Attribute.String;
  };
}

export interface ApiAutomationCatalogAutomationCatalog
  extends Struct.CollectionTypeSchema {
  collectionName: 'automation_catalog_requests';
  info: {
    displayName: 'Automation catalog request';
    pluralName: 'automation-catalogs';
    singularName: 'automation-catalog';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    activeRunner: Schema.Attribute.Integer &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    assignmentReceipts: Schema.Attribute.JSON & Schema.Attribute.Private;
    catalogHash: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    environment: Schema.Attribute.Enumeration<['local', 'test']> &
      Schema.Attribute.Required;
    error: Schema.Attribute.Text;
    finishedAt: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-catalog.automation-catalog'
    > &
      Schema.Attribute.Private;
    projectId: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    references: Schema.Attribute.JSON;
    requestedAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    requestedBy: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    requestKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    runnerId: Schema.Attribute.Integer & Schema.Attribute.Required;
    startedAt: Schema.Attribute.DateTime;
    state: Schema.Attribute.Enumeration<
      ['pending', 'running', 'completed', 'failed']
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiAutomationConnectionAutomationConnection
  extends Struct.CollectionTypeSchema {
  collectionName: 'automation_connections';
  info: {
    displayName: 'Automation Connection';
    pluralName: 'automation-connections';
    singularName: 'automation-connection';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    code: Schema.Attribute.String &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    expiresAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    label: Schema.Attribute.String & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-connection.automation-connection'
    > &
      Schema.Attribute.Private;
    projectId: Schema.Attribute.String;
    projectKey: Schema.Attribute.String;
    projectName: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    state: Schema.Attribute.Enumeration<['pending', 'active', 'revoked']> &
      Schema.Attribute.Required;
    tokenHash: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer & Schema.Attribute.Private;
  };
}

export interface ApiAutomationImportHistoryAutomationImportHistory
  extends Struct.CollectionTypeSchema {
  collectionName: 'automation_import_histories';
  info: {
    displayName: 'Automation Import History';
    pluralName: 'automation-import-histories';
    singularName: 'automation-import-history';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    duplicateReferenceCount: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    importedAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-import-history.automation-import-history'
    > &
      Schema.Attribute.Private;
    matchedCases: Schema.Attribute.JSON;
    matchedCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    missingReferenceCount: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    testRun: Schema.Attribute.Relation<'manyToOne', 'api::test-run.test-run'> &
      Schema.Attribute.Required;
    tool: Schema.Attribute.Enumeration<
      ['playwright', 'cypress', 'postman', 'k6', 'webdriverio', 'other']
    > &
      Schema.Attribute.Required;
    unmatchedExecutionCount: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    unmatchedReportReferenceCount: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiAutomationJobAutomationJob
  extends Struct.CollectionTypeSchema {
  collectionName: 'automation_jobs';
  info: {
    displayName: 'automation-job';
    pluralName: 'automation-jobs';
    singularName: 'automation-job';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    activeRun: Schema.Attribute.String &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    activeRunner: Schema.Attribute.Integer &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    cases: Schema.Attribute.JSON & Schema.Attribute.Required;
    catalogHash: Schema.Attribute.String & Schema.Attribute.Required;
    completedCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    environment: Schema.Attribute.Enumeration<['local', 'test']> &
      Schema.Attribute.DefaultTo<'local'>;
    finishedAt: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-job.automation-job'
    > &
      Schema.Attribute.Private;
    message: Schema.Attribute.Text;
    outcomes: Schema.Attribute.JSON;
    projectId: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    receiptHash: Schema.Attribute.String & Schema.Attribute.Private;
    requestedBy: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    requestKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    runId: Schema.Attribute.String & Schema.Attribute.Required;
    runnerId: Schema.Attribute.Integer & Schema.Attribute.Required;
    startedAt: Schema.Attribute.DateTime;
    state: Schema.Attribute.Enumeration<
      ['pending', 'running', 'completed', 'interrupted']
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiAutomationRunnerAutomationRunner
  extends Struct.CollectionTypeSchema {
  collectionName: 'automation_runners';
  info: {
    displayName: 'automation-runner';
    pluralName: 'automation-runners';
    singularName: 'automation-runner';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    catalog: Schema.Attribute.JSON & Schema.Attribute.Required;
    catalogHash: Schema.Attribute.String & Schema.Attribute.Required;
    catalogRefreshVersion: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    connectionId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    environments: Schema.Attribute.JSON;
    label: Schema.Attribute.String & Schema.Attribute.Required;
    lastSeenAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-runner.automation-runner'
    > &
      Schema.Attribute.Private;
    projectId: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    sessionHash: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiBillingRequestBillingRequest
  extends Struct.CollectionTypeSchema {
  collectionName: 'billing_requests';
  info: {
    displayName: 'Billing Request';
    pluralName: 'billing-requests';
    singularName: 'billing-request';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    currentCount: Schema.Attribute.Integer;
    externalReference: Schema.Attribute.String;
    handledAt: Schema.Attribute.DateTime;
    handledBy: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    >;
    limitValue: Schema.Attribute.Integer;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::billing-request.billing-request'
    > &
      Schema.Attribute.Private;
    notes: Schema.Attribute.Text;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    >;
    paymentMethod: Schema.Attribute.Enumeration<
      ['manual_transfer', 'nequi', 'whatsapp', 'wompi', 'mercadopago', 'other']
    >;
    priceMonthlyCop: Schema.Attribute.Integer;
    priceMonthlyUsd: Schema.Attribute.Decimal;
    publishedAt: Schema.Attribute.DateTime;
    requestedAt: Schema.Attribute.DateTime;
    requestedBy: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    >;
    requestedPlan: Schema.Attribute.Enumeration<['growth', 'enterprise']> &
      Schema.Attribute.Required;
    source: Schema.Attribute.String;
    status: Schema.Attribute.Enumeration<
      ['pending', 'contacted', 'approved', 'rejected', 'fulfilled']
    > &
      Schema.Attribute.DefaultTo<'pending'>;
    statusNotes: Schema.Attribute.Text;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiBugBug extends Struct.CollectionTypeSchema {
  collectionName: 'bugs';
  info: {
    displayName: 'Bug';
    pluralName: 'bugs';
    singularName: 'bug';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    bugLink: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    detectedAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    evidenceImage: Schema.Attribute.Text;
    externalBugId: Schema.Attribute.String;
    functionality: Schema.Attribute.Relation<
      'manyToOne',
      'api::functionality.functionality'
    >;
    functionalityName: Schema.Attribute.String;
    internalBugId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    linkedSourceId: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<'oneToMany', 'api::bug.bug'> &
      Schema.Attribute.Private;
    moduleName: Schema.Attribute.String;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    origin: Schema.Attribute.Enumeration<
      ['general_execution', 'regression_cycle', 'smoke_cycle']
    > &
      Schema.Attribute.DefaultTo<'general_execution'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    reportedBy: Schema.Attribute.String;
    severity: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    >;
    sprint: Schema.Attribute.Relation<'manyToOne', 'api::sprint.sprint'>;
    status: Schema.Attribute.Enumeration<
      ['pending', 'in_progress', 'qa', 'resolved']
    > &
      Schema.Attribute.DefaultTo<'pending'>;
    testCase: Schema.Attribute.Relation<
      'manyToOne',
      'api::test-case.test-case'
    >;
    testCaseTitle: Schema.Attribute.String;
    testCycle: Schema.Attribute.Relation<
      'manyToOne',
      'api::test-cycle.test-cycle'
    >;
    testRun: Schema.Attribute.Relation<'manyToOne', 'api::test-run.test-run'>;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiDeliveryActivityTemplateDeliveryActivityTemplate
  extends Struct.CollectionTypeSchema {
  collectionName: 'delivery_activity_templates';
  info: {
    displayName: 'Delivery Activity Template';
    pluralName: 'delivery-activity-templates';
    singularName: 'delivery-activity-template';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    category: Schema.Attribute.Enumeration<
      [
        'Gesti\u00F3n y Gobernanza del Proyecto',
        'Discovery y Evaluaci\u00F3n Inicial',
        'Administraci\u00F3n de Infraestructura y Entornos',
        'Mantenimiento y Soporte T\u00E9cnico',
        'Desarrollo y Evoluci\u00F3n del Software',
        'Gesti\u00F3n de Calidad y Control de Pruebas',
        'Gesti\u00F3n de Seguridad y Cumplimiento',
        'Gesti\u00F3n de DevOps y Configuraci\u00F3n T\u00E9cnica',
        'Monitoreo, Optimizaci\u00F3n y Rendimiento',
        'Documentaci\u00F3n e Informes',
      ]
    > &
      Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    deliveryUnits: Schema.Attribute.Relation<
      'manyToMany',
      'api::delivery-unit.delivery-unit'
    >;
    isActive: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<true>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::delivery-activity-template.delivery-activity-template'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiDeliveryUnitDeliveryUnit
  extends Struct.CollectionTypeSchema {
  collectionName: 'delivery_units';
  info: {
    displayName: 'Delivery Unit';
    pluralName: 'delivery-units';
    singularName: 'delivery-unit';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    activities: Schema.Attribute.Relation<
      'manyToMany',
      'api::delivery-activity-template.delivery-activity-template'
    >;
    amount: Schema.Attribute.Decimal;
    baseDescription: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    estimatedEndDate: Schema.Attribute.Date;
    functionalities: Schema.Attribute.Relation<
      'oneToMany',
      'api::functionality.functionality'
    >;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::delivery-unit.delivery-unit'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    periodLabel: Schema.Attribute.String;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    proposal: Schema.Attribute.Relation<
      'manyToOne',
      'api::project-proposal.project-proposal'
    >;
    publishedAt: Schema.Attribute.DateTime;
    sortOrder: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    startDate: Schema.Attribute.Date;
    status: Schema.Attribute.Enumeration<
      ['planned', 'in_progress', 'completed', 'paused', 'cancelled']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'planned'>;
    type: Schema.Attribute.Enumeration<
      ['phase', 'service', 'maintenance', 'support', 'milestone', 'other']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'phase'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiExternalParticipantExternalParticipant
  extends Struct.CollectionTypeSchema {
  collectionName: 'external_participants';
  info: {
    displayName: 'External Participant';
    pluralName: 'external-participants';
    singularName: 'external-participant';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::external-participant.external-participant'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    publicUatSessions: Schema.Attribute.Relation<
      'oneToMany',
      'api::public-uat-session.public-uat-session'
    >;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.String;
    sourceProject: Schema.Attribute.Relation<
      'manyToOne',
      'api::project.project'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiFunctionalityFunctionality
  extends Struct.CollectionTypeSchema {
  collectionName: 'functionalities';
  info: {
    displayName: 'Functionality';
    pluralName: 'functionalities';
    singularName: 'functionality';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    code: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    deliveryDate: Schema.Attribute.Date;
    deliveryUnit: Schema.Attribute.Relation<
      'manyToOne',
      'api::delivery-unit.delivery-unit'
    >;
    impactLevel: Schema.Attribute.Enumeration<['high', 'medium', 'low']> &
      Schema.Attribute.DefaultTo<'medium'>;
    isCore: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    isRegression: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    isSmoke: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    jiraIssueKey: Schema.Attribute.String;
    jiraIssueType: Schema.Attribute.String;
    jiraTaskUrl: Schema.Attribute.String;
    lastFunctionalChangeAt: Schema.Attribute.Date;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::functionality.functionality'
    > &
      Schema.Attribute.Private;
    module: Schema.Attribute.Relation<
      'manyToOne',
      'api::project-module.project-module'
    >;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    personaRoles: Schema.Attribute.Relation<
      'manyToMany',
      'api::project-persona-role.project-persona-role'
    >;
    priority: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    > &
      Schema.Attribute.DefaultTo<'medium'>;
    probabilityLevel: Schema.Attribute.Enumeration<['high', 'medium', 'low']> &
      Schema.Attribute.DefaultTo<'medium'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    sortOrder: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    sprint: Schema.Attribute.Relation<'manyToOne', 'api::sprint.sprint'>;
    status: Schema.Attribute.Enumeration<
      ['completed', 'failed', 'in_progress', 'backlog', 'mvp', 'post_mvp']
    > &
      Schema.Attribute.DefaultTo<'backlog'>;
    storyLegacyId: Schema.Attribute.String;
    testTypes: Schema.Attribute.JSON;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiJiraAccountJiraAccount extends Struct.CollectionTypeSchema {
  collectionName: 'jira_accounts';
  info: {
    displayName: 'Jira Account';
    pluralName: 'jira-accounts';
    singularName: 'jira-account';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    accountName: Schema.Attribute.String & Schema.Attribute.Private;
    cloudId: Schema.Attribute.String & Schema.Attribute.Private;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.String & Schema.Attribute.Private;
    enabled: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    encryptedToken: Schema.Attribute.Text & Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::jira-account.jira-account'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    site: Schema.Attribute.String & Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    validatedAt: Schema.Attribute.DateTime;
  };
}

export interface ApiJiraConnectionJiraConnection
  extends Struct.CollectionTypeSchema {
  collectionName: 'jira_connections';
  info: {
    displayName: 'Jira Connection';
    pluralName: 'jira-connections';
    singularName: 'jira-connection';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    destination: Schema.Attribute.JSON & Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::jira-connection.jira-connection'
    > &
      Schema.Attribute.Private;
    organizationId: Schema.Attribute.String & Schema.Attribute.Required;
    projectId: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer & Schema.Attribute.Required;
  };
}

export interface ApiJiraExportJiraExport extends Struct.CollectionTypeSchema {
  collectionName: 'jira_exports';
  info: {
    displayName: 'Jira Export';
    pluralName: 'jira-exports';
    singularName: 'jira-export';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    attachmentState: Schema.Attribute.Enumeration<
      ['none', 'uploaded', 'failed']
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    exportKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    issueKey: Schema.Attribute.String;
    issueUrl: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::jira-export.jira-export'
    > &
      Schema.Attribute.Private;
    organizationId: Schema.Attribute.String & Schema.Attribute.Required;
    projectId: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    state: Schema.Attribute.Enumeration<
      ['processing', 'created', 'uncertain', 'rejected']
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer & Schema.Attribute.Required;
  };
}

export interface ApiJiraOauthAccountJiraOauthAccount
  extends Struct.CollectionTypeSchema {
  collectionName: 'jira_oauth_accounts';
  info: {
    displayName: 'Jira OAuth Account';
    pluralName: 'jira-oauth-accounts';
    singularName: 'jira-oauth-account';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    accountId: Schema.Attribute.String & Schema.Attribute.Private;
    accountName: Schema.Attribute.String;
    cloudId: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    encryptedGrant: Schema.Attribute.Text & Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::jira-oauth-account.jira-oauth-account'
    > &
      Schema.Attribute.Private;
    lockExpiresAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    personalDataUpdatedAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    privacyReportDueAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    refreshLock: Schema.Attribute.String & Schema.Attribute.Private;
    revision: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    site: Schema.Attribute.String;
    state: Schema.Attribute.Enumeration<
      ['legacy', 'active', 'disconnected', 'reconnect']
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
  };
}

export interface ApiJiraOauthSessionJiraOauthSession
  extends Struct.CollectionTypeSchema {
  collectionName: 'jira_oauth_sessions';
  info: {
    displayName: 'Jira OAuth Session';
    pluralName: 'jira-oauth-sessions';
    singularName: 'jira-oauth-session';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    encryptedGrant: Schema.Attribute.Text & Schema.Attribute.Private;
    expiresAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::jira-oauth-session.jira-oauth-session'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    revision: Schema.Attribute.String & Schema.Attribute.Private;
    state: Schema.Attribute.Enumeration<
      ['pending', 'exchanging', 'ready', 'used']
    > &
      Schema.Attribute.Required;
    stateHash: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    userId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
  };
}

export interface ApiMeetingNoteMeetingNote extends Struct.CollectionTypeSchema {
  collectionName: 'meeting_notes';
  info: {
    displayName: 'Meeting Note';
    pluralName: 'meeting-notes';
    singularName: 'meeting-note';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aiActions: Schema.Attribute.Text;
    aiDecisions: Schema.Attribute.Text;
    aiNextSteps: Schema.Attribute.Text;
    aiSummary: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    date: Schema.Attribute.Date & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::meeting-note.meeting-note'
    > &
      Schema.Attribute.Private;
    notes: Schema.Attribute.Text & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    participants: Schema.Attribute.Text & Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    time: Schema.Attribute.Time & Schema.Attribute.Required;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiObservationSourceObservationSource
  extends Struct.CollectionTypeSchema {
  collectionName: 'observation_sources';
  info: {
    displayName: 'Observation Source';
    pluralName: 'observation-sources';
    singularName: 'observation-source';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    ingestKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.Unique;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::observation-source.observation-source'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    recordingEnabled: Schema.Attribute.Boolean &
      Schema.Attribute.DefaultTo<false>;
    uatEnabled: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiObservationObservation extends Struct.CollectionTypeSchema {
  collectionName: 'observations';
  info: {
    displayName: 'Observation';
    pluralName: 'observations';
    singularName: 'observation';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    category: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 40;
      }>;
    conclusion: Schema.Attribute.Text;
    context: Schema.Attribute.JSON;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    hasRecording: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    hasScreenshot: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::observation.observation'
    > &
      Schema.Attribute.Private;
    module: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 120;
      }>;
    noteHtml: Schema.Attribute.Text;
    noteText: Schema.Attribute.Text;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    recording: Schema.Attribute.Text;
    reporterEmail: Schema.Attribute.Email & Schema.Attribute.Required;
    reporterExternalId: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 120;
      }>;
    reporterName: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 120;
      }>;
    resolvedAt: Schema.Attribute.DateTime;
    resolvedBy: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    >;
    result: Schema.Attribute.Enumeration<['ok', 'observation']> &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'observation'>;
    route: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 500;
      }>;
    screenshot: Schema.Attribute.Text;
    sourceApp: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 120;
      }>;
    sourceOrigin: Schema.Attribute.String &
      Schema.Attribute.SetMinMaxLength<{
        maxLength: 255;
      }>;
    status: Schema.Attribute.Enumeration<
      ['pending', 'in_progress', 'resolved']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'pending'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiOrganizationInvitationOrganizationInvitation
  extends Struct.CollectionTypeSchema {
  collectionName: 'organization_invitations';
  info: {
    displayName: 'Organization Invitation';
    pluralName: 'organization-invitations';
    singularName: 'organization-invitation';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email & Schema.Attribute.Required;
    invitedAt: Schema.Attribute.DateTime & Schema.Attribute.Required;
    invitedBy: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-invitation.organization-invitation'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    organizationRole: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization-role.organization-role'
    > &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    status: Schema.Attribute.Enumeration<
      ['pending', 'accepted', 'expired', 'cancelled']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'pending'>;
    tokenExpiresAt: Schema.Attribute.DateTime & Schema.Attribute.Private;
    tokenHash: Schema.Attribute.String & Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    workspaceName: Schema.Attribute.String;
    workspaceProjectDocumentId: Schema.Attribute.String;
    workspaceProjectDocumentIds: Schema.Attribute.JSON;
  };
}

export interface ApiOrganizationMembershipOrganizationMembership
  extends Struct.CollectionTypeSchema {
  collectionName: 'organization_memberships';
  info: {
    displayName: 'Organization Membership';
    pluralName: 'organization-memberships';
    singularName: 'organization-membership';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    isActive: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<true>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-membership.organization-membership'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    organizationRole: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization-role.organization-role'
    > &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    user: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Required;
  };
}

export interface ApiOrganizationRoleOrganizationRole
  extends Struct.CollectionTypeSchema {
  collectionName: 'organization_roles';
  info: {
    displayName: 'Organization Role';
    pluralName: 'organization-roles';
    singularName: 'organization-role';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    code: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-role.organization-role'
    > &
      Schema.Attribute.Private;
    memberships: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-membership.organization-membership'
    >;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiOrganizationUsageOrganizationUsage
  extends Struct.CollectionTypeSchema {
  collectionName: 'organization_usages';
  info: {
    displayName: 'Organization Usage';
    pluralName: 'organization-usages';
    singularName: 'organization-usage';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aiUsageCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    exportUsageCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    functionalitiesCount: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    lastRecomputedAt: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-usage.organization-usage'
    > &
      Schema.Attribute.Private;
    monthKey: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    periodEnd: Schema.Attribute.Date & Schema.Attribute.Required;
    periodStart: Schema.Attribute.Date & Schema.Attribute.Required;
    projectsCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    publishedAt: Schema.Attribute.DateTime;
    testCasesCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    usersCount: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
  };
}

export interface ApiOrganizationOrganization
  extends Struct.CollectionTypeSchema {
  collectionName: 'organizations';
  info: {
    displayName: 'Organization';
    pluralName: 'organizations';
    singularName: 'organization';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aiLimit: Schema.Attribute.Integer;
    aiResetAt: Schema.Attribute.DateTime;
    aiUsageThisMonth: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    billingNotes: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    exportLimitMonthly: Schema.Attribute.Integer;
    exportUsageThisMonth: Schema.Attribute.Integer &
      Schema.Attribute.DefaultTo<0>;
    gracePeriodEndsAt: Schema.Attribute.DateTime;
    invitations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-invitation.organization-invitation'
    >;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization.organization'
    > &
      Schema.Attribute.Private;
    meetingNotes: Schema.Attribute.Relation<
      'oneToMany',
      'api::meeting-note.meeting-note'
    >;
    memberships: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-membership.organization-membership'
    >;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    plan: Schema.Attribute.Enumeration<['starter', 'growth', 'enterprise']> &
      Schema.Attribute.DefaultTo<'starter'>;
    planExpiresAt: Schema.Attribute.DateTime;
    planStatus: Schema.Attribute.Enumeration<
      ['active', 'past_due', 'canceled']
    > &
      Schema.Attribute.DefaultTo<'active'>;
    planUpdatedAt: Schema.Attribute.DateTime;
    projects: Schema.Attribute.Relation<'oneToMany', 'api::project.project'>;
    publicUatSessions: Schema.Attribute.Relation<
      'oneToMany',
      'api::public-uat-session.public-uat-session'
    >;
    publishedAt: Schema.Attribute.DateTime;
    roles: Schema.Attribute.Relation<
      'oneToMany',
      'api::organization-role.organization-role'
    >;
    slug: Schema.Attribute.UID<'name'> &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    status: Schema.Attribute.Enumeration<['active', 'inactive']> &
      Schema.Attribute.DefaultTo<'active'>;
    testPlans: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-plan.test-plan'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    usageResetAt: Schema.Attribute.DateTime;
  };
}

export interface ApiPersonalNotePersonalNote
  extends Struct.CollectionTypeSchema {
  collectionName: 'personal_notes';
  info: {
    displayName: 'Personal Note';
    pluralName: 'personal-notes';
    singularName: 'personal-note';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    activityDate: Schema.Attribute.Date & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::personal-note.personal-note'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    owner: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectCanvasProjectCanvas
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_canvases';
  info: {
    displayName: 'Project Canvas';
    pluralName: 'project-canvases';
    singularName: 'project-canvas';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-canvas.project-canvas'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    projectKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    revision: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMax<
        {
          max: 2147483647;
          min: 1;
        },
        number
      >;
    state: Schema.Attribute.JSON & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectCommentProjectComment
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_comments';
  info: {
    displayName: 'Project Comment';
    pluralName: 'project-comments';
    singularName: 'project-comment';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    author: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Required;
    content: Schema.Attribute.Text & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    editedAt: Schema.Attribute.DateTime;
    isPinned: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-comment.project-comment'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectEnvironmentAccountProjectEnvironmentAccount
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_environment_accounts';
  info: {
    displayName: 'Project Environment Account';
    pluralName: 'project-environment-accounts';
    singularName: 'project-environment-account';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    encryptedPassword: Schema.Attribute.Text & Schema.Attribute.Private;
    environmentId: Schema.Attribute.String & Schema.Attribute.Required;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-environment-account.project-environment-account'
    > &
      Schema.Attribute.Private;
    position: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    projectDocumentId: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    username: Schema.Attribute.String & Schema.Attribute.Required;
  };
}

export interface ApiProjectModuleProjectModule
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_modules';
  info: {
    displayName: 'Project Module';
    pluralName: 'project-modules';
    singularName: 'project-module';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    functionalities: Schema.Attribute.Relation<
      'oneToMany',
      'api::functionality.functionality'
    >;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-module.project-module'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    testCaseTemplates: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-case-template.test-case-template'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectPersonaRoleProjectPersonaRole
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_persona_roles';
  info: {
    displayName: 'Project Persona Role';
    pluralName: 'project-persona-roles';
    singularName: 'project-persona-role';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    functionalities: Schema.Attribute.Relation<
      'manyToMany',
      'api::functionality.functionality'
    >;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-persona-role.project-persona-role'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectProposalProjectProposal
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_proposals';
  info: {
    displayName: 'Project Proposal';
    pluralName: 'project-proposals';
    singularName: 'project-proposal';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    contractNumber: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    currency: Schema.Attribute.String;
    deliveryUnits: Schema.Attribute.Relation<
      'oneToMany',
      'api::delivery-unit.delivery-unit'
    >;
    isPrimary: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-proposal.project-proposal'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    paymentTermsDays: Schema.Attribute.Integer;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    projectStartAt: Schema.Attribute.Date;
    proposalNumber: Schema.Attribute.String;
    proposalOwner: Schema.Attribute.String;
    proposalSentAt: Schema.Attribute.Date;
    proposalType: Schema.Attribute.Enumeration<['phases', 'services', 'mixed']>;
    publishedAt: Schema.Attribute.DateTime;
    serviceBillingPhases: Schema.Attribute.Text;
    status: Schema.Attribute.Enumeration<
      ['draft', 'sent', 'approved', 'rejected', 'archived']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'draft'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectStoryMapProjectStoryMap
  extends Struct.CollectionTypeSchema {
  collectionName: 'project_story_maps';
  info: {
    displayName: 'Project Story Map';
    pluralName: 'project-story-maps';
    singularName: 'project-story-map';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-story-map.project-story-map'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    snapshot: Schema.Attribute.Text & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiProjectProject extends Struct.CollectionTypeSchema {
  collectionName: 'projects';
  info: {
    displayName: 'Project';
    pluralName: 'projects';
    singularName: 'project';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    aiProjectInsights: Schema.Attribute.Text;
    aiProjectInsightsContextHash: Schema.Attribute.String;
    aiWireframeBrief: Schema.Attribute.Text;
    aiWireframeBriefContextHash: Schema.Attribute.String;
    applicationCreatedAt: Schema.Attribute.Date;
    applicationType: Schema.Attribute.Enumeration<
      ['web', 'mobile', 'web_mobile', 'api', 'desktop']
    >;
    archivedAt: Schema.Attribute.DateTime;
    archivedByName: Schema.Attribute.String;
    bugs: Schema.Attribute.Relation<'oneToMany', 'api::bug.bug'>;
    businessRules: Schema.Attribute.Text;
    contractNumber: Schema.Attribute.String;
    coreRequirements: Schema.Attribute.JSON;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    currency: Schema.Attribute.String;
    deliveryUnits: Schema.Attribute.Relation<
      'oneToMany',
      'api::delivery-unit.delivery-unit'
    >;
    description: Schema.Attribute.Text;
    environments: Schema.Attribute.JSON;
    functionalities: Schema.Attribute.Relation<
      'oneToMany',
      'api::functionality.functionality'
    >;
    icon: Schema.Attribute.String;
    key: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::project.project'
    > &
      Schema.Attribute.Private;
    logoDataUrl: Schema.Attribute.Text;
    meetingNotes: Schema.Attribute.Relation<
      'oneToMany',
      'api::meeting-note.meeting-note'
    >;
    modules: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-module.project-module'
    >;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    paymentTermsDays: Schema.Attribute.Integer;
    personaRoles: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-persona-role.project-persona-role'
    >;
    projectComments: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-comment.project-comment'
    >;
    projectStartAt: Schema.Attribute.Date;
    proposalNumber: Schema.Attribute.String;
    proposalOwner: Schema.Attribute.String;
    proposals: Schema.Attribute.Relation<
      'oneToMany',
      'api::project-proposal.project-proposal'
    >;
    proposalSentAt: Schema.Attribute.Date;
    proposalType: Schema.Attribute.Enumeration<['phases', 'services', 'mixed']>;
    publicUatSessions: Schema.Attribute.Relation<
      'oneToMany',
      'api::public-uat-session.public-uat-session'
    >;
    publishedAt: Schema.Attribute.DateTime;
    purpose: Schema.Attribute.Text;
    serviceBillingPhases: Schema.Attribute.Text;
    sprints: Schema.Attribute.Relation<'oneToMany', 'api::sprint.sprint'>;
    status: Schema.Attribute.Enumeration<['active', 'paused', 'completed']> &
      Schema.Attribute.DefaultTo<'active'>;
    teamMembers: Schema.Attribute.JSON;
    testCases: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-case.test-case'
    >;
    testCycles: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-cycle.test-cycle'
    >;
    testPlans: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-plan.test-plan'
    >;
    testRuns: Schema.Attribute.Relation<'oneToMany', 'api::test-run.test-run'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    version: Schema.Attribute.String;
  };
}

export interface ApiPublicUatSessionPublicUatSession
  extends Struct.CollectionTypeSchema {
  collectionName: 'public_uat_sessions';
  info: {
    displayName: 'Public UAT Session';
    pluralName: 'public-uat-sessions';
    singularName: 'public-uat-session';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    activatedAt: Schema.Attribute.DateTime;
    allowCommentEditing: Schema.Attribute.Boolean &
      Schema.Attribute.DefaultTo<true>;
    allowEvidenceUpload: Schema.Attribute.Boolean &
      Schema.Attribute.DefaultTo<true>;
    allowResultEditing: Schema.Attribute.Boolean &
      Schema.Attribute.DefaultTo<true>;
    completedAt: Schema.Attribute.DateTime;
    completionLocked: Schema.Attribute.Boolean &
      Schema.Attribute.DefaultTo<false>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    deliveryNotes: Schema.Attribute.Text;
    expiresAt: Schema.Attribute.DateTime;
    externalParticipant: Schema.Attribute.Relation<
      'manyToOne',
      'api::external-participant.external-participant'
    >;
    lastAccessedAt: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::public-uat-session.public-uat-session'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    participantEmailSnapshot: Schema.Attribute.Email;
    participantNameSnapshot: Schema.Attribute.String;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    revokedAt: Schema.Attribute.DateTime;
    status: Schema.Attribute.Enumeration<
      ['draft', 'active', 'completed', 'expired', 'revoked']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'draft'>;
    testRun: Schema.Attribute.Relation<'oneToOne', 'api::test-run.test-run'> &
      Schema.Attribute.Required;
    tokenHash: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiSprintSprint extends Struct.CollectionTypeSchema {
  collectionName: 'sprints';
  info: {
    displayName: 'Sprint';
    pluralName: 'sprints';
    singularName: 'sprint';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    endDate: Schema.Attribute.Date;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::sprint.sprint'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    objective: Schema.Attribute.Text;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    startDate: Schema.Attribute.Date;
    status: Schema.Attribute.Enumeration<
      ['planned', 'in_progress', 'completed']
    > &
      Schema.Attribute.DefaultTo<'planned'>;
    testPlans: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-plan.test-plan'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiStitchWireframeStitchWireframe
  extends Struct.CollectionTypeSchema {
  collectionName: 'stitch_wireframes';
  info: {
    displayName: 'Private Stitch Wireframe';
    pluralName: 'stitch-wireframes';
    singularName: 'stitch-wireframe';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    activeKey: Schema.Attribute.String & Schema.Attribute.Private;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    imageDataUrl: Schema.Attribute.Text & Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::stitch-wireframe.stitch-wireframe'
    > &
      Schema.Attribute.Private;
    metadata: Schema.Attribute.JSON & Schema.Attribute.Private;
    organizationKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    ownerRun: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    projectKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    requestKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    startedAt: Schema.Attribute.DateTime &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    status: Schema.Attribute.Enumeration<
      ['generating', 'completed', 'partial', 'error', 'uncertain']
    > &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiSubscriptionEventSubscriptionEvent
  extends Struct.CollectionTypeSchema {
  collectionName: 'subscription_events';
  info: {
    displayName: 'Subscription Event';
    pluralName: 'subscription-events';
    singularName: 'subscription-event';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    changedBy: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    effectiveAt: Schema.Attribute.DateTime;
    eventType: Schema.Attribute.Enumeration<
      [
        'upgrade_requested',
        'plan_upgraded',
        'plan_renewed',
        'marked_past_due',
        'grace_started',
        'downgraded_to_starter',
        'plan_canceled',
        'manual_adjustment',
      ]
    > &
      Schema.Attribute.Required;
    externalReference: Schema.Attribute.String;
    gracePeriodEndsAt: Schema.Attribute.DateTime;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::subscription-event.subscription-event'
    > &
      Schema.Attribute.Private;
    nextPlan: Schema.Attribute.Enumeration<['starter', 'growth', 'enterprise']>;
    nextPlanStatus: Schema.Attribute.Enumeration<
      ['active', 'past_due', 'canceled']
    >;
    notes: Schema.Attribute.Text;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    paymentMethod: Schema.Attribute.Enumeration<
      ['manual_transfer', 'nequi', 'whatsapp', 'wompi', 'mercadopago', 'other']
    >;
    planExpiresAt: Schema.Attribute.DateTime;
    previousPlan: Schema.Attribute.Enumeration<
      ['starter', 'growth', 'enterprise']
    >;
    previousPlanStatus: Schema.Attribute.Enumeration<
      ['active', 'past_due', 'canceled']
    >;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiSuperadminAuditLogSuperadminAuditLog
  extends Struct.CollectionTypeSchema {
  collectionName: 'superadmin_audit_logs';
  info: {
    displayName: 'Superadmin Audit Log';
    pluralName: 'superadmin-audit-logs';
    singularName: 'superadmin-audit-log';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    action: Schema.Attribute.String & Schema.Attribute.Required;
    actor: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.user'
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    details: Schema.Attribute.JSON;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::superadmin-audit-log.superadmin-audit-log'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    >;
    publishedAt: Schema.Attribute.DateTime;
    targetDocumentId: Schema.Attribute.String;
    targetLabel: Schema.Attribute.String;
    targetType: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestCaseTemplateTestCaseTemplate
  extends Struct.CollectionTypeSchema {
  collectionName: 'test_case_templates';
  info: {
    displayName: 'Test Case Template';
    pluralName: 'test-case-templates';
    singularName: 'test-case-template';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    automationOwner: Schema.Attribute.String;
    automationReference: Schema.Attribute.String;
    automationStatus: Schema.Attribute.Enumeration<
      ['not_automated', 'candidate', 'automated', 'obsolete']
    > &
      Schema.Attribute.DefaultTo<'not_automated'>;
    automationTool: Schema.Attribute.Enumeration<
      ['playwright', 'cypress', 'postman', 'k6', 'webdriverio', 'other']
    >;
    automationType: Schema.Attribute.Enumeration<
      ['ui', 'api', 'integration', 'performance']
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    expectedResult: Schema.Attribute.Text;
    isAutomated: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-case-template.test-case-template'
    > &
      Schema.Attribute.Private;
    module: Schema.Attribute.Relation<
      'manyToOne',
      'api::project-module.project-module'
    > &
      Schema.Attribute.Required;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    preconditions: Schema.Attribute.Text;
    priority: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    > &
      Schema.Attribute.DefaultTo<'medium'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    testSteps: Schema.Attribute.Text;
    testType: Schema.Attribute.Enumeration<
      [
        'integration',
        'functional',
        'sanity',
        'regression',
        'smoke',
        'exploratory',
        'uat',
      ]
    > &
      Schema.Attribute.DefaultTo<'functional'>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestCaseTestCase extends Struct.CollectionTypeSchema {
  collectionName: 'test_cases';
  info: {
    displayName: 'Test Case';
    pluralName: 'test-cases';
    singularName: 'test-case';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    automationOwner: Schema.Attribute.String;
    automationReference: Schema.Attribute.String;
    automationStatus: Schema.Attribute.Enumeration<
      ['not_automated', 'candidate', 'automated', 'obsolete']
    > &
      Schema.Attribute.DefaultTo<'not_automated'>;
    automationTool: Schema.Attribute.Enumeration<
      ['playwright', 'cypress', 'postman', 'k6', 'webdriverio', 'other']
    >;
    automationType: Schema.Attribute.Enumeration<
      ['ui', 'api', 'integration', 'performance']
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    expectedResult: Schema.Attribute.Text;
    functionality: Schema.Attribute.Relation<
      'manyToOne',
      'api::functionality.functionality'
    > &
      Schema.Attribute.Required;
    isAutomated: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    lastAutomationRunAt: Schema.Attribute.DateTime;
    lastAutomationStatus: Schema.Attribute.Enumeration<
      ['passed', 'failed', 'skipped', 'unknown']
    > &
      Schema.Attribute.DefaultTo<'unknown'>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-case.test-case'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    preconditions: Schema.Attribute.Text;
    priority: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    > &
      Schema.Attribute.DefaultTo<'medium'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    sortOrder: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    testSteps: Schema.Attribute.Text;
    testType: Schema.Attribute.Enumeration<
      [
        'integration',
        'functional',
        'sanity',
        'regression',
        'smoke',
        'exploratory',
        'uat',
      ]
    > &
      Schema.Attribute.DefaultTo<'functional'>;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestCycleExecutionTestCycleExecution
  extends Struct.CollectionTypeSchema {
  collectionName: 'test_cycle_executions';
  info: {
    displayName: 'Test Cycle Execution';
    pluralName: 'test-cycle-executions';
    singularName: 'test-cycle-execution';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    assignedTesterEmail: Schema.Attribute.String;
    assignedTesterName: Schema.Attribute.String;
    bug: Schema.Attribute.Relation<'manyToOne', 'api::bug.bug'>;
    bugLink: Schema.Attribute.String;
    bugTitle: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    date: Schema.Attribute.Date;
    evidence: Schema.Attribute.Text;
    evidenceImage: Schema.Attribute.Text;
    executed: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    executionMode: Schema.Attribute.Enumeration<['manual', 'automated']> &
      Schema.Attribute.DefaultTo<'manual'>;
    functionality: Schema.Attribute.Relation<
      'manyToOne',
      'api::functionality.functionality'
    >;
    functionalityName: Schema.Attribute.String;
    linkedBugId: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-cycle-execution.test-cycle-execution'
    > &
      Schema.Attribute.Private;
    moduleName: Schema.Attribute.String;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    result: Schema.Attribute.Enumeration<
      ['passed', 'failed', 'blocked', 'not_executed']
    > &
      Schema.Attribute.DefaultTo<'not_executed'>;
    severity: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    >;
    testCase: Schema.Attribute.Relation<
      'manyToOne',
      'api::test-case.test-case'
    >;
    testCaseTitle: Schema.Attribute.String;
    testCycle: Schema.Attribute.Relation<
      'manyToOne',
      'api::test-cycle.test-cycle'
    > &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestCycleTestCycle extends Struct.CollectionTypeSchema {
  collectionName: 'test_cycles';
  info: {
    displayName: 'Test Cycle';
    pluralName: 'test-cycles';
    singularName: 'test-cycle';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    blocked: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    browser: Schema.Attribute.Enumeration<
      ['chrome', 'firefox', 'edge', 'safari']
    >;
    browserVersion: Schema.Attribute.String;
    buildVersion: Schema.Attribute.String;
    code: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    cycleType: Schema.Attribute.Enumeration<['regression', 'smoke']> &
      Schema.Attribute.Required;
    date: Schema.Attribute.Date & Schema.Attribute.Required;
    deviceType: Schema.Attribute.Enumeration<['desktop', 'mobile', 'tablet']>;
    environment: Schema.Attribute.Enumeration<['test', 'local', 'production']>;
    executions: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-cycle-execution.test-cycle-execution'
    >;
    exitCriteria: Schema.Attribute.JSON;
    failed: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    identifiedRisks: Schema.Attribute.JSON;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-cycle.test-cycle'
    > &
      Schema.Attribute.Private;
    note: Schema.Attribute.Text;
    operatingSystem: Schema.Attribute.Enumeration<
      ['windows', 'macos', 'linux', 'android', 'ios']
    >;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    osVersion: Schema.Attribute.String;
    passed: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    passRate: Schema.Attribute.Decimal & Schema.Attribute.DefaultTo<0>;
    pending: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    resolution: Schema.Attribute.String;
    sprint: Schema.Attribute.Relation<'manyToOne', 'api::sprint.sprint'>;
    status: Schema.Attribute.Enumeration<['completed', 'in_progress']> &
      Schema.Attribute.DefaultTo<'in_progress'>;
    tester: Schema.Attribute.String;
    totalTests: Schema.Attribute.Integer & Schema.Attribute.DefaultTo<0>;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestPlanTestPlan extends Struct.CollectionTypeSchema {
  collectionName: 'test_plans';
  info: {
    displayName: 'Test Plan';
    pluralName: 'test-plans';
    singularName: 'test-plan';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    attendeeIds: Schema.Attribute.JSON;
    attendees: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    date: Schema.Attribute.Date & Schema.Attribute.Required;
    description: Schema.Attribute.Text;
    endTime: Schema.Attribute.String;
    eventType: Schema.Attribute.Enumeration<
      ['test', 'client_meeting', 'demo', 'onboarding', 'follow_up', 'reminder']
    > &
      Schema.Attribute.DefaultTo<'test'>;
    impactModules: Schema.Attribute.JSON;
    jiraId: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-plan.test-plan'
    > &
      Schema.Attribute.Private;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    owner: Schema.Attribute.String;
    ownerId: Schema.Attribute.String;
    priority: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    > &
      Schema.Attribute.DefaultTo<'medium'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    scope: Schema.Attribute.Enumeration<['total', 'partial']> &
      Schema.Attribute.DefaultTo<'total'>;
    sprint: Schema.Attribute.Relation<'manyToOne', 'api::sprint.sprint'>;
    testType: Schema.Attribute.Enumeration<
      [
        'integration',
        'functional',
        'sanity',
        'regression',
        'smoke',
        'exploratory',
        'uat',
      ]
    > &
      Schema.Attribute.DefaultTo<'regression'>;
    time: Schema.Attribute.String;
    timezone: Schema.Attribute.String;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestRunResultTestRunResult
  extends Struct.CollectionTypeSchema {
  collectionName: 'test_run_results';
  info: {
    displayName: 'Test Run Result';
    pluralName: 'test-run-results';
    singularName: 'test-run-result';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    bug: Schema.Attribute.Relation<'manyToOne', 'api::bug.bug'>;
    bugLink: Schema.Attribute.String;
    bugTitle: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    evidenceImage: Schema.Attribute.Text;
    executedAt: Schema.Attribute.DateTime;
    executedByName: Schema.Attribute.String;
    functionality: Schema.Attribute.Relation<
      'manyToOne',
      'api::functionality.functionality'
    >;
    linkedBugId: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-run-result.test-run-result'
    > &
      Schema.Attribute.Private;
    notes: Schema.Attribute.Text;
    orderIndex: Schema.Attribute.Integer;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    result: Schema.Attribute.Enumeration<
      ['passed', 'failed', 'blocked', 'not_executed']
    > &
      Schema.Attribute.DefaultTo<'not_executed'>;
    severity: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    >;
    testCase: Schema.Attribute.Relation<
      'manyToOne',
      'api::test-case.test-case'
    >;
    testRun: Schema.Attribute.Relation<'manyToOne', 'api::test-run.test-run'> &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiTestRunTestRun extends Struct.CollectionTypeSchema {
  collectionName: 'test_runs';
  info: {
    displayName: 'Test Run';
    pluralName: 'test-runs';
    singularName: 'test-run';
  };
  options: {
    draftAndPublish: false;
  };
  attributes: {
    automationImportHistories: Schema.Attribute.Relation<
      'oneToMany',
      'api::automation-import-history.automation-import-history'
    >;
    browser: Schema.Attribute.Enumeration<
      ['chrome', 'firefox', 'edge', 'safari']
    >;
    browserVersion: Schema.Attribute.String;
    buildVersion: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.Text;
    deviceType: Schema.Attribute.Enumeration<['desktop', 'mobile', 'tablet']>;
    environment: Schema.Attribute.Enumeration<['test', 'local', 'production']>;
    executionDate: Schema.Attribute.Date;
    exitCriteria: Schema.Attribute.JSON;
    exploratoryNotebook: Schema.Attribute.JSON;
    identifiedRisks: Schema.Attribute.JSON;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-run.test-run'
    > &
      Schema.Attribute.Private;
    operatingSystem: Schema.Attribute.Enumeration<
      ['windows', 'macos', 'linux', 'android', 'ios']
    >;
    organization: Schema.Attribute.Relation<
      'manyToOne',
      'api::organization.organization'
    > &
      Schema.Attribute.Required;
    osVersion: Schema.Attribute.String;
    priority: Schema.Attribute.Enumeration<
      ['critical', 'high', 'medium', 'low']
    > &
      Schema.Attribute.DefaultTo<'medium'>;
    project: Schema.Attribute.Relation<'manyToOne', 'api::project.project'> &
      Schema.Attribute.Required;
    publicUatSession: Schema.Attribute.Relation<
      'oneToOne',
      'api::public-uat-session.public-uat-session'
    >;
    publishedAt: Schema.Attribute.DateTime;
    resolution: Schema.Attribute.String;
    results: Schema.Attribute.Relation<
      'oneToMany',
      'api::test-run-result.test-run-result'
    >;
    selectedFunctionalities: Schema.Attribute.JSON;
    selectedModules: Schema.Attribute.JSON;
    sprint: Schema.Attribute.Relation<'manyToOne', 'api::sprint.sprint'>;
    status: Schema.Attribute.Enumeration<['draft', 'final']> &
      Schema.Attribute.DefaultTo<'draft'>;
    tester: Schema.Attribute.String;
    testType: Schema.Attribute.Enumeration<
      [
        'integration',
        'functional',
        'sanity',
        'regression',
        'smoke',
        'exploratory',
        'uat',
      ]
    > &
      Schema.Attribute.DefaultTo<'functional'>;
    title: Schema.Attribute.String & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface ApiWireframeSketchWireframeSketch
  extends Struct.CollectionTypeSchema {
  collectionName: 'wireframe_sketches';
  info: {
    displayName: 'Private Wireframe Sketch';
    pluralName: 'wireframe-sketches';
    singularName: 'wireframe-sketch';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    generatedAt: Schema.Attribute.DateTime &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'api::wireframe-sketch.wireframe-sketch'
    > &
      Schema.Attribute.Private;
    organizationKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    projectKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    requestKey: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    spec: Schema.Attribute.JSON &
      Schema.Attribute.Required &
      Schema.Attribute.Private;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginContentReleasesRelease
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_releases';
  info: {
    displayName: 'Release';
    pluralName: 'releases';
    singularName: 'release';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    actions: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release-action'
    >;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    publishedAt: Schema.Attribute.DateTime;
    releasedAt: Schema.Attribute.DateTime;
    scheduledAt: Schema.Attribute.DateTime;
    status: Schema.Attribute.Enumeration<
      ['ready', 'blocked', 'failed', 'done', 'empty']
    > &
      Schema.Attribute.Required;
    timezone: Schema.Attribute.String;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginContentReleasesReleaseAction
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_release_actions';
  info: {
    displayName: 'Release Action';
    pluralName: 'release-actions';
    singularName: 'release-action';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    contentType: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    entryDocumentId: Schema.Attribute.String;
    isEntryValid: Schema.Attribute.Boolean;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::content-releases.release-action'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    release: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::content-releases.release'
    >;
    type: Schema.Attribute.Enumeration<['publish', 'unpublish']> &
      Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginI18NLocale extends Struct.CollectionTypeSchema {
  collectionName: 'i18n_locale';
  info: {
    collectionName: 'locales';
    description: '';
    displayName: 'Locale';
    pluralName: 'locales';
    singularName: 'locale';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    code: Schema.Attribute.String & Schema.Attribute.Unique;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::i18n.locale'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.SetMinMax<
        {
          max: 50;
          min: 1;
        },
        number
      >;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginReviewWorkflowsWorkflow
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_workflows';
  info: {
    description: '';
    displayName: 'Workflow';
    name: 'Workflow';
    pluralName: 'workflows';
    singularName: 'workflow';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    contentTypes: Schema.Attribute.JSON &
      Schema.Attribute.Required &
      Schema.Attribute.DefaultTo<'[]'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    stageRequiredToPublish: Schema.Attribute.Relation<
      'oneToOne',
      'plugin::review-workflows.workflow-stage'
    >;
    stages: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow-stage'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginReviewWorkflowsWorkflowStage
  extends Struct.CollectionTypeSchema {
  collectionName: 'strapi_workflows_stages';
  info: {
    description: '';
    displayName: 'Stages';
    name: 'Workflow Stage';
    pluralName: 'workflow-stages';
    singularName: 'workflow-stage';
  };
  options: {
    draftAndPublish: false;
    version: '1.1.0';
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    color: Schema.Attribute.String & Schema.Attribute.DefaultTo<'#4945FF'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::review-workflows.workflow-stage'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String;
    permissions: Schema.Attribute.Relation<'manyToMany', 'admin::permission'>;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    workflow: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::review-workflows.workflow'
    >;
  };
}

export interface PluginUploadFile extends Struct.CollectionTypeSchema {
  collectionName: 'files';
  info: {
    description: '';
    displayName: 'File';
    pluralName: 'files';
    singularName: 'file';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    alternativeText: Schema.Attribute.Text;
    caption: Schema.Attribute.Text;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    ext: Schema.Attribute.String;
    focalPoint: Schema.Attribute.JSON;
    folder: Schema.Attribute.Relation<'manyToOne', 'plugin::upload.folder'> &
      Schema.Attribute.Private;
    folderPath: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    formats: Schema.Attribute.JSON;
    hash: Schema.Attribute.String & Schema.Attribute.Required;
    height: Schema.Attribute.Integer;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::upload.file'
    > &
      Schema.Attribute.Private;
    mime: Schema.Attribute.String & Schema.Attribute.Required;
    name: Schema.Attribute.String & Schema.Attribute.Required;
    previewUrl: Schema.Attribute.Text;
    provider: Schema.Attribute.String & Schema.Attribute.Required;
    provider_metadata: Schema.Attribute.JSON;
    publishedAt: Schema.Attribute.DateTime;
    related: Schema.Attribute.Relation<'morphToMany'>;
    size: Schema.Attribute.Decimal & Schema.Attribute.Required;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    url: Schema.Attribute.Text & Schema.Attribute.Required;
    width: Schema.Attribute.Integer;
  };
}

export interface PluginUploadFolder extends Struct.CollectionTypeSchema {
  collectionName: 'upload_folders';
  info: {
    displayName: 'Folder';
    pluralName: 'folders';
    singularName: 'folder';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    children: Schema.Attribute.Relation<'oneToMany', 'plugin::upload.folder'>;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    files: Schema.Attribute.Relation<'oneToMany', 'plugin::upload.file'>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::upload.folder'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    parent: Schema.Attribute.Relation<'manyToOne', 'plugin::upload.folder'>;
    path: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 1;
      }>;
    pathId: Schema.Attribute.Integer &
      Schema.Attribute.Required &
      Schema.Attribute.Unique;
    publishedAt: Schema.Attribute.DateTime;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginUsersPermissionsPermission
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_permissions';
  info: {
    description: '';
    displayName: 'Permission';
    name: 'permission';
    pluralName: 'permissions';
    singularName: 'permission';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    action: Schema.Attribute.String & Schema.Attribute.Required;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.permission'
    > &
      Schema.Attribute.Private;
    publishedAt: Schema.Attribute.DateTime;
    role: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.role'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
  };
}

export interface PluginUsersPermissionsRole
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_roles';
  info: {
    description: '';
    displayName: 'Role';
    name: 'role';
    pluralName: 'roles';
    singularName: 'role';
  };
  options: {
    draftAndPublish: false;
  };
  pluginOptions: {
    'content-manager': {
      visible: false;
    };
    'content-type-builder': {
      visible: false;
    };
  };
  attributes: {
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    description: Schema.Attribute.String;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.role'
    > &
      Schema.Attribute.Private;
    name: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 3;
      }>;
    permissions: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.permission'
    >;
    publishedAt: Schema.Attribute.DateTime;
    type: Schema.Attribute.String & Schema.Attribute.Unique;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    users: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.user'
    >;
  };
}

export interface PluginUsersPermissionsUser
  extends Struct.CollectionTypeSchema {
  collectionName: 'up_users';
  info: {
    description: '';
    displayName: 'User';
    name: 'user';
    pluralName: 'users';
    singularName: 'user';
  };
  options: {
    draftAndPublish: false;
    timestamps: true;
  };
  attributes: {
    blocked: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    confirmationToken: Schema.Attribute.String & Schema.Attribute.Private;
    confirmed: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    contactNumber: Schema.Attribute.String;
    createdAt: Schema.Attribute.DateTime;
    createdBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    email: Schema.Attribute.Email &
      Schema.Attribute.Required &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    isSuperAdmin: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    locale: Schema.Attribute.String & Schema.Attribute.Private;
    localizations: Schema.Attribute.Relation<
      'oneToMany',
      'plugin::users-permissions.user'
    > &
      Schema.Attribute.Private;
    password: Schema.Attribute.Password &
      Schema.Attribute.Private &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 6;
      }>;
    provider: Schema.Attribute.String;
    publishedAt: Schema.Attribute.DateTime;
    resetPasswordToken: Schema.Attribute.String & Schema.Attribute.Private;
    role: Schema.Attribute.Relation<
      'manyToOne',
      'plugin::users-permissions.role'
    >;
    updatedAt: Schema.Attribute.DateTime;
    updatedBy: Schema.Attribute.Relation<'oneToOne', 'admin::user'> &
      Schema.Attribute.Private;
    username: Schema.Attribute.String &
      Schema.Attribute.Required &
      Schema.Attribute.Unique &
      Schema.Attribute.SetMinMaxLength<{
        minLength: 3;
      }>;
  };
}

declare module '@strapi/strapi' {
  export module Public {
    export interface ContentTypeSchemas {
      'admin::api-token': AdminApiToken;
      'admin::api-token-permission': AdminApiTokenPermission;
      'admin::permission': AdminPermission;
      'admin::role': AdminRole;
      'admin::session': AdminSession;
      'admin::transfer-token': AdminTransferToken;
      'admin::transfer-token-permission': AdminTransferTokenPermission;
      'admin::user': AdminUser;
      'api::automation-catalog.automation-catalog': ApiAutomationCatalogAutomationCatalog;
      'api::automation-connection.automation-connection': ApiAutomationConnectionAutomationConnection;
      'api::automation-import-history.automation-import-history': ApiAutomationImportHistoryAutomationImportHistory;
      'api::automation-job.automation-job': ApiAutomationJobAutomationJob;
      'api::automation-runner.automation-runner': ApiAutomationRunnerAutomationRunner;
      'api::billing-request.billing-request': ApiBillingRequestBillingRequest;
      'api::bug.bug': ApiBugBug;
      'api::delivery-activity-template.delivery-activity-template': ApiDeliveryActivityTemplateDeliveryActivityTemplate;
      'api::delivery-unit.delivery-unit': ApiDeliveryUnitDeliveryUnit;
      'api::external-participant.external-participant': ApiExternalParticipantExternalParticipant;
      'api::functionality.functionality': ApiFunctionalityFunctionality;
      'api::jira-account.jira-account': ApiJiraAccountJiraAccount;
      'api::jira-connection.jira-connection': ApiJiraConnectionJiraConnection;
      'api::jira-export.jira-export': ApiJiraExportJiraExport;
      'api::jira-oauth-account.jira-oauth-account': ApiJiraOauthAccountJiraOauthAccount;
      'api::jira-oauth-session.jira-oauth-session': ApiJiraOauthSessionJiraOauthSession;
      'api::meeting-note.meeting-note': ApiMeetingNoteMeetingNote;
      'api::observation-source.observation-source': ApiObservationSourceObservationSource;
      'api::observation.observation': ApiObservationObservation;
      'api::organization-invitation.organization-invitation': ApiOrganizationInvitationOrganizationInvitation;
      'api::organization-membership.organization-membership': ApiOrganizationMembershipOrganizationMembership;
      'api::organization-role.organization-role': ApiOrganizationRoleOrganizationRole;
      'api::organization-usage.organization-usage': ApiOrganizationUsageOrganizationUsage;
      'api::organization.organization': ApiOrganizationOrganization;
      'api::personal-note.personal-note': ApiPersonalNotePersonalNote;
      'api::project-canvas.project-canvas': ApiProjectCanvasProjectCanvas;
      'api::project-comment.project-comment': ApiProjectCommentProjectComment;
      'api::project-environment-account.project-environment-account': ApiProjectEnvironmentAccountProjectEnvironmentAccount;
      'api::project-module.project-module': ApiProjectModuleProjectModule;
      'api::project-persona-role.project-persona-role': ApiProjectPersonaRoleProjectPersonaRole;
      'api::project-proposal.project-proposal': ApiProjectProposalProjectProposal;
      'api::project-story-map.project-story-map': ApiProjectStoryMapProjectStoryMap;
      'api::project.project': ApiProjectProject;
      'api::public-uat-session.public-uat-session': ApiPublicUatSessionPublicUatSession;
      'api::sprint.sprint': ApiSprintSprint;
      'api::stitch-wireframe.stitch-wireframe': ApiStitchWireframeStitchWireframe;
      'api::subscription-event.subscription-event': ApiSubscriptionEventSubscriptionEvent;
      'api::superadmin-audit-log.superadmin-audit-log': ApiSuperadminAuditLogSuperadminAuditLog;
      'api::test-case-template.test-case-template': ApiTestCaseTemplateTestCaseTemplate;
      'api::test-case.test-case': ApiTestCaseTestCase;
      'api::test-cycle-execution.test-cycle-execution': ApiTestCycleExecutionTestCycleExecution;
      'api::test-cycle.test-cycle': ApiTestCycleTestCycle;
      'api::test-plan.test-plan': ApiTestPlanTestPlan;
      'api::test-run-result.test-run-result': ApiTestRunResultTestRunResult;
      'api::test-run.test-run': ApiTestRunTestRun;
      'api::wireframe-sketch.wireframe-sketch': ApiWireframeSketchWireframeSketch;
      'plugin::content-releases.release': PluginContentReleasesRelease;
      'plugin::content-releases.release-action': PluginContentReleasesReleaseAction;
      'plugin::i18n.locale': PluginI18NLocale;
      'plugin::review-workflows.workflow': PluginReviewWorkflowsWorkflow;
      'plugin::review-workflows.workflow-stage': PluginReviewWorkflowsWorkflowStage;
      'plugin::upload.file': PluginUploadFile;
      'plugin::upload.folder': PluginUploadFolder;
      'plugin::users-permissions.permission': PluginUsersPermissionsPermission;
      'plugin::users-permissions.role': PluginUsersPermissionsRole;
      'plugin::users-permissions.user': PluginUsersPermissionsUser;
    }
  }
}
