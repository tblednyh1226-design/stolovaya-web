/* Existing Yandex relay, with read-only fallback and one route per write. */
(()=>{
 const directBase='https://rgluzdxikpagugpmusbp.supabase.co/rest/v1/rpc/';
 const relay='https://functions.yandexcloud.net/d4e3fd70tje1bpctpfbs';
 const native=window.fetch.bind(window);
 const reads=new Set(['public_qr_employee_options','public_point_options','public_home','public_daily_items','public_daily_items_v2','public_point_bootstrap','public_freezer_items','public_incoming_transfers','public_transfer_point_options','public_kitchen_supply_dishes','public_morning_waste_dishes','public_employee_meal_summary','public_global_chat_list','public_global_chat_unread','public_global_chat_identity']);
 let preferred='direct';
 const route=async(name,body,headers,via,signal)=>{
  const response=await native(via==='relay'?relay:directBase+encodeURIComponent(name),{method:'POST',headers:via==='relay'?{'Content-Type':'application/json'}:headers,body:JSON.stringify(via==='relay'?{rpc:name,body}:body),cache:'no-store',signal});
  const text=await response.text();
  let data;try{data=JSON.parse(text)}catch(_){throw Error('Сервер вернул неполный ответ')}
  if(!response.ok)throw Error(data?.message||('HTTP '+response.status));
  return data;
 };
 window.__stolovayaLiveRpc=async function(name,body,headers,validate=x=>x){
  if(!reads.has(name))return validate(await route(name,body,headers,preferred,undefined));
  const first=preferred,second=first==='direct'?'relay':'direct';
  let delay,timer;const a=new AbortController(),b=new AbortController();
  const attempt=async(via,signal)=>({via,data:validate(await route(name,body,headers,via,signal))});
  const alternate=new Promise((resolve,reject)=>{delay=setTimeout(()=>attempt(second,b.signal).then(resolve,reject),2500)});
  try{
   const result=await Promise.race([Promise.any([attempt(first,a.signal),alternate]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Не удалось получить данные за 10 минут')),600000)})]);
   preferred=result.via;return result.data;
  }catch(e){throw Error(e.errors?.map(x=>x.message).join('; ')||e.message)}
  finally{clearTimeout(delay);clearTimeout(timer);a.abort();b.abort()}
 };
})();