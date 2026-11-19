const {JSDOM,VirtualConsole}=require('jsdom');const fs=require('fs');
// Usage: node sweep.js [path/to/index.html]  (needs: npm i jsdom)
const html=fs.readFileSync(process.argv[2] || 'reference/save-our-midsems/index.html','utf8');
const uses=['use-family','use-work','use-study','use-rest','use-place','use-care'], ids=['id-intl','id-regional','id-disabled'];
const issues={}; const bodies=new Set(); let n=0;
for (let i=0;i<300;i++){
 const vc=new VirtualConsole();
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://x.test/',virtualConsole:vc,beforeParse(w){w.localStorage.setItem('som_seed','sw'+i)}});
 const d=dom.window.document; d.getElementById('name').value='Sam';
 uses.forEach((u,k)=>{ if((i>>k)&1) d.getElementById(u).checked=true; });
 ids.forEach((u,k)=>{ if((i>>(k+3))&1) d.getElementById(u).checked=true; });
 if(i%4==0) d.getElementById('plans').checked=true;
 if(i%3==0) d.getElementById('mode-aqac').checked=true;
 d.getElementById('name').dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 const b=d.getElementById('oBody').textContent; bodies.add(b); n++;
 const checks={undefined:/undefined|null|NaN/, doubleSpace:/[^\n]  /, doublePunct:/\.\.|,,|\.,|,\./, lowerI:/ i /, emptyPara:/\n\n\n/, placeholder:/\[Your/, lowerStart:/\n\n[a-z]/, dupSentence:null};
 for (const [k,re] of Object.entries(checks)) if(re && re.test(b)) (issues[k]=issues[k]||[]).push(i);
 const sents=b.split(/(?<=\.)\s+/).filter(s=>s.length>40); if(new Set(sents).size!==sents.length) (issues.dupSentence=issues.dupSentence||[]).push(i);
}
console.log('rendered',n,'distinct bodies',bodies.size); console.log(JSON.stringify(Object.fromEntries(Object.entries(issues).map(([k,v])=>[k,v.length+' e.g. seed sw'+v[0]]))));
