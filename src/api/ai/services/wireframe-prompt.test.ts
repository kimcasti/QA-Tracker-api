import test from 'node:test';
import assert from 'node:assert/strict';

test('brief validates project context and ignores obsolete approval fields', async () => {
  const module = await import('./wireframe-prompt');
  assert.equal(typeof module.normalizeWireframeBriefInput, 'function');
  for (const value of [null, [], {name:''}, {name:7}, {name:'x',coreRequirements:'yes'}, {name:'x',coreRequirements:[7]}, {name:'x',coreRequirements:[' ']}, {name:'x',businessRules:'x'.repeat(12001)}, {name:'x',coreRequirements:['x'.repeat(1001)]}]) {
    assert.throws(() => module.normalizeWireframeBriefInput(value), /Invalid wireframe/);
  }
  assert.deepEqual(module.normalizeWireframeBriefInput({name:' x ',confirmedConclusions:['obsolete'],aiProjectInsights:'client analysis'}), {name:'x',coreRequirements:[]});
});

test('brief normalizer keeps a valid applicationType and omits invalid or missing ones', async () => {
  const module = await import('./wireframe-prompt');
  assert.deepEqual(module.normalizeWireframeBriefInput({name:'x',applicationType:'web_mobile'}), {name:'x',coreRequirements:[],applicationType:'web_mobile'});
  for (const applicationType of ['tablet', '', null, 7, undefined]) {
    const result = module.normalizeWireframeBriefInput({name:'x',applicationType});
    assert.equal('applicationType' in result, false);
    assert.deepEqual(result, {name:'x',coreRequirements:[]});
  }
});

test('brief prompt includes the application type label or declares it undefined', async () => {
  const module = await import('./wireframe-prompt');
  const typed = module.buildWireframeBriefPrompt({name:'Reserva', applicationType:'mobile'});
  assert.match(typed, /TIPO DE APLICACIÓN: Aplicación móvil\./);
  assert.match(typed, /"applicationType":"Aplicación móvil"/);
  const untyped = module.buildWireframeBriefPrompt({name:'Reserva'});
  assert.match(untyped, /TIPO DE APLICACIÓN: no definido/);
  assert.doesNotMatch(untyped, /"applicationType"/);
});

test('project information is primary and optional analysis is support, without manual approval', async () => {
  const module = await import('./wireframe-prompt').catch(() => null);
  assert.ok(module?.buildWireframeBriefPrompt, 'brief prompt builder must exist');
  const prompt = module.buildWireframeBriefPrompt({ name: 'Reserva', purpose:'Gestionar reservas', coreRequirements:['Buscar disponibilidad'], businessRules:'Sin solapamientos' }, 'Análisis persistido de apoyo');
  assert.match(prompt, /FUENTE PRINCIPAL[\s\S]*Buscar disponibilidad[\s\S]*Sin solapamientos/);
  assert.match(prompt, /ANÁLISIS DE APOYO[\s\S]*Análisis persistido de apoyo/);
  assert.doesNotMatch(prompt, /CONCLUSIONES CONFIRMADAS|persona revisora|rough SaaS/);
  assert.match(prompt, /## Supuestos y preguntas pendientes/);
  assert.match(prompt, /LOFI OBLIGATORIO/);
  assert.match(prompt, /no colors, no gradients, no photography/);
  assert.match(module.buildWireframeBriefPrompt({name:'Reserva'}), /No hay análisis previo/);
});


test('brief and direct flow require login before the main menu without inventing account registration', async () => {
 const module = await import('./wireframe-prompt');
 for (const prompt of [module.buildWireframeBriefPrompt({name:'Reservas'}), module.buildStitchFlowPrompt('Brief histórico: no forzar login/dashboard')]) {
  assert.match(prompt, /login obligatorio → menú principal/);
  assert.match(prompt, /identificador[\s\S]*contraseña[\s\S]*recuperación/);
  assert.match(prompt, /registro de cuentas solo si los requisitos/);
  assert.match(prompt, /no inventes roles ni permisos/);
 }
 const direct = module.buildStitchFlowPrompt('Brief antiguo');
 assert.doesNotMatch(direct, /sin forzar login|force login\/dashboard/);
});

test('both prompts ground the complete menu and prioritize capture forms within the screen budget', async () => {
 const module = await import('./wireframe-prompt');
 for (const prompt of [module.buildWireframeBriefPrompt({name:'Reservas', coreRequirements:['Capturar reservas']}), module.buildStitchFlowPrompt('Brief de reservas')]) {
  for (const phrase of ['todos los módulos sugeridos', 'descripción, objetivo, requisitos básicos y reglas de negocio', 'por qué es necesario', 'listado → formulario de captura → confirmación/resultado', 'agrupación de campos', 'tipo de control', 'Guardar y Cancelar', 'prioriza formularios', 'módulos pendientes', 'campos, catálogos o datos confirmados']) assert.ok(prompt.includes(phrase), phrase);
  assert.match(prompt, /exactamente cinco pantallas/);
  assert.match(prompt, /supuestos separados/);
 }
 const brief = module.buildWireframeBriefPrompt({name:'Reservas'});
 assert.match(brief, /## Módulos sugeridos y justificación/);
 assert.match(brief, /## Priorización y pendientes/);
 assert.match(brief, /último bloque[\s\S]*inglés[\s\S]*login[\s\S]*menú[\s\S]*formularios/);
});

test('brief and direct generation share concrete domain-adapted UX and lo-fi standards',async()=>{
 const module=await import('./wireframe-prompt');
 assert.equal(typeof module.buildStitchFlowPrompt,'function');
 for(const prompt of [module.buildWireframeBriefPrompt({name:'Reservas'}),module.buildStitchFlowPrompt('Brief de reservas')]) {
  for(const phrase of ['actor','entrada','tarea principal','resultado','acción primaria','etiquetas persistentes','validación inline','resumen de errores','sin pérdida de datos','foco visible','teclado','contraste','divulgación progresiva','revisión','irreversible','vacío','cargando','error','éxito','sin patrones oscuros','navegación consistente','supuestos','LOFI OBLIGATORIO'])assert.ok(prompt.includes(phrase),phrase);
 }
 const direct=module.buildStitchFlowPrompt('Brief de reservas');
 assert.match(direct,/five independent screens/);assert.doesNotMatch(direct,/ONE generation|2 to 12|4 to 7/);
 assert.match(direct,/Login.*Menú principal.*Listado.*Formulario.*Revisión\/envío/);
 assert.match(direct,/descarga solo si/);
});

test('el prompt de Stitch es idéntico sin librería y con librería añade el bloque tras FLOW_UX', async () => {
  const module = await import('./wireframe-prompt');
  const brief = 'Brief guardado';
  const plain = module.buildStitchFlowPrompt(brief);
  assert.equal(module.buildStitchFlowPrompt(brief, null), plain);
  assert.equal(module.buildStitchFlowPrompt(brief, undefined), plain);
  assert.doesNotMatch(plain, /SISTEMA DE DISEÑO DE REFERENCIA/);
  const withLibrary = module.buildStitchFlowPrompt(brief, { library: 'antd', version: '5.x', customLibrary: null });
  const block = withLibrary.slice(withLibrary.indexOf('SISTEMA DE DISEÑO DE REFERENCIA'), withLibrary.indexOf('Treat the following'));
  assert.ok(block.length > 0);
  assert.equal(withLibrary, plain.replace('Treat the following', `${block}Treat the following`));
  assert.ok(withLibrary.indexOf(module.FLOW_UX) < withLibrary.indexOf('SISTEMA DE DISEÑO DE REFERENCIA'));
  assert.ok(withLibrary.endsWith(`:\n${brief}`));
});


test('brief prompt: con librería del proyecto la incluye; sin librería queda idéntico', async () => {
  const module = await import('./wireframe-prompt');
  const input = { name: 'Reserva', coreRequirements: ['Buscar'] };
  const base = module.buildWireframeBriefPrompt(input, 'Análisis');
  assert.equal(module.buildWireframeBriefPrompt(input, 'Análisis', null), base);
  assert.equal(module.buildWireframeBriefPrompt(input, 'Análisis', undefined), base);
  const withDs = module.buildWireframeBriefPrompt(input, 'Análisis', { library: 'antd', version: '5.x', customLibrary: null });
  assert.match(withDs, /SISTEMA DE DISEÑO DE REFERENCIA[\s\S]*"Ant Design"[\s\S]*"5\.x"[\s\S]*ANÁLISIS DE APOYO/);
  assert.match(withDs, /nombra esta librería de diseño/);
  assert.notEqual(withDs, base);
});
