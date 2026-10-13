export type Mode = "Natural" | "Professional" | "Casual" | "Concise";
export type Settings = { mode: Mode; strength: number; contractions: boolean; protectQuotes: boolean; protectedTerms: string; };
export const defaults: Settings = { mode: "Natural", strength: 60, contractions: true, protectQuotes: true, protectedTerms: "" };
export const sample = "In order to build meaningful connections with your audience, it is essential to communicate in a clear and authentic manner. However, it is important to note that finding your unique voice can be a challenging endeavor.\n\nBy utilizing simple language and taking into consideration the needs of your readers, you can create content that resonates. Furthermore, a diverse range of perspectives can facilitate a deeper understanding of the topic at hand.\n\nAt the end of the day, great writing is not about sounding impressive. It is about making someone feel understood.";
const rules: [string, string, number][] = [
 ["in order to", "to", 0], ["a clear and authentic manner", "a clear, authentic way", 0],
 ["in a timely manner", "on time", 0], ["at this point in time", "now", 0],
 ["at the present time", "now", 0], ["in the event that", "if", 0],
 ["due to the fact that", "because", 0], ["despite the fact that", "although", 0],
 ["for the purpose of", "for", 0], ["in the near future", "soon", 0],
 ["on a daily basis", "daily", 0], ["prior to", "before", 0], ["subsequent to", "after", 0],
 ["utilizing", "using", 0], ["utilized", "used", 0], ["utilizes", "uses", 0], ["utilize", "use", 0],
 ["a diverse range of", "a range of", 35], ["taking into consideration", "considering", 35],
 ["take into consideration", "consider", 35], ["takes into consideration", "considers", 35],
 ["has the ability to", "can", 35], ["have the ability to", "can", 35],
 ["a challenging endeavor", "a challenge", 35], ["the topic at hand", "the topic", 35],
 ["furthermore", "also", 35], ["moreover", "also", 35],
 ["commence", "begin", 65], ["commenced", "began", 65],
 ["a large number of", "many", 65], ["a small number of", "a few", 65],
 ["in close proximity to", "near", 65], ["with regard to", "about", 65],
 ["with respect to", "about", 65], ["in spite of the fact that", "although", 65],
 ["at the end of the day", "ultimately", 65],
];
const shorteners = ["it is important to note that ", "it should be noted that ", "it is worth mentioning that ", "as a matter of fact, ", "in actual fact, "];
const contracts: [string,string][] = [["it is","it's"],["it will","it'll"],["that is","that's"],["there is","there's"],["you are","you're"],["you will","you'll"],["we are","we're"],["we will","we'll"],["they are","they're"],["do not","don't"],["does not","doesn't"],["did not","didn't"],["cannot","can't"],["is not","isn't"],["are not","aren't"],["will not","won't"],["have not","haven't"],["has not","hasn't"]];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const casing = (from: string, to: string) => from === from.toUpperCase() ? to.toUpperCase() : /^[A-Z]/.test(from) ? to.charAt(0).toUpperCase()+to.slice(1) : to;

export function rewrite(input: string, settings: Settings, selection?: {start:number;end:number}|null) {
 const vault: string[] = [];
 const mask = (s: string) => { vault.push(s); return `\uE000${vault.length-1}\uE001`; };
 const protectedTerms = settings.protectedTerms.split(/[,\n]/).map(s=>s.trim()).filter(Boolean).sort((a,b)=>b.length-a.length);
 // Discover ranges on the untouched input, then merge overlaps so a URL within a quote
 // and a selection within a protected phrase cannot defeat the protection.
 const spans: {start:number;end:number}[]=[];
 const protect=(pattern:RegExp)=>{for(const m of input.matchAll(pattern))spans.push({start:m.index!,end:m.index!+m[0].length});};
 protect(/https?:\/\/[^\s"'<>]+|`[^`]+`|\[[^\]]+\]/g);
 if(settings.protectQuotes)protect(/"[^"]+"|“[^”]+”|‘[^’]+’|(?<![\p{L}\p{N}])'[\s\S]*?'(?![\p{L}\p{N}])/gu);
 for(const term of protectedTerms)protect(new RegExp(escape(term),"gi"));
 if(selection){if(selection.start>0)spans.push({start:0,end:selection.start});if(selection.end<input.length)spans.push({start:selection.end,end:input.length});}
 spans.sort((a,b)=>a.start-b.start);
 const merged:typeof spans=[];
 for(const span of spans){const last=merged[merged.length-1];if(last&&span.start<last.end)last.end=Math.max(last.end,span.end);else merged.push({...span});}
 let text="",cursor=0;
 for(const span of merged){text+=input.slice(cursor,span.start)+mask(input.slice(span.start,span.end));cursor=span.end;}
 text+=input.slice(cursor);
 let changes = 0;
 const replace = (from:string,to:string) => {
  text = text.replace(new RegExp(`\\b${escape(from)}\\b`,"gi"), m=> { changes++; return casing(m,to); });
 };
 if (settings.mode === "Concise" || settings.strength >= 65) {
  for (const phrase of shorteners) text = text.replace(new RegExp(`\\b${escape(phrase)}([a-z]?)`,"gi"),(m,next)=>{changes++;return /^[A-Z]/.test(m)?next.toUpperCase():next;});
 }
 for(const [a,b,threshold] of rules) if(settings.strength >= threshold) replace(a,b);
 if(settings.mode === "Professional") {
  // 's can mean is or has. Keep ambiguous contractions intact.
  for(const [a,b] of contracts) if(!["it's","that's","there's"].includes(b))replace(b,a);
 } else if(settings.contractions) {
  for(const [a,b] of contracts) {
   if(a.includes("not"))replace(a,b);
   else text=text.replace(new RegExp(`\\b${escape(a)}\\b(?=[ \\t]+[a-z])`,"gi"),m=>{changes++;return casing(m,b);});
  }
 }
 for(let i=vault.length-1;i>=0;i--) text = text.replaceAll(`\uE000${i}\uE001`,vault[i]);
 return { text, changes };
}

export function analyze(text: string) {
 const words = text.match(/\b[\p{L}\p{N}]+(?:['’][\p{L}]+)?\b/gu) ?? [];
 const sentences = text.trim() ? text.trim().split(/[.!?]+(?:\s|$)|\n+/).filter(s=>s.trim()) : [];
 const lengths = sentences.map(s=>(s.match(/\b[\p{L}\p{N}]+(?:['’][\p{L}]+)?\b/gu)??[]).length);
 const syllables = words.reduce((n,w)=>{ const clean=w.toLowerCase().replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/," "); return n+Math.max(1,(clean.match(/[aeiouy]+/g)||[]).length); },0);
 const average = sentences.length ? words.length/sentences.length : 0;
 const grade = words.length ? Math.max(1, Math.min(18, Math.round(0.39*average+11.8*syllables/words.length-15.59))) : 0;
 const lower=words.map(w=>w.toLowerCase());
 const counts: Record<string,number>={};
 for(let i=0;i<lower.length-2;i++){const p=lower.slice(i,i+3).join(" ");counts[p]=(counts[p]||0)+1;}
 const repeated=Object.entries(counts).filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,4);
 return { words:words.length, sentences:sentences.length, average:Math.round(average), grade, seconds:Math.max(1,Math.ceil(words.length/200*60)), lengths, repeated };
}

export type DiffPart = { type:"same"|"add"|"remove"; text:string };
export function diffWords(before:string,after:string):DiffPart[] {
 const a=before.match(/\S+\s*/g)??[], b=after.match(/\S+\s*/g)??[];
 // Bound memory and work for pasted long documents.
 if(a.length*b.length>4500000) return [{type:"remove",text:before},{type:"add",text:after}];
 const dp=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
 for(let i=a.length-1;i>=0;i--) for(let j=b.length-1;j>=0;j--) dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
 const result:DiffPart[]=[];
 const push=(type:DiffPart["type"],text:string)=>{const last=result[result.length-1];if(last?.type===type)last.text+=text;else result.push({type,text});};
 let i=0,j=0;
 while(i<a.length||j<b.length){
  if(i<a.length&&j<b.length&&a[i]===b[j]){push("same",a[i]);i++;j++;}
  else if(j<b.length&&(i===a.length||dp[i][j+1]>=dp[i+1][j])){push("add",b[j++]);}
  else push("remove",a[i++]);
 }
 return result;
}
