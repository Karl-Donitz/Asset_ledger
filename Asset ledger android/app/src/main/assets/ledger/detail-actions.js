let batching = false;

function setBatchMode(enabled) {
  positionOrder.cancel();
  batching = enabled;
  el("detail-back").textContent = enabled ? "取消选择" : "返回管理";
  el("detail-page").classList.toggle("batching",enabled);
  el("detail-batch").setAttribute("aria-pressed",String(enabled));
  el("batch-bar").inert = !enabled;
  if (enabled) prepareBatchSelection(true);
  else {
    for (const id of batchLockedControls) el(id).disabled = false;
    renderAssetDetails();
    renderAmountEditButtons();
    el(el("detail-batch").disabled ? "detail-heading" : "detail-batch").focus({preventScroll:true});
  }
}

const batchLockedControls = ["detail-add","detail-import","detail-history","detail-save","detail-clear","remainder-edit","remainder-transfer","detail-undo","detail-redo"];

function prepareBatchSelection(showHint) {
  for (const id of batchLockedControls) el(id).disabled = true;
  el("detail-error").hidden = true;
  updateBatchSelection();
  positionOrder.prepare(showHint);
}

// The mixed order only controls the display across branches. A category's
// actual positions (and the account picker) keep their own relative order.
function mixedPositionOrder(entries,order = record().accountOrder) {
  if (!order?.length) return entries;
  const rank = new Map(order.map((id,i) => [id,i]));
  return entries.sort((a,b) => (rank.get(a.item.id) ?? Infinity) - (rank.get(b.item.id) ?? Infinity));
}

function savePositionOrder(ids) {
  const wanted = new Set(ids);
  function ordered(items) {
    const map = new Map(items.map(item => [item.id,item]));
    const present = ids.filter(id => map.has(id));
    let i = 0;
    return items.map(item => wanted.has(item.id) ? map.get(present[i++]) : item);
  }
  const next = copy(state), active = next[state.mode];
  const categories = detailCategories().map(node => node.id);
  const saved = active.positions;
  const visible = categories.filter(id => saved[id]?.some(item => wanted.has(item.id)));
  if (visible.length > 1 || active.accountOrder) {
    // Replace only slots in the current view, keeping every other branch in place.
    const all = mixedPositionOrder(nodes.flatMap(node => (saved[node.id] || []).map(item => ({item}))));
    active.accountOrder = ordered(all.map(entry => entry.item)).map(item => item.id);
  }
  for (const id of visible) saved[id] = ordered(saved[id]);
  if (!save(next,true)) {
    notify("账户排序未保存，已恢复原顺序");
    return false;
  }
  // Never commit amount drafts or revive an old sort when undoing an edit.
  for (const positions of [positionsDraft,...undoAmountEdits.map(s => s.positions),...redoAmountEdits.map(s => s.positions)]) {
    for (const id of categories) if (positions?.[id]) positions[id] = ordered(positions[id]);
  }
  return true;
}

const positionOrder = (() => {
  const hintKey = "asset-ledger.position-order-hint.v1";
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cards = () => [...el("detail-items").children];
  let drag = null, guide = null;
  const motions = new Set();

  function stopGuide() {
    if (!guide) return;
    for (const animation of guide.animations) animation.cancel();
    for (const row of guide.rows) row.classList.remove("swap-focus");
    for (const cue of guide.cues) cue.remove();
    guide.backdrop.remove();
    guide = null;
  }

  function prepare(showHint) {
    const rows = cards();
    for (const row of rows) row.querySelector(".position-grip").disabled = rows.length < 2;
    if (!showHint || rows.length < 2) return;
    try {
      const seen = Number(localStorage.getItem(hintKey)) || 0;
      if (seen >= 2) return;
      localStorage.setItem(hintKey,String(seen + 1));
    } catch { return; }
    const [a,b] = rows;
    if (b.getBoundingClientRect().bottom > innerHeight - el("batch-bar").offsetHeight - 24) {
      a.scrollIntoView({block:"center",behavior:"instant"});
    }
    const top = a.getBoundingClientRect(), bottom = b.getBoundingClientRect();
    const gap = bottom.top - top.bottom;
    const still = reduced();
    const spread = still ? 0 : Math.max(0,Math.min(20,top.top-6,innerHeight-bottom.bottom-6));
    const grip = a.querySelector(".position-grip").getBoundingClientRect();
    const x = grip.left + grip.width/2;
    // Keep the two glass paths between the handles, independent of the moving cards.
    const upper = top.top + top.height/2 - spread, lower = bottom.top + bottom.height/2 + spread;
    const cues = [
      createGuideArrowEl(x-10,upper+6,x-10,lower,0,18),
      createGuideArrowEl(x+10,lower-6,x+10,upper,0,18)
    ];
    const backdrop = document.createElement("div");
    backdrop.className = "position-swap-backdrop";
    backdrop.setAttribute("aria-hidden","true");
    const timing = {duration:2200,fill:"both"};
    const fade = backdrop.animate([{opacity:0},{opacity:1,offset:.1},{opacity:1,offset:.9},{opacity:0}],timing);
    const session = guide = {backdrop,cues,rows:[a,b],animations:[fade],scroll:scrollY};
    // After exchanging unequal-height cards the two handle centres shift together.
    const shift = still ? 0 : (bottom.height-top.height)/2;
    for (const cue of cues) {
      cue.classList.add("position-swap-cue");
      session.animations.push(cue.animate([
        {opacity:0},{opacity:0,offset:.06},{opacity:1,offset:.16},
        {translate:"0 0",offset:.2},{translate:"0 " + shift + "px",offset:.44},
        {translate:"0 " + shift + "px",offset:.56},{translate:"0 0",offset:.8},
        {opacity:1,offset:.84},{opacity:0,offset:.94},{opacity:0}
      ],timing));
    }
    document.body.append(backdrop,...cues);
    for (const row of session.rows) {
      row.classList.add("swap-focus");
      if (still) continue;
      const distance = row === a ? bottom.height + gap : -top.height - gap;
      const lift = row === a ? -spread : spread;
      const rest = "translate3d(0,0,0)", raised = "translate3d(0," + lift + "px,0)";
      const swap = "translate3d(0," + (distance-lift) + "px,0)";
      const pass = "translate3d(" + (row === a ? -7 : 7) + "px," + distance/2 + "px,0) scale(.97)";
      session.animations.push(row.animate([
        {transform:rest,easing:"ease-out"},{transform:raised,offset:.1},
        {transform:raised,offset:.2,easing:"ease-in"},{transform:pass,offset:.32,easing:"ease-out"},
        {transform:swap,offset:.44},{transform:swap,offset:.56,easing:"ease-in"},
        {transform:pass,offset:.68,easing:"ease-out"},{transform:raised,offset:.8},
        {transform:raised,offset:.9,easing:"ease-in-out"},{transform:rest}
      ],timing));
    }
    fade.onfinish = () => { if (guide === session) stopGuide(); };
  }

  function move(rows,from,to) {
    if (from === to || !rows[to]) return false;
    const row = rows[from], target = rows[to];
    const order = rows.map(r => r.dataset.position);
    order.splice(to,0,order.splice(from,1)[0]);
    if (!savePositionOrder(order)) return false;
    target.parentNode.insertBefore(row,to > from ? target.nextSibling : target);
    return true;
  }

  function finish(commit) {
    if (!drag) return;
    const {rows,from,to,grip,pointer,frame} = drag;
    drag = null;
    cancelAnimationFrame(frame);
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    const row = rows[from];
    const animate = !reduced() && row.isConnected;
    const starts = animate ? rows.map(item => item.getBoundingClientRect().top) : [];
    for (const item of rows) {
      item.style.transform = "";
      item.style.transition = "";
    }
    row.classList.remove("lifted");
    if (commit && batching && row.isConnected) move(rows,from,to);
    const shifts = starts.map((y,i) => y - rows[i].getBoundingClientRect().top);
    shifts.forEach((dy,i) => {
      if (Math.abs(dy) < 1) return;
      const animation = rows[i].animate([{transform:"translateY(" + dy + "px)"},{transform:"translateY(0)"}],
        {duration:180,easing:"cubic-bezier(.2,.8,.25,1)"});
      motions.add(animation);
      animation.onfinish = () => motions.delete(animation);
    });
  }

  function cancel() {
    stopGuide();
    finish(false);
    for (const motion of motions) motion.cancel();
    motions.clear();
  }

  function position() {
    const {rows,from,boxes,startY,startScroll,y,gap} = drag;
    const origin = boxes[from];
    const dy = Math.max(boxes[0].top-origin.top,Math.min(boxes.at(-1).bottom-origin.bottom,y-startY+scrollY-startScroll));
    rows[from].style.transform = "translate3d(0," + dy + "px,0) scale(1.015)";
    let to = from;
    // The leading edge crosses the midpoint of its neighbour, including
    // when a long name wraps and adjacent cards have different heights.
    while (to+1 < rows.length && origin.bottom+dy > boxes[to+1].top + boxes[to+1].height/2) to++;
    while (dy < 0 && to > 0 && origin.top+dy < boxes[to-1].bottom - boxes[to-1].height/2) to--;
    if (to === drag.to) return;
    drag.to = to;
    rows.forEach((row,i) => {
      if (i === from) return;
      const shift = i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
      row.style.transform = shift ? "translateY(" + shift*(origin.height + gap) + "px)" : "";
    });
  }

  function tick() {
    if (!drag) return;
    const {y,limit,boxes,startScroll,startY} = drag;
    const before = scrollY;
    const offset = before - startScroll;
    // Stop at this category's edges even in a parent category's combined list.
    if (y < 64 && y < startY - 5 && boxes[0].top < offset) {
      window.scrollBy(0,Math.max(-14,(y-64)/4,boxes[0].top-offset));
    } else if (y > limit-60 && y > startY + 5 && boxes.at(-1).bottom > offset+limit) {
      window.scrollBy(0,Math.min(14,(y-limit+60)/4,boxes.at(-1).bottom-offset-limit));
    }
    position();
    drag.frame = before !== scrollY ? requestAnimationFrame(tick) : 0;
  }

  function bind() {
    const list = el("detail-items");
    document.addEventListener("pointerdown",event => {
      if (guide) stopGuide();
      if (drag && event.pointerId !== drag.pointer) cancel();
    },true);
    list.addEventListener("pointerdown",event => {
      const grip = event.target.closest(".position-grip");
      if (!batching || !grip || grip.disabled || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      cancel();
      const row = grip.closest(".position-card"), rows = cards(), from = rows.indexOf(row);
      const boxes = rows.map(item => item.getBoundingClientRect());
      const limit = Math.min(innerHeight,el("batch-bar").getBoundingClientRect().top);
      grip.setPointerCapture(event.pointerId);
      drag = {grip,pointer:event.pointerId,rows,boxes,from,to:from,startY:event.clientY,y:event.clientY,
        startScroll:scrollY,gap:boxes[1].top-boxes[0].bottom,limit,frame:0};
      row.classList.add("lifted");
      if (!reduced()) for (const item of rows) if (item !== row) item.style.transition = "transform .18s ease";
    });
    list.addEventListener("pointermove",event => {
      if (drag?.pointer !== event.pointerId) return;
      drag.y = event.clientY;
      if (!drag.frame) drag.frame = requestAnimationFrame(tick);
    });
    list.addEventListener("pointerup",event => {
      if (drag?.pointer !== event.pointerId) return;
      drag.y = event.clientY;
      position();
      finish(true);
    });
    for (const type of ["pointercancel","lostpointercapture"]) list.addEventListener(type,event => {
      if (event.pointerId === drag?.pointer) finish(false);
    });
    list.addEventListener("contextmenu",event => {
      if (event.target.closest(".position-grip")) event.preventDefault();
    });
    list.addEventListener("keydown",event => {
      if (!batching || !event.target.matches(".position-grip") || !["ArrowUp","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      cancel();
      const row = event.target.closest(".position-card"), rows = cards(), from = rows.indexOf(row);
      if (move(rows,from,from + (event.key === "ArrowUp" ? -1 : 1))) event.target.focus();
    });
    window.addEventListener("scroll",() => {
      if (guide && scrollY !== guide.scroll) stopGuide();
    },{passive:true});
    window.addEventListener("blur",cancel);
    window.addEventListener("resize",cancel);
    document.addEventListener("visibilitychange",() => { if (document.hidden) cancel(); });
  }
  return {prepare,bind,cancel};
})();

function updateBatchSelection() {
  const choices = el("detail-items").querySelectorAll(".batch-choice input");
  let count = 0;
  for (const choice of choices) {
    choice.closest("article").classList.toggle("selected",choice.checked);
    if (choice.checked) count++;
  }
  el("batch-count").textContent = "已选 " + count + " 项";
  el("batch-all").checked = count === choices.length;
  el("batch-all").indeterminate = count > 0 && count < choices.length;
  el("batch-delete").disabled = el("batch-transfer").disabled = !count;
}

function selectedPositions() {
  return [...el("detail-items").querySelectorAll(".batch-choice input:checked")].map(input => {
    const {positionCategory:source,position:itemId} = input.closest("article").dataset;
    return {source,itemId,item:activePositions(source).find(entry => entry.id === itemId)};
  });
}

function openBatchDelete() {
  const selected = selectedPositions();
  if (!selected.length) return;
  const total = selected.reduce((sum,{item}) => sum + item.amount,0);
  clearTarget = "batch";
  el("clear-title").textContent = "删除选中的 " + selected.length + " 项资产？";
  el("clear-copy").textContent = "分类合计将变动 " + signedMoney(-total) + "。项目将移至已删除列表，动账记录保留。确认后请点「保存」。";
  el("clear-confirm").textContent = "确认删除";
  el("clear-error").hidden = true;
  detailOverlay = "clear-overlay";
  showDialog(detailOverlay,el("batch-delete"),"clear-cancel");
}

function deleteSelectedPositions() {
  const selected = selectedPositions();
  const deficit = selected.find(({source}) => record().legacyDeficits?.[source]);
  if (deficit) {
    el("clear-error").textContent = deficitMessage(byId[deficit.source]);
    el("clear-error").hidden = false;
    return;
  }
  if (!selected.length || selected.some(({source,item}) => !item || categoryDraftAmount(source) === null)) {
    el("clear-error").textContent = "请先核对所选资产及其分类金额。";
    el("clear-error").hidden = false;
    return;
  }
  // Like single deletion, archive in the draft and wait for the user's Save.
  recordAmountEdit();
  for (const {source,item} of selected) {
    const current = categoryDraftAmount(source);
    updatePositionDraft(source,current,current - item.amount,"delete",{...item,amount:0,archived:true},item);
  }
  closeDetailOverlay();
  setBatchMode(false);
  el("detail-save").focus();
  notify("已删除 " + selected.length + " 项，请点「保存」");
}

function renderRemainderFields(container, transfer) {
  const fields = [];
  for (const node of detailCategories()) {
    const available = categoryDraftAmount(node.id) - positionTotal(node.id);
    const deficit = record().legacyDeficits?.[node.id];
    if (transfer && !available) continue;
    const path = [...node.parents].reverse().concat(node.id);
    const name = path.slice(path.indexOf(detailsCategory)).map(id => byId[id].name).join(" / ") +
      (node.isLiability ? "（填写欠款数额）" : "");
    fields.push('<label class="field"><span>' + escapeHtml(name) + '<small>' +
      (transfer ? "可转 " : "当前 ") + money(available) + '</small></span>' +
      '<input data-remainder="' + node.id + '" inputmode="decimal" maxlength="18" autocomplete="off" value="' +
       (deficit ? "" : (Math.abs(available) / 100).toFixed(2)) + '"' +
       (deficit ? ' placeholder="核对后填写"' : '') + '></label>');
  }
  container.innerHTML = fields.join("");
}

function readRemainderFields(container, transfer) {
  const changes = [];
  for (const input of container.querySelectorAll("input")) {
    const source = input.dataset.remainder;
    const parsed = parseFixed(input.value,maxAmount,true);
    const debt = byId[source].isLiability;
    const amount = debt && parsed ? -parsed : parsed;
    const current = categoryDraftAmount(source);
    const allocated = positionTotal(source);
    const available = current - allocated;
    let message;
    if (record().legacyDeficits?.[source]) {
      if (transfer && !input.value.trim()) continue;
      if (transfer) throw Error(deficitMessage(byId[source]));
      // Leaving an old deficit blank preserves it when editing sibling categories.
      if (!input.value.trim()) {
        changes.push({source,amount:available,available,current});
        continue;
      }
    }
    if (current === null) message = "请先修正分类金额。";
    else if (!validBalance(amount,debt)) message = "请填写非负金额，最多两位小数。";
    else if (transfer && Math.abs(amount) > Math.abs(available)) message = "转出金额不能超过本级未分配余额。";
    else if (!transfer && Math.abs(amount + allocated) > maxAmount) message = "本级金额超过可录入上限。";
    if (message) throw Error(byId[source].name + "：" + message);
    changes.push({source,amount,available,current});
  }
  return changes;
}

function updateRemainderPreview() {
  const preview = el("remainder-preview");
  const submit = el("remainder-submit");
  el("remainder-error").hidden = true;
  try {
    const entries = readRemainderFields(el("remainder-fields"),false);
    const sum = entries.reduce((total,entry) => total + entry.amount,0);
    const delta = entries.reduce((total,entry) => total + entry.amount - entry.available,0);
    preview.textContent = "未分配合计 " + money(sum) + " · 分类变动 " + signedMoney(delta);
    submit.disabled = entries.every(entry => entry.amount === entry.available);
    submit.textContent = sum === 0 && delta !== 0 ? "确认清零" : "保存";
    return entries;
  } catch (error) {
    el("remainder-error").textContent = error.message;
    el("remainder-error").hidden = false;
    preview.textContent = "未分配合计 —";
    submit.disabled = true;
  }
}

function submitRemainders(event) {
  event.preventDefault();
  const entries = updateRemainderPreview();
  if (!entries || el("remainder-submit").disabled) return;
  const changed = entries.filter(entry => entry.amount !== entry.available);
  recordAmountEdit();
  for (const {source,amount,available,current} of changed) {
    trackMovement(source,current,"edit");
    setCategoryAmountDraft(source,current - available + amount);
    trackMovement(source,current - available + amount,"edit");
  }
  autoSaveDetails(new Set(changed.map(entry => entry.source)));
  closeDetailOverlay();
  renderAssetDetails();
}

function bindDetailActions() {
  positionOrder.bind();
  el("detail-batch").addEventListener("click",() => setBatchMode(!batching));
  el("batch-cancel").addEventListener("click",() => setBatchMode(false));
  el("detail-items").addEventListener("change",updateBatchSelection);
  el("batch-all").addEventListener("change",event => {
    for (const choice of el("detail-items").querySelectorAll(".batch-choice input")) choice.checked = event.target.checked;
    updateBatchSelection();
  });
  el("batch-delete").addEventListener("click",openBatchDelete);
  el("batch-transfer").addEventListener("click",event => {
    const selected = selectedPositions();
    const total = selected.reduce((sum,{item}) => sum + item.amount,0);
    openTransfer(selected.map(({source,itemId}) => ({source,itemId})),event.currentTarget,
      "批量转移分类","已选 " + selected.length + " 项，共 " + money(total) + "。请选择目标分类。");
  });
  el("remainder-edit").addEventListener("click",event => {
    const fields = el("remainder-fields");
    renderRemainderFields(fields,false);
    fields.querySelector("input").id = "remainder-first";
    updateRemainderPreview();
    detailOverlay = "remainder-overlay";
    showDialog(detailOverlay,event.currentTarget,"remainder-first");
  });
  el("remainder-clear").addEventListener("click",() => {
    for (const field of el("remainder-fields").querySelectorAll("input")) field.value = "0.00";
    updateRemainderPreview();
  });
  el("remainder-fields").addEventListener("input",updateRemainderPreview);
  el("remainder-form").addEventListener("submit",submitRemainders);
  el("remainder-transfer").addEventListener("click",event => {
    openTransfer(null,event.currentTarget,"转移未分配金额","填写各分类转出金额（元）。默认全部转出，填 0 可跳过该分类。");
  });
}
