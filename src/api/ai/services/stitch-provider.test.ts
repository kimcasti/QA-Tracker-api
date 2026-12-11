import test from 'node:test';
import assert from 'node:assert/strict';
const file='https://stitch.googleapis.com/v1/projects/123/files/abcdef:download';
const png='iVBORw0KGgo=';
async function implementation(){const m=await import('./stitch-provider').catch(()=>null);assert.ok(m?.createStitchProvider,'bounded Stitch adapter must exist');return m;}
function transport(sse=false, mutate:(data:any,name:string)=>any=(data)=>data) {
  const calls:any[]=[];let generated=0;
  const fetcher=async(url:any,init:any)=>{
    calls.push({url,init});assert.equal(init.redirect,'error');assert.equal(init.headers['X-Goog-Api-Key'],'synthetic-test-key');
    if(url===file)return new Response(JSON.stringify({dataString:png}));
    assert.equal(url,'https://stitch.googleapis.com/mcp');
    const body=JSON.parse(init.body);if(body.method==='notifications/initialized')return new Response(null,{status:202});
    let result:any={protocolVersion:'2024-11-05',capabilities:{},serverInfo:{name:'test',version:'1'}};
    if(body.method==='tools/call') {
      const name=body.params.name;if(name==='generate_screen_from_text')generated++;
      const data:any=name==='create_project'||name==='get_project'?{name:'projects/123',visibility:'PRIVATE'}:
        name==='generate_screen_from_text'?{outputComponents:[{design:{screens:[{name:`projects/123/screens/s${generated}`,title:'Reserva'}]}}]}:
        {name:body.params.arguments.name,title:'Reserva',screenshot:{downloadUrl:file}};
      result={content:[{type:'text',text:JSON.stringify(mutate(data,name))}]};
    }
    const response={jsonrpc:'2.0',id:body.id,result};
    return new Response(sse?`event: message\ndata: ${JSON.stringify(response)}\n\n`:JSON.stringify(response),{headers:{'Content-Type':sse?'text/event-stream':'application/json'}});
  };
  return {calls,fetcher};
}
test('five independent screens use ordered single-screen requests in one private project, each checkpointed before the next mutation',async()=>{
 const {createStitchProvider}=await implementation();
 for(const sse of [false,true]) {
  const events:any[]=[];let generated=0,authority=0;
  const {calls,fetcher:base}=transport(sse,(data,name)=>{
   if(name==='generate_screen_from_text') {
    assert.equal(events.length,generated*2,'prior screen and image must be durably saved');
    generated++;data.outputComponents=[{design:{screens:[{name:`projects/123/screens/s${generated}`,title:'Untrusted title'}]}}];
   }
   return data;
  });
  const result=await createStitchProvider({apiKey:'synthetic-test-key',fetcher:base as any}).generate({title:'Synthetic',prompt:'Domain data',beforeGenerate:async()=>{authority++;},onProject:async()=>{},onScreen:async screen=>{events.push(screen);}});
  assert.equal(generated,5);assert.equal(authority,6);assert.equal(result.screens.length,5);
  assert.deepEqual(result.screens.map(s=>s.title),['Login','Menú principal','Listado','Formulario','Revisión/envío']);
  const requests=calls.filter(c=>c.init.body).map(c=>JSON.parse(c.init.body)).filter(b=>b.params?.name==='generate_screen_from_text');
  requests.forEach((r,i)=>{assert.equal(r.params.arguments.projectId,'123');assert.match(r.params.arguments.prompt,/exactly ONE independent desktop screen/);assert.ok(r.params.arguments.prompt.includes(`${i+1}/5`));assert.match(r.params.arguments.prompt,/no tabs|no tabbed/i);});
  assert.equal(calls.filter(c=>c.url===file).length,5);
 }
});

const input={title:'Synthetic',prompt:'ONE screen',onProject:async()=>{},onScreen:async()=>{}};
test('durable authority is checked immediately before each provider mutation, never after sending it',async()=>{
 const {createStitchProvider}=await implementation();
 for(const denied of [1,2,3,4,5,6]) {
  const {calls,fetcher}=transport();let fences=0;
  await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate({...input,beforeGenerate:async()=>{fences++;if(fences===denied)throw Error('authority lost');}} as any),/authority lost/);
  const mutations=calls.filter(c=>c.init.body).map(c=>JSON.parse(c.init.body).params?.name).filter(n=>['create_project','generate_screen_from_text'].includes(n));
  assert.deepEqual(mutations,denied===1?[]:['create_project',...Array(denied-2).fill('generate_screen_from_text')]);assert.equal(fences,denied);
 }
});
test('hostile download destinations, public/foreign resources, corrupt or oversized image data fail closed',async()=>{
  const {createStitchProvider}=await implementation();
  for(const variant of ['foreign-url','credentials','http','public','foreign-project','foreign-screen','many','bad-base64','html','oversize','redirect','stream-limit']) {
    const {calls,fetcher:base}=transport(false,(data,name)=>{
      if(variant==='public'&&name==='get_project')data.visibility='PUBLIC';
      if(variant==='foreign-project'&&name==='get_project')data.name='projects/999';
      if(variant==='foreign-screen'&&name==='get_screen')data.name='projects/999/screens/abc';
      if(variant==='many'&&name==='generate_screen_from_text')data.outputComponents[0].design.screens=Array.from({length:13},(_,i)=>({name:`projects/123/screens/s${i}`}));
      if(name==='get_screen') {
        if(variant==='foreign-url')data.screenshot.downloadUrl='https://evil.invalid/image';
        if(variant==='credentials')data.screenshot.downloadUrl='https://user:pass@stitch.googleapis.com/image';
        if(variant==='http')data.screenshot.downloadUrl='http://stitch.googleapis.com/image';
      }
      return data;
    });
    const fetcher=async(url:any,init:any)=>{
      if(url===file) {
        if(variant==='bad-base64')return new Response(JSON.stringify({dataString:'!!!'}));
        if(variant==='html')return new Response(JSON.stringify({dataString:Buffer.from('<html>bad</html>').toString('base64')}));
        if(variant==='oversize')return new Response(JSON.stringify({dataString:'A'.repeat(4_000_001)}));
        if(variant==='redirect')return new Response(null,{status:302,headers:{Location:'https://evil.invalid/image'}});
        if(variant==='stream-limit')return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(6_000_001));c.close();}}));
      }
      return base(url,init);
    };
    await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate(input),()=>true,variant);
    assert.equal(calls.some(c=>new URL(c.url).hostname==='evil.invalid'),false,variant);
  }
});

test('a stalled download body is aborted by the single generation deadline without replay',async()=>{
  const {createStitchProvider}=await implementation();const {fetcher:base}=transport();let generations=0;
  const fetcher=async(url:any,init:any)=>{
    if(url===file)return new Response(new ReadableStream({start(){},cancel(){}}));
    if(init.body && JSON.parse(init.body).params?.name==='generate_screen_from_text')generations++;
    return base(url,init);
  };
  const started=Date.now();
  await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any,timeoutMs:100}).generate(input),/TIMEOUT/);
  assert.ok(Date.now()-started<2000);assert.equal(generations,1);
});

test('a later download failure stops without retry and preserves earlier images and the current identifier',async()=>{
 const {createStitchProvider}=await implementation();const events:any[]=[];let downloads=0;
 const {calls,fetcher:base}=transport();
 const fetcher=async(url:any,init:any)=>{if(url===file){downloads++;if(downloads===2)throw Error('download lost');}return base(url,init);};
 await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate({...input,onScreen:async screen=>{events.push(screen);}}),/download lost/);
 assert.deepEqual(events.map(e=>[e.screenName,Boolean(e.imageDataUrl)]),[['projects/123/screens/s1',false],['projects/123/screens/s1',true],['projects/123/screens/s2',false]]);
 assert.equal(calls.filter(c=>c.init.body&&JSON.parse(c.init.body).params?.name==='generate_screen_from_text').length,2);
});
test('a foreign generated ID is rejected before any artifact download or screen checkpoint',async()=>{
 const {createStitchProvider}=await implementation();let checkpoints=0;
 const {calls,fetcher}=transport(false,(data,name)=>{if(name==='generate_screen_from_text')data.outputComponents[0].design.screens[0].name='projects/999/screens/foreign';return data;});
 await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate({...input,onScreen:async()=>{checkpoints++;}}),/INVALID_SCREEN/);
 assert.equal(checkpoints,0);assert.equal(calls.filter(c=>c.url===file).length,0);
});
test('duplicate, empty, malformed or multiple screen responses stop before the next mutation and preserve prior checkpoints',async()=>{
 const {createStitchProvider}=await implementation();
 for(const variant of ['duplicate','empty','multiple','duplicate-components','malformed','missing']) {
  let generated=0;const events:any[]=[];
  const {fetcher}=transport(false,(data,name)=>{
   if(name==='generate_screen_from_text' && ++generated===2) {
    const screens=data.outputComponents[0].design.screens;
    if(variant==='duplicate')screens[0].name='projects/123/screens/s1';
    if(variant==='empty')screens.length=0;
    if(variant==='multiple')screens.push({name:'projects/123/screens/extra'});
    if(variant==='duplicate-components')data.outputComponents.push(data.outputComponents[0]);
    if(variant==='malformed')screens[0].name='projects/123/screens/../bad';
    if(variant==='missing')delete data.outputComponents;
   }
   return data;
  });
  await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate({...input,onScreen:async screen=>{events.push(screen);}}),/STITCH_(DUPLICATE_SCREEN|INVALID_SCREEN|INVALID_SCREEN_COUNT)/,variant);
  assert.equal(generated,2);assert.equal(events.length,2);assert.equal(events[1].imageDataUrl,`data:image/png;base64,${png}`);
 }
});
test('a failed durable checkpoint stops before any later provider mutation',async()=>{
 const {createStitchProvider}=await implementation();
 for(const stop of [1,2]) {
  let checkpoints=0;const {calls,fetcher}=transport();
  await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any}).generate({...input,onScreen:async()=>{if(++checkpoints===stop)throw Error('checkpoint failed');}}),/checkpoint failed/);
  assert.equal(calls.filter(c=>c.init.body&&JSON.parse(c.init.body).params?.name==='generate_screen_from_text').length,1);
  assert.equal(calls.filter(c=>c.url===file).length,stop-1);
 }
});

test('each remote request has its own deadline within the larger five-screen budget, without retry',async()=>{
 const {createStitchProvider}=await implementation();const events:any[]=[];let generated=0;
 const {fetcher:base}=transport();
 const fetcher=async(url:any,init:any)=>{
  if(init.body&&JSON.parse(init.body).params?.name==='generate_screen_from_text'&&++generated===2)return new Promise<Response>(()=>{});
  return base(url,init);
 };
 const started=Date.now();
 await assert.rejects(createStitchProvider({apiKey:'synthetic-test-key',fetcher:fetcher as any,timeoutMs:2000,requestTimeoutMs:50} as any).generate({...input,onScreen:async screen=>{events.push(screen);}}),/TIMEOUT/);
 assert.ok(Date.now()-started<1000);assert.equal(generated,2);assert.equal(events.length,2);assert.ok(events[1].imageDataUrl);
});
