import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from './lib';
import {createConnectionController} from './connectionController';

export default function useConnection(onData) {
 const [connection,setConnection]=useState({phase:'loading',step:0,progress:20,busy:true,message:''});
 const controller=useRef(null),dataCallback=useRef(onData);
 dataCallback.current=onData;
 useEffect(()=>{
  const manager=createConnectionController({request:api,onState:setConnection,onData:(session,data)=>dataCallback.current(session,data),heartbeatMs:15000});
  controller.current=manager;
  const retry=()=>manager.retry(),lost=()=>manager.disconnect(),onFocus=()=>manager.sync(),onVisible=()=>{if(document.visibilityState==='visible')manager.sync();};
  window.addEventListener('offline',lost);
  window.addEventListener('online',retry);
  window.addEventListener('focus',onFocus);
  document.addEventListener('visibilitychange',onVisible);
  window.addEventListener('syaqil:connection-lost',lost);
  manager.reload();
  return()=>{manager.stop();window.removeEventListener('offline',lost);window.removeEventListener('online',retry);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('syaqil:connection-lost',lost);};
 },[]);
 const reload=useCallback(()=>controller.current?.reload(),[]);
 const retry=useCallback(()=>controller.current?.retry(),[]);
 const sync=useCallback(()=>controller.current?.sync(),[]);
 return {connection,reload,retry,sync};
}
