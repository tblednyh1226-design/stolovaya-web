// Read-only kitchen list must work when the old 15-second rpc wrapper times out.
// No writes or real Supabase calls are performed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('live/kitchen-supply-20260911.js','utf8');
const dishes=Array.from({length:269},(_,i)=>({
 dishId:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),
 name:'Тестовое блюдо '+i,code:'D'+i,group:'Вторые блюда',availableQty:10
}));
let method='xhr',rpcCalls=0,fetchCalls=0;
const clicks=new Map(),elements=new Map();
const el=id=>{
 if(!elements.has(id))elements.set(id,{
   id,value:'',dataset:{},disabled:false,
   addEventListener(event,fn){clicks.set(id+':'+event,fn)},
   setAttribute(){},focus(){},setSelectionRange(){}
 });
 return elements.get(id);
};
class MockXHR{
 constructor(){this.readyState=1;this.responseText='';this.status=0;this.timeout=0}
 open(method,url){assert.equal(method,'POST');assert.match(url,/public_kitchen_supply_dishes$/)}
 setRequestHeader(){}
 send(){
   queueMicrotask(()=>{
     this.readyState=4;
     if(method!=='xhr'){this.onerror();return}
     this.status=200;
     this.responseText=JSON.stringify(dishes);
     this.onload();
   });
 }
 abort(){this.readyState=4;this.onabort?.()}
}
const state={
 point:'BUKHARA',home:{businessDate:'2026-12-11',submitted:false,dayClosed:false},
 token:'test-token',screen:'home',message:''
};
const app={innerHTML:''};
const document={
 getElementById:el,querySelectorAll:()=>[],
 createElement:()=>({textContent:''}),head:{appendChild(){}}
};
const ctx=vm.createContext({
 state,app,document,console,setTimeout,clearTimeout,queueMicrotask,
 XMLHttpRequest:MockXHR,AbortController,Promise,JSON,Number,Date,Math,Set,
 URLSearchParams,localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>null},
 API_URL:'https://example.supabase.co/rest/v1/rpc',API_KEY:'public-fixture',
 n:x=>Number(x)||0,clean:x=>String(x||''),esc:x=>String(x||''),
 header:()=>'',back:()=>'',businessDate:()=>state.home.businessDate,
 homeScreen:()=>'<button data-screen="transfer">Перемещение</button>',
 bind:()=>{},
 render(){app.innerHTML=ctx.homeScreen();ctx.bind()},
 rpc(){rpcCalls++;throw Error('Legacy rpc should not be used')},
 fetch:async()=>{
   fetchCalls++;
   if(method==='fetch')return {ok:true,status:200,text:async()=>JSON.stringify(dishes)};
   throw Error('Read-only fetch deliberately unavailable');
 }
});
vm.runInContext(source,ctx,{filename:'kitchen-supply-20260911.js'});
async function clickAndWait(){
 state.screen='home';ctx.render();
 const handler=clicks.get('kitchen-supply-open:click');
 assert.equal(typeof handler,'function');
 await handler();
 assert.equal(state.kitchenSupplyBusy,false);
 assert.equal(state.screen,'kitchen-supply');
}
(async()=>{
 await clickAndWait();
 assert.equal(state.kitchenSupplyDishes.length,269);
 assert.equal(rpcCalls,0,'Must bypass the 15 second rpc wrapper');
 assert.equal(fetchCalls,0,'Fast XHR should not trigger a duplicate request');
 assert.match(app.innerHTML,/kitchen-group/);
 assert.equal(state.message,'');
 method='fetch';
 await clickAndWait();
 assert.equal(state.kitchenSupplyDishes.length,269,'Fetch fallback restores list');
 assert.ok(fetchCalls>=1);
 assert.equal(state.message,'');
 console.log('Kitchen supply: 269 products via XHR and fallback fetch, no legacy 15s timeout');
})().catch(err=>{console.error(err);process.exitCode=1});

(async()=>{
 const pointSource=fs.readFileSync('live/point-load-resilience-20260908.js','utf8');
 const body={p_token:'test',p_point_code:'PRAVDA',p_business_date:'2026-12-19'};
 const fixture={home:{businessDate:'2026-12-19',total:16,filled:0,submitted:false,dayClosed:false},items:Array.from({length:16},(_,i)=>({dish_id:'test-'+i}))};
 let mode='xhr',reads=0,writes=0,rawDraft='null';
 class PointXHR{
  open(method,url){assert.equal(method,'POST');assert.match(url,/public_point_bootstrap$/)}
  setRequestHeader(){}
  send(raw){assert.deepEqual(JSON.parse(raw),body);queueMicrotask(()=>{this.readyState=4;if(mode==='xhr'){this.status=200;this.responseText=JSON.stringify(fixture);this.onload()}else if(mode==='invalid'){this.status=200;this.responseText='{}';this.onload()}else this.onerror()})}
  abort(){this.readyState=4;this.onabort?.()}
 }
 const point=vm.createContext({
  API_URL:'https://example.supabase.co/rest/v1/rpc',API_KEY:'fixture',
  XMLHttpRequest:PointXHR,AbortController,console,Promise,JSON,
  setTimeout:(f,ms)=>setTimeout(f,Math.min(ms,ms===1200?5:200)),clearTimeout,
  rpc:async(name)=>{writes++;return {ok:true}},
  localStorage:{getItem:()=>rawDraft},draftKey:()=> 'draft',
  fetch:async(url)=>{reads++;assert.match(url,/public_point_bootstrap$/);return {ok:true,text:async()=>JSON.stringify(mode==='invalid'?{...fixture,home:{...fixture.home,businessDate:'2026-12-18'}}:fixture)}}
 });
 vm.runInContext(pointSource,point);
 assert.equal((await point.rpc('public_point_bootstrap',body)).items.length,16);
 assert.equal(reads,0);
 mode='fetch';
 assert.equal((await point.rpc('public_point_bootstrap',body)).home.total,16);
 assert.equal(reads,1);
 mode='invalid';
 await assert.rejects(()=>point.rpc('public_point_bootstrap',body),/Не удалось загрузить день/);
 rawDraft='{broken';
 assert.throws(()=>point.readPointDraft(),/черновик/);
 assert.equal(rawDraft,'{broken','Do not destroy draft');
 await point.rpc('public_receive_from_kitchen',{});
 assert.equal(writes,1,'Write only uses original transport once');
 console.log('Point opening: XHR, fetch fallback, malformed/wrong-date rejection, draft protection and no write retries passed');
})().catch(err=>{console.error(err);process.exitCode=1});

assert.match(fs.readFileSync('live/point-load-resilience-20260908.js','utf8'),/xhr\.timeout=600000/);
assert.match(fs.readFileSync('live/point-load-resilience-20260908.js','utf8'),/,600000\)\}/);
assert.match(fs.readFileSync('live/employee-auth-core-20260922.js','utf8'),/,605000\)\)/);
assert.match(source,/xhr\.timeout=600000/);
assert.match(source,/,600000\)/);
console.log('Ten-minute read budgets and outer employee deadline validated');

const startup=fs.readFileSync('live/index.html','utf8');
assert.match(startup,/fetchTextRetry\(\x60\$\{f\}\?v=\$\{BUILD\}\x60,\{\},2,600000\)/);
assert.match(startup,/return await r\.text\(\)/);
assert.match(startup,/window\.__stolovayaLiveRpc\(name,body/);
new (require('node:vm').Script)(startup.match(/<script>([\s\S]*?)<\/script>/)[1]);
console.log('Startup body reads, QR read timeout and script syntax checked');

(async()=>{
 const source=fs.readFileSync('live/live-rpc-recovery.js','utf8');
 const calls=[];let failWrite=false;
 const window={fetch:async(url,opts)=>{
   const body=JSON.parse(opts.body);const relay=url.includes('yandexcloud');
   const name=relay?body.rpc:url.split('/').pop();calls.push({relay,name});
   if(!relay)throw Error('direct network unavailable');
   if(failWrite&&name==='public_receive_from_kitchen')throw Error('write response unavailable');
   return {ok:true,status:200,text:async()=>JSON.stringify(name==='public_qr_employee_options'?{pointName:'Правда',employees:[]}:{ok:true})};
 }};
 const ctx=vm.createContext({window,AbortController,Promise,JSON,console,clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,ms===2500?5:200))});
 vm.runInContext(source,ctx);
 const headers={apikey:'fixture','Content-Type':'application/json'};
 const x=await window.__stolovayaLiveRpc('public_qr_employee_options',{p_qr_token:'fixture'},headers);
 assert.equal(x.pointName,'Правда');
 failWrite=true;
 await assert.rejects(()=>window.__stolovayaLiveRpc('public_receive_from_kitchen',{},headers),/write response unavailable/);
 assert.equal(calls.filter(x=>x.name==='public_receive_from_kitchen').length,1);
 assert.equal(calls.find(x=>x.name==='public_receive_from_kitchen').relay,true);
 console.log('Live alternate route read succeeds, write dispatched once and never retried');
})().catch(err=>{console.error(err);process.exitCode=1});
