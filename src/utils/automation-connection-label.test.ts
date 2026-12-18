import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionLabelFor, publicConnectionLabel, TEAM_CONNECTION_FALLBACK_LABEL } from './automation-connection-label';

test('publicConnectionLabel drops everything before the first separator', () => {
  assert.equal(publicConnectionLabel('LAPTOP-ANA / mi-carpeta'), 'mi-carpeta');
  assert.equal(publicConnectionLabel('A / b / c'), 'b / c');
});

test('publicConnectionLabel falls back without separator or remainder', () => {
  for (const value of ['LAPTOP-ANA', '', 'LAPTOP-ANA / ', 'LAPTOP-ANA /  ', undefined, null, 5]) {
    assert.equal(publicConnectionLabel(value), TEAM_CONNECTION_FALLBACK_LABEL);
  }
  assert.equal(TEAM_CONNECTION_FALLBACK_LABEL, 'Conexión del equipo de trabajo');
});

test('owner keeps the full label and teammates get the sanitized one', () => {
  assert.equal(connectionLabelFor('PC / app', 1, 1), 'PC / app');
  assert.equal(connectionLabelFor('PC / app', 2, 1), 'app');
  assert.equal(connectionLabelFor('PC', 2, 1), TEAM_CONNECTION_FALLBACK_LABEL);
  assert.equal(connectionLabelFor('PC / app', undefined, 1), 'app');
});
