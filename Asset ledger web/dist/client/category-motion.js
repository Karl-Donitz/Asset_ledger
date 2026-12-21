"use strict";

// Keep the tree at its expanded size during motion. The clip edge and the
// following rows move by the same distance, without resizing the grid per frame.
const categoryMotion = (() => {
  let active = null;

  // Paint only the narrow connector strip. It stays anchored to the parent
  // while the cards slide over it. Text, controls and meters stay native.
  function drawLinks(list, rows, bounds, gap) {
    const style = getComputedStyle(list);
    const rowStyle = getComputedStyle(rows[0]);
    const width = parseFloat(rowStyle.paddingLeft) || parseFloat(style.getPropertyValue("--step"));
    const height = bounds.height + gap;
    const scale = Math.min(devicePixelRatio || 1, 3);
    if (!width || height * scale > 8192) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    canvas.setAttribute("aria-hidden","true");
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    ctx.scale(scale,scale);
    const line = getComputedStyle(rows[0],"::before");
    const x = parseFloat(line.left) + parseFloat(line.borderLeftWidth)/2;
    const face = rows[0].querySelector(".amount-face");
    const inset = face ? parseFloat(getComputedStyle(face).paddingTop) : (parseFloat(style.getPropertyValue("--inset")) || 12);
    const slot = parseFloat(style.getPropertyValue("--slot")) || 36;
    const mid = inset + slot/2;
    ctx.strokeStyle = line.borderLeftColor;
    ctx.lineWidth = parseFloat(line.borderLeftWidth);
    ctx.beginPath();
    let start = 0;
    for (const row of rows) {
      const y = row.getBoundingClientRect().top - bounds.top + gap + mid - ctx.lineWidth/2;
      ctx.moveTo(x,start);
      ctx.arcTo(x,y,width,y,Math.min(7,width-x));
      ctx.lineTo(width,y);
      start = y - 7;
    }
    ctx.stroke();
    return canvas;
  }

  function finish() {
    if (!active) return;
    const {lists,expand,animations,canvases,frame,targetBottom} = active;
    active = null;
    cancelAnimationFrame(frame);
    for (const list of lists) {
      list.hidden = !expand;
      list.inert = !expand;
    }
    for (const canvas of canvases) canvas.remove();
    for (const animation of animations) animation.cancel();
    if (!expand && targetBottom !== null && scrollY > targetBottom) {
      window.scrollTo(0, Math.max(0, targetBottom));
    }
    requestAnimationFrame(syncAssetToolbar);
  }

  function play(state,expand) {
    state.expand = expand;
    for (const list of state.lists) list.inert = !expand;
    state.targetBottom = null;
    const clock = state.animations[0];
    for (const animation of state.animations) {
      animation.playbackRate = expand ? 1 : -1.4;
      animation.play();
    }
    // Near the page bottom the browser would otherwise clamp scrollY in
    // one jump on collapse. Follow the moving bottom until the user scrolls.
    cancelAnimationFrame(state.frame);
    let last = scrollY;
    if (expand) return;
    const max = document.documentElement.scrollHeight - innerHeight;
    if (last > max - state.distance) {
      state.targetBottom = Math.max(0, max - state.distance);
      function followBottom() {
        if (active !== state || state.expand || Math.abs(scrollY-last)>1) return;
        const progress = clock.effect.getComputedTiming().progress;
        const bottom = max - state.distance*(1-progress);
        if (last > bottom) {
          window.scrollTo(0,Math.max(0,bottom));
          last = scrollY;
        }
        state.frame = requestAnimationFrame(followBottom);
      }
      state.frame = requestAnimationFrame(followBottom);
    }
  }

  function toggle(lists,expand) {
    const motion = lists[0]?.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (motion && active?.reversible && active.lists.length === lists.length &&
        lists.every((list,i) => list === active.lists[i])) {
      play(active,expand);
      return;
    }
    finish();
    // Measure each changing subtree once. Nested branches opening with their
    // parent are already included in its height, even if previously hidden.
    const targets = new Set(lists);
    const moving = motion ? lists.filter(list => {
      if (list.hidden !== expand) return false;
      const parent = list.parentElement.closest(".amounts-children");
      return !parent || (!parent.hidden && (expand || !targets.has(parent)));
    }) : [];
    // An open descendant inside a folded parent moves with that parent.
    // On collapse, reversing still requires every descendant to start open.
    const reversible = expand
      ? lists.every(list => list.closest(".amounts-children[hidden]"))
      : lists.every(list => !list.hidden);
    for (const list of lists) {
      if (expand || !moving.length) list.hidden = !expand;
      list.inert = !expand;
    }
    if (!moving.length) return;
    const duration = 620;
    const easing = "cubic-bezier(.27,.15,.43,.96)";
    const state = active = {lists,expand,reversible,distance:0,animations:[],canvases:[],frame:0,targetBottom:null};
    function move(element,frames,curve=easing) {
      const animation = element.animate(frames,{duration,easing:curve,fill:"both"});
      animation.currentTime = expand ? 0 : duration;
      state.animations.push(animation);
      return animation;
    }
    try {
      // Accumulate height changes through each ancestor. Move each following
      // sibling once by the sum of the preceding changes at its own level.
      const changes = new Map();
      const parents = new Set();
      const parts = [];
      for (const list of moving) {
        const bounds = list.getBoundingClientRect();
        if (!bounds.height) continue;
        const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
        const distance = bounds.height + gap;
        state.distance += distance;
        for (let node = list; node && node.id !== "amount-form"; node = node.parentElement) {
          changes.set(node,(changes.get(node) || 0) + distance);
          parents.add(node.parentElement);
        }
        const rows = Array.from(list.children);
        parts.push({list,gap,rows,canvas:drawLinks(list,rows,bounds,gap)});
      }
      if (!parts.length) return finish();
      for (const parent of parents) {
        let offset = 0;
        for (const node of parent.children) {
          if (offset && !node.hidden) {
            move(node,[{transform:"translateY(-"+offset+"px)"},{transform:"translateY(0)"}]);
          }
          offset += changes.get(node) || 0;
        }
      }
      for (const {list,gap,rows,canvas} of parts) {
        if (canvas) {
          state.canvases.push(canvas);
          list.prepend(canvas);
        }
        move(list,[
          {clipPath:"inset(-"+gap+"px 0 calc(100% + "+gap+"px) 0)"},
          {clipPath:"inset(-"+gap+"px 0 0% 0)"}
        ]);
        rows.forEach((row,index) => {
          const delay = Math.min(index,4)*.08;
          const away = {opacity:0,transform:"translateX(-24px)"};
          move(row,[away,{...away,offset:delay,easing:"cubic-bezier(.24,.18,.24,1)"},
            {opacity:1,transform:"translateX(0)"}],"linear");
        });
      }
      const clock = state.animations[0];
      clock.onfinish = () => {
        if (active === state && clock.playState === "finished") finish();
      };
      play(state,expand);
    } catch {
      // A failed canvas or animation must never leave hidden or inert controls.
      finish();
    }
  }

  let lastWidth = innerWidth;
  window.addEventListener("resize", () => {
    if (innerWidth !== lastWidth) {
      lastWidth = innerWidth;
      finish();
    }
  });
  return {toggle,finish, get followingBottom() { return !!active?.frame && !active.expand; }};
})();
