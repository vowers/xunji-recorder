(() => {
 // MAIN-world adapter, intentionally exposed to the page. No extension APIs, no token,
 // no raw arguments in the DOM bridge. ISOLATED treats these signals as forgeable.
 if(typeof globalThis.__qaConsoleDiagnostics==='function')return;
 const summarize=globalThis.__qaDiagnosticDetail?.summarize;
 const prefix='qa-recorder:console:v1:';
 const levels=['debug','log','info','warn','error'];
 const patches=new Map();
 const dispatch=globalThis.dispatchEvent.bind(globalThis);
 const EventConstructor=globalThis.Event;
 let mode='off',sending=false,remaining=0,second=-1;
 const signal=(level,firstArg)=>{
   if(mode==='off'||(mode==='errors'&&level!=='warn'&&level!=='error')||sending)return;
   const now=Math.floor(performance.now()/1000);
   if(now!==second){second=now;remaining=10;}
   if(remaining<=0)return;
   remaining--;sending=true;
   try{const summary=summarize?.(firstArg);dispatch(new EventConstructor(prefix+level+(summary?':'+summary:'')));}catch{}finally{sending=false;}
 };
 function restore(level){
   const patch=patches.get(level);
   patches.delete(level);
   if(!patch)return;
   // A site that replaced its console method while active keeps its own method.
   try{
     if(Object.getOwnPropertyDescriptor(patch.target,level)?.value!==patch.wrapper)return;
     if(patch.desc)Object.defineProperty(patch.target,level,patch.desc);
     else delete patch.target[level];
   }catch{}
 }
 function wrap(level){
   if(patches.has(level))return;
   const target=globalThis.console;
   try{
     const desc=Object.getOwnPropertyDescriptor(target,level);
     if(desc&&!Object.hasOwn(desc,'value'))return;
     const original=desc?.value??target[level];
     if(typeof original!=='function')return;
     function wrapper(...args){
       // Do not inspect objects. A primitive first string can choose a fixed summary only.
       try{if(patches.get(level)?.wrapper===wrapper)signal(level,args[0]);}catch{}
       return Reflect.apply(original,this,args);
     }
     Object.defineProperty(target,level,desc?{...desc,value:wrapper}:
       {configurable:true,enumerable:false,writable:true,value:wrapper});
     patches.set(level,{target,desc,wrapper});
   }catch{/* Locked or unusual console: leave the application alone. */}
 }
 globalThis.__qaConsoleDiagnostics=next=>{
   const requested=next===true?'all':next;
   mode=requested==='all'||requested==='errors'?requested:'off';
   for(const level of levels){
     if(mode==='all'||(mode==='errors'&&(level==='warn'||level==='error')))wrap(level);
     else restore(level);
   }
 };
})();
