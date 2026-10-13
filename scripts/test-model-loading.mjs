import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// No GPU, network, or model weights. These fixtures cover the exact frontend
// protocol and Cache API layout used by the pinned WebLLM 0.2.86 worker.
const importSource=async(name,replacements=[])=>{
 let source=ts.transpileModule(await readFile(new URL(`../lib/${name}.ts`,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of replacements)source=source.replaceAll(from,to);
 assert.doesNotMatch(source,/(?:from\s*|import\()['"]@mlc-ai\/web-llm/,`${name} must not import the runtime on the main thread`);
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
};
const {BrowserModelClient}=await importSource('browser-model-client');
const {inspectModelCache,requestModelCachePersistence}=await importSource('browser-model-cache',[
 ["'./browser-model-config'",JSON.stringify(new URL('../lib/browser-model-config.ts',import.meta.url).href)],
]);
const {browserModels,browserModelArtifacts}=await import('../lib/browser-model-config.ts');
const id=browserModels[0].id;

class FakeWorker {
 messages=[];
 listeners=new Map();
 responder;
 addEventListener(kind,listener){if(!this.listeners.has(kind))this.listeners.set(kind,new Set());this.listeners.get(kind).add(listener);}
 removeEventListener(kind,listener){this.listeners.get(kind)?.delete(listener);}
 postMessage(message){this.messages.push(message);this.responder?.(message);}
 emit(kind,event){for(const listener of [...this.listeners.get(kind)??[]])listener(event);}
 reply(message,content,kind='return'){this.emit('message',{data:{kind,uuid:message.uuid,content}});}
 last(kind){return this.messages.findLast(message=>message.kind===kind);}
 count(kind){return this.messages.filter(message=>message.kind===kind).length;}
}
const request={model:id,messages:[{role:'user',content:'Rewrite this text.'}],stream:true};
const chunk={choices:[{delta:{content:'Rewritten text.'},finish_reason:null}]};
async function loadedFixture(chunks=[chunk,undefined]){
 const worker=new FakeWorker();
 const client=new BrowserModelClient(worker,{logLevel:'WARN'});
 worker.responder=message=>{
  if(message.kind==='setLogLevel')return;
  queueMicrotask(()=>worker.reply(message,message.kind==='completionStreamNextChunk'?chunks.shift():null));
 };
 await client.reload(id,{context_window_size:4096});
 return {client,worker};
}

test('cache URLs and version match the installed authoritative WebLLM model records',async()=>{
 const pkg=JSON.parse(await readFile(new URL('../node_modules/@mlc-ai/web-llm/package.json',import.meta.url),'utf8'));
 assert.equal(pkg.version,'0.2.86','Review the worker protocol and cache paths before upgrading WebLLM.');
 const source=await readFile(new URL('../node_modules/@mlc-ai/web-llm/lib/index.js',import.meta.url),'utf8');
 for(const [modelId,artifacts] of Object.entries(browserModelArtifacts)){
  assert.ok(source.includes(`model_id: "${modelId}"`));
  assert.ok(source.includes(`model: "${artifacts.modelUrl.replace(/\/resolve\/main\/$/,'')}"`));
  assert.ok(source.includes(`"/${artifacts.modelLib.split('/').at(-1)}"`));
 }
 assert.ok(source.includes('const modelVersion = "v0_2_86/base"'));
 assert.ok(source.includes('const TENSOR_CACHE_MANIFEST_FILENAME = "tensor-cache.json"'));
});

test('reload and stream payloads retain the upstream model/options protocol',async()=>{
 const {client,worker}=await loadedFixture();
 assert.deepEqual(worker.last('reload').content,{modelId:[id],chatOpts:[{context_window_size:4096}]});
 const stream=await client.chat.completions.create(request);
 const init=worker.last('chatCompletionStreamInit').content;
 assert.deepEqual(init,{request,selectedModelId:id,streamId:init.streamId,modelId:[id],chatOpts:[{context_window_size:4096}]});
 assert.equal(typeof init.streamId,'string');
 const output=[];for await(const value of stream)output.push(value);
 assert.deepEqual(output,[chunk]);
 assert.equal(worker.count('completionStreamNextChunk'),2);
 assert.equal(worker.count('completionStreamReturn'),0,'Upstream already removes exhausted streams.');
 client.dispose();
});

test('a stream closed before its first next releases the worker-side iterator once',async()=>{
 const {client,worker}=await loadedFixture();
 const stream=await client.chat.completions.create(request);
 await stream.return();await stream.return();
 assert.equal(worker.count('completionStreamNextChunk'),0);
 assert.equal(worker.count('completionStreamReturn'),1);
 client.dispose();
});

test('breaking a live stream releases its worker lock exactly once',async()=>{
 const {client,worker}=await loadedFixture();
 const stream=await client.chat.completions.create(request);
 for await(const value of stream){assert.deepEqual(value,chunk);break;}
 assert.equal(worker.count('completionStreamReturn'),1);
 client.dispose();
});

test('a throw before first next also closes the unused worker stream',async()=>{
 const {client,worker}=await loadedFixture();
 const stream=await client.chat.completions.create(request);
 await assert.rejects(stream.throw(new Error('Stop now')),/Stop now/);
 assert.equal(worker.count('completionStreamReturn'),1);
 client.dispose();
});

test('a canceled pending chunk serializes return behind next then releases the worker',async()=>{
 const {client,worker}=await loadedFixture();
 const stream=await client.chat.completions.create(request);
 worker.responder=message=>{if(message.kind!=='completionStreamNextChunk')queueMicrotask(()=>worker.reply(message,null));};
 const next=stream.next();
 const closing=stream.return();
 assert.equal(worker.count('completionStreamReturn'),0);
 client.interruptGenerate();
 worker.reply(worker.last('completionStreamNextChunk'),chunk);
 await next;await closing;
 assert.equal(worker.count('interruptGenerate'),1);
 assert.equal(worker.count('completionStreamReturn'),1);
 client.dispose();
});

test('worker error rejects a pending load and removes listeners',async()=>{
 const worker=new FakeWorker(),client=new BrowserModelClient(worker);
 const pending=client.reload(id);
 worker.emit('error',{message:'GPU failed'});
 await assert.rejects(pending,/GPU failed/);
 assert.ok([...worker.listeners.values()].every(listeners=>listeners.size===0));
 await assert.rejects(client.resetChat(),/GPU failed/);
});

test('message decoding failure rejects an active read without an unhandled cleanup rejection',async()=>{
 const {client,worker}=await loadedFixture();
 const stream=await client.chat.completions.create(request);
 worker.responder=()=>{};
 const pending=stream.next();
 worker.emit('messageerror',{});
 await assert.rejects(pending,/stopped unexpectedly/);
 await stream.return();
 assert.equal(worker.count('completionStreamReturn'),0);
});

test('dispose rejects concurrent pending requests and prevents stale responses reviving the client',async()=>{
 const worker=new FakeWorker(),client=new BrowserModelClient(worker);
 const first=client.reload(id),second=client.resetChat();
 client.dispose(new Error('Model load canceled'));
 await assert.rejects(first,/canceled/);await assert.rejects(second,/canceled/);
 worker.reply(worker.last('reload'),null);
 await assert.rejects(client.chat.completions.create(request),/canceled/);
 client.dispose();
});

test('postMessage failures reject their request and do not poison later requests',async()=>{
 const worker=new FakeWorker(),client=new BrowserModelClient(worker);
 worker.responder=()=>{throw new Error('Cannot clone request');};
 await assert.rejects(client.reload(id),/Cannot clone/);
 worker.responder=message=>queueMicrotask(()=>worker.reply(message,null));
 await client.reload(id);await client.resetChat();client.dispose();
});

test('remote errors become Error objects and generation requires the selected loaded model',async()=>{
 const worker=new FakeWorker(),client=new BrowserModelClient(worker);
 await assert.rejects(client.chat.completions.create(request),/Load a browser model/);
 const pending=client.reload(id);worker.reply(worker.last('reload'),'Error: Not enough GPU memory','throw');
 await assert.rejects(pending,error=>error instanceof Error&&/GPU memory/.test(error.message));
 worker.responder=message=>queueMicrotask(()=>worker.reply(message,null));
 await client.reload(id);
 await assert.rejects(client.chat.completions.create({...request,model:'other'}),/not loaded/);
 client.dispose();
});

test('progress is forwarded only while the client is active',()=>{
 const reports=[],worker=new FakeWorker(),client=new BrowserModelClient(worker,{initProgressCallback:value=>reports.push(value)});
 worker.emit('message',{data:{kind:'initProgressCallback',uuid:'',content:{progress:.3,text:'Loading model from cache'}}});
 client.dispose();
 worker.emit('message',{data:{kind:'initProgressCallback',uuid:'',content:{progress:1,text:'Done'}}});
 assert.equal(reports.length,1);assert.equal(reports[0].progress,.3);
});

function withGlobals(values,run){
 const previous=new Map(Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 return Promise.resolve().then(run).finally(()=>{for(const [key,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
}
const base=browserModelArtifacts[id].modelUrl,wasm=browserModelArtifacts[id].modelLib;
const modelUrl=name=>new URL(name,base).href;
function cacheFixture({shards=2,config=true,tokenizer=true,lib=true,manifest=true,records}={}){
 const contents=new Map([
  ['webllm/model',new Map()],['webllm/config',new Map()],['webllm/wasm',new Map()],
 ]);
 const model=contents.get('webllm/model');
 if(manifest)model.set(modelUrl('tensor-cache.json'),{records:records??[{dataPath:'params_shard_0.bin',nbytes:100},{dataPath:'params_shard_1.bin',nbytes:200}]});
 for(let i=0;i<shards;i++)model.set(modelUrl(`params_shard_${i}.bin`),'BODY MUST NOT BE READ');
 if(tokenizer)model.set(modelUrl('tokenizer.json'),'BODY MUST NOT BE READ');
 if(config)contents.get('webllm/config').set(modelUrl('mlc-chat-config.json'),{tokenizer_files:['tokenizer.json']});
 if(lib)contents.get('webllm/wasm').set(wasm,'BODY MUST NOT BE READ');
 const matched=[],opened=[];
 return {matched,opened,store:{
  async keys(){return [...contents.keys()];},
  async open(name){
   opened.push(name);assert.ok(contents.has(name),'Inspection must not create a missing cache.');const data=contents.get(name);
   return {async keys(){return [...data.keys()].map(url=>({url}));},async match(url){
    matched.push(url);const value=data.get(url);if(value===undefined)return undefined;
    assert.notEqual(value,'BODY MUST NOT BE READ','Never read the model/tokenizer/WASM bodies to inspect cache.');
    return new Response(JSON.stringify(value));
   }};
  },
 }};
}
const noNetwork=()=>{throw new Error('Cache inspection must never make a network request');};

test('complete cache verifies shards, tokenizer, config, and WASM without reading weights or fetching',async()=>{
 const fixture=cacheFixture();
 await withGlobals({caches:fixture.store,fetch:noNetwork},async()=>{
  assert.deepEqual(await inspectModelCache(id),{status:'cached',cachedBytes:300,totalBytes:300,cachedShards:2,totalShards:2});
  assert.deepEqual(fixture.matched.sort(),[modelUrl('mlc-chat-config.json'),modelUrl('tensor-cache.json')].sort());
 });
});

test('partial downloads preserve cached shard sizes for reuse feedback',async()=>{
 const fixture=cacheFixture({shards:1});
 await withGlobals({caches:fixture.store,fetch:noNetwork},async()=>{
  assert.deepEqual(await inspectModelCache(id),{status:'partial',cachedBytes:100,totalBytes:300,cachedShards:1,totalShards:2});
 });
});

test('weight-only cache is not falsely reported ready without ancillary artifacts',async()=>{
 for(const missing of ['config','tokenizer','lib']){
  const fixture=cacheFixture({[missing]:false});
  await withGlobals({caches:fixture.store,fetch:noNetwork},async()=>assert.equal((await inspectModelCache(id)).status,'partial'));
 }
});

test('empty browser storage stays empty and does not download metadata',async()=>{
 await withGlobals({caches:{async keys(){return [];},async open(){throw new Error('Unexpected cache creation');}},fetch:noNetwork},async()=>{
  assert.deepEqual(await inspectModelCache(id),{status:'empty',cachedBytes:0,totalBytes:null,cachedShards:0,totalShards:null});
 });
});

test('missing manifest retains honest partial status without inventing a total',async()=>{
 const fixture=cacheFixture({manifest:false});
 await withGlobals({caches:fixture.store,fetch:noNetwork},async()=>{
  const actual=await inspectModelCache(id);assert.equal(actual.status,'partial');assert.equal(actual.totalBytes,null);
 });
});

test('blocked cache storage and malformed manifests degrade without affecting loading',async()=>{
 const fixture=cacheFixture({records:[{dataPath:'x',nbytes:-1}]});
 for(const caches of [undefined,{async keys(){throw new Error('Access denied');}},fixture.store]){
  await withGlobals({caches,fetch:noNetwork},async()=>assert.equal((await inspectModelCache(id)).status,'unavailable'));
 }
});

test('persistent storage is requested only by the explicit persistence helper',async()=>{
 let calls=0;
 await withGlobals({navigator:{storage:{async persisted(){return false;},async persist(){calls++;return true;}}}},async()=>{
  assert.equal(calls,0);assert.equal(await requestModelCachePersistence(),'persistent');assert.equal(calls,1);
 });
});

test('an existing persistence grant is reused and denial does not block caching',async()=>{
 await withGlobals({navigator:{storage:{async persisted(){return true;},async persist(){throw new Error('Already granted');}}}},async()=>assert.equal(await requestModelCachePersistence(),'persistent'));
 await withGlobals({navigator:{storage:{async persisted(){return false;},async persist(){return false;}}}},async()=>assert.equal(await requestModelCachePersistence(),'best-effort'));
 await withGlobals({navigator:{}},async()=>assert.equal(await requestModelCachePersistence(),'unavailable'));
});
