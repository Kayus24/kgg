#!/usr/bin/env node
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert/strict");
const sourcePath = path.join(__dirname, "../kgg-update/src/patches/v082-therapy-cockpit.html");
const script = fs.readFileSync(sourcePath, "utf8").match(/<script\b[^>]*id="kgg-therapy-cockpit-script"[^>]*>([\s\S]*?)<\/script>/i)[1];
const memory = new Map();
function load(store=memory, fixedNow=null) {
  const Clock = fixedNow===null?Date:class extends Date { constructor(...args){super(...(args.length?args:[fixedNow]));} static now(){return fixedNow;} };
  const window = {location:{href:"https://example.test/admin.html"}, KGG_PATCHES:{}, addEventListener(){}, dispatchEvent(){}, localStorage:{getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)}};
  const document = {readyState:"loading",body:null,title:"Synthetic",addEventListener(){},getElementById(){return null;}};
  const context = {window,document,TextEncoder,TextDecoder,URL,URLSearchParams,Uint8Array,Array,Object,Number,String,Math,Date:Clock,JSON,Error,RegExp,unescape,encodeURIComponent,decodeURIComponent,btoa:s=>Buffer.from(s,"binary").toString("base64"),atob:s=>Buffer.from(s,"base64").toString("binary"),navigator:{},setTimeout,clearTimeout,console};
  vm.runInNewContext(script,context,{filename:sourcePath});return window.KGGTherapyCockpit;
}
const api=load();
assert.equal(typeof api.importPatientPlan,"function","successful patient QR must have a Cockpit importer");
const fixture = (planId="synthetic-a", first="10") => ({planId,name:"Synthetic A",date:"2026-10-26",notes:"QR note",exercises:[{id:"01",name:"Abduktion",sets:2,side:"BI",loadUnit:"kg",metricUnit:"Wdh",previous:[[first,"8"],["11","9"]],today:[[first,"8"],["11","9"]]}]});
// Pick the real registered ID rather than assuming a registry numbering scheme.
const id=api.registry.entries()[0].id;
const plan=(planId,first)=>{const p=fixture(planId,first);p.exercises[0].id=id;return p;};
const initial=api.importPatientPlan(plan("synthetic-a","10"));
assert.equal(initial.slot,0);assert(initial.link.includes("cockpit="));
const oldLink=initial.link;
let slot=api.getSlot(0);slot.exercises[0].today[0][0]="0";slot.notes="Manual <note>\nsecond line";
api.updateSlot(0,slot,"cockpit_manual_test");
const incoming=plan("synthetic-a","20");incoming.exercises[0].previous[0][1]="12";incoming.exercises[0].today[0][1]="12";
const merged=api.importPatientPlan(incoming);
assert.equal(merged.slot,0,"same plan must reuse its slot");assert.equal(api.getState().slotCount,1);
slot=api.getSlot(0);assert.equal(slot.exercises[0].today[0][0],"0","manual zero wins");assert.equal(slot.exercises[0].today[0][1],"12","untouched cell takes fresh QR");assert.equal(slot.notes,"Manual <note>\nsecond line");
const finished=api.finish(0);assert(finished.link);assert(finished.text.includes("Manual <note>"));
const again=load();again.importCode(oldLink);assert.equal(again.getSlot(0).exercises[0].today[0][0],"0","old link must not overwrite newer local manual value");assert.equal(again.getSlot(0).notes,"Manual <note>\nsecond line");
memory.clear();const portable=load();portable.importCode(finished.link);assert.equal(portable.getSlot(0).notes,"Manual <note>\nsecond line","new link carries notes across devices");portable.importPatientPlan(incoming);assert.equal(portable.getSlot(0).exercises[0].today[0][0],"0","manual provenance survives portable link");
portable.importPatientPlan(plan("synthetic-b","30"));portable.importPatientPlan(plan("synthetic-c","40"));assert.equal(portable.getState().slotCount,3);assert.equal(portable.importPatientPlan(incoming).slot,0,"matching plan can update with all slots full");
assert.equal(portable.getSlot(1).exercises[0].today[0][0],"30","different plan stays isolated");
const before=JSON.stringify(portable.getState());assert.throws(()=>portable.importPatientPlan(plan("","55")));assert.throws(()=>portable.importPatientPlan({...incoming,exercises:[{id:"??",name:"Bad",sets:1}]}));assert.equal(JSON.stringify(portable.getState()),before,"invalid import must not mutate slots");
// Explicit clearing also has priority over a later nonblank QR.
slot=portable.getSlot(0);slot.exercises[0].today[0][0]="";slot.notes="";portable.updateSlot(0,slot,"cockpit_manual_test");portable.importPatientPlan(incoming);assert.equal(portable.getSlot(0).exercises[0].today[0][0],"");assert.equal(portable.getSlot(0).notes,"");
// Deterministic two-context regression: distinct cells edited from the same
// baseline at the same logical millisecond must survive in either import order.
const fixedNow=Date.UTC(2026,11,18,17,0,0);
function editedContext(field,value) {
  const store=new Map(),instance=load(store,fixedNow);
  instance.importCode(initial.link);
  const edited=instance.getSlot(0);edited.exercises[0].today[0][field]=value;
  instance.updateSlot(0,edited,"same-time-independent-edit");
  const persisted=instance.getResumePlan("synthetic-a");
  assert.equal(persisted.exercises[0].today[0][field],value,"edited value must be read back from localStorage");
  assert.equal(persisted.exercises[0].manual[0][field],true,"manual-cell provenance must be persisted with the value");
  return {instance,link:instance.makeLink(instance.getSlot(0)),editedAt:persisted.editedAt};
}
const branchA=editedContext(0,"25"),branchB=editedContext(1,"19");
assert.equal(branchA.editedAt,branchB.editedAt,"fixture must force equal timestamps");
branchA.instance.importCode(branchB.link);
assert.deepEqual(branchA.instance.getSlot(0).exercises[0].today[0],["25","19"],"equal-time merge A<-B must union independent manual cells");
branchB.instance.importCode(branchA.link);
assert.deepEqual(branchB.instance.getSlot(0).exercises[0].today[0],["25","19"],"reverse equal-time merge B<-A must retain both cells");
const missingLocal=load(new Map(),fixedNow);missingLocal.importCode(branchB.link);
assert.deepEqual(missingLocal.getSlot(0).exercises[0].today[0],["10","19"],"without a local saved entry or a portable copy, the missing 25 is not recoverable");
assert.equal(missingLocal.getSlot(0).exercises[0].manual[0][0],false,"missing local provenance must remain visibly absent");
console.log(JSON.stringify({status:"PASS",checks:["activation","per-cell precedence","manual zero and clearing","notes","portable link","old-link local resume","plan isolation","full-slot reuse","atomic invalid import","persisted manual value and provenance read-back","same-timestamp independent-cell union in both orders","missing-local-entry boundary"]},null,2));
