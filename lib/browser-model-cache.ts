import { browserModelArtifacts,type BrowserModelId } from './browser-model-config';

export type ModelCacheInfo={
 status:'cached'|'partial'|'empty'|'unavailable';
 cachedBytes:number;
 totalBytes:number|null;
 cachedShards:number;
 totalShards:number|null;
};
const empty:ModelCacheInfo={status:'empty',cachedBytes:0,totalBytes:null,cachedShards:0,totalShards:null};
const scopes=['webllm/model','webllm/config','webllm/wasm'] as const;
const metadataLimit=4*1024*1024;

// Inspect existing Cache API entries only. Do not fetch missing metadata, read
// multi-GB shard bodies, create caches, or import WebLLM on the main thread.
export async function inspectModelCache(id:BrowserModelId):Promise<ModelCacheInfo>{
 try{
  if(typeof caches==='undefined')return {...empty,status:'unavailable'};
  const artifacts=browserModelArtifacts[id];
  if(!artifacts)return {...empty,status:'unavailable'};
  const names=await caches.keys();
  const opened=await Promise.all(scopes.map(scope=>names.includes(scope)?caches.open(scope):undefined));
  const [modelCache,configCache]=opened;
  const allKeys=await Promise.all(opened.map(cache=>cache?cache.keys():[]));
  const [models,configs,wasms]=allKeys.map(keys=>new Set(keys.map(request=>request.url)));
  const base=artifacts.modelUrl;
  const anyCached=[...models,...configs].some(url=>url.startsWith(base))||wasms.has(artifacts.modelLib);
  const manifestUrl=new URL('tensor-cache.json',base).href;
  const configUrl=new URL('mlc-chat-config.json',base).href;
  const [manifest,config]=await Promise.all([
   modelCache&&models.has(manifestUrl)?readMetadata(await modelCache.match(manifestUrl)):null,
   configCache&&configs.has(configUrl)?readMetadata(await configCache.match(configUrl)):null,
  ]);
  const records=manifest?.records;
  if(!Array.isArray(records)||!records.length||records.length>10000)return {...empty,status:anyCached?'partial':'empty'};
  let totalBytes=0,cachedBytes=0,cachedShards=0;
  const seen=new Set<string>();
  for(const record of records){
   if(!record||typeof record!=='object'||typeof record.dataPath!=='string'||!Number.isSafeInteger(record.nbytes)||record.nbytes<=0)throw new Error('Invalid cached model manifest.');
   const url=new URL(record.dataPath,base).href;
   if(seen.has(url))throw new Error('Duplicate cached model shard.');
   seen.add(url);totalBytes+=record.nbytes;
   if(!Number.isSafeInteger(totalBytes))throw new Error('Invalid cached model size.');
   if(models.has(url)){cachedBytes+=record.nbytes;cachedShards++;}
  }
  const files=config?.tokenizer_files;
  const tokenizer=Array.isArray(files)?files.includes('tokenizer.json')?'tokenizer.json':files.includes('tokenizer.model')?'tokenizer.model':null:null;
  const complete=cachedShards===records.length&&!!tokenizer&&models.has(new URL(tokenizer,base).href)&&wasms.has(artifacts.modelLib);
  return {status:complete?'cached':'partial',cachedBytes,totalBytes,cachedShards,totalShards:records.length};
 }catch{return {...empty,status:'unavailable'};}
}

async function readMetadata(response:Response|undefined):Promise<Record<string,unknown>|null>{
 if(!response)return null;
 const length=Number(response.headers.get('Content-Length'));
 if(Number.isFinite(length)&&length>metadataLimit)return null;
 const text=await response.text();
 if(text.length>metadataLimit)return null;
 const value:unknown=JSON.parse(text);
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
}

// Invoke from an explicit load action, never on page mount. A denied request is
// harmless: the existing best-effort model cache is still reused by WebLLM.
export async function requestModelCachePersistence():Promise<'persistent'|'best-effort'|'unavailable'>{
 try{
  if(typeof navigator==='undefined'||!navigator.storage)return 'unavailable';
  const storage=navigator.storage;
  if(await storage.persisted?.())return 'persistent';
  if(!storage.persist)return 'best-effort';
  return await storage.persist()?'persistent':'best-effort';
 }catch{return 'unavailable';}
}
