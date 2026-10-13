import assert from 'node:assert/strict';
import { rewrite, defaults, diffWords, analyze } from '../lib/writing.ts';
const deep={...defaults,strength:100};
const cases=[
 ['He said "Please utilize https://example.com".',deep,'He said "Please utilize https://example.com".'],
 ["She said 'Please utilize this'.",deep,"She said 'Please utilize this'."],
 ['She said "Please\nutilize this".',deep,'She said "Please\nutilize this".'],
 ['Please utilize https://example.com',{...deep,protectedTerms:'Please utilize https://example.com'},'Please utilize https://example.com'],
 ['eBay works.',deep,'eBay works.'],
 ['I know where it is.',deep,'I know where it is.'],
 ["It's been useful.",{...deep,mode:'Professional'},"It's been useful."],
 ['It is important to note that clarity matters.',deep,'Clarity matters.'],
 ['In order to utilize this, do not rush.',deep,"To use this, don't rush."],
 ['We utilize [utilize 2026] and `utilize`.',deep,'We use [utilize 2026] and `utilize`.'],
];
for(const [text,settings,expected] of cases)assert.equal(rewrite(text,settings).text,expected);
let text='He said "Please utilize this". Please utilize that.';
let start=text.indexOf('utilize');
assert.equal(rewrite(text,deep,{start,end:start+7}).text,text);
start=text.lastIndexOf('utilize');
assert.equal(rewrite(text,deep,{start,end:start+7}).text,'He said "Please utilize this". Please use that.');
const sentence='I utilize Forma in order to write clearly.';
const result=rewrite(sentence,deep).text;
const diff=diffWords(sentence,result);
assert.equal(diff.filter(x=>x.type!=='add').map(x=>x.text).join(''),sentence);
assert.equal(diff.filter(x=>x.type!=='remove').map(x=>x.text).join(''),result);
assert.equal(analyze('').words,0);
assert.equal(analyze('One short sentence. Another one.').sentences,2);
assert.equal(rewrite('eBay works.',deep).changes,0);
console.log('17 writing checks passed: protected spans, selections, contractions, casing, diff reconstruction, and statistics.');
