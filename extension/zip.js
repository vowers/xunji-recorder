// Store-only ZIP (UTF-8 filenames), bounded by recorder quotas.
const encode=s=>new TextEncoder().encode(s);
const table=Uint32Array.from({length:256},(_,n)=>{
 for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
 return n;
});
const CHUNK_BYTES=1024*1024,ZIP32_MAX=0xffffffff;
function updateCRC(seed,bytes){
 let c=seed;
 for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8);
 return c;
}
async function crc(data){
 let c=0xffffffff;
 if(data instanceof Blob){
  // Only the CRC scan needs bytes; pass the original Blob into the final ZIP.
  for(let i=0;i<data.size;i+=CHUNK_BYTES){
   const bytes=new Uint8Array(await data.slice(i,i+CHUNK_BYTES).arrayBuffer());
   c=updateCRC(c,bytes);
  }
 }else c=updateCRC(c,data);
 return (c^0xffffffff)>>>0;
}
function header(n){const b=new Uint8Array(n),v=new DataView(b.buffer);return {b,w:(p,x)=>v.setUint16(p,x,true),d:(p,x)=>v.setUint32(p,x,true)};}
export async function zip(files){
 if(files.length>=0xffff)throw new Error('文件数量超出 ZIP 限制');
 const body=[],directory=[];let offset=0,central=0;
 for(const [name,value] of files){
  if(typeof value!=='string'&&!(value instanceof Blob))throw new Error('压缩包数据不可读取');
  const fn=encode(name),data=typeof value==='string'?encode(value):value,size=data instanceof Blob?data.size:data.length;
  if(fn.length<1||fn.length>0xffff||offset+30+fn.length+size>=ZIP32_MAX)throw new Error('文件名或大小超出 ZIP 限制');
  const l=header(30),c=header(46),sum=await crc(data);
  l.d(0,0x04034b50);l.w(4,20);l.w(6,2048);l.w(12,33);l.d(14,sum);l.d(18,size);l.d(22,size);l.w(26,fn.length);
  c.d(0,0x02014b50);c.w(4,20);c.w(6,20);c.w(8,2048);c.w(14,33);c.d(16,sum);c.d(20,size);c.d(24,size);c.w(28,fn.length);c.d(42,offset);
  body.push(l.b,fn,data);directory.push(c.b,fn);offset+=l.b.length+fn.length+size;central+=c.b.length+fn.length;
 }
 if(offset+central+22>=ZIP32_MAX)throw new Error('压缩包大小超出 ZIP 限制');
 const e=header(22);e.d(0,0x06054b50);e.w(8,files.length);e.w(10,files.length);e.d(12,central);e.d(16,offset);
 return new Blob([...body,...directory,e.b],{type:'application/zip'});
}
