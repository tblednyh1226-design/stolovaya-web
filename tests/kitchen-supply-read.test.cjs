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
