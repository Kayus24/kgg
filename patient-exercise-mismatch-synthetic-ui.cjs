'use strict';
// Test-only HTML renderer, not referenced by index.html. All inputs are synthetic.
const {makeSession,record,bridge}=require('./patient-exercise-mismatch-synthetic-bridge.cjs');
const values={A:[[10,10],[15,9],[20,8]],B:[[20,10],[25,9],[30,8]]};
function session(confirmedHistory=true){
  const s=makeSession();
  if(confirmedHistory){
    s.context.d=1;
    for(const [index,name] of ['A','B'].entries())for(let set=1;set<=3;set++){
      const [kg,reps]=values[name][set-1];
      if(!record(s,1,index,set,'a',kg)||!record(s,1,index,set,'b',reps))throw Error('Synthetic reference not committed');
    }
    s.context.d=2;
  }
  return {s,b:bridge(s,[],0,'A')};
}
function encode(value){return String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))}
function view(state){const msg=state.warning?encode(state.warning.message):'Noch kein Warnhinweis';return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Synthetische KGG-Warnvorschau</title><style>body{font:16px system-ui;max-width:760px;margin:3rem auto;padding:1rem}fieldset{margin:1rem 0}label{display:inline-block;margin:.35rem}input{width:5rem}#warning{border:2px solid #995500;padding:1rem}small{color:#555}</style></head><body><h1>Übungsverwechslung – ausschließlich synthetische Testdaten</h1><p>Unveränderte Original-App: Dies ist eine separate Testvorschau, keine Patientenoberfläche.</p><fieldset><legend>Übung A, Trainingstag 2, Seite B</legend><div id="pairs">${values.B.map((p,i)=>`<label>Satz ${i+1}: <input aria-label="Satz ${i+1} Gewicht" value="${p[0]}" type="number" disabled> kg <input aria-label="Satz ${i+1} Wiederholungen" value="${p[1]}" type="number" disabled> Wdh.</label>`).join('')}</div></fieldset><p id="warning" role="status">${msg}</p><small>Hinweis erscheint nur nach sechs bestätigten Test-Commits (dritter vollständiger Satz, Feld Wiederholungen), genau einem exakten Alternativprofil und abweichender Eigenreferenz. Kein automatischer Transfer, keine Änderung an Patientendaten.</small></body></html>`;}
function simulate({confirmedHistory=true,failAt=null,versionChange=false}={}){
  const {s,b}=session(confirmedHistory);let warning=null;const evidence=[];
  for(let i=1;i<=3;i++){
    const [kg,reps]=values.B[i-1];
    if(versionChange&&i===3)s.context.p.version=2;
    const a=b.commit(i,'a',kg);evidence.push({set:i,field:'a',warn:!!a});
    if(failAt===i)s.storage.setItem=()=>{throw Error('Synthetic quota')};
    const result=b.commit(i,'b',reps);evidence.push({set:i,field:'b',warn:!!result});
    if(result)warning=result;
  }
  return Object.freeze({html:view({warning}),warning,evidence,records:JSON.parse(JSON.stringify(s.records))});
}
module.exports={simulate,view,session};

