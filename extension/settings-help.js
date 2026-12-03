let active;
function hide(){
 if(active)active.tip.hidden=true;
 active=null;
}
function position(){
 if(!active)return;
 const {button,tip}=active;
 const anchor=button.getBoundingClientRect();
 const margin=8, gap=4;
 const width=document.documentElement.clientWidth,height=window.innerHeight;
 const above=anchor.top-margin-gap,below=height-anchor.bottom-margin-gap;
 const natural=tip.scrollHeight+2;
 const useAbove=above>=natural||above>=below;
 tip.style.maxHeight=Math.max(0,useAbove?above:below)+'px';
 const box=tip.getBoundingClientRect();
 tip.style.left=Math.max(margin,Math.min(anchor.left,width-margin-box.width))+'px';
 tip.style.top=(useAbove?anchor.top-gap-box.height:anchor.bottom+gap)+'px';
}
for(const button of document.querySelectorAll('.help-trigger')){
 const tip=document.getElementById(button.getAttribute('aria-describedby'));
 function show(){
  if(active?.button!==button){hide();active={button,tip};}
  tip.hidden=false;position();
 }
 button.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')show();});
 button.addEventListener('pointerleave',()=>{if(document.activeElement!==button&&active?.button===button)hide();});
 button.addEventListener('focus',show);
 button.addEventListener('click',show);
 button.addEventListener('blur',()=>{if(active?.button===button)hide();});
}
document.addEventListener('pointerdown',event=>{
 if(active&&!active.button.contains(event.target)&&!active.tip.contains(event.target))hide();
});
document.addEventListener('keydown',event=>{
 if(active&&event.key==='Escape'){event.preventDefault();event.stopPropagation();hide();}
},true);
window.addEventListener('resize',position);
document.addEventListener('scroll',position,true);
