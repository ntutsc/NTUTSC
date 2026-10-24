import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript'),fs=require('node:fs'),vm=require('node:vm');
function load(file,imports={}){const text=ts.transpile(fs.readFileSync(new URL('../app/'+file,import.meta.url),'utf8'),{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});const exports={};vm.runInNewContext(text,{exports,require:id=>imports[id],Date,URL,Map,Set});return exports;}
const model=load('report-model.ts');
const {validatePayload,publicProjection}=load('report-validation.ts',{'./report-model':model});
const {reportForSave,publicationMissing}=load('report-publication.ts');
function submitted(){return {...model.blank(),title:'測試會議',status:'已提交',name:'測試代表',rightsSummary:'私人回報摘要',representatives:[{...model.representative(),name:'測試代表'}],submitterConfirm:'測試代表',submitterDate:'2026-10-25',summary:'核准公開的摘要',visibility:'可公開',visibilityConfirmer:'確認人',publisher:'公告人',visibilityConfirmed:true,contactInfo:'PRIVATE_CONTACT',files:[]};}
test('a submitted report becomes public when its selected state is saved, even if previously unpublished',()=>{
 const data={...submitted(),publish:false,publishState:'已公開'};
 const saved=reportForSave(data);
 assert.equal(saved.publish,true);assert.equal(validatePayload(saved).error,undefined);
 assert.equal(publicProjection(saved,'saved')[0].summary,data.summary);
 assert.ok(!JSON.stringify(publicProjection(saved,'saved')).includes('PRIVATE_CONTACT'));
 assert.equal(data.publish,false,'Preparing a save must not mutate the current draft');
});
test('the explicit publish action submits a draft and sets the visible publication state together',()=>{
 const saved=reportForSave({...submitted(),status:'草稿',publishState:'待發布'},true,true);
 assert.equal(saved.status,'已提交');assert.equal(saved.publishState,'已公開');assert.equal(saved.publish,true);
 assert.equal(validatePayload(saved).error,undefined);assert.equal(publicProjection(saved,'saved').length,1);
});
test('saving a draft never publishes it solely because the selection says public',()=>{
 const saved=reportForSave({...submitted(),status:'草稿',publishState:'已公開'});
 assert.equal(saved.publish,false);assert.equal(publicProjection(saved,'draft').length,0);
});
test('saving pending or private states withdraws a previously public summary',()=>{
 for(const publishState of ['待發布','不公開']){
  const saved=reportForSave({...submitted(),publish:true,publishState});
  assert.equal(saved.publish,false);assert.equal(validatePayload(saved).error,undefined);assert.equal(publicProjection(saved,'saved').length,0);
 }
});
test('publication checks explain the exact missing fields without substituting private content',()=>{
 const data={...submitted(),summary:' ',publisher:' ',visibilityConfirmed:false};
 assert.equal(publicationMissing(data).length,3);
 assert.ok(publicationMissing(data).some(x=>x.includes('公開摘要')));
 assert.ok(publicationMissing(data).some(x=>x.includes('公告負責人')));
 assert.ok(validatePayload(reportForSave(data,true,true)).error);
 assert.equal(data.summary,' ');
});
test('publishing still requires confidentiality confirmation, public scope and submission confirmation',()=>{
 for(const patch of [{visibility:'限內部'},{visibilityConfirmed:false},{visibilityConfirmer:''},{publisher:''},{submitterConfirm:''},{coConfirm:'尚待確認'}])assert.ok(validatePayload(reportForSave({...submitted(),...patch},true,true)).error,JSON.stringify(patch));
 assert.equal(publicationMissing(submitted()).length,0);
});
