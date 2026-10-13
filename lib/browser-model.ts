import type { ChatCompletionChunk } from '@mlc-ai/web-llm';
import { BrowserModelClient } from './browser-model-client';
import type { Settings } from './writing';
import { browserModels,checkBrowserGPU,type BrowserModelId } from './browser-model-config';
export { browserModels,checkBrowserGPU,type BrowserModelId } from './browser-model-config';
import { protectForModel,protectedReferences,planDocumentSections,assessRewriteQuality,makeRewritePrompt,makeRewriteUserMessage,rewriteValidationFeedback,generationTokenBudget,normalizeModelOutput,normalizeAdvancedPreferences,assertComplete,wordingMetrics,structureMetrics,shouldRetryRewrite,selectRewriteCandidate,restoreProtected,addRareTypos,type AdvancedPreferences,type Span } from './advanced-writing';

// Development diagnostics contain measurements and rejection reasons only,
// never the user's document or generated text. Disabled in production builds.
const debugRewrite=(event:string,detail:Record<string,unknown>)=>{
 if((import.meta as ImportMeta&{env?:{DEV?:boolean}}).env?.DEV)console.debug('[Forma rewrite]',event,JSON.stringify(detail));
};

export class BrowserRewriter {
 constructor(private onUnavailable?:()=>void){}
 private engine:BrowserModelClient|null=null;
 private worker:Worker|null=null;
 private epoch=0;
 private generation=0;
 private loadingReject:((reason:Error)=>void)|null=null;
 private generationReject:((reason:Error)=>void)|null=null;
 private generating=false;
 loadedModel:BrowserModelId|null=null;

 async load(id:BrowserModelId,onProgress:(progress:number,text:string)=>void){
  if(this.engine&&this.loadedModel===id){onProgress(1,'Model already loaded.');return;}
  if(!browserModels.some(model=>model.id===id))throw new Error('This model is unavailable in the installed browser runtime.');
  this.dispose();const epoch=this.epoch;
  const canceled=new Promise<never>((_,reject)=>{this.loadingReject=reject;});
  // Attach immediately, even if import or GPU discovery fails before the race below.
  canceled.catch(()=>{});
  try{
   const support=await Promise.race([checkBrowserGPU(),canceled]);if(!support.available)throw new Error(support.reason);
   const {default:ModelWorker}=await Promise.race([import('./model.worker?worker'),canceled]);
   if(epoch!==this.epoch)throw new Error('Model loading canceled.');
   this.worker=new ModelWorker();
   const fail=(event:Event)=>{if(epoch===this.epoch){const detail=event instanceof ErrorEvent&&event.message?` ${event.message.slice(0,180)}`:'';this.dispose(new Error(`The browser model worker stopped unexpectedly.${detail} Reload the model and try again.`));}};
   this.worker.addEventListener('error',fail);
   this.worker.addEventListener('messageerror',fail);
   this.engine=new BrowserModelClient(this.worker,{logLevel:'WARN',initProgressCallback:r=>{if(epoch===this.epoch)onProgress(r.progress,r.text);}});
   await Promise.race([this.engine.reload(id,{context_window_size:4096}),canceled]);
   if(epoch!==this.epoch)throw new Error('Model loading canceled.');
   this.loadedModel=id;
  }catch(error){if(epoch===this.epoch)this.dispose();throw error;}
  finally{if(epoch===this.epoch)this.loadingReject=null;}
 }
 cancel(){
  this.generation++;this.generationReject?.(new Error('Rewrite canceled.'));
  if(this.generating)try{this.engine?.interruptGenerate();}catch{this.dispose(new Error('The browser engine stopped responding. Reload the model and try again.'));}
 }
 dispose(reason=new Error('Model unloaded. Load a browser model before rewriting.')){
  const wasLoaded=!!this.loadedModel;
  this.epoch++;this.generation++;
  this.loadingReject?.(reason);this.generationReject?.(reason);
  this.loadingReject=null;this.generationReject=null;
  this.engine?.dispose(reason);this.worker?.terminate();this.worker=null;this.engine=null;this.loadedModel=null;this.generating=false;
  if(wasLoaded)this.onUnavailable?.();
 }

 async rewrite(source:string,settings:Settings,preferences:AdvancedPreferences,selection:Span|null,onProgress:(done:number,total:number,stage?:string)=>void){
  const engine=this.engine;if(!engine||!this.loadedModel)throw new Error('Load a browser model before rewriting.');
  if(this.generating)throw new Error('The previous generation is still stopping. Please try again in a moment.');
  this.generating=true;const job=++this.generation,epoch=this.epoch;
  const canceled=new Promise<never>((_,reject)=>{this.generationReject=reject;});
  canceled.catch(()=>{});
  let pendingStream:Promise<AsyncIterable<ChatCompletionChunk>>|null=null;
  let iterator:AsyncIterator<ChatCompletionChunk>|null=null;
  const ensureActive=()=>{if(job!==this.generation||epoch!==this.epoch)throw new Error('Rewrite canceled.');};
  try{
   preferences=normalizeAdvancedPreferences(preferences);
   const plan=protectForModel(source,settings,selection);
   // Leave room for protected-reference context and a complete second draft.
   const sections=planDocumentSections(plan.masked,1200,1200);
   const total=sections.filter(s=>s.editable).length;
   const style=preferences.rewriteStyle??'deep',seed=crypto.getRandomValues(new Uint32Array(1))[0];
   let done=0,combined='',previous='',retriedSections=0,weakSections=0,weightedChanges=0,editableWordCount=0;onProgress(0,total,'Preparing paragraphs');
   const draft=async(text:string,context:string,pass:'draft'|'retry',feedback='')=>{
    ensureActive();
    const system=makeRewritePrompt(settings,preferences.voiceSample,context,style,pass,protectedReferences(plan,text),preferences);
    const user=makeRewriteUserMessage(text,style,pass,feedback);
    // WebLLM resets from these complete system/user messages internally.
    // An explicit reset here would clear the same KV cache a second time.
    pendingStream=engine.chat.completions.create({
     model:this.loadedModel!,messages:[{role:'system',content:system},{role:'user',content:user}],
     stream:true,stream_options:{include_usage:true},temperature:pass==='retry'?0.8:0.7,top_p:0.8,max_tokens:generationTokenBudget(system,user),extra_body:{enable_thinking:false},seed:(seed+done*2+(pass==='retry'?1:0))>>>0,
    });
    const chunks=await Promise.race([pendingStream,canceled]);
    iterator=chunks[Symbol.asyncIterator]();pendingStream=null;ensureActive();
    let content='',finish:string|null|undefined,chunkCount=0;
    while(true){
     const next=await Promise.race([iterator.next(),canceled]);ensureActive();
     if(next.done){iterator=null;break;}
     if(next.value.usage)debugRewrite('inference-usage',{section:done+1,pass,usage:next.value.usage});
     const choice=next.value.choices[0];content+=choice?.delta.content??'';if(choice?.finish_reason)finish=choice.finish_reason;
     if(++chunkCount%12===0){const words=content.replace(/\[\[KEEP_[A-Z]+_\d+\]\]/g,' ').match(/\S+/g)?.length??0;onProgress(done,total,`${pass==='retry'?'Rebuilding draft':'Drafting paragraph'} · ${words} words`);}
    }
    ensureActive();
    try{
     content=normalizeModelOutput(text,content,plan.values);assertComplete(text,content,finish);
     // Apply the same length/detail guards before deciding whether to retry.
     content=selectRewriteCandidate(text,[content],style,settings.mode==='Concise',plan.values).text;
     debugRewrite('attempt-complete',{section:done+1,pass,finish,...wordingMetrics(text,content),...structureMetrics(text,content,plan.values)});
    }catch(error){debugRewrite('attempt-rejected',{section:done+1,pass,finish,...wordingMetrics(text,content),...structureMetrics(text,content,plan.values),reason:error instanceof Error?error.message:'Validation failed'});throw error;}
    return content;
   };
   for(let index=0;index<sections.length;index++){
    const section=sections[index];
    ensureActive();if(!section.editable){combined+=section.text;continue;}
    const next=sections.slice(index+1).find(s=>s.editable)?.text??'';
    const context=`Before: ${previous.slice(-110)} After: ${next.slice(0,100)}`;
    onProgress(done,total,style==='deep'?'Rebuilding paragraph expression':'Rewriting paragraph');
    const candidates:string[]=[],passes:('draft'|'retry')[]=[];let validationError:unknown;
    try{candidates.push(await draft(section.text,context,'draft'));passes.push('draft');}catch(error){
     ensureActive();if(iterator||pendingStream)throw error;
     validationError=error;
    }
    if(preferences.retryMode==='auto'&&(!candidates.length||shouldRetryRewrite(section.text,candidates[0],style,plan.values))){
     retriedSections++;onProgress(done,total,candidates.length?'Draft stayed close to the source · trying a deeper rewrite':'Draft failed preservation checks · trying again');
     try{candidates.push(await draft(section.text,context,'retry',rewriteValidationFeedback(validationError,section.text)));passes.push('retry');}catch(error){
      ensureActive();
      // Keep a complete initial draft when the retry violates protections or
      // stops early. Worker/runtime failures still invalidate the whole run.
      if(iterator||pendingStream)throw error;
      validationError=error;
     }
    }
    if(!candidates.length)throw validationError??new Error('Neither draft met the rewrite requirements. Your previous result is unchanged.');
    const chosen=selectRewriteCandidate(section.text,candidates,style,settings.mode==='Concise',plan.values);
    debugRewrite('candidate-selected',{section:done+1,index:chosen.index,pass:passes[chosen.index],candidates:candidates.length,...chosen.metrics,...structureMetrics(section.text,chosen.text,plan.values)});
    if(shouldRetryRewrite(section.text,chosen.text,style,plan.values))weakSections++;
    weightedChanges+=chosen.metrics.changedPercent*chosen.metrics.sourceWords;editableWordCount+=chosen.metrics.sourceWords;
    combined+=chosen.text;previous=chosen.text;onProgress(++done,total,'Paragraph complete');
   }
   ensureActive();
   const changedPercent=editableWordCount?weightedChanges/editableWordCount:0;
   // Returning a copy as a completed rewrite replaces useful prior work. Check
   // editable prose before optional typos so incidental variation cannot pass.
   const quality=assessRewriteQuality(plan.masked,combined,style,plan.values);
   if(editableWordCount>=12&&changedPercent<5){
    const suggestion=preferences.retryMode==='off'
     ?'Turn on Auto under Extra rewrite pass, or adjust your writing brief.'
     :'Try a different writing brief or rewrite a smaller selection.';
    throw new Error(`The model made almost no wording changes, so no new rewrite was saved. ${suggestion}`);
   }
   const altered=preferences.imperfections?addRareTypos(combined,seed):{text:combined,changes:[],seed,eligible:0};
   return {text:restoreProtected(altered.text,plan),model:this.loadedModel,typos:altered.changes,seed,sections:total,quality:{changedPercent:Math.round(changedPercent),retriedSections,sections:total,weakSections,meetsRequestedDepth:quality.meetsRequestedDepth}};
  }finally{
   // Closing a worker stream releases WebLLM's model lock. Bound cleanup so a
   // crashed or stalled worker cannot leave every subsequent rewrite blocked.
   if(epoch===this.epoch&&(iterator||pendingStream)){
    // These values are assigned inside draft(); TypeScript cannot follow those
    // closure writes when narrowing this outer cleanup branch.
    const activeIterator=iterator as AsyncIterator<ChatCompletionChunk>|null;
    const openingStream=pendingStream as Promise<AsyncIterable<ChatCompletionChunk>>|null;
    const close=Promise.resolve().then(async()=>{
     if(activeIterator||openingStream){const stream=activeIterator??(await openingStream!)[Symbol.asyncIterator]();await stream.return?.();}
    }).then(()=>true,()=>false);
    let timer:ReturnType<typeof setTimeout>|undefined;
    const closed=await Promise.race([close,new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),1500);})]);
    if(timer)clearTimeout(timer);
    if(!closed&&epoch===this.epoch)this.dispose(new Error('The browser engine stopped responding. Reload the model and try again.'));
   }
   if(epoch===this.epoch){this.generating=false;this.generationReject=null;}
  }
 }
}
