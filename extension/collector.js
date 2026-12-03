(() => {
 if (globalThis.__qaCollector) return;
 let mode='stopped', token=null, prior=location.href, lastScroll=0, busy=false;
 let pending=Promise.resolve();
 const approvedLocatorNames=new Set(['qa-search','qa-submit','qa-cancel','qa-confirm','qa-next','qa-previous','qa-filter','qa-refresh','qa-details','qa-fixture-project','qa-fixture-submit','qa-fixture-route']);
 const approvedRoles=new Set(['button','link','checkbox','radio','combobox','textbox','tab','menuitem','dialog','option']);
 function controlRole(el) {
   if(!el)return undefined;
   let role=el.getAttribute('role');
   if(!role){
     if(el.matches('button,input[type=button],input[type=submit]'))role='button';
     else if(el.matches('a[href]'))role='link';
     else if(el.matches('input[type=checkbox]'))role='checkbox';
     else if(el.matches('input[type=radio]'))role='radio';
     else if(el.matches('select:not([multiple])'))role='combobox';
     else if(el.matches('textarea,input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url],input[type=tel]'))role='textbox';
   }
   return approvedRoles.has(role)?role:undefined;
 }
 function targetHint(el,role){
   if(!el)return {};
   let quality='unmarked';
   for(const [kind,attr] of [['qa','data-qa'],['testid','data-testid']]){
     const value=el.getAttribute(attr);
     if(!approvedLocatorNames.has(value))continue;
     const hits=document.querySelectorAll('['+attr+'="'+value+'"]');
     if(hits.length===1&&hits[0]===el)return {quality:'unique',locator:{kind,value}};
     quality='ambiguous';
   }
   return {quality,...(role&&quality==='unmarked'&&{locator:{kind:'role',value:role}})};
 }
 const send=(kind,el,key)=>{
   if(!token||mode!=='recording')return;
   const intent = classify(el);
   const role=controlRole(el);
   const payload={type:'event',token,kind,tag:el?.localName,role:approvedRoles.has(role)?role:undefined,key,intent,...targetHint(el,role),inputType:el?.localName==='input'?el.type:undefined,
     checked:el?.matches('input[type=checkbox],input[type=radio]')?el.checked:undefined};
   pending=pending.then(()=>chrome.runtime.sendMessage(payload)).catch(()=>{});
 };
 function classify(el){
   if(!el)return;
   // Convert local UI hints to finite categories; never send strings read from a page.
   const hints=[el.getAttribute('autocomplete'),el.getAttribute('name'),el.getAttribute('type'),
     el.getAttribute('aria-label'),el.getAttribute('placeholder'),el.labels?.[0]?.textContent,
     el.matches('button,a,[role=button]')?el.textContent:null].filter(Boolean).map(v=>v.trim().toLowerCase().slice(0,80));
   const fixed={
    username:/^(username|user[ _-]?name|account|用户名|用户名称|账号|帐号|登录账号)$/,
    email:/^(email|e-mail|邮箱|电子邮件)$/,
    login:/^(log[ _-]?in|sign[ _-]?in|登录|登[ ]录)$/,
    search:/^(search|搜索|查询)$/,
    submit:/^(submit|提交)$/,
    confirm:/^(confirm|ok|确定|确认)$/,
    cancel:/^(cancel|取消)$/,
    next:/^(next|下一步)$/,
    previous:/^(previous|back|返回|上一步)$/,
    remember:/^(remember(?: me)?|记住我|记住账号)$/
   };
   for(const [key,re] of Object.entries(fixed))if(hints.some(h=>re.test(h)))return key;
   if(el.matches('input[type=checkbox]'))return 'checkbox';
   if(el.matches('input[type=radio]'))return 'radio';
   if(el.matches('select'))return 'select';
   if(el.matches('input,textarea,[contenteditable=true]'))return 'field';
 }
 const host=document.createElement('div');
 host.id='qa-recorder-floating';
 // A closed shadow root isolates the controls, but the host remains subject
 // to the application's CSS. Inline important declarations isolate the host too.
 const hostStyle={
   all:'initial',display:'block',position:'fixed',right:'16px',bottom:'16px',left:'auto',top:'auto',
   width:'max-content',height:'auto','min-width':'0','min-height':'0',
   'max-width':'calc(100vw - 32px)','max-height':'none',padding:'0',margin:'0',border:'0',overflow:'visible',
   'box-sizing':'border-box','z-index':'2147483647','pointer-events':'auto',
   visibility:'visible',direction:'ltr','writing-mode':'horizontal-tb','text-orientation':'mixed',
   'unicode-bidi':'isolate',color:'#202e43','font-family':'system-ui, "Segoe UI", sans-serif',
   'font-size':'13px','line-height':'1.4',zoom:'1',opacity:'1',
   transform:'none',filter:'none',clip:'auto','clip-path':'none','content-visibility':'visible',
   animation:'none',transition:'none'
 };
 for(const [property,value] of Object.entries(hostStyle))host.style.setProperty(property,value,'important');
 const shadow=host.attachShadow({mode:'closed'});
 const stylesheet=new CSSStyleSheet();
 stylesheet.replaceSync(`
   .deck{--base:#e0e5ec;--light:#f8fbff;--dark:#b8c2cf;--accent:#264e8b;--ink:#202e43;
     box-sizing:border-box;position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:4px;
     width:max-content;max-width:min(132px,calc(100vw - 32px));background:var(--base);color:var(--ink);
     padding:4px;border-radius:16px;box-shadow:5px 5px 12px #202e4355,-3px -3px 9px #fbfdffad;
     font:650 12px/1.4 system-ui,"Segoe UI",sans-serif;}
   [hidden]{display:none!important}
   .state:not([data-error]){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}
   .state[data-error]{flex:0 0 100%;box-sizing:border-box;min-width:0;padding:4px;overflow-wrap:anywhere;color:#8d303c;}
   button{display:grid;place-items:center;flex:0 0 28px;box-sizing:border-box;width:28px;height:28px;
     cursor:pointer;color:var(--ink);background:var(--base);border:1px solid transparent;border-radius:9px;padding:0;}
   button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;}
   button:not(:disabled):hover{border-color:#8798af}button:disabled{opacity:.72;cursor:not-allowed}
   button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
   button:not(:disabled):active{box-shadow:inset 2px 2px 5px var(--dark),inset -2px -2px 5px var(--light)}
   .grip{cursor:grab;touch-action:none;user-select:none;color:#506580;border-right-color:var(--dark);}
   .grip[data-dragging]{cursor:grabbing;box-shadow:inset 2px 2px 5px var(--dark),inset -2px -2px 5px var(--light);}
   .shot{background:var(--accent);color:white}
   .shot:not(:disabled):active{box-shadow:inset 2px 2px 5px #17345f,inset -2px -2px 5px #3c67a4}
   .stop{color:#8d303c}
   @media (forced-colors:active){.deck{outline:1px solid ButtonText}button{border-color:ButtonText}button:focus-visible{outline-color:Highlight}}
 `);
 shadow.adoptedStyleSheets=[stylesheet];
 const bar=document.createElement('div');bar.className='deck';
 bar.setAttribute('role','group');bar.setAttribute('aria-label','录制悬浮工具条');shadow.append(bar);
 const icons={
   grip:[9,15].flatMap(cx=>[6,12,18].map(cy=>['circle',{cx,cy,r:1.4,fill:'currentColor',stroke:'none'}])),
   shot:[['path',{d:'M8 7l2-2h4l2 2h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z'}],['circle',{cx:12,cy:13,r:3}]],
   pause:[['path',{d:'M9 6v12M15 6v12'}]],
   resume:[['path',{d:'m9 5 11 7-11 7z'}]],
   stop:[['rect',{x:6,y:6,width:12,height:12,rx:2}]]
 };
 function makeButton(action,label){
   const ns='http://www.w3.org/2000/svg';
   const b=document.createElement('button');b.type='button';b.className=action;b.title=label;b.setAttribute('aria-label',label);
   const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
   for(const [name,attrs] of icons[action]){
     const shape=document.createElementNS(ns,name);
     for(const [attr,value] of Object.entries(attrs))shape.setAttribute(attr,value);
     svg.append(shape);
   }
   b.append(svg);bar.append(b);return b;
 }
 const grip=makeButton('grip','拖动悬浮条，也可用方向键移动');
 let position=null,drag=null;
 function place(x,y){
   const {width,height}=host.getBoundingClientRect();
   const fit=(n,available)=>{
     const inset=Math.max(0,Math.min(16,available/2));
     return Math.max(inset,Math.min(available-inset,n));
   };
   position={x:fit(x,document.documentElement.clientWidth-width),y:fit(y,document.documentElement.clientHeight-height)};
   for(const [key,value] of Object.entries({left:position.x+'px',top:position.y+'px',right:'auto',bottom:'auto'})){
     host.style.setProperty(key,value,'important');
   }
 }
 function keepInBounds(){if(position&&host.isConnected)place(position.x,position.y);}
 function endDrag(){
   if(!drag)return;
   const {id}=drag;drag=null;grip.removeAttribute('data-dragging');
   if(grip.hasPointerCapture(id))grip.releasePointerCapture(id);
 }
 grip.addEventListener('pointerdown',e=>{
   if(!e.isTrusted||!e.isPrimary||e.button!==0||drag||busy)return;
   const {left,top}=host.getBoundingClientRect();
   grip.setPointerCapture(e.pointerId);
   drag={id:e.pointerId,dx:e.clientX-left,dy:e.clientY-top};
   grip.setAttribute('data-dragging','');e.preventDefault();e.stopPropagation();
 });
 grip.addEventListener('pointermove',e=>{
   if(!e.isTrusted||drag?.id!==e.pointerId)return;
   place(e.clientX-drag.dx,e.clientY-drag.dy);
   e.stopPropagation();
 });
 for(const name of ['pointerup','pointercancel','lostpointercapture']){
   grip.addEventListener(name,e=>{if(drag?.id===e.pointerId){endDrag();e.stopPropagation();}});
 }
 grip.addEventListener('click',e=>e.stopPropagation());
 grip.addEventListener('keydown',e=>{
   const offsets={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};
   if(!e.isTrusted||!Object.hasOwn(offsets,e.key)||drag||busy)return;
   const [dx,dy]=offsets[e.key],{left,top}=host.getBoundingClientRect();
   place(left+dx,top+dy);e.preventDefault();e.stopPropagation();
 });
 addEventListener('resize',keepInBounds);
 new ResizeObserver(keepInBounds).observe(bar);
 const shot=makeButton('shot','关键截图');
 const buttons={};
 for(const [action,label] of Object.entries({pause:'暂停录制',resume:'继续录制',stop:'结束录制'})){
   const b=buttons[action]=makeButton(action,label);
   b.addEventListener('click',async e=>{
     if(!e.isTrusted||!token||busy)return;
     busy=true;b.disabled=true;
     try{
       await pending;
       const r=await chrome.runtime.sendMessage({type:'floatControl',token,action});
       if(!r||r.error)throw new Error(r?.error||'扩展未响应');
     }catch(e){setStatus(e.message||'请打开扩展弹窗');}
     finally{busy=false;b.disabled=false;}
   });
 }
 const state=document.createElement('span');state.className='state';
 state.setAttribute('role','status');bar.append(state);
 function setStatus(error){
   if(error){state.setAttribute('data-error','');state.textContent=error;}
   else{state.removeAttribute('data-error');state.textContent=({paused:'已暂停',recording:'录制中',stopped:'已结束'})[mode]||'';}
 }
 function renderState(){
   setStatus();
   shot.hidden=mode!=='recording';buttons.pause.hidden=mode!=='recording';buttons.resume.hidden=mode!=='paused';
 }
 function sync(visible){
   if(token&&visible){
     if(!host.isConnected){document.documentElement.append(host);keepInBounds();}
   }else{endDrag();host.remove();}
 }
 shot.addEventListener('click',async e=>{
   if(!e.isTrusted||!token||mode!=='recording'||busy)return;
   busy=true;shot.disabled=true;
   host.style.setProperty('visibility','hidden','important');
   try{
     await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     await pending;
     const r=await chrome.runtime.sendMessage({type:'floatCapture',token});
     if(r?.error||!r)throw new Error(r?.error||'截图服务未响应');
     setStatus();
   }catch(e){setStatus(e.message==='录制状态已变更'?'录制状态已变更，请检查扩展弹窗':(e.message||'截图失败，请在插件弹窗重试'));}
   finally{host.style.setProperty('visibility','visible','important');busy=false;shot.disabled=false;}
 });
 globalThis.__qaCollector=(t,visible,next='recording')=>{token=t;mode=next;prior=location.href;renderState();sync(visible);};
 globalThis.__qaChangeState=(prior,next,visible,mode)=>{if(prior===token)globalThis.__qaCollector(next,visible,mode);};
 globalThis.__qaVisibility=(t,visible)=>{if(t===token)sync(visible);};
 function handle(e){
   if(!e.isTrusted||!token||mode!=='recording'||e.composedPath().includes(host))return;
   const chain=e.composedPath().filter(x=>x instanceof Element);
   const el=chain[0];
   const privateSelector='[data-qa-private],input[type=password],input[autocomplete=one-time-code],input[autocomplete=current-password],input[autocomplete=new-password]';
   const target=e.type==='click'?(el?.closest('button,a,input,select,label,[role],[data-qa],[data-testid]')||el):el;
   const isPrivate=chain.some(x=>x.matches(privateSelector))||!!el?.closest(privateSelector)||!!target?.control?.matches?.(privateSelector);
   if(e.type==='scroll'){if(!isPrivate&&Date.now()-lastScroll>800){lastScroll=Date.now();send('scroll');}return;}
   if(!el||isPrivate)return;
   if(e.type==='click')send('click',target);
   if(e.type==='change')send('edit',el);
   if(e.type==='submit')send('submit',el);
   if(e.type==='keydown'&&!e.repeat&&['Tab','Escape','Enter'].includes(e.key))send('key',el,e.key);
 }
 for(const name of ['click','change','submit','keydown','scroll'])addEventListener(name,handle,{capture:true,passive:true});
 setInterval(()=>{if(location.href!==prior){prior=location.href;send('spa');}},300);
})();
