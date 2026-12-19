// The cashbook is stored with each ledger. Asset valuations and allocations are
// deliberately separate from cash flow. Account names are snapshots for receipts.
const bookkeeping = (() => {
  const kinds = {expense:"支出",income:"收入",transfer:"转账"};
  // Income and expense categories are independent of asset nodes.
  const groups = {
    expense:{
      食品酒水:[["meals","早午晚餐","餐饮"],["snacks","水果零食","水果"],["drinks","饮料甜品","饮品"],["groceries","买菜食材","生鲜"]],
      行车交通:[["transit","公共交通","公交"],["taxi","打车租车","交通"],["vehicle","私家车费","加油"],["rail","长途出行","旅行"]],
      居家生活:[["rent","房租房贷","居家"],["utility","水电燃气","水滴"],["supplies","日常用品","购物"],["phone","通讯网络","通讯"],["pets","宠物","宠物"]],
      购物消费:[["shopping","购物","购物"],["clothes","衣服鞋帽","衣物"],["beauty","美容护理","美妆"],["digital","数码产品","数码"]],
      休闲娱乐:[["fun","休闲娱乐","娱乐"],["travel","旅行度假","旅行"],["exercise","运动健身","运动"],["film","电影演出","电影"]],
      学习成长:[["books","书籍资料","学习"],["tuition","教育培训","培训"],["school","学杂费","学费"]],
      医疗健康:[["medical","看病就医","医疗"],["medicine","药品保健","药品"],["insurance","保险","保障"]],
      人情往来:[["gifts","礼金红包","红包"],["social","聚会请客","聚餐"],["family","孝敬家人","人情"],["charity","公益捐赠","捐赠"]],
      其他支出:[["fees","手续费","手续费"],["tax","税费","税费"],["otherExpense","其他支出","wallet"]]
    },
    income:{
      职业收入:[["salary","工资收入","薪金"],["overtime","加班收入","加班"],["bonus","奖金收入","奖杯"],["parttime","兼职收入","兼职"],["business","经营所得","经营"]],
      投资收益:[["investment","投资收益","理财收益"],["interest","利息收入","利息"],["dividend","股息分红","分红"],["rental","租金收入","租金"]],
      其他收入:[["gift","礼金收入","礼金"],["redpacket","红包收入","收红包"],["resale","二手收入","二手"],["refund","退款","退款"],["reimburse","报销","报销"],["prize","中奖收入","中奖"],["otherIncome","其他收入","收款"]]
    }
  };
  const defaults = {};
  for (const [type,sections] of Object.entries(groups)) {
    defaults[type] = new Map();
    for (const [group,items] of Object.entries(sections)) {
      for (const [id,name,symbol] of items) {
        defaults[type].set(id,{id,name,symbol,group,tint:defaults[type].size % 4});
      }
    }
  }
  const legacy = {
    expense:{餐饮:"meals",交通:"transit",购物:"shopping",居家:"supplies",娱乐:"fun",医疗:"medical",
      学习:"books",人情:"gifts",旅行:"travel",通讯:"phone",宠物:"pets"},
    income:{工资:"salary",奖金:"bonus",理财收益:"investment",兼职:"parttime",红包:"redpacket",报销:"reimburse",退款:"refund"}
  };
  function cleanCategories(raw) {
    const edits = {expense:{},income:{}};
    for (const type of Object.keys(edits)) {
      for (const [id,value] of Object.entries(raw?.[type] || {})) {
        if (!defaults[type].has(id) && !/^flow-[a-f0-9]{16}$/.test(id)) continue;
        const name = normalizeName(value);
        if (name && name.length <= 24) edits[type][id] = name;
      }
    }
    return edits;
  }
  function validCategoryId(type,id,edits) {
    return typeof id === "string" && (defaults[type].has(id) || Object.hasOwn(edits[type],id));
  }
  function readCategory(row,edits) {
    const type = row.kind;
    const id = row.categoryId;
    if (typeof id === "string" && (defaults[type].has(id) || Object.hasOwn(edits[type],id))) return id;
    // Older drafts sometimes used an asset name here. Keep the transaction
    // and its account without introducing that name into the category list.
    if (typeof row.category === "string" && Object.hasOwn(legacy[type],row.category)) return legacy[type][row.category];
    return type === "expense" ? "otherExpense" : "otherIncome";
  }
  // Old backups store only name overrides. Keep those and the stable category
  // IDs separate from display settings so moving a category never rewrites bills.
  const baseFolders = {};
  for (const type of Object.keys(groups)) {
    baseFolders[type] = new Map();
    for (const [label,items] of Object.entries(groups[type])) {
      const key = "base-" + items[0][0];
      baseFolders[type].set(key,label);
      for (const [id] of items) defaults[type].get(id).group = key;
    }
    baseFolders[type].set("custom","自定义分类");
  }
  function cleanLayout(source,categories) {
    const result = {};
    for (const type of Object.keys(groups)) {
      const folders = {}, parents = {}, symbols = {};
      const layout = source?.[type];
      for (const [id,value] of Object.entries(layout?.folders || {})) {
        if (!baseFolders[type].has(id) && !/^group-[a-f0-9]{16}$/.test(id)) continue;
        const name = normalizeName(value);
        if (name && name.length <= 24) folders[id] = name;
      }
      for (const id of new Set([...defaults[type].keys(),...Object.keys(categories[type])])) {
        const parent = layout?.parents?.[id], symbol = layout?.symbols?.[id];
        if (typeof parent === "string" && (baseFolders[type].has(parent) || Object.hasOwn(folders,parent))) parents[id] = parent;
        if (bookArt.tints.has(symbol) || bookArt.validImage(symbol,false)) symbols[id] = symbol;
      }
      result[type] = {folders,parents,symbols};
    }
    return result;
  }
  function foldersFor(type) {
    const saved = Object.entries(record().cashbook.layout[type].folders);
    return new Map([...saved.filter(([id]) => !baseFolders[type].has(id)),...baseFolders[type],...saved]);
  }
  function symbolTint(type,id,symbol) {
    const original = defaults[type].get(id);
    if (!symbol || original?.symbol === symbol) return original?.tint ?? 2;
    return bookArt.tints.get(symbol) ?? 2;
  }
  function categoryInfo(type,id) {
    if (type === "transfer") return {name:"转账",symbol:"swap",tint:1};
    const book = record().cashbook;
    const {parents,symbols} = book.layout[type];
    const item = defaults[type].get(id);
    return {id,name:book.categories[type][id] || item?.name,symbol:symbols[id] || item?.symbol || (type === "income" ? "收款" : "tag"),
      group:parents[id] || item?.group || "custom",tint:symbolTint(type,id,symbols[id])};
  }
  function catalog(type = kind) {
    const ids = new Set([...defaults[type].keys(),...Object.keys(record().cashbook.categories[type])]);
    return [...ids].map(id => categoryInfo(type,id));
  }
  const validHistoricalAccount = id => isCategoryId(id) || validPositionId(id);
  const text = (value,length) => typeof value === "string" ? value.trim().slice(0,length) : "";
  // The ID belongs to the bill. Both sides of a transfer carry the same ID.
  const validBillId = id => typeof id === "string" && /^bill-[a-f0-9]{32}$/.test(id);
  function newBillId() {
    return "bill-" + Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2,"0")).join("");
  }
  function legs(row) {
    if (!row) return [];
    if (row.to) return [
      {id:row.account.id,delta:-row.amount,kind:"bookOut"},
      {id:row.to.id,delta:row.amount,kind:"bookIn"}
    ];
    return [row.kind === "income" ? {id:row.account.id,delta:row.amount,kind:"bookIncome"} :
      {id:row.account.id,delta:-row.amount,kind:"bookExpense"}];
  }

  function linkHistory(movements,entries,legacyIds) {
    const pending = new Map();
    const old = new Map();
    const key = (kind,id,delta,at) => [kind,id,delta,at].join("/");
    for (const row of entries) {
      for (const leg of legs(row)) {
        const signature = key(leg.kind,leg.id,leg.delta,row.at);
        if (legacyIds.has(row.id)) {
          if (!old.has(signature)) old.set(signature,{ids:[],events:[]});
          old.get(signature).ids.push(row.id);
        } else pending.set(row.id + "/" + leg.kind,signature);
      }
    }
    for (const event of movements) {
      if (!event.kind.startsWith("book")) continue;
      const signature = key(event.kind,event.item || event.category,event.after-event.before,event.at);
      if (event.bookId) {
        const ref = event.bookId + "/" + event.kind;
        if (pending.get(ref) !== signature) delete event.bookId;
        else pending.delete(ref);
      } else old.get(signature)?.events.push(event);
    }
    // Earlier preview builds wrote the two arrays in posting order. If history
    // was partially cleared, do not guess which identical bill survived.
    for (const {events,ids} of old.values()) {
      if (events.length === ids.length) events.forEach((event,i) => { event.bookId = ids[i]; });
    }
  }
  function movementTitle(event,bill) {
    if (bill && !bill.to) return categoryInfo(bill.kind,bill.categoryId).name;
    return movementLabels[event.kind];
  }
  function clean(source,movements = []) {
    const seen = new Set();
    const legacyIds = new Set();
    const pins = Array.isArray(source?.pins) ? [...new Set(source.pins.filter(validPositionId))] : [];
    const categories = cleanCategories(source?.categories);
    const entries = [];
    function snapshot(data) {
      const name = text(data?.name,180);
      return name && validHistoricalAccount(data.id) ? {id:data.id,name} : null;
    }
    for (const row of Array.isArray(source?.entries) ? source.entries : []) {
      if (!row || !Object.hasOwn(kinds,row.kind) || typeof row.kind !== "string" ||
          !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.amount > maxAmount ||
          !Number.isSafeInteger(row.at) || row.at < 0 || row.at >= 253402214400000) continue;
      const account = snapshot(row.account);
      const to = row.kind === "transfer" ? snapshot(row.to) : null;
      if (!account || (row.kind === "transfer" && (!to || to.id === account.id))) continue;
      const id = validBillId(row.id) && !seen.has(row.id) ? row.id : newBillId();
      if (!row.id) legacyIds.add(id);
      seen.add(id);
      entries.push({kind:row.kind,amount:row.amount,at:row.at,...(to ? {} : {categoryId:readCategory(row,categories)}),
        note:text(row.note,200),account,to,id,source:billMatch.cleanSource(row.source)});
    }
    linkHistory(movements,entries,legacyIds);
    const layout = cleanLayout(source?.layout,categories);
    const cover = bookArt.validImage(source?.cover,true) ? source.cover : "";
    const plans = cleanPlans(source?.plans);
    const rawLast = source?.last && typeof source.last === "object" ? source.last : null;
    const last = rawLast ? {
      from:validPositionId(rawLast.from) ? rawLast.from : null,
      to:validPositionId(rawLast.to) ? rawLast.to : null,
      categories:{
        expense:validCategoryId("expense",rawLast.categories?.expense,categories) ? rawLast.categories.expense : null,
        income:validCategoryId("income",rawLast.categories?.income,categories) ? rawLast.categories.income : null
      }
    } : null;
    return {pins,entries,categories,layout,cover,plans,last,rules:billMatch.cleanRules(source?.rules)};
  }
  const dcaFreqs = [
    {id:"weekly",label:"每周"},
    {id:"biweekly",label:"每两周"},
    {id:"monthly",label:"每月"},
    {id:"daily",label:"每天"}
  ];
  const dcaWeekdays = [
    {value:1,label:"周一"},
    {value:2,label:"周二"},
    {value:3,label:"周三"},
    {value:4,label:"周四"},
    {value:5,label:"周五"}
  ];
  const dcaMonthDays = Array.from({length:31},(_,i) => ({value:i+1,label:(i+1)+"日"}));
  const validPlanId = id => typeof id === "string" && /^plan-[a-f0-9]{32}$/.test(id);
  function newPlanId() {
    return "plan-" + Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2,"0")).join("");
  }
  function dcaDayOptions(freq) {
    if (freq === "weekly" || freq === "biweekly") return dcaWeekdays;
    if (freq === "monthly") return dcaMonthDays;
    return [{value:1,label:"每天"}];
  }
  function clampDcaDay(freq,day) {
    const n = Number(day);
    if (freq === "weekly" || freq === "biweekly") return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
    if (freq === "monthly") return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 1;
    return 1;
  }
  function dcaCycleLabel(freq,day) {
    const f = dcaFreqs.find(x => x.id === freq)?.label || "每周";
    if (freq === "daily") return "每天";
    const opts = dcaDayOptions(freq);
    const d = opts.find(x => x.value === clampDcaDay(freq,day))?.label || opts[0].label;
    return f + " " + d;
  }
  const cnHolidays = new Set([
    // 2025 中国法定节假日
    "2025-01-01",
    "2025-01-28","2025-01-29","2025-01-30","2025-01-31","2025-02-01","2025-02-02","2025-02-03","2025-02-04",
    "2025-04-04","2025-04-05","2025-04-06",
    "2025-05-01","2025-05-02","2025-05-03","2025-05-04","2025-05-05",
    "2025-05-31","2025-06-01","2025-06-02",
    "2025-10-01","2025-10-02","2025-10-03","2025-10-04","2025-10-05","2025-10-06","2025-10-07","2025-10-08",
    // 2026 中国法定节假日
    "2026-01-01","2026-01-02","2026-01-03",
    "2026-02-15","2026-02-16","2026-02-17","2026-02-18","2026-02-19","2026-02-20","2026-02-21","2026-02-22","2026-02-23",
    "2026-04-04","2026-04-05","2026-04-06",
    "2026-05-01","2026-05-02","2026-05-03","2026-05-04","2026-05-05",
    "2026-06-19","2026-06-20","2026-06-21",
    "2026-09-25","2026-09-26","2026-09-27",
    "2026-10-01","2026-10-02","2026-10-03","2026-10-04","2026-10-05","2026-10-06","2026-10-07",
    // 2027 中国法定节假日（参考排期）
    "2027-01-01","2027-01-02","2027-01-03",
    "2027-02-05","2027-02-06","2027-02-07","2027-02-08","2027-02-09","2027-02-10","2027-02-11",
    "2027-04-03","2027-04-04","2027-04-05",
    "2027-05-01","2027-05-02","2027-05-03","2027-05-04","2027-05-05",
    "2027-06-09","2027-06-10","2027-06-11",
    "2027-09-15","2027-09-16","2027-09-17",
    "2027-10-01","2027-10-02","2027-10-03","2027-10-04","2027-10-05","2027-10-06","2027-10-07"
  ]);
  const pad2 = n => String(n).padStart(2,"0");
  function isCnWorkday(date) {
    const dow = date.getDay();
    if (dow === 0 || dow === 6) return false;
    const key = date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
    return !cnHolidays.has(key);
  }
  function nextDcaTime(fromMs,freq,day) {
    const base = new Date(fromMs);
    const h = base.getHours(), m = base.getMinutes();
    if (freq === "daily") {
      const next = new Date(base.getFullYear(),base.getMonth(),base.getDate() + 1,h,m,0,0);
      for (let guard = 0; guard < 30 && !isCnWorkday(next); guard++) {
        next.setDate(next.getDate() + 1);
      }
      return next.getTime();
    }
    if (freq === "weekly" || freq === "biweekly") {
      const target = clampDcaDay(freq,day);
      const cur = base.getDay(); // 0=Sun..6=Sat
      let diff = (target - cur + 7) % 7;
      if (diff === 0) diff = freq === "biweekly" ? 14 : 7;
      else if (freq === "biweekly") diff += 7;
      return new Date(base.getFullYear(),base.getMonth(),base.getDate() + diff,h,m,0,0).getTime();
    }
    // monthly: clamp day to month end (e.g. 31 -> 28/29 in Feb)
    const targetDay = clampDcaDay("monthly",day);
    let y = base.getFullYear(), mo = base.getMonth();
    const makeMonthDate = (yy,mm) => {
      const last = new Date(yy,mm + 1,0).getDate();
      return new Date(yy,mm,Math.min(targetDay,last),h,m,0,0);
    };
    let candidate = makeMonthDate(y,mo);
    if (candidate.getTime() <= fromMs) candidate = makeMonthDate(y,mo + 1);
    return candidate.getTime();
  }
  function cleanPlans(raw) {
    const out = [];
    const seen = new Set();
    const validFreq = f => f === "weekly" || f === "biweekly" || f === "monthly" || f === "daily";
    for (const item of Array.isArray(raw) ? raw : []) {
      if (!item || typeof item !== "object" || !validFreq(item.freq)) continue;
      if (!Number.isSafeInteger(item.amount) || item.amount <= 0 || item.amount > maxAmount) continue;
      const fromSnap = item.account && validHistoricalAccount(item.account.id) && text(item.account.name,180) ?
        {id:item.account.id,name:text(item.account.name,180)} : null;
      const toSnap = item.to && validHistoricalAccount(item.to.id) && text(item.to.name,180) ?
        {id:item.to.id,name:text(item.to.name,180)} : null;
      if (!fromSnap || !toSnap || fromSnap.id === toSnap.id) continue;
      const repeatMode = item.repeatMode === "custom" ? "custom" : "forever";
      const totalCount = repeatMode === "custom" ?
        (Number.isSafeInteger(item.totalCount) && item.totalCount >= 1 && item.totalCount <= 9999 ? item.totalCount : 1) : null;
      const doneCount = Number.isSafeInteger(item.doneCount) && item.doneCount >= 0 ? item.doneCount : 0;
      const startAt = Number.isSafeInteger(item.startAt) && item.startAt >= 0 ? item.startAt : Date.now();
      const nextAt = Number.isSafeInteger(item.nextAt) && item.nextAt >= 0 ? item.nextAt : nextDcaTime(startAt,item.freq,item.day);
      const id = validPlanId(item.id) && !seen.has(item.id) ? item.id : newPlanId();
      seen.add(id);
      out.push({
        id,amount:item.amount,account:fromSnap,to:toSnap,note:text(item.note,200),
        freq:item.freq,day:clampDcaDay(item.freq,item.day),repeatMode,totalCount,doneCount,
        startAt,nextAt,active:item.active !== false
      });
    }
    return out;
  }

  function accounts(active) {
    const result = new Map();
    for (const node of nodes) {
      const path = [...node.parents].reverse().map(id => byId[id].name).concat(node.name).join(" / ");
      for (const item of activePositions(node.id,active.positions)) {
        result.set(item.id,{node,item,name:item.name,group:path,path:path + " / " + item.name,balance:item.amount});
      }
    }
    return result;
  }

  // Replace posted legs in place. Carry the difference through later snapshots
  // so that editing a bill never leaves a second, uneditable correction row.
  function reviseHistory(active,previous,entry,list) {
    const remaining = new Map(legs(entry).map(leg => [leg.id,leg]));
    if (previous) {
      const offsets = new Map();
      const oldAccounts = new Set(legs(previous).map(leg => leg.id));
      active.movements = active.movements.filter(event => {
        const id = event.item || event.category;
        const categoryShift = offsets.get(event.category) || 0;
        const itemShift = event.item ? offsets.get(event.item) || 0 : 0;
        const matched = event.bookId === previous.id;
        if (!matched && !categoryShift && !itemShift) return true;
        let change = 0;
        if (matched) {
          const leg = remaining.get(id);
          change = (leg?.delta || 0) - (event.after - event.before);
          offsets.set(event.category,categoryShift + change);
          if (event.item) offsets.set(event.item,itemShift + change);
          if (!leg) return false;
          remaining.delete(id);
          event.kind = leg.kind;
          event.at = entry.at;
        } else if (itemShift && isTransferMovement(event)) {
          // The asset itself subsequently moved to another category.
          change = event.kind === "transferOut" ? -itemShift : itemShift;
          offsets.set(event.category,categoryShift + change);
        }
        event.before += categoryShift;
        event.after += categoryShift + change;
        if (event.item) {
          event.itemBefore += itemShift;
          event.itemAfter += itemShift + (matched ? change : 0);
          if (!validHistoryAmount(event.itemBefore) || !validHistoryAmount(event.itemAfter)) {
            throw Error("修改后有项目的历史余额不足或超出上限，请先核对后续动账。");
          }
        }
        if (!validHistoryAmount(event.before,true) || !validHistoryAmount(event.after,true)) {
          throw Error("修改后有分类的历史余额超出可录入范围。");
        }
        return true;
      });
      // Never recreate a leg expressly removed using “清空动账记录”.
      for (const id of oldAccounts) remaining.delete(id);
    }

    // New legs use the final balances. Work backwards for transfers between
    // two accounts belonging to the same asset category.
    const balances = new Map();
    const appended = [];
    for (const {id,kind,delta} of [...remaining.values()].reverse()) {
      const {node,item} = list.get(id);
      const category = node.id;
      const after = balances.get(category) ?? active.amounts[category];
      const before = after - delta;
      const event = {category,categoryName:node.name,parents:node.parents,kind,at:entry.at,before,after};
      if (item) Object.assign(event,{item:id,itemName:item.name,itemBefore:item.amount-delta,itemAfter:item.amount});
      event.bookId = entry.id;
      balances.set(category,before);
      appended.unshift(event);
    }
    active.movements.push(...appended);
  }

  // Combine the reversal of an edited entry with its replacement before checking
  // balances. No intermediate state, including a single transfer leg, is saved.
  function applyPost(active,previous,entry,touched) {
    const list = accounts(active);
    const changes = new Map();
    if (legs(entry).some(leg => !validPositionId(leg.id))) throw Error("请选择具体资产作为记账账户。");
    if (entry) entry.id = previous?.id || newBillId();
    for (const leg of legs(previous)) changes.set(leg.id,-leg.delta);
    for (const leg of legs(entry)) changes.set(leg.id,(changes.get(leg.id) || 0) + leg.delta);
    for (const [id,delta] of changes) {
      if (!delta) continue;
      // A legacy category may only be reversed, never used for a new posting.
      const account = list.get(id);
      const node = account?.node || (previous && isCategoryId(id) ? byId[id] : null);
      if (!node) throw Error("原账户已删除，无法调整这笔账的余额。");
      const category = node.id;
      const balance = account ? account.balance : (active.amounts[id] || 0) - positionTotal(id,active.positions);
      if (categoryDraftAmount(category) !== (record().amounts[category] || 0) || pendingMovements.some(event => event.category === category) ||
          (positionsDraft && JSON.stringify(positionsDraft[category] || []) !== JSON.stringify(record().positions[category] || []))) {
        throw Error("「" + node.name + "」有未保存的修改，请先到「资产管理」保存修改。");
      }
      if (!account && delta < 0 && balance + delta < 0) {
        throw Error("「" + node.name + "」的未分配金额不足以撤销旧账，请先核对分类余额。");
      }
      if (account && balance + delta < 0) throw Error("「" + account.name + "」余额不足，当前可用 " + money(balance) + "。");
      if (Math.abs(balance + delta) > maxAmount) throw Error("「" + (account?.name || node.name) + "」余额超出可录入范围。");
      if (account) account.item.amount += delta;
      active.amounts[category] = (active.amounts[category] || 0) + delta;
      touched.add(category);
    }
    for (const id of touched) {
      if (Math.abs(active.amounts[id]) > maxAmount || positionTotal(id,active.positions) > maxAmount) {
        throw Error("「" + byId[id].name + "」金额超出可录入范围。");
      }
    }
    const index = previous ? record().cashbook.entries.indexOf(previous) : active.cashbook.entries.length;
    if (index < 0) throw Error("账单已更新，请重新打开。");
    reviseHistory(active,previous,entry,list);
    billMatch.rememberEdit(active.cashbook,previous,entry);
    if (entry) active.cashbook.entries[index] = entry;
    else active.cashbook.entries.splice(index,1);
  }
  function post(previous,entry) {
    const next = copy(state), touched = new Set();
    applyPost(next[state.mode],previous,entry,touched);
    commitBooks(next,touched);
  }
  function postImport(rows,rules) {
    // Run every leg against one isolated draft. Nothing is saved on a partial failure.
    const next = copy(state), active = next[state.mode], touched = new Set();
    const known = new Set(active.cashbook.entries.flatMap(row => row.source?.members || [row.source?.key]));
    const list = accounts(active);
    const ids = {income:new Set(catalog("income").map(i=>i.id)),expense:new Set(catalog("expense").map(i=>i.id))};
    function snapshot(id) {
      if (!list.has(id)) throw Error("请选择可用的具体资产。");
      return {id,name:list.get(id).path};
    }
    for (const row of [...rows].sort((a,b)=>a.at-b.at)) {
      try {
        const keys = row.source.members || [row.source.key];
        if (keys.some(key=>known.has(key))) throw Error("这笔流水已导入。");
        const {kind,amount,at,categoryId,source} = row;
        if (!Number.isSafeInteger(amount) || amount<=0 || amount>maxAmount) throw Error("请核对金额。");
        if (kind!=="transfer" && !ids[kind]?.has(categoryId)) throw Error("请选择收支分类。");
        const account = snapshot(row.from), to = kind==="transfer" ? snapshot(row.to) : null;
        if (to?.id===account.id) throw Error("转出与转入账户不能相同。");
        const note = [row.party,row.product].filter((s,i,all)=>s && s!=="/" && s!=="-" && all.indexOf(s)===i).join(" · ").slice(0,200);
        applyPost(active,null,{kind,amount,at,account,to,note,source,...(to ? {} : {categoryId})},touched);
        for (const key of keys) known.add(key);
      } catch (error) {
        throw Error("第 " + row.number + " 笔：" + error.message + " 本次未导入任何流水。");
      }
    }
    Object.assign(active.cashbook.rules,rules);
    commitBooks(next,touched);
    if (rows.length) {
      month = local(new Date(Math.max(...rows.map(r=>r.at)))).slice(0,7);
      filterKind = "";
    }
  }
  function commitBooks(next,touched) {
    if (!save(next,true)) throw Error("保存失败，余额未变动。请重试。");
    resetCategoryDrafts(touched);
    pruneAmountEdits(touched);
  }

  const paths = {
    ...bookArt.paths,
    importBill:"M12 3v12m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4",
    check:"M4 12l5 5L20 6", edit:"M14 5l5 5M4 20l5-1L21 7l-4-4L5 15z", tag:"M3 3h9l10 10-9 9L3 12zM8 8h.5",
    水果:"M12 8C1 1 1 22 10 21l2-1 2 1C23 22 23 1 12 8zM12 8q-1-5 5-6",
    饮品:"M4 8h13v6q0 5-5 5H9q-5 0-5-5zM17 9h2a3 3 0 0 1 0 6h-2M8 3v2m5-2v2",
    公交:"M5 19V5q0-2 7-2t7 2v14zM5 12h14M8 15h.5m7 0h.5M7 19v2m10-2v2",
    加油:"M3 21h13M5 21V3h9v18M5 10h9m0 3q3 0 3 3a2 2 0 1 0 4 0V9l-3-4",
    水滴:"M12 2Q4 12 5 16a7.3 7.3 0 0 0 14 0q1-4-7-14zM9 15q0 2 2 2",
    衣物:"M8 3q4 6 8 0l6 4-3 5-2-1v10H7V11l-2 1-3-5z",
    运动:"M2 10v4m3-7v10m14-10v10m3-7v4M5 12h14",
    电影:"M3 9h18v11H3zM3 9L2 5l18-3 1 4zM7 4l3 4m4-5 3 4",
    药品:"M5 11l6-6a5.7 5.7 0 0 1 8 8l-6 6a5.7 5.7 0 1 1-8-8zM8 8l8 8",
    保障:"M4 6l8-4 8 4v6q0 6-8 10-8-4-8-10zM8 12l3 3 5-6",
    银行:"M2 8l10-6 10 6H2zM6 11v6m6-6v6m6-6v6M3 20h18",
    奖杯:"M7 3h10v6a5 5 0 0 1-10 0zM7 5H3q0 7 5 7m9-7h4q0 7-5 7M12 14v6m-4 1h8",
    金币:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 8l3 4 3-4m-6 4h6m-6 3h6m-3-3v5",
    arrow:"M9 5l7 7-7 7", back:"M15 5l-7 7 7 7", plus:"M5 12h14M12 5v14",
    swap:"M3 7h17l-4-4M21 17H4l4 4", close:"M6 6l12 12M18 6L6 18",
    pin:"M15 3l6 6-3 1-4 5v4l-9-9h4l5-4zM9 15l-6 6",
    category:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    wallet:"M3 7h16q2 0 2 2v10H5q-2 0-2-2V7q0-2 2-2l11-2v4M21 11h-6v4h6",
    time:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
    repeat:"M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
    note:"M4 4h16v12l-5 5H4zM14 21v-6h6M8 9h8M8 13h3",
    餐饮:"M3 3v6q3 4 6 0V3M6 3v18M19 21V3q-5 2-5 10h5",
    交通:"M4 10l2-6h12l2 6M3 10h18v8H3zM6 14h1m10 0h1M5 18v2m14-2v2",
    购物:"M5 7h14l2 14H3zM9 10V6a3 3 0 1 1 6 0v4",
    居家:"M2 11L12 3l10 8M5 9v12h5v-7h4v7h5V9",
    娱乐:"M8 17V5l12-2v12M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M20 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    医疗:"M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
    学习:"M12 7Q7 4 2 5v14q5-1 10 2 5-3 10-2V5q-5-1-10 2v14",
    人情:"M12 20L4 12C-2 5 8 0 12 7c4-7 14-2 8 5z",
    旅行:"M3 7h18v13H3zM9 7V4h6v3M7 7v13M17 7v13",
    通讯:"M6 2h12v20H6zM11 18h2",
    宠物:"M7 12v.5m10-.5v.5M4 9V3l5 3h6l5-3v6c5 16-21 16-16 0M11 16h2",
    工资:"M3 7h18v13H3zM8 7V4h8v3M3 12h18M12 11v3",
    奖金:"M3 8h18v4H3zM5 12v9h14v-9M12 21V8c-12 0-5-12 0 0 5-12 12 0 0 0",
    理财收益:"M3 18l7-7 4 4 7-10M14 5h7v7", 兼职:"M4 4h16v12H4zM2 20h20",
    红包:"M5 3h14v18H5zM5 7q7 8 14 0M12 11v3", 报销:"M5 2h14v20l-4-2-3 2-3-2-4 2zM9 8h6M9 13h4",
    退款:"M8 5L3 10l5 5M3 10h11a5 5 0 1 1 0 10h-2"
  };
  function icon(key) {
    return '<svg aria-hidden="true" class="bk-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[key] + '"/></svg>';
  }
  function artBadge(symbol,tint) {
    if (symbol.startsWith("data:")) return '<span class="bk-badge bk-picture"><img alt="" draggable="false" src="' + symbol + '"></span>';
    return '<span class="bk-badge tint-' + tint + '">' + icon(symbol) + '</span>';
  }
  function badge(id,type) {
    const {symbol,tint} = categoryInfo(type,id);
    return artBadge(symbol,tint);
  }

  let updateCoverTone;
  function setCover(id,image) {
    const node = el(id);
    node.classList.toggle("bk-photo",!!image);
    node.style.backgroundImage = image ?
      'linear-gradient(95deg,rgba(8,35,27,.82),rgba(8,35,27,.56) 48%,rgba(8,35,27,.12)),url("' + image + '")' : "";
    node.querySelector(".bk-landscape").style.display = image ? "none" : "";
    if (id === "book-banner") updateCoverTone(image);
  }
  let draftCover, draftSymbol, crop, imageRequest = 0;
  function openCover() {
    pick(el("book-wallpaper"));
    draftCover = record().cashbook.cover;
    setCover("book-sample",draftCover);
    el("book-image-error").textContent = "";
    summary(el("book-sample-stats"),inMonth(thisMonth()));
  }
  function saveBook(patch) {
    // Preserve object identity of the entry currently being edited.
    const cashbook = {...record().cashbook,...patch};
    if (save({...state,[state.mode]:{...record(),cashbook}},true)) return true;
    el("toast").hidden = true;
    return false;
  }
  function bindArt() {
    crop = bookArt.bindCrop(selectSymbol);
    updateCoverTone = bookArt.bindCoverTone(el("book-banner"),el("book-wallpaper"));
    for (const id of ["book-banner","bill-cover","book-sample"]) {
      // Mask fragment identifiers must stay unique even when a page is hidden.
      el(id).insertAdjacentHTML("afterbegin",el("bk-scene").innerHTML.replaceAll("bk-mist",id+"-mist").replaceAll("bk-fade",id+"-fade"));
    }
    el("book-wallpaper").onclick = openCover;
    el("book-reset-cover").onclick = () => {
      imageRequest++;
      draftCover = "";
      setCover("book-sample","");
      el("book-image-error").textContent = "";
      el("book-save-cover").disabled = false;
    };
    el("book-save-cover").onclick = () => {
      if (!saveBook({cover:draftCover})) {
        el("book-image-error").textContent = "保存失败，请检查剩余存储空间。";
        return;
      }
      renderSummary();
      hideDialog("book-overlay");
      notify("账单背景已更新");
    };
    const file = el("book-file");
    el("book-upload-icon").onclick = el("book-upload-cover").onclick = () => {
      file.value = "";
      file.click();
    };
    file.onchange = async () => {
      if (!file.files.length) return;
      const request = ++imageRequest;
      const cover = picking === "cover";
      const error = el(cover ? "book-image-error" : "book-form-error");
      const saveButton = cover ? el("book-save-cover") : el("book-category-editor").querySelector("[type=submit]");
      error.textContent = "正在处理图片…";
      saveButton.disabled = true;
      try {
        const image = await bookArt.readImage(file.files[0]);
        if (request !== imageRequest || el("book-overlay").hidden) return;
        if (cover) {
          draftCover = bookArt.encode(image,true);
          setCover("book-sample",draftCover);
        } else crop.open(image);
        error.textContent = "";
      } catch (err) {
        if (request === imageRequest) error.textContent = err.message;
      } finally {
        if (request === imageRequest) saveButton.disabled = false;
        file.value = "";
      }
    };
  }
  const local = date => new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  const thisMonth = () => local(new Date()).slice(0,7);
  let month, filterKind, origin, previous, kind, category, from, to, picking;
  let dcaEnabled = false, dcaFreq = "weekly", dcaDay = 1, dcaRepeatMode = "forever", dcaRepeatCount = 12;
  let wheelFreq = "weekly", wheelDay = 1;
  let selectedCategories;
  const collapsed = new Set();
  let focusGroup = null;
  const entries = () => record().cashbook.entries;
  const inMonth = key => entries().filter(row => local(new Date(row.at)).slice(0,7) === key);
  function summary(container,rows) {
    let income = 0, expense = 0;
    for (const row of rows) {
      if (row.kind === "income") income += row.amount;
      if (row.kind === "expense") expense += row.amount;
    }
    container.innerHTML = [["总支出",expense],["总收入",income],["结余",income-expense]].map(([label,value]) =>
      '<span>' + label + '<strong>' + (value < 0 ? signedMoney(value) : money(value)) + '</strong></span>').join("");
  }
  function renderSummary() {
    const key = thisMonth();
    setCover("book-banner",record().cashbook.cover);
    setCover("bill-cover",record().cashbook.cover);
    summary(el("book-summary"),inMonth(key));
  }
  function renderBills() {
    const rows = inMonth(month);
    el("bill-month").value = month;
    el("bill-month-label").textContent = month.slice(0,4) + " 年 " + Number(month.slice(5)) + " 月";
    summary(el("bill-summary"),rows);
    el("bill-filters").querySelectorAll("button").forEach(button =>
      button.setAttribute("aria-pressed",button.dataset.filterKind === filterKind));
    const dates = new Map();
    for (const row of rows.reverse().sort((a,b) => b.at-a.at)) {
      if (filterKind && row.kind !== filterKind) continue;
      const key = local(new Date(row.at)).slice(0,10);
      if (!dates.has(key)) dates.set(key,[]);
      dates.get(key).push(row);
    }
    const indexes = new Map(entries().map((row,i) => [row,i]));
    let html = "";
    for (const [day,items] of dates) {
      const date = new Date(day + "T12:00");
      html += '<section class="bk-day"><h3>' + date.getDate() + ' 日　周' + "日一二三四五六"[date.getDay()] + '</h3><div class="card">';
      for (const row of items) {
        const amount = row.to ? money(row.amount) : signedMoney(row.kind === "expense" ? -row.amount : row.amount);
        const path = row.account.name + (row.to ? " → " + row.to.name : "");
        html += '<button class="bk-line" data-bill="' + indexes.get(row) + '">' + badge(row.categoryId,row.kind) +
          '<span><strong>' + escapeHtml(categoryInfo(row.kind,row.categoryId).name) + '</strong><b class="bk-' + row.kind + '">' + amount + '</b>' +
          '<small>' + local(new Date(row.at)).slice(11) + ' · ' + escapeHtml(path) + '</small>' +
          (row.note ? '<small>' + escapeHtml(row.note) + '</small>' : '') + '</span></button>';
      }
      html += '</div></section>';
    }
    el("bill-days").innerHTML = html;
    el("bill-empty").hidden = dates.size > 0;
  }

  function renderForm() {
    const transfer = kind === "transfer";
    el("book-kinds").querySelectorAll("button").forEach(button =>
      button.setAttribute("aria-pressed",button.dataset.kind === kind));
    el("book-category-row").hidden = transfer;
    el("book-category").innerHTML = transfer ? "" : category ?
      badge(category,kind) + escapeHtml(categoryInfo(kind,category).name) : "请选择" + kinds[kind] + "分类";
    el("book-from-label").textContent = transfer ? "转出账户" : "账户";
    el("book-to-row").hidden = !transfer;
    el("book-swap").hidden = !transfer;
    renderDcaControls();
    const list = accounts(record());
    for (const [id,key] of [[from,"from"],[to,"to"]]) {
      const account = list.get(id);
      const field = el("book-" + key);
      field.textContent = !id ? "请选择具体资产" : account ? account.name : "原账户已删除";
      const old = key === "from" ? previous?.account : previous?.to;
      if (account || (!id && isCategoryId(old?.id))) {
        const small = document.createElement("small");
        small.textContent = account ? account.group + " · " + money(account.balance) : "旧账使用了分类「" + old.name + "」，请改选资产项目";
        field.append(small);
      }
    }
    el("book-error").textContent = "";
  }
  function displayDate() {
    const raw = el("book-date").value;
    const [date,time] = raw.split("T");
    const datePill = el("book-date-pill");
    const timePill = el("book-time-pill");
    if (datePill && timePill) {
      if (date && time) {
        const [y,m,d] = date.split("-").map(Number);
        datePill.textContent = y + "年" + m + "月" + d + "日";
        timePill.textContent = time;
      } else {
        datePill.textContent = "选择日期";
        timePill.textContent = "00:00";
      }
    }
  }
  let originScroll = 0;
  function openFor(id) {
    if (isCategoryId(id) && byId[id]) {
      openEntry(null,false,null,id);
      pick(el("book-page").querySelector('[data-pick="from"]'));
      return;
    }
    if (!accounts(record()).has(id)) return notify("请先保存新增的资产项目");
    openEntry(null,false,id);
  }
  function lastUsedDefaults(rec) {
    const list = accounts(rec);
    const saved = rec.cashbook.last || {};
    let lastFrom = saved.from && list.has(saved.from) ? saved.from : null;
    let lastTo = saved.to && list.has(saved.to) ? saved.to : null;
    const cats = {
      expense:saved.categories?.expense && validCategoryId("expense",saved.categories.expense,rec.cashbook.categories) ? saved.categories.expense : null,
      income:saved.categories?.income && validCategoryId("income",saved.categories.income,rec.cashbook.categories) ? saved.categories.income : null
    };
    const rows = rec.cashbook.entries || [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (!lastFrom && row.account?.id && list.has(row.account.id)) lastFrom = row.account.id;
      if (!lastTo && row.to?.id && list.has(row.to.id)) lastTo = row.to.id;
      if (row.kind === "expense" && !cats.expense && validCategoryId("expense",row.categoryId,rec.cashbook.categories)) cats.expense = row.categoryId;
      if (row.kind === "income" && !cats.income && validCategoryId("income",row.categoryId,rec.cashbook.categories)) cats.income = row.categoryId;
      if (lastFrom && lastTo && cats.expense && cats.income) break;
    }
    return {from:lastFrom,to:lastTo,categories:cats};
  }
  function openEntry(row = null,again = false,preset = null,group = null) {
    el("toast").hidden = true;
    if (page !== "book") { origin = page; originScroll = window.scrollY; }
    previous = row;
    if (!again) {
      kind = row?.kind || "expense";
      const defaults = row ? null : lastUsedDefaults(record());
      from = validPositionId(row?.account.id) ? row.account.id : (preset || defaults?.from || null);
      selectedCategories = row ? {} : {...(defaults?.categories || {})};
      category = row?.categoryId || (kind === "transfer" ? null : (selectedCategories[kind] || null));
      const defaultTo = defaults?.to && defaults.to !== from ? defaults.to : null;
      to = validPositionId(row?.to?.id) ? row.to.id : defaultTo;
      focusGroup = group;
      collapsed.clear();
      dcaEnabled = false;
      dcaFreq = "weekly";
      dcaDay = 1;
      dcaRepeatMode = "forever";
      dcaRepeatCount = 12;
    }
    el("book-title").textContent = row ? "修改账单" : "记一笔";
    el("book-delete").hidden = !row;
    el("book-again").hidden = !!row;
    el("book-amount").value = row ? (row.amount / 100).toFixed(2) : "";
    const now = local(new Date());
    el("book-date").value = row ? local(new Date(row.at)) :
      origin === "bills" && month !== thisMonth() ? month + "-01T" + now.slice(11) : now;
    displayDate();
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = row?.note || "";
    renderForm();
    showPage("book");
    if (!row && !group) el("book-amount").focus({preventScroll:true});
  }
  function leaveEntry() {
    showPage(origin);
    if (origin === "bills") renderBills();
    if (origin === "history") renderMovementHistory();
    previous = null;
    window.scrollTo(0,originScroll);
  }
  function submit(action) {
    try {
      if (action === "delete") {
        post(previous,null);
        hideDialog("book-overlay");
        leaveEntry();
        notify("账单已删除，余额已还原");
        return;
      }
      const amount = parseFixed(el("book-amount").value,maxAmount,true);
      if (!amount) throw Error("请输入大于零的金额，最多两位小数。");
      if (kind !== "transfer" && !category) throw Error("请选择" + kinds[kind] + "分类。");
      const input = el("book-date").value;
      const at = previous && input === local(new Date(previous.at)) ? previous.at : new Date(input).getTime();
      if (!Number.isFinite(at) || at < 0 || at >= 253402214400000 || local(new Date(at)) !== input) throw Error("请选择有效的记账时间。");
      const list = accounts(record());
      function snapshot(id,old) {
        if (!validPositionId(id)) throw Error(kind === "transfer" ? "请为转出和转入账户分别选择具体资产。" : "请选择具体资产作为记账账户。");
        if (old && old.id === id) return old;
        if (!list.has(id)) throw Error("请选择" + (kind === "transfer" ? "转出和转入" : "") + "账户。");
        return {id,name:list.get(id).path};
      }
      const account = snapshot(from,previous?.account);
      const target = kind === "transfer" ? snapshot(to,previous?.to) : null;
      if (target?.id === account.id) throw Error("转入和转出账户不能相同。");
      const useDca = kind === "transfer" && !previous && dcaEnabled;
      let totalCount = null;
      if (useDca && dcaRepeatMode === "custom") {
        const rawCount = Number(el("book-repeat-count").value.trim());
        if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 9999) {
          throw Error("请输入 1～9999 之间的整数作为重复次数。");
        }
        dcaRepeatCount = rawCount;
        totalCount = rawCount;
      }
      const userNote = el("book-note").value.trim();
      const row = {kind,amount,at,...(target ? {} : {categoryId:category}),account,to:target,note:userNote};
      post(previous,row);
      const bookPatch = {};
      if (!previous) {
        const prevLast = record().cashbook.last || {};
        const prevCats = prevLast.categories || {};
        bookPatch.last = {
          from:account.id,
          to:target ? target.id : (prevLast.to || null),
          categories:{
            expense:kind === "expense" ? category : (prevCats.expense || null),
            income:kind === "income" ? category : (prevCats.income || null)
          }
        };
      }
      if (useDca) {
        const plan = {
          id:newPlanId(),amount,account,to:target,note:userNote,
          freq:dcaFreq,day:clampDcaDay(dcaFreq,dcaDay),
          repeatMode:dcaRepeatMode,totalCount,doneCount:1,
          startAt:at,nextAt:nextDcaTime(at,dcaFreq,dcaDay),
          active:totalCount === null || totalCount > 1
        };
        bookPatch.plans = [...(record().cashbook.plans || []),plan];
      }
      if (Object.keys(bookPatch).length) saveBook(bookPatch);
      if (origin === "bills") {
        month = input.slice(0,7);
        filterKind = "";
      }
      if (action === "again") openEntry(null,true);
      else leaveEntry();
      if (useDca) {
        const repeatText = dcaRepeatMode === "forever" ? "永久" : "共 " + totalCount + " 次";
        notify("已开启定投（" + dcaCycleLabel(dcaFreq,dcaDay) + " · " + repeatText + "），首笔 " + money(amount) + " 已记账");
      } else {
        notify("已记录" + kinds[kind] + " " + money(amount));
      }
    } catch (error) {
      el(action === "delete" ? "book-delete-error" : "book-error").textContent = error.message;
    }
  }

  function renderAccounts() {
    const list = accounts(record());
    const selected = picking === "from" ? from : to;
    const pins = record().cashbook.pins.filter(id => list.has(id));
    const counts = new Map();
    for (const {node} of list.values()) {
      for (const id of [node.id,...node.parents]) counts.set(id,(counts.get(id) || 0) + 1);
    }

    function row(id,depth,shortcut = false) {
      const {node,name,group,balance} = list.get(id);
      const pinned = pins.includes(id);
      return '<div class="bk-account" style="--level:' + depth + '">' +
        '<button data-account="' + id + '" aria-pressed="' + (selected === id) + '">' +
        '<span class="bk-wallet" style="color:' + node.color + '">' + icon("wallet") + '</span>' +
        '<span>' + escapeHtml(name) + '<small>' + money(balance) +
        (shortcut ? " · " + escapeHtml(group) : "") + '</small></span></button>' +
        '<button data-pin="' + id + '" aria-label="' + (pinned ? "取消置顶" : "置顶") + escapeHtml(name) +
        '" aria-pressed="' + pinned + '">' + icon("pin") + '</button></div>';
    }

    function tree(node) {
      const depth = node.parents.length;
      const count = counts.get(node.id) || 0;
      if (!count && node.id !== focusGroup && !byId[focusGroup]?.parents.includes(node.id)) return "";
      const open = !collapsed.has(node.id);
      let html = '<button class="bk-group" style="--level:' + depth + '" data-expand="' + node.id +
        '" aria-expanded="' + open + '"><span>' + escapeHtml(node.name) + '</span><small>' + count +
        ' 项</small>' + icon("arrow") + '</button>';
      if (open) {
        if (!count && node.id === focusGroup) html += '<p class="bk-no-match">该分类下还没有具体资产</p>';
        for (const item of activePositions(node.id,record().positions)) html += row(item.id,depth);
        for (const child of node.children || []) html += tree(child);
      }
      return html;
    }

    const scopedNode = picking === "from" && focusGroup && byId[focusGroup] ? byId[focusGroup] : null;
    el("book-hint").hidden = !list.size;
    el("book-options").innerHTML = scopedNode ?
      tree(scopedNode) :
      list.size ?
        (pins.length ? '<h3>常用账户</h3>' + pins.map(id => row(id,0,true)).join("") : "") +
          portfolio.map(tree).join("") :
        '<div class="bk-empty">' + icon("wallet") + '<p>还没有可用的资产账户</p>请先在「资产管理」里新增具体资产。</div>';
  }
  function togglePin(id) {
    if (!accounts(record()).has(id)) return;
    // Keep the entry being edited and its list in sync when pinning mid-edit.
    const pins = [...record().cashbook.pins];
    const next = {...state,[state.mode]:{...record(),cashbook:{...record().cashbook,pins}}};
    const index = pins.indexOf(id);
    if (index < 0) pins.unshift(id);
    else pins.splice(index,1);
    if (!save(next,true)) return notify("置顶设置保存失败，请重试");
    renderAccounts();
    if (index < 0) el("book-options").scrollTop = 0;
    notify(index < 0 ? "已置顶到常用账户" : "已取消置顶");
  }
  let editingCategories = false;
  function renderCategories() {
    const options = el("book-options");
    const term = normalizeName(el("book-search").value).toLowerCase();
    const folders = foldersFor(kind);
    const sections = new Map([...folders.keys()].map(id => [id,[]]));
    const recent = new Set();
    if (!term && !editingCategories) {
      for (let i = entries().length-1; i >= 0 && recent.size < 5; i--) {
        const row = entries()[i];
        if (row.kind === kind) recent.add(row.categoryId);
      }
    }
    for (const item of catalog()) {
      if ((folders.get(item.group) + item.name).toLowerCase().includes(term)) sections.get(item.group).push(item);
    }
    el("book-picker-title").textContent = (editingCategories ? "编辑" : "选择") + kinds[kind] + "分类";
    const editButton = el("book-edit-categories");
    editButton.innerHTML = icon(editingCategories ? "check" : "edit");
    editButton.title = editingCategories ? "完成编辑" : "编辑分类";
    editButton.setAttribute("aria-label",editButton.title);
    editButton.setAttribute("aria-pressed",String(editingCategories));
    el("book-group-tip").textContent = editingCategories ? "拖动图标更换一级分类" : "点铅笔移动分类或换图标";
    options.classList.toggle("bk-renaming",editingCategories);
    function grid(items) {
      return '<div class="bk-categories">' + items.map(item =>
        '<button type="button" data-category-choice="' + item.id + '" aria-pressed="' + (category === item.id) + '">' +
        badge(item.id,kind) + '<span>' + escapeHtml(item.name) + '</span>' + (editingCategories ? icon("edit") : "") +
        '</button>').join("") + '</div>';
    }
    let html = recent.size ? '<div class="bk-section"><h3>最近使用</h3>' + grid([...recent].map(id => categoryInfo(kind,id))) + '</div>' : "";
    for (const [id,items] of sections) {
      const title = folders.get(id);
      if (!items.length && (!editingCategories || term && !title.toLowerCase().includes(term))) continue;
      html += '<section class="bk-section" data-folder="' + id + '"><h3>' +
        (editingCategories ? '<button class="bk-edit-group" data-edit-group="' + id + '">' + escapeHtml(title) + icon("edit") + '</button>' +
          '<button class="bk-add-here" data-add-here="' + id + '" aria-label="在' + escapeHtml(title) + '下新增分类">' + icon("plus") + '</button>' : escapeHtml(title)) +
        '</h3>' + (items.length ? grid(items) : '<div class="bk-drop-empty">将分类图标拖到这里</div>') + '</section>';
    }
    options.innerHTML = html || '<p class="bk-no-match">未找到匹配的分类</p>';
  }
  function categoryList() {
    imageRequest++;
    el("book-category-editor").hidden = true;
    el("book-category-tools").hidden = false;
    el("book-group-tools").hidden = false;
    el("book-options").hidden = false;
    el("book-form-error").textContent = "";
    renderCategories();
  }
  function selectSymbol(symbol) {
    draftSymbol = symbol;
    const id = el("book-category-editor").dataset.id;
    el("book-icon-current").innerHTML = artBadge(symbol,symbolTint(kind,id,symbol));
    el("book-icon-list").querySelectorAll("button").forEach(btn =>
      btn.setAttribute("aria-pressed",String(btn.dataset.symbol === symbol)));
  }
  function renderLibrary() {
    const filter = el("book-icon-filter").value;
    const term = normalizeName(el("book-icon-search").value);
    const id = el("book-category-editor").dataset.id;
    const folder = baseFolders[kind].get(el("book-parent").value);
    const first = ["学习成长","医疗健康"].includes(folder) ? "教育医疗" : folder;
    // Surface the matching group first without hiding other choices or changing
    // the classification of an entry when its icon is changed.
    const groups = [...bookArt.libraries[kind]].sort((a,b) => (b.group === first) - (a.group === first));
    let html = "";
    for (const {group,items} of groups) {
      if (filter && group !== filter) continue;
      const choices = items.filter(item => item.name.includes(term));
      if (!choices.length) continue;
      if (!filter) html += '<h3>' + group + '</h3>';
      html += choices.map(item =>
        '<button type="button" data-symbol="' + item.key + '" aria-pressed="' + (item.key === draftSymbol) + '">' +
        artBadge(item.key,symbolTint(kind,id,item.key)) + escapeHtml(item.name) + '</button>').join("");
    }
    el("book-icon-list").innerHTML = html || '<p class="bk-no-match">没有匹配的图标，可自行上传</p>';
  }
  function editCategory(id,folder = false,parent = "custom") {
    el("toast").hidden = true;
    const field = el("book-category-name");
    const form = el("book-category-editor");
    const folders = foldersFor(kind);
    const item = id && !folder ? categoryInfo(kind,id) : null;
    el("book-category-tools").hidden = el("book-group-tools").hidden = el("book-options").hidden = true;
    form.hidden = false;
    form.dataset.id = id;
    form.dataset.type = folder ? "folder" : "item";
    form.querySelector("[type=submit]").disabled = false;
    el("book-picker-title").textContent = (id ? "修改" : "新增") + kinds[kind] + (folder ? "一级分类" : "分类");
    el("book-name-label").textContent = folder ? "一级分类名称" : "分类名称";
    el("book-item-fields").hidden = folder;
    field.value = folder ? folders.get(id) || "" : item?.name || "";
    if (!folder) {
      el("book-parent").innerHTML = [...folders].map(([key,name]) =>
        '<option value="' + key + '">' + escapeHtml(name) + '</option>').join("");
      el("book-parent").value = item?.group || parent;
      el("book-icon-filter").innerHTML = '<option value="">全部' + kinds[kind] + '图标</option>' +
        bookArt.libraries[kind].map(({group}) => '<option>' + group + '</option>').join("");
      el("book-icon-search").value = "";
      selectSymbol(item?.symbol || (kind === "income" ? "收款" : "tag"));
      renderLibrary();
    }
    form.querySelector(".bk-editor-body").scrollTop = 0;
    if (!id) field.focus();
    else el("book-picker-title").focus();
  }
  function saveLayout(patch,categories = record().cashbook.categories) {
    const layout = record().cashbook.layout;
    return saveBook({categories,layout:{...layout,[kind]:{...layout[kind],...patch}}});
  }
  function saveCategory(event) {
    event.preventDefault();
    const {id,type} = event.currentTarget.dataset;
    const folder = type === "folder";
    const name = normalizeName(el("book-category-name").value);
    const error = el("book-form-error");
    if (!name || name.length > 24) {
      error.textContent = "请填写 1 至 24 个字符的名称。";
      return;
    }
    const names = folder ? [...foldersFor(kind)] : catalog().map(item => [item.id,item.name]);
    if (names.some(([key,other]) => key !== id && other.toLowerCase() === name.toLowerCase()) || folder && name === "最近使用") {
      error.textContent = "名称已使用，请换个名称。";
      return;
    }
    const key = id || (folder ? "group-" : "flow-") + Array.from(crypto.getRandomValues(new Uint8Array(8)),
      value => value.toString(16).padStart(2,"0")).join("");
    const book = record().cashbook;
    const {folders,parents,symbols} = book.layout[kind];
    const saved = folder ? saveLayout({folders:{...folders,[key]:name}}) :
      saveLayout({parents:{...parents,[key]:el("book-parent").value},symbols:{...symbols,[key]:draftSymbol}},
        {...book.categories,[kind]:{...book.categories[kind],[key]:name}});
    if (!saved) {
      error.textContent = "保存失败，请检查剩余存储空间后重试。";
      return;
    }
    if (!id && !folder) {
      category = key;
      hideDialog("book-overlay");
    } else {
      if (folder) editingCategories = true;
      el("book-search").value = "";
      categoryList();
      el("book-options").querySelector('[' + (folder ? 'data-edit-group' : 'data-category-choice') + '="' + key + '"]').focus();
    }
    renderForm();
  }

  // Only the badge owns touch dragging. Captions and gaps retain native scrolling.
  function bindCategoryDrag(options) {
    let drag, frame, suppress = false;
    function update() {
      const {x,y,ghost} = drag;
      ghost.style.left = x + "px";
      ghost.style.top = y + "px";
      const section = document.elementFromPoint(x,y)?.closest("[data-folder]");
      const target = section && section.dataset.folder !== drag.source ? section : null;
      if (drag.target !== target) {
        drag.target?.classList.remove("bk-target");
        target?.classList.add("bk-target");
        drag.target = target;
      }
    }
    function scroll() {
      const {top,bottom} = options.getBoundingClientRect();
      const edge = Math.min(56,(bottom-top)/4);
      const dy = drag.y - Math.max(top+edge,Math.min(bottom-edge,drag.y));
      if (dy) {
        options.scrollTop += Math.sign(dy) * Math.min(15,Math.ceil(Math.abs(dy)/4));
        update();
      }
      frame = requestAnimationFrame(scroll);
    }
    function finish(event) {
      if (!drag || event.pointerId != null && drag.pointer !== event.pointerId) return;
      const {button,ghost,target,id} = drag;
      drag = null;
      if (!ghost) return;
      cancelAnimationFrame(frame);
      button.classList.remove("bk-grabbed");
      ghost.remove();
      target?.classList.remove("bk-target");
      suppress = true;
      if (event.type !== "pointerup" || !target || !editingCategories || el("book-overlay").hidden) return;
      const group = target.dataset.folder;
      const parents = {...record().cashbook.layout[kind].parents,[id]:group};
      if (!saveLayout({parents})) return notify("移动失败，请检查存储空间。");
      el("book-search").value = "";
      renderCategories();
      options.querySelector('[data-category-choice="' + id + '"]').scrollIntoView({block:"nearest"});
      notify("已移至「" + foldersFor(kind).get(group) + "」");
    }
    options.addEventListener("pointerdown",event => {
      suppress = false;
      if (!editingCategories || !event.isPrimary || event.button || drag) return;
      const button = event.target.closest("[data-category-choice]");
      if (!button || event.pointerType === "touch" && !event.target.closest(".bk-badge")) return;
      drag = {button,id:button.dataset.categoryChoice,source:button.closest("[data-folder]").dataset.folder,
        pointer:event.pointerId,x:event.clientX,y:event.clientY};
      button.setPointerCapture(event.pointerId);
    });
    options.addEventListener("pointermove",event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      if (!drag.ghost) {
        if (Math.hypot(drag.x-event.clientX,drag.y-event.clientY) < 7) return;
        drag.ghost = drag.button.querySelector(".bk-badge").cloneNode(true);
        drag.ghost.classList.add("bk-floating");
        document.body.append(drag.ghost);
        drag.button.classList.add("bk-grabbed");
        frame = requestAnimationFrame(scroll);
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      update();
    });
    for (const type of ["pointerup","pointercancel","lostpointercapture","blur"]) window.addEventListener(type,finish);
    window.addEventListener("keydown",event => {
      if (drag && event.key === "Escape") {
        event.stopPropagation();
        finish(event);
      }
    },true);
    options.addEventListener("click",event => {
      if (suppress && event.detail) event.stopImmediatePropagation();
      suppress = false;
    },true);
    options.addEventListener("contextmenu",event => {
      if (event.target.closest(".bk-badge")) event.preventDefault();
    });
  }
  function pick(button) {
    el("toast").hidden = true;
    imageRequest++;
    picking = button.dataset.pick;
    el("book-group-tools").hidden = true;
    el("book-backdrop-editor").hidden = picking !== "cover";
    editingCategories = false;
    el("book-category-tools").hidden = true;
    el("book-category-editor").hidden = true;
    el("book-options").hidden = false;
    el("book-options").classList.remove("bk-renaming");
    const options = el("book-options");
    const account = picking === "from" || picking === "to";
    let scrollTarget;
    const scopedNode = picking === "from" && focusGroup && byId[focusGroup] ? byId[focusGroup] : null;
    el("book-picker-title").textContent = scopedNode ? "选择「" + scopedNode.name + "」下的资产" :
      account ? "选择" + (kind !== "transfer" ? "" : picking === "from" ? "转出" : "转入") +
      "账户" : picking === "delete" ? "删除这笔账？" : "选择" + kinds[kind] + "分类";
    el("book-hint").hidden = !account;
    if (picking === "cover") {
      options.hidden = true;
      el("book-picker-title").textContent = "账单背景";
      el("book-save-cover").disabled = false;
    } else if (account) {
      const id = picking === "from" ? from : to;
      const node = scopedNode || accounts(record()).get(id)?.node;
      if (node) {
        for (const group of [node.id,...node.parents]) collapsed.delete(group);
        if (scopedNode) {
          for (const child of flatten([scopedNode])) collapsed.delete(child.id);
        }
      }
      renderAccounts();
      if (node) scrollTarget = options.querySelector(scopedNode ? '[data-expand="' + scopedNode.id + '"]' : (id ? '[data-account="' + id + '"]' : '[data-expand="' + node.id + '"]'));
    } else if (picking === "category") {
      el("book-search").value = "";
      categoryList();
    } else {
      options.innerHTML = '<p>将同时撤销这笔' + kinds[previous.kind] + '对账户余额的影响。</p>' +
        '<p role="alert" id="book-delete-error"></p><div class="bk-actions"><button class="secondary" data-cancel>取消</button>' +
        '<button class="danger" data-confirm>确认删除</button></div>';
    }
    showDialog("book-overlay",button,"book-picker-title");
    options.scrollTop = 0;
    if (scrollTarget) {
      const offset = scrollTarget.getBoundingClientRect().top - options.getBoundingClientRect().top;
      options.scrollTop = Math.max(0,offset - (scrollTarget.hasAttribute("data-account") ? 42 : 0));
    }
  }
  function bindOptions() {
    let press, blocked = false;
    function cancelPress() {
      clearTimeout(press?.timer);
      press = null;
    }
    const options = el("book-options");
    bindCategoryDrag(options);
    options.addEventListener("contextmenu",event => {
      if (event.target.closest("[data-account]")) event.preventDefault();
    });
    options.addEventListener("pointerdown",event => {
      cancelPress();
      blocked = false;
      const button = event.target.closest("[data-account]");
      if (!button || event.button !== 0 || !event.isPrimary) return;
      press = {x:event.clientX,y:event.clientY,timer:setTimeout(() => {
        blocked = true;
        togglePin(button.dataset.account);
        press = null;
      },520)};
    });
    window.addEventListener("pointermove",event => {
      if (press && Math.hypot(press.x-event.clientX,press.y-event.clientY) > 9) cancelPress();
    });
    for (const type of ["pointerup","pointercancel","blur"]) window.addEventListener(type,cancelPress);
    options.addEventListener("click",event => {
      if (blocked && event.detail) return;
      const button = event.target.closest("button");
      if (!button) return;
      const {expand,pin,account,categoryChoice,confirm,cancel} = button.dataset;
      if (expand) {
        if (collapsed.has(expand)) collapsed.delete(expand);
        else collapsed.add(expand);
        renderAccounts();
        options.querySelector('[data-expand="' + expand + '"]').focus({preventScroll:true});
        return;
      }
      if (pin) return togglePin(pin);
      if (confirm !== undefined) return submit("delete");
      if (cancel !== undefined) return back();
      if (account && !accounts(record()).has(account)) return;
      if (account && picking === "from") { from = account; focusGroup = null; }
      if (account && picking === "to") to = account;
      if (button.dataset.addHere) return editCategory("",false,button.dataset.addHere);
      if (button.dataset.editGroup) return editCategory(button.dataset.editGroup,true);
      if (categoryChoice && editingCategories) return editCategory(categoryChoice);
      if (categoryChoice) category = categoryChoice;
      hideDialog("book-overlay");
      renderForm();
    });
    el("book-overlay").addEventListener("click",event => {
      if (event.target === el("book-overlay") || event.target.closest("#book-close")) {
        if (!el("book-crop").hidden) crop.cancel();
        else { focusGroup = null; hideDialog("book-overlay"); }
      }
    });
    el("book-overlay").addEventListener("keydown",event => {
      if (event.key !== "Tab") return;
      const buttons = [...el("book-overlay").querySelectorAll("button,input,select")].filter(item => item.getClientRects().length);
      const first = buttons[0], last = buttons[buttons.length-1];
      if (event.shiftKey ? [first,el("book-picker-title")].includes(event.target) : event.target === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
  }
  function back() {
    if (page === "billImport") return billImport.back();
    if (inlinePickerMode) { setInlinePicker(""); return; }
    if (!el("dca-cycle-overlay").hidden) return closeCyclePicker();
    if (!el("book-overlay").hidden) {
      if (!el("book-crop").hidden) crop.cancel();
      else if (!el("book-category-editor").hidden) categoryList();
      else if (editingCategories) {
        editingCategories = false;
        renderCategories();
      } else { focusGroup = null; hideDialog("book-overlay"); }
    }
    else if (page === "book") leaveEntry();
    else if (page === "bills") showPage("dashboard");
    else return false;
    return true;
  }
  function bind() {
    el("book-date").oninput = displayDate;
    el("book-icon-filter").onchange = el("book-icon-search").oninput = renderLibrary;
    el("book-parent").onchange = () => {
      el("book-icon-filter").value = el("book-icon-search").value = "";
      renderLibrary();
    };
    el("book-icon-list").onclick = event => {
      const btn = event.target.closest("[data-symbol]");
      if (!btn) return;
      imageRequest++;
      el("book-category-editor").querySelector("[type=submit]").disabled = false;
      el("book-form-error").textContent = "";
      selectSymbol(btn.dataset.symbol);
    };
    el("book-add-group").onclick = () => editCategory("",true);
    el("book-search").oninput = renderCategories;
    el("book-add-category").onclick = () => editCategory("");
    el("book-edit-categories").onclick = () => {
      editingCategories = !editingCategories;
      renderCategories();
    };
    el("book-category-editor").onsubmit = saveCategory;
    el("book-category-cancel").onclick = categoryList;
    document.querySelectorAll("[data-bk-icon]").forEach(node => node.innerHTML = icon(node.dataset.bkIcon));
    bindArt();
    billImport.bind({accounts,catalog,foldersFor,postImport,renderBills,local});
    document.querySelectorAll("[data-book-open]").forEach(button => button.onclick = () => openEntry());
    document.querySelectorAll("[data-book-back]").forEach(button => button.onclick = back);
    document.querySelectorAll("#book-page [data-pick]").forEach(button => button.onclick = () => pick(button));
    el("book-swap").onclick = () => { [from,to] = [to,from]; renderForm(); };
    el("book-kinds").onclick = event => {
      const next = event.target.closest("button")?.dataset.kind;
      if (next && next !== kind) {
        if (kind !== "transfer") selectedCategories[kind] = category;
        kind = next;
        category = selectedCategories[kind] || null;
        renderForm();
      }
    };
    el("book-form").onsubmit = event => {
      event.preventDefault();
      submit(event.submitter?.id === "book-again" ? "again" : "save");
    };
    el("book-banner").onclick = () => {
      el("toast").hidden = true;
      month = thisMonth();
      filterKind = "";
      showPage("bills");
      renderBills();
    };
    el("bill-month").onchange = event => {
      const value = event.target.value;
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "1970-01") month = value;
      renderBills();
    };
    document.querySelectorAll("[data-month-step]").forEach(button => button.onclick = () => {
      const date = new Date(month + "-01T12:00");
      date.setMonth(date.getMonth() + Number(button.dataset.monthStep));
      if (date.getFullYear() < 1970 || date.getFullYear() > 9999) return;
      month = local(date).slice(0,7);
      renderBills();
    });
    el("bill-filters").onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
      filterKind = button.dataset.filterKind;
      renderBills();
    };
    el("bill-days").onclick = event => {
      const button = event.target.closest("[data-bill]");
      if (button) openEntry(entries()[button.dataset.bill]);
    };
    bindOptions();
    bindDcaControls();
    bindDateTimePicker();
    runDuePlans();
    document.addEventListener("visibilitychange",() => {
      if (!document.hidden) {
        runDuePlans();
        if (page === "dashboard") renderSummary();
      }
    });
  }
  function renderDcaControls() {
    const showSwitch = kind === "transfer" && !previous;
    const bar = el("book-dca-bar");
    const toggle = el("book-dca-toggle");
    const cycleRow = el("book-cycle-row");
    if (!bar || !toggle || !cycleRow) return;
    bar.hidden = !showSwitch;
    toggle.setAttribute("aria-checked",String(Boolean(showSwitch && dcaEnabled)));
    cycleRow.hidden = !(showSwitch && dcaEnabled);
    el("book-cycle-label").textContent = dcaCycleLabel(dcaFreq,dcaDay);
    el("book-repeat-mode").value = dcaRepeatMode;
    const selectWrap = el("book-repeat-select-wrap");
    if (selectWrap) selectWrap.hidden = dcaRepeatMode === "custom";
    el("book-repeat-custom-wrap").hidden = dcaRepeatMode !== "custom";
    el("book-repeat-count").value = String(dcaRepeatCount);
  }
  const WHEEL_ITEM_H = 36;
  function createIosWheel(container,onIndexChange,opts = {}) {
    const loop = Boolean(opts.loop);
    let items = [];
    let pos = 0;
    let velocity = 0;
    let rafId = 0;
    let lastTime = 0;
    let snapping = false;
    let targetPos = 0;
    let currentIdx = 0;
    let outerSlots = [];
    let lensSlots = [];

    const wrapIdx = slot => {
      const n = items.length;
      return n ? ((slot % n) + n) % n : 0;
    };
    const clampIdx = idx => Math.max(0,Math.min(Math.max(0,items.length - 1),idx));
    const maxPos = () => Math.max(0,(items.length - 1) * WHEEL_ITEM_H);

    function emitIndex(slot) {
      const idx = loop ? wrapIdx(slot) : clampIdx(slot);
      if (idx !== currentIdx) {
        currentIdx = idx;
        if (onIndexChange) onIndexChange(idx);
      }
    }

    function renderFrame() {
      const count = items.length;
      if (!count || !outerSlots.length) return;
      const H = container.clientHeight || 180;
      const mid = (H - WHEEL_ITEM_H) / 2;
      const centerFloat = pos / WHEEL_ITEM_H;
      const centerSlot = Math.round(centerFloat);
      // 9-slot outer 3D barrel pool (-4..+4)
      for (let k = 0; k < 9; k++) {
        const node = outerSlots[k];
        const s = centerSlot + (k - 4);
        if (!loop && (s < 0 || s >= count)) {
          if (node.style.opacity !== "0") node.style.opacity = "0";
          continue;
        }
        const label = String(items[loop ? wrapIdx(s) : s].label);
        if (node.textContent !== label) node.textContent = label;
        const delta = s - centerFloat;
        const abs = Math.abs(delta);
        const y = mid + delta * WHEEL_ITEM_H * 0.92;
        const angle = -delta * 20;
        const scale = Math.max(0.76,1 - abs * 0.08);
        const opacity = Math.max(0,1 - abs * 0.25);
        node.style.opacity = opacity.toFixed(3);
        node.style.transform = "translate3d(0," + y.toFixed(2) + "px,0) rotateX(" + angle.toFixed(1) + "deg) scale(" + scale.toFixed(3) + ")";
      }
      // 3-slot inner magnified lens pool (-1, 0, +1)
      for (let k = 0; k < 3; k++) {
        const node = lensSlots[k];
        const s = centerSlot + (k - 1);
        if (!loop && (s < 0 || s >= count)) {
          if (node.style.opacity !== "0") node.style.opacity = "0";
          continue;
        }
        const label = String(items[loop ? wrapIdx(s) : s].label);
        if (node.textContent !== label) node.textContent = label;
        const y = (s - centerFloat) * WHEEL_ITEM_H;
        if (node.style.opacity !== "1") node.style.opacity = "1";
        node.style.transform = "translate3d(0," + y.toFixed(2) + "px,0)";
      }
      emitIndex(centerSlot);
    }

    function stopAnim() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      snapping = false;
      velocity = 0;
    }

    function animateToSlot(slot) {
      if (!items.length) return;
      const targetSlot = loop ? slot : clampIdx(slot);
      stopAnim();
      snapping = true;
      targetPos = targetSlot * WHEEL_ITEM_H;
      lastTime = performance.now();
      rafId = requestAnimationFrame(step);
    }

    function step(now) {
      const dt = Math.min(34,Math.max(4,now - lastTime));
      lastTime = now;
      const max = maxPos();
      if (snapping) {
        const diff = targetPos - pos;
        if (Math.abs(diff) < 0.2) {
          pos = targetPos;
          if (loop && items.length) {
            const period = items.length * WHEEL_ITEM_H;
            pos = ((pos % period) + period) % period;
          }
          renderFrame();
          rafId = 0;
          snapping = false;
          return;
        }
        pos += diff * (1 - Math.exp(-dt * 0.018));
        renderFrame();
        rafId = requestAnimationFrame(step);
        return;
      }
      // Inertia + friction phase
      pos += velocity * dt;
      if (!loop && (pos < 0 || pos > max)) {
        targetPos = pos < 0 ? 0 : max;
        snapping = true;
        velocity = 0;
        renderFrame();
        rafId = requestAnimationFrame(step);
        return;
      }
      velocity *= Math.pow(0.935,dt / 16.67);
      renderFrame();
      if (Math.abs(velocity) < 0.075) {
        snapping = true;
        const nearestSlot = Math.round(pos / WHEEL_ITEM_H);
        targetPos = (loop ? nearestSlot : clampIdx(nearestSlot)) * WHEEL_ITEM_H;
        velocity = 0;
      }
      rafId = requestAnimationFrame(step);
    }

    let dragging = false, startY = 0, startPos = 0, moved = false, samples = [];
    container.addEventListener("pointerdown",event => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!items.length) return;
      stopAnim();
      dragging = true;
      moved = false;
      startY = event.clientY;
      startPos = pos;
      samples = [{y:event.clientY,t:performance.now()}];
      try { container.setPointerCapture(event.pointerId); } catch {}
    });
    container.addEventListener("pointermove",event => {
      if (!dragging) return;
      const dy = event.clientY - startY;
      if (Math.abs(dy) > 3) moved = true;
      let raw = startPos - dy;
      if (!loop) {
        const max = maxPos();
        if (raw < 0) raw = raw * 0.32;
        else if (raw > max) raw = max + (raw - max) * 0.32;
      }
      pos = raw;
      const now = performance.now();
      samples.push({y:event.clientY,t:now});
      while (samples.length > 6 || (samples.length > 2 && now - samples[0].t > 95)) samples.shift();
      renderFrame();
    });
    const finishDrag = event => {
      if (!dragging) return;
      dragging = false;
      try { container.releasePointerCapture(event.pointerId); } catch {}
      if (!moved) {
        const rect = container.getBoundingClientRect();
        const relY = event.clientY - rect.top - rect.height / 2;
        const deltaIdx = Math.round(relY / WHEEL_ITEM_H);
        animateToSlot(Math.round(pos / WHEEL_ITEM_H) + deltaIdx);
        return;
      }
      if (!loop) {
        const max = maxPos();
        if (pos < 0 || pos > max) {
          animateToSlot(pos < 0 ? 0 : items.length - 1);
          return;
        }
      }
      let v = 0;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = last.t - first.t;
        if (dt > 4 && dt < 160) v = (first.y - last.y) / dt;
      }
      velocity = Math.max(-2.6,Math.min(2.6,v));
      if (Math.abs(velocity) < 0.09) {
        animateToSlot(Math.round(pos / WHEEL_ITEM_H));
      } else {
        snapping = false;
        lastTime = performance.now();
        rafId = requestAnimationFrame(step);
      }
    };
    container.addEventListener("pointerup",finishDrag);
    container.addEventListener("pointercancel",finishDrag);
    container.addEventListener("wheel",event => {
      if (!items.length) return;
      event.preventDefault();
      const dir = event.deltaY > 0 ? 1 : -1;
      animateToSlot(Math.round(pos / WHEEL_ITEM_H) + dir);
    },{passive:false});

    return {
      setItems(nextItems,selectedValue) {
        stopAnim();
        items = nextItems || [];
        const idx = Math.max(0,items.findIndex(item => (item.value ?? item.id) === selectedValue));
        currentIdx = idx;
        pos = idx * WHEEL_ITEM_H;
        const outerHtml = Array.from({length:9},() => '<div class="ios-wheel-outer-item" role="option"></div>').join("");
        const lensHtml = Array.from({length:3},() => '<div class="ios-wheel-lens-item"></div>').join("");
        container.innerHTML =
          '<div class="ios-wheel-outer">' + outerHtml + '</div>' +
          '<div class="ios-wheel-lens">' + lensHtml + '</div>';
        outerSlots = Array.from(container.querySelectorAll(".ios-wheel-outer-item"));
        lensSlots = Array.from(container.querySelectorAll(".ios-wheel-lens-item"));
        renderFrame();
      },
      setValue(selectedValue,animate = false) {
        const idx = Math.max(0,items.findIndex(item => (item.value ?? item.id) === selectedValue));
        if (animate) animateToSlot(idx);
        else {
          stopAnim();
          currentIdx = idx;
          pos = idx * WHEEL_ITEM_H;
          renderFrame();
        }
      },
      refresh() {
        renderFrame();
      }
    };
  }

  let freqWheelCtrl = null, dayWheelCtrl = null;
  function openCyclePicker() {
    wheelFreq = dcaFreq;
    wheelDay = clampDcaDay(wheelFreq,dcaDay);
    const overlay = el("dca-cycle-overlay");
    overlay.hidden = false;
    const dayOpts = dcaDayOptions(wheelFreq);
    el("dca-wheel-day").classList.toggle("disabled",wheelFreq === "daily");
    if (freqWheelCtrl) freqWheelCtrl.setItems(dcaFreqs,wheelFreq);
    if (dayWheelCtrl) dayWheelCtrl.setItems(dayOpts,wheelDay);
    requestAnimationFrame(() => {
      freqWheelCtrl?.refresh();
      dayWheelCtrl?.refresh();
    });
  }
  function closeCyclePicker() {
    el("dca-cycle-overlay").hidden = true;
  }
  function bindDcaControls() {
    const toggle = el("book-dca-toggle");
    const cycleBtn = el("book-cycle-btn");
    const repeatSelect = el("book-repeat-mode");
    const repeatCount = el("book-repeat-count");
    const overlay = el("dca-cycle-overlay");
    if (!toggle || !cycleBtn || !repeatSelect || !overlay) return;
    toggle.onclick = () => {
      dcaEnabled = !dcaEnabled;
      renderDcaControls();
    };
    cycleBtn.onclick = openCyclePicker;
    repeatSelect.onchange = () => {
      dcaRepeatMode = repeatSelect.value === "custom" ? "custom" : "forever";
      renderDcaControls();
      if (dcaRepeatMode === "custom") {
        repeatCount.focus({preventScroll:true});
        repeatCount.select();
      }
    };
    repeatCount.oninput = () => {
      const cleaned = repeatCount.value.replace(/\D+/g,"").slice(0,4);
      if (repeatCount.value !== cleaned) repeatCount.value = cleaned;
      const n = parseInt(cleaned,10);
      if (Number.isInteger(n) && n >= 1 && n <= 9999) dcaRepeatCount = n;
    };
    repeatCount.onblur = () => {
      if (!repeatCount.value.trim()) {
        dcaRepeatMode = "forever";
        renderDcaControls();
      }
    };
    const repeatReset = el("book-repeat-reset");
    if (repeatReset) {
      repeatReset.onclick = () => {
        dcaRepeatMode = "forever";
        renderDcaControls();
      };
    }
    el("dca-cycle-cancel").onclick = closeCyclePicker;
    overlay.addEventListener("click",event => {
      if (event.target === overlay) closeCyclePicker();
    });
    el("dca-cycle-confirm").onclick = () => {
      dcaFreq = wheelFreq;
      dcaDay = clampDcaDay(dcaFreq,wheelDay);
      renderDcaControls();
      closeCyclePicker();
    };
    freqWheelCtrl = createIosWheel(el("dca-wheel-freq"),idx => {
      const nextFreq = dcaFreqs[idx]?.id || "weekly";
      if (nextFreq === wheelFreq) return;
      wheelFreq = nextFreq;
      wheelDay = clampDcaDay(wheelFreq,wheelDay);
      const dayOpts = dcaDayOptions(wheelFreq);
      el("dca-wheel-day").classList.toggle("disabled",wheelFreq === "daily");
      dayWheelCtrl?.setItems(dayOpts,wheelDay);
    });
    dayWheelCtrl = createIosWheel(el("dca-wheel-day"),idx => {
      const opts = dcaDayOptions(wheelFreq);
      if (opts[idx]) wheelDay = opts[idx].value;
    });
  }
  function runDuePlans() {
    const plans = record().cashbook.plans;
    if (!Array.isArray(plans) || !plans.length) return;
    const now = Date.now();
    let changed = false;
    const updated = plans.map(plan => ({...plan}));
    for (const plan of updated) {
      let guard = 0;
      while (plan.active && plan.nextAt <= now && guard < 24) {
        guard++;
        if (plan.freq === "daily" && !isCnWorkday(new Date(plan.nextAt))) {
          plan.nextAt = nextDcaTime(plan.nextAt,plan.freq,plan.day);
          changed = true;
          continue;
        }
        const list = accounts(record());
        const src = list.get(plan.account.id);
        const dst = list.get(plan.to.id);
        if (!src || !dst || src.balance < plan.amount) break;
        try {
          post(null,{
            kind:"transfer",amount:plan.amount,at:plan.nextAt,
            account:{id:src.item.id,name:src.path},
            to:{id:dst.item.id,name:dst.path},
            note:plan.note ? plan.note + "（定投）" : "定投"
          });
          plan.doneCount += 1;
          if (plan.repeatMode === "custom" && plan.totalCount !== null && plan.doneCount >= plan.totalCount) {
            plan.active = false;
          } else {
            plan.nextAt = nextDcaTime(plan.nextAt,plan.freq,plan.day);
          }
          changed = true;
        } catch {
          break;
        }
      }
    }
    if (changed) saveBook({plans:updated});
  }

  let inlinePickerMode = "";
  let dtYear = 2026, dtMonth = 0, dtDay = 1, dtHour = 0, dtMinute = 0;
  let dtViewYear = 2026, dtViewMonth = 0, dtMonthPickMode = false;
  const dtYears = Array.from({length:130},(_,i) => ({value:1970 + i,label:(1970 + i) + "年"}));
  const dtMonths = Array.from({length:12},(_,i) => ({value:i,label:(i + 1) + "月"}));
  const dtHours = Array.from({length:24},(_,i) => ({value:i,label:pad2(i)}));
  const dtMinutes = Array.from({length:60},(_,i) => ({value:i,label:pad2(i)}));
  let hourWheelCtrl = null, minWheelCtrl = null, yearWheelCtrl = null, monthWheelCtrl = null;

  function syncDtFromInput() {
    const raw = el("book-date").value;
    const parsed = raw ? new Date(raw) : new Date();
    const d = Number.isFinite(parsed.getTime()) ? parsed : new Date();
    dtYear = d.getFullYear();
    dtMonth = d.getMonth();
    dtDay = d.getDate();
    dtHour = d.getHours();
    dtMinute = d.getMinutes();
  }
  function commitDtToInput() {
    const last = new Date(dtYear,dtMonth + 1,0).getDate();
    dtDay = Math.min(dtDay,last);
    el("book-date").value = dtYear + "-" + pad2(dtMonth + 1) + "-" + pad2(dtDay) + "T" + pad2(dtHour) + ":" + pad2(dtMinute);
    displayDate();
  }
  function renderDtCalendar() {
    const titleEl = el("dt-cal-month-label");
    const grid = el("dt-cal-grid");
    const weekdays = el("dt-cal-weekdays");
    const ymWheels = el("dt-ym-wheels");
    const nav = el("dt-cal-nav");
    if (!titleEl || !grid || !weekdays || !ymWheels) return;
    titleEl.textContent = dtViewYear + "年" + (dtViewMonth + 1) + "月";
    el("dt-cal-month-btn")?.classList.toggle("open",dtMonthPickMode);
    if (nav) nav.hidden = dtMonthPickMode;
    weekdays.hidden = dtMonthPickMode;
    grid.hidden = dtMonthPickMode;
    ymWheels.hidden = !dtMonthPickMode;
    if (dtMonthPickMode) {
      yearWheelCtrl?.setValue(dtViewYear,false);
      monthWheelCtrl?.setValue(dtViewMonth,false);
      requestAnimationFrame(() => {
        yearWheelCtrl?.refresh();
        monthWheelCtrl?.refresh();
      });
      return;
    }
    const today = new Date();
    const tY = today.getFullYear(), tM = today.getMonth(), tD = today.getDate();
    const firstDow = new Date(dtViewYear,dtViewMonth,1).getDay();
    const daysInMonth = new Date(dtViewYear,dtViewMonth + 1,0).getDate();
    let html = "";
    for (let i = 0; i < firstDow; i++) html += '<span class="dt-cal-blank" aria-hidden="true"></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const isSelected = dtViewYear === dtYear && dtViewMonth === dtMonth && d === dtDay;
      const isToday = dtViewYear === tY && dtViewMonth === tM && d === tD;
      html += '<button type="button" class="dt-cal-day' + (isSelected ? " selected" : "") +
        (isToday ? " today" : "") + '" data-cal-day="' + d + '" aria-pressed="' + isSelected + '">' + d + '</button>';
    }
    grid.innerHTML = html;
  }
  function setInlinePicker(mode) {
    const next = mode === inlinePickerMode ? "" : mode;
    inlinePickerMode = next;
    const wrap = el("book-inline-picker");
    const calPanel = el("book-cal-panel");
    const timePanel = el("book-time-panel");
    const datePill = el("book-date-pill");
    const timePill = el("book-time-pill");
    if (!wrap || !calPanel || !timePanel || !datePill || !timePill) return;
    datePill.classList.toggle("active",next === "date");
    timePill.classList.toggle("active",next === "time");
    datePill.setAttribute("aria-expanded",String(next === "date"));
    timePill.setAttribute("aria-expanded",String(next === "time"));
    if (next === "date") {
      syncDtFromInput();
      dtViewYear = dtYear;
      dtViewMonth = dtMonth;
      dtMonthPickMode = false;
      calPanel.hidden = false;
      timePanel.hidden = true;
      renderDtCalendar();
    } else if (next === "time") {
      syncDtFromInput();
      calPanel.hidden = true;
      timePanel.hidden = false;
      hourWheelCtrl?.setValue(dtHour,false);
      minWheelCtrl?.setValue(dtMinute,false);
      requestAnimationFrame(() => {
        hourWheelCtrl?.refresh();
        minWheelCtrl?.refresh();
      });
    }
    wrap.dataset.open = next;
    if (!next) {
      setTimeout(() => {
        if (!inlinePickerMode) {
          calPanel.hidden = true;
          timePanel.hidden = true;
        }
      },240);
    }
  }
  function bindDateTimePicker() {
    const datePill = el("book-date-pill");
    const timePill = el("book-time-pill");
    if (!datePill || !timePill) return;
    hourWheelCtrl = createIosWheel(el("dt-wheel-hour"),idx => {
      if (dtHour === idx) return;
      dtHour = idx;
      commitDtToInput();
    },{loop:true});
    minWheelCtrl = createIosWheel(el("dt-wheel-minute"),idx => {
      if (dtMinute === idx) return;
      dtMinute = idx;
      commitDtToInput();
    },{loop:true});
    yearWheelCtrl = createIosWheel(el("dt-wheel-year"),idx => {
      const y = dtYears[idx]?.value;
      if (!y || y === dtViewYear) return;
      dtViewYear = y;
      const titleEl = el("dt-cal-month-label");
      if (titleEl) titleEl.textContent = dtViewYear + "年" + (dtViewMonth + 1) + "月";
    });
    monthWheelCtrl = createIosWheel(el("dt-wheel-month"),idx => {
      const m = dtMonths[idx]?.value;
      if (m === undefined || m === dtViewMonth) return;
      dtViewMonth = m;
      const titleEl = el("dt-cal-month-label");
      if (titleEl) titleEl.textContent = dtViewYear + "年" + (dtViewMonth + 1) + "月";
    },{loop:true});
    hourWheelCtrl.setItems(dtHours,0);
    minWheelCtrl.setItems(dtMinutes,0);
    yearWheelCtrl.setItems(dtYears,2026);
    monthWheelCtrl.setItems(dtMonths,0);

    datePill.onclick = () => setInlinePicker("date");
    timePill.onclick = () => setInlinePicker("time");
    el("dt-cal-prev").onclick = () => {
      dtViewMonth -= 1;
      if (dtViewMonth < 0) { dtViewMonth = 11; dtViewYear = Math.max(1970,dtViewYear - 1); }
      renderDtCalendar();
    };
    el("dt-cal-next").onclick = () => {
      dtViewMonth += 1;
      if (dtViewMonth > 11) { dtViewMonth = 0; dtViewYear = Math.min(2099,dtViewYear + 1); }
      renderDtCalendar();
    };
    el("dt-cal-month-btn").onclick = () => {
      dtMonthPickMode = !dtMonthPickMode;
      renderDtCalendar();
    };
    el("dt-cal-grid").addEventListener("click",event => {
      const cell = event.target.closest("[data-cal-day]");
      if (!cell) return;
      dtYear = dtViewYear;
      dtMonth = dtViewMonth;
      dtDay = Number(cell.dataset.calDay);
      commitDtToInput();
      renderDtCalendar();
    });
  }
  return {clean,bind,renderSummary,back,openFor,validBillId,movementTitle,
    editBill:row => openEntry(row),deleteBill:row => post(row,null)};

})();
