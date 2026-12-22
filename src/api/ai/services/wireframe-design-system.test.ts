import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { buildDesignSystemPrompt, buildSketchComponentPrompt, designSystemLabel, normalizeComponentAnnotation, normalizeDesignSystem, readStoredDesignSystem, type DesignSystem } from './wireframe-design-system';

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

test('versión con punto o espacios finales se limpia; si queda vacía es null', () => {
  assert.equal(normalizeDesignSystem({ library: 'antd', version: '6.6.5.' })!.version, '6.6.5');
  assert.equal(normalizeDesignSystem({ library: 'antd', version: ' 6.6.5.. ' })!.version, '6.6.5');
  assert.equal(normalizeDesignSystem({ library: 'antd', version: '5.x' })!.version, '5.x');
  assert.equal(readStoredDesignSystem({ library: 'antd', version: '6.6.5.' })!.version, '6.6.5');
});

const ANTD: DesignSystem = { library: 'antd', version: null, customLibrary: null };
const CUSTOM_DS: DesignSystem = { library: 'custom', version: null, customLibrary: 'Interna' };

test('normalizeComponentAnnotation: sin librería o valor no string es undefined', () => {
  assert.equal(normalizeComponentAnnotation('Table', null), undefined);
  assert.equal(normalizeComponentAnnotation('Table', undefined), undefined);
  assert.equal(normalizeComponentAnnotation(5, ANTD), undefined);
  assert.equal(normalizeComponentAnnotation(undefined, ANTD), undefined);
});

test('normalizeComponentAnnotation: forma canónica, fuera de lista, máximo de nombres, longitud y repetidos', () => {
  assert.equal(normalizeComponentAnnotation('table', ANTD), 'Table');
  assert.equal(normalizeComponentAnnotation(' input.textarea ', ANTD), 'Input.TextArea');
  assert.equal(normalizeComponentAnnotation('form.item+datepicker', ANTD), 'Form.Item + DatePicker');
  assert.equal(normalizeComponentAnnotation('Table + Inventado', ANTD), undefined);
  assert.equal(normalizeComponentAnnotation('Table + Card + Tag + Badge', ANTD), undefined);
  assert.equal(normalizeComponentAnnotation('Table + Card + Tag', ANTD), 'Table + Card + Tag');
  assert.equal(normalizeComponentAnnotation(' + ', ANTD), undefined);
  assert.equal(normalizeComponentAnnotation('DatePicker.RangePicker + Upload.Dragger + Checkbox.Group', ANTD), undefined);
  assert.equal(normalizeComponentAnnotation('Table + table + Card', ANTD), 'Table + Card');
  assert.equal(normalizeComponentAnnotation('select', { library: 'mui', version: null, customLibrary: null }), 'Select');
  assert.equal(normalizeComponentAnnotation('inputgroup + input', { library: 'chakra', version: null, customLibrary: null }), 'InputGroup + Input');
});

test('normalizeComponentAnnotation: custom valida solo el formato', () => {
  assert.equal(normalizeComponentAnnotation('MiTabla + Filtro', CUSTOM_DS), 'MiTabla + Filtro');
  for (const bad of ['<script>', 'Mi Tabla', 'Mi"Tabla', "Mi'Tabla", '1Tabla', 'A'.repeat(31)]) assert.equal(normalizeComponentAnnotation(bad, CUSTOM_DS), undefined);
  assert.equal(normalizeComponentAnnotation('A'.repeat(20) + ' + ' + 'B'.repeat(20), CUSTOM_DS), undefined);
});

test('buildSketchComponentPrompt: vacío sin librería; con antd lista los componentes; custom usa su línea', () => {
  assert.equal(buildSketchComponentPrompt(null), '');
  assert.equal(buildSketchComponentPrompt(undefined), '');
  const antd = buildSketchComponentPrompt(ANTD);
  assert.match(antd, /^ANOTACIÓN DE COMPONENTES\n/);
  assert.match(antd, /Usa solo nombres de esta lista, escritos igual; cualquier otro se descarta: Button, Divider,[\s\S]*Spin\./);
  assert.match(antd, /"Form\.Item \+ DatePicker"/);
  assert.match(antd, /"component":"Layout\.Sider \+ Menu"/);
  const custom = buildSketchComponentPrompt(CUSTOM_DS);
  assert.match(custom, /Usa solo nombres de componentes que conozcas con certeza de esta librería\./);
  assert.match(custom, /"component":"NombreDelComponente"/);
  assert.doesNotMatch(custom, /esta lista/);
  assert.doesNotMatch(buildDesignSystemPrompt(ANTD), /ANOTACIÓN DE COMPONENTES/);
});

test('normalizeComponentAnnotation: custom admite guiones internos pero no al inicio; antd sigue con su lista', () => {
  assert.equal(normalizeComponentAnnotation('v-data-table', CUSTOM_DS), 'v-data-table');
  assert.equal(normalizeComponentAnnotation('mat-form-field + mat-select', CUSTOM_DS), 'mat-form-field + mat-select');
  for (const bad of ['-tabla', '<script>', 'mat table', 'mat"table', "mat'table"]) assert.equal(normalizeComponentAnnotation(bad, CUSTOM_DS), undefined);
  assert.equal(normalizeComponentAnnotation('v-data-table', ANTD), undefined);
});

test('catálogos: los componentes de la fase 2 pasan la anotación en su librería', () => {
  const lists: Record<string, string[]> = {
    antd: ['Breadcrumb', 'Steps', 'Statistic', 'Pagination', 'Modal', 'Drawer'],
    mui: ['Breadcrumbs', 'Stepper', 'Step', 'StepLabel', 'Pagination', 'TablePagination', 'Dialog', 'Drawer'],
    chakra: ['Breadcrumb', 'Steps', 'Stat', 'Pagination', 'Dialog', 'Drawer'],
  };
  for (const [library, names] of Object.entries(lists)) {
    for (const name of names) assert.equal(normalizeComponentAnnotation(name.toLowerCase(), { library, version: null, customLibrary: null } as DesignSystem), name);
  }
});

test('buildSketchComponentPrompt: nombra los tipos nuevos y el overlay', () => {
  for (const library of ['antd', 'mui', 'chakra', 'custom'] as const) {
    const prompt = buildSketchComponentPrompt({ library, version: null, customLibrary: library === 'custom' ? 'X' : null });
    assert.match(prompt, /tabs, search, alert, breadcrumb, steps y stats añade "component"/);
    assert.match(prompt, /En "overlay" añade también "component"/);
  }
  assert.match(buildSketchComponentPrompt({ library: 'antd', version: null, customLibrary: null }), /"component":"Breadcrumb"[\s\S]*\{"kind":"modal","component":"Modal"\}/);
  assert.match(buildSketchComponentPrompt({ library: 'mui', version: null, customLibrary: null }), /"component":"Breadcrumbs"[\s\S]*"component":"Dialog"/);
});
