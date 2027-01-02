// A cleared movement no longer has display data. Keep only the changes needed
// to replay balances, including the original order when timestamps coincide.
function comparePosting(a,b) {
  return a.at - b.at || (a.binOrder ?? Number.MAX_SAFE_INTEGER) - (b.binOrder ?? Number.MAX_SAFE_INTEGER) ||
    (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
}

function validHistoryPath(id,parents) {
  return Array.isArray(parents) && parents.length <= maxCategoryDepth &&
    parents.every(isCategoryId) && new Set([id,...parents]).size === parents.length+1 &&
    (!parents.includes(liabilityRoot.id) || parents.at(-1) === liabilityRoot.id);
}

// Deletion removes the live node, not its identity at posting time. Never
// resolve names into IDs. Only use a path attested by that same category.
function historicalCategories(events,catalog) {
  const former = new Map();
  for (const e of events) {
    const id = e.category;
    if (catalog[id] || e.partialPath || !validHistoryPath(id,e.parents)) continue;
    const known = former.get(id);
    if (known === null || (known && known.parents.join("/") !== e.parents.join("/"))) {
      // Only a posting that actually needs this path must be refused.
      former.set(id,null);
      continue;
    }
    former.set(id,{id,parents:e.parents,isLiability:e.parents.includes(liabilityRoot.id),
      name:e.categoryName || known?.name || "已删除分类"});
  }
  return former;
}

// Early 3.2 previews rewrote the project balance but left the deleted
// category at 0 -> delta. Repair only a proven move, on copies, before the
// normal loader validates bill IDs, both account legs and repayment groups.
function repairPreviewTransfers(source,catalog) {
  if (source.ledgerRevision !== undefined && source.ledgerRevision !== 2) return source;
  const damaged = e => e?.item && e.bookId && !catalog[e.category] && !e.legacyBalance &&
    (!e.categoryName || !Array.isArray(e.parents) || (e.before === 0 && e.itemBefore !== 0));
  if (!Array.isArray(source.movements) || !source.movements.some(damaged)) return source;
  const movements = source.movements.map(e => ({...e}));
  const affected = new Set(movements.filter(damaged).map(e => e.category));
  const checks = (source.checks ?? []).map(expandCheck);
  const hidden = new Set(checks);
  const history = [...movements,...checks].sort(comparePosting);
  const former = historicalCategories(history,catalog);
  const closing = new Map();
  const transferred = new Map();
  const fail = () => { throw Error("原分类的转移记录不完整，无法确认历史余额。"); };
  for (let i = history.length-1; i >= 0; --i) {
    const e = history[i];
    if (!affected.has(e.category)) continue;
    if (former.get(e.category) === null) fail();
    let delta = e.after - e.before;
    if (e.kind === "transferOut" && e.item) {
      const incoming = history[i+1];
      if (incoming?.kind === "transferIn" && incoming.item === e.item && incoming.at === e.at) {
        const target = catalog[incoming.category] ?? former.get(incoming.category);
        const debt = former.get(e.category)?.isLiability ?? target?.isLiability;
        if (debt === undefined || (target && target.isLiability !== debt)) fail();
        const value = hidden.has(incoming) ? incoming.after-incoming.before : incoming.itemAfter;
        if (!validBalance(value,debt) || (!hidden.has(e) && e.itemAfter !== value)) fail();
        transferred.set(e.item,{id:e.category,debt});
        if (delta !== -value) closing.set(e.category,debt);
        delta = -value;
      }
    }
    if (!hidden.has(e) && damaged(e)) {
      const move = transferred.get(e.item);
      if (!move || move.id !== e.category || !validPositionId(e.item) || !bookkeeping.validBillId(e.bookId) ||
          !validBalance(e.itemBefore,move.debt) || !validBalance(e.itemAfter,move.debt) ||
          e.itemAfter - e.itemBefore !== delta) fail();
      closing.set(e.category,move.debt);
      const original = former.get(e.category);
      e.categoryName ||= original?.name || "已删除分类";
      if (!Array.isArray(e.parents)) {
        // Only the asset/debt root is certain when old checks omitted the path.
        e.parents = original?.parents ?? (move.debt ? [liabilityRoot.id] : []);
        if (!original) e.partialPath = true;
      }
    }
    if (e.kind === "transferOut" && e.item) e.before = e.after - delta;
  }
  const balances = new Map();
  for (let i = history.length-1; i >= 0; --i) {
    const e = history[i];
    if (!closing.has(e.category)) continue;
    const delta = e.after-e.before;
    e.after = balances.get(e.category) ?? 0;
    e.before = e.after-delta;
    if (!validBalance(e.before,closing.get(e.category))) fail();
    balances.set(e.category,e.before);
  }
  return {...source,movements,...(checks.length ? {checks:checks.map(balanceCheck)} : {})};
}

function balanceCheck(e) {
  const result = {category:e.category,at:e.at,order:e.order,delta:e.after-e.before};
  if (e.binOrder !== undefined) result.binOrder = e.binOrder;
  if (!e.partialPath && validHistoryPath(e.category,e.parents)) result.parents = e.parents;
  if (e.item) Object.assign(result,{item:e.item,itemDelta:e.itemAfter-e.itemBefore});
  if (e.bookId) Object.assign(result,{bookId:e.bookId,kind:e.kind});
  else if (isTransferMovement(e)) result.kind = e.kind;
  if (e.legacyBalance) result.legacyBalance = true;
  return result;
}

function expandCheck(check) {
  const {category,at,order,delta,item,itemDelta,bookId,kind,legacyBalance} = check;
  if ((check.parents !== undefined && !validHistoryPath(category,check.parents)) ||
      !isCategoryId(category) || !Number.isSafeInteger(at) || at < 0 || at > 8640000000000000 ||
      !Number.isSafeInteger(order) || order < 0 || !Number.isSafeInteger(delta) ||
      Math.abs(delta) > (legacyBalance === true ? 2 * maxAmount : maxAmount) ||
      (item !== undefined && (!validPositionId(item) || !validHistoryAmount(itemDelta,true))) ||
      (bookId !== undefined ? !bookkeeping.validBillId(bookId) || !["bookIncome","bookExpense","bookIn","bookOut"].includes(kind) :
        kind !== undefined && !isTransferMovement(check))) throw Error("余额校验数据无效");
  return {category,at,order,...(Number.isSafeInteger(check.binOrder) && check.binOrder >= 0 ? {binOrder:check.binOrder} : {}),kind:kind || "edit",before:0,after:delta,
    ...(check.parents ? {parents:check.parents} : {}),
    ...(item ? {item,itemBefore:0,itemAfter:itemDelta} : {}),...(bookId ? {bookId} : {}),
    ...(legacyBalance === true ? {legacyBalance:true} : {})};
}

function clearVisibleHistory(active, matches = matchesMovementHistory) {
  recycleBin.movements(active,active.movements.filter(matches),true);
  const hidden = new Set((active.checks || []).map(expandCheck));
  const timeline = [...hidden,...active.movements].sort(comparePosting);
  active.checks = [];
  active.movements = [];
  timeline.forEach((event,index) => {
    event.order = index;
    if (hidden.has(event) || matches(event)) active.checks.push(balanceCheck(event));
    else active.movements.push(event);
  });
}

let movementHistory = null;
let movementAction = null;

function openMovementHistory(category, item, trigger) {
  movementHistory = {
    category,itemId:item?.id,scope:item?.name ?? byId[category]?.name ?? "全部分类",
    origin:page,scroll:window.scrollY,
    returnId:trigger?.id || "",
    returnData:trigger ? Object.entries(trigger.dataset).find(([key]) => key === "history" || key === "itemHistory" || key === "details") : null
  };
  bookkeeping.openHistory();
  el("bill-heading").focus({preventScroll:true});
}

function backFromMovementHistory() {
  if (!movementHistory) return;
  const {origin,scroll,returnId,returnData} = movementHistory;
  movementHistory = null;
  showPage(origin);
  window.scrollTo(0,scroll);
  const key = returnData?.[0] === "itemHistory" ? "item-history" : returnData?.[0] === "details" ? "details" : "history";
  const trigger = returnId ? el(returnId) : (returnData ? document.querySelector('[data-' + key + '="' + returnData[1] + '"]') : null);
  trigger?.focus({preventScroll:true});
}

function matchesMovementHistory(event) {
  const {category,itemId} = movementHistory;
  return itemId ? event.item === itemId : !category || event.category === category || event.parents?.includes(category);
}

function visibleMovements(newestFirst = true) {
  const bills = new Map(record().cashbook.entries.map(row => [row.id,row]));
  const matches = record().movements.map((event,index) => ({event,index,bill:bills.get(event.bookId)}))
    .filter(({event}) => matchesMovementHistory(event));
  return newestFirst ? matches.reverse() : matches;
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

function movementContent(event,bill,toggle = "") {
  const [before,after] = movementAmounts(event);
  const categoryDelta = event.after - event.before;
  const title = bookkeeping.movementTitle(event,bill);
  const context = [movementDate.format(event.at),event.categoryName,event.itemName,bill?.note].filter(Boolean);
  const total = event.item && categoryDelta !== after - before ?
    '<p class="section-copy">分类变动 ' + signedMoney(categoryDelta) + '</p>' : '';
  return '<div class="history-card"><div class="history-head"><strong>' + escapeHtml(title) +
    '</strong><div class="history-more"><strong class="history-delta">' + signedMoney(after - before) +
    '</strong>' + toggle + '</div></div>' +
    '<p>' + money(before) + ' → ' + money(after) + '</p>' + total +
    '<p class="section-copy">' + context.map(escapeHtml).join(" · ") + '</p></div>';
}

// Project visible postings onto the bill list without creating ledger entries.
// Hidden legs can cancel an internal transfer, but cannot make a cleared bill visible.
function movementRows(range) {
  const scoped = !!(movementHistory.category || movementHistory.itemId);
  const flow = new Map(), rows = [], seen = new Set();
  const visible = visibleMovements(false);
  for (const {event,index,bill} of visible) {
    if (event.at < range.start || event.at >= range.end) continue;
    if (!bill) {
      rows.push({kind:"adjustment",at:event.at,id:"movement-" + index,event,index});
      continue;
    }
    if (!seen.has(bill.id)) rows.push(bill);
    seen.add(bill.id);
    if (scoped) flow.set(bill.id,(flow.get(bill.id) || 0) + (event.after - event.before));
  }
  if (scoped) for (const check of record().checks || []) {
    if (seen.has(check.bookId) && matchesMovementHistory(check)) {
      flow.set(check.bookId,flow.get(check.bookId) + check.delta);
    }
  }
  return {rows,flow,scoped,hasHistory:visible.length > 0};
}

function renderMovementHistory() {
  bookkeeping.renderBills();
}

function openMovementAction(button,deleting) {
  const index = Number(button.dataset.movement);
  const event = record().movements[index];
  if (!event || event.bookId) return notify("动账记录已更新，请重新选择");
  if (!deleting && isTransferMovement(event)) return notify("请在资产项目页转移资产。");
  const [before,after] = movementAmounts(event);
  movementAction = {index,deleting,snapshot:JSON.stringify(event)};
  el("movement-title").textContent = deleting ? "删除动账记录" : "编辑动账金额";
  el("movement-context").textContent = [event.categoryName,event.itemName,bookkeeping.movementTitle(event)].filter(Boolean).join(" · ");
  if (event.legacyOrphan) el("movement-context").textContent += " · 旧账单已缺失，仅调整此动账和余额";
  el("movement-value-field").hidden = deleting;
  el("movement-delete-copy").hidden = !deleting;
  el("movement-delete-copy").textContent = isTransferMovement(event) ?
    "确定删除这条转移记录？所记资产和当前余额会保留。" :
    "确定删除这条动账记录并扣回它对余额的影响？";
  if (deleting) el("movement-delete-copy").textContent += recycleBin.notice;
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

function validHistoryAmount(amount,signed = false) {
  return Number.isSafeInteger(amount) && (signed || amount >= 0) && Math.abs(amount) <= maxAmount;
}

function shiftMovement(event, category, item, categoryChange, itemChange, shiftBefore) {
  if (event.category !== category) return;
  const debt = byId[category]?.isLiability ?? event.parents.includes(liabilityRoot.id);
  event.before += shiftBefore ? categoryChange : 0;
  event.after += categoryChange;
  if (item && event.item === item) {
    event.itemBefore += shiftBefore ? itemChange : 0;
    event.itemAfter += itemChange;
    if (!validBalance(event.itemBefore,debt) || !validBalance(event.itemAfter,debt)) throw Error(event.itemName + " 在 " + movementDate.format(event.at) + " 的余额无效。");
  }
  if (!validBalance(event.before,debt) || !validBalance(event.after,debt)) throw Error("调整后有分类的历史余额超出有效范围。");
}

function shiftPosition(positions, category, item, change) {
  if (!item || !change) return;
  const entries = positions[category] ?? [];
  const position = entries.find(entry => entry.id === item);
  if (!position) return;
  const amount = position.amount + change;
  if (!validBalance(amount,position.isLiability)) throw Error("调整后项目余额超出有效范围。");
  if (position.archived && amount !== 0) {
    if (entries.some(entry => !entry.archived && positionKey(entry.name) === positionKey(position.name))) {
      throw Error("此操作会恢复已删除项目，请先处理分类下的同名资产。");
    }
    delete position.archived;
  }
  position.amount = amount;
}

function checkMovementLocation(active,event,index) {
  const {item,category} = event;
  if (Object.entries(active.positions).some(([id,entries]) => id !== category && entries.some(entry => entry.id === item)) ||
      active.movements.slice(index + 1).some(entry => entry.item === item && isTransferMovement(entry)) ||
      active.checks?.some(e => e.item === item && isTransferMovement(e) && comparePosting(e,event) > 0)) {
    throw Error("这笔记录之后资产已转移。请在资产项目页更正当前金额。");
  }
}

// Reverse both deltas independently: a new account can consume unallocated
// category funds. Replay the joint result with any bills before committing.
function removeAdjustments(active,rows,touched) {
  const hidden = new Set(), removed = new Set(), changes = new Map(), ids = new Set();
  let at = Infinity;
  for (const {index} of rows) {
    const event = active.movements[index];
    if (!event || event.bookId) throw Error("动账记录已更新，请重新选择。");
    if (isTransferMovement(event)) {
      hidden.add(event);
      continue;
    }
    const {category,item} = event;
    if (event.legacyBalance) throw Error("旧版历史余额为负，请在资产明细核对当前金额。");
    if (!byId[category]) throw Error("原分类已删除，请单独核对这条记录。");
    if (!touched.has(category)) bookkeeping.checkDraft(active,category);
    touched.add(category);
    active.amounts[category] = (active.amounts[category] || 0) + (event.before - event.after);
    if (item && event.itemAfter !== event.itemBefore) {
      checkMovementLocation(active,event,index);
      const change = changes.get(item) || {category,delta:0};
      change.delta += event.itemBefore - event.itemAfter;
      changes.set(item,change);
    }
    at = Math.min(at,event.at);
    removed.add(event);
    ids.add(category);
  }
  for (const [item,{category,delta}] of changes) {
    shiftPosition(active.positions,category,item,delta);
    if (activePositions(category,active.positions).some(entry => entry.id === item)) ids.add(item);
  }
  if (hidden.size) clearVisibleHistory(active,e => hidden.has(e));
  if (removed.size) {
    recycleBin.movements(active,[...removed],false);
    active.movements = active.movements.filter(e => !removed.has(e));
  }
  return {at,ids};
}

function updateMovement(index, delta, deleting) {
  const id = record().movements[index].bookId;
  if (id) {
    const bill = record().cashbook.entries.find(row => row.id === id);
    if (!bill || !deleting) throw Error("账单已更新，请重新打开。");
    return bookkeeping.deleteBill(bill);
  }
  const next = copy(state);
  const active = next[state.mode];
  const event = active.movements[index];
  if (isTransferMovement(event)) {
    if (!deleting) throw Error("请在资产项目页转移资产。");
    // Deleting a transfer from the history view must not erase its location change.
    clearVisibleHistory(active,entry => entry === event);
    if (!save(next,true)) throw Error("保存失败，请重试。");
    return;
  }
  const {category,item} = event;
  if (active.legacyDeficits?.[category]) throw Error(deficitMessage(byId[category]));
  if (event.legacyBalance) throw Error("旧版历史余额为负，请在资产明细核对当前金额。");
  const [before,after] = movementAmounts(event);
  const previousDelta = after - before;
  const previousCategoryDelta = event.after - event.before;
  // A new item can have used money that was already counted in its category.
  const sign = byId[category]?.isLiability ? -1 : 1;
  const previousAllocation = item ? Math.max(0,sign * (previousDelta - previousCategoryDelta)) : 0;
  const allocation = sign * Math.min(previousAllocation,Math.max(0,sign * delta));
  const itemChange = item ? delta - previousDelta : 0;
  const categoryChange = delta - allocation - previousCategoryDelta;
  if (itemChange) checkMovementLocation(active,event,index);

  if (deleting) {
    recycleBin.movements(active,[event],false);
    active.movements.splice(index,1);
  }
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
    const debt = byId[category].isLiability;
    if (!validBalance(newAmount,debt) || !validBalance(newAmount - positionTotal(category,active.positions),debt)) {
      throw Error("调整后分类金额不足以覆盖具体资产，或超过可录入上限。");
    }
    active.amounts[category] = newAmount;
    bookkeeping.validateMovement(active,event);
    if (positionsDraft) {
      correctedPositionsDraft = copy(positionsDraft);
      shiftPosition(correctedPositionsDraft,category,item,itemChange);
    }
    if (amountDraft || positionsDraft) {
      const raw = amountDraft?.[category];
      const draftAmount = raw === undefined ? newAmount :
        (raw.trim() ? signedCents(raw) : 0);
      const adjusted = draftAmount === null ? null : draftAmount + (raw === undefined ? 0 : categoryChange);
      if (!validBalance(adjusted,debt) || !validBalance(adjusted - positionTotal(category,correctedPositionsDraft ?? active.positions),debt)) {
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
    if (JSON.stringify(record().movements[index]) !== movementAction.snapshot) throw Error("动账记录已更新，请重新选择。");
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
  const row = el("bill-days").querySelector('[data-movement="' + index + '"]');
  (row ?? el("bill-heading")).focus({preventScroll:true});
  notify(deleting ? "动账记录已删除" : "动账记录已保存");
}

function csvText(value) {
  const text = String(value);
  const safe = /^[\s]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g,'""') + '"';
}

function movementCsv(entries) {
  const fixed = cents => (cents / 100).toFixed(2);
  const rows = entries.map(({event,bill}) => {
    const [before,after] = movementAmounts(event);
    return [...[movementDate.format(event.at),event.categoryName,event.itemName ?? "",bookkeeping.movementTitle(event,bill)].map(csvText),
      ...[after - before,before,after,event.after - event.before,event.before,event.after].map(fixed),
      ...[event.bookId ?? "",bill?.debtAction ?? "",bill?.repaymentId ?? "",bill?.note ?? ""].map(csvText)].join(",");
  });
  return "\ufeff时间,分类,资产名称,操作,变动金额（元）,变动前（元）,变动后（元）,分类变动（元）,分类变动前（元）,分类变动后（元）,账单ID,债务行为,还款ID,备注\r\n" +
    rows.join("\r\n") + "\r\n";
}

let exportingHistory = false;

function movementsInRange(entries,range) {
  return entries.filter(({event}) => event.at >= range.start && event.at < range.end);
}

async function writeMovementCsv(entries,filename) {
  const csv = movementCsv(entries);
  if (window.ledgerOffline) {
    try {
      await window.ledgerOffline.exportMovements(csv);
      notify("动账记录已导出");
      return "done";
    } catch (error) {
      if (error?.name === "AbortError") return "aborted";
      return "error";
    }
  }
  downloadText(csv,"text/csv;charset=utf-8",filename);
  return "done";
}

function openHistoryExportDialog(range,trigger) {
  if (detailOverlay) return;
  const allEntries = visibleMovements();
  const rangeEntries = movementsInRange(allEntries,range);
  const scopeLabel = movementHistory?.scope || "全部分类";
  el("history-export-context").textContent = "当前范围：" + scopeLabel + "（按起止自然日筛选原始动账分录，保留原有 CSV 字段）";
  el("history-export-range").checked = true;
  el("history-export-all").checked = false;
  el("history-export-range-meta").textContent = range.label + " · 共 " + rangeEntries.length + " 条分录";
  el("history-export-all-meta").textContent = scopeLabel + " · 共 " + allEntries.length + " 条分录";
  el("history-export-error").hidden = true;
  detailOverlay = "history-export-overlay";
  showDialog(detailOverlay,trigger ?? el("history-export"),"history-export-range");
}

async function exportMovementHistory(event) {
  if (exportingHistory) return;
  const range = bookkeeping.historyExportRange();
  if (range) {
    openHistoryExportDialog(range,event?.currentTarget);
    return;
  }
  exportingHistory = true;
  try {
    const status = await writeMovementCsv(visibleMovements(),"动账记录.csv");
    if (status === "error") notify("导出失败，请重试。");
  } finally {
    exportingHistory = false;
  }
}

async function submitHistoryExport(event) {
  event.preventDefault();
  if (exportingHistory) return;
  const error = el("history-export-error");
  error.hidden = true;
  const useRange = el("history-export-range").checked;
  const allEntries = visibleMovements();
  const range = bookkeeping.historyExportRange();
  const chosen = useRange && range ? movementsInRange(allEntries,range) : allEntries;
  if (!chosen.length) {
    error.textContent = useRange && range ?
      "当前时间段没有可导出的动账记录，可改选「导出全部动账」。" :
      "当前范围内没有可导出的动账记录。";
    error.hidden = false;
    return;
  }
  const filename = useRange && range ? "动账记录-" + range.fileTag + ".csv" : "动账记录.csv";
  exportingHistory = true;
  el("history-export-submit").disabled = true;
  try {
    const status = await writeMovementCsv(chosen,filename);
    if (status === "error") {
      if (detailOverlay === "history-export-overlay") {
        error.textContent = "导出失败，请重试。";
        error.hidden = false;
      } else notify("导出失败，请重试。");
      return;
    }
    if (detailOverlay === "history-export-overlay") closeDetailOverlay();
  } finally {
    exportingHistory = false;
    el("history-export-submit").disabled = false;
  }
}

function bindMovementHistory() {
  el("open-all-history").addEventListener("click",event => openMovementHistory(null,null,event.currentTarget));
  el("detail-history").addEventListener("click",event => openMovementHistory(detailsCategory,null,event.currentTarget));
  el("history-export").addEventListener("click",exportMovementHistory);
  el("history-export-form").addEventListener("submit",submitHistoryExport);
  el("history-export-form").addEventListener("change",() => { el("history-export-error").hidden = true; });
  el("movement-form").addEventListener("submit",submitMovementAction);
  el("movement-value").addEventListener("input",() => { el("movement-error").hidden = true; });
}
