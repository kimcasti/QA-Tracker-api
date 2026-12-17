import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertJiraProjectMembership, assertJiraWritesEnabled, jiraClient, isPdf, jiraCommentDocument, jiraCredentials, jiraDescription, jiraPages, sanitizePdfFilename } from './jira';

const environment = { JIRA_SITE_URL: 'https://example.atlassian.net', JIRA_EMAIL: 'test@example.com', JIRA_API_TOKEN: 'fake-token', JIRA_QA_USER_ID: '2' };

test('Jira writes are blocked by default and require exact explicit enablement', () => {
  for (const value of [undefined, '', 'false', 'TRUE']) {
    assert.throws(() => assertJiraWritesEnabled({ JIRA_ENABLE_WRITES: value }), /deshabilitado/);
  }
  assert.doesNotThrow(() => assertJiraWritesEnabled({ JIRA_ENABLE_WRITES: 'true' }));
});

test('credentials only allow a Jira Cloud origin and support scoped-token gateway', () => {
  for (const site of ['http://example.atlassian.net', 'https://example.atlassian.net.evil.test', 'https://localhost', 'https://user:pass@example.atlassian.net', 'https://example.atlassian.net/path']) {
    assert.throws(() => jiraCredentials({ ...environment, JIRA_SITE_URL: site }));
  }
  assert.equal(jiraCredentials({ ...environment, JIRA_CLOUD_ID: 'cloud-id' })?.apiBase, 'https://api.atlassian.com/ex/jira/cloud-id');
  assert.equal(jiraCredentials({}), null);
});

test('membership role must belong to the project organization', () => {
  const memberships = [
    { isActive: true, organization: { documentId: 'other', status: 'active' }, organizationRole: { code: 'owner' } },
    { isActive: true, organization: { documentId: 'target', status: 'active' }, organizationRole: { code: 'viewer' } },
  ];
  assert.throws(() => assertJiraProjectMembership(memberships, 'target', ['owner', 'qa-lead']));
  assert.doesNotThrow(() => assertJiraProjectMembership(memberships, 'other', ['owner']));
});

test('Jira transport blocks redirects and does not disclose upstream bodies or tokens', async () => {
  const credentials = jiraCredentials(environment)!;
  const client = jiraClient(credentials, (async (_url, options) => {
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ secret: 'private-evidence' }), { status: 403 });
  }) as typeof fetch);
  await assert.rejects(client('/rest/api/3/myself'), error => !String(error).includes('private-evidence') && /permisos/.test(String(error)));
});

test('project discovery follows every page and descriptions remain text', async () => {
  const paths: string[] = [];
  const values = await jiraPages(async resource => {
    paths.push(resource);
    return paths.length === 1 ? { values: [{ id: '1' }], total: 2 } : { values: [{ id: '2' }], isLast: true };
  }, '/rest/api/3/project/search?action=create');
  assert.equal(values.length, 2);
  assert.match(paths[1], /startAt=1/);
  assert.equal(jiraDescription('<button>\nError').content[0].content[0].text, '<button>');
});

const textNodes = (node: any): any[] => node.type === 'text' ? [node] : (node.content || []).flatMap(textNodes);

test('comment ADF: bold first line, bullet groups, bold headings, https links and plain paragraphs', () => {
  const doc = jiraCommentDocument('Exploración Q4\r\n\r\nResultados:\n- uno\n- dos https://qa.example.com/run?id=1.\n-   \nCierre sin formato');
  assert.equal(doc.type, 'doc'); assert.equal(doc.version, 1);
  assert.deepEqual(doc.content.map((n: any) => n.type), ['paragraph', 'paragraph', 'bulletList', 'paragraph', 'paragraph']);
  assert.deepEqual(doc.content[0].content, [{ type: 'text', text: 'Exploración Q4', marks: [{ type: 'strong' }] }]);
  assert.deepEqual(doc.content[1].content[0].marks, [{ type: 'strong' }]);
  assert.equal(doc.content[2].content.length, 2);
  assert.ok(doc.content[2].content.every((item: any) => item.type === 'listItem' && item.content[0].type === 'paragraph'));
  assert.deepEqual(doc.content[2].content[1].content[0].content, [
    { type: 'text', text: 'dos ' },
    { type: 'text', text: 'https://qa.example.com/run?id=1', marks: [{ type: 'link', attrs: { href: 'https://qa.example.com/run?id=1' } }] },
    { type: 'text', text: '.' },
  ]);
  assert.deepEqual(doc.content[3].content, [{ type: 'text', text: '-' }]); // a lone dash is plain text, not an empty item
  assert.deepEqual(doc.content[4].content, [{ type: 'text', text: 'Cierre sin formato' }]);
});

test('comment ADF never emits empty text nodes and keeps HTML or ADF-looking text as data', () => {
  const hostile = '<script>alert(1)</script>\n{"type":"doc","content":[]}\n- <b>x</b>\nhttp://insecure.test javascript:alert(1) https://u:p@evil.test/ https://ok.test';
  const doc = jiraCommentDocument(hostile);
  const nodes = doc.content.flatMap(textNodes);
  assert.ok(nodes.length > 0 && nodes.every(n => typeof n.text === 'string' && n.text.length > 0));
  assert.ok(nodes[0].text === '<script>alert(1)</script>' && nodes.some(n => n.text === '{"type":"doc","content":[]}'));
  const links = nodes.filter(n => n.marks?.some((m: any) => m.type === 'link'));
  assert.deepEqual(links.map(n => n.text), ['https://ok.test']);
  assert.deepEqual(Object.keys(doc.content[0]), ['type', 'content']);
  for (const input of ['x', ' \n- \n- a', 'https://a.test:', ':', '- ']) assert.ok(JSON.stringify(jiraCommentDocument(input)).indexOf('"text":""') < 0);
});

test('PDF detection reads the bytes and file names are sanitized', () => {
  assert.equal(isPdf(Buffer.from('%PDF-1.4')), true);
  for (const bytes of ['', '%PDF', 'x%PDF-1', 'PK\u0003\u0004']) assert.equal(isPdf(Buffer.from(bytes)), false);
  assert.equal(sanitizePdfFilename('Informe Exploración.PDF'), 'Informe Exploración.pdf');
  assert.equal(sanitizePdfFilename('../../etc/passwd'), 'passwd.pdf');
  assert.equal(sanitizePdfFilename('a"b\'c\u0000d\r\n.pdf'), 'abcd.pdf');
  assert.equal(sanitizePdfFilename(''), 'exploracion.pdf');
  assert.equal(sanitizePdfFilename(undefined), 'exploracion.pdf');
  assert.equal(sanitizePdfFilename('.pdf'), 'exploracion.pdf');
  const long = sanitizePdfFilename(`${'á'.repeat(300)}.pdf`);
  assert.ok(Array.from(long).length <= 120 && long.endsWith('.pdf'));
});

test('Jira transport keeps 20 s by default, accepts a longer wait per request and explains 413', async () => {
  const credentials = jiraCredentials(environment)!;
  const timeouts: number[] = [];
  const original = AbortSignal.timeout;
  AbortSignal.timeout = ((ms: number) => { timeouts.push(ms); return original.call(AbortSignal, ms); }) as any;
  try {
    let status = 200;
    const client = jiraClient(credentials, (async (_url, options) => { assert.equal((options as any).timeoutMs, undefined); return new Response('{"private":"x"}', { status }); }) as typeof fetch);
    await client('/rest/api/3/myself');
    await client('/rest/api/3/myself', { timeoutMs: 90000 });
    assert.deepEqual(timeouts, [20000, 90000]);
    status = 413;
    await assert.rejects(client('/rest/api/3/issue/A-1/attachments', { method: 'POST' }), error => error.status === 413 && error.message === 'Jira no acepta un archivo de este tamaño.');
  } finally { AbortSignal.timeout = original; }
});
