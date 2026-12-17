"use strict";

// The two views share one set of controls. Async classification always updates the same rows.
const importDeck = (() => {
  const viewButton = '<button type="button" class="deck-view" aria-label="堆叠为卡片">' +
    '<svg class="deck-stack" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="3"/><path d="M6 5.5h12M9 2h6"/></svg>' +
    '<svg class="deck-minus" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15h14"/></svg></button>';
  const views = new Map();
  let shell, deck, results, panel, toggle, classify, scene;
  let stacked = false, expanded = false, index = 0, drag, folding, foldTimer;
  const motion = () => !!Element.prototype.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const easing = "cubic-bezier(.2,.75,.26,1)";
  const animate = (node,frames,duration,delay = 0) => motion() ?
    node.animate(frames,{duration,delay,easing,fill:"backwards"}) : null;

  function progress(message) {
    const line = el("deck-progress");
    afterSlide(line,() => {
      line.hidden = !message;
      line.textContent = message;
    });
  }

  // Animate the full sheet, including its contents, until only the toolbar remains.
  let panelMotion, sheet = 0, panelRange = 0;
  function showSheet(fraction) {
    sheet = fraction;
    panel.style.transform = "translate3d(0," + (1 - fraction) * panelRange + "px,0)";
    el("deck-shade").style.opacity = fraction;
  }

  function prepareSheet() {
    panelMotion?.cancel();
    const body = el("import-panel-body");
    if (body.hidden) {
      const height = panel.offsetHeight;
      body.hidden = false;
      panelRange = panel.offsetHeight - height;
    } else {
      panelRange = panel.offsetHeight - panel.querySelector(".dialog-head").offsetHeight -
        parseFloat(getComputedStyle(panel).paddingBottom);
    }
    el("deck-shade").hidden = false;
    deck.inert = true;
    showSheet(sheet);
  }

  function tween(from,to,ms,frame,complete) {
    if (!motion() || Math.abs(from-to) < .001) {
      frame(to);
      complete();
      return null;
    }
    const start = performance.now();
    let frameId;
    function tick(time) {
      const t = Math.min(1,Math.max(0,(time-start)/ms));
      frame(from + (to-from)*(1-Math.pow(1-t,3)));
      if (t < 1) frameId = requestAnimationFrame(tick);
      else complete();
    }
    frameId = requestAnimationFrame(tick);
    return {cancel:() => cancelAnimationFrame(frameId)};
  }

  function tray(open, animateChange = false) {
    panelMotion?.cancel();
    if (animateChange) {
      prepareSheet();
      toggle.focus({preventScroll:true});
    }
    expanded = open;
    toggle.setAttribute("aria-expanded",String(open));
    const body = el("import-panel-body");
    body.inert = stacked && !open;
    const finish = () => {
      sheet = Number(open);
      deck.inert = open;
      el("deck-shade").hidden = !open;
      body.hidden = stacked && !open;
      panel.style.transform = "";
      if (!open) panel.scrollTop = 0;
    };
    if (animateChange) panelMotion = tween(sheet,Number(open),290,showSheet,finish);
    else finish();
  }

  function collapsePanel() {
    if (!expanded) return false;
    tray(false,true);
    return true;
  }

  function remember() {
    views.set(importResultSource,{stacked,row:importRows[index]});
  }

  let position = 0, cardMotion, queuedFrame = 0, pendingPosition = 0;
  const clamp = (x,min,max) => Math.min(max,Math.max(min,x));
  const pendingText = new Map();
  function afterSlide(key,write) {
    if (stacked && (cardMotion || (drag?.locked && drag.node === results))) pendingText.set(key,write);
    else write();
  }

  function flushText() {
    for (const write of pendingText.values()) write();
    pendingText.clear();
  }

  function paint(value) {
    position=value;
    if (motion()) scene.show(value);
  }

  // Both dragging and settling use the same canvas and position. A new
  // gesture takes over at the last drawn frame, without a CSS handoff.
  function settle(step,velocity) {
    const from = position, to = index, distance = to-from;
    const travel = Math.abs(distance);
    // Velocity is in cards/ms. A Hermite segment matches the release
    // tangent and comes to rest with zero velocity. Clamp for monotonicity.
    // Repeated paging can retarget a still-moving deck. Catch up without
    // teleporting when more than two card widths remain.
    const speed = Math.max(0,Math.sign(distance)*velocity,(travel-1)*.008);
    const base = step ? 285 : 190;
    const duration = Math.round(clamp((115+(base-115)*Math.sqrt(travel)) /
      (1+speed*85),95,base));
    const slope = travel ? Math.min(3,speed*duration/travel) : 0;
    const at = t => from + distance*t*(t*(3-2*t) + slope*(1-t)*(1-t));
    const finish = () => {
      cardMotion = null;
      position=to;
      flushText();
      scene.rest(to);
    };
    if (!motion() || travel<.001) return finish();
    const start=performance.now();
    let frame;
    const task=cardMotion={cancel:()=>cancelAnimationFrame(frame)};
    function tick(now) {
      if(cardMotion!==task) return;
      const t=clamp((now-start)/duration,0,1);
      if(t>=1) return finish();
      paint(at(t));
      frame=requestAnimationFrame(tick);
    }
    paint(from);
    frame=requestAnimationFrame(tick);
  }

  function queuePaint(value) {
    pendingPosition = value;
    if (!queuedFrame) queuedFrame = requestAnimationFrame(() => {
      queuedFrame = 0;
      paint(pendingPosition);
    });
  }

  function stopSlide() {
    cardMotion?.cancel();
    cardMotion = null;
    if (queuedFrame) {
      cancelAnimationFrame(queuedFrame);
      queuedFrame = 0;
      paint(pendingPosition);
    }
  }

  // Use the same local object URLs as the import sheet. Only reset the view
  // when the source changes, so consecutive rows can share a zoomed detail.
  let originalNumber = 0, zoom = 1;
  function zoomOriginal(value,point) {
    const viewport = el("original-viewport");
    const image = el("original-image");
    // Short screenshots are centered, so the blank margins are outside the image.
    const centerX = point?.offsetX ?? viewport.scrollLeft + Math.min(image.clientWidth,viewport.clientWidth) / 2;
    const centerY = point?.offsetY ?? viewport.scrollTop + Math.min(image.clientHeight,viewport.clientHeight) / 2;
    const ratio = value / zoom;
    zoom = value;
    image.style.width = zoom * 100 + "%";
    image.style.cursor = zoom === 1 ? "zoom-in" : "zoom-out";
    el("original-fit").textContent = image.style.width;
    el("original-less").disabled = zoom <= 1;
    el("original-more").disabled = zoom >= 4;
    viewport.scrollLeft = zoom === 1 ? 0 : centerX * ratio - viewport.clientWidth / 2;
    viewport.scrollTop = zoom === 1 ? 0 : centerY * ratio - viewport.clientHeight / 2;
  }

  function syncOriginal() {
    el("original-drawer").hidden = !importScreenshots.length;
    if (el("deck-original").inert) return;
    const linked = importRows[index]?.screenshot;
    const number = linked || originalNumber || 1;
    const choice = el("original-choice");
    choice.hidden = !!linked;
    el("original-title").hidden = !linked;
    if (!linked) {
      if (choice.length !== importScreenshots.length) {
        choice.replaceChildren(...importScreenshots.map(({number}) => new Option("参考图 " + number,number)));
      }
      choice.value = number;
    }
    el("original-title").textContent = "原图 " + number + " / " + importScreenshots.length;
    if (number !== originalNumber) showOriginal(number);
  }

  function showOriginal(number) {
    originalNumber = number;
    const image = el("original-image");
    image.alt = "导入截图 " + number;
    image.src = importScreenshots[number - 1].url;
    zoomOriginal(1);
  }

  function compare(open) {
    if (open && (!importScreenshots.length || !stacked)) return;
    const button = el("deck-original-toggle");
    el("original-drawer").classList.toggle("is-open",open);
    el("deck-original").inert = !open;
    button.setAttribute("aria-expanded",String(open));
    button.querySelector("span").textContent = open ? "收起原图" : "查看原图";
    if (open) syncOriginal();
  }

  function toggleOriginal() {
    if (folding || expanded || drag) return;
    closeImportCategoryMenu();
    compare(el("deck-original").inert);
  }

  function place() {
    el("deck-prev").disabled = !index;
    el("deck-next").disabled = index === importRows.length - 1;
    el("deck-page").textContent = (index + 1) + " / " + importRows.length;
    syncOriginal();
    remember();
  }

  function turn(step,velocity = 0) {
    if (!stacked || expanded || folding) return;
    closeImportCategoryMenu();
    stopSlide();
    const previous = index;
    index = clamp(index + step,0,importRows.length-1);
    results.children[previous].inert = previous !== index;
    results.children[index].inert = false;
    place();
    settle(step,velocity);
  }

  function layout(asCards) {
    stacked = asCards;
    drag = null;
    stopSlide();
    flushText();
    scene.reset();
    if (asCards) el("close-import").before(classify);
    else {
      compare(false);
      originalNumber = 0;
      el("original-image").removeAttribute("src");
      el("original-choice").replaceChildren();
      panel.querySelector(".classify-actions").append(classify);
    }
    shell.classList.toggle("deck-open",stacked);
    el("import-overlay").classList.toggle("show-deck",stacked);
    deck.hidden = toggle.hidden = !stacked;
    el("import-title").hidden = stacked;
    tray(false);
    const target = el(stacked ? "deck-host" : "import-list");
    if (results.parentNode !== target) target.append(results);
    for (const layer of results.children) {
      const row = layer.firstElementChild;
      const title = row.querySelector(".import-row-title strong");
      title.toggleAttribute("data-long",title.textContent.length > 24);
      const amount = row.querySelector('[data-import-field="amountText"]');
      amount.toggleAttribute("data-wide",amount.value.length > 9);
      const button = row.querySelector(".deck-view");
      button.title = stacked ? "最小化为列表" : "堆叠为卡片";
      button.setAttribute("aria-label",button.title);
      layer.inert = stacked && layer !== results.children[index];
      if (!stacked) row.scrollTop = 0;
    }
    if (stacked) {
      position=index;
      place();
      scene.rest(index);
    }
  }

  function raise(i) {
    index = i;
    layout(true);
    animate(el("deck-host"),[{transform:"translateY(55%)"},{transform:"none"}],350);
    animate(panel,[{transform:"translateY(-65px)"},{transform:"none"}],320);
    results.children[index].querySelector(".deck-view").focus({preventScroll:true});
  }

  function minimize() {
    if (folding) return;
    stopSlide();
    flushText();
    scene.rest(index);
    const finish = () => {
      cancelFold();
      layout(false);
      remember();
      const row = results.children[index];
      const bounds = row.getBoundingClientRect();
      panel.scrollTop += bounds.top - panel.getBoundingClientRect().top - Math.max(12,(panel.clientHeight - bounds.height) / 2);
      row.querySelector(".deck-view").focus({preventScroll:true});
      animate(panel,[{transform:"translateY(12%)",opacity:.45},{transform:"none",opacity:1}],210);
      animate(row,[{transform:"translateY(-58px) scale(.9)",background:"#deefe5"},{transform:"none",background:"white"}],270);
    };
    folding = animate(deck,[{transform:"none",opacity:1},{transform:"translateY(42%)",opacity:0}],230);
    if (folding) {
      folding.onfinish = finish;
      // Some WebViews suspend animation frames in the background. Don't strand the form.
      foldTimer = setTimeout(finish,360);
    } else finish();
  }

  function cancelFold() {
    clearTimeout(foldTimer);
    if (folding) {
      folding.onfinish = null;
      folding.cancel();
      folding = null;
    }
  }

  function refresh(focusIndex) {
    cancelFold();
    const view = views.get(importResultSource);
    const useCards = importRows.length > 0 && (view?.stacked ?? importResultSource !== "local");
    index = focusIndex ?? Math.max(0,importRows.indexOf(view?.row));
    if (useCards && (!stacked || focusIndex !== undefined)) raise(index);
    else layout(useCards);
  }

  function reset() {
    cancelFold();
    pendingText.clear();
    views.clear();
    index = 0;
    layout(false);
    panel.scrollTop = 0;
  }

  function handleKey(event) {
    if (!stacked) return false;
    if (event.key === "Escape") {
      if (collapsePanel()) return true;
      if (el("deck-original").inert) return false;
      toggleOriginal();
      el("deck-original-toggle").focus({preventScroll:true});
      return true;
    }
    if (event.target.closest("#deck-original")) return false;
    if (expanded || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest("input,select,textarea,summary") || !["ArrowLeft","ArrowRight"].includes(event.key)) return false;
    event.preventDefault();
    turn(event.key === "ArrowLeft" ? -1 : 1);
    return true;
  }

  // Use the last 80 ms of the gesture, including the up event so a
  // pause before lifting produces a stationary release. Ignore duplicate
  // timestamps and avoid amplifying jitter from very short sample windows.
  function releaseSpeed(samples) {
    const last = samples[samples.length-1];
    const horizon = last.time-80;
    const start = samples[0], next = samples[1];
    if (!next || last.time <= start.time) return 0;
    let x = start.x;
    if (start.time < horizon)
      x += (next.x-start.x)*(horizon-start.time)/(next.time-start.time);
    return (last.x-x)/clamp(last.time-start.time,16,80);
  }

  function bindDrag(node,axis) {
    const horizontal = axis === "x";
    let suppressClick = false;
    function start(event,point,id) {
      suppressClick = false;
      if (!stacked || folding || drag) return;
      if (horizontal) {
        if (expanded || importRows.length < 2 ||
          (event.target.matches("input:focus:not([type=checkbox]),textarea:focus") && event.target === document.activeElement)) return;
      } else if (!event.target.closest(".dialog-head") &&
        (panel.scrollTop > 0 || event.target.closest("input,select,button,textarea,summary,a"))) return;
      drag = {node,id,x:point.clientX,y:point.clientY,time:event.timeStamp,
        header:!!event.target.closest(".dialog-head"),locked:false,delta:0,
        samples:[{x:point.clientX,time:event.timeStamp}]};
    }

    function move(event,point) {
      const dx = point.clientX - drag.x, dy = point.clientY - drag.y;
      const delta = horizontal ? dx : dy;
      if (!drag.locked) {
        if (Math.max(Math.abs(dx),Math.abs(dy)) < 7) return;
        if (Math.abs(delta) <= Math.abs(horizontal ? dy : dx) ||
            (!horizontal && !drag.header && expanded && dy < 0)) {
          drag = null;
          return;
        }
        drag.locked = true;
        suppressClick = true;
        closeImportCategoryMenu();
        if (horizontal) {
          stopSlide();
          el("deck-host").getAnimations?.().forEach(animation => animation.cancel());
          drag.width = results.clientWidth;
          drag.origin = position;
        } else {
          prepareSheet();
          drag.origin = sheet;
        }
      }
      if (event.cancelable) event.preventDefault();
      drag.delta = delta;
      if (horizontal) {
        const samples = drag.samples, time = event.timeStamp;
        if (time > samples[samples.length-1].time) samples.push({x:point.clientX,time});
        else samples[samples.length-1].x = point.clientX;
        while (samples.length > 2 && samples[1].time <= time-80) samples.shift();
        const target = clamp(drag.origin - delta / drag.width,index-1,index+1);
        const bounded = clamp(target,0,importRows.length-1);
        queuePaint(bounded + (target-bounded)*.12);
      } else {
        showSheet(clamp(drag.origin - delta / Math.max(1,panelRange),0,1));
      }
    }

    function end(event,point,cancelled) {
      if (drag?.node !== node) return;
      // A quick flick can produce a down and an up without a delivered move.
      if (!cancelled && point) move(event,point);
      const gesture = drag;
      drag = null;
      if (!gesture?.locked) return;
      const d = gesture.delta;
      const speed = Math.abs(d)/Math.max(1,event.timeStamp-gesture.time);
      const threshold = horizontal ? Math.min(45,gesture.width*.13) : 48;
      const commit = !cancelled && (Math.abs(d) >= threshold || (Math.abs(d) >= 14 && speed > .35));
      if (horizontal) turn(commit ? -Math.sign(d) : 0,
        cancelled ? 0 : -releaseSpeed(gesture.samples)/gesture.width);
      else tray(commit ? d < 0 : expanded,true);
    }

    // Touch identifiers survive a WebView's implicit pointer capture handoffs.
    // Keep native taps and vertical scrolling until the drag direction is clear.
    node.addEventListener("touchstart",event => {
      if (event.touches.length !== 1) return end(event,null,true);
      const finger = event.touches[0];
      start(event,finger,finger.identifier);
    },{passive:true});
    node.addEventListener("touchmove",event => {
      if (drag?.node !== node) return;
      if (event.touches.length !== 1) return end(event,null,true);
      const finger = event.touches[0];
      if (finger.identifier === drag.id) move(event,finger);
    },{passive:false});
    for (const type of ["touchend","touchcancel"]) node.addEventListener(type,event => {
      if (drag?.node !== node) return;
      const finger = Array.from(event.changedTouches).find(t => t.identifier === drag.id);
      if (finger || type === "touchcancel") end(event,finger,type === "touchcancel");
    },{passive:false});

    // Mouse and pen can leave the card while dragging. Listen until release.
    node.addEventListener("pointerdown",event => {
      if (event.pointerType === "touch" || !event.isPrimary || event.button !== 0) return;
      start(event,event,event.pointerId);
    });
    const matches = event => event.pointerType !== "touch" && drag?.node === node && drag.id === event.pointerId;
    window.addEventListener("pointermove",event => { if (matches(event)) move(event,event); });
    for (const type of ["pointerup","pointercancel"]) window.addEventListener(type,event => {
      if (matches(event)) end(event,event,type === "pointercancel");
    });
    window.addEventListener("blur",event => end(event,null,true));
    node.addEventListener("click",event => {
      if (suppressClick && event.detail) {
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
      }
    },true);
  }

  function bind() {
    shell = el("import-shell");
    deck = el("import-deck");
    results = el("import-results");
    scene = createDeckCanvas(el("deck-host"),results);
    panel = el("import-panel");
    toggle = el("deck-toggle");
    classify = el("auto-classify").parentElement;
    toggle.addEventListener("click",() => tray(!expanded,true));
    el("deck-shade").addEventListener("click",collapsePanel);
    el("deck-original-toggle").addEventListener("click",toggleOriginal);
    el("original-image").addEventListener("click",event => zoomOriginal(zoom === 1 ? 2.5 : 1,event));
    el("original-choice").addEventListener("change",event => showOriginal(Number(event.target.value)));
    el("original-less").addEventListener("click",() => zoomOriginal(Math.max(1,zoom - .5)));
    el("original-more").addEventListener("click",() => zoomOriginal(Math.min(4,zoom + .5)));
    el("original-fit").addEventListener("click",() => zoomOriginal(1));
    el("deck-prev").addEventListener("click",() => turn(-1));
    el("deck-next").addEventListener("click",() => turn(1));
    results.addEventListener("click",event => {
      if (!event.target.closest(".deck-view")) return;
      closeImportCategoryMenu();
      if (stacked) minimize();
      else raise(Number(event.target.closest("[data-import-row]").dataset.importRow));
    });

    results.addEventListener("input",event => {
      const input = event.target;
      if (input.dataset.importField === "amountText") input.toggleAttribute("data-wide",input.value.length > 9);
    });
    bindDrag(results,"x");
    bindDrag(panel,"y");
    panel.querySelector(".dialog-head").addEventListener("click",event => {
      if (stacked && event.target === event.currentTarget) tray(!expanded,true);
    });
  }

  return {viewButton,bind,refresh,reset,syncOriginal,progress,collapsePanel,handleKey,afterSlide};
})();
