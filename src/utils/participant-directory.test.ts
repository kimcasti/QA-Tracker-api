import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDirectoryMembers } from './participant-directory';

const membership = (id: number, username: string, role = 'QA') => ({
  user: { id, username, email: `${username.replace(/\s+/g, '.')}@example.test` },
  organizationRole: { name: role },
});
const external = (documentId: string, name: string) => ({ documentId, name, email: null, role: 'Cliente' });

test('member and external with the same name keep only the account member', () => {
  const result = mergeDirectoryMembers([membership(1, 'Luis Lira')], [external('e1', 'Luis Lira')]);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, '1');
  assert.equal(result[0].isExternal, undefined);
});

test('two externals with the same name collapse into the first one', () => {
  const result = mergeDirectoryMembers([], [external('e1', 'Ana'), external('e2', 'Ana')]);
  assert.deepEqual(result.map(item => item.id), ['external:e1']);
});

test('names differing in case or surrounding spaces are treated as equal', () => {
  const result = mergeDirectoryMembers([membership(1, 'Luis Lira')], [external('e1', '  luis lira '), external('e2', 'MARIA'), external('e3', 'maria ')]);
  assert.deepEqual(result.map(item => item.id).sort(), ['1', 'external:e2']);
});

test('externals with different names are preserved', () => {
  const result = mergeDirectoryMembers([membership(1, 'Luis Lira')], [external('e1', 'Ana'), external('e2', 'Beto')]);
  assert.equal(result.length, 3);
  assert.equal(result.filter(item => item.isExternal).length, 2);
});

test('same person with two memberships appears once', () => {
  const result = mergeDirectoryMembers(
    [{ ...membership(1, 'Luis Lira'), organizationRole: undefined }, membership(1, 'Luis Lira', 'Admin')],
    [],
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].title, 'Admin');
});
