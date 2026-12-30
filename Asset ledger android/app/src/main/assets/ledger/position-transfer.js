let transferItems = null;

function openPositionTransfer(category, itemId, trigger) {
  const item = activePositions(category).find(entry => entry.id === itemId);
  if (!item) return;
  const node = byId[category];
  const path = [...node.parents].reverse().map(id => byId[id].name).concat(node.name).join(" / ");
  openTransfer([{source:category,itemId}],trigger,"转移资产分类",item.name + " · 当前分类 " + path);
}

function openTransfer(items, trigger, title, context) {
  transferItems = items;
  el("transfer-title").textContent = title;
  el("transfer-context").textContent = context;
  const amounts = el("transfer-amounts");
  amounts.hidden = items !== null;
  el("transfer-total").hidden = items !== null;
  if (!items) {
    renderRemainderFields(amounts,true);
    updateTransferTotal();
  }
  el("transfer-error").hidden = true;
  for (let level = 2; level <= 4; level++) {
    const field = el("transfer-category-" + level);
    field.replaceChildren();
    el("transfer-name-" + level).value = "";
  }
  renderTransferLevels();
  detailOverlay = "transfer-overlay";
  showDialog(detailOverlay,trigger,items ? "transfer-category-2" : "transfer-title");
}

function updateTransferTotal() {
  const total = el("transfer-total");
  try {
    const amounts = readRemainderFields(el("transfer-amounts"),true);
    total.textContent = "合计转出 " + money(amounts.reduce((sum,entry) => sum + entry.amount,0));
  } catch (error) {
    total.textContent = error.message;
  }
}

function renderTransferLevels() {
  const debt = byId[transferItems?.[0]?.source ?? detailsCategory].isLiability;
  let siblings = portfolio.filter(node => node.isLiability === debt);
  let visible = true;
  for (let level = 2; level <= 4; level++) {
    const field = el("transfer-category-" + level);
    const selected = field.value;
    el("transfer-level-" + level).hidden = !visible;
    if (!visible) {
      field.replaceChildren();
      continue;
    }
    const none = new Option(level === 2 ? "选择二级分类" : "无","");
    none.disabled = level === 2;
    field.replaceChildren(none,...siblings.map(node => new Option(node.name,node.id)),...(level === 2 && debt ? [] : [new Option("新建","new")]));
    field.value = selected === "new" || siblings.some(node => node.id === selected) ? selected : "";
    el("transfer-new-" + level).hidden = field.value !== "new";
    visible = Boolean(field.value);
    siblings = siblings.find(node => node.id === field.value)?.children ?? [];
  }
  el("transfer-submit").disabled = !el("transfer-category-2").value;
}

function transferDestination() {
  const additions = [];
  let target = null;
  const debt = byId[transferItems?.[0]?.source ?? detailsCategory].isLiability;
  let siblings = portfolio.filter(node => node.isLiability === debt);
  for (let level = 2; level <= 4; level++) {
    const choice = el("transfer-category-" + level).value;
    if (!choice) break;
    if (choice === "new") {
      const input = el("transfer-name-" + level);
      const name = normalizeName(input.value);
      const error = categoryNameError(name,siblings);
      if (error) {
        input.focus();
        throw Error(error);
      }
      target = makeCategory(name,target?.id ?? null,siblings);
      target.isLiability = debt;
      additions.push(target);
    } else target = siblings.find(node => node.id === choice);
    siblings = target.children ?? [];
  }
  if (!target) throw Error("请选择目标分类。");
  return {target:target.id,additions};
}

// Stage both legs of every move against the same copy. A failed move or write
// must leave all balances, drafts, positions and newly requested categories intact.
function commitTransfers(moves, additions = []) {
  const next = copy(state);
  const scope = applyTransfers(next,moves,additions);
  saveTransfers(next,scope);
}

// Account editing stages the icon and the transfer on one draft before saving.
function applyTransfers(next,moves,additions = []) {
  if (!moves.length) throw Error("请输入要转移的金额。");
  const active = next[state.mode];
  const scope = new Set(moves.flatMap(move => [move.source,move.target]));
  active.categories.added.push(...additions);
  const catalog = buildCatalog(active.categories);
  const now = Date.now();
  const fields = id => {
    const node = catalog.byId[id];
    return {category:id,categoryName:node.name,parents:node.parents,at:now};
  };
  active.movements.push(...copy(pendingMovements.filter(event => scope.has(event.category))));
  for (const id of scope) {
    if (!catalog.byId[id]) throw Error("找不到来源或目标分类。");
    if (active.legacyDeficits?.[id]) throw Error(deficitMessage(catalog.byId[id]));
    const before = categoryDraftAmount(id);
    if (before === null) throw Error("请先修正来源或目标分类的未保存金额。");
    const tracked = trackedAmounts.get(id) ?? (active.amounts[id] || 0);
    if (tracked !== before) active.movements.push({...fields(id),kind:"edit",before:tracked,after:before});
    active.amounts[id] = before;
    active.positions[id] = copy(draftPositions()[id] ?? []);
  }

  for (const {source,target,itemId,amount,name} of moves) {
    if (source === target) throw Error("来源与目标分类相同，请另选目标分类。");
    const debt = catalog.byId[source].isLiability;
    if (debt !== catalog.byId[target].isLiability) throw Error("资产与负债不能互相归类。");
    let value = amount;
    let itemFields = {};
    if (itemId) {
      const entries = active.positions[source];
      const index = entries.findIndex(entry => entry.id === itemId && !entry.archived);
      if (index < 0) throw Error("找不到要转移的资产。");
      const item = entries[index];
      if (name !== undefined) item.name = name;
      if (activePositions(target,active.positions).some(entry => positionKey(entry.name) === positionKey(item.name))) {
        throw Error("目标分类已有同名资产「" + item.name + "」。请先修改名称。");
      }
      value = item.amount;
      itemFields = {item:item.id,itemName:item.name,itemBefore:value,itemAfter:value};
      entries.splice(index,1);
      active.positions[target].push(item);
      if (active.accountOrder) active.accountOrder = active.accountOrder.filter(id => id !== item.id).concat(item.id);
    } else if (!validBalance(value,debt) || !value ||
        Math.abs(value) > Math.abs(active.amounts[source] - positionTotal(source,active.positions))) {
      throw Error("转出金额必须大于零且不能超过未分配余额。");
    }
    if (Math.abs(active.amounts[target] + value) > maxAmount || Math.abs(positionTotal(target,active.positions)) > maxAmount) throw Error("转移后目标分类的本级金额超过可录入上限。");
    for (const [id,change,kind] of [[source,-value,"transferOut"],[target,value,"transferIn"]]) {
      const before = active.amounts[id];
      active.amounts[id] += change;
      active.movements.push({...fields(id),...itemFields,kind,before,after:active.amounts[id]});
    }
  }
  return scope;
}

function saveTransfers(next,scope) {
  const collapsed = groupedCategoryIds().every(id => folded.legend.has(id));
  if (!save(next,true)) throw Error("保存失败，资产尚未转移。请重试。");
  resetCategoryDrafts(scope);
  scope.forEach(markDetailSave);
  if (collapsed) groupedCategoryIds().forEach(id => folded.legend.add(id));
}

function submitPositionTransfer(event) {
  event.preventDefault();
  let name;
  try {
    const {target,additions} = transferDestination();
    const sources = transferItems ?? readRemainderFields(el("transfer-amounts"),true)
      .filter(entry => entry.amount !== 0).map(({source,amount}) => ({source,amount}));
    const moves = sources.map(entry => ({...entry,target}));
    commitTransfers(moves,additions);
    recordTransferEdit(moves);
    name = byId[target].name;
  } catch (error) {
    el("transfer-error").textContent = error.message;
    el("transfer-error").hidden = false;
    return;
  }
  closeDetailOverlay();
  if (batching) setBatchMode(false);
  else renderAssetDetails();
  el("detail-heading").focus({preventScroll:true});
  notify((transferItems ? "资产" : "未分配金额") + "已转移至「" + name + "」");
}

function bindPositionTransfer() {
  el("transfer-amounts").addEventListener("input",updateTransferTotal);
  el("transfer-destination").addEventListener("change",event => {
    const level = Number(event.target.dataset.transferLevel);
    if (!level) return;
    for (let child = level + 1; child <= 4; child++) {
      el("transfer-category-" + child).replaceChildren();
      el("transfer-name-" + child).value = "";
    }
    el("transfer-error").hidden = true;
    renderTransferLevels();
  });
  el("transfer-form").addEventListener("input",() => { el("transfer-error").hidden = true; });
  el("transfer-form").addEventListener("submit",submitPositionTransfer);
}
