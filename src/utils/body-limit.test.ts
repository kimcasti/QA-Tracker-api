import test from 'node:test';
import assert from 'node:assert/strict';
import middlewareConfig from '../../config/middlewares';
import { JSON_BODY_LIMIT, JSON_BODY_LIMIT_BYTES } from './body-limit';
import { MAX_NOTE_HTML, MAX_RECORDING, MAX_SCREENSHOT } from './observation';

test('the JSON body cap holds the worst valid widget submission', () => {
  // Chars are ASCII-safe worst case of 1 byte each; 64 KB covers reporter fields, JSON overhead
  // and the 16 KB context (which can grow when escaped).
  const margin = 64 * 1024;
  const worst = MAX_NOTE_HTML + Math.max(MAX_SCREENSHOT, MAX_RECORDING) + margin;
  assert.ok(JSON_BODY_LIMIT_BYTES >= worst, `${JSON_BODY_LIMIT_BYTES} < ${worst}`);
});

test('strapi::body uses the shared JSON cap and keeps form/text at 5mb', () => {
  const env: any = Object.assign((_key: string, fallback?: string) => fallback, { int: (_key: string, fallback: number) => fallback, array: (_key: string, fallback: string[]) => fallback });
  const body = (middlewareConfig({ env } as any) as any[]).find(item => item?.name === 'strapi::body');
  assert.equal(body.config.jsonLimit, JSON_BODY_LIMIT);
  assert.equal(JSON_BODY_LIMIT, '10mb');
  assert.equal(body.config.formLimit, '5mb');
  assert.equal(body.config.textLimit, '5mb');
});
