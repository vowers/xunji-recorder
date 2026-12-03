import assert from 'node:assert/strict';
import {test} from 'node:test';
import {zip} from '../extension/zip.js';
function referenceCRC(bytes){
 let crc=0xffffffff;
 for(const byte of bytes){
  crc^=byte;
  for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
 }
 return (crc^0xffffffff)>>>0;
}

test('WebM is stored intact with CRC and central offsets, without reading the original as a whole',async()=>{
 const raw=new Uint8Array(2*1024*1024+13);
 for(let i=0;i<raw.length;i++)raw[i]=(i*17+(i>>>8))&255;
 const slices=[];
 class MeasuredBlob extends Blob{
  arrayBuffer(){throw new Error('unexpected full-video arrayBuffer');}
  slice(begin,end){
   const chunk=super.slice(begin,end);slices.push({begin,size:chunk.size});return chunk;
  }
 }
 const webm=new MeasuredBlob([raw],{type:'video/webm'});
 const files=[['diagnostics.json','{"ok":true}'],['video/session.webm',webm]];
 const bytes=new Uint8Array(await (await zip(files)).arrayBuffer());
 const v=new DataView(bytes.buffer),u32=n=>v.getUint32(n,true),u16=n=>v.getUint16(n,true);
 const text=(from,to)=>new TextDecoder().decode(bytes.subarray(from,to));
 assert.equal(u32(bytes.length-22),0x06054b50);
 assert.equal(u16(bytes.length-12),2);
 let directory=u32(bytes.length-6);
 for(const [i,[name]] of files.entries()){
  assert.equal(u32(directory),0x02014b50);
  assert.equal(u16(directory+10),0,'WebM should not be compressed');
  const start=u32(directory+42),nameLength=u16(directory+28),size=u32(directory+24);
  assert.equal(text(directory+46,directory+46+nameLength),name);
  assert.equal(u32(start),0x04034b50);
  assert.equal(u32(start+14),u32(directory+16));
  assert.equal(u32(start+22),size);
  const from=start+30+u16(start+26);
  if(i===0)assert.equal(text(from,from+size),'{"ok":true}');
  else{
   assert.equal(size,raw.length);
   assert.equal(u32(directory+16),referenceCRC(raw));
   assert.deepEqual(bytes.subarray(from,from+size),raw);
  }
  directory+=46+nameLength;
 }
 assert.deepEqual(slices,[{begin:0,size:1048576},{begin:1048576,size:1048576},{begin:2097152,size:13}]);
});
