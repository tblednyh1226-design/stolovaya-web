// Read-only bootstrap: some tablets receive HTTP headers but stall on response body.
// Keep the original write path untouched.
async function readPointBootstrap(body){
  const url=API_URL+'/public_point_bootstrap', raw=JSON.stringify(body);
  const headers={'Content-Type':'application/json','apikey':API_KEY};
  const controller=new AbortController();
  let xhr=null,delay=null,timer=null;
  const validate=value=>{
    const d=JSON.parse(String(value||'').replace(/^\uFEFF/,'').trim());
    if(!d?.home?.businessDate||!Array.isArray(d.items)||typeof d.home.total!=='number')
      throw Error('Сервер не вернул данные дня');
    if(body.p_business_date && d.home.businessDate!==body.p_business_date)
      throw Error('Получены данные другой даты');
    return d;
  };
  if(typeof window!=='undefined'&&typeof window.__stolovayaLiveRpc==='function')return window.__stolovayaLiveRpc('public_point_bootstrap',body,headers,d=>validate(JSON.stringify(d)));
  const x=new Promise((resolve,reject)=>{
    if(typeof XMLHttpRequest==='undefined'){reject(Error('XHR недоступен'));return;}
    xhr=new XMLHttpRequest();xhr.open('POST',url,true);xhr.timeout=600000;
    for(const [k,v] of Object.entries(headers))xhr.setRequestHeader(k,v);
    xhr.onload=()=>{try{if(xhr.status<200||xhr.status>=300)throw Error('HTTP '+xhr.status);resolve(validate(xhr.responseText))}catch(e){reject(e)}};
    xhr.onerror=()=>reject(Error('Ошибка сети'));xhr.ontimeout=()=>reject(Error('Нет ответа базы'));xhr.onabort=()=>reject(Error('Чтение отменено'));
    try{xhr.send(raw)}catch(e){reject(e)}
  });
  const f=new Promise((resolve,reject)=>{
    delay=setTimeout(async()=>{try{
      const response=await fetch(url,{method:'POST',headers,body:raw,cache:'no-store',signal:controller.signal});
      if(!response.ok)throw Error('HTTP '+response.status);
      resolve(validate(await response.text()));
    }catch(e){reject(e)}},1200);
  });
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Не удалось получить данные дня. Повторите загрузку.')),600000)});
  try{return await Promise.race([Promise.any([x,f]),deadline])}
  catch(e){throw Error('Не удалось загрузить день: '+(e.errors?.map(x=>x.message).join('; ')||e.message))}
  finally{clearTimeout(delay);clearTimeout(timer);if(xhr&&xhr.readyState!==4)try{xhr.abort()}catch(_){}controller.abort()}
}
function readPointDraft(){
  // Never delete or overwrite a damaged local draft automatically.
  try{const saved=JSON.parse(localStorage.getItem(draftKey())||'null');return saved&&typeof saved==='object'&&!Array.isArray(saved)?saved:{}}
  catch(e){throw Error('Не удалось прочитать сохранённый черновик. Обратитесь к администратору, чтобы не потерять введённые остатки.')}
}

// Point opening resilience for the Yandex -> Supabase bridge.
// Critical requests are executed sequentially and retried once to avoid a cold-start/concurrency stall.
const __baseRpc = rpc;

// Ten-minute limit for reading; never retry document writes.
const __readOnlyRpc = new Set([
 'public_home','public_daily_items_v2','public_daily_items','public_freezer_items',
 'public_incoming_transfers','public_transfer_point_options','public_point_options',
 'public_kitchen_supply_dishes','public_morning_waste_dishes','public_employee_meal_summary',
 'public_global_chat_list','public_global_chat_unread','public_global_chat_identity'
]);
async function __rpcWithTimeout(name,body,timeoutMs){
 let timer;
 try{return await Promise.race([__baseRpc(name,body),
  new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Не отвечает база: '+name)),timeoutMs)})]);}
 finally{clearTimeout(timer)}
}
rpc = async function(name,body){
 if(name==='public_point_bootstrap')return readPointBootstrap(body);
 if(typeof window!=='undefined'&&typeof window.__stolovayaLiveRpc==='function'&&__readOnlyRpc.has(name))return __baseRpc(name,body);
 if(!__readOnlyRpc.has(name))return __rpcWithTimeout(name,body,15000);
 const deadline=Date.now()+600000;
 try{return await __rpcWithTimeout(name,body,600000)}
 catch(e){
  const remaining=deadline-Date.now();
  if(remaining<=1000)throw e;
  return __rpcWithTimeout(name,body,remaining);
 }
};

loadPoint = async function(){
  const day = state.testDate || moscowToday();
  const common = {p_token:state.token,p_point_code:state.point,p_business_date:day};

  // One round-trip returns both the home state and today's dishes.
  const boot = await rpc('public_point_bootstrap', common);
  const homeResult = boot?.home || {};
  const itemsResult = boot?.items || [];
  state.home = homeResult;
  state.testDate = homeResult.businessDate || day;
  localStorage.setItem('stolovaya:test-date', state.testDate);
  state.items = Array.isArray(itemsResult) ? itemsResult : [];

  // Secondary data must never hold the point on the loading screen.
  // Keep the resilient sequential loading for the two critical calls above,
  // then refresh freezer, incoming transfers and transfer destinations in background.
  state.freezer = [];
  state.incoming = [];
  state.transferPoints = [];
  const openedPoint = state.point;
  Promise.allSettled([
    rpc('public_freezer_items', common),
    rpc('public_incoming_transfers', common),
    rpc('public_transfer_point_options', {p_token:state.token,p_point_code:state.point})
  ]).then(results => {
    if (state.point !== openedPoint) return;
    const [freezerResult, incomingResult, transferPointsResult] = results;
    state.freezer = freezerResult.status === 'fulfilled' && Array.isArray(freezerResult.value) ? freezerResult.value : [];
    state.incoming = incomingResult.status === 'fulfilled' && Array.isArray(incomingResult.value) ? incomingResult.value : [];
    state.transferPoints = transferPointsResult.status === 'fulfilled' && Array.isArray(transferPointsResult.value) ? transferPointsResult.value : [];
    if (state.home) {
      state.home.pendingTransfers = state.incoming.length;
      render();
    }
  });

  const saved = readPointDraft();
  const next = {};
  for (const x of state.items){
    next[x.dish_id] = saved[x.dish_id] || {
      leftover:x.leftover_qty==null?'':String(x.leftover_qty),
      waste:x.waste_qty==null?'':String(x.waste_qty),
      frozen:x.frozen_qty==null?'':String(x.frozen_qty),
      touched:{leftover:false,waste:false,frozen:false}
    };
  }
  state.entries = next;
  state.message = '';
};
