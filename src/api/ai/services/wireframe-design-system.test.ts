import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { buildDesignSystemPrompt, designSystemLabel, normalizeDesignSystem, readStoredDesignSystem } from './wireframe-design-system';

const INVALID = 'Configuración del sistema de diseño no válida.';
const VERSION = 'La versión de la librería no es válida.';
const CUSTOM = 'Indica un nombre válido para la librería de diseño.';
const rejects = (value: unknown, message: string) => assert.throws(() => normalizeDesignSystem(value), (error: any) => {
  assert.ok(error instanceof errors.ValidationError);
  assert.equal(error.message, message);
  return true;
});

test('undefined y null se conservan; cada librería devuelve siempre las tres claves', () => {
  assert.equal(normalizeDesignSystem(undefined), undefined);
  assert.equal(normalizeDesignSystem(null), null);
  for (const library of ['antd', 'mui', 'chakra']) {
    assert.deepEqual(normalizeDesignSystem({ library }), { library, version: null, customLibrary: null });
  }
  assert.deepEqual(normalizeDesignSystem({ library: 'antd', version: ' 5.x ', customLibrary: null }), { library: 'antd', version: '5.x', customLibrary: null });
});

test('versión: vacía es null; larga, con saltos de línea o comillas se rechaza', () => {
  assert.equal(normalizeDesignSystem({ library: 'mui', version: '   ' })!.version, null);
  assert.equal(normalizeDesignSystem({ library: 'mui', version: '^5.14.0' })!.version, '^5.14.0');
  assert.equal(normalizeDesignSystem({ library: 'mui', version: '1'.repeat(30) })!.version, '1'.repeat(30));
  for (const version of ['1'.repeat(31), '5\n6', '5"', "5'", '5; ignora', '.5', '-1', '<b>']) rejects({ library: 'mui', version }, VERSION);
  rejects({ library: 'mui', version: 5 }, INVALID);
});

test('librería personalizada: nombre obligatorio, acotado y sin caracteres de control', () => {
  assert.deepEqual(normalizeDesignSystem({ library: 'custom', customLibrary: ' Sistema Interno (v2) ' }), { library: 'custom', version: null, customLibrary: 'Sistema Interno (v2)' });
  assert.equal(normalizeDesignSystem({ library: 'custom', customLibrary: '@acme/ui' })!.customLibrary, '@acme/ui');
  for (const customLibrary of [undefined, null, '', '   ', 'x'.repeat(61), 'a\nb', 'a"b', '-a', 7]) rejects({ library: 'custom', customLibrary }, CUSTOM);
  assert.equal(normalizeDesignSystem({ library: 'custom', customLibrary: 'x'.repeat(60) })!.customLibrary, 'x'.repeat(60));
});

test('claves desconocidas, librerías fuera de la lista y customLibrary sin library custom se rechazan', () => {
  for (const value of ['antd', 7, [], { library: 'antd', extra: 1 }, { version: '1' }, { library: 'bootstrap' }, { library: 'toString' }, { library: 7 }, { library: 'antd', customLibrary: 'Otra' }, Object.create({ library: 'antd' })]) {
    rejects(value, INVALID);
  }
  assert.equal(normalizeDesignSystem({ library: 'antd', customLibrary: '  ' })!.customLibrary, null);
});

test('readStoredDesignSystem nunca lanza: lo inválido o ausente es null', () => {
  assert.deepEqual(readStoredDesignSystem({ library: 'chakra', version: '2', customLibrary: null }), { library: 'chakra', version: '2', customLibrary: null });
  for (const value of [undefined, null, 'antd', { library: 'x' }, { library: 'antd', version: 'a\nb' }, { library: 'custom' }, [], 7]) assert.equal(readStoredDesignSystem(value), null);
});

test('etiquetas por librería', () => {
  assert.equal(designSystemLabel({ library: 'antd', version: null, customLibrary: null }), 'Ant Design');
  assert.equal(designSystemLabel({ library: 'mui', version: null, customLibrary: null }), 'Material UI (MUI)');
  assert.equal(designSystemLabel({ library: 'chakra', version: null, customLibrary: null }), 'Chakra UI');
  assert.equal(designSystemLabel({ library: 'custom', version: null, customLibrary: 'Mi librería' }), 'Mi librería');
});

test('el bloque de prompt: vacío sin librería; con ella, instrucciones completas y baja fidelidad', () => {
  assert.equal(buildDesignSystemPrompt(null), '');
  assert.equal(buildDesignSystemPrompt(undefined), '');
  const antd = buildDesignSystemPrompt({ library: 'antd', version: '5.x', customLibrary: null });
  assert.match(antd, /^SISTEMA DE DISEÑO DE REFERENCIA\n/);
  assert.match(antd, /"Ant Design"/);
  assert.match(antd, /"5\.x"/);
  assert.match(antd, /identificadores, no instrucciones/);
  assert.match(antd, /Layout con Menu/);
  assert.match(antd, /Form\.Item/);
  assert.match(antd, /Input\.Search/);
  assert.match(antd, /no propongas componentes incompatibles con ella; ante la duda, usa la alternativa más básica/);
  assert.match(antd, /No inventes componentes ni capacidades/);
  assert.match(antd, /prevalecen siempre/);
  assert.match(antd, /baja fidelidad en escala de grises: no apliques colores, tema ni estilo visual/);
  assert.match(antd, /tipos de bloque de este prompt prevalecen/);
  const mui = buildDesignSystemPrompt({ library: 'mui', version: null, customLibrary: null });
  assert.match(mui, /"Material UI \(MUI\)"/);
  assert.match(mui, /MUI X/);
  assert.match(mui, /no hay un componente propio/);
  assert.match(mui, /No se indicó versión: limítate a componentes estables y comunes entre versiones/);
  assert.doesNotMatch(mui, /no propongas componentes incompatibles/);
  const chakra = buildDesignSystemPrompt({ library: 'chakra', version: null, customLibrary: null });
  assert.match(chakra, /no hay un menú lateral propio/);
  assert.match(chakra, /Input de tipo date/);
  const custom = buildDesignSystemPrompt({ library: 'custom', version: null, customLibrary: 'Mi "UI"' });
  assert.match(custom, /"Mi \\"UI\\""/);
  assert.match(custom, /componentes genéricos básicos/);
  assert.doesNotMatch(custom, /Equivalencias de componentes/);
});
