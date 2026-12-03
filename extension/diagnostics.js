(() => {
 if(globalThis.__qaDiagnostics)return;
 let active=null;
 const MAX_TOTAL=500,MAX_PER_SECOND=20,MAX_MS=120000;
 const CONSOLE_PREFIX='qa-recorder:console:v1:';
 const details=globalThis.__qaDiagnosticDetail;
 const NETWORK_SIGNAL='qa-recorder:network:v1';
 const consoleLevels=['debug','log','info','warn','error'];

 function emit(run,kind,fields){
   if(active!==run)return;
   // The MAIN bridge is forgeable. Its separate budget cannot starve native diagnostics.
   const consoleSignal=kind==='console';
   const budget=consoleSignal?run.consoleBudget:run;
   if(budget.sent>=(consoleSignal?250:MAX_TOTAL))return;
   const currentSecond=Math.floor(performance.now()/1000);
   if(budget.second!==currentSecond){budget.second=currentSecond;budget.perSecond=0;}
   if(budget.perSecond>=(consoleSignal?10:MAX_PER_SECOND))return;
   budget.perSecond++;budget.sent++;
   // One immediate send; no retries or queues that could leave this run.
   try{void chrome.runtime.sendMessage({type:'diagnostic',token:run.token,kind,...fields}).catch(()=>{});}catch{}
 }

 function resources(run,list){
   if(active!==run)return;
   for(const entry of list.getEntries()){
     if(run.sent>=MAX_TOTAL)return;
     if(entry.entryType!=='resource'||!Number.isFinite(entry.startTime)||entry.startTime<=run.started)continue;
     const initiator=entry.initiatorType;
     if(initiator!=='fetch'&&initiator!=='xmlhttprequest')continue;
     if(!Number.isFinite(entry.duration)||entry.duration<0)continue;
     let party,request;
     try{
       const url=new URL(entry.name);
       if(url.protocol!=='http:'&&url.protocol!=='https:')continue;
       party=url.origin===location.origin?'first':'third';
       if(party==='first'&&!url.username&&!url.password)request=details?.fromURL(url);
     }catch{continue;}
     const status=entry.responseStatus;
     if(run.mode==='errors'&&(!Number.isInteger(status)||status<400||status>599))continue;
     const base={initiator,party,...request,durationMs:Math.min(MAX_MS,Math.round(entry.duration/10)*10),
       ...(Number.isInteger(status)&&status>=100&&status<=599?{status}:{})};
     // Only the isolated observer emits; a forged bridge signal cannot create or duplicate a request.
     let eligible=false;
     if(party==='first'&&status!==401&&status!==403)try{
       const url=new URL(entry.name);
       eligible=details.observableURL(url);
       if(eligible&&!run.summaryOnly){
         const keys=request?.queryKeys||[];
         const values=details.cleanQuery(Object.fromEntries(keys.filter(k=>url.searchParams.getAll(k).length===1).map(k=>[k,url.searchParams.get(k)])));
         if(values)base.queryValues=values;
       }
       if(eligible&&request?.route?.includes(':redacted')&&run.pathScope){
         const path=url.pathname; // Volatile, bounded map. No pathname value crosses the bridge.
         if(!run.pathRefs.has(path)&&run.pathRefs.size<100)run.pathRefs.set(path,run.pathRefs.size+1);
         const ordinal=run.pathRefs.get(path);
         if(ordinal)base.pathRef=run.pathScope+'-'+ordinal;
       }
     }catch{}
     if(!eligible||run.pending.size>=30){emit(run,'resource',base);continue;}
     const key=initiator+':'+entry.startTime;
     if(run.pending.has(key)){
       const previous=run.pending.get(key);
       previous.ambiguous=true;
       emit(run,'resource',base);
       continue;
     }
     const pending={};
     run.pending.set(key,pending);
     pending.timer=setTimeout(()=>{
       run.pending.delete(key);
       const detail=run.network.get(key);
       run.network.delete(key);
       emit(run,'resource',{...base,...(!pending.ambiguous&&detail)});
     },120);
   }
 }

 function stop(){
   if(!active)return;
   const run=active;
   active=null;
   removeEventListener('error',run.error);
   removeEventListener('unhandledrejection',run.rejection);
   for(const [name,handler] of run.consoleListeners)removeEventListener(name,handler);
   run.observer?.disconnect();
   removeEventListener(NETWORK_SIGNAL,run.networkSignal);
   for(const pending of run.pending.values())clearTimeout(pending.timer);
   run.pending.clear();run.network.clear();run.pathRefs.clear();
 }

 globalThis.__qaDiagnostics=(token,setting,summaryOnly=false)=>{
   const mode=setting===true?'all':setting;
   if((mode!=='errors'&&mode!=='all')||typeof token!=='string'||!token){stop();return;}
   if(active?.token===token&&active.mode===mode&&active.summaryOnly===summaryOnly)return;
   stop();
   const run={token,mode,summaryOnly,started:performance.now(),sent:0,second:-1,perSecond:0,
     pathRefs:new Map(),pending:new Map(),network:new Map(),networkSignals:0,consoleListeners:new Map(),consoleBudget:{sent:0,second:-1,perSecond:0}};
   try{run.pathScope=crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0');}catch{}
   active=run;
   run.networkSignal=e=>{
     if(active!==run||typeof e.detail!=='string'||e.detail.length>2048||run.networkSignals++>=100)return;
     try{
       const m=JSON.parse(e.detail);
       if(!Number.isFinite(m.start)||m.start<run.started||m.start>performance.now()||
          !['fetch','xmlhttprequest'].includes(m.initiator)||!details.methods.includes(m.method))return;
       const key=m.initiator+':'+m.start;
       if(!run.pending.has(key))return;
       if(run.network.has(key)){run.pending.get(key).ambiguous=true;return;}
       const clean=details.cleanNetwork(m.details);
       run.network.set(key,{method:m.method,...(clean&&{details:clean})});
     }catch{}
   };
   addEventListener(NETWORK_SIGNAL,run.networkSignal);
   run.error=e=>{if(e.isTrusted&&e instanceof ErrorEvent)emit(run,'windowError');};
   run.rejection=e=>{if(e.isTrusted)emit(run,'unhandledRejection');};
   addEventListener('error',run.error);
   addEventListener('unhandledrejection',run.rejection);
   for(const level of mode==='errors'?['warn','error']:consoleLevels){
     // No event properties are read, including detail: a forged signal can only pick a fixed enum.
     for(const summary of [undefined,...Object.keys(details?.summaryLabels||{})]){
       const name=CONSOLE_PREFIX+level+(summary?':'+summary:'');
       const listener=()=>emit(run,'console',{level,...(summary?{summary}:{})});
       run.consoleListeners.set(name,listener);
       addEventListener(name,listener);
     }
   }
   try{
     run.observer=new PerformanceObserver(list=>resources(run,list));
     run.observer.observe({type:'resource',buffered:false});
   }catch{/* Feature unavailable: uncaught error collection can still work. */}
 };
})();
