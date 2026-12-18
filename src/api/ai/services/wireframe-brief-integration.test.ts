import test from 'node:test';
import assert from 'node:assert/strict';
import createAiService from './ai';
import controller from '../controllers/ai';

test('brief controller accepts project metadata without an approval step',async()=>{
  let payload:any;
  (globalThis as any).strapi={service:()=>({generateProjectWireframeBrief:async(_user:any,value:any)=>{payload=value;return 'brief';}})};
  const ctx:any={state:{user:{id:7}},request:{body:{data:{projectId:'project1',name:'Reserva',confirmedConclusions:['Aprobación'],aiProjectInsights:'Unreviewed'}}}};
  await controller.generateProjectWireframeBrief(ctx);
  assert.equal(payload.input.confirmedConclusions,undefined);
  assert.equal(payload.input.aiProjectInsights,undefined);
  ctx.request.body.data.coreRequirements=[7];
  await assert.rejects(controller.generateProjectWireframeBrief(ctx),/Invalid wireframe/);
});

test('real brief service uses authorized saved About metadata, not client claims, and preserves tenant guards',async t=>{
  const keys=['GEMINI_API_KEY','VITE_GEMINI_API_KEY','GROQ_API_KEY','VITE_GROQ_API_KEY'];
  const old=keys.map(k=>process.env[k]);keys.forEach(k=>delete process.env[k]);process.env.GROQ_API_KEY='synthetic';
  t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
  let role='owner',org='org1',assigned=true,charges=0;
  const project={documentId:'project1',name:'Biblioteca real guardada',description:'Catálogo interno',purpose:'Registrar préstamos',coreRequirements:['Buscar libro'],businessRules:'Solo disponibles',organization:{documentId:'org1'},aiProjectInsights:'Persisted hypothesis: payment provider'};
  (globalThis as any).strapi={
    documents:(uid:string)=>({findMany:async()=>uid.includes('membership')?[{documentId:'m',isActive:true,organization:{documentId:org},organizationRole:{code:role}}]:assigned?[{workspaceProjectDocumentIds:['project1']}]:[],findOne:async()=>project}),
    db:{query:()=>({findOne:async()=>({email:'fixture@example.invalid'})})},
    service:()=>({authorizeAi:async()=>{},consumeAiUsage:async()=>{charges++;}}),
  };
  const prompts:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{prompts.push(JSON.parse(init.body).messages.map((m:any)=>m.content).join('\n'));return new Response(JSON.stringify({choices:[{message:{content:'brief'}}]}));});
  const service=createAiService();
  const input:any={projectId:'project1',input:{name:'Spoofed name',businessRules:'Spoofed rules',confirmedConclusions:['Obsolete'],aiProjectInsights:'Spoofed analysis'}};
  assert.equal(await service.generateProjectWireframeBrief(7,input),'brief');
  assert.match(prompts[0],/FUENTE PRINCIPAL[\s\S]*Biblioteca real guardada[\s\S]*Buscar libro[\s\S]*Solo disponibles/);
  assert.match(prompts[0],/ANÁLISIS DE APOYO[\s\S]*Persisted hypothesis/);
  assert.doesNotMatch(prompts[0],/Spoofed|CONCLUSIONES CONFIRMADAS/);assert.match(prompts[0],/LOFI OBLIGATORIO/);assert.equal(charges,1);
  project.aiProjectInsights='';
  assert.equal(await service.generateProjectWireframeBrief(7,input),'brief');
  assert.match(prompts[1],/No hay análisis previo/);
  assert.equal(charges,2);
  for(const variant of ['viewer','foreign','unassigned']){
    role=variant==='viewer'?'viewer':variant==='unassigned'?'manager':'owner';org=variant==='foreign'?'foreign':'org1';assigned=variant!=='unassigned';
    await assert.rejects(service.generateProjectWireframeBrief(7,input),()=>true,variant);assert.equal(prompts.length,2);assert.equal(charges,2);
  }
});

test('brief service uses the saved applicationType and ignores the one sent by the client',async t=>{
  const keys=['GEMINI_API_KEY','VITE_GEMINI_API_KEY','GROQ_API_KEY','VITE_GROQ_API_KEY'];
  const old=keys.map(k=>process.env[k]);keys.forEach(k=>delete process.env[k]);process.env.GROQ_API_KEY='synthetic';
  t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
  const project:any={documentId:'project1',name:'Biblioteca',coreRequirements:['Buscar libro'],organization:{documentId:'org1'},applicationType:'mobile'};
  (globalThis as any).strapi={
    documents:(uid:string)=>({findMany:async()=>uid.includes('membership')?[{documentId:'m',isActive:true,organization:{documentId:'org1'},organizationRole:{code:'owner'}}]:[{workspaceProjectDocumentIds:['project1']}],findOne:async()=>project}),
    db:{query:()=>({findOne:async()=>({email:'fixture@example.invalid'})})},
    service:()=>({authorizeAi:async()=>{},consumeAiUsage:async()=>{}}),
  };
  const prompts:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{prompts.push(JSON.parse(init.body).messages.map((m:any)=>m.content).join('\n'));return new Response(JSON.stringify({choices:[{message:{content:'brief'}}]}));});
  const service=createAiService();
  await service.generateProjectWireframeBrief(7,{projectId:'project1',input:{name:'x',applicationType:'desktop'} as any});
  assert.match(prompts[0],/TIPO DE APLICACIÓN: Aplicación móvil\./);
  assert.doesNotMatch(prompts[0],/Aplicación de escritorio/);
  delete project.applicationType;
  await service.generateProjectWireframeBrief(7,{projectId:'project1',input:{name:'x',applicationType:'desktop'} as any});
  assert.match(prompts[1],/TIPO DE APLICACIÓN: no definido/);
});

test('project analysis prompt includes the application type line and rule',async t=>{
  const keys=['GEMINI_API_KEY','VITE_GEMINI_API_KEY','GROQ_API_KEY','VITE_GROQ_API_KEY'];
  const old=keys.map(k=>process.env[k]);keys.forEach(k=>delete process.env[k]);process.env.GROQ_API_KEY='synthetic';
  t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
  (globalThis as any).strapi={
    db:{query:()=>({findOne:async()=>({email:'fixture@example.invalid'})})},
    service:()=>({authorizeAi:async()=>{},consumeAiUsage:async()=>{}}),
  };
  const prompts:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{prompts.push(JSON.parse(init.body).messages.map((m:any)=>m.content).join('\n'));return new Response(JSON.stringify({choices:[{message:{content:'analisis'}}]}));});
  const service=createAiService();
  await service.analyzeProject(7,{projectId:'project1',input:{name:'Reserva',description:'Desc',applicationType:'api'}});
  await service.analyzeProject(7,{projectId:'project1',input:{name:'Reserva',description:'Desc'}});
  assert.match(prompts[0],/Descripcion general: Desc\nTipo de aplicación: API o servicio sin interfaz propia\n/);
  assert.match(prompts[1],/Tipo de aplicación: No definido\n/);
  assert.match(prompts[0],/Ten en cuenta el tipo de aplicación al valorar riesgos/);
});



test('brief service añade la librería guardada en el proyecto y sin ella el prompt no la menciona',async t=>{
  const keys=['GEMINI_API_KEY','VITE_GEMINI_API_KEY','GROQ_API_KEY','VITE_GROQ_API_KEY'];
  const old=keys.map(k=>process.env[k]);keys.forEach(k=>delete process.env[k]);process.env.GROQ_API_KEY='synthetic';
  t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
  const project:any={documentId:'project1',name:'Biblioteca',coreRequirements:['Buscar libro'],organization:{documentId:'org1'},designSystem:{library:'mui',version:'6',customLibrary:null}};
  (globalThis as any).strapi={
    documents:(uid:string)=>({findMany:async()=>uid.includes('membership')?[{documentId:'m',isActive:true,organization:{documentId:'org1'},organizationRole:{code:'owner'}}]:[{workspaceProjectDocumentIds:['project1']}],findOne:async()=>project}),
    db:{query:()=>({findOne:async()=>({email:'fixture@example.invalid'})})},
    service:()=>({authorizeAi:async()=>{},consumeAiUsage:async()=>{}}),
  };
  const prompts:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{prompts.push(JSON.parse(init.body).messages.map((m:any)=>m.content).join('\n'));return new Response(JSON.stringify({choices:[{message:{content:'brief'}}]}));});
  const service=createAiService();
  const input:any={projectId:'project1',input:{name:'x'}};
  await service.generateProjectWireframeBrief(7,input);
  assert.match(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA[\s\S]*Material UI/);
  project.designSystem={library:'bootstrap'};
  await service.generateProjectWireframeBrief(7,input);
  assert.doesNotMatch(prompts[1],/SISTEMA DE DISEÑO DE REFERENCIA/);
  delete project.designSystem;
  await service.generateProjectWireframeBrief(7,input);
  assert.equal(prompts[2],prompts[1]);
});
