import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';
const handler=new WebWorkerMLCEngineHandler();
const development=(import.meta as ImportMeta&{env?:{DEV?:boolean}}).env?.DEV===true;
let requestKind='unknown';
if(development){
 const handleTask=handler.handleTask.bind(handler);
 handler.handleTask=(uuid,task)=>{
  const kind=requestKind;
  return handleTask(uuid,async()=>{
   try{return await task();}catch(error){
    // Upstream returns only error.toString() to the frontend. Keep diagnostic
    // stack frames in local development without logging requests or messages.
    const frames=error instanceof Error?error.stack?.split('\n').filter(line=>/^\s*at\s/.test(line)).slice(0,12).join('\n'):undefined;
    console.error('[Forma worker failure]',JSON.stringify({kind,frames:frames??'No stack available'}));
    throw error;
   }
  });
 };
}
self.onmessage=(event:MessageEvent)=>{
 if(development){
  const kind=event.data?.kind;
  requestKind=['reload','resetChat','chatCompletionStreamInit','completionStreamNextChunk','completionStreamReturn','interruptGenerate','unload'].includes(kind)?kind:'other';
 }
 handler.onmessage(event);
};
