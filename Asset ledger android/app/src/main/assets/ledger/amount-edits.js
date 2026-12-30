const undoAmountEdits = [];
const redoAmountEdits = [];
let amountSaveGeneration = 0;
const detailSaveGenerations = new Map();

function amountEditText(id) {
  const saved = record().amounts[id] || 0;
  return amountDraft?.[id] ?? (saved ? (saved / 100).toFixed(2) : "");
}

function captureAmountDraft() {
  return {
    generation:amountSaveGeneration,
    categoryGenerations:new Map(detailSaveGenerations),
    amounts:Object.fromEntries(nodes.map(node => [node.id,amountEditText(node.id)])),
    positions:copy(draftPositions()),
    movements:copy(pendingMovements)
  };
}

function renderAmountEditButtons() {
  for (const id of ["undo-amount","detail-undo"]) el(id).disabled = !undoAmountEdits.length;
  for (const id of ["redo-amount","detail-redo"]) el(id).disabled = !redoAmountEdits.length;
}

function recordAmountEdit() {
  undoAmountEdits.push(captureAmountDraft());
  redoAmountEdits.length = 0;
  renderAmountEditButtons();
}

function resetAmountEdits() {
  undoAmountEdits.length = 0;
  redoAmountEdits.length = 0;
  detailSaveGenerations.clear();
  renderAmountEditButtons();
}

function pruneAmountEdits(ids) {
  for (const stack of [undoAmountEdits,redoAmountEdits]) {
    // Walk in replay order. If a deletion or amount edit can no longer be
    // reversed, earlier notes depending on that version are unreachable too.
    const invalidated = new Set(ids.refundSources);
    for (let i = stack.length - 1; i >= 0; i--) {
      const snapshot = stack[i];
      if (snapshot.repayment) {
        const rows = snapshot.repayment.before.concat(snapshot.repayment.after);
        if (!ids.repayment && (snapshot.categories.some(id => ids.has(id)) || rows.some(row => invalidated.has(row.id)))) {
          rows.forEach(row => invalidated.add(row.id));
          stack.splice(i,1);
        }
        continue;
      }
      if (snapshot.transfer) {
        if (snapshot.transfer.some(move => ids.has(move.source) || ids.has(move.target))) stack.splice(i,1);
        continue;
      }
      if (snapshot.autoCategories && [...snapshot.autoCategories].some(id => ids.has(id))) {
        stack.splice(i,1);
        continue;
      }
      for (const id of ids) {
        delete snapshot.amounts[id];
        delete snapshot.positions[id];
        snapshot.categoryGenerations.delete(id);
      }
      snapshot.movements = snapshot.movements.filter(event => !ids.has(event.category));
    }
  }
  renderAmountEditButtons();
}

function markAmountSave() {
  amountSaveGeneration += 1;
  detailSaveGenerations.clear();
}

function markDetailSave(category) {
  detailSaveGenerations.set(category,(detailSaveGenerations.get(category) ?? 0) + 1);
}

function restoreAmountDraft(snapshot, direction, scope) {
  const prior = captureAmountDraft();
  amountDraft = {};
  positionsDraft = {};
  const rebase = new Set();
  for (const {id} of nodes) {
    const usingSnapshot = (!scope || scope.has(id)) && Object.hasOwn(snapshot.amounts,id);
    const source = usingSnapshot ? snapshot : prior;
    if (usingSnapshot && (source.generation !== amountSaveGeneration ||
        (source.categoryGenerations.get(id) ?? 0) !== (detailSaveGenerations.get(id) ?? 0))) rebase.add(id);
    if (source.amounts[id] !== (record().amounts[id] ? (record().amounts[id]/100).toFixed(2) : "")) {
      amountDraft[id] = source.amounts[id];
    }
    if (source.positions[id]) positionsDraft[id] = copy(source.positions[id]);
  }
  if (!Object.keys(amountDraft).length && JSON.stringify(positionsDraft) === JSON.stringify(record().positions)) {
    amountDraft = null;
  }
  const movements = scope ? prior.movements.filter(event => !scope.has(event.category))
    .concat(snapshot.movements.filter(event => scope.has(event.category))) : snapshot.movements;
  pendingMovements = movements.filter(event => byId[event.category] && !rebase.has(event.category));
  trackedAmounts.clear();
  for (const event of pendingMovements) trackedAmounts.set(event.category,event.after);
  if (rebase.size) trackAmountReversal(direction,rebase,scope);
  for (const {id,parents} of nodes) {
    if (prior.amounts[id] !== amountEditText(id)) parents.forEach(parent => folded.amounts.delete(parent));
  }
  if (page === "assets") renderAmounts();
  else if (page === "details") renderAssetDetails();
  renderAmountEditButtons();
}

function trackAmountReversal(kind, categories, scope) {
  for (const id of categories) {
    const start = record().amounts[id] || 0;
    const debt = byId[id].isLiability;
    const end = categoryDraftAmount(id) ?? (debt ? Math.min : Math.max)(start,positionTotal(id));
    const saved = record().positions[id] ?? [];
    const desired = new Map((positionsDraft[id] ?? []).map(item => [item.id,item]));
    const savedById = new Map(saved.map(item => [item.id,item]));
    for (const item of saved) {
      if (!desired.has(item.id)) desired.set(item.id,{...item,amount:0,archived:true});
    }
    const changes = [];
    let itemsDelta = 0;
    for (const item of desired.values()) {
      const old = savedById.get(item.id);
      const before = old?.amount ?? 0;
      if (old?.name === item.name && before === item.amount && Boolean(old.archived) === Boolean(item.archived)) continue;
      const delta = item.amount - before;
      itemsDelta += delta;
      changes.push({delta,item,before});
    }
    if (desired.size) positionsDraft[id] = [...desired.values()];
    const unassignedDelta = end - start - itemsDelta;
    if (unassignedDelta) changes.push({delta:unassignedDelta});
    // Release allocated funds before applying the opposite leg, on either side of zero.
    changes.sort((left,right) => debt ? right.delta - left.delta : left.delta - right.delta);
    let current = start;
    for (const {delta,item,before} of changes) {
      current += delta;
      if (!validBalance(current,debt)) throw Error("撤销或重做会导致「" + byId[id].name + "」余额越界。");
      trackMovement(id,current,kind,item,before);
    }
  }
}

function recordTransferEdit(transfer) {
  undoAmountEdits.push({transfer});
  redoAmountEdits.length = 0;
  renderAmountEditButtons();
}

function replayAmountEdit(undo) {
  recycleBin.sweep();
  const from = undo ? undoAmountEdits : redoAmountEdits;
  const to = undo ? redoAmountEdits : undoAmountEdits;
  const snapshot = from.at(-1);
  if (!snapshot) return;
  if (snapshot.repayment) {
    try { bookkeeping.replayRepayment(snapshot.repayment,undo); }
    catch (error) { notify(error.message); return; }
    from.pop();
    to.push(snapshot);
    if (page === "assets") renderAmounts();
    if (page === "details") renderAssetDetails();
    renderAmountEditButtons();
    notify((undo ? "已撤销" : "已重做") + (snapshot.repayment.metadataOnly ? "还款备注修改" : "整笔还款"));
    return;
  }
  if (snapshot.transfer) {
    const moves = undo ? snapshot.transfer.map(move => ({...move,source:move.target,target:move.source,name:move.oldName})) : snapshot.transfer;
    try {
      commitTransfers(moves);
    } catch (error) {
      notify(error.message);
      return;
    }
    from.pop();
    to.push(snapshot);
    if (page === "assets") renderAmounts();
    else if (page === "details") renderAssetDetails();
    renderAmountEditButtons();
    notify(undo ? "已撤销资产转移" : "已重做资产转移");
    return;
  }
  const current = captureAmountDraft();
  const categories = snapshot.autoCategories;
  current.autoCategories = categories;
  const rollback = {amountDraft,positionsDraft,pendingMovements,tracked:new Map(trackedAmounts)};
  try {
    restoreAmountDraft(snapshot,undo ? "undo" : "redo",categories);
    if (categories && !saveDetailCategories(categories)) throw Error("金额未能恢复，请核对后重试。");
  } catch (error) {
    ({amountDraft,positionsDraft,pendingMovements} = rollback);
    trackedAmounts.clear();
    rollback.tracked.forEach((amount,id) => trackedAmounts.set(id,amount));
    if (page === "assets") renderAmounts();
    if (page === "details") renderAssetDetails();
    notify(error.message);
    return;
  }
  from.pop();
  to.push(current);
  renderAmountEditButtons();
}

function closeLedgerSettings() {
  if (typeof cardMenuState !== "undefined" && cardMenuState) { closeCardMenu(); return true; }
  if (bookkeeping.back()) return true;
  if (page === "recycle") recycleBin.back();
  else if (page === "changelog") backFromChangelog();
  else if (page === "settings") backFromSettings();
  else if (page === "details") backFromAssetDetails();
  else if (page === "history") backFromMovementHistory();
  else return false;
  return true;
}

function bindAmountEdits() {
  for (const id of ["undo-amount","detail-undo"]) el(id).addEventListener("click",() => replayAmountEdit(true));
  for (const id of ["redo-amount","detail-redo"]) el(id).addEventListener("click",() => replayAmountEdit(false));
  renderAmountEditButtons();
}
