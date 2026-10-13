// Lightweight metadata and capability checks are safe in the initial UI bundle.
// Keep model runtime and worker imports out of this module.
export const browserModels=[
 {id:'Qwen3-4B-q4f16_1-MLC',name:'Qwen3 · 4B',description:'Smaller download and lower memory use',memory:'About 3.4 GB GPU memory'},
 {id:'Qwen3-8B-q4f16_1-MLC',name:'Qwen3 · 8B',description:'Larger model for more demanding rewrites',memory:'About 5.7 GB GPU memory'},
] as const;
export type BrowserModelId=typeof browserModels[number]['id'];
type GPU={requestAdapter:()=>Promise<{features:{has:(name:string)=>boolean}}|null>};
export async function checkBrowserGPU(){
 const gpu=typeof navigator==='undefined'?undefined:(navigator as Navigator&{gpu?:GPU}).gpu;
 if(!gpu)return {available:false,reason:'WebGPU is unavailable here. Open Forma in a recent Chrome or Edge browser with graphics acceleration enabled.'};
 const adapter=await gpu.requestAdapter();
 if(!adapter)return {available:false,reason:'This browser could not access a compatible GPU. The phrase editor is still available.'};
 if(!adapter.features.has('shader-f16'))return {available:false,reason:'Your GPU does not support the precision required by these models. The phrase editor is still available.'};
 return {available:true,reason:'WebGPU is available. Model loading will check whether enough GPU memory is available.'};
}
