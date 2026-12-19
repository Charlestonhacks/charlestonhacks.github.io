import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrophyCase, TROPHIES } from '../clubhouse/trophies.js';

const A='00000000-0000-0000-0000-000000000001', B='00000000-0000-0000-0000-000000000002',
  MEMBER='00000000-0000-0000-0000-000000000003';
const member = id => ({state:'member', userId:id});
const YES = {status:'authorized',use_context:true,share_relationship_context:true,choices_confirmed_at:'2026-12-10'};
const ok = count => ({count,error:null});
const defer = () => { let resolve; const promise = new Promise(r=>{resolve=r;}); return {promise,resolve}; };
function fixture({ permission=YES, link=1, connection=1, ieConnection=0, response, initial=member(A) }={}) {
  let identity=initial, updates=0;
  const calls=[];
  const client={from(table){
    const q={table,steps:[]}; calls.push(q);
    const finish=()=> {
      if (response) { const r=response(q); if(r!==undefined)return r; }
      if(table==='community')return {data:{id:MEMBER}};
      if(table==='community_experience_authorizations')return {data:permission};
      if(table==='nearify_identity_map')return ok(link);
      if(table==='nearify_relationship_context')return ok(connection);
      if(table==='connections')return ok(ieConnection);
      if(table==='project_tasks')return {error:new Error('unreachable')};
      if(table==='projects'&&q.steps.some(s=>s[0]==='eq'&&s[1]==='status'))return ok(0);
      return ok(1);
    };
    const b={then:(resolve,reject)=>Promise.resolve(finish()).then(resolve,reject)};
    for(const name of ['select','eq','in','is','neq','not','or','maybeSingle']) b[name]=(...args)=>{q.steps.push([name,...args]);return b;};
    return b;
  }};
  const caseView=createTrophyCase({identity:()=>identity,getClient:async()=>client,onChange:()=>updates++});
  return {caseView,calls,identity:x=>{identity=x;caseView.identityChanged();},updates:()=>updates};
}
const status = (f,id) => f.caseView.snapshot().items.find(t=>t.id===id)?.status;

test('only explicit private opt-in queries existing member-scoped records; all trophy evidence is count-only',async()=>{
  const f=fixture(); f.caseView.identityChanged();
  assert.equal(f.calls.length,0);
  assert.equal(f.caseView.snapshot().status,'hidden');
  await f.caseView.show();
  assert.equal(f.caseView.snapshot().status,'ready');
  assert.deepEqual(TROPHIES.map(t=>status(f,t.id)),['earned','earned','earned','earned','unavailable','next']);
  assert.deepEqual(f.calls[0].steps,[['select','id'],['eq','user_id',A],['maybeSingle']]);
  for(const q of f.calls.filter(q=>!['community','community_experience_authorizations'].includes(q.table))){
    assert.deepEqual(q.steps[0][2],{count:'exact',head:true});
    assert.ok(q.steps.some(s=>s[0]==='eq'&&s[2]===MEMBER || s[0]==='or'&&s[1]===`from_user_id.eq.${MEMBER},to_user_id.eq.${MEMBER}`));
  }
  const connection=f.calls.find(q=>q.table==='nearify_relationship_context');
  assert.deepEqual(connection.steps,[['select','community_id',{count:'exact',head:true}],['eq','community_id',MEMBER],['eq','connection_status','accepted']]);
  const builder=f.calls.find(q=>q.table==='project_members');
  assert.ok(builder.steps.some(s=>s[0]==='eq'&&s[1]==='role'&&s[2]==='member'));
  assert.ok(builder.steps.some(s=>s[0]==='is'&&s[1]==='left_at'&&s[2]===null));
  const catalyst=f.calls.find(q=>q.steps[0][1].includes('!inner'));
  assert.ok(catalyst.steps.some(s=>s[0]==='neq'&&s[1]==='project_members.user_id'&&s[2]===MEMBER));
  assert.ok(catalyst.steps.some(s=>s[0]==='eq'&&s[1]==='project_members.role'&&s[2]==='member'));
  assert.ok(!JSON.stringify(f.caseView.snapshot()).includes(MEMBER));
  f.caseView.hide(); assert.equal(f.caseView.snapshot().status,'hidden');
  const n=f.calls.length; f.caseView.identityChanged(); assert.equal(f.calls.length,n);
});

test('unlinked, revoked, pending, or unconfirmed Nearify consent prevents relationship lookup',async()=>{
  for(const permission of [null,{...YES,status:'revoked'},{...YES,status:'needs_reconfirmation'},{...YES,use_context:false},{...YES,share_relationship_context:false},{...YES,choices_confirmed_at:null}]){
    const f=fixture({permission});await f.caseView.show();
    assert.equal(status(f,'connector'),'not-enabled');
    assert.ok(!f.calls.some(q=>q.table==='nearify_relationship_context'||q.table==='nearify_identity_map'));
  }
  const unlinked=fixture({link:0});await unlinked.caseView.show();
  assert.equal(status(unlinked,'connector'),'not-enabled');
  assert.ok(!unlinked.calls.some(q=>q.table==='nearify_relationship_context'));
  const pending=fixture({connection:0});await pending.caseView.show();
  assert.equal(status(pending,'connector'),'next');
});

test('anonymous, disabled, and incomplete accounts cannot fetch trophy data',async()=>{
  for(const initial of [{state:'visitor'}, {state:'disabled',userId:A},{state:'no-profile',userId:A},{state:'checking'},member('bad')]){
    const f=fixture({initial});await f.caseView.show();
    assert.equal(f.calls.length,0);
    assert.equal(f.caseView.snapshot().status,'hidden');
  }
});

test('in-flight results are discarded on hide or switching accounts; fresh consent required',async()=>{
  for(const next of [null,member(B),{state:'visitor'}]){
    const d=defer();
    const f=fixture({response:q=>q.table==='community'?d.promise:undefined});
    const run=f.caseView.show();await Promise.resolve(); await Promise.resolve();
    assert.equal(f.caseView.snapshot().status,'loading');
    if(next)f.identity(next);else f.caseView.hide();
    d.resolve({data:{id:MEMBER}});await run;
    assert.equal(f.caseView.snapshot().status,'hidden');
    assert.ok(!f.calls.some(q=>q.table==='nearify_relationship_context'||q.table==='projects'));
  }
});

test('Connector earns on either service, and IE evidence skips all Nearify reads', async () => {
  const f = fixture({ieConnection:1,permission:null}); await f.caseView.show();
  assert.equal(status(f,'connector'),'earned');
  assert.ok(!f.calls.some(q=>q.table.startsWith('nearify_') || q.table==='community_experience_authorizations'));
  assert.deepEqual(f.calls.find(q=>q.table==='connections').steps,[
    ['select','from_user_id',{count:'exact',head:true}], ['eq','status','accepted'], ['or',`from_user_id.eq.${MEMBER},to_user_id.eq.${MEMBER}`]
  ]);
  const fallback=fixture({response:q=>q.table==='connections'?{error:new Error('unavailable')}:undefined});
  await fallback.caseView.show(); assert.equal(status(fallback,'connector'),'earned');
  const fail=fixture({permission:null,response:q=>q.table==='connections'?{error:new Error('unavailable')}:undefined});
  await fail.caseView.show(); assert.equal(status(fail,'connector'),'unavailable');
});
