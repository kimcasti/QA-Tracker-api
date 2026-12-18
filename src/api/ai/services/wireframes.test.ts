import test from 'node:test';
import assert from 'node:assert/strict';
import { errors } from '@strapi/utils';
import { createTenantAccessPolicy } from '../../../policies/tenant-access';
const requestId = '00000000-0000-4000-8000-000000000001';
function fixture() {
  const f = { role: 'owner', organization: 'org1', assigned: true, writes: 0, outbound: 0, charges: 0, failCreate: false, rows: [] as any[], jobs: [] as (() => Promise<void>)[], project: {id:1,documentId:'project1',name:'Reservas',aiWireframeBrief:'Una reserva con aprobación',organization:{id:2,documentId:'org1'}} };
  const authorize = createTenantAccessPolicy({
    getUserMemberships: async () => [{organization:{documentId:f.organization},organizationRole:{code:f.role}}],
    getAllowedOrganizationDocumentIds: () => [f.organization], getAllowedAccessRoleCodes: () => [f.role],
    getUserMembershipAccessError: async () => 'denied',
    getUserProjectAccessScope: async () => ({ restrictedOrganizationDocumentIds:['org1'],unrestrictedOrganizationDocumentIds:[],allowedProjectDocumentIds:f.assigned?['project1']:[] }),
    getOrganizationDocumentIdFromEntity: async () => 'org1', getProjectDocumentIdFromEntity: async () => 'project1',
    getOrganizationDocumentIdFromPayload: async () => null, getProjectDocumentIdFromPayload: async () => null,
  } as any);
  const match = (row, where) => Object.entries(where || {}).every(([k,v]) => v===null ? row[k]==null : row[k] === v);
  const repository = {
    findMany: async ({where}) => structuredClone(f.rows.filter(row=>match(row,where))),
    findOne: async ({where}) => structuredClone(f.rows.find(row=>match(row,where)) || null),
    create: async ({data}) => {f.writes++;if(f.failCreate)throw Error('save failed');if(data.activeKey && f.rows.some(row=>row.activeKey===data.activeKey))throw Error('unique active claim');if(f.rows.some(row=>row.requestKey===data.requestKey&&row.projectKey===data.projectKey&&row.organizationKey===data.organizationKey))throw Error('unique request');const row={id:f.rows.length+1,...structuredClone(data)};f.rows.push(row);return structuredClone(row);},
    update: async ({where,data}) => {f.writes++;const row=f.rows.find(row=>match(row,where));Object.assign(row,structuredClone(data));return structuredClone(row);},
  };
  let tail=Promise.resolve();
  const transaction=async(callback:any)=>{const previous=tail;let release!:()=>void;tail=new Promise<void>(resolve=>{release=resolve;});await previous;const snapshot=structuredClone(f.rows);try{return await callback({});}catch(error){f.rows.splice(0,f.rows.length,...snapshot);throw error;}finally{release();}};
  Object.assign(repository,{updateMany:async({where,data}:any)=>{const rows=f.rows.filter(row=>match(row,where));for(const row of rows){f.writes++;Object.assign(row,structuredClone(data));}return {count:rows.length};}});
  const strapi:any = {documents:()=>({findOne:async()=>structuredClone(f.project)}),db:{query:()=>repository,transaction},service:()=>({authorizeAi:async()=>true,consumeAiUsage:async()=>{f.charges++;}})};
  return {f,strapi,authorize,options:{strapi,authorize,configured:()=>true,schedule:(job)=>{f.jobs.push(job);},provider:()=>({generate:async(input:any)=>{f.outbound++;await input.onProject('projects/123');const screens=['Login','Menú principal','Listado','Formulario','Revisión/envío'].map((title,i)=>({screenName:`projects/123/screens/s${i+1}`,title,imageDataUrl:png}));for(const screen of screens)await input.onScreen(screen);return {projectName:'projects/123',screens};}})}};
}
const png='data:image/png;base64,iVBORw0KGgo=';
const revisionId='00000000-0000-4000-8000-000000000002';
const revisionInput={projectId:'project1',confirmedExternalSend:true,requestId:revisionId,operation:'revision',sourceVersionId:requestId};
function seedSource(f:any,status='completed') {
 const row={id:1,requestKey:requestId,projectKey:'project1',organizationKey:'org1',ownerRun:'previous-process',activeKey:status==='completed'?null:'org1:project1',status,startedAt:'2026-01-01T00:00:00.000Z',metadata:{projectName:'projects/old',screens:[{screenName:'projects/old/screens/a',title:'Anterior',imageDataUrl:png}]}};
 f.rows.push(row);return structuredClone(row);
}
test('intentional revision saves current authorized requirements privately, preserves source and generates once without the old brief',async()=>{
 const create=await implementation();const {f,options}=fixture();const old=seedSource(f);
 Object.assign(f.project,{description:'Descripción actual',purpose:'Objetivo actual',coreRequirements:[' Capturar reserva '],businessRules:'Validar cupos',aiWireframeBrief:''});
 let prompt='';const provider=options.provider;options.provider=()=>({generate:async(input:any)=>{prompt=input.prompt;return provider().generate(input);}});
 const service=create(options);const first=await service.generate(7,revisionInput);
 assert.equal(first.status,'generating');assert.equal(f.jobs.length,1);assert.equal(f.rows.length,2);
 assert.equal(f.rows[0].status,old.status);assert.deepEqual(f.rows[0].metadata.screens,old.metadata.screens);
 assert.equal(f.rows[0].metadata.supersededBy,revisionId);assert.equal(f.rows[1].metadata.revisionOf,requestId);
 assert.deepEqual(f.rows[1].metadata.inputSnapshot,{name:'Reservas',description:'Descripción actual',purpose:'Objetivo actual',coreRequirements:['Capturar reserva'],businessRules:'Validar cupos'});
 assert.doesNotMatch(JSON.stringify(first),/inputSnapshot|revisionOf|metadata/);
 await f.jobs.shift()!();assert.match(prompt,/Descripción actual/);assert.match(prompt,/five independent screens/);
 assert.equal(f.outbound,1);assert.equal(f.charges,1);assert.equal(f.rows[0].status,'completed');assert.equal(f.rows[1].status,'completed');assert.equal(f.project.aiWireframeBrief,'');
});

test('revision normalizes nullable persisted optional fields exactly like the existing brief path',async()=>{
 const create=await implementation();const {f,options}=fixture();seedSource(f);
 Object.assign(f.project,{description:null,purpose:null,coreRequirements:null,businessRules:null});
 await create(options).generate(7,revisionInput);
 assert.deepEqual(f.rows[1].metadata.inputSnapshot,{name:'Reservas',coreRequirements:[]});
});

test('SQL JSON key ordering does not turn verified revision snapshots or checkpoints into failures',async()=>{
 const create=await implementation();const {f,options,strapi}=fixture();seedSource(f);const repo=strapi.db.query();const find=repo.findOne;
 const reorder=(value:any):any=>Array.isArray(value)?value.map(reorder):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,reorder(value[key])])):value;
 repo.findOne=async(args:any)=>reorder(await find(args));
 await create(options).generate(7,revisionInput);await f.jobs.shift()!();
 assert.equal(f.rows[1].status,'completed');assert.equal(f.outbound,1);assert.equal(f.charges,1);
});

test('supersession fences every old callback and accounting while preserving terminal partial artifacts and original claim',async()=>{
 const create=await implementation();const {f,options}=fixture();let callbacks:any;
 options.provider=()=>({generate:async(input:any)=>{f.outbound++;callbacks=input;await input.onProject('projects/123');await input.onScreen({screenName:'projects/123/screens/a',title:'Parcial',imageDataUrl:png});throw Error('offline partial');}}) as any;
 const service=create(options);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
 const original=structuredClone(f.rows[0]);assert.equal(original.status,'partial');
 await service.generate(7,revisionInput);const snapshot=structuredClone(f.rows);
 assert.equal(f.rows[0].metadata.archivedClaim.activeKey,original.activeKey);assert.equal(f.rows[0].ownerRun,original.ownerRun);
 assert.notEqual(f.rows[0].activeKey,original.activeKey);assert.equal(f.rows[0].status,'partial');
 await assert.rejects(callbacks.onScreen({screenName:'projects/123/screens/late',title:'Late',imageDataUrl:png}),/authority|claim|fenc/i);
 await assert.rejects(callbacks.onProject('projects/late'),/authority|claim|fenc/i);
 assert.deepEqual(f.rows,snapshot);assert.equal(f.charges,0);assert.equal(f.outbound,1);
});
test('a queued obsolete worker cannot enter provider after losing durable authority',async()=>{
 const create=await implementation();const {f,options}=fixture();const service=create(options);
 await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});
 f.rows[0].activeKey='archived:external-fence';const snapshot=structuredClone(f.rows);
 await f.jobs.shift()!();assert.equal(f.outbound,0);assert.equal(f.charges,0);assert.deepEqual(f.rows,snapshot);
});

test('ordinary generation also CAS-serializes the previous terminal source so it cannot race revision latest-source validation',async()=>{
 const create=await implementation();const {f,options}=fixture();const old=seedSource(f);
 await create(options).generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:revisionId});
 assert.notEqual(f.rows[0].activeKey,old.activeKey);assert.equal(f.rows[0].metadata.followedBy,revisionId);
 assert.equal(f.rows[0].status,old.status);assert.equal(f.jobs.length,1);
});

test('one click durably saves pending before outbound; double clicks replay and one job completes one coherent screen set', async()=>{
  const create=await implementation();const {f,options}=fixture();const service=create(options);
  assert.equal(typeof service.generate,'function');
  const [first,replay]=await Promise.all([service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId}),service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId})]);
  assert.deepEqual(first,replay);assert.equal(first.status,'generating');assert.equal(f.rows.length,1);assert.equal(f.jobs.length,1);assert.equal(f.outbound,0);
  await f.jobs.shift()!();
  const result=await service.list(7,'project1');
  assert.equal(result.versions[0].status,'completed');assert.equal(result.versions[0].screens.length,5);
  assert.equal(result.versions[0].screens[0].imageDataUrl,png);assert.equal(result.versions[0].stitchUrl,'https://stitch.withgoogle.com/projects/123');
  assert.equal(f.outbound,1);assert.equal(f.charges,1);
  const completed=await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});assert.equal(completed.status,'completed');assert.equal(f.jobs.length,0);
});
test('uncertain accounting retains the durable claim and artifact without replaying generation or charging again',async()=>{
  const create=await implementation();const {f,options,strapi}=fixture();const service=create(options);
  let failCharge!:(error:Error)=>void;let charging!:()=>void;
  const started=new Promise<void>(resolve=>{charging=resolve;});
  const charge=new Promise<void>((_,reject)=>{failCharge=reject;});
  strapi.service=()=>({authorizeAi:async()=>true,consumeAiUsage:async()=>{f.charges++;charging();await charge;}});
  await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});
  const job=f.jobs.shift()!();await started;
  try {
    assert.equal(f.rows[0].activeKey,'org1:project1');
    assert.equal(f.rows[0].status,'generating');
    assert.equal(f.rows[0].metadata.accountingStatus,'pending');
    assert.equal(f.rows[0].metadata.screens[0].imageDataUrl,png);
    await assert.rejects(service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'}),/pending|uncertain/i);
  } finally {failCharge(Error('unknown charge outcome'));await job;}
  assert.equal(f.rows[0].activeKey,'org1:project1');
  assert.equal(f.rows[0].status,'partial');
  assert.equal(f.rows[0].metadata.accountingStatus,'uncertain');
  assert.equal(f.rows[0].metadata.screens[0].imageDataUrl,png);
  for(const current of [service,create(options)]) {
    const version=(await current.list(7,'project1')).versions[0];
    assert.equal(version.status,'partial');assert.equal(version.screens[0].imageDataUrl,png);
    assert.doesNotMatch(JSON.stringify(version),/accountingStatus|metadata|unknown charge outcome/);
    assert.deepEqual(await current.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId}),version);
    await assert.rejects(current.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'}),/pending|uncertain/i);
  }
  assert.equal(f.outbound,1);assert.equal(f.charges,1);assert.equal(f.jobs.length,0);assert.equal(f.rows.length,1);
});
test('revision validation and access failures never write, enqueue, generate or charge',async()=>{
 const create=await implementation();
 for(const variant of ['viewer','foreign','unassigned','unauthenticated','consent','instructions','operation-only','source-only','bad-operation','bad-source','same-id','missing-source','foreign-source','stale-source','unconfigured','plan','requirements']) {
  const {f,options,strapi}=fixture();seedSource(f);const input:any={...revisionInput};let user=7;
  if(variant==='viewer')f.role='viewer';if(variant==='foreign')f.organization='other';if(variant==='unassigned')f.assigned=false;if(variant==='unauthenticated')user=0;
  if(variant==='consent')input.confirmedExternalSend=false;if(variant==='instructions')input.instructions='not allowed';
  if(variant==='operation-only')delete input.sourceVersionId;if(variant==='source-only')delete input.operation;if(variant==='bad-operation')input.operation='regenerate';if(variant==='bad-source')input.sourceVersionId='bad';if(variant==='same-id')input.requestId=requestId;
  if(variant==='missing-source')f.rows=[];if(variant==='foreign-source')f.rows[0].organizationKey='foreign';
  if(variant==='stale-source')f.rows.push({...structuredClone(f.rows[0]),id:2,requestKey:'00000000-0000-4000-8000-000000000003',startedAt:'2026-02-01T00:00:00.000Z'});
  if(variant==='unconfigured')options.configured=()=>false;if(variant==='plan')strapi.service=()=>({authorizeAi:async()=>{throw Error('plan denied');}});if(variant==='requirements')(f.project as any).coreRequirements=['x'.repeat(1001)];
  const snapshot=structuredClone(f.rows);await assert.rejects(create(options).generate(user,input),()=>true,variant);
  assert.deepEqual(f.rows,snapshot,variant);assert.equal(f.writes,0,variant);assert.equal(f.jobs.length,0,variant);assert.equal(f.outbound,0,variant);assert.equal(f.charges,0,variant);
 }
});
test('terminal uncertain may be superseded intentionally, but raw generating and ambiguous accounting always fail closed regardless of age',async()=>{
 const create=await implementation();
 for(const status of ['completed','partial','uncertain','generating'])for(const accounting of [undefined,'completed','pending','uncertain']) {
  const {f,options}=fixture();seedSource(f,status);if(accounting)f.rows[0].metadata.accountingStatus=accounting;
  const service=create(options);const snapshot=structuredClone(f.rows);
  if(status==='generating'||['pending','uncertain'].includes(accounting!)) {
   await assert.rejects(service.generate(7,revisionInput),/pending|uncertain|legacy/i);assert.deepEqual(f.rows,snapshot);assert.equal(f.jobs.length,0);assert.equal(f.writes,0);
  } else {
   await service.generate(7,revisionInput);assert.equal(f.rows[0].status,status);assert.equal(f.rows[0].metadata.accountingStatus,accounting);assert.equal(f.rows.length,2);assert.equal(f.jobs.length,1);
   const replay=await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});assert.equal(replay.id,requestId);assert.equal(f.jobs.length,1);
  }
  assert.equal(f.outbound,0);assert.equal(f.charges,0);
 }
});
test('separate instances double-update one UUID replay one durable revision; changed UUIDs race for one source',async()=>{
 const create=await implementation();
 for(const same of [true,false]) {
  const {f,options}=fixture();seedSource(f);
  const outcomes=await Promise.allSettled([create(options).generate(7,revisionInput),create(options).generate(7,{...revisionInput,requestId:same?revisionId:'00000000-0000-4000-8000-000000000003'})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,same?2:1);assert.equal(f.rows.length,2);assert.equal(f.jobs.length,1);assert.equal(f.rows.filter(r=>r.activeKey==='org1:project1').length,1);
  await f.jobs.shift()!();assert.equal(f.outbound,1);assert.equal(f.charges,1);
 }
});
test('request UUID cannot be reused for a different source or generation purpose, even after completion',async()=>{
 const create=await implementation();const {f,options}=fixture();seedSource(f);const service=create(options);
 await assert.rejects(service.generate(7,{...revisionInput,requestId}),/Invalid|purpose/);
 await service.generate(7,revisionInput);await f.jobs.shift()!();
 for(const input of [{projectId:'project1',confirmedExternalSend:true,requestId:revisionId},{...revisionInput,sourceVersionId:'00000000-0000-4000-8000-000000000003'}])await assert.rejects(service.generate(7,input),/purpose/);
 assert.equal(f.rows.length,2);assert.equal(f.outbound,1);assert.equal(f.charges,1);
});
test('create, source CAS and readback failures roll back source supersession and schedule no provider work',async()=>{
 const create=await implementation();
 for(const variant of ['create','cas','readback','snapshot']) {
   const {f,options,strapi}=fixture();seedSource(f);const snapshot=structuredClone(f.rows);const repo=strapi.db.query();
   if(variant==='snapshot'){const createRow=repo.create;repo.create=async({data}:any)=>createRow({data:{...data,metadata:{...data.metadata,inputSnapshot:null}}});}
  if(variant==='create')f.failCreate=true;if(variant==='cas')repo.updateMany=async()=>({count:0});
  if(variant==='readback'){const find=repo.findOne;repo.findOne=async(args:any)=>args.where.id===2?null:find(args);}
  await assert.rejects(create(options).generate(7,revisionInput));assert.deepEqual(f.rows,snapshot,variant);assert.equal(f.jobs.length,0);assert.equal(f.outbound,0);assert.equal(f.charges,0);
 }
});
test('lost postcommit acknowledgement preserves both claims and replay never reschedules or charges',async()=>{
 const create=await implementation();const {f,options,strapi}=fixture();seedSource(f);const transaction=strapi.db.transaction;
 strapi.db.transaction=async(callback:any)=>{await transaction(callback);throw Error('commit ACK lost');};
 await assert.rejects(create(options).generate(7,revisionInput),/ACK lost/);
 assert.equal(f.rows.length,2);assert.equal(f.rows[0].metadata.supersededBy,revisionId);assert.equal(f.rows[1].activeKey,'org1:project1');assert.equal(f.jobs.length,0);
 const service=create(options);const replay=await service.generate(7,revisionInput);assert.equal(replay.id,revisionId);assert.equal(replay.status,'uncertain');assert.equal(f.rows[0].status,'completed');assert.equal(f.rows[1].status,'generating');
 await assert.rejects(service.generate(7,{...revisionInput,sourceVersionId:revisionId,requestId:'00000000-0000-4000-8000-000000000003'}),/pending|uncertain/);
 assert.equal(f.outbound,0);assert.equal(f.charges,0);assert.equal(f.jobs.length,0);
});
async function implementation(){const module=await import('./wireframes').catch(()=>null);assert.ok(module?.createWireframesService,'wireframe service must exist');return module.createWireframesService;}

test('generation rejects Viewer, foreign scope, missing consent, malformed UUID, empty brief and failed pending save with zero outbound', async()=>{
  const create=await implementation();
  for(const change of ['viewer','foreign','unassigned','consent','uuid','empty','oversize','save','unconfigured','plan']) {
    const {f,options,strapi}=fixture();const input:any={projectId:'project1',confirmedExternalSend:true,requestId};
    if(change==='viewer')f.role='viewer';if(change==='foreign')f.organization='foreign';if(change==='unassigned')f.assigned=false;
    if(change==='consent')input.confirmedExternalSend=false;if(change==='uuid')input.requestId='../bad';
    if(change==='empty')f.project.aiWireframeBrief=' ';if(change==='oversize')f.project.aiWireframeBrief='x'.repeat(30001);
    if(change==='save')f.failCreate=true;if(change==='unconfigured')options.configured=()=>false;
    if(change==='plan')strapi.service=()=>({authorizeAi:async()=>{throw Error('plan denied');}});
    await assert.rejects(create(options).generate(7,input),()=>true,change);
    assert.equal(f.jobs.length,0,change);assert.equal(f.outbound,0,change);assert.equal(f.charges,0,change);
    if(change!=='save')assert.equal(f.writes,0,change);
  }
});

test('pending and uncertain outcomes block new request IDs; restart never replays; provider failure preserves older versions',async()=>{
  const create=await implementation();const {f,options}=fixture();const service=create(options);
  await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});
  await assert.rejects(service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'}),/pending|uncertain/i);
  const restarted=create(options);const snapshot=await restarted.list(7,'project1');assert.equal(snapshot.versions[0].status,'uncertain');
  assert.equal((await restarted.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId})).status,'uncertain');assert.equal(f.jobs.length,1);
  const other=fixture();other.options.provider=()=>({generate:async()=>{throw Error('secret provider key');}}) as any;
  other.f.rows.push({id:10,requestKey:'older',projectKey:'project1',organizationKey:'org1',startedAt:'2026-01-01T00:00:00.000Z',status:'completed',metadata:{projectName:'projects/123',screenName:'projects/123/screens/old',title:'Old'},imageDataUrl:png});
  const failing=create(other.options);await failing.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await other.f.jobs.shift()!();
  const versions=(await failing.list(7,'project1')).versions;
  assert.equal(versions.find(row=>row.id===requestId)!.status,'uncertain');assert.equal(versions.find(row=>row.id==='older')!.screens[0].imageDataUrl,png);
  assert.doesNotMatch(JSON.stringify(versions),/secret provider key|ownerRun|metadata/);
});

test('Viewer reads private history without entitlement; foreign and unassigned callers cannot read storage', async()=>{
  const create=await implementation();const {f,options}=fixture();const service=create(options);
  f.role='viewer';
  assert.deepEqual(await service.list(7,'project1'),{configured:true,versions:[]});
  assert.equal(f.writes,0);assert.equal(f.outbound,0);
  f.organization='foreign';await assert.rejects(service.list(7,'project1'),/Cross-organization/);
  f.organization='org1';f.assigned=false;await assert.rejects(service.list(7,'project1'),/not assigned/);
});

test('separate workers race for a durable exclusive claim before any external mutation',async()=>{
  const create=await implementation();const {f,options}=fixture();
  const outcomes=await Promise.allSettled([create(options).generate(7,{projectId:'project1',confirmedExternalSend:true,requestId}),create(options).generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.rows.length,1);assert.equal(f.jobs.length,1);
  assert.equal(f.rows[0].activeKey,'org1:project1');
  await f.jobs[0]();assert.equal(f.rows[0].activeKey,null);assert.equal(f.rows[0].status,'completed');
});

test('untrusted stored metadata cannot expose foreign links, arbitrary URLs, HTML or oversized images',async()=>{
  const create=await implementation();const {f,options}=fixture();
  f.rows.push({id:1,requestKey:requestId,projectKey:'project1',organizationKey:'org1',status:'completed',startedAt:'2026-01-01',metadata:{projectName:'https://evil.invalid',screenName:'projects/foreign/screens/a',title:{private:'secret'}},imageDataUrl:'data:text/html,<script>bad</script>'});
  const versions=(await create(options).list(7,'project1')).versions;
  assert.equal(versions[0].stitchUrl,undefined);assert.deepEqual(versions[0].screens,[]);
});

test('default product provider actually attempts MCP once without requiring an injected provider',async t=>{
  const create=await implementation();const {f,options}=fixture();
  const key=process.env.STITCH_API_KEY;process.env.STITCH_API_KEY='synthetic-test-key';t.after(()=>{if(key===undefined)delete process.env.STITCH_API_KEY;else process.env.STITCH_API_KEY=key;});
  let calls=0;t.mock.method(globalThis,'fetch',async(url:any)=>{assert.equal(url,'https://stitch.googleapis.com/mcp');calls++;throw Error('offline unknown outcome');});
  const {provider,...realOptions}=options;
  const service=create(realOptions);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs[0]();
  assert.equal(calls,1);assert.equal((await service.list(7,'project1')).versions[0].status,'uncertain');assert.equal(f.charges,0);
});


test('a later download failure retains ordered IDs and earlier images durably, including after restart, without another charge',async()=>{
 const create=await implementation();const {f,options}=fixture();let calls=0;
 f.project.aiWireframeBrief='## Objetivo del wireframe\nReservar\n## Flujo recomendado entre escenas\nInicio → Reserva → Confirmación\nVolver conserva el borrador.\n## Supuestos y preguntas pendientes\nNo confirmado';
 options.provider=()=>({generate:async(input:any)=>{
  calls++;await input.onProject('projects/123');
  await input.onScreen({screenName:'projects/123/screens/a',title:'Inicio'});
  await input.onScreen({screenName:'projects/123/screens/b',title:'Reserva'});
  await input.onScreen({screenName:'projects/123/screens/a',title:'Inicio',imageDataUrl:png});
  assert.equal(f.rows[0].metadata.screens.length,2);assert.equal(f.rows[0].metadata.screens[0].imageDataUrl,png);
  throw Error('second download failed');
 }}) as any;
 const service=create(options);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
 const restarted=create(options);const version=(await restarted.list(7,'project1')).versions[0];
 assert.equal(version.status,'partial');assert.match(version.flowSummary!,/^Flujo propuesto en cinco pantallas/);
 assert.deepEqual(version.screens,[{id:'projects/123/screens/a',title:'Inicio',imageDataUrl:png},{id:'projects/123/screens/b',title:'Reserva'}]);
 assert.equal(f.rows[0].activeKey,'org1:project1');
 await restarted.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});
 await assert.rejects(restarted.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'}),/pending|uncertain/i);
 assert.equal(calls,1);assert.equal(f.charges,0);assert.equal(f.jobs.length,0);
});
test('new nested DTOs allowlist every screen and keep legacy one-screen versions readable',async()=>{
 const create=await implementation();const {f,options}=fixture();
 const base={projectKey:'project1',organizationKey:'org1',status:'completed',startedAt:'2026-01-01',imageDataUrl:png};
 f.rows.push({...base,id:1,requestKey:'old',metadata:{projectName:'projects/123',screenName:'projects/123/screens/old',title:'Anterior'}});
 f.rows.push({...base,id:2,requestKey:'new',metadata:{projectName:'projects/123',flowSummary:'Inicio → Fin',secret:'hidden',screens:[{screenName:'projects/123/screens/a',title:'Inicio',imageDataUrl:png,secret:'hidden'},{screenName:'projects/999/screens/foreign',title:'Foreign',imageDataUrl:png},{screenName:'projects/123/screens/b',title:'Fin',imageDataUrl:'data:text/html,bad'},{screenName:'projects/123/screens/a',title:'Duplicate'},null]}});
 const versions=(await create(options).list(7,'project1')).versions;
 assert.deepEqual(versions[0].screens,[{id:'projects/123/screens/old',title:'Anterior',imageDataUrl:png}]);
 assert.match(versions[1].flowSummary!,/^Flujo propuesto en cinco pantallas/);assert.deepEqual(versions[1].screens,[{id:'projects/123/screens/a',title:'Inicio',imageDataUrl:png},{id:'projects/123/screens/b',title:'Fin'}]);
 assert.doesNotMatch(JSON.stringify(versions),/hidden|Foreign|data:text|Duplicate/);
});


test('real adapter stops after second image fails, preserving ordered partial screens and prior artifacts',async()=>{
 const {createStitchProvider}=await import('./stitch-provider');const create=await implementation();const {f,options}=fixture();
 let generations=0,downloads=0;
 const names=['a','b','c'].map(id=>`projects/123/screens/${id}`);
 const fetcher=async(url:any,init:any)=>{
  if(url.startsWith('https://stitch.googleapis.com/download/')) {
   downloads++;assert.equal(f.rows[0].metadata.screens.length,downloads);
   if(downloads===2){assert.equal(f.rows[0].metadata.screens[0].imageDataUrl,png);throw Error('synthetic partial download');}
   return new Response(JSON.stringify({dataString:png.slice(22)}));
  }
  assert.equal(url,'https://stitch.googleapis.com/mcp');const body=JSON.parse(init.body);
  if(body.method==='notifications/initialized')return new Response(null,{status:202});
  let data:any={};const tool=body.params?.name;
  if(tool==='create_project'||tool==='get_project')data={name:'projects/123',visibility:'PRIVATE'};
  if(tool==='generate_screen_from_text') {
   generations++;assert.match(body.params.arguments.prompt,/exactly ONE independent desktop screen/);assert.match(body.params.arguments.prompt,/validación inline/);
   data={outputComponents:[{design:{screens:[{name:names[generations-1],title:`Paso ${generations}`} ]}}]};
  }
  if(tool==='get_screen')data={name:body.params.arguments.name,screenshot:{downloadUrl:`https://stitch.googleapis.com/download/${body.params.arguments.name.split('/').pop()}`}};
  return new Response(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{structuredContent:data}}));
 };
 options.provider=()=>createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}) as any;
 const service=create(options);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
 const restarted=create(options);const version=(await restarted.list(7,'project1')).versions[0];
 assert.equal(version.status,'partial');assert.deepEqual(version.screens.map((s:any)=>s.id),names.slice(0,2));
 assert.deepEqual(version.screens.map((s:any)=>Boolean(s.imageDataUrl)),[true,false]);
 await restarted.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});
 await assert.rejects(restarted.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:'00000000-0000-4000-8000-000000000002'}),/pending|uncertain/i);
 assert.equal(generations,2);assert.equal(downloads,2);assert.equal(f.charges,0);assert.equal(f.rows[0].activeKey,'org1:project1');
});

test('new jobs cannot complete or charge unless exactly five unique screens are persisted; legacy galleries stay readable',async()=>{
 const create=await implementation();
 for(const count of [1,2,4,5,6]) {
  const {f,options}=fixture();
  options.provider=()=>({generate:async(input:any)=>{
   await input.onProject('projects/123');const screens=Array.from({length:count},(_,i)=>({screenName:`projects/123/screens/s${i}`,title:`Paso ${i+1}`,imageDataUrl:png}));
   for(const screen of screens)await input.onScreen(screen);return {projectName:'projects/123',screens};
  }}) as any;
  const service=create(options);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
  assert.equal(f.rows[0].status,count===5?'completed':'partial',`count ${count}`);assert.equal(f.charges,count===5?1:0);
 }
});

test('initial and revision jobs expose a short plain Spanish proposed flow without copying diagrams or inventing domain fields',async()=>{
 const create=await implementation();
 for(const revision of [false,true]) {
  const {f,options}=fixture();if(revision)seedSource(f);
  f.project.aiWireframeBrief='## Flujo recomendado entre escenas\n```\n+----+ → [Datos clínicos inventados]\n|    |\n```\n'+'campo falso '.repeat(100);
  const version=await create(options).generate(7,revision?revisionInput:{projectId:'project1',confirmedExternalSend:true,requestId});
  assert.equal(typeof version.flowSummary,'string');assert.ok(version.flowSummary!.length<=400);
  for(const title of ['Login','Menú principal','Listado','Formulario','Revisión/envío'])assert.ok(version.flowSummary!.includes(title),title);
  assert.doesNotMatch(version.flowSummary!,/[\n|+`→]|clínicos|campo falso/);
 }
});
test('legacy diagram summaries are compacted only in DTOs, preserving historical status, screens and stored metadata',async()=>{
 const create=await implementation();const {f,options}=fixture();seedSource(f);
 f.rows[0].metadata.flowSummary='```\n+---+\n| A | → B\n```';const before=structuredClone(f.rows);
 const version=(await create(options).list(7,'project1')).versions[0];
 assert.equal(version.status,'completed');assert.equal(version.screens.length,1);assert.ok(version.flowSummary!.length<=400);assert.doesNotMatch(version.flowSummary!,/[|+`→]/);assert.deepEqual(f.rows,before);
});

test('five result entries must match the distinct persisted project screen IDs in the same order before accounting',async()=>{
 const create=await implementation();
 for(const variant of ['duplicate','foreign','reordered','project']) {
  const {f,options}=fixture();const provider=options.provider;
  options.provider=()=>({generate:async(input:any)=>{
   const result=await provider().generate(input);
   if(variant==='duplicate')result.screens[4]=result.screens[0];
   if(variant==='foreign')result.screens[4]={...result.screens[4],screenName:'projects/999/screens/foreign'};
   if(variant==='reordered')result.screens.reverse();
   if(variant==='project')result.projectName='projects/999';
   return result;
  }}) as any;
  const service=create(options);await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
  assert.equal(f.rows[0].status,'partial',variant);assert.equal(f.rows[0].metadata.screens.length,5);assert.equal(f.charges,0,variant);
 }
});

// Eliminar una versión de Stitch es un borrado lógico: la fila sigue siendo el registro que evita generar o cobrar dos veces.
const secondId='00000000-0000-4000-8000-000000000003';
const unknownId='00000000-0000-4000-8000-0000000000ff';
async function completedPair(){
 const create=await implementation();const ctx=fixture();const {f,options}=ctx;
 const service=create(options);
 await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId});await f.jobs.shift()!();
 return {create,...ctx,service};
}
test('deleting a completed version blanks content but keeps control fields, and list no longer returns it',async()=>{
 const {f,service}=await completedPair();
 assert.equal(f.charges,1);assert.equal(f.rows[0].status,'completed');
 f.rows[0].imageDataUrl=png;f.rows[0].metadata.inputSnapshot={name:'x'};
 const before=structuredClone(f.rows[0]);
 assert.equal(await service.remove(7,'project1',requestId),undefined);
 const row=f.rows[0];
 assert.ok(Date.parse(row.metadata.deletedAt)>0);assert.equal(row.imageDataUrl,null);
 for(const gone of ['screens','inputSnapshot','flowSummary','projectName'])assert.equal(gone in row.metadata,false,gone);
 for(const key of ['id','requestKey','projectKey','organizationKey','ownerRun','activeKey','startedAt','status'])assert.deepEqual(row[key],before[key],key);
 assert.equal(row.metadata.accountingStatus,'completed');
 assert.deepEqual((await service.list(7,'project1')).versions,[]);
 assert.equal(f.rows.length,1);assert.equal(f.charges,1);assert.equal(f.outbound,1);
});
test('deleting is refused with 409 while generating, partial, uncertain or with unconfirmed accounting, and nothing changes',async()=>{
 const create=await implementation();
 for(const [status,accounting] of [['generating',undefined],['partial',undefined],['uncertain',undefined],['completed','pending'],['completed','uncertain'],['error','pending']] as const){
  const {f,options}=fixture();const row=seedSource(f,status);if(accounting)f.rows[0].metadata.accountingStatus=accounting;
  const snapshot=structuredClone(f.rows);
  await assert.rejects(create(options).remove(7,'project1',requestId),(error:any)=>{
   assert.equal(error.status,409);assert.equal(error.message,'Esta versión todavía se está generando o no se pudo confirmar, y no se puede eliminar.');return true;},`${status}/${accounting}`);
  assert.deepEqual(f.rows,snapshot);assert.equal(row.id,1);
 }
 const {f,options}=fixture();seedSource(f,'error');f.rows[0].metadata.accountingStatus='completed';
 await create(options).remove(7,'project1',requestId);assert.ok(f.rows[0].metadata.deletedAt);
});
test('delete validates the version id, the scope and the role before touching anything',async()=>{
 const create=await implementation();
 const {f,options}=fixture();seedSource(f);const service=create(options);const snapshot=structuredClone(f.rows);
 await assert.rejects(service.remove(7,'project1','not-a-uuid'),/Invalid wireframe version id/);
 await assert.rejects(service.remove(7,'project1',unknownId),{name:'NotFoundError'});
 f.rows[0].projectKey='project2';
 await assert.rejects(service.remove(7,'project1',requestId),{name:'NotFoundError'});
 f.rows[0].projectKey='project1';f.rows[0].organizationKey='other-org';
 await assert.rejects(service.remove(7,'project1',requestId),{name:'NotFoundError'});
 f.rows[0].organizationKey='org1';
 f.role='viewer';await assert.rejects(service.remove(7,'project1',requestId),/role/i);f.role='owner';
 f.assigned=false;await assert.rejects(service.remove(7,'project1',requestId),/not assigned/i);f.assigned=true;
 assert.deepEqual(f.rows,snapshot);
 await service.remove(7,'project1',requestId);
 await assert.rejects(service.remove(7,'project1',requestId),{name:'NotFoundError'});
});
test('retrying a deleted requestId neither regenerates nor charges, for plain and revision requests',async()=>{
 const {f,service}=await completedPair();
 await service.remove(7,'project1',requestId);const rows=structuredClone(f.rows);
 await assert.rejects(service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId}),(error:any)=>{assert.equal(error.status,409);return true;});
 assert.equal(f.jobs.length,0);assert.equal(f.outbound,1);assert.equal(f.charges,1);assert.deepEqual(f.rows,rows);
});
test('when nothing visible is left a new version can be generated from scratch',async()=>{
 const {f,service}=await completedPair();
 await service.remove(7,'project1',requestId);
 const fresh=await service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:secondId});
 assert.equal(fresh.status,'generating');assert.equal(f.jobs.length,1);assert.equal(f.rows.length,2);
 await f.jobs.shift()!();
 assert.equal(f.charges,2);assert.deepEqual((await service.list(7,'project1')).versions.map(version=>version.id),[secondId]);
 assert.equal(f.rows[0].metadata.followedBy,undefined);
});
test('revision keeps working after the latest version is deleted: the last NOT deleted is the source and a supersededBy pointing to a deleted row does not block it',async()=>{
 const create=await implementation();const {f,options}=fixture();const old=seedSource(f);const service=create(options);
 await service.generate(7,revisionInput);await f.jobs.shift()!();
 assert.equal(f.rows[0].metadata.supersededBy,revisionId);assert.equal(f.rows[1].status,'completed');
 await service.remove(7,'project1',revisionId);
 assert.deepEqual((await service.list(7,'project1')).versions.map(version=>version.id),[requestId]);
 const again={...revisionInput,requestId:secondId,sourceVersionId:requestId};
 const third=await service.generate(7,again);
 assert.equal(third.status,'generating');assert.equal(f.rows.length,3);
 assert.equal(f.rows[0].metadata.supersededBy,secondId);
 assert.equal(f.rows[0].metadata.archivedClaim.activeKey,old.activeKey);
 await f.jobs.shift()!();assert.equal(f.rows[2].status,'completed');assert.equal(f.charges,2);
 // La versión borrada ya no es origen válido.
 await assert.rejects(service.generate(7,{...revisionInput,requestId:'00000000-0000-4000-8000-000000000004',sourceVersionId:revisionId}),/latest authorized/);
 // Y reintentar su requestId no regenera ni cobra.
 const charges=f.charges,outbound=f.outbound;
 await assert.rejects(service.generate(7,revisionInput),(error:any)=>{assert.equal(error.status,409);return true;});
 assert.equal(f.charges,charges);assert.equal(f.outbound,outbound);assert.equal(f.rows.length,3);
});
test('a superseded version still blocks as a revision source while its replacement is visible',async()=>{
 const create=await implementation();const {f,options}=fixture();seedSource(f);const service=create(options);
 await service.generate(7,revisionInput);await f.jobs.shift()!();
 await assert.rejects(service.generate(7,{...revisionInput,requestId:secondId,sourceVersionId:requestId}),/latest authorized/);
});
test('deleting serializes with generation through the per-project tail',async()=>{
 const {f,service}=await completedPair();
 const order:string[]=[];
 const removal=service.remove(7,'project1',requestId).then(()=>order.push('removed'));
 const generation=service.generate(7,{projectId:'project1',confirmedExternalSend:true,requestId:secondId}).then(()=>order.push('generated'));
 await Promise.all([removal,generation]);
 assert.deepEqual(order,['removed','generated']);
 assert.equal(f.rows.length,2);
});
const antdDs={library:'antd',version:'5.x',customLibrary:null};
const muiDs={library:'mui',version:null,customLibrary:null};
function capturePrompts(options:any){const prompts:string[]=[];const provider=options.provider;options.provider=()=>({generate:async(input:any)=>{prompts.push(input.prompt);return provider().generate(input);}});return prompts;}
const generation={projectId:'project1',confirmedExternalSend:true,requestId};
test('design system: without a library the prompt, metadata and DTO carry nothing new (undefined and null alike)',async()=>{
 const create=await implementation();
 const results:string[]=[];
 for(const extra of [{},{designSystem:null},{designSystem:undefined}]){
  const {f,options}=fixture();const prompts=capturePrompts(options);const service=create(options);
  const version=await service.generate(7,{...generation,...extra});await f.jobs.shift()!();
  assert.equal('designSystem' in version,false);assert.equal('designSystem' in f.rows[0].metadata,false);
  assert.doesNotMatch(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA/);results.push(prompts[0]);
  assert.equal('designSystem' in (await service.list(7,'project1')).versions[0],false);
 }
 assert.equal(new Set(results).size,1);
});
test('design system: initial generation validates first, stores it in metadata, exposes it in the DTO and sends it to the provider',async()=>{
 const create=await implementation();const {f,options}=fixture();const prompts=capturePrompts(options);const service=create(options);
 const first=await service.generate(7,{...generation,designSystem:{library:'antd',version:' 5.x '}});
 assert.deepEqual(first.designSystem,antdDs);assert.deepEqual(f.rows[0].metadata.designSystem,antdDs);
 await f.jobs.shift()!();
 assert.match(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA[\s\S]*"Ant Design"[\s\S]*"5\.x"[\s\S]*Treat the following saved brief/);
 assert.equal(f.rows[0].status,'completed');assert.deepEqual(f.rows[0].metadata.designSystem,antdDs);
 assert.deepEqual((await service.list(7,'project1')).versions[0].designSystem,antdDs);
 // El replay devuelve la versión con su configuración guardada, sin cobrar ni llamar de nuevo.
 const replay=await service.generate(7,generation);assert.deepEqual(replay.designSystem,antdDs);
 assert.equal(f.jobs.length,0);assert.equal(f.charges,1);assert.equal(f.outbound,1);
});
test('design system: invalid configuration is rejected before any effect (no write, quota check, provider call or charge)',async()=>{
 const create=await implementation();
 for(const designSystem of ['antd',{library:'bootstrap'},{library:'antd',extra:1},{library:'antd',version:'a\nb'},{library:'custom'},{library:'antd',customLibrary:'X'}]) {
  for(const body of [generation,revisionInput]) {
   const {f,options}=fixture();if(body===revisionInput)seedSource(f);const before=structuredClone(f.rows);let authorized=0;
   const service=create(options);const planService=options.strapi.service;options.strapi.service=()=>({...planService(),authorizeAi:async()=>{authorized++;}});
   await assert.rejects(service.generate(7,{...body,designSystem}),(error:any)=>error instanceof errors.ValidationError);
   assert.equal(authorized,0);assert.equal(f.writes,0);assert.equal(f.jobs.length,0);assert.equal(f.outbound,0);assert.equal(f.charges,0);assert.deepEqual(f.rows,before);
  }
 }
});
test('design system: a revision inherits (undefined), changes (object) or clears (null) the source configuration',async()=>{
 const create=await implementation();
 for(const [label,extra,expected] of [['inherit',{},antdDs],['change',{designSystem:muiDs},muiDs],['clear',{designSystem:null},null]] as const) {
  const {f,options}=fixture();const prompts=capturePrompts(options);
  const row=seedSource(f);f.rows[0].metadata.designSystem=antdDs;void row;
  const service=create(options);const version=await service.generate(7,{...revisionInput,...extra});
  if(expected){assert.deepEqual(version.designSystem,expected);assert.deepEqual(f.rows[1].metadata.designSystem,expected);}
  else{assert.equal('designSystem' in version,false);assert.equal('designSystem' in f.rows[1].metadata,false);}
  await f.jobs.shift()!();
  if(expected)assert.match(prompts[0],new RegExp(`SISTEMA DE DISEÑO DE REFERENCIA[\\s\\S]*${expected.library==='antd'?'Ant Design':'Material UI'}`));
  else assert.doesNotMatch(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA/);
  assert.equal(f.rows[1].status,'completed',label);
 }
});
test('design system: old rows without the field and rows with a corrupt value are read as no library and never reach the prompt',async()=>{
 const create=await implementation();
 for(const stored of [undefined,{library:'bootstrap'},'antd',{library:'antd',version:'a\nb'}]) {
  const {f,options}=fixture();const prompts=capturePrompts(options);seedSource(f);
  if(stored!==undefined)f.rows[0].metadata.designSystem=stored;
  const service=create(options);
  assert.equal('designSystem' in (await service.list(7,'project1')).versions[0],false);
  const version=await service.generate(7,revisionInput);await f.jobs.shift()!();
  assert.equal('designSystem' in version,false);assert.equal('designSystem' in f.rows[1].metadata,false);
  assert.doesNotMatch(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA/);
 }
});
test('design system: the worker reads the stored configuration, not the request input',async()=>{
 const create=await implementation();const {f,options}=fixture();const prompts=capturePrompts(options);const service=create(options);
 const requested:any={...antdDs};await service.generate(7,{...generation,designSystem:requested});
 requested.library='mui';
 await f.jobs.shift()!();
 assert.match(prompts[0],/Ant Design/);assert.doesNotMatch(prompts[0],/Material UI/);
});


test('design system del proyecto: generación sin clave usa la del proyecto; explícita se respeta',async()=>{
 const create=await implementation();
 for(const [label,extra,expected] of [['project',{},muiDs],['object',{designSystem:antdDs},antdDs],['null',{designSystem:null},null]] as const) {
  const {f,options}=fixture();f.project.designSystem=muiDs;const prompts=capturePrompts(options);
  const service=create(options);const version=await service.generate(7,{...generation,...extra});await f.jobs.shift()!();
  if(expected){assert.deepEqual(version.designSystem,expected);assert.deepEqual(f.rows[0].metadata.designSystem,expected);assert.match(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA/);}
  else{assert.equal('designSystem' in version,false);assert.equal('designSystem' in f.rows[0].metadata,false);assert.doesNotMatch(prompts[0],/SISTEMA DE DISEÑO DE REFERENCIA/);}
  assert.equal(f.rows[0].status,'completed',label);
 }
});
test('design system del proyecto: la revisión sin clave usa la del proyecto, si no la de origen; explícita se respeta',async()=>{
 const create=await implementation();
 for(const [label,projectDs,extra,expected] of [['project wins',muiDs,{},muiDs],['source fallback',undefined,{},antdDs],['explicit',muiDs,{designSystem:antdDs},antdDs],['explicit null',muiDs,{designSystem:null},null]] as const) {
  const {f,options}=fixture();if(projectDs)f.project.designSystem=projectDs;
  seedSource(f);f.rows[0].metadata.designSystem=antdDs;
  const service=create(options);const version=await service.generate(7,{...revisionInput,...extra});
  if(expected){assert.deepEqual(version.designSystem,expected,label);assert.deepEqual(f.rows[1].metadata.designSystem,expected,label);}
  else{assert.equal('designSystem' in version,false,label);assert.equal('designSystem' in f.rows[1].metadata,false,label);}
  await f.jobs.shift()!();
 }
});
