/** Browser zoom/selection guards; application map gestures remain PointerEvents. */
export function lockTouchViewport(doc){
  const win=doc.defaultView;
  const prevent=e=>{if(e.cancelable)e.preventDefault();};
  for(const type of ['gesturestart','gesturechange','gestureend','contextmenu','selectstart'])doc.addEventListener(type,prevent,{passive:false});
  // touch-action:none on the root also disables native menu scrolling. Retain
  // one-finger scrolling without enabling browser pinch or stealing map/ranges.
  const fingers=new Set();let pan=null,blocked=null;
  function scrollTarget(target){
    for(let el=target;el&&el!==doc.body;el=el.parentElement){
      if(el.scrollHeight>el.clientHeight+1&&/auto|scroll/.test(win.getComputedStyle(el).overflowY))return el;
    }
    const root=doc.scrollingElement;
    return !doc.body.classList.contains('playing')&&root.scrollHeight>root.clientHeight+1?root:null;
  }
  doc.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse')return;
    fingers.add(e.pointerId);
    if(fingers.size!==1){pan=null;return;}
    if(e.target.closest('#bigmap,input,select,[data-hold],#stick,#game'))return;
    const el=scrollTarget(e.target);if(el)pan={id:e.pointerId,el,target:e.target,x:e.clientX,y:e.clientY,last:e.clientY,moved:false};
  });
  doc.addEventListener('pointermove',e=>{
    if(!pan||e.pointerId!==pan.id)return;
    const dy=e.clientY-pan.last;
    if(!pan.moved&&Math.abs(e.clientY-pan.y)>6&&Math.abs(e.clientY-pan.y)>Math.abs(e.clientX-pan.x))pan.moved=true;
    if(pan.moved){prevent(e);pan.el.scrollTop-=dy;blocked={target:pan.target,until:win.performance.now()+800};}
    pan.last=e.clientY;
  },{passive:false});
  const release=e=>{fingers.delete(e.pointerId);if(pan?.id===e.pointerId)pan=null;};
  for(const type of ['pointerup','pointercancel','lostpointercapture'])doc.addEventListener(type,release);
  doc.addEventListener('click',e=>{if(e.detail!==0&&blocked&&win.performance.now()<blocked.until&&(blocked.target===e.target||blocked.target.contains(e.target)||e.target.contains(blocked.target))){prevent(e);e.stopImmediatePropagation();blocked=null;}},true);
  win.addEventListener('blur',()=>{fingers.clear();pan=null;blocked=null;});
}
