import {events} from '../../deploy/analytics/worker.mjs';

// Production browser builds only. Both origins must be explicitly configured.
export function usageCounters(site, collector, browser=window){
  const disabled={count(){},bind(){}};
  if(!site || !collector || site!==browser.location.origin || !site.startsWith('https://'))return disabled;
  try{
    if(new URL(collector).origin!==collector || !collector.startsWith('https://'))return disabled;
  }catch{return disabled;}
  const key='makersim.disableCounts';
  const privacy=browser.navigator.globalPrivacyControl || browser.navigator.doNotTrack==='1';
  let enabled=false;
  try{enabled=!privacy && browser.localStorage.getItem(key)!=='1';}catch{/* Stay off if preferences are unavailable. */}
  const once=new Set();
  return {
    count(event){
      if(!enabled || !Object.hasOwn(events,event))return;
      if(event==='used_own_file' || event==='reached_result'){
        if(once.has(event))return;
        once.add(event);
      }
      try{
        void browser.fetch(collector+'/'+event,{
          method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',keepalive:true,
        }).catch(()=>{});
      }catch{/* Analytics must never block the simulator. */}
    },
    bind(container){
      container.hidden=false;
      const checkbox=container.querySelector('input');
      checkbox.checked=enabled;
      checkbox.disabled=!!privacy;
      checkbox.onchange=()=>{
        enabled=!privacy && checkbox.checked;
        try{browser.localStorage.setItem(key,enabled?'0':'1');}catch{/* Tab-only preference. */}
      };
    },
  };
}
