const movementLabels = {
  bookIncome:"记账收入", bookExpense:"记账支出", bookIn:"转账转入", bookOut:"转账转出", bookCorrection:"账单更正",
  edit:"修改金额", income:"收入", expense:"支出", import:"截图导入",
  create:"新增项目", allocate:"分配已有金额", rename:"修改项目名称", delete:"删除项目", deleteCategory:"删除分类",
  undo:"撤销金额修改", redo:"重做金额修改", clearFunds:"清除分类资金",
  transferOut:"转出分类", transferIn:"转入分类"
};
const movementDate = new Intl.DateTimeFormat("zh-CN",{dateStyle:"short",timeStyle:"medium"});
let positionsDraft = null;
let pendingMovements = [];
const trackedAmounts = new Map();
let detailsCategory = null;
let detailsScroll = 0;
let positionAction = null;
let detailOverlay = null;

function positionKey(name) {
  return name.normalize("NFKC").toLowerCase();
}

function positionName(raw) {
  return normalizeName(raw);
}

function validPositionId(id) {
  return typeof id === "string" && /^position-[a-f0-9]{16}$/.test(id);
}

function newPositionId() {
  return "position-" + Array.from(crypto.getRandomValues(new Uint8Array(8)),
    value => value.toString(16).padStart(2,"0")).join("");
}

function validBalance(amount,isLiability) {
  return Number.isSafeInteger(amount) && Math.abs(amount) <= maxAmount && (isLiability ? amount <= 0 : amount >= 0);
}

function deficitMessage(node) {
  return "「" + node.name + "」旧账未分配金额为负，请在资产明细中核对并修改未分配金额。";
}

function cleanAssetDetails(source, catalog, amounts, legacy) {
  const positions = {};
  const ids = new Set();
  for (const [id,items] of Object.entries(source?.positions || {})) {
    if (!catalog.byId[id] && Array.isArray(items) && items.some(item => item?.isLiability || item?.amount < 0)) throw Error("负债分类缺失");
  }
  for (const node of catalog.nodes) {
    const entries = source?.positions?.[node.id];
    if (!Array.isArray(entries)) continue;
    let total = 0;
    const clean = [];
    const names = new Set();
    for (const entry of entries) {
      const name = positionName(entry?.name);
      if (!validPositionId(entry?.id) || ids.has(entry.id) || !name || name.length > 64) continue;
      if ((entry.isLiability !== undefined && entry.isLiability !== node.isLiability) ||
          !validBalance(entry.amount,node.isLiability)) throw Error("账户属性或余额无效");
      const archived = entry.archived === true;
      if (!archived && (names.has(positionKey(name)) || Math.abs(total + entry.amount) > maxAmount)) throw Error("项目重复或超限");
      ids.add(entry.id);
      if (!archived) {
        names.add(positionKey(name));
        total += entry.amount;
      }
      clean.push({id:entry.id,name,isLiability:node.isLiability,amount:archived ? 0 : entry.amount,...(archived ? {archived:true} : {})});
    }
    if (!clean.length) continue;
    positions[node.id] = clean;
    if (!Object.hasOwn(amounts,node.id)) amounts[node.id] = total;
  }
  const movements = [];
  if (Array.isArray(source?.movements)) {
    for (const entry of source.movements) {
      const id = entry?.category;
      if (!isCategoryId(id) ||
          typeof entry.kind !== "string" || !Object.hasOwn(movementLabels,entry.kind) ||
          !Number.isSafeInteger(entry.at) || entry.at < 0 || entry.at > 8640000000000000 ||
          !validHistoryAmount(entry.before,true) || !validHistoryAmount(entry.after,true)) continue;
      const node = catalog.byId[id];
      const debt = node?.isLiability ?? (id === liabilityRoot.id || entry.parents?.includes?.(liabilityRoot.id));
      const negative = !validBalance(entry.before,debt) || !validBalance(entry.after,debt);
      if (negative && (debt || (!legacy && !([2,3].includes(source.ledgerRevision) && entry.legacyBalance === true)))) {
        throw Error("历史余额无效");
      }
      const categoryName = positionName(entry.categoryName).slice(0,24) || node?.name;
      if (entry.bookId && (!categoryName || !validHistoryPath(id,node?.parents ?? entry.parents))) {
        throw Error("账单动账缺少有效分类。");
      }
      if (!categoryName) continue;
      const movement = {
        category:id,categoryName,parents:node?.parents ?? (Array.isArray(entry.parents) ?
          [...new Set(entry.parents.filter(isCategoryId))] : []),
        kind:entry.kind,at:entry.at,before:entry.before,after:entry.after
      };
      if (Number.isSafeInteger(entry.binOrder) && entry.binOrder >= 0) movement.binOrder = entry.binOrder;
      if (negative) movement.legacyBalance = true;
      if (!node && entry.partialPath === true) movement.partialPath = true;
      if (Number.isSafeInteger(entry.order) && entry.order >= 0) movement.order = entry.order;
      if (validPositionId(entry.item)) {
        if (!validBalance(entry.itemBefore,debt) || !validBalance(entry.itemAfter,debt)) throw Error("项目历史余额无效");
        const name = positionName(entry.itemName);
        if (name && name.length <= 64) Object.assign(movement,{
          item:entry.item,itemName:name,itemBefore:entry.itemBefore,itemAfter:entry.itemAfter
        });
      }
      if (entry.kind.startsWith("book") && bookkeeping.validBillId(entry.bookId)) movement.bookId = entry.bookId;
      if (!movement.bookId && entry.legacyOrphan === true && entry.kind.startsWith("book")) movement.legacyOrphan = true;
      movements.push(movement);
    }
  }
  const accountOrder = Array.isArray(source?.accountOrder) ?
    [...new Set(source.accountOrder.filter(id => ids.has(id)))] : [];
  return {positions,movements,...(accountOrder.length ? {accountOrder} : {})};
}

function draftPositions() {
  return positionsDraft ?? record().positions;
}

function activePositions(category, positions = draftPositions()) {
  return (positions[category] ?? []).filter(item => !item.archived);
}

function positionTotal(category, positions = draftPositions()) {
  return activePositions(category,positions).reduce((sum,item) => sum + item.amount,0);
}

function categoryDraftAmount(id) {
  const raw = amountDraft?.[id];
  if (raw === undefined) return record().amounts[id] || 0;
  const amount = raw.trim() ? signedCents(raw) : 0;
  const debt = byId[id]?.isLiability;
  return validBalance(amount,debt) && validBalance(amount - positionTotal(id),debt) ? amount : null;
}

function setCategoryAmountDraft(id, amount) {
  (amountDraft ??= {})[id] = (amount / 100).toFixed(2);
}

function trackMovement(category, after, kind, item, beforeItem = 0) {
  const before = trackedAmounts.get(category) ?? (record().amounts[category] || 0);
  if (after === before && !item) return;
  const event = {
    category,categoryName:byId[category].name,parents:byId[category].parents,
    kind,at:Date.now(),before,after
  };
  if (before < 0 && record().legacyDeficits?.[category]) event.legacyBalance = true;
  if (item) Object.assign(event,{item:item.id,itemName:item.name,itemBefore:beforeItem,itemAfter:item.amount});
  pendingMovements.push(event);
  trackedAmounts.set(category,after);
}

function clearDetailDrafts() {
  positionsDraft = null;
  pendingMovements = [];
  trackedAmounts.clear();
}

function pruneCategoryDetails(ids, active) {
  for (const id of ids) {
    const before = active.amounts[id] || 0;
    if (before) active.movements.push({
      category:id,categoryName:byId[id].name,parents:byId[id].parents,
      kind:"deleteCategory",at:Date.now(),before,after:0,
      ...(active.legacyDeficits?.[id] ? {legacyBalance:true} : {})
    });
    delete active.positions[id];
  }
}

function discardCategoryDrafts(ids) {
  resetCategoryDrafts(ids);
  pruneAmountEdits(ids);
}

function resetCategoryDrafts(ids) {
  for (const id of ids) {
    if (amountDraft) delete amountDraft[id];
    if (positionsDraft) {
      const saved = record().positions[id];
      if (saved) positionsDraft[id] = copy(saved);
      else delete positionsDraft[id];
    }
    trackedAmounts.delete(id);
  }
  if (amountDraft && !Object.keys(amountDraft).length) amountDraft = null;
  if (positionsDraft && JSON.stringify(positionsDraft) === JSON.stringify(record().positions)) positionsDraft = null;
  pendingMovements = pendingMovements.filter(event => !ids.has(event.category));
}

function detailCategories(category = detailsCategory) {
  return nodes.filter(node => node.id === category || node.parents.includes(category));
}

function detailRowButton(action, id, name) {
  const history = action !== "details";
  const icon = history ? '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5l3 1.6"/>' :
    '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8m-8 3h8m-8 3h5"/>';
  const label = (history ? "动账记录" : "资产明细") + " · " + name;
  return '<button type="button" class="detail-icon" data-' + action + '="' + id + '" aria-label="' +
    escapeHtml(label) + '" title="' + escapeHtml(label) + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
    icon + '</svg></button>';
}

function categoryButton(action, id, label) {
  const shape = action === "add" ? "M8 12h8m-4-4v8" : "M8 12h8";
  const title = escapeHtml(label);
  return '<button type="button" class="detail-icon category-' + action + '" data-' + action + '-category="' + id +
    '" aria-label="' + title + '" title="' + title + '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="' + shape + '"/></svg></button>';
}

function renderAssetDetails() {
  if (batching) positionOrder.cancel();
  el("detail-error").hidden = true;
  const node = byId[detailsCategory];
  const categories = detailCategories();
  const entries = categories.flatMap(category => (draftPositions()[category.id] ?? []).map(item => ({category,item})));
  const current = categories.map(category => categoryDraftAmount(category.id));
  const complete = current.every(amount => amount !== null);
  const total = current.reduce((sum,amount) => sum + (amount ?? 0),0);
  const active = entries.filter(({item}) => !item.archived);
  if (node.children) mixedPositionOrder(active);
  const archived = entries.filter(({item}) => item.archived);
  const allocated = active.reduce((sum,{item}) => sum + item.amount,0);
  el("detail-heading").textContent = node.name;
  el("detail-import").disabled = node.isLiability || batching;
  el("detail-total").textContent = complete ? money(total) : "—";
  el("detail-clear").disabled = !categories.some(category =>
    categoryDraftAmount(category.id) !== 0 || positionTotal(category.id) !== 0 || (record().amounts[category.id] || 0) !== 0);
  el("detail-batch").disabled = !active.length;
  el("remainder-edit").disabled = !complete;
  el("remainder-transfer").disabled = !complete || !categories.some(node => categoryDraftAmount(node.id) !== positionTotal(node.id));
  el("detail-count").textContent = (node.isLiability ? "负债项目 " : "具体资产 ") + active.length + " 项";
  el("detail-remainder").textContent = complete ? money(total - allocated) : "—";
  el("detail-items").innerHTML = active.map(({category,item}) => {
    const share = complete && total !== 0 ? percent(item.amount / total * 100) : "—";
    return '<article class="card position-card" data-position="' + item.id + '" data-position-category="' + category.id +
      '"><label class="batch-choice"><input type="checkbox" aria-label="选择' + escapeHtml(category.name + " · " + item.name) +
      '"></label><div class="position-head"><div><h3>' + escapeHtml(item.name) + '</h3>' +
      (node.children ? '<p class="section-copy">' + escapeHtml(category.name) + '</p>' : '') +
      '</div><div class="position-tools">' +
      positionIcon("edit","编辑" + item.name,'<path d="M14 5l5 5M4 20l4.5-1 11-11a2 2 0 0 0-4-4l-11 11L4 20z"/>') +
      positionIcon("transfer","转移" + item.name + "所属分类",'<path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4"/>') +
      '</div></div><p class="position-share">占' + escapeHtml(node.name) + ' ' + share + '</p>' +
      '<div class="position-foot"><div class="position-actions">' +
      '<button type="button" class="secondary" data-position-action="book">记账</button>' +
      detailRowButton("item-history",item.id,item.name) +
      '<button type="button" class="danger" data-position-action="delete">删除</button></div>' +
      '<strong class="position-amount">' + money(item.amount) + '</strong></div>' +
      '<button type="button" class="position-grip" aria-label="拖动排序 · ' + escapeHtml(item.name) +
      '" aria-keyshortcuts="ArrowUp ArrowDown" title="上下拖动或按方向键排序">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16"/></svg></button></article>';
  }).join("");
  if (batching) prepareBatchSelection(false);
  el("detail-empty").hidden = active.length > 0;
  el("detail-archived").hidden = archived.length === 0;
  el("detail-archived-items").innerHTML = archived.map(({category,item}) =>
    '<li data-position="' + item.id + '" data-position-category="' + category.id + '">' +
    '<span>' + escapeHtml(item.name) + '</span>' +
    detailRowButton("item-history",item.id,item.name) + '</li>').join("");
}

function positionIcon(action,label,shape) {
  const title = escapeHtml(label);
  return '<button type="button" class="detail-icon" data-position-action="' + action + '" aria-label="' + title +
    '" title="' + title + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + shape + '</svg></button>';
}

function openAssetDetails(id) {
  detailsCategory = id;
  el("detail-archive-disclosure").open = false;
  detailsScroll = window.scrollY;
  showPage("details");
  el("detail-heading").focus({preventScroll:true});
}

function backFromAssetDetails() {
  if (batching) return setBatchMode(false);
  const origin = detailsCategory;
  showPage("assets");
  detailsCategory = null;
  window.scrollTo(0,detailsScroll);
  el("amount-groups").querySelector('.amount-name-button[data-details="' + origin + '"]')?.focus({preventScroll:true});
}

function openPositionDialog(kind, category, id, trigger) {
  const entries = detailCategories();
  if (kind === "create") category = entries[0]?.id;
  const item = activePositions(category).find(entry => entry.id === id);
  positionAction = {kind,category,item};
  const isCreate = kind === "create";
  const isEdit = kind === "edit";
  const isDelete = kind === "delete";
  el("position-title").textContent = isCreate ? (byId[category].isLiability ? "新增负债项目" : "新增资产项目") : movementLabels[kind] + " · " + item.name;
  el("position-category-field").hidden = !isCreate || entries.length < 2;
  el("position-category").replaceChildren(...entries.map(node => new Option(node.name,node.id)));
  el("position-category").value = category;
  el("position-name-field").hidden = !isCreate && !isEdit;
  el("position-name").value = item?.name ?? "";
  el("position-value-field").hidden = isDelete;
  el("position-value-label").textContent = byId[category].isLiability ? "欠款金额（元，输入正数，余额记为负）" : "金额（元）";
  el("position-value").value = isEdit ? (Math.abs(item.amount) / 100).toFixed(2) : "";
  el("position-delete-copy").hidden = !isDelete;
  if (isDelete) el("position-delete-copy").textContent = "确认删除「" + item.name + "」？分类金额将变动 " + signedMoney(-item.amount) + "，该项目的动账记录仍可查阅。";
  el("position-error").hidden = true;
  el("position-submit").textContent = isDelete ? "确认删除" : "应用修改";
  el("position-submit").className = isDelete ? "danger" : "primary";
  updateAllocationChoice();
  detailOverlay = "position-overlay";
  showDialog(detailOverlay,trigger,isDelete ? "position-cancel" : isCreate || isEdit ? "position-name" : "position-value");
}

function updateAllocationChoice() {
  const id = el("position-category").value;
  const remainder = (categoryDraftAmount(id) ?? 0) - positionTotal(id);
  const available = positionAction.kind === "create" && remainder !== 0;
  el("position-allocate-field").hidden = !available;
  el("position-allocate").checked = available;
  el("position-allocate-copy").textContent = "优先从未分配金额划入（可用 " + money(remainder) + "）";
}

function closeDetailOverlay() {
  const overlay = detailOverlay;
  detailOverlay = null;
  positionAction = null;
  hideDialog(overlay);
}

function applyPositionDialog() {
  const {kind,item} = positionAction;
  const category = kind === "create" ? el("position-category").value : positionAction.category;
  const current = categoryDraftAmount(category);
  const oldAmount = item?.amount ?? 0;
  const deleting = kind === "delete";
  const name = kind === "create" || kind === "edit" ? positionName(el("position-name").value) : item.name;
  const debt = byId[category].isLiability;
  const magnitude = deleting ? 0 : parseFixed(el("position-value").value,maxAmount,true);
  const amount = debt && magnitude ? -magnitude : magnitude;
  const allocation = kind === "create" && el("position-allocate").checked ?
    (debt ? -1 : 1) * Math.min(magnitude,Math.abs((current ?? 0) - positionTotal(category))) : 0;
  const nextTotal = (current ?? 0) + amount - oldAmount - allocation;
  let message = "";
  if (record().legacyDeficits?.[category]) message = deficitMessage(byId[category]);
  else if (current === null) message = "请先回到「资产管理」撤销无效修改。";
  else if (!name || name.length > 64) message = "请输入 1 到 64 个字符的资产名称。";
  else if (activePositions(category).some(entry => entry.id !== item?.id && positionKey(entry.name) === positionKey(name))) {
    message = "这个分类下已有同名资产。";
  } else if (amount === null) message = "请输入有效金额，最多两位小数。";
  else if (!validBalance(nextTotal,debt) || Math.abs(positionTotal(category) + amount - oldAmount) > maxAmount) message = "该分类的金额超过可录入上限。";
  if (message) {
    el("position-error").textContent = message;
    el("position-error").hidden = false;
    return;
  }
  if (item && !deleting && item.name === name && oldAmount === amount) {
    closeDetailOverlay();
    return;
  }
  const updated = {id:item?.id ?? newPositionId(),name,amount,isLiability:debt,...(deleting ? {archived:true} : {})};
  recordAmountEdit();
  const movement = allocation ? "allocate" : kind === "edit" && oldAmount === amount ? "rename" : kind;
  updatePositionDraft(category,current,nextTotal,movement,updated,item);
  closeDetailOverlay();
  if (!deleting) autoSaveDetails(new Set([category]));
  renderAssetDetails();
  const target = deleting ? el("detail-add") : el("detail-items").querySelector('[data-position="' + updated.id + '"] [data-position-action="edit"]');
  target?.focus({preventScroll:true});
}

function updatePositionDraft(category, current, nextTotal, kind, updated, item) {
  positionsDraft ??= copy(record().positions);
  const positions = positionsDraft[category] ??= [];
  const index = item ? positions.findIndex(entry => entry.id === item.id) : positions.length;
  positions[index] = updated;
  trackMovement(category,current,"edit");
  trackMovement(category,nextTotal,kind,updated,item?.amount ?? 0);
  setCategoryAmountDraft(category,nextTotal);
}

function autoSaveDetails(categories) {
  if (saveDetailCategories(categories)) undoAmountEdits.at(-1).autoCategories = categories;
}

function saveDetailCategories(categories) {
  const next = copy(state);
  const active = next[state.mode];
  for (const category of categories) {
    const amount = categoryDraftAmount(category);
    if (amount === null) return false;
    trackMovement(category,amount,"edit");
    active.amounts[category] = amount;
    if (positionsDraft) {
      if (positionsDraft[category]) active.positions[category] = copy(positionsDraft[category]);
      else delete active.positions[category];
    }
  }
  active.movements.push(...pendingMovements.filter(event => categories.has(event.category)));
  if (!save(next,true)) return false;
  resetCategoryDrafts(categories);
  categories.forEach(markDetailSave);
  notify("资产金额已自动保存");
  return true;
}

function handleDetailAction(event) {
  const button = event.target.closest("button");
  if (!button) return;
  const row = button.closest("[data-position]");
  if (!row) return;
  const {position,positionCategory} = row.dataset;
  if (button.hasAttribute("data-item-history")) {
    const item = (draftPositions()[positionCategory] ?? []).find(entry => entry.id === position);
    if (item) openMovementHistory(positionCategory,item,button);
  } else if (button.dataset.positionAction === "book") {
    bookkeeping.openFor(position);
  } else if (button.dataset.positionAction === "transfer") {
    openPositionTransfer(positionCategory,position,button);
  } else if (button.dataset.positionAction) {
    openPositionDialog(button.dataset.positionAction,positionCategory,position,button);
  }
}

let clearTarget = null;

function openClearDialog(target, trigger) {
  clearTarget = target;
  const scope = target === "history" ? movementHistory.scope : byId[detailsCategory].name;
  const messages = {
    funds:["清除分类内所有资金","将「" + scope + "」及下级分类的所有资金归零，包括未分配金额，并放弃范围内未保存的金额修改。已保存的资产项目和原有动账记录会保留。"],
    history:["清空动账记录","将删除「" + scope + "」所有月份的动账记录，包括当前未显示的记录。账单和资产余额会保留。" + recycleBin.notice],
    archive:["清空已删除项目","将永久移除「" + scope + "」及下级分类中已删除的资产项目。其已保存的动账记录仍可从分类历史查看。"]
  };
  el("clear-confirm").textContent = "确认清空";
  el("clear-title").textContent = messages[target][0];
  el("clear-copy").textContent = messages[target][1] + " 此操作无法撤销。";
  el("clear-error").hidden = true;
  detailOverlay = "clear-overlay";
  showDialog(detailOverlay,trigger,"clear-cancel");
}

function clearCategoryFunds(active, categories) {
  const at = Date.now();
  for (const node of categories) {
    let current = active.amounts[node.id] || 0;
    const event = {category:node.id,categoryName:node.name,parents:node.parents,kind:"clearFunds",at};
    if (active.legacyDeficits?.[node.id]) event.legacyBalance = true;
    for (const item of active.positions[node.id] ?? []) {
      if (item.archived || !item.amount) continue;
      active.movements.push({...event,before:current,after:current - item.amount,
        item:item.id,itemName:item.name,itemBefore:item.amount,itemAfter:0});
      current -= item.amount;
      item.amount = 0;
    }
    if (current) active.movements.push({...event,before:current,after:0});
    active.amounts[node.id] = 0;
  }
}

function removeArchivedPositions(positions, ids) {
  if (!positions) return;
  for (const id of ids) {
    if (!positions[id]) continue;
    const current = positions[id].filter(item => !item.archived);
    if (current.length) positions[id] = current;
    else delete positions[id];
  }
}

function confirmClear() {
  if (clearTarget === "batch") return deleteSelectedPositions();
  const target = clearTarget;
  const next = copy(state);
  const active = next[state.mode];
  const categories = target === "history" ? [] : detailCategories();
  const ids = new Set(categories.map(node => node.id));
  if (target === "funds") clearCategoryFunds(active,categories);
  else if (target === "history") clearVisibleHistory(active);
  else removeArchivedPositions(active.positions,ids);
  if (!save(next,true)) {
    el("clear-error").textContent = "清空失败，请重试。";
    el("clear-error").hidden = false;
    return;
  }
  if (target === "funds") discardCategoryDrafts(ids);
  if (target === "archive") {
    removeArchivedPositions(positionsDraft,ids);
    pruneAmountEdits(ids);
  }
  closeDetailOverlay();
  if (target === "history") {
    renderMovementHistory();
    el("bill-heading").focus({preventScroll:true});
  } else {
    renderAssetDetails();
    el("detail-heading").focus({preventScroll:true});
  }
  notify(target === "funds" ? "分类资金已清除" : target === "history" ? "动账记录已清空" : "已删除项目已清空");
}

function bindAssetDetails() {
  el("detail-clear").addEventListener("click",event => openClearDialog("funds",event.currentTarget));
  el("archive-clear").addEventListener("click",event => openClearDialog("archive",event.currentTarget));
  el("history-clear").addEventListener("click",event => openClearDialog("history",event.currentTarget));
  el("clear-confirm").addEventListener("click",confirmClear);
  el("detail-back").addEventListener("click",backFromAssetDetails);
  el("detail-add").addEventListener("click",event => openPositionDialog("create",null,null,event.currentTarget));
  el("detail-items").addEventListener("click",handleDetailAction);
  el("detail-archived-items").addEventListener("click",handleDetailAction);
  el("position-category").addEventListener("change",updateAllocationChoice);
  el("position-form").addEventListener("submit",event => {
    event.preventDefault();
    applyPositionDialog();
  });
  for (const id of ["position-close","position-cancel","movement-close","movement-cancel","history-export-close","history-export-cancel","clear-close","clear-cancel","transfer-close","transfer-cancel","remainder-close","remainder-cancel"]) {
    el(id).addEventListener("click",closeDetailOverlay);
  }
  for (const id of ["position-overlay","movement-overlay","history-export-overlay","clear-overlay","transfer-overlay","remainder-overlay"]) {
    el(id).addEventListener("click",event => {
      if (event.target.id === id) closeDetailOverlay();
    });
  }
}

function importCategories() {
  const entries = page === "details" ? detailCategories() : nodes;
  return entries.filter(node => !node.isLiability).map(node => node.carryover ?
    {...node,ocrParent:byId[node.parents[0]]} : node);
}

function positionImportFields() {
  return '<div class="import-position-fields" hidden>' +
    '<div class="field position-picker"><select data-import-field="positionId" aria-label="选择已有资产或新建项目"></select>' +
    '<span class="position-face" aria-hidden="true"><span class="position-caption"></span>' +
    '<svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2 L6 6 L10 2"/></svg></span></div>' +
    '<label class="field">资产名称<input data-import-field="positionName" maxlength="64" autocomplete="off"></label></div>';
}

function importPositionIdentity(value) {
  const label = positionKey(positionName(value));
  const suffix = label.match(/(?:[·•・]\s*(\d{5,6})(?:\.[a-z]{2})?|\((\d{5,6})(?:\.[a-z]{2})?\)|\s+(\d{5,6})(?:\.[a-z]{2})?)$/iu);
  const name = (suffix ? label.slice(0,suffix.index) : label).replace(/\s+/gu,"");
  return {name,code:suffix?.[1] ?? suffix?.[2] ?? suffix?.[3] ?? ""};
}

function matchingImportPositions(value, positions) {
  const {name,code} = importPositionIdentity(value);
  const matches = [];
  const codedMatches = [];
  if (!name) return matches;
  for (const item of positions) {
    const saved = importPositionIdentity(item.name);
    if (saved.name !== name || (code && saved.code && code !== saved.code)) continue;
    matches.push(item);
    if (code && code === saved.code) codedMatches.push(item);
  }
  return codedMatches.length ? codedMatches : matches;
}

function savedImportCategory(label, categories) {
  const matches = categories.filter(category => matchingImportPositions(label,activePositions(category.id)).length > 0);
  if (matches.length === 1) return matches[0].id;
  const code = importPositionIdentity(label).code;
  if (!code) return "";
  const coded = matches.filter(category => activePositions(category.id).some(item =>
    importPositionIdentity(item.name).code === code && matchingImportPositions(label,[item]).length));
  return coded.length === 1 ? coded[0].id : "";
}

function resolveImportPosition(row, positions = activePositions(row.category)) {
  // An explicit selection, including “新建项目”, survives result-tab switches.
  if (!byId[row.category] || row.positionId !== undefined) return;
  const label = row.positionName ?? (row.label === "手动补录" ? "" : row.label);
  const matches = matchingImportPositions(label,positions);
  row.positionId = matches.length > 1 ? null : matches[0]?.id ?? "";
  if (matches.length === 1) row.positionName = matches[0].name;
}

function updatePositionImportFields(entry, row) {
  const editor = entry.querySelector(".import-position-fields");
  const supported = Boolean(byId[row.category]);
  const select = editor.querySelector('[data-import-field="positionId"]');
  const name = editor.querySelector('[data-import-field="positionName"]');
  editor.hidden = !supported;
  if (!supported) return;
  const positions = activePositions(row.category);
  resolveImportPosition(row,positions);
  select.replaceChildren(new Option("新建项目",""),...positions.map(item => new Option(item.name,item.id)));
  if (row.positionId === null) {
    const unresolved = new Option("多个同名项目，请选择","unresolved");
    unresolved.disabled = true;
    select.prepend(unresolved);
    select.value = unresolved.value;
  } else select.value = positions.some(item => item.id === row.positionId) ? row.positionId : "";
  editor.querySelector(".position-caption").textContent = select.selectedOptions[0]?.text ?? "";
  name.value = row.positionName ?? defaultImportPositionName(row);
}

function defaultImportPositionName(row) {
  return row.label === "手动补录" ? "" : row.label.slice(0,64);
}

function importPositionName(row) {
  return positionName(row.positionName ?? defaultImportPositionName(row));
}

function planAssetImport(rows, add) {
  const positions = copy(draftPositions());
  const groups = new Map();
  for (const row of rows) {
    if (!byId[row.category] || byId[row.category].isLiability || !validBalance(row.cents,false)) return {invalid:row.category};
    if (!groups.has(row.category)) groups.set(row.category,[]);
    groups.get(row.category).push(row);
  }
  const plan = [];
  for (const [id, items] of groups) {
    const start = categoryDraftAmount(id);
    if (start === null || record().legacyDeficits?.[id]) return {invalid:id};
    const originalItems = activePositions(id,positions);
    let unassigned = start - positionTotal(id,positions);
    const changes = new Map();
    const oldById = new Map(originalItems.map(item => [item.id,item]));
    for (const item of items) {
      const key = positionKey(item.name);
      const matched = oldById.get(item.positionId);
      if (item.positionId && !matched) return {invalid:id};
      if (!matched && matchingImportPositions(item.name,originalItems).length) return {invalid:id,duplicate:true};
      const keyOrId = matched ? "id:" + matched.id : "name:" + key;
      const previous = changes.get(keyOrId);
      if (previous && positionKey(previous.name) !== key) return {invalid:id};
      changes.set(keyOrId,{old:matched,name:previous?.name ?? item.name,cents:item.cents + (previous?.cents ?? 0)});
    }
    const actions = [];
    const all = positions[id] ??= [];
    for (const {old,name,cents} of changes.values()) {
      const oldAmount = old?.amount ?? 0;
      const amount = cents + (add ? oldAmount : 0);
      if (amount > maxAmount) return {invalid:id};
      if (old && old.name === name && old.amount === amount) continue;
      // Existing matches keep their own balance. Only new positions draw on the unassigned balance.
      const allocation = !add && !old ? Math.min(amount,Math.max(0,unassigned)) : 0;
      unassigned -= allocation;
      const item = {id:old?.id ?? newPositionId(),name,amount,isLiability:false};
      all[old ? all.findIndex(entry => entry.id === old.id) : all.length] = item;
      actions.push({change:amount - oldAmount - allocation,item,oldAmount});
    }
    const names = activePositions(id,positions).map(item => positionKey(item.name));
    if (new Set(names).size !== names.length) return {invalid:id,duplicate:true};
    const total = positionTotal(id,positions) + unassigned;
    if (!Number.isSafeInteger(total) || Math.abs(total) > maxAmount || positionTotal(id,positions) > maxAmount) return {invalid:id};
    actions.sort((a,b) => a.change - b.change);
    plan.push({id,start,total,actions});
  }
  return {positions,plan};
}

function applyAssetImport(prepared) {
  positionsDraft = prepared.positions;
  for (const {id,start,total,actions} of prepared.plan) {
    trackMovement(id,start,"edit");
    let running = start;
    for (const {change,item,oldAmount} of actions) {
      running += change;
      trackMovement(id,running,"import",item,oldAmount);
    }
    setCategoryAmountDraft(id,total);
  }
}
