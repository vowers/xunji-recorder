const db = new Promise((resolve,reject) => {
  const req = indexedDB.open('qa-recorder',2);
  req.onupgradeneeded = e => {
    if(e.oldVersion<1){
      req.result.createObjectStore('meta');
      req.result.createObjectStore('sessions',{keyPath:'id'});
      req.result.createObjectStore('images');
    }
    if(e.oldVersion<2){
      req.result.createObjectStore('videos');
      req.result.createObjectStore('videoInfo');
    }
  };
  req.onsuccess = () => {req.result.onversionchange=()=>req.result.close();resolve(req.result);};
  req.onerror = () => reject(req.error);

});
export async function run(stores, mode, operation) {
  const tx = (await db).transaction(stores,mode);
  let value;
  return new Promise((resolve,reject) => {
    tx.oncomplete = () => resolve(value?.result);
    tx.onabort = () => reject(tx.error ?? new Error('本地写入已取消'));
    try { value = operation(tx); } catch(e) { tx.abort(); reject(e); }
  });
}
export const get = (store,key) => run([store],'readonly',t=>t.objectStore(store).get(key));
export const all = store => run([store],'readonly',t=>t.objectStore(store).getAll());
export async function save(s, image) {
  await run(['meta','sessions','images'],'readwrite',t=>{
    t.objectStore('sessions').put(s);
    t.objectStore('meta').put(s.id,'current');
    if(image) t.objectStore('images').put(image,s.images.at(-1).id);
  });
}
export async function remove(s) {
  await run(['sessions','images','meta','videos','videoInfo'],'readwrite',t=>{
    t.objectStore('sessions').delete(s.id);
    t.objectStore('videos').delete(s.id);
    t.objectStore('videoInfo').delete(s.id);
    for(const i of s.images) t.objectStore('images').delete(i.id);
    const m=t.objectStore('meta'), q=m.get('current');
    q.onsuccess=()=>{if(q.result===s.id)m.delete('current');};
  });
}

export const set = (store,key,value) => run([store],'readwrite',t=>t.objectStore(store).put(value,key));

export const putSession = s => run(['sessions'],'readwrite',t=>t.objectStore('sessions').put(s));


export const VIDEO_CLIP_LIMIT=64*1024*1024, VIDEO_TOTAL_LIMIT=256*1024*1024;
export const getSavedVideo=sessionId=>get('videos',sessionId);
export const getSavedVideoInfo=sessionId=>get('videoInfo',sessionId);
export const allSavedVideoInfo=()=>all('videoInfo');

export async function putSavedVideo(record,signal){
 const {sessionId,captureId,blob,bytes,durationMs}=record;
 if(typeof sessionId!=='string'||!sessionId||typeof captureId!=='string'||!captureId||
    !(blob instanceof Blob)||blob.type!=='video/webm'||bytes!==blob.size||bytes<1||bytes>VIDEO_CLIP_LIMIT||
    !Number.isFinite(durationMs)||durationMs<0)throw new Error('无效的本地视频');
 const connection=await db;
 if(signal?.aborted)throw new Error('录制已取消');
 return new Promise((resolve,reject)=>{
   const tx=connection.transaction(['sessions','videos','videoInfo'],'readwrite');
   const videos=tx.objectStore('videos'), meta=tx.objectStore('videoInfo');
   const info={sessionId,captureId,bytes,durationMs};
   let failure;
   function cancel(message){
     failure=message;
     try{tx.abort();}catch{}
   }
   const abort=()=>cancel('录制已取消');
   const cleanup=()=>signal?.removeEventListener('abort',abort);
   signal?.addEventListener('abort',abort,{once:true});
   tx.onabort=()=>{cleanup();reject(new Error(failure||'无法写入本地视频，请检查存储空间'));};
   tx.oncomplete=()=>{cleanup();resolve(info);};
   const session=tx.objectStore('sessions').get(sessionId);
   session.onsuccess=()=>{
     if(!session.result){cancel('录制记录不存在');return;}
     const index=meta.getAll();
     index.onsuccess=()=>{
       const allocated=index.result.reduce((total,r)=>total+(r.sessionId===sessionId?0:r.bytes),0);
       if(allocated+bytes>VIDEO_TOTAL_LIMIT){cancel('本地视频空间已满，请删除不需要的记录');return;}
       videos.put(record,sessionId);
       meta.put(info,sessionId);
     };
   };
 });
}
