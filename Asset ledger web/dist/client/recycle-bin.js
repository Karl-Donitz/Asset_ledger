// Each ledger owns its bin. A group is either a financial reversal or a
// visibility-only clear backed by the existing balance checks.
const recycleBin = (() => {
  const hour = 3600000, lifetime = 168 * hour;
  const notice = "7天内可在［设置］-［回收站］中找回。";
  const expired = (group,now = Date.now()) => now - group.deletedAt >= lifetime;
  const key = e => e.bookId ? e.bookId + "/" + e.item : e.at + "/" + e.binOrder;
  let selected, timer;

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

  function restoreMovement(active,event,touched) {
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
    if ((position && !validBalance(position.amount,node.isLiability)) ||
        !validBalance(amount,node.isLiability) || !validBalance(amount-positionTotal(category,active.positions),node.isLiability)) {
      throw Error("还原后余额不足或超过上限。");
    }
    active.amounts[category] = amount;
    active.movements.push(event);
    active.movements.sort(comparePosting);
    if (item && [...active.movements,...(active.checks || [])].some(e =>
      e.item === item && isTransferMovement(e) && comparePosting(e,event) > 0)) throw Error("该账户之后已转移，无法还原。");
    bookkeeping.validateMovement(active,event);
    touched.add(category);
  }

  function restore(group) {
    const index = record().recycleBin?.indexOf(group);
    if (!(index >= 0) || expired(group)) throw Error("记录已过期或已还原。");
    const next = copy(state), active = next[state.mode], touched = new Set();
    const [g] = active.recycleBin.splice(index,1);
    check(g);
    if (g.historyOnly) {
      const bills = new Map(active.cashbook.entries.map(r => [r.id,r]));
      const id = billKey(g.events[0],bills);
      // Two account-scoped clears can hide opposite sides on different days.
      if (id) active.recycleBin = active.recycleBin.filter(other => {
        if (!other.historyOnly || expired(other) || billKey(other.events[0],bills) !== id) return true;
        g.events.push(...other.events);
        return false;
      });
      restoreHistory(active,g);
    } else if (g.rows.length) {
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
      bookkeeping.restoreBills(active,g,touched);
    } else restoreMovement(active,g.events[0],touched);
    // Enforce the same association and amount checks as a backup reload
    // before committing the draft or invalidating any undo history.
    cleanRecord(active);
    bookkeeping.commitBooks(next,touched);
  }

  function remaining(g) {
    const hours = (g.deletedAt + lifetime - Date.now()) / hour;
    return hours >= 24 ? "剩余" + Math.ceil(hours/24) + "天" :
      hours >= 1 ? "剩余" + Math.ceil(hours) + "小时" : "剩余不足1小时";
  }

  function render() {
    clearTimeout(timer);
    sweep();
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
      button.setAttribute("aria-haspopup","dialog");
      button.innerHTML = (rows.length ? bookkeeping.recycledContent(rows) : movementContent(g.events[0])) +
        '<span class="recycle-meta"><span>' + (g.historyOnly ? "仅动账记录" : "") + '</span>' + remaining(g) + '</span>';
      button.onclick = () => {
        selected = g;
        showDialog("recycle-overlay",button,"recycle-cancel");
      };
      const item = document.createElement("li");
      item.append(button);
      list.append(item);
    }
    el("recycle-empty").hidden = !!list.childElementCount;
    if (groups.length) timer = setTimeout(() => {
      if (page !== "recycle") return;
      if (selected && expired(selected)) back();
      render();
    },Math.max(1,Math.min(3600000,groups.at(-1).deletedAt+lifetime-Date.now())));
  }

  function back() {
    if (!el("recycle-overlay").hidden) {
      selected = null;
      hideDialog("recycle-overlay");
      return;
    }
    clearTimeout(timer);
    showPage("settings");
    el("open-recycle").focus({preventScroll:true});
  }

  function bind() {
    el("open-recycle").onclick = () => {
      showPage("recycle");
      render();
      el("recycle-heading").focus({preventScroll:true});
    };
    el("back-from-recycle").onclick = el("recycle-cancel").onclick = back;
    el("recycle-overlay").onclick = e => { if (e.target === e.currentTarget) back(); };
    el("recycle-confirm").onclick = () => {
      const g = selected;
      back();
      try {
        restore(g);
        notify("已还原");
      } catch (error) { notify(error.message); }
      render();
    };
    for (const type of ["contextmenu","selectstart","dragstart"]) el("recycle-list").addEventListener(type,e => e.preventDefault());
    document.addEventListener("visibilitychange",() => {
      if (!document.hidden && page === "recycle" && !selected) render();
    });
  }
  return {notice,clean,purge,sweep,movements,bills,undoDelete,restore,bind,back};
})();
