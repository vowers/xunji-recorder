// GIF89a with a fixed RGB332 palette. Reset the LZW dictionary before a
// 10-bit code is needed so each image uses the same bounded code width.
function imageBlocks(rgba){
 const bytes=[], dictionary=new Map();
 let bits=0,count=0,next=258,prefix=-1;
 function write(code){
  bits|=code<<count;count+=9;
  while(count>=8){bytes.push(bits&255);bits>>>=8;count-=8;}
 }
 write(256);
 for(let i=0;i<rgba.length;i+=4){
  const color=(rgba[i]&224)|((rgba[i+1]>>3)&28)|(rgba[i+2]>>6);
  if(prefix<0){prefix=color;continue;}
  const pair=prefix*256+color;
  if(dictionary.has(pair)){prefix=dictionary.get(pair);continue;}
  write(prefix);
  if(next<510)dictionary.set(pair,next++);
  else{write(256);dictionary.clear();next=258;}
  prefix=color;
 }
 if(prefix>=0)write(prefix);
 write(257);if(count)bytes.push(bits&255);
 const blocks=[8];
 for(let i=0;i<bytes.length;i+=255){const size=Math.min(255,bytes.length-i);blocks.push(size,...bytes.slice(i,i+size));}
 blocks.push(0);return Uint8Array.from(blocks);
}
export function clipSeconds(durationMs,limit=60){
 if(!Number.isFinite(durationMs)||durationMs<=0||!Number.isInteger(limit)||limit<1||limit>60)throw Error('GIF 时长无效');
 return Math.min(durationMs/1000,limit);
}
export async function clipGIF(src,durationMs,limit=60,onProgress=()=>{}){
 const end=clipSeconds(durationMs,limit);
 let timer;
 const movie=document.createElement('video');movie.muted=true;movie.playsInline=true;
 try{
  movie.src=src;await Promise.race([movie.play(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('本地视频加载超时')),8000);})]);clearTimeout(timer);
  const scale=Math.min(1,480/movie.videoWidth,320/movie.videoHeight);
  const w=Math.max(1,Math.round(movie.videoWidth*scale)),h=Math.max(1,Math.round(movie.videoHeight*scale));
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const header=[71,73,70,56,57,97,w&255,w>>8,h&255,h>>8,247,0,0];
  for(let i=0;i<256;i++)header.push(Math.round((i>>5)*255/7),Math.round(((i>>2)&7)*255/7),(i&3)*85);
  const chunks=[Uint8Array.from(header),Uint8Array.from([33,255,11,...new TextEncoder().encode('NETSCAPE2.0'),3,1,0,0,0])];
  const deadline=performance.now()+(end+10)*1000;
  let size=0;
  for(let t=0;t<end;t+=.25){
   while(movie.currentTime<t&&!movie.ended){
    if(movie.error||performance.now()>deadline)throw Error('本地视频解码超时');
    await new Promise(resolve=>setTimeout(resolve,25));
   }
   if(movie.ended&&t>movie.currentTime+.01)break;
   ctx.drawImage(movie,0,0,w,h);
   const delay=Math.max(1,Math.round(Math.min(.25,end-t)*100));
   const block=imageBlocks(ctx.getImageData(0,0,w,h).data);
   size+=block.length+18;if(size>12*1024*1024)throw Error('GIF 超出大小上限');
   if(Number.isInteger(t))onProgress(Math.floor(t/end*100));
   chunks.push(Uint8Array.from([33,249,4,0,delay,0,0,0,44,0,0,0,0,w&255,w>>8,h&255,h>>8,0]),block);
  }
  chunks.push(Uint8Array.of(59));return new Blob(chunks,{type:'image/gif'});
 }finally{clearTimeout(timer);movie.pause();movie.removeAttribute('src');movie.load();}
}
