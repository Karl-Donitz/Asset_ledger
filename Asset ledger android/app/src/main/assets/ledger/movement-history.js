let movementHistory = null;
let openHistoryRow = null;
let historyGesture = null;
let movementAction = null;

function openMovementHistory(category, item, trigger) {
  movementHistory = {
    category,itemId:item?.id,scope:item?.name ?? byId[category]?.name ?? "全部分类",
    origin:page,scroll:window.scrollY,
    returnId:trigger.id,
    returnData:Object.entries(trigger.dataset).find(([key]) => key === "history" || key === "itemHistory")
  };
  showPage("history");
  renderMovementHistory();
  el("history-title").focus({preventScroll:true});
}

function backFromMovementHistory() {
  const {origin,scroll,returnId,returnData} = movementHistory;
  movementHistory = null;
  setHistoryRow(null);
  showPage(origin);
  window.scrollTo(0,scroll);
  const key = returnData?.[0] === "itemHistory" ? "item-history" : "history";
  const trigger = returnId ? el(returnId) : document.querySelector('[data-' + key + '="' + returnData[1] + '"]');
  trigger?.focus({preventScroll:true});
}

function matchesMovementHistory(event) {
  const {category,itemId} = movementHistory;
  return itemId ? event.item === itemId : !category || event.category === category || event.parents.includes(category);
}

function visibleMovements() {
  return record().movements.map((event,index) => ({event,index}))
    .filter(({event}) => matchesMovementHistory(event)).reverse();
}

function isTransferMovement(event) {
  return event.kind === "transferOut" || event.kind === "transferIn";
}

function movementAmounts(event) {
  return event.item && !isTransferMovement(event) ? [event.itemBefore,event.itemAfter] : [event.before,event.after];
}

function signedMoney(delta) {
  return (delta < 0 ? "−" : delta > 0 ? "+" : "") + money(Math.abs(delta));
}

function renderMovementHistory() {
  setHistoryRow(null);
  const entries = visibleMovements();
  el("history-scope").textContent = movementHistory.scope;
  el("history-empty").hidden = entries.length > 0;
  el("history-export").disabled = !entries.length;
  el("history-clear").disabled = !entries.length;
  el("history-entries").innerHTML = entries.map(({event,index}) => {
    const [before,after] = movementAmounts(event);
    const categoryDelta = event.after - event.before;
    const context = [movementDate.format(event.at),event.categoryName,event.itemName].filter(Boolean);
    const total = event.item && categoryDelta !== after - before ?
      '<p class="section-copy">分类变动 ' + signedMoney(categoryDelta) + '</p>' : '';
    return '<li class="card history-row" data-movement="' + index + '">' +
      '<div class="history-actions" id="actions-movement-' + index + '" inert>' +
      '<button type="button" class="secondary" data-movement-action="edit"' +
      (isTransferMovement(event) ? ' disabled title="请在资产项目页转移资产"' : '') + '>编辑</button>' +
      '<button type="button" class="danger" data-movement-action="delete">删除</button></div>' +
      '<div class="history-card"><div class="history-head"><strong>' + movementLabels[event.kind] +
      '</strong><div class="history-more"><strong class="history-delta">' + signedMoney(after - before) +
      '</strong><button type="button" class="detail-icon history-toggle" data-movement-toggle aria-expanded="false" ' +
      'aria-label="动账记录操作" aria-controls="actions-movement-' + index + '">⋯</button></div></div>' +
      '<p>' + money(before) + ' → ' + money(after) + '</p>' + total +
      '<p class="section-copy">' + context.map(escapeHtml).join(" · ") + '</p></div></li>';
  }).join("");
}

function setHistoryRow(row, focusToggle = false) {
  const previous = openHistoryRow;
  openHistoryRow = row;
  if (previous && previous !== row) {
    previous.classList.remove("open");
    previous.querySelector(".history-actions").inert = true;
    previous.querySelector("[data-movement-toggle]").setAttribute("aria-expanded","false");
    if (focusToggle) previous.querySelector("[data-movement-toggle]").focus({preventScroll:true});
  }
  if (row) {
    row.classList.add("open");
    row.querySelector(".history-actions").inert = false;
    row.querySelector("[data-movement-toggle]").setAttribute("aria-expanded","true");
  }
}

function startHistorySwipe(event) {
  const card = event.target.closest(".history-card");
  if (!card || historyGesture || !event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
  const row = card.closest("[data-movement]");
  historyGesture = {row,pointer:event.pointerId,x:event.clientX,y:event.clientY,dragging:false};
}

function moveHistorySwipe(event) {
  const gesture = historyGesture;
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const {row,dragging} = gesture;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!dragging) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dx) <= Math.abs(dy)) {
      historyGesture = null;
      return;
    }
    gesture.dragging = true;
    row.classList.add("swiping");
    row.setPointerCapture(event.pointerId);
    if (openHistoryRow !== row) setHistoryRow(null);
  }
  const start = openHistoryRow === row ? -112 : 0;
  row.style.setProperty("--swipe",Math.min(0,Math.max(-112,start + dx)) + "px");
}

function endHistorySwipe(event) {
  const gesture = historyGesture;
  if (!gesture || gesture.pointer !== event.pointerId) return;
  historyGesture = null;
  const {row,dragging} = gesture;
  if (!dragging) return;
  const dx = event.clientX - gesture.x;
  if (event.type === "pointerup") {
    if (dx < -36) setHistoryRow(row);
    if (dx > 36 && openHistoryRow === row) setHistoryRow(null);
  }
  row.classList.remove("swiping");
  row.style.removeProperty("--swipe");
}

function openMovementAction(row, button) {
  const index = Number(row.dataset.movement);
  const event = record().movements[index];
  const [before,after] = movementAmounts(event);
  const deleting = button.dataset.movementAction === "delete";
  movementAction = {index,deleting};
  el("movement-title").textContent = deleting ? "删除动账记录" : "编辑动账金额";
  el("movement-context").textContent = [event.categoryName,event.itemName,movementLabels[event.kind]].filter(Boolean).join(" · ");
  el("movement-value-field").hidden = deleting;
  el("movement-delete-copy").hidden = !deleting;
  el("movement-delete-copy").textContent = isTransferMovement(event) ?
    "确定删除这条转移记录？所记资产和当前余额会保留。" :
    "确定删除这条动账记录并扣回它对余额的影响？";
  el("movement-value").value = ((after - before) / 100).toFixed(2);
  el("movement-error").hidden = true;
  el("movement-submit").className = deleting ? "danger" : "primary";
  el("movement-submit").textContent = deleting ? "确认删除" : "保存";
  detailOverlay = "movement-overlay";
  showDialog(detailOverlay,button,deleting ? "movement-cancel" : "movement-value");
}

function signedCents(raw) {
  const text = raw.trim().replace(/^[−－]/,"-").replace(/^＋/,"+");
  const amount = parseFixed(text.replace(/^[+-]/,""),maxAmount,true);
  return amount === null ? null : text.startsWith("-") ? -amount : amount;
}

function validHistoryAmount(amount) {
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= maxAmount;
}

function shiftMovement(event, category, item, categoryChange, itemChange, shiftBefore) {
  if (event.category !== category) return;
  event.before += shiftBefore ? categoryChange : 0;
  event.after += categoryChange;
  if (item && event.item === item) {
    event.itemBefore += shiftBefore ? itemChange : 0;
    event.itemAfter += itemChange;
    if (!validHistoryAmount(event.itemBefore) || !validHistoryAmount(event.itemAfter)) throw Error("调整后有项目的历史余额超出有效范围。");
  }
  if (!validHistoryAmount(event.before) || !validHistoryAmount(event.after)) throw Error("调整后有分类的历史余额超出有效范围。");
}

function shiftPosition(positions, category, item, change) {
  if (!item || !change) return;
  const entries = positions[category] ?? [];
  const position = entries.find(entry => entry.id === item);
  if (!position) return;
  const amount = position.amount + change;
  if (!validHistoryAmount(amount)) throw Error("调整后项目余额超出有效范围。");
  if (position.archived && amount > 0) {
    if (entries.some(entry => !entry.archived && positionKey(entry.name) === positionKey(position.name))) {
      throw Error("此操作会恢复已删除项目，请先处理分类下的同名资产。");
    }
    delete position.archived;
  }
  position.amount = amount;
}

function updateMovement(index, delta, deleting) {
  const next = copy(state);
  const active = next[state.mode];
  const event = active.movements[index];
  if (isTransferMovement(event)) {
    if (!deleting) throw Error("请在资产项目页转移资产。");
    active.movements.splice(index,1);
    if (!save(next,true)) throw Error("保存失败，请重试。");
    return;
  }
  const {category,item} = event;
  const [before,after] = movementAmounts(event);
  const previousDelta = after - before;
  const previousCategoryDelta = event.after - event.before;
  // A new item can have used money that was already counted in its category.
  const previousAllocation = item ? Math.max(0,previousDelta - previousCategoryDelta) : 0;
  const allocation = Math.min(previousAllocation,Math.max(0,delta));
  const itemChange = item ? delta - previousDelta : 0;
  const categoryChange = delta - allocation - previousCategoryDelta;
  if (itemChange && (Object.entries(active.positions).some(([id,entries]) => id !== category && entries.some(entry => entry.id === item)) ||
      active.movements.slice(index + 1).some(entry => entry.item === item && isTransferMovement(entry)))) {
    throw Error("这笔记录之后资产已转移。请在资产项目页更正当前金额。");
  }

  if (deleting) active.movements.splice(index,1);
  else {
    shiftMovement(event,category,item,categoryChange,itemChange,false);
    if (event.kind === "income" && delta < 0) event.kind = "expense";
    if (event.kind === "expense" && delta > 0) event.kind = "income";
  }
  for (let i = index + (deleting ? 0 : 1); i < active.movements.length; i++) {
    shiftMovement(active.movements[i],category,item,categoryChange,itemChange,true);
  }

  let correctedPositionsDraft = positionsDraft;
  let correctedAmountDraft = amountDraft;
  let correctedPending = pendingMovements;
  if (byId[category]) {
    const newAmount = (active.amounts[category] || 0) + categoryChange;
    shiftPosition(active.positions,category,item,itemChange);
    if (!validHistoryAmount(newAmount) || newAmount < positionTotal(category,active.positions)) {
      throw Error("调整后分类金额不足以覆盖具体资产，或超过可录入上限。");
    }
    active.amounts[category] = newAmount;
    if (positionsDraft) {
      correctedPositionsDraft = copy(positionsDraft);
      shiftPosition(correctedPositionsDraft,category,item,itemChange);
    }
    if (amountDraft || positionsDraft) {
      const raw = amountDraft?.[category];
      const draftAmount = raw === undefined ? newAmount :
        (raw.trim() ? parseFixed(raw,maxAmount,true) : 0);
      const adjusted = draftAmount === null ? null : draftAmount + (raw === undefined ? 0 : categoryChange);
      if (!validHistoryAmount(adjusted) || adjusted < positionTotal(category,correctedPositionsDraft ?? active.positions)) {
        throw Error("该分类的未保存金额与这次调整冲突。请先修正草稿。");
      }
      if (raw !== undefined && categoryChange) correctedAmountDraft = {...amountDraft,[category]:(adjusted / 100).toFixed(2)};
    }
    if (pendingMovements.some(entry => entry.category === category)) {
      correctedPending = copy(pendingMovements);
      for (const entry of correctedPending) shiftMovement(entry,category,item,categoryChange,itemChange,true);
    }
  }
  if (!save(next,true)) throw Error("保存失败，请重试。");
  positionsDraft = correctedPositionsDraft;
  amountDraft = correctedAmountDraft;
  pendingMovements = correctedPending;
  if (trackedAmounts.has(category)) trackedAmounts.set(category,trackedAmounts.get(category) + categoryChange);
  // Amount undo snapshots made before the correction contain the old category balance.
  pruneAmountEdits(new Set([category]));
}

function submitMovementAction(event) {
  event.preventDefault();
  const {index,deleting} = movementAction;
  const delta = deleting ? 0 : signedCents(el("movement-value").value);
  const error = el("movement-error");
  try {
    if (delta === null) throw Error("请输入有效的变动金额，最多两位小数。");
    const [before,after] = movementAmounts(record().movements[index]);
    if (deleting || delta !== after - before) updateMovement(index,delta,deleting);
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
    return;
  }
  movementAction = null;
  closeDetailOverlay();
  renderMovementHistory();
  const row = el("history-entries").querySelector('[data-movement="' + index + '"] [data-movement-toggle]');
  (row ?? el("history-title")).focus({preventScroll:true});
  notify(deleting ? "动账记录已删除" : "动账记录已保存");
}

function csvText(value) {
  const text = String(value);
  const safe = /^[\s]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g,'""') + '"';
}

function movementCsv(entries) {
  const fixed = cents => (cents / 100).toFixed(2);
  const rows = entries.map(({event}) => {
    const [before,after] = movementAmounts(event);
    return [...[movementDate.format(event.at),event.categoryName,event.itemName ?? "",movementLabels[event.kind]].map(csvText),
      ...[after - before,before,after,event.after - event.before,event.before,event.after].map(fixed)].join(",");
  });
  return "\ufeff时间,分类,资产名称,操作,变动金额（元）,变动前（元）,变动后（元）,分类变动（元）,分类变动前（元）,分类变动后（元）\r\n" +
    rows.join("\r\n") + "\r\n";
}

async function exportMovementHistory() {
  const csv = movementCsv(visibleMovements());
  if (window.ledgerOffline) {
    try {
      await window.ledgerOffline.exportMovements(csv);
      notify("动账记录已导出");
    } catch (error) {
      if (error?.name !== "AbortError") notify("导出失败，请重试。");
    }
  } else downloadText(csv,"text/csv;charset=utf-8","动账记录.csv");
}

function bindMovementHistory() {
  el("open-all-history").addEventListener("click",event => openMovementHistory(null,null,event.currentTarget));
  el("detail-history").addEventListener("click",event => openMovementHistory(detailsCategory,null,event.currentTarget));
  el("history-back").addEventListener("click",backFromMovementHistory);
  el("history-export").addEventListener("click",exportMovementHistory);
  el("movement-form").addEventListener("submit",submitMovementAction);
  el("movement-value").addEventListener("input",() => { el("movement-error").hidden = true; });
  const list = el("history-entries");
  list.addEventListener("click",event => {
    const row = event.target.closest("[data-movement]");
    const button = event.target.closest("button");
    if (!row || !button) return;
    if (button.hasAttribute("data-movement-toggle")) setHistoryRow(openHistoryRow === row ? null : row);
    else if (button.dataset.movementAction) openMovementAction(row,button);
  });
  list.addEventListener("pointerdown",startHistorySwipe);
  window.addEventListener("pointermove",moveHistorySwipe);
  window.addEventListener("pointerup",endHistorySwipe);
  window.addEventListener("pointercancel",endHistorySwipe);
}
