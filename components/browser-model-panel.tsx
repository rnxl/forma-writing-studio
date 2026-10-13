"use client";
import { Cpu, Download, HardDrive, LoaderCircle, ShieldCheck, Square } from 'lucide-react';
import { browserModels,type BrowserModelId } from '../lib/browser-model-config';
import type { AdvancedPreferences } from '../lib/advanced-writing';
import type { ModelCacheInfo } from '../lib/browser-model-cache';
export type ModelStatus='idle'|'loading'|'ready'|'error';
type Props={status:ModelStatus;model:BrowserModelId;setModel:(id:BrowserModelId)=>void;progress:number;progressText:string;modelError:string;gpu:string;available:boolean|null;cache:ModelCacheInfo|null;load:()=>void;unload:()=>void;useCleanup:()=>void;close:()=>void;preferences:AdvancedPreferences;setPreferences:(p:AdvancedPreferences)=>void;busy:boolean};

export default function BrowserModelPanel(p:Props){
 const patch=(value:Partial<AdvancedPreferences>)=>p.setPreferences({...p.preferences,...value});
 const model=browserModels.find(m=>m.id===p.model)??browserModels[0];
 return <>
  <h2>AI settings</h2>
  <details className="model-setup" open={p.status!=='ready'}>
   <summary><Cpu size={16}/><strong>{model.name}</strong><span>{p.status==='ready'?'Loaded':p.status==='loading'?'Loading…':'Model setup'}</span></summary>
   <div className={`model-status ${p.available===false?'unavailable':''}`}><span>{p.gpu||'Checking WebGPU support…'}</span></div>
   <div className="model-choices" role="group" aria-label="Model size">{browserModels.map(m=><button key={m.id} className={p.model===m.id?'chosen':''} aria-pressed={p.model===m.id} disabled={p.status==='loading'||p.status==='ready'||p.busy} onClick={()=>p.setModel(m.id)}><strong>{m.name}</strong><p>{m.description}</p><span><HardDrive size={12}/>{m.memory}</span></button>)}</div>
   <p className="model-download-note">{p.cache?.status==='cached'?'Model files saved on this device. Loading reuses them, then prepares your GPU.':p.cache?.status==='partial'?`${(p.cache.cachedBytes/1e9).toFixed(2)} GB of model weights cached. Loading resumes with the missing files.`:'The first load downloads several GB from Hugging Face and MLC. Completed files are cached for later visits.'} Keep this tab open to reuse the loaded model. Your writing stays on this device.</p>
   {p.status==='loading'?<div className="model-progress" role="status"><div><LoaderCircle size={14} className="rotating"/><strong>Loading · {Math.round(p.progress*100)}%</strong><button className="text-button" onClick={p.unload}>Cancel</button></div><progress aria-label="Model loading progress" value={p.progress} max={1}/><p>{p.progressText}</p></div>:p.status==='ready'?<div className="model-ready"><ShieldCheck size={16}/><span>Ready · stays loaded between rewrites</span><button className="text-button" disabled={p.busy} onClick={p.unload}><Square size={11}/> Unload</button></div>:<button className="primary-button load-model" disabled={p.available!==true||p.busy} onClick={p.load}><Download size={14}/>{p.cache?.status==='cached'?'Load cached model':p.cache?.status==='partial'?'Resume download & load':p.status==='error'?'Retry model load':'Download & load model'}</button>}
   {p.modelError&&<p className="model-error" role="alert">{p.modelError}</p>}
   {(p.available===false||p.status==='error')&&<div className="cleanup-alternative"><p>Quick cleanup uses phrase rules and needs no model.</p><button className="quiet-button" disabled={p.busy} onClick={p.useCleanup}>Use quick cleanup · No AI</button></div>}
  </details>
  <h3 id="rewrite-strategy-heading">Rewrite strategy</h3>
  <div className="rewrite-strategies" role="group" aria-labelledby="rewrite-strategy-heading">
   <button className={p.preferences.rewriteStyle==='deep'?'chosen':''} aria-pressed={p.preferences.rewriteStyle==='deep'} disabled={p.busy} onClick={()=>patch({rewriteStyle:'deep'})}><strong>Deep</strong><span>Rebuild sentence structure and phrasing.</span></button>
   <button className={p.preferences.rewriteStyle==='balanced'?'chosen':''} aria-pressed={p.preferences.rewriteStyle==='balanced'} disabled={p.busy} onClick={()=>patch({rewriteStyle:'balanced'})}><strong>Balanced</strong><span>Stay closer to the original structure.</span></button>
  </div>
  <div className="preference-field rewrite-brief"><label htmlFor="rewrite-brief">Rewrite instructions <span>Optional · {p.preferences.rewriteBrief.length}/180</span></label><textarea id="rewrite-brief" disabled={p.busy} maxLength={180} value={p.preferences.rewriteBrief} onChange={e=>patch({rewriteBrief:e.target.value})} placeholder="e.g. Short sentences. Friendly, direct wording."/></div>
  <div className="preference-grid">
   <div className="preference-field"><label htmlFor="rewrite-dialect">Spelling</label><select id="rewrite-dialect" disabled={p.busy} value={p.preferences.dialect} onChange={e=>patch({dialect:e.target.value as AdvancedPreferences['dialect']})}><option value="preserve">Keep original</option><option value="us">US English</option><option value="uk">UK English</option></select></div>
   <div className="preference-field"><label htmlFor="rewrite-retry">Extra rewrite pass</label><select id="rewrite-retry" disabled={p.busy} value={p.preferences.retryMode} onChange={e=>patch({retryMode:e.target.value as AdvancedPreferences['retryMode']})}><option value="auto">Auto · more thorough</option><option value="off">Off · faster</option></select></div>
  </div>
  <p className="control-description">Auto may retry a draft that stays too close to the source. Off uses one pass.</p>
  <details className="advanced-options"><summary>Voice reference & optional typos</summary><label className="model-reference-label" htmlFor="voice-reference">Voice sample <span>Optional</span></label><textarea className="model-reference" id="voice-reference" value={p.preferences.voiceSample} disabled={p.busy} maxLength={800} placeholder="A short example of your writing…" onChange={e=>patch({voiceSample:e.target.value})}/><p className="control-description">Style context only; this does not train the model.</p><label className="toggle-row"><span>Occasional typo<small>1 in 10,000 eligible words · up to 2 per run</small></span><input type="checkbox" role="switch" disabled={p.busy} checked={p.preferences.imperfections} onChange={e=>patch({imperfections:e.target.checked})}/><i/></label><p className="control-description">Optional letter swaps are listed with the result. Protected text and numbers are excluded.</p></details>
  <div className="settings-actions"><span className="settings-note">AI preferences apply to the next rewrite.</span><button className="primary-button" onClick={p.close}>Done</button></div>
 </>;
}
