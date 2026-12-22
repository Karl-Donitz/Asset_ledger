let batching = false;

function setBatchMode(enabled) {
  batching = enabled;
  el("detail-back").textContent = enabled ? "取消选择" : "返回管理";
  el("detail-page").classList.toggle("batching",enabled);
  el("detail-batch").setAttribute("aria-pressed",String(enabled));
  el("batch-bar").inert = !enabled;
  for (const id of ["detail-add","detail-import","detail-history","detail-save","detail-clear","remainder-edit","remainder-transfer","detail-undo","detail-redo"]) {
    el(id).disabled = enabled;
  }
  if (!enabled) {
    renderAssetDetails();
    renderAmountEditButtons();
    el(el("detail-batch").disabled ? "detail-heading" : "detail-batch").focus({preventScroll:true});
  } else {
    el("detail-error").hidden = true;
    updateBatchSelection();
  }
}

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
