"use strict";

// One visible drawing surface for the whole stack. Cache layout commands,
// never a separate canvas/DOM animation per card. The only visible form is
// the stationary editor. The canvas also stays underneath it at handoff.
function createDeckCanvas(host,results) {
  const surface = host.querySelector("canvas");
  const ctx = surface.getContext("2d",{alpha:true});
  const cache = new Map();
  let width=0, height=0, pad=0, top=0, sx=1, sy=1, current=-1, moving=false;
  let dirtySize=true, repaint=0, lost=false, shell, shadows;
  const round = (x,y,w,h,r) => {
    const path = new Path2D();
    r = Math.min(r,w/2,h/2);
    path.moveTo(x+r,y);
    path.arcTo(x+w,y,x+w,y+h,r);
    path.arcTo(x+w,y+h,x,y+h,r);
    path.arcTo(x,y+h,x,y,r);
    path.arcTo(x,y,x+w,y,r);
    path.closePath();
    return path;
  };

  function size() {
    const outer = host.parentElement;
    width=host.clientWidth;
    height=host.clientHeight;
    if (!width || !height) return false;
    pad=(outer.clientWidth-width)/2;
    top=Math.ceil(height*.075)+30;
    const w=outer.clientWidth,h=height+top+36;
    const ratio=Math.min(devicePixelRatio||1,Math.sqrt(4600000/(w*h)));
    const pw=Math.ceil(w*ratio),ph=Math.ceil(h*ratio);
    if (surface.width!==pw) surface.width=pw;
    if (surface.height!==ph) surface.height=ph;
    Object.assign(surface.style,{left:-pad+"px",top:-top+"px",width:w+"px",height:h+"px"});
    sx=pw/w; sy=ph/h;
    shell=round(0,0,width,height,22);
    // Reusable shadow contours avoid an expensive moving blur filter.
    shadows=[25,20,16,12,9,6,3,1].map((d,i)=>({
      path:round(-d,9-d,width+2*d,height+2*d,22+d),
      color:"rgba(0,26,20,"+[.006,.01,.013,.019,.024,.028,.032,.035][i]+")"
    }));
    // Skip the interior covered by the opaque card on high-DPI displays.
    if(width>32 && height>32)
      for(const {path} of shadows) path.rect(16,16,width-32,height-32);
    cache.clear();
    dirtySize=false;
    return true;
  }

  // Read the real form only on a cache miss. Range line boxes preserve
  // browser wrapping, including mixed Chinese/Latin names and long reasons.
  function capture(row) {
    const root=row.getBoundingClientRect(), ops=[], range=document.createRange();
    const box=rect=>({x:rect.left-root.left,y:rect.top-root.top,w:rect.width,h:rect.height});
    const visible=b=>b.w>0 && b.h>0 && b.y<height && b.y+b.h>0;
    function label(str,style,x,mid,limit=0) {
      if (!str) return;
      const font=style.fontWeight+" "+style.fontSize+" "+style.fontFamily;
      const color=style.color;
      ctx.font=font;
      const m=ctx.measureText(str);
      const baseline=mid+((m.fontBoundingBoxAscent??parseFloat(style.fontSize)*.9)-
        (m.fontBoundingBoxDescent??parseFloat(style.fontSize)*.22))/2;
      ops.push(c=>{
        c.fillStyle=color;c.font=font;
        if (limit) {c.save();c.beginPath();c.rect(x,0,limit,height);c.clip();}
        c.fillText(str,x,baseline);
        if (limit) c.restore();
      });
    }
    function lines(node,style) {
      const str=node.data;
      if (!str.trim()) return;
      range.selectNodeContents(node);
      const boxes=Array.from(range.getClientRects(),box);
      if (!boxes.length) return;
      if (boxes.length===1) {
        const b=boxes[0];
        if (visible(b)) label(str,style,b.x,b.y+b.h/2);
        return;
      }
      // Find only the visible lines' offsets, even far down a scrolled card.
      function offset(y) {
        let lo=0,hi=str.length;
        while(lo<hi) {
          const k=(lo+hi)>>1;
          range.setStart(node,k);range.setEnd(node,k+1);
          const b=range.getBoundingClientRect();
          if (b.top-root.top+b.height/2<y) lo=k+1; else hi=k;
        }
        return lo;
      }
      let start;
      for (const b of boxes) {
        if(!visible(b)) continue;
        if(start===undefined) start=offset(b.y);
        const end=offset(b.y+b.h);
        label(str.slice(start,end).trimEnd(),style,b.x,b.y+b.h/2);
        start=end;
      }
    }
    function stroke(points,color,lineWidth) {
      ops.push(c=>{
        c.beginPath();c.moveTo(...points[0]);
        for(let i=1;i<points.length;i++) c.lineTo(...points[i]);
        c.strokeStyle=color;c.lineWidth=lineWidth;c.stroke();
      });
    }
    function panel(b,r,fill,outline) {
      const path=round(b.x,b.y,b.w,b.h,r);
      ops.push(c=>{
        c.fillStyle=fill;c.fill(path);
        if(outline){ c.lineWidth=1;c.strokeStyle=outline;c.stroke(path); }
      });
    }
    function element(node) {
      if(node.hidden || node.matches("select[data-import-field=positionId]")) return;
      const b=box(node.getBoundingClientRect());
      if(!visible(b)) return;
      const s=getComputedStyle(node), {x,y,w,h}=b, mid=y+h/2;
      if(node.type==="checkbox") {
        panel({x:x+1,y:y+1,w:w-2,h:h-2},2,node.checked?"#267352":"white",node.checked?"#267352":"#777");
        if(node.checked) stroke([[x+5,mid],[x+9,mid+4],[x+w-4,mid-5]],"white",2.7);
        return;
      }
      const heading=node.classList.contains("import-row-heading");
      const arrow=node.matches(".import-category-trigger");
      if(s.backgroundColor!=="rgba(0, 0, 0, 0)") panel(b,parseFloat(s.borderRadius)||0,s.backgroundColor,
        parseFloat(s.borderLeftWidth)>0?s.borderLeftColor:null);
      if(parseFloat(s.borderTopWidth)&&!parseFloat(s.borderLeftWidth)) stroke([[x,y+.5],[x+w,y+.5]],s.borderTopColor,1);
      if(heading) stroke([[x,y+h-.5],[x+w,y+h-.5]],s.borderBottomColor,1);
      if(node.matches(".position-face")) {
        // Use the same baseline, clipping box and SVG as the live control.
        const caption=node.firstElementChild, icon=node.lastElementChild;
        const bounds=box(caption.getBoundingClientRect()), a=box(icon.getBoundingClientRect());
        if(caption.firstChild) {
          range.selectNodeContents(caption);
          const line=box(range.getBoundingClientRect());
          label(caption.textContent,s,bounds.x,line.y+line.h/2,bounds.w);
        }
        const path=new Path2D(icon.firstElementChild.getAttribute("d"));
        const weight=Number(icon.getAttribute("stroke-width")), color=s.color;
        const ring=s.outlineStyle==="none"?null:round(x-4,y-4,w+8,h+8,14);
        const outline=s.outlineColor;
        ops.push(c=>{
          if(ring) {c.lineWidth=2;c.strokeStyle=outline;c.stroke(ring);}
          c.save();c.translate(a.x,a.y);c.strokeStyle=color;c.lineWidth=weight;c.stroke(path);c.restore();
        });
        return;
      }
      if(node.matches(".deck-view")) {
        stroke([[x+w/2-6,mid+2.5],[x+w/2+6,mid+2.5]],s.color,1.8);
        return;
      }
      if(arrow) {
        const cx=x+w-15;
        stroke([[cx-4,mid-2],[cx,mid+2],[cx+4,mid-2]],s.color,1.3);
      }
      if(node.matches("input")) {
        const text=node.value;
        const left=parseFloat(s.paddingLeft)+1;
        label(text,s,x+left,mid,Math.max(1,w-left-5));
        return;
      }
      if(node.matches(".import-row-status")) {
        const title=getComputedStyle(node,"::before");
        label("分类理由",title,x+parseFloat(s.paddingLeft),y+parseFloat(s.paddingTop)+parseFloat(title.lineHeight)/2);
      }
      for(const child of node.childNodes) {
        if(child.nodeType===3) lines(child,s);
        else if(child.nodeType===1) element(child);
      }
    }
    // The sticky heading covers scrolled content in exactly the same place.
    const heading=row.firstElementChild;
    for(const child of row.children) if(child!==heading) element(child);
    element(heading);
    const gutter=width-row.clientWidth;
    if(gutter>=4 && row.scrollHeight>height) {
      const track=height-2*gutter, len=Math.max(16,track*height/row.scrollHeight);
      panel({x:width-gutter+2,y:gutter+(track-len)*row.scrollTop/(row.scrollHeight-height),
        w:Math.max(2,gutter-4),h:len},4,"#8b8b8b");
    }
    return ops;
  }

  function commands(i) {
    const row=results.children[i].firstElementChild;
    if(!cache.has(row)) {
      if(cache.size>=6) cache.delete(cache.keys().next().value);
      cache.set(row,capture(row));
    }
    return cache.get(row);
  }

  function card(i,d) {
    const near=Math.min(1,Math.max(0,d)), back=Math.min(1,Math.max(0,d-1));
    const t=Math.max(0,-d);
    const exit=t<=1?t*(1.55-.55*t):1+.35*(t-1);
    const x=width*(.30*near+.07*back-exit)-6*t;
    const y=height*(-.051*near-.049*back);
    const scale=1-.062*(near+back);
    const shade=.15*near+.14*back;
    if(x+width+pad+30<=0) return;
    const ops=commands(i);
    ctx.save();
    try {
      ctx.translate(pad+x+width*(1-scale)/2,top+y+height*(1-scale)/2);
      ctx.scale(scale,scale);
      for(const {path,color} of shadows) {ctx.fillStyle=color;ctx.fill(path,"evenodd");}
      ctx.fillStyle="#fff";ctx.fill(shell);
      ctx.clip(shell);
      for(const op of ops) op(ctx);
      if(shade){ctx.fillStyle="rgba(13,48,39,"+shade+")";ctx.fillRect(0,0,width,height);}
    } finally {ctx.restore();}
  }

  function draw(value) {
    if(!ctx || lost || !results.children.length) return false;
    try {
      if(dirtySize && !size()) return false;
      ctx.setTransform(sx,0,0,sy,0,0);
      ctx.clearRect(0,0,surface.width/sx,surface.height/sy);
      ctx.lineJoin=ctx.lineCap="round";
      // All distances >=2 share the same pose. Draw the nearest of those once.
      const far=Math.min(results.children.length-1,Math.ceil(value+2));
      for(let i=far;i>=Math.max(0,Math.floor(value)-1);i--) card(i,i-value);
      surface.hidden=false;
      return true;
    } catch(error) {
      surface.hidden=true;
      console.warn("无法绘制卡片，保留可编辑表单",error.name);
      return false;
    }
  }
  function show(value) {
    moving=true;
    host.toggleAttribute("data-drawing",draw(value));
  }
  function rest(index) {
    // Include classification changes flushed during this same animation frame.
    invalidate(observer.takeRecords());
    current=index;
    moving=false;
    draw(index);
    host.removeAttribute("data-drawing");
  }
  function reset() {
    current=-1;moving=false;dirtySize=true;
    cancelAnimationFrame(repaint);repaint=0;
    host.removeAttribute("data-drawing");
    surface.hidden=true;
    surface.width=surface.height=0;
    cache.clear();
  }
  function schedule() {
    if(current<0 || moving || repaint) return;
    repaint=requestAnimationFrame(()=>{
      repaint=0;
      if(current>=0 && !moving) draw(current);
    });
  }
  function refresh() {
    dirtySize=true;
    cache.clear();
    schedule();
  }
  function changed(node) {
    if(current<0) return;
    const row=node.closest?.(".import-row");
    if(row && cache.delete(row)) schedule();
  }
  function invalidate(records) {
    for(const rec of records) changed(rec.target.parentElement?.closest(".import-row") || rec.target);
  }
  const observer=new MutationObserver(invalidate);
  observer.observe(results,{subtree:true,characterData:true,childList:true,attributes:true,
    attributeFilter:["hidden","data-wide","data-long","data-pending","disabled","checked","value"]});
  for(const type of ["focusin","focusout"]) results.addEventListener(type,e=>{
    if(e.target.matches("select[data-import-field=positionId]")) changed(e.target);
  });
  for(const type of ["input","change"]) results.addEventListener(type,e=>changed(e.target),true);
  // While the live editor scrolls it fully covers the center of the canvas.
  // Measure the new lines once at rest or on the first horizontal frame.
  results.addEventListener("scroll",e=>cache.delete(e.target.closest?.(".import-row")),true);
  results.addEventListener("scrollend",schedule,true);
  if(window.ResizeObserver) new ResizeObserver(refresh).observe(host);
  window.addEventListener("resize",refresh);
  document.fonts?.addEventListener?.("loadingdone",refresh);
  surface.addEventListener("contextlost",()=>{lost=true;host.removeAttribute("data-drawing");});
  surface.addEventListener("contextrestored",()=>{lost=false;refresh();});
  return {show,rest,reset};
}
