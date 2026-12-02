export function createConnectionController({request,onState,onData,isOnline=()=>navigator.onLine,retryDelays=[2000,5000,10000,20000,30000],heartbeatMs=30000,minSyncGapMs=2000,minimumLoadingMs=1500,completionHoldMs=300}) {
 let stopped=false,pending=null,retryTimer,heartbeatTimer,loadingTimer,finishLoadingWait,attempt=0,userId=null,lastSyncAt=0;
 let state={phase:'loading',step:0,progress:20,busy:true,message:''};
 const publish=patch=>{state={...state,...patch};if(!stopped)onState(state);};
 const clearTimers=()=>{clearTimeout(retryTimer);clearTimeout(heartbeatTimer);};
 const waitForLoading=ms=>new Promise(resolve=>{finishLoadingWait=resolve;loadingTimer=setTimeout(()=>{finishLoadingWait=null;resolve();},Math.max(0,ms));});
 const isVisible=()=>typeof document==='undefined'||document.visibilityState!=='hidden';
 function scheduleRetry(){
  clearTimeout(retryTimer);
  if(!stopped&&state.phase==='reconnecting')retryTimer=setTimeout(()=>run(false),retryDelays[Math.min(Math.max(0,attempt-1),retryDelays.length-1)]);
 }
 function disconnect(){
  if(stopped)return;
  clearTimeout(heartbeatTimer);
  publish({phase:'reconnecting',step:isOnline()?1:0,busy:!!pending,message:isOnline()?'Server belum dapat dihubungi.':'Perangkat sedang offline. Sambungkan kembali jaringan Anda.'});
  scheduleRetry();
 }
 function heartbeat(){
  clearTimeout(heartbeatTimer);
  if(stopped||state.phase!=='ready')return;
  heartbeatTimer=setTimeout(()=>{
   if(stopped||state.phase!=='ready')return;
   if(isVisible())sync({force:true});
   else heartbeat();
  },heartbeatMs);
 }
 function sync({force=false}={}){
  if(stopped||state.phase!=='ready')return Promise.resolve(false);
  if(pending)return pending;
  if(!isOnline()){disconnect();return Promise.resolve(false);}
  if(!force&&Date.now()-lastSyncAt<minSyncGapMs)return Promise.resolve(true);
  clearTimeout(heartbeatTimer);
  let switchUser=false;
  pending=(async()=>{
   try {
    const session=await request('/session');
    if(stopped)return false;
    if((session.user?.id??null)!==userId){switchUser=true;return false;}
    if(session.user){
     const data=await request('/bootstrap');
     if(stopped)return false;
     if(!isOnline()){disconnect();return false;}
     onData(session,data);
    }
    lastSyncAt=Date.now();
    return true;
   }catch(error){
    if(!stopped&&error.connection)disconnect();
    return false;
   }finally{
    pending=null;
    if(!stopped){
     if(switchUser)await run(false);
     else if(state.phase==='ready')heartbeat();
    }
   }
  })();
  return pending;
 }
 function run(initial){
  if(stopped)return Promise.resolve();
  if(pending)return pending;
  clearTimers();
  if(!isOnline()){disconnect();return Promise.resolve();}
  const started=Date.now();
  publish({phase:initial?'loading':'reconnecting',step:1,progress:20,busy:true,message:''});
  pending=(async()=>{
   try {
    const session=await request('/session');
    if(stopped)return;
    publish({step:2,progress:65});
    const data=session.user?await request('/bootstrap'):null;
    if(initial&&!stopped&&state.phase==='loading'){
     await waitForLoading(minimumLoadingMs-completionHoldMs-(Date.now()-started));
     if(stopped||state.phase!=='loading')return;
     publish({progress:100});
     await waitForLoading(completionHoldMs);
     if(stopped||state.phase!=='loading')return;
    }
    if(stopped)return;
    if(!isOnline()){disconnect();return;}
    onData(session,data);
    userId=session.user?.id??null;
    lastSyncAt=Date.now();
    attempt=0;
    publish({phase:'ready',step:3,progress:100,busy:false,message:''});
    return true;
   }catch(error){
    if(stopped)return;
    attempt++;
    publish({phase:error.connection?'reconnecting':'error',step:isOnline()?1:0,busy:false,message:error.message});
   }finally{
    pending=null;
    if(!stopped){publish({busy:false});if(state.phase==='ready')heartbeat();else scheduleRetry();}
   }
  })();
  return pending;
 }
 return {reload:()=>run(true),retry:()=>run(false),sync,disconnect,stop:()=>{stopped=true;clearTimers();clearTimeout(loadingTimer);finishLoadingWait?.();finishLoadingWait=null;}};
}
