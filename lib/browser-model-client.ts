import type { ChatCompletionChunk, ChatCompletionRequestStreaming, ChatOptions, InitProgressReport, LogLevel, WorkerRequest, WorkerResponse } from '@mlc-ai/web-llm';

// The small frontend subset of WebLLM 0.2.86's worker protocol used by Forma.
// Keep inference/validation in the upstream WebWorkerMLCEngineHandler. Importing
// its monolithic runtime on this side would download and parse it a second time.
// Review this contract and its mock tests whenever the pinned package changes.
export class BrowserModelClient {
 private worker:Worker;
 private pending=new Map<string,{resolve:(value:unknown)=>void;reject:(error:Error)=>void}>();
 private stopped:Error|null=null;
 private modelId:string[]|undefined;
 private chatOpts:ChatOptions[]|undefined;
 private onProgress?: (report:InitProgressReport)=>void;
 readonly chat={completions:{create:(request:ChatCompletionRequestStreaming)=>this.createStream(request)}};

 constructor(worker:Worker,options:{initProgressCallback?:(report:InitProgressReport)=>void;logLevel?:LogLevel}={}){
  this.worker=worker;this.onProgress=options.initProgressCallback;
  worker.addEventListener('message',this.receive);
  worker.addEventListener('error',this.fail);
  worker.addEventListener('messageerror',this.fail);
  if(options.logLevel)try{worker.postMessage({kind:'setLogLevel',uuid:crypto.randomUUID(),content:options.logLevel} satisfies WorkerRequest);}catch(error){this.dispose(asError(error));throw error;}
 }

 private receive=(event:MessageEvent<WorkerResponse>)=>{
  if(this.stopped)return;
  const message=event.data;
  if(!message||typeof message!=='object')return;
  if(message.kind==='initProgressCallback'){this.onProgress?.(message.content);return;}
  if(message.kind!=='return'&&message.kind!=='throw')return;
  const request=this.pending.get(message.uuid);
  // A late response may arrive after disposal or an interrupted request.
  if(!request)return;
  this.pending.delete(message.uuid);
  if(message.kind==='throw')request.reject(asError(message.content));
  else request.resolve(message.content);
 };
 private fail=(event:Event)=>{
  const detail='message' in event&&typeof event.message==='string'?` ${event.message.slice(0,180)}`:'';
  this.dispose(new Error(`The browser model worker stopped unexpectedly.${detail} Reload the model and try again.`));
 };
 private request<T>(kind:WorkerRequest['kind'],content:WorkerRequest['content']):Promise<T>{
  if(this.stopped)return Promise.reject(this.stopped);
  const uuid=crypto.randomUUID();
  return new Promise<T>((resolve,reject)=>{
   this.pending.set(uuid,{resolve:value=>resolve(value as T),reject});
   try{this.worker.postMessage({kind,uuid,content} satisfies WorkerRequest);}
   catch(error){this.pending.delete(uuid);reject(asError(error));}
  });
 }

 async reload(id:string,options?:ChatOptions){
  const modelId=[id],chatOpts=options===undefined?undefined:[options];
  await this.request('reload',{modelId,chatOpts});
  if(this.stopped)throw this.stopped;
  this.modelId=modelId;this.chatOpts=chatOpts;
 }
 async resetChat(keepStats=false,modelId?:string){await this.request('resetChat',{keepStats,modelId});}
 interruptGenerate(){
  // Worker acknowledgement is intentionally fire-and-forget; failures are
  // surfaced by the active stream or worker lifecycle, never as an unhandled rejection.
  void this.request('interruptGenerate',null).catch(()=>{});
 }
 dispose(reason=new Error('The browser model was unloaded.')){
  if(this.stopped)return;
  this.stopped=reason;this.modelId=undefined;this.chatOpts=undefined;
  this.worker.removeEventListener('message',this.receive);
  this.worker.removeEventListener('error',this.fail);
  this.worker.removeEventListener('messageerror',this.fail);
  for(const request of this.pending.values())request.reject(reason);
  this.pending.clear();this.onProgress=undefined;
  // BrowserRewriter owns worker.terminate(), including cancellation during load.
 }

 private async createStream(request:ChatCompletionRequestStreaming):Promise<AsyncIterableIterator<ChatCompletionChunk>>{
  if(this.stopped)throw this.stopped;
  if(!this.modelId)throw new Error('Load a browser model before rewriting.');
  if(request.stream!==true)throw new Error('Forma requires a streaming rewrite request.');
  const selectedModelId=request.model??this.modelId[0];
  if(!this.modelId.includes(selectedModelId))throw new Error('The requested model is not loaded.');
  const streamId=crypto.randomUUID();
  await this.request('chatCompletionStreamInit',{request,selectedModelId,streamId,modelId:this.modelId,chatOpts:this.chatOpts});
  if(this.stopped)throw this.stopped;
  let complete=false,closing:Promise<void>|undefined;
  const close=()=>closing??=(async()=>{
   if(complete)return;
   complete=true;
   if(!this.stopped)await this.request('completionStreamReturn',{streamId});
  })();
  const nextChunk=()=>this.request<ChatCompletionChunk|undefined>('completionStreamNextChunk',{streamId});
  // Native generators serialize next/return/throw. The explicit wrappers also
  // release a worker stream when it is closed before the first next() call.
  const iterator=(async function*(){
   try{
    while(!complete){
     const chunk=await nextChunk();
     if(chunk===undefined||chunk===null){complete=true;return;}
     yield chunk;
    }
   }finally{await close();}
  })();
  const finish=iterator.return.bind(iterator),raise=iterator.throw.bind(iterator);
  iterator.return=value=>finish(value).finally(close);
  iterator.throw=error=>raise(error).finally(close);
  return iterator;
 }
}

function asError(value:unknown):Error{
 return value instanceof Error?value:new Error(typeof value==='string'?value:'The browser model request failed.');
}
