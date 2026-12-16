let transferSource = null;

function openPositionTransfer(category, itemId, trigger) {
  const item = activePositions(category).find(entry => entry.id === itemId);
  if (!item) return;
  const node = byId[category];
  transferSource = {category,itemId};
  el("transfer-context").textContent = item.name + " · 当前分类 " +
    [...node.parents].reverse().map(id => byId[id].name).concat(node.name).join(" / ");
  el("transfer-error").hidden = true;
  for (let level = 2; level <= 4; level++) {
    const field = el("transfer-category-" + level);
    field.replaceChildren();
    el("transfer-name-" + level).value = "";
  }
  renderTransferLevels();
  detailOverlay = "transfer-overlay";
  showDialog(detailOverlay,trigger,"transfer-category-2");
}

function renderTransferLevels() {
  let siblings = portfolio;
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
    field.replaceChildren(none,...siblings.map(node => new Option(node.name,node.id)),new Option("新建","new"));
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
  let siblings = portfolio;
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
      additions.push(target);
    } else target = siblings.find(node => node.id === choice);
    siblings = target.children ?? [];
  }
  if (!target) throw Error("请选择目标分类。");
  return {target:target.id,additions};
}

function commitPositionTransfer(source, target, itemId, additions = []) {
  if (source === target) throw Error("请选择不同的目标分类。");
  const item = activePositions(source).find(entry => entry.id === itemId);
  if (!item) throw Error("找不到要转移的资产。");
  const sourceAmount = categoryDraftAmount(source);
  const targetAmount = categoryDraftAmount(target);
  if (sourceAmount === null || targetAmount === null) throw Error("请先修正来源或目标分类的未保存金额。");
  if (targetAmount + item.amount > maxAmount) throw Error("转移后目标分类的本级金额超过可录入上限。");
  if (activePositions(target).some(entry => positionKey(entry.name) === positionKey(item.name))) {
    throw Error("目标分类已有同名资产。请先修改名称。");
  }

  const next = copy(state);
  const active = next[state.mode];
  const scope = new Set([source,target]);
  active.categories.added.push(...additions);
  const catalog = buildCatalog(active.categories);
  const beforePositions = draftPositions();
  const now = Date.now();
  active.movements.push(...copy(pendingMovements.filter(event => scope.has(event.category))));
  for (const [id,before,change,kind] of [
    [source,sourceAmount,-item.amount,"transferOut"],
    [target,targetAmount,item.amount,"transferIn"]
  ]) {
    const node = catalog.byId[id];
    const fields = {category:id,categoryName:node.name,parents:node.parents,at:now};
    const tracked = trackedAmounts.get(id) ?? (active.amounts[id] || 0);
    if (tracked !== before) active.movements.push({...fields,kind:"edit",before:tracked,after:before});
    active.movements.push({...fields,kind,before,after:before + change,
      item:item.id,itemName:item.name,itemBefore:item.amount,itemAfter:item.amount});
    active.amounts[id] = before + change;
    const entries = copy(beforePositions[id] ?? []);
    active.positions[id] = id === source ? entries.filter(entry => entry.id !== itemId) : [...entries,copy(item)];
  }
  const collapsed = groupedCategoryIds().every(id => folded.legend.has(id));
  if (!save(next,true)) throw Error("保存失败，资产尚未转移。请重试。");
  resetCategoryDrafts(scope);
  scope.forEach(markDetailSave);
  if (collapsed) groupedCategoryIds().forEach(id => folded.legend.add(id));
  return catalog.byId[target].name;
}

function submitPositionTransfer(event) {
  event.preventDefault();
  const {category,itemId} = transferSource;
  let name;
  try {
    const {target,additions} = transferDestination();
    name = commitPositionTransfer(category,target,itemId,additions);
    recordTransferEdit({source:category,target,itemId});
  } catch (error) {
    el("transfer-error").textContent = error.message;
    el("transfer-error").hidden = false;
    return;
  }
  closeDetailOverlay();
  renderAssetDetails();
  el("detail-heading").focus({preventScroll:true});
  notify("资产已转移至「" + name + "」");
}

function bindPositionTransfer() {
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
  el("transfer-destination").addEventListener("input",() => { el("transfer-error").hidden = true; });
  el("transfer-form").addEventListener("submit",submitPositionTransfer);
}
