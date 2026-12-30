// Each ledger owns its bin. A group is either a financial reversal or a
// visibility-only clear backed by the existing balance checks.
const recycleBin = (() => {
  const hour = 3600000, lifetime = 168 * hour;
  const notice = "7天内可在［设置］-［回收站］中找回。";
  const expired = (group,now = Date.now()) => now - group.deletedAt >= lifetime;
  const key = e => e.bookId ? e.bookId + "/" + e.item : e.at + "/" + e.binOrder;
  let request, selection, timer;
  const cards = new Map();

  function check(group) {
    const {rows,events,deletedAt,hidden,historyOnly} = group;
    if (!Number.isSafeInteger(deletedAt) || deletedAt < 0 || deletedAt > 8640000000000000 ||
        !Array.isArray(rows) || !Array.isArray(events) || !Array.isArray(hidden) ||
        typeof historyOnly !== "boolean" || (!rows.length && !events.length) ||
        (historyOnly && (rows.length || hidden.length)) ||
        (!historyOnly && !rows.length && (events.length !== 1 || events[0].bookId || isTransferMovement(events[0])))) {
      throw Error("回收站记录不完整");
    }
    for (const e of events) {
      if (!isCategoryId(e.category) || !Object.hasOwn(movementLabels,e.kind) ||
          !Number.isSafeInteger(e.at) || e.at < 0 || e.at > 8640000000000000 ||
          !validHistoryAmount(e.before,true) || !validHistoryAmount(e.after,true) ||
          !Number.isSafeInteger(e.binOrder) || e.binOrder < 0 ||
          (e.item && (!validPositionId(e.item) || !validHistoryAmount(e.itemBefore,true) || !validHistoryAmount(e.itemAfter,true))) ||
          (e.bookId && !bookkeeping.validBillId(e.bookId))) throw Error("回收站动账无效");
    }
    if (rows.length) bookkeeping.checkDeletedBills(group);
    else if (hidden.length) throw Error("回收站动账关联无效");
  }

  function clean(groups) {
    if (groups === undefined) return [];
    if (!Array.isArray(groups)) throw Error("回收站数据无效");
    const result = groups.filter(g => !expired(g));
    result.forEach(check);
    return result;
  }

  function purge(ledger) {
    if (!ledger?.recycleBin?.some(g => expired(g))) return false;
    ledger.recycleBin = ledger.recycleBin.filter(g => !expired(g));
    return true;
  }

  function sweep() {
    const changed = [state.demo,state.personal].map(purge);
    if (changed.includes(true) && lastStoredLedger !== undefined) {
      // Remove expired rows from the saved data only, without writing drafts
      // or overwriting changes made by another tab.
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw && raw === lastStoredLedger) {
          const saved = JSON.parse(raw);
          if ([saved.demo,saved.personal].map(purge).includes(true)) persistLedger(saved);
        }
      } catch { notify("回收站清理未保存，请重试。"); }
    }
    const ids = new Set();
    ids.refundSources = new Set();
    for (const {repayment} of undoAmountEdits) {
      if (repayment?.deletedAt !== undefined && expired(repayment)) repayment.before.forEach(r => ids.refundSources.add(r.id));
    }
    if (ids.refundSources.size) pruneAmountEdits(ids);
  }

  // 'order' is regenerated after a clear. Preserve the original order among
  // equal timestamps even when several rows are deleted and restored separately.
  function stamp(active,events) {
    const times = new Set(events.map(e => e.at));
    const next = new Map();
    function count(e) {
      if (times.has(e.at) && e.binOrder !== undefined) next.set(e.at,Math.max(next.get(e.at) || 0,e.binOrder + 1));
    }
    for (const g of active.recycleBin || []) {
      g.events.forEach(count);
      g.hidden.forEach(count);
    }
    const timeline = [...(active.checks || []),...active.movements].filter(e => times.has(e.at)).sort(comparePosting);
    timeline.forEach(count);
    for (const e of timeline) {
      if (e.binOrder !== undefined) continue;
      e.binOrder = next.get(e.at) || 0;
      count(e);
    }
  }

  function add(active,groups) {
    const deletedAt = Date.now();
    active.recycleBin ??= [];
    for (const g of groups) active.recycleBin.push({deletedAt,rows:[],hidden:[],historyOnly:false,...g});
    return deletedAt;
  }

  function movements(active,events,historyOnly) {
    stamp(active,events);
    const bills = new Map(active.cashbook.entries.map(r => [r.id,r.repaymentId || r.id]));
    const groups = new Map();
    for (const event of events) {
      const id = bills.get(event.bookId) || event;
      if (!groups.has(id)) groups.set(id,{events:[],historyOnly});
      groups.get(id).events.push(event);
    }
    add(active,groups.values());
  }

  function bills(active,rows) {
    const owners = new Map(rows.map(row => [row.id,row.repaymentId || row.id]));
    const groups = new Map();
    for (const row of rows) {
      const id = owners.get(row.refundOf) || owners.get(row.id);
      if (!groups.has(id)) groups.set(id,{rows:[],events:[],hidden:[]});
      const g = groups.get(id);
      g.rows.push(row);
      owners.set(row.id,id);
    }
    const events = active.movements.filter(e => owners.has(e.bookId));
    const checks = (active.checks || []).filter(e => owners.has(e.bookId));
    stamp(active,events.concat(checks));
    for (const e of events) groups.get(owners.get(e.bookId)).events.push(e);
    for (const e of checks) groups.get(owners.get(e.bookId)).hidden.push(e);
    for (const group of groups.values()) bookkeeping.checkDeletedBills(group);
    return add(active,groups.values());
  }

  function undoDelete(active,rows) {
    const i = active.recycleBin?.findIndex(g => g.rows.some(r => r.id === rows[0].id));
    if (!(i >= 0) || expired(active.recycleBin[i])) throw Error("记录已过期");
    const group = active.recycleBin.splice(i,1)[0];
    return group.events.concat(group.hidden);
  }

  function billKey(e,bills) {
    const row = bills.get(e.bookId);
    return row?.repaymentId || row?.id;
  }

  function restoreHistory(active,group) {
    // A clear never reversed money. Replace only the precise hidden postings,
    // then recompute their display balances from today's closing balances.
    const hidden = new Map((active.checks || []).map(c => [key(c),c]));
    const changed = new Set();
    for (const e of group.events) {
      const c = hidden.get(key(e));
      if (!c || changed.has(c) || c.at !== e.at || c.item !== e.item || c.category !== e.category ||
          (c.kind && c.kind !== e.kind) || (!isTransferMovement(e) &&
            (c.delta !== e.after-e.before || (e.item && c.itemDelta !== e.itemAfter-e.itemBefore)))) {
        throw Error("动账记录已变更，无法还原。");
      }
      if (!byId[e.category] || (e.item && !Object.values(active.positions).some(list => list.some(p => p.id === e.item)))) {
        throw Error("原账户已删除，无法还原。");
      }
      changed.add(c);
      Object.assign(e,{order:c.order,after:e.before+c.delta});
      if (e.item) e.itemAfter = e.itemBefore+c.itemDelta;
      active.movements.push(e);
    }
    active.checks = active.checks.filter(c => !changed.has(c));
    active.movements.sort(comparePosting);
    for (const e of group.events) bookkeeping.validateMovement(active,e);
  }

  function stageMovement(active,event,touched) {
    const {category,item} = event;
    const node = byId[category];
    const position = active.positions[category]?.find(p => p.id === item);
    if (!node || (item && (!position || position.archived))) throw Error("原账户已删除或转移，无法还原。");
    bookkeeping.checkDraft(active,category);
    if (event.legacyBalance) throw Error("请先核对历史余额。");
    // A newly created asset may have consumed unallocated funds. Its item
    // delta and its category delta must be reversed independently.
    const amount = (active.amounts[category] || 0) + event.after - event.before;
    if (position) {
      position.amount += event.itemAfter - event.itemBefore;
      if (event.kind === "delete") {
        if (position.amount !== 0) throw Error("原项目余额已变更，无法恢复删除记录。");
        position.archived = true;
      }
    }
    active.amounts[category] = amount;
    active.movements.push(event);
    if (item && [...active.movements,...(active.checks || [])].some(e =>
      e.item === item && isTransferMovement(e) && comparePosting(e,event) > 0)) throw Error("该账户之后已转移，无法还原。");
    touched.add(category);
  }

  // A visible card owns its hidden legs, whether restoring or discarding it.
  function takeGroup(active,g) {
    check(g);
    if (g.historyOnly) {
      if (!g.events[0].bookId) return;
      const bills = new Map(active.cashbook.entries.map(r => [r.id,r]));
      const id = billKey(g.events[0],bills);
      // Two account-scoped clears can hide opposite sides on different days.
      if (id) active.recycleBin = active.recycleBin.filter(other => {
        if (!other.historyOnly || expired(other) || billKey(other.events[0],bills) !== id) return true;
        g.events.push(...other.events);
        return false;
      });
    } else if (g.hidden.length) {
      // Restore still-recoverable cleared legs together with the bill. Older
      // expired clears remain invisible balance checks, including on undo.
      const hidden = new Map(g.hidden.map(e => [key(e),e]));
      active.recycleBin = active.recycleBin.filter(other => {
        if (!other.historyOnly || expired(other)) return true;
        other.events = other.events.filter(e => {
          const c = hidden.get(key(e));
          if (!c || c.at !== e.at || c.kind !== e.kind || c.delta !== e.after-e.before) return true;
          g.events.push({...e,binOrder:c.binOrder});
          hidden.delete(key(e));
          return false;
        });
        return other.events.length > 0;
      });
      g.hidden = [...hidden.values()];
    }
  }

  function applySelection(groups,discard) {
    const bin = record().recycleBin || [];
    const indices = new Map(bin.map((g,i) => [g,i]));
    if (!groups.length || groups.some(g => !indices.has(g) || expired(g))) throw Error("记录已过期或已还原。");
    if (localStorage.getItem(storageKey) !== lastStoredLedger) throw Error("账本已变更，请刷新后重试。");
    const next = copy(state), active = next[state.mode], touched = new Set();
    const chosen = new Set(groups.map(g => active.recycleBin[indices.get(g)]));
    active.recycleBin = active.recycleBin.filter(g => !chosen.has(g));
    const bills = {rows:[],events:[],hidden:[]}, history = [], manual = [];
    for (const g of chosen) {
      takeGroup(active,g);
      if (g.historyOnly) history.push(g);
      else if (g.rows.length) {
        bills.rows.push(...g.rows);
        bills.events.push(...g.events);
        bills.hidden.push(...g.hidden);
      } else manual.push(g.events[0]);
    }
    if (discard) {
      // Never reverse a deletion twice. Invalidate only snapshots that could
      // bring back a discarded repayment, and only after a successful write.
      if (!save(next,true)) throw Error("保存失败，记录未删除。请重试。");
      touched.refundSources = new Set(bills.rows.map(row => row.id));
      if (touched.refundSources.size) pruneAmountEdits(touched);
      return;
    }
    // Stage all deltas before replay. In particular a separately deleted refund
    // and its expense must be validated together, regardless of selection order.
    manual.sort(comparePosting);
    for (const event of manual) stageMovement(active,event,touched);
    if (manual.length) active.movements.sort(comparePosting);
    if (bills.rows.length) bookkeeping.restoreBills(active,bills,touched);
    for (const event of manual) {
      const {category,item} = event;
      const debt = byId[category].isLiability;
      const amount = active.amounts[category];
      if ((item && !validBalance(active.positions[category].find(p => p.id === item).amount,debt)) ||
          !validBalance(amount,debt) || !validBalance(amount-positionTotal(category,active.positions),debt)) {
        throw Error("还原后余额不足或超过上限。");
      }
      bookkeeping.validateMovement(active,event);
    }
    for (const group of history) restoreHistory(active,group);
    cleanRecord(active);
    bookkeeping.commitBooks(next,touched);
  }

  function restore(group) {
    applySelection([group],false);
  }

  function remaining(g) {
    const hours = (g.deletedAt + lifetime - Date.now()) / hour;
    return hours >= 24 ? "剩余" + Math.ceil(hours/24) + "天" :
      hours >= 1 ? "剩余" + Math.ceil(hours) + "小时" : "剩余不足1小时";
  }

  function updateSelection() {
    const count = selection?.size || 0;
    const all = el("recycle-all");
    all.checked = !!count && count === cards.size;
    all.indeterminate = !!count && count < cards.size;
    el("recycle-count").textContent = "已选 " + count;
    el("recycle-restore").disabled = el("recycle-delete").disabled = !count;
    for (const [group,button] of cards) {
      if (selection) button.setAttribute("aria-pressed",String(selection.has(group)));
    }
  }

  function setBatch(enabled) {
    selection = enabled ? new Set() : null;
    render();
    if (!enabled) el("recycle-batch").focus({preventScroll:true});
  }

  function ask(groups,discard,trigger) {
    if (!groups.length || request) return;
    // Refunds may have been deleted separately. Check all selected expenses
    // at once so neither card order nor selection order changes eligibility.
    let skipped = 0;
    if (!discard && selection) {
      const expenses = new Set(record().cashbook.entries.filter(r => r.kind === "expense").map(r => r.id));
      for (const g of groups) for (const row of g.rows) if (row.kind === "expense") expenses.add(row.id);
      const ready = groups.filter(g => g.rows.every(r => !r.refundOf || expenses.has(r.refundOf)));
      skipped = groups.length - ready.length;
      if (!ready.length) return notify("已跳过退款，请同时选择原支出");
      groups = ready;
    }
    request = {groups,discard,skipped};
    const verb = discard ? "永久删除" : "还原";
    el("recycle-title").textContent = selection ?
      "是否" + verb + "选中的 " + groups.length + " 条记录？" : "是否还原该条记录？";
    el("recycle-warning").hidden = !discard;
    const dialog = el("recycle-overlay").querySelector(".dialog");
    if (discard) dialog.setAttribute("aria-describedby","recycle-warning");
    else dialog.removeAttribute("aria-describedby");
    el("recycle-confirm").textContent = verb;
    el("recycle-confirm").classList.toggle("clear-button",discard);
    showDialog("recycle-overlay",trigger,"recycle-cancel");
  }

  function render() {
    clearTimeout(timer);
    sweep();
    cards.clear();
    const active = record();
    const bills = new Map(active.cashbook.entries.map(r => [r.id,r]));
    const grouped = new Map();
    for (const row of bills.values()) {
      const id = row.repaymentId || row.id;
      if (!grouped.has(id)) grouped.set(id,[]);
      grouped.get(id).push(row);
    }
    const shown = new Set();
    const list = el("recycle-list");
    list.replaceChildren();
    const groups = [...(active.recycleBin || [])].reverse().sort((a,b) => b.deletedAt-a.deletedAt);
    for (const g of groups) {
      // A subsequent bill deletion temporarily owns the cleared legs as well.
      if (g.historyOnly && g.events.some(e => e.bookId && !bills.has(e.bookId))) continue;
      const id = g.historyOnly && billKey(g.events[0],bills);
      if (id && shown.has(id)) continue;
      if (id) shown.add(id);
      const rows = g.rows.length ? g.rows : grouped.get(id) || [];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "card recycle-card";
      const body = document.createElement("div");
      body.innerHTML = rows.length ? bookkeeping.recycledContent(rows) : movementContent(g.events[0]);
      // Share the last line with the note or account. Only wrap when space runs out.
      const footer = body.querySelector(rows.length ? ".bk-line:last-child small:last-of-type" : ".history-card p:last-child");
      const detail = document.createElement("span"), meta = document.createElement("span");
      detail.textContent = (g.historyOnly ? "仅动账记录 · " : "") + footer.textContent;
      meta.className = "recycle-meta";
      meta.textContent = remaining(g);
      footer.classList.add("recycle-footer");
      // Without a note, the refund tag and date occupy the same grid row.
      const tag = footer.matches(".with-refund small:only-of-type") && footer.nextElementSibling;
      if (tag) footer.replaceChildren(detail,tag,meta);
      else footer.replaceChildren(detail,meta);
      if (selection) {
        button.innerHTML = '<span class="dca-bill-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-6.5"/></svg></span>';
      } else button.setAttribute("aria-haspopup","dialog");
      button.append(body);
      cards.set(g,button);
      button.onclick = () => {
        if (!selection) return ask([g],false,button);
        if (!selection.delete(g)) selection.add(g);
        updateSelection();
      };
      const item = document.createElement("li");
      item.append(button);
      list.append(item);
    }
    if (!cards.size) selection = null;
    if (selection) for (const g of selection) if (!cards.has(g)) selection.delete(g);
    el("recycle-empty").hidden = !!cards.size;
    el("recycle-batch").disabled = !cards.size;
    el("recycle-page").classList.toggle("batching",!!selection);
    el("recycle-batch").setAttribute("aria-pressed",String(!!selection));
    el("recycle-batch-bar").inert = !selection;
    el("back-from-recycle").textContent = selection ? "取消选择" : "返回设置";
    el("recycle-help").textContent = selection ? "点按卡片选择要还原或永久删除的记录。" : "删除的记录保留 7 天。点按卡片可还原记录。";
    updateSelection();
    if (groups.length) timer = setTimeout(() => {
      if (page !== "recycle") return;
      if (request?.groups.some(g => expired(g))) back();
      render();
    },Math.max(1,Math.min(3600000,groups.at(-1).deletedAt+lifetime-Date.now())));
  }

  function back() {
    if (request) {
      request = null;
      hideDialog("recycle-overlay");
      return;
    }
    if (selection) return setBatch(false);
    clearTimeout(timer);
    cards.clear();
    showPage("settings");
    el("open-recycle").focus({preventScroll:true});
  }

  function bind() {
    el("open-recycle").onclick = () => {
      showPage("recycle");
      selection = null;
      render();
      el("recycle-heading").focus({preventScroll:true});
    };
    el("recycle-batch").onclick = () => setBatch(!selection);
    el("recycle-all").onchange = e => {
      selection = new Set(e.target.checked ? cards.keys() : []);
      updateSelection();
    };
    el("recycle-restore").onclick = e => ask([...selection],false,e.currentTarget);
    el("recycle-delete").onclick = e => ask([...selection],true,e.currentTarget);
    el("recycle-batch-cancel").onclick = el("back-from-recycle").onclick = el("recycle-cancel").onclick = back;
    el("recycle-overlay").onclick = e => { if (e.target === e.currentTarget) back(); };
    el("recycle-confirm").onclick = () => {
      if (!request) return;
      const {groups,discard,skipped} = request;
      back();
      try {
        applySelection(groups,discard);
        selection = null;
        if (skipped) notify("已还原 " + groups.length + " 条，跳过 " + skipped + " 笔缺少原支出的退款");
        else notify(discard ? "已永久删除" : "已还原");
      } catch (error) { notify(error.message); }
      render();
    };
    for (const type of ["contextmenu","selectstart","dragstart"]) el("recycle-list").addEventListener(type,e => e.preventDefault());
    document.addEventListener("visibilitychange",() => {
      if (!document.hidden && page === "recycle" && !request) render();
    });
  }
  return {notice,clean,purge,sweep,movements,bills,undoDelete,restore,bind,back};
})();
