export function controls(status) {
 const active=status==='recording', paused=status==='paused';
 return {start:status==null||status==='stopped',capture:active,
   resume:paused,pause:active,stop:active||paused};
}
