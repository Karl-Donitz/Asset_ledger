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
      其他支出:[["fees","手续费","手续费"],["interestExpense","利息支出","利息"],["tax","税费","税费"],["otherExpense","其他支出","wallet"]]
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
    const type = row.refundOf ? "expense" : row.kind;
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
      const delta = event.after - event.before;
      if (event.bookId && event.item && event.itemAfter - event.itemBefore !== delta) throw Error("账户动账与分类不一致");
      const signature = key(event.kind,event.item || event.category,delta,event.at);
      if (event.bookId) {
        const ref = event.bookId + "/" + event.kind;
        if (pending.get(ref) !== signature) delete event.bookId;
        else pending.delete(ref);
      } else if (!event.legacyOrphan) old.get(signature)?.events.push(event);
    }
    // Earlier preview builds wrote the two arrays in posting order. If history
    // was partially cleared, do not guess which identical bill survived.
    for (const {events,ids} of old.values()) {
      if (events.length === ids.length) events.forEach((event,i) => { event.bookId = ids[i]; });
    }
  }
  function movementTitle(event,bill) {
    if (bill?.debtAction === "repay") return event.kind === "bookIn" ? "归还本金" : "还本转出";
    if (bill && !bill.to) return categoryInfo(bill.refundOf ? "expense" : bill.kind,bill.categoryId).name + (bill.refundOf ? " · 退款" : "");
    return movementLabels[event.kind];
  }
  function clean(source,movements = [],positions = {},tree,legacy = false) {
    const info = new Map();
    for (const node of tree?.nodes ?? []) {
      const flags = {isLiability:node.isLiability,isCash:node.id === "cash" || node.parents.includes("cash")};
      info.set(node.id,flags);
      for (const item of positions[node.id] ?? []) info.set(item.id,flags);
    }
    const seen = new Set();
    const legacyIds = new Set();
    const pins = Array.isArray(source?.pins) ? [...new Set(source.pins.filter(validPositionId))] : [];
    const categories = cleanCategories(source?.categories);
    const entries = [];
    function snapshot(data) {
      const name = text(data?.name,180);
      if (!name || !validHistoricalAccount(data.id)) return null;
      const flags = info.get(data.id);
      if (flags && data.isLiability !== undefined && flags.isLiability !== data.isLiability) throw Error("账户属性冲突");
      const isLiability = flags?.isLiability ?? data.isLiability === true;
      const isCash = !isLiability && (typeof data.isCash === "boolean" ? data.isCash : !!flags?.isCash);
      return {id:data.id,name,isLiability,isCash};
    }
    const sourceRows = Array.isArray(source?.entries) ? source.entries : [];
    const linkedIds = new Set();
    for (const row of sourceRows) {
      if (row && Object.hasOwn(row,"refundOf")) {
        if (!validBillId(row.refundOf) || !validBillId(row.id) || row.to) throw Error("退款关联无效");
        linkedIds.add(row.refundOf);
        linkedIds.add(row.id);
      }
    }
    for (const row of sourceRows) {
      if (linkedIds.has(row?.id) && seen.has(row.id)) throw Error("退款关联账单编号重复");
      if (!row || !Object.hasOwn(kinds,row.kind) || typeof row.kind !== "string" ||
          !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.amount > maxAmount ||
          !Number.isSafeInteger(row.at) || row.at < 0 || row.at >= 253402214400000) continue;
      const account = snapshot(row.account);
      const to = row.kind === "transfer" ? snapshot(row.to) : null;
      if (!account || (row.kind === "transfer" && (!to || to.id === account.id))) throw Error("无效的账单账户");
      const mode = row.debtAction === "repay" ? "repay" : row.kind;
      const debtAction = validateDirection(mode,{...row,account,to});
      if ((row.debtAction !== undefined && row.debtAction !== debtAction) ||
          (row.repaymentId && (!validBillId(row.id) || seen.has(row.id)))) throw Error("账单属性冲突");
      const id = validBillId(row.id) && !seen.has(row.id) ? row.id : newBillId();
      if (!row.id) legacyIds.add(id);
      seen.add(id);
      entries.push({kind:row.kind,debtAction,...(row.refundOf ? {refundOf:row.refundOf} : {}),...(row.repaymentId ? {repaymentId:row.repaymentId} : {}),amount:row.amount,at:row.at,...(to ? {} : {categoryId:readCategory(row,categories)}),
        ...(validPlanId(row.planId) ? {planId:row.planId} : {}),
        ...(validPlanId(row.planId) && typeof row.planSlot === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.planSlot) ? {planSlot:row.planSlot} : {}),
        note:text(row.note,200),account,to,id,source:billMatch.cleanSource(row.source)});
    }
    if (entries.length !== sourceRows.length) throw Error("账单数据不完整");
    validateGroups(entries);
    validateRefunds(entries);
    // Pre-3.2 builds detached references to bills that no longer existed.
    // Never detach a mismatched leg of an existing bill, or any new-format link.
    if (legacy) for (const e of movements) {
      if (e.bookId && !seen.has(e.bookId)) {
        delete e.bookId;
        e.legacyOrphan = true;
      }
    }
    const linked = movements.filter(e => e.bookId);
    linkHistory(movements,entries,legacyIds);
    if (linked.some(e => !e.bookId)) throw Error("动账与账单不一致");
    const layout = cleanLayout(source?.layout,categories);
    const cover = bookArt.validImage(source?.cover,true) ? source.cover : "";
    for (const plan of Array.isArray(source?.plans) ? source.plans : []) {
      if (plan?.account && plan.to && (snapshot(plan.account)?.isLiability || snapshot(plan.to)?.isLiability)) {
        throw Error("定投仅支持资产账户");
      }
    }
    const plans = cleanPlans(source?.plans,entries);
    for (const plan of plans) {
      plan.account = snapshot(plan.account);
      plan.to = snapshot(plan.to);
      validateDirection("transfer",{...plan,kind:"transfer",planId:plan.id});
    }
    const rawLast = source?.last && typeof source.last === "object" ? source.last : null;
    const last = rawLast ? {
      from:validPositionId(rawLast.from) ? rawLast.from : null,
      to:validPositionId(rawLast.to) ? rawLast.to : null,
      categories:{
        expense:validCategoryId("expense",rawLast.categories?.expense,categories) ? rawLast.categories.expense : null,
        income:validCategoryId("income",rawLast.categories?.income,categories) ? rawLast.categories.income : null
      }
    } : null;
    const accountIcons = Object.fromEntries(Object.entries(source?.accountIcons || {}).filter(([id,value]) =>
      validPositionId(id) && info.has(id) && typeof value === "string" &&
      (Object.hasOwn(bookArt.accountIcons,value) || bookArt.validImage(value,false))));
    return {pins,entries,categories,layout,cover,plans,last,...(Object.keys(accountIcons).length ? {accountIcons} : {}),rules:billMatch.cleanRules(source?.rules)};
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
  function nextWorkdayTime(fromMs) {
    const base = new Date(fromMs);
    const next = new Date(base.getFullYear(),base.getMonth(),base.getDate() + 1,base.getHours(),base.getMinutes(),0,0);
    for (let guard = 0; guard < 30 && !isCnWorkday(next); guard++) {
      next.setDate(next.getDate() + 1);
    }
    return next.getTime();
  }
  function nextDcaTime(fromMs,freq,day) {
    const base = new Date(fromMs);
    const h = base.getHours(), m = base.getMinutes();
    if (freq === "daily") {
      return nextWorkdayTime(fromMs);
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
  function matchesDcaCycle(date,freq,day) {
    if (freq === "daily") return isCnWorkday(date);
    if (freq === "weekly" || freq === "biweekly") return date.getDay() === clampDcaDay(freq,day);
    const last = new Date(date.getFullYear(),date.getMonth() + 1,0).getDate();
    return date.getDate() === Math.min(clampDcaDay("monthly",day),last);
  }
  function firstSlotOnOrAfter(anchorMs,freq,day) {
    const d = new Date(anchorMs);
    if (matchesDcaCycle(d,freq,day)) return d.getTime();
    return nextDcaTime(anchorMs,freq,day);
  }
  function planExecHourMin(plan,fallbackMs = Date.now()) {
    if (typeof plan?.execTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(plan.execTime)) {
      return plan.execTime.split(":").map(Number);
    }
    const ref = new Date(plan?.nextAt || plan?.startAt || fallbackMs);
    return [ref.getHours(),ref.getMinutes()];
  }
  function calendarDayDiff(fromMs,toMs) {
    const a = new Date(fromMs), b = new Date(toMs);
    const da = Date.UTC(a.getFullYear(),a.getMonth(),a.getDate());
    const db = Date.UTC(b.getFullYear(),b.getMonth(),b.getDate());
    return Math.floor((db - da) / 86400000);
  }
  function planStatus(plan,now = Date.now()) {
    if (!plan) return "active";
    if (plan.active) return "active";
    const completed = plan.stopReason === "completed" ||
      (plan.repeatMode === "custom" && plan.totalCount !== null && plan.doneCount >= plan.totalCount);
    if (completed) {
      const endRef = plan.endedAt || plan.nextAt || plan.startAt;
      return calendarDayDiff(endRef,now) >= 2 ? "ended_locked" : "completed_grace";
    }
    return "paused";
  }
  function slotTimestamp(row,plan) {
    const [h,m] = planExecHourMin(plan);
    if (row?.planSlot && /^\d{4}-\d{2}-\d{2}$/.test(row.planSlot)) {
      const [y,mo,d] = row.planSlot.split("-").map(Number);
      return new Date(y,mo - 1,d,h,m,0,0).getTime();
    }
    return row.at;
  }
  function planIssue(plan,now = Date.now()) {
    if (!plan || !plan.active) return "";
    if (plan.nextAt <= now) {
      const list = accounts(record());
      const src = list.get(plan.account.id);
      const dst = list.get(plan.to.id);
      if (!src || !dst || src.isLiability || dst.isLiability) return "原账户已失效，无法自动扣款（待补记）";
      if (src.balance < plan.amount) return "转出账户余额不足（当前可用 " + money(src.balance) + "），自动记账失败";
      if (plan.lastError) return "自动记账异常：" + plan.lastError;
      return "存在到期未记账期次（待补记）";
    }
    return "";
  }
  function hasLivePlan(row) {
    return Boolean(row?.planId) && (record().cashbook.plans || []).some(p => p.id === row.planId);
  }
  function nextResumeTime(plan,freq,day,now = Date.now()) {
    const [h,m] = planExecHourMin(plan,now);
    if (plan.stopReason === "completed" && plan.endedAt) {
      const base = new Date(plan.endedAt);
      base.setHours(h,m,0,0);
      let cur = nextDcaTime(base.getTime(),freq,day);
      let guard = 0;
      while (cur < now && guard < 5000) {
        cur = nextDcaTime(cur,freq,day);
        guard++;
      }
      return cur;
    }
    const startFloor = plan.startAt ? (() => {
      const sd = new Date(plan.startAt);
      sd.setHours(h,m,0,0);
      return sd.getTime();
    })() : 0;
    // Unexecuted plan with a future start date must never advance earlier than startAt.
    if ((plan.doneCount || 0) === 0 && startFloor > now) {
      const cycleSame = plan.freq === freq && clampDcaDay(plan.freq,plan.day) === clampDcaDay(freq,day);
      if (cycleSame) {
        return freq === "daily" && !isCnWorkday(new Date(startFloor)) ? nextWorkdayTime(startFloor) : startFloor;
      }
      return firstSlotOnOrAfter(startFloor,freq,day);
    }
    const minAnchor = Math.max(now,startFloor);
    if (plan.nextAt && plan.nextAt >= minAnchor && matchesDcaCycle(new Date(plan.nextAt),freq,day)) {
      const nd = new Date(plan.nextAt);
      nd.setHours(h,m,0,0);
      if (nd.getTime() >= minAnchor) return nd.getTime();
    }
    const baseDate = new Date(minAnchor);
    const baseSlot = new Date(baseDate.getFullYear(),baseDate.getMonth(),baseDate.getDate(),h,m,0,0);
    if (baseSlot.getTime() > now && baseSlot.getTime() >= startFloor && matchesDcaCycle(baseSlot,freq,day)) {
      return baseSlot.getTime();
    }
    let cur = nextDcaTime(baseSlot.getTime(),freq,day);
    let guard = 0;
    while ((cur <= now || cur < startFloor) && guard < 5000) {
      cur = nextDcaTime(cur,freq,day);
      guard++;
    }
    return cur;
  }
  function cleanPlans(raw,entriesList = []) {
    const out = [];
    const seen = new Set();
    // Old transfers have no plan ID. Even a unique match can be an unrelated
    // transfer left behind after the actual bill was edited or deleted.
    const linkedByPlan = new Map();
    for (const entry of entriesList) {
      if (!entry.planId) continue;
      if (!linkedByPlan.has(entry.planId)) linkedByPlan.set(entry.planId,[]);
      linkedByPlan.get(entry.planId).push(entry);
    }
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
      const reachedLimit = repeatMode === "custom" && totalCount !== null && doneCount >= totalCount;
      const active = reachedLimit ? false : item.active !== false;
      const stopReason = active ? null :
        reachedLimit ? "completed" :
        item.stopReason === "completed" || item.stopReason === "paused" ? item.stopReason : "paused";
      const nextDate = new Date(nextAt);
      const hasExecTime = typeof item.execTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.execTime);
      const execTime = hasExecTime ? item.execTime : pad2(nextDate.getHours()) + ":" + pad2(nextDate.getMinutes());
      const linked = linkedByPlan.get(id) || [];
      const legacyUnlinked = Math.max(0,doneCount - linked.length);
      let endedAt = Number.isSafeInteger(item.endedAt) && item.endedAt >= 0 ? item.endedAt : null;
      if (stopReason === "completed" && endedAt === null) {
        // 3.1.7 advanced nextAt on creation even when the first post was
        // final. Later completions left nextAt on the last executed slot.
        if (doneCount === 1 && totalCount === 1 && !linked.length) {
          endedAt = startAt;
        } else {
          for (const entry of linked) {
            const slot = slotTimestamp(entry,{execTime});
            if (endedAt === null || slot > endedAt) endedAt = slot;
          }
          endedAt ??= nextAt;
        }
      }
      const lastError = text(item.lastError,120);
      out.push({
        id,amount:item.amount,account:fromSnap,to:toSnap,note:text(item.note,200),
        freq:item.freq,day:clampDcaDay(item.freq,item.day),repeatMode,totalCount,doneCount,
        startAt,nextAt,execTime,active,stopReason,endedAt,
        ...(legacyUnlinked ? {legacyUnlinked} : {}),
        ...(lastError ? {lastError} : {})
      });
    }
    return out;
  }

  function accountSnapshot(account) {
    const {id,path:name,isLiability,isCash} = account;
    return {id,name,isLiability,isCash};
  }

  function accounts(active) {
    const result = new Map();
    for (const node of nodes) {
      const path = [...node.parents].reverse().map(id => byId[id].name).concat(node.name).join(" / ");
      for (const item of activePositions(node.id,active.positions)) {
        result.set(item.id,{id:item.id,isLiability:node.isLiability,isCash:node.id === "cash" || node.parents.includes("cash"),node,item,name:item.name,group:path,path:path + " / " + item.name,balance:item.amount});
      }
    }
    return result;
  }

  // Account permissions are shared by the form, import, posting and restoration.
  function allowed(mode,role,account,otherId,plan = false,refundSource = null) {
    if (!account || account.id === otherId) return false;
    if (role === "to") return mode === "repay" ? account.isLiability : mode === "transfer" && !account.isLiability;
    if (mode === "income" && role === "from" && !plan && refundSource?.kind === "expense") {
      const paid = refundSource.account;
      return paid.isLiability ? account.isLiability && account.id === paid.id : !account.isLiability;
    }
    if (mode === "income" || mode === "repay" || plan) return !account.isLiability;
    return mode === "expense" || mode === "transfer";
  }
  // A refund is income with the expense's category. Only this verified link
  // allows a credit to a liability. Balance replay still checks every posting.
  function validateRefunds(rows,editingRefund = false) {
    const expenses = new Map();
    for (const row of rows) if (row.kind === "expense") expenses.set(row.id,row);
    for (const row of rows) {
      if (!row.refundOf) continue;
      const expense = expenses.get(row.refundOf);
      if (row.kind !== "income" || !expense) throw Error("退款必须关联有效支出，请核对关联条目。");
      if (!allowed("income","from",row.account,null,false,expense)) {
        throw Error(expense.account.isLiability ? "负债支出只能退回原负债账户。" : "普通支出只能退到资产账户。");
      }
      row.categoryId = expense.categoryId;
    }
    for (const [id,sum] of refundTotals(rows)) {
      const expense = expenses.get(id);
      if (sum > expense.amount) {
        const message = editingRefund ? "累计退款不能超过原支出 " + money(expense.amount) :
          "支出金额不能低于累计退款 " + money(sum);
        throw Object.assign(Error(message),{refundLimit:true});
      }
    }
  }
  function validateDirection(mode,row) {
    if (row.refundOf) {
      if (!validBillId(row.refundOf) || row.kind !== "income" || mode !== "income" || row.to ||
          row.planId || row.repaymentId) {
        throw Error("退款关联无效");
      }
      return "none";
    }
    const send = mode === "transfer" || mode === "repay";
    if (!allowed(mode,"from",row.account,row.to?.id,!!row.planId) ||
        (send ? !allowed(mode,"to",row.to,row.account.id) : row.to) ||
        (row.planId && mode !== "transfer") || row.kind !== (send ? "transfer" : mode)) {
      throw Error("账户方向无效，请重新选择付款和收款账户。");
    }
    return mode === "repay" ? "repay" : row.account.isLiability ? "borrow" : "none";
  }
  function validateGroups(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (!row.repaymentId) {
        if (row.debtAction === "repay") throw Error("还款缺少关联");
        continue;
      }
      if (!validBillId(row.repaymentId) || row.planId) throw Error("还款关联无效");
      if (!groups.has(row.repaymentId)) groups.set(row.repaymentId,[]);
      groups.get(row.repaymentId).push(row);
    }
    for (const group of groups.values()) {
      const principal = group.find(r => r.debtAction === "repay");
      const fee = group.find(r => r !== principal);
      if (!principal || group.length > 2 || (fee && (fee.kind !== "expense" || fee.categoryId !== "interestExpense" ||
          fee.account.id !== principal.account.id || fee.note !== principal.note || fee.at !== principal.at ||
          fee.amount + principal.amount > maxAmount))) throw Error("还款本息关联无效");
    }
  }
  function groupFor(rows,row) {
    if (!row) return [];
    return rows.filter(r => row.repaymentId ? r.repaymentId === row.repaymentId : r.id === row.id);
  }
  function relatedRefunds(rows,group) {
    const ids = new Set(group.filter(r => r.kind === "expense").map(r => r.id));
    return ids.size ? rows.filter(row => ids.has(row.refundOf)) : [];
  }
  function refundDeleteNotice(row) {
    const count = relatedRefunds(entries(),groupFor(entries(),row)).length;
    return count ? "将一并删除 " + count + " 笔关联退款。" : "";
  }
  function conflict(name,at,debt) {
    return Error("「" + name + "」在 " + movementDate.format(at) + (debt ? " 还本超过欠款或负债超限。" : " 余额不足或超限。"));
  }

  // Missing pre-upgrade movements cannot be reconstructed from bills alone.
  // Validate the known suffix and leave older balances intact. A new clear
  // retains signed deltas, so it does not introduce a new cutoff.
  function historyBoundaries(active,history,list,affected) {
    const boundary = new Map();
    const mark = (id,at) => boundary.set(id,Math.max(at,boundary.get(id) ?? -1));
    const keys = new Set();
    for (const e of history) {
      if (e.bookId) keys.add(e.bookId + "/" + (e.item || e.category));
      if (e.legacyBalance) mark(e.category,e.at);
    }
    for (const row of active.cashbook.entries) for (const {id} of legs(row)) {
      if (!keys.has(row.id + "/" + id)) mark(list.get(id)?.node.id ?? id,row.at);
    }
    for (const e of history) if (affected.has(e.item) && boundary.has(e.category) && list.has(e.item)) {
      mark(list.get(e.item).node.id,boundary.get(e.category));
    }
    return boundary;
  }

  // Work backwards from closing balances. A category move carries the
  // then-current amount, not the balance on the day a correction was entered.
  function validateMovement(active,event) {
    const list = accounts(active);
    const account = list.get(event.item);
    const id = account?.id ?? event.category;
    reviseHistory(active,[],[],list,[id],event.at);
  }

  function reviseHistory(active,oldRows,newRows,list,ids,manualAt,restoreHidden,restored) {
    const removed = new Set(oldRows.map(r => r.id));
    const oldLegs = new Map();
    const hidden = new Set((active.checks || []).map(expandCheck));
    const history = [...hidden,...active.movements].sort(comparePosting);
    const affected = new Set(ids);
    const boundary = historyBoundaries(active,history,list,affected);
    const former = historicalCategories(history,byId);
    const lookup = id => byId[id] ?? former.get(id);
    const changedAt = manualAt ?? Math.min(...oldRows.concat(newRows).map(row => row.at));
    for (const id of affected) {
      const node = list.get(id)?.node ?? byId[id];
      const cutoff = boundary.get(node.id) ?? -1;
      if (changedAt < cutoff || (changedAt === cutoff && (oldRows.length || manualAt !== undefined))) {
        throw Error("「" + node.name + "」在 " + movementDate.format(changedAt) + " 的历史余额无法核对，本次修改未保存。");
      }
    }
    // A later posting cannot change earlier balances or ownership. Freeze the
    // prefix, including a cleared transfer at the same instant as a new bill.
    const frozen = new Set(history.filter(e => e.at < changedAt ||
      (e.at === changedAt && !oldRows.length && manualAt === undefined && !restored) ||
      e.at <= (boundary.get(e.category) ?? -1)));
    for (const e of history) {
      if (e.kind !== "transferOut" || !affected.has(e.item) || frozen.has(e)) continue;
      const source = lookup(e.category);
      const account = list.get(e.item);
      if (!source || source.isLiability !== account?.isLiability) {
        throw Error("「" + account?.name + "」在 " + movementDate.format(changedAt) +
          " 所属的原分类已删除，历史余额无法核对，本次修改未保存。");
      }
    }
    const timeline = history.map((event,index) => {
      if (!removed.has(event.bookId)) return event;
      oldLegs.set(event.bookId + "/" + event.item,{event,index});
      return null;
    });
    const recovered = new Map(restored?.map(e => [e.bookId + "/" + e.item,e]));
    for (const row of newRows) {
      for (const {id,kind,delta} of legs(row)) {
        const key = row.id + "/" + id;
        const old = oldLegs.get(key)?.event;
        const saved = recovered.get(key);
        const {node,item} = list.get(id);
        const event = {category:node.id,categoryName:node.name,parents:node.parents,kind,at:row.at,
          before:0,after:delta,item:id,itemName:saved?.itemName ?? old?.itemName ?? item.name,itemBefore:0,itemAfter:delta,bookId:row.id};
        if (saved) event.binOrder = saved.binOrder;
        if (saved?.categoryName) Object.assign(event,{category:saved.category,categoryName:saved.categoryName,parents:saved.parents});
        if (old?.at === row.at && old.binOrder !== undefined) event.binOrder = old.binOrder;
        if (hidden.has(old) || restoreHidden?.includes(key)) hidden.add(event);
        // Retain posting order for edits at an unchanged timestamp.
        if (old && old.at === row.at) timeline[oldLegs.get(key).index] = event;
        else timeline.push(event);
      }
    }
    // Existing postings precede new ones at the same timestamp. Keep the
    // original slot for edits, even when the old movement was cleared.
    const ordered = timeline.filter(Boolean).sort(restored ? comparePosting : (a,b) => a.at - b.at);
    const categories = new Set();
    const items = new Map();
    const locations = new Map();
    for (const id of affected) {
      const account = list.get(id);
      const node = account?.node ?? byId[id];
      categories.add(node.id);
      if (account) {
        items.set(id,account.item.amount);
        locations.set(id,node);
      }
    }
    for (const event of ordered) if (items.has(event.item) && !frozen.has(event)) categories.add(event.category);
    const expectedLegs = new Map();
    for (const row of newRows) for (const leg of legs(row)) {
      const snapshot = row.account.id === leg.id ? row.account : row.to;
      expectedLegs.set(row.id + "/" + leg.id,{...leg,at:row.at,snapshot});
    }
    const balances = {...active.amounts};
    for (let i = ordered.length-1; i >= 0; i--) {
      const event = ordered[i];
      if (frozen.has(event)) continue;
      let change = event.after - event.before;
      if (items.has(event.item)) {
        const after = items.get(event.item);
        const before = after - (event.itemAfter - event.itemBefore);
        if (isTransferMovement(event)) {
          change = event.kind === "transferOut" ? -after : after;
          if (event.kind === "transferOut") locations.set(event.item,lookup(event.category));
        } else if (event.bookId) {
          const node = locations.get(event.item);
          if (event.category !== node.id || !event.categoryName || !validHistoryPath(node.id,event.parents)) {
            Object.assign(event,{category:node.id,categoryName:node.name,parents:node.parents});
          }
        }
        event.itemBefore = before;
        event.itemAfter = after;
        items.set(event.item,before);
      }
      // A deleted source closes at zero. Any funds still in it at deletion
      // have their own deleteCategory delta, just like a transfer out.
      if (categories.has(event.category)) {
        event.after = balances[event.category] ?? 0;
        event.before = event.after - change;
        balances[event.category] = event.before;
      }
    }
    for (const e of ordered) {
      if (frozen.has(e)) continue;
      if (items.has(e.item)) {
        const debt = list.get(e.item).isLiability;
        if (debt && e.itemAfter > 0 && newRows.some(row => row.refundOf && row.account.id === e.item)) {
          throw Error("退款后「" + list.get(e.item).name + "」在 " + movementDate.format(e.at) + " 的余额将为正，请核对退款金额和还款记录。");
        }
        if (!validBalance(e.itemBefore,debt) || !validBalance(e.itemAfter,debt)) throw conflict(e.itemName ?? list.get(e.item).name,e.at,debt);
      }
      if (!categories.has(e.category)) continue;
      const key = e.bookId && e.bookId + "/" + e.item;
      const leg = expectedLegs.get(key);
      if (leg) {
        if (leg.kind !== e.kind || leg.at !== e.at || leg.delta !== e.after-e.before ||
            leg.delta !== e.itemAfter-e.itemBefore) throw Error("账单与动账不一致，修改未保存。");
        expectedLegs.delete(key);
      }
      const node = lookup(e.category);
      if (!node || (!hidden.has(e) && (!positionName(e.categoryName) || !validHistoryPath(e.category,e.parents)))) {
        throw Error("无法核对 " + movementDate.format(e.at) + " 的分类归属，本次修改未保存。");
      }
      // A project can move between cash and investments. Classify the new
      // posting at its effective time, keeping prior snapshots on undo/redo.
      if (leg && !restoreHidden) leg.snapshot.isCash = node.id === "cash" || node.parents.includes("cash");
      if (!validBalance(e.before,node.isLiability) || !validBalance(e.after,node.isLiability)) {
        throw conflict(node.name,e.at,node.isLiability);
      }
    }
    if (expectedLegs.size) throw Error("账单缺少对应动账，修改未保存。");
    if (active.checks) {
      ordered.forEach((e,i) => { e.order = i; });
      active.checks = ordered.filter(e => hidden.has(e)).map(balanceCheck);
    }
    active.movements = ordered.filter(e => !hidden.has(e));
  }

  function checkDraft(active,category) {
    const node = byId[category];
    if (active.legacyDeficits?.[category]) throw Error(deficitMessage(node));
    if (categoryDraftAmount(category) !== (record().amounts[category] || 0) || pendingMovements.some(e => e.category === category) ||
        (positionsDraft && JSON.stringify(positionsDraft[category] || []) !== JSON.stringify(record().positions[category] || []))) {
      throw Error("「" + node.name + "」有未保存的修改，请先到「资产管理」保存修改。");
    }
  }

  function replaceRows(active,oldRows,newRows,touched,restoreHidden,restored,adjustments = []) {
    // Metadata-only edits need no historical replay or new movement. In
    // particular, changing a note on a pre-upgrade bill must not resurrect it.
    if (!adjustments.length && oldRows.length === newRows.length && oldRows.every((old,i) => {
      const row = newRows[i];
      return old.id === row.id && old.at === row.at && old.amount === row.amount &&
        old.kind === row.kind && old.account.id === row.account.id && old.to?.id === row.to?.id;
    })) {
      oldRows.forEach((old,i) => {
        const index = active.cashbook.entries.indexOf(old);
        if (index < 0) throw Error("账单已更新，请重新打开。");
        // Preserve stable snapshots and source metadata on note-only saves.
        if (old.repaymentId) newRows[i] = {...old,note:newRows[i].note};
        active.cashbook.entries[index] = newRows[i];
      });
      return;
    }
    const list = accounts(active);
    const changes = new Map();
    for (const [rows,sign] of [[oldRows,-1],[newRows,1]]) {
      for (const row of rows) for (const leg of legs(row)) {
        changes.set(leg.id,(changes.get(leg.id) || 0) + sign * leg.delta);
      }
    }
    for (const [id,delta] of changes) {
      const account = list.get(id);
      const node = account?.node ?? byId[id];
      if (!node) throw Error("原账户已删除，无法调整这笔账的余额。");
      const category = node.id;
      checkDraft(active,category);
      if (account) account.item.amount += delta;
      active.amounts[category] = (active.amounts[category] || 0) + delta;
      touched.add(category);
    }
    const at = (newRows[0] ?? oldRows[0] ?? adjustments[0]).at;
    if (adjustments.length) {
      const manual = removeAdjustments(active,adjustments,touched);
      if (manual.ids.size || oldRows.length) {
        const since = oldRows.reduce((time,row) => Math.min(time,row.at),manual.at);
        reviseHistory(active,oldRows,newRows,accounts(active),[...changes.keys(),...manual.ids],since);
      }
    } else reviseHistory(active,oldRows,newRows,list,changes.keys(),undefined,restoreHidden,restored);
    for (const id of changes.keys()) {
      const account = list.get(id);
      if (account && !validBalance(account.item.amount,account.isLiability)) throw conflict(account.name,at,account.isLiability);
    }
    for (const id of touched) {
      const node = byId[id];
      if (!validBalance(active.amounts[id],node.isLiability) ||
          !validBalance(active.amounts[id]-positionTotal(id,active.positions),node.isLiability)) throw conflict(node.name,at,node.isLiability);
    }
    const rows = active.cashbook.entries;
    if (!oldRows.length) rows.push(...newRows);
    else {
      const index = rows.indexOf(oldRows[0]);
      const removed = new Set(oldRows);
      active.cashbook.entries = rows.filter(row => !removed.has(row));
      active.cashbook.entries.splice(index,0,...newRows);
    }
  }

  function applyPost(active,previous,entry,touched,mode = entry?.kind,interest = 0) {
    const oldRows = groupFor(active.cashbook.entries,previous);
    if (previous && !oldRows.some(row => row.id === previous.id)) throw Error("账单已更新，请重新打开。");
    const prior = oldRows.find(r => r.kind === "transfer") ?? oldRows[0];
    const nextRows = [];
    if (entry) {
      if (!validBalance(entry.amount,false) || !entry.amount || !validBalance(interest,false) ||
          entry.amount + interest > maxAmount || (interest && mode !== "repay")) throw Error("请核对本金、利息和合计金额。");
      const list = accounts(active);
      if (!Number.isSafeInteger(entry.at) || entry.at < 0 || entry.at >= 253402214400000) throw Error("记账时间无效");
      for (const snap of [entry.account,entry.to].filter(Boolean)) {
        const account = list.get(snap.id);
        if (!account) throw Error("请选择有效的具体账户。");
        snap.isLiability = account.isLiability;
        snap.isCash = [prior?.account,prior?.to].find(old => old?.id === snap.id)?.isCash ?? account.isCash;
      }
      if (mode === "repay" && prior?.planId) throw Error("定投账单不能改为还款。");
      entry.id = prior?.id || newBillId();
      entry.debtAction = validateDirection(mode,entry);
      nextRows.push(entry);
      if (mode === "repay") {
        entry.repaymentId = prior?.repaymentId || newBillId();
        if (interest) nextRows.push({
          id:oldRows.find(r => r.kind === "expense" && r.repaymentId)?.id || newBillId(),
          repaymentId:entry.repaymentId,kind:"expense",debtAction:"none",categoryId:"interestExpense",
          amount:interest,at:entry.at,note:entry.note,account:{...entry.account},to:null
        });
      }
      validateGroups(nextRows);
    }
    const rows = active.cashbook.entries;
    if (!entry) oldRows.push(...relatedRefunds(rows,oldRows));
    // Validate the entire relationship on the isolated draft, across all periods.
    if (entry?.refundOf || (entry && oldRows.some(r => r.kind === "expense"))) {
      validateRefunds(rows.filter(r => !oldRows.includes(r)).concat(nextRows),!!entry.refundOf);
    }
    const cleared = (active.checks || []).filter(e => oldRows.some(r => r.id === e.bookId))
      .map(e => e.bookId + "/" + e.item);
    const deletedAt = !entry ? recycleBin.bills(active,oldRows) : undefined;
    replaceRows(active,oldRows,nextRows,touched);
    // Refunds may touch only a third category, or none when merely relinked.
    // Invalidate repayment snapshots by fee ID, without discarding unrelated drafts.
    if (prior?.refundOf !== entry?.refundOf || (entry?.refundOf && touched.size)) {
      touched.refundSources ??= new Set();
      if (prior?.refundOf) touched.refundSources.add(prior.refundOf);
      if (entry?.refundOf) touched.refundSources.add(entry.refundOf);
    }
    billMatch.rememberEdit(active.cashbook,prior,entry);
    if (oldRows.some(r => r.repaymentId) || entry?.repaymentId) {
      if (!touched.size && prior?.note === entry?.note) return;
      touched.repayment = {before:oldRows,after:nextRows,cleared,deletedAt,metadataOnly:!touched.size};
    }
  }

  function replayRepayment(change,undo) {
    const next = copy(state), active = next[state.mode], touched = new Set();
    const [expected,desired] = undo ? [change.after,change.before] : [change.before,change.after];
    const rows = groupFor(active.cashbook.entries,expected[0] ?? desired[0]);
    if (expected.some(r => r.refundOf)) rows.push(...relatedRefunds(active.cashbook.entries,rows));
    if (JSON.stringify(rows) !== JSON.stringify(expected)) throw Error("还款已变更，无法恢复。");
    const cleared = (active.checks || []).filter(e => rows.some(r => r.id === e.bookId))
      .map(e => e.bookId + "/" + e.item);
    let restored, deletedAt;
    if (change.deletedAt !== undefined) {
      if (undo) restored = recycleBin.undoDelete(active,desired);
      else deletedAt = recycleBin.bills(active,rows);
    }
    replaceRows(active,rows,copy(desired),touched,change.cleared,restored);
    validateRefunds(active.cashbook.entries);
    if (!save(next,true)) throw Error("保存失败，余额未变动。");
    if (deletedAt !== undefined) change.deletedAt = deletedAt;
    change.cleared = [...new Set([...change.cleared,...cleared])];
    if (touched.size) resetCategoryDrafts(touched);
  }

  function postImport(rows,rules) {
    // Run every leg against one isolated draft. Nothing is saved on a partial failure.
    const next = copy(state), active = next[state.mode], touched = new Set();
    const known = new Set(active.cashbook.entries.flatMap(row => row.source?.members || [row.source?.key]));
    const list = accounts(active);
    const ids = {income:new Set(catalog("income").map(i=>i.id)),expense:new Set(catalog("expense").map(i=>i.id))};
    function snapshot(id) {
      if (!list.has(id)) throw Error("请选择可用的具体账户。");
      return accountSnapshot(list.get(id));
    }
    const batch = [];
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
        if (!Number.isSafeInteger(at) || at < 0 || at >= 253402214400000) throw Error("记账时间无效");
        const entry = {id:newBillId(),kind,amount,at,account,to,note,source,...(to ? {} : {categoryId})};
        entry.debtAction = validateDirection(kind,entry);
        batch.push(entry);
        for (const key of keys) known.add(key);
      } catch (error) {
        throw Error("第 " + row.number + " 笔：" + error.message + " 本次未导入任何流水。");
      }
    }
    if (batch.length) replaceRows(active,[],batch,touched);
    Object.assign(active.cashbook.rules,rules);
    commitBooks(next,touched);
    if (rows.length) {
      selectBillDate(new Date(Math.max(...rows.map(r=>r.at))));
      filterKind = "";
    }
  }
  function checkDeletedBills({rows,events,hidden}) {
    const ids = new Set(rows.map(r => r.id));
    const roots = new Set();
    const expected = new Map();
    if (ids.size !== rows.length) throw Error("回收站账单重复");
    for (const r of rows) {
      if (!validBillId(r.id) || !Object.hasOwn(kinds,r.kind) ||
          !text(r.account?.name,180) || (r.to && !text(r.to.name,180)) || (r.planId && !validPlanId(r.planId)) || !validBalance(r.amount,false) || !r.amount ||
          !Number.isSafeInteger(r.at) || r.at < 0 || r.at >= 253402214400000 || !validHistoricalAccount(r.account.id) ||
          (r.to && !validHistoricalAccount(r.to.id)) ||
          validateDirection(r.debtAction === "repay" ? "repay" : r.kind,r) !== r.debtAction) throw Error("回收站账单无效");
      if (!ids.has(r.refundOf)) roots.add(r.repaymentId || r.id);
      for (const leg of legs(r)) expected.set(r.id + "/" + leg.id,{...leg,at:r.at});
    }
    validateGroups(rows);
    if (roots.size !== 1) throw Error("回收站关联无效");
    for (const e of events.concat(hidden.map(expandCheck))) {
      const key = e.bookId + "/" + (e.item || e.category);
      const leg = expected.get(key);
      if (!leg || leg.at !== e.at || leg.kind !== e.kind || leg.delta !== e.after-e.before ||
          (e.item && leg.delta !== e.itemAfter-e.itemBefore)) throw Error("回收站动账与账单不一致");
      expected.delete(key);
    }
    if (expected.size) throw Error("缺少关联动账，历史余额无法核对。");
  }

  function restoreBills(active,group,touched) {
    const {rows,events,hidden} = group;
    const live = active.cashbook.entries, list = accounts(active);
    const imported = new Set(live.flatMap(r => r.source?.members || [r.source?.key]).filter(Boolean));
    const ids = new Set(live.map(r => r.id));
    const repayments = new Set(live.map(r => r.repaymentId).filter(Boolean));
    const slots = new Map(), deltas = new Map();
    for (const row of rows) {
      const keys = (row.source?.members || [row.source?.key]).filter(Boolean);
      if (keys.some(k => imported.has(k)) || ids.has(row.id) || repayments.has(row.repaymentId)) {
        throw Error("账单已存在，请勿重复还原。");
      }
      ids.add(row.id);
      keys.forEach(k => imported.add(k));
      for (const snap of [row.account,row.to].filter(Boolean)) {
        const account = list.get(snap.id);
        if (!account || account.isLiability !== snap.isLiability) throw Error("原账户已删除或已变更，无法还原。");
      }
      for (const {id,delta} of legs(row)) deltas.set(id,(deltas.get(id) || 0) + delta);
      if (row.planId) {
        const plan = active.cashbook.plans.find(p => p.id === row.planId);
        if (!plan) throw Error("定投计划已删除、次数已满或该期已记账。");
        if (!slots.has(plan.id)) slots.set(plan.id,new Set());
        const pending = slots.get(plan.id), slot = slotTimestamp(row,plan);
        if ((plan.totalCount != null && plan.doneCount + pending.size >= plan.totalCount) ||
            pending.has(slot) || live.some(r => r.planId === plan.id && slotTimestamp(r,plan) === slot)) {
          throw Error("定投计划已删除、次数已满或该期已记账。");
        }
        pending.add(slot);
      }
    }
    // Check closing balances across the whole selection. replaceRows also
    // replays every intermediate posting, including same-time repayments.
    for (const row of rows) {
      if (row.debtAction === "repay" && list.get(row.to.id).balance + deltas.get(row.to.id) > 0) {
        throw Error("请先确保负债欠额不小于还款金额");
      }
    }
    validateGroups(live.concat(rows));
    validateRefunds(live.concat(rows));
    touched.refundSources = new Set(rows.flatMap(r => [r.id,r.refundOf]).filter(Boolean));
    replaceRows(active,[],rows,touched,hidden.map(e => e.bookId + "/" + e.item),events.concat(hidden));
    for (const id of new Set(rows.map(r => r.planId).filter(Boolean))) {
      syncPlanAfterBillDeleteOnDraft(active,id);
      const plan = active.cashbook.plans.find(p => p.id === id);
      if (plan.repeatMode === "custom" && plan.totalCount !== null && plan.doneCount >= plan.totalCount) {
        plan.active = false;
        plan.stopReason = "completed";
      }
    }
  }

  function commitBooks(next,touched = new Set()) {
    if (!save(next,true)) throw Error("保存失败，余额未变动。请重试。");
    // A note edit has no balance changes. It still owns a separate undo
    // step, but must not discard drafts or unrelated amount snapshots.
    if (touched.size) resetCategoryDrafts(touched);
    if (touched.size || touched.refundSources) pruneAmountEdits(touched);
    if (touched.size || touched.repayment || touched.refundSources) {
      redoAmountEdits.length = 0;
      if (touched.repayment) undoAmountEdits.push({repayment:copy(touched.repayment),categories:[...touched]});
      renderAmountEditButtons();
    }
  }

  const paths = {
    ...bookArt.paths,
    batch:"m3 5 1.5 1.5L7 3.8M10 5.3h11M3 12l1.5 1.5L7 10.8M10 12.3h11M3 19l1.5 1.5L7 17.8M10 19.3h11",
    batchDelete:"M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5",
    batchRefund:"m8 3-5 5 5 5M3 8h12a6 6 0 0 1 0 12h-4M11 11l2 3 2-3m-4 4h4m-2-1v4",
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
    dca:"M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5ZM8.5 3v3.5M15.5 3v3.5M8.8 13.2l2.4 2.4 4.4-4.8",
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
  // Lay out the entire sample at the banner's size so fonts, wrapping and
  // padding scale with the photo, even when the dialog is narrower.
  function syncCoverLayout() {
    if (picking !== "cover" || el("book-overlay").hidden) return;
    const {width,height} = el("book-banner").getBoundingClientRect();
    if (!width || !height) return;
    const ratio = width / height;
    const frame = el("book-sample-frame"), sample = el("book-sample");
    frame.style.maxWidth = width + "px";
    frame.style.aspectRatio = width + " / " + height;
    sample.style.width = width + "px";
    sample.style.height = height + "px";
    crop.resizeCover(ratio);
    return ratio;
  }
  function openCover() {
    imageRequest++;
    pick(el("book-wallpaper"));
    draftCover = record().cashbook.cover;
    syncCoverLayout();
    setCover("book-sample",draftCover);
    el("book-image-error").textContent = "";
    el("book-save-cover").disabled = false;
    summary(el("book-sample-stats"),inMonth(thisMonth()));
  }
  function saveBook(patch) {
    // Preserve object identity of the entry currently being edited.
    const cashbook = {...record().cashbook,...patch};
    if (save({...state,[state.mode]:{...record(),cashbook}},true)) return true;
    return false;
  }
  function bindArt() {
    crop = bookArt.bindCrop(selectSymbol);
    new ResizeObserver(syncCoverLayout).observe(el("book-banner"));
    new ResizeObserver(([entry]) => {
      const sample = el("book-sample");
      const width = parseFloat(sample.style.width);
      if (width && entry.contentRect.width) sample.style.transform = "scale(" + entry.contentRect.width / width + ")";
    }).observe(el("book-sample-frame"));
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
      const forAccount = !!accountDraft;
      const error = el(forAccount ? "account-error" : cover ? "book-image-error" : "book-form-error");
      const saveButton = forAccount ? el("account-save") : cover ? el("book-save-cover") : el("book-category-editor").querySelector("[type=submit]");
      error.textContent = "正在处理图片…";
      saveButton.disabled = true;
      try {
        const image = await bookArt.readImage(file.files[0]);
        if (request !== imageRequest || el("book-overlay").hidden) return;
        if (forAccount && accountDraft) {
          crop.open(image,{
            mode:"icon",title:"裁剪账户图标",returnPanel:el("account-editor"),returnFocus:el("account-upload"),
            onAccept:encoded => {
              accountDraft.symbol = encoded;
              syncAccountArt();
            }
          });
          error.textContent = "";
          return;
        }
        if (picking !== (cover ? "cover" : "category")) return;
        if (cover) {
          crop.open(image, {
            mode:"cover",
            aspect:syncCoverLayout(),
            returnPanel:el("book-backdrop-editor"),
            returnFocus:el("book-upload-cover"),
            onAccept:encoded => {
              draftCover = encoded;
              setCover("book-sample",draftCover);
              el("book-image-error").textContent = "";
              el("book-save-cover").disabled = false;
            }
          });
        } else crop.open(image, {
          mode:"icon",
          returnPanel:el("book-category-editor"),
          returnFocus:el("book-upload-icon"),
          onAccept:selectSymbol
        });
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
  let filterKind, origin, previous, kind, category, from, to, picking;
  let refundOf = null, pendingDelete = null;
  let billPeriod = "month", billAnchor = null;
  let historyMode = "month", historyRange = null;
  const historyExpandedMonths = new Set();
  const historyCollapsedRangeMonths = new Set();
  const isHistoryAll = () => page === "history" && historyMode === "all";
  const isHistoryRange = () => page === "history" && historyMode === "range" && !!historyRange;
  const isHistoryGrouped = () => isHistoryAll() || isHistoryRange();
  const isHistoryMonthOpen = key => isHistoryRange() ? !historyCollapsedRangeMonths.has(key) : historyExpandedMonths.has(key);
  const daysInMonth = (y,m) => new Date(y,m + 1,0).getDate();
  const compareYmd = (a,b) => (a.y - b.y) || (a.m - b.m) || (a.d - b.d);
  const formatRangePill = dt => dt.y + "年" + pad2(dt.m + 1) + "月" + pad2(dt.d) + "日";
  const formatRangeDot = dt => dt.y + "." + (dt.m + 1) + "." + dt.d;
  const billNames = {day:"日",week:"周",month:"月",year:"年"};
  const periodOrder = ["day","week","year"];
  let activePeriod = "day";
  let periodU = 0;
  let periodGlide = null;
  let dcaEnabled = false, dcaFreq = "weekly", dcaDay = 1, dcaRepeatMode = "forever", dcaRepeatCount = 12;
  let wheelFreq = "weekly", wheelDay = 1;
  let selectedCategories;
  const collapsed = new Set();
  let focusGroup = null;
  const entries = () => record().cashbook.entries;
  // Local half-open intervals keep midnight and DST boundaries unambiguous.
  function periodRange(period,date) {
    if (period === "week") return calendarWeekInfo(date);
    const y = date.getFullYear(), m = date.getMonth(), d = date.getDate();
    if (period === "day") return {start:+new Date(y,m,d),end:+new Date(y,m,d + 1)};
    if (period === "month") return {start:+new Date(y,m,1),end:+new Date(y,m + 1,1)};
    return {start:+new Date(y,0,1),end:+new Date(y + 1,0,1)};
  }
  const containsTime = (range,at) => at >= range.start && at < range.end;
  const inRange = range => entries().filter(row => containsTime(range,row.at));
  const inMonth = key => inRange(periodRange("month",new Date(key + "-01T12:00")));
  function selectBillDate(date) {
    billAnchor = containsTime(periodRange(billPeriod,date),Date.now()) ? null : date;
  }
  const selectedRange = () => {
    if (isHistoryAll()) return {start:-Infinity,end:Infinity,all:true};
    if (isHistoryRange()) {
      const {start:s,end:e} = historyRange;
      return {start:+new Date(s.y,s.m,s.d,0,0,0,0),end:+new Date(e.y,e.m,e.d + 1,0,0,0,0),custom:true,from:s,to:e};
    }
    return periodRange(billPeriod,billAnchor || new Date());
  };
  function stepDate(range,step) {
    // The first day or the last instant of the adjacent interval also
    // handles January 31, leap days and years whose first week starts in December.
    return new Date(step < 0 ? range.start - 1 : range.end);
  }
  function supportedDate(date) {
    return date.getFullYear() >= 1970 && date.getFullYear() <= 9999;
  }
  function addFlow(totals,row) {
    if (row.kind === "expense" || row.kind === "income") totals[row.kind] += row.amount;
  }
  function monthly(key,accountId = null) {
    const result = {income:0,expense:0,borrowExpense:0,borrowFinance:0,repaid:0,cashFlow:0};
    const seen = new Set();
    for (const row of inMonth(key)) {
      if (seen.has(row.id) || (accountId && row.account.id !== accountId && row.to?.id !== accountId)) continue;
      seen.add(row.id);
      addFlow(result,row);
      if (row.debtAction === "borrow") result[row.to ? "borrowFinance" : "borrowExpense"] += row.amount;
      if (row.refundOf && row.account.isLiability) result.borrowExpense -= row.amount;
      if (row.debtAction === "repay") result.repaid += row.amount;
      for (const leg of legs(row)) {
        const snap = leg.id === row.account.id ? row.account : row.to;
        if (snap.isCash && (!accountId || leg.id === accountId)) result.cashFlow += leg.delta;
      }
    }
    result.netBorrow = result.borrowExpense + result.borrowFinance - result.repaid;
    return result;
  }
  function computeFlowTotals(rows,flow) {
    const totals = {income:0,expense:0};
    if (flow) {
      for (const row of rows) {
        const delta = flow.get(row.id);
        if (delta) totals[delta < 0 ? "expense" : "income"] += Math.abs(delta);
      }
    } else {
      for (const row of rows) addFlow(totals,row);
    }
    totals.net = totals.income - totals.expense;
    return totals;
  }
  function summary(container,rows,flow,isHistory = false) {
    const {income,expense,net} = computeFlowTotals(rows,flow);
    const fields = flow ? [["净流入",net],["流入",income],["流出",expense]] :
      isHistory ? [["结余",net],["总支出",expense],["总收入",income]] :
      [["总支出",expense],["总收入",income],["结余",net]];
    container.innerHTML = fields.map(([label,value]) =>
      '<span>' + label + '<strong>' +
      (value < 0 ? signedMoney(value) : money(value)) + '</strong></span>').join("");
  }
  // ISO 8601 (GB/T 7408) calendar week (Monday–Sunday): matches annual Chinese calendar week numbering.
  function calendarWeekInfo(now = new Date()) {
    const d = new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const dayOfWeek = (d.getDay() + 6) % 7; // Monday = 0 ... Sunday = 6
    const weekStart = new Date(d.getFullYear(),d.getMonth(),d.getDate() - dayOfWeek,0,0,0,0);
    const weekEnd = new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate() + 7,0,0,0,0);
    const thu = new Date(weekStart.getFullYear(),weekStart.getMonth(),weekStart.getDate() + 3);
    const diffDays = Math.round((Date.UTC(thu.getFullYear(),thu.getMonth(),thu.getDate()) - Date.UTC(thu.getFullYear(),0,1)) / 86400000);
    const weekNo = Math.floor(diffDays / 7) + 1;
    return {start:weekStart.getTime(),end:weekEnd.getTime(),weekNo,weekYear:thu.getFullYear()};
  }
  function trimDecimal(value,maxDigits) {
    return Number(value.toFixed(maxDigits)).toString();
  }
  function formatPeriodLarge(cents) {
    const abs = Math.abs(cents);
    const sign = cents < 0 ? "−" : "";
    if (Math.round(abs / 10_000) >= 1_000_000) return sign + "¥" + trimDecimal(abs / 10_000_000_000,2) + "亿";
    if (abs >= 10_000_000) return sign + "¥" + trimDecimal(abs / 1_000_000,2) + "万";
    if (abs >= 1_000_000 && abs % 100 === 0) return sign + "¥" + Math.round(abs / 100).toLocaleString("zh-CN");
    return sign + money(abs);
  }
  function formatPeriodSub(cents) {
    const abs = Math.abs(cents);
    const sign = cents < 0 ? "−" : "";
    if (abs === 0) return "¥0.00";
    if (Math.round(abs / 10_000) >= 1_000_000) return sign + "¥" + trimDecimal(abs / 10_000_000_000,2) + "亿";
    if (abs >= 1_000_000) return sign + "¥" + trimDecimal(abs / 1_000_000,2) + "万";
    if (abs >= 100_000 && abs % 100 === 0) return sign + "¥" + Math.round(abs / 100).toLocaleString("zh-CN");
    return sign + money(abs);
  }
  function formatPeriodSmall(cents) {
    const abs = Math.abs(cents);
    const sign = cents < 0 ? "−" : "";
    if (abs === 0) return "¥0";
    if (Math.round(abs / 10_000) >= 1_000_000) return sign + "¥" + trimDecimal(abs / 10_000_000_000,2) + "亿";
    if (Math.round(abs / 10) >= 100_000) return sign + "¥" + trimDecimal(abs / 1_000_000,2) + "万";
    if (abs >= 100_000) {
      const rounded = Math.round(abs / 10) / 10;
      return sign + "¥" + rounded.toLocaleString("zh-CN",{maximumFractionDigits:1});
    }
    return sign + "¥" + trimDecimal(abs / 100,2);
  }
  function lengthClass(text,longAt,xlongAt) {
    const len = text.length;
    return len >= xlongAt ? " is-xlong" : len >= longAt ? " is-long" : "";
  }
  function computePeriodStats(now = new Date()) {
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
    const day = periodRange("day",now);
    const week = periodRange("week",now);
    const year = periodRange("year",now);
    const acc = {
      day:{expense:0,income:0},
      week:{expense:0,income:0},
      year:{expense:0,income:0}
    };
    for (const row of entries()) {
      if (containsTime(day,row.at)) addFlow(acc.day,row);
      if (containsTime(week,row.at)) addFlow(acc.week,row);
      if (containsTime(year,row.at)) addFlow(acc.year,row);
    }
    return [
      {
        id:"day",periodName:"本日",title:(m + 1) + "月" + d + "日",
        expense:acc.day.expense,income:acc.day.income,balance:acc.day.income - acc.day.expense
      },
      {
        id:"week",periodName:"本周",title:"第" + week.weekNo + "周",
        expense:acc.week.expense,income:acc.week.income,balance:acc.week.income - acc.week.expense
      },
      {
        id:"year",periodName:"本年",title:y + "年",
        expense:acc.year.expense,income:acc.year.income,balance:acc.year.income - acc.year.expense
      }
    ];
  }
  function periodIndex(id) {
    const idx = periodOrder.indexOf(id);
    return idx < 0 ? 0 : idx;
  }
  function offsetInCard(node,card) {
    let left = 0, top = 0, cur = node;
    while (cur && cur !== card) {
      left += cur.offsetLeft || 0;
      top += cur.offsetTop || 0;
      cur = cur.offsetParent;
    }
    return {left,top};
  }
  function syncPeriodMorphMetrics(row,cards,rowW,rowH) {
    if (rowW <= 0 || rowH <= 0) return;
    const gap = (window.innerWidth || 390) <= 359 ? 6 : 8;
    const unit = (rowW - 2 * gap) / 4;
    const baseKey = Math.round(rowW) + "x" + Math.round(rowH);
    cards.forEach(card => {
      const expEl = card.querySelector(".bk-period-expense");
      const colEl = card.querySelector(".bk-period-col-expense");
      if (!expEl || !colEl) return;
      const key = baseKey + "|" + expEl.className + "|" + expEl.textContent + "|" + colEl.className + "|" + colEl.textContent;
      if (card._morphKey === key && card._morph) {
        card._morph.unit = unit;
        return;
      }
      const expFs = parseFloat(getComputedStyle(expEl).fontSize) || 20;
      const colFs = parseFloat(getComputedStyle(colEl).fontSize) || 14;
      const ratio = Math.max(0.45,Math.min(0.95,colFs / expFs));
      const expPos = offsetInCard(expEl,card);
      const colPos = offsetInCard(colEl,card);
      const expW = expEl.offsetWidth;
      const expH = expEl.offsetHeight;
      const colW = colEl.offsetWidth;
      const colH = colEl.offsetHeight;
      if (expW <= 0 || colW <= 0) return;
      const expText = expEl.textContent || "";
      const colText = colEl.textContent || "";
      card._morphKey = key;
      card._morph = {
        unit,ratio,
        sharedPrefix:Boolean(colText) && expText.startsWith(colText),
        expLeft:expPos.left,
        expCy:expPos.top + expH * 0.5,
        expW,
        colCy:colPos.top + colH * 0.5,
        colW
      };
    });
  }
  function applyPeriodProgress(u) {
    const clamped = Math.max(0,Math.min(2,Number.isFinite(u) ? u : 0));
    periodU = clamped;
    const nearestIdx = Math.round(clamped);
    activePeriod = periodOrder[nearestIdx];
    const row = el("book-period-row");
    if (!row) return;
    const cards = row.querySelectorAll(".bk-period-card");
    // Single batched read pass before style writes to keep 60fps drag free of layout thrash.
    const rowW = row.offsetWidth, rowH = row.offsetHeight;
    syncPeriodMorphMetrics(row,cards,rowW,rowH);
    cards.forEach((card,i) => {
      const e = Math.max(0,1 - Math.abs(clamped - i));
      const expVis = Math.max(0,Math.min(1,(e - 0.44) / 0.56));
      const colVis = Math.max(0,Math.min(1,(0.52 - e) / 0.52));
      const numMix = Math.max(0,Math.min(1,(e - 0.36) / 0.28));
      const expNumVis = numMix <= 0 ? 0 : numMix >= 1 ? 1 : Math.pow(numMix,0.72);
      const colNumVis = numMix <= 0 ? 1 : numMix >= 1 ? 0 : Math.pow(1 - numMix,0.72);
      card.style.setProperty("--p-flex",(1 + e).toFixed(4));
      card.style.setProperty("--p-exp",e.toFixed(4));
      card.style.setProperty("--p-exp-vis",expVis.toFixed(4));
      card.style.setProperty("--p-col-vis",colVis.toFixed(4));
      card.style.setProperty("--p-exp-num-vis",expNumVis.toFixed(4));
      card.style.setProperty("--p-col-num-vis",colNumVis.toFixed(4));
      const expEl = card.querySelector(".bk-period-expense");
      const colEl = card.querySelector(".bk-period-col-expense");
      const m = card._morph;
      if (expEl && colEl && m) {
        if (e <= 0.0005 || e >= 0.9995) {
          expEl.style.transform = "";
          colEl.style.transform = "";
        } else {
          const cardW = m.unit * (1 + e) - 2;
          const sExp = m.ratio + (1 - m.ratio) * e;
          const sCol = sExp / m.ratio;
          const txExp = m.sharedPrefix
            ? (1 - e) * (cardW * 0.5 - m.colW * sCol * 0.5 - m.expLeft)
            : (1 - e) * (cardW * 0.5 - m.expLeft - m.expW * sExp * 0.5);
          const tyExp = (1 - e) * (m.colCy - m.expCy);
          const txCol = e * (m.expLeft + m.colW * sCol * 0.5 - cardW * 0.5);
          const tyCol = e * (m.expCy - m.colCy);
          expEl.style.transform = "translate3d(" + txExp.toFixed(2) + "px," + tyExp.toFixed(2) + "px,0) scale(" + sExp.toFixed(4) + ")";
          colEl.style.transform = "translate3d(" + txCol.toFixed(2) + "px," + tyCol.toFixed(2) + "px,0) scale(" + sCol.toFixed(4) + ")";
        }
      }
      const expanded = i === nearestIdx;
      card.classList.toggle("is-expanded",expanded);
      card.setAttribute("aria-selected",String(expanded));
    });
  }
  function setActivePeriodCard(targetId,opts = null) {
    if (!periodOrder.includes(targetId)) return;
    const idx = periodIndex(targetId);
    if (opts?.animate && periodGlide) {
      periodGlide(idx);
      return;
    }
    applyPeriodProgress(idx);
  }
  function initGlassRefractMap(targetW = 185,targetH = 136,targetR = 22) {
    const disp = el("bk-glass-disp");
    const mapNode = el("bk-glass-map");
    if (!disp) return;
    const cssW = Math.max(96,Math.min(480,Math.round(targetW / 8) * 8));
    const cssH = Math.max(72,Math.min(260,Math.round(targetH / 8) * 8));
    const cssR = Math.max(12,Math.min(Math.floor(Math.min(cssW,cssH) * 0.42),Math.round(targetR)));
    const cacheKey = cssW + "x" + cssH + "r" + cssR;
    if (disp.dataset.key === cacheKey) return;
    try {
      const mapScale = 2;
      const W = cssW * mapScale, H = cssH * mapScale;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const img = ctx.createImageData(W,H);
      const data = img.data;
      const cx = cssW / 2, cy = cssH / 2, bx = cx - cssR, by = cy - cssR;
      // Snell's-law plano-convex meniscus bevel:
      // H(0)=0 ensures exact zero displacement at outer boundary (C1 seamless alignment with outer card edges),
      // while curved bevel B refracts both top/bottom borders & side glyphs symmetrically into a flat clear center.
      const B = Math.min(18.5,Math.min(cssW,cssH) * 0.20);
      const Hmax = B * 0.86;
      const ior = 1.53;
      const pow = 0.74;
      const smoothK = 8;
      const eps = 0.35;
      const smoothRRectSD = (px,py) => {
        const qx = Math.abs(px) - bx, qy = Math.abs(py) - by;
        const out = Math.hypot(Math.max(qx,0),Math.max(qy,0));
        const h = Math.max(smoothK - Math.abs(qx - qy),0) / smoothK;
        const smax = Math.max(qx,qy) + h * h * smoothK * 0.25;
        return out + Math.min(smax,0) - cssR;
      };
      const snellDelta = depth => {
        if (depth <= 0 || depth >= B) return 0;
        const t = depth / B;
        const s = 1 - (1 - t) * (1 - t);
        const hVal = Hmax * Math.pow(s,pow);
        const dHdd = (Hmax / B) * pow * Math.pow(Math.max(1e-6,s),pow - 1) * 2 * (1 - t);
        const ti = Math.atan(dHdd);
        const tt = Math.asin(Math.sin(ti) / ior);
        return hVal * Math.tan(ti - tt);
      };
      let maxDisp = 0;
      for (let i = 1; i < 64; i++) {
        const v = snellDelta((i / 64) * B);
        if (v > maxDisp) maxDisp = v;
      }
      const filterScale = Math.max(0.05,Math.min(0.14,(maxDisp * 2.18) / Math.min(cssW,cssH)));
      const halfRangeX = filterScale * cssW * 0.5;
      const halfRangeY = filterScale * cssH * 0.5;
      for (let pyi = 0; pyi < H; pyi++) {
        const y = (pyi + 0.5) / mapScale;
        const py = y - cy;
        for (let pxi = 0; pxi < W; pxi++) {
          const x = (pxi + 0.5) / mapScale;
          const px = x - cx;
          const sd = smoothRRectSD(px,py);
          const depth = Math.max(0,-sd);
          let dispX = 0, dispY = 0;
          if (depth > 0 && depth < B) {
            const sdx = smoothRRectSD(px + eps,py) - smoothRRectSD(px - eps,py);
            const sdy = smoothRRectSD(px,py + eps) - smoothRRectSD(px,py - eps);
            const glen = Math.hypot(sdx,sdy) || 1;
            const delta = snellDelta(depth);
            dispX = (-sdx / glen) * delta;
            dispY = (-sdy / glen) * delta;
          }
          const nx = Math.max(-1,Math.min(1,dispX / halfRangeX));
          const ny = Math.max(-1,Math.min(1,dispY / halfRangeY));
          const idx = (pyi * W + pxi) * 4;
          data[idx] = Math.round(128 + nx * 127);
          data[idx + 1] = Math.round(128 + ny * 127);
          data[idx + 2] = 128;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img,0,0);
      const uri = canvas.toDataURL("image/png");
      if (mapNode) mapNode.setAttribute("scale",filterScale.toFixed(4));
      disp.setAttribute("href",uri);
      disp.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",uri);
      disp.dataset.key = cacheKey;
      disp.dataset.ready = "1";
    } catch {}
  }
  function renderPeriodCards(now = new Date()) {
    const row = el("book-period-row");
    if (!row) return;
    const items = computePeriodStats(now);
    const existing = row.querySelectorAll(".bk-period-card");
    if (existing.length !== 3) {
      row.innerHTML = items.map(item => {
        const expanded = item.id === activePeriod;
        return '<button type="button" class="bk-period-card' + (expanded ? " is-expanded" : "") +
          '" data-period="' + item.id + '" role="tab" aria-selected="' + expanded + '">' +
            '<div class="bk-period-expanded">' +
              '<div class="bk-period-title"></div>' +
              '<div class="bk-period-middle">' +
                '<div class="bk-period-label">支出</div>' +
                '<div class="bk-period-expense"></div>' +
              '</div>' +
              '<div class="bk-period-foot">' +
                '<div class="bk-period-divider"></div>' +
                '<div class="bk-period-bottom">' +
                  '<div class="bk-period-metric"><div class="bk-period-metric-label">收入</div><div class="bk-period-metric-val" data-field="income"></div></div>' +
                  '<div class="bk-period-metric right"><div class="bk-period-metric-label">结余</div><div class="bk-period-metric-val" data-field="balance"></div></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="bk-period-collapsed">' +
              '<div class="bk-period-col-title"></div>' +
              '<div class="bk-period-col-wrap">' +
                '<div class="bk-period-col-expense"></div>' +
                '<div class="bk-period-col-dot" aria-hidden="true"></div>' +
              '</div>' +
            '</div>' +
          '</button>';
      }).join("") + '<div class="bk-period-lens" aria-hidden="true"></div>';
    }
    const cards = row.querySelectorAll(".bk-period-card");
    items.forEach((item,index) => {
      const card = cards[index];
      if (!card) return;
      const expanded = item.id === activePeriod;
      const expLarge = formatPeriodLarge(item.expense);
      const expSmall = formatPeriodSmall(item.expense);
      const incText = formatPeriodSub(item.income);
      const balText = formatPeriodSub(item.balance);
      card.classList.toggle("is-expanded",expanded);
      card.setAttribute("aria-selected",String(expanded));
      card.setAttribute("aria-label",item.periodName + "（" + item.title + "）支出 " + money(item.expense) +
        "，收入 " + money(item.income) + "，结余 " + (item.balance < 0 ? signedMoney(item.balance) : money(item.balance)));
      card.querySelector(".bk-period-title").textContent = item.title;
      card.querySelector(".bk-period-col-title").textContent = item.title;
      const expEl = card.querySelector(".bk-period-expense");
      expEl.textContent = expLarge;
      expEl.className = "bk-period-expense" + lengthClass(expLarge,9,11);
      const incEl = card.querySelector('[data-field="income"]');
      incEl.textContent = incText;
      incEl.className = "bk-period-metric-val" + lengthClass(incText,8,10);
      const balEl = card.querySelector('[data-field="balance"]');
      balEl.textContent = balText;
      balEl.className = "bk-period-metric-val" + lengthClass(balText,8,10);
      const colEl = card.querySelector(".bk-period-col-expense");
      colEl.textContent = expSmall;
      colEl.className = "bk-period-col-expense" + lengthClass(expSmall,7,9);
    });
    applyPeriodProgress(periodU);
  }
  function renderSummary() {
    const now = new Date();
    setCover("book-banner",record().cashbook.cover);
    setCover("bill-cover",record().cashbook.cover);
    summary(el("book-summary"),inRange(periodRange("month",now)));
    renderPeriodCards(now);
  }
  function activeDcaPlans() {
    return (record().cashbook.plans || []).filter(p => p.active);
  }
  function openBills(period) {
    if (page !== "dashboard") return;
    el("toast").hidden = true;
    runDuePlans();
    showList("bills",period);
  }
  function openHistory() {
    showList("history","month");
  }
  function showList(target,period) {
    billPeriod = period;
    billAnchor = null;
    historyMode = "month";
    historyRange = null;
    historyExpandedMonths.clear();
    historyCollapsedRangeMonths.clear();
    filterKind = "";
    showPage(target);
    renderBills();
  }
  function renderBillDates(range) {
    el("bill-month").classList.toggle("is-range",Boolean(range.custom));
    if (range.all || range.custom) {
      el("bill-heading").textContent = "动账记录";
      el("bill-empty").querySelector("p").textContent = range.custom ?
        "该时间段内还没有符合条件的记录" : "还没有符合条件的记录";
      el("bill-month-label").textContent = range.custom ?
        formatRangeDot(range.from) + " 至 " + formatRangeDot(range.to) : "全部";
      const weekDates = el("bill-week-dates");
      weekDates.hidden = true;
      weekDates.textContent = "";
      for (const button of document.querySelectorAll("[data-month-step]")) {
        const step = Number(button.dataset.monthStep);
        button.setAttribute("aria-label",step < 0 ? "上个月" : "下个月");
        button.disabled = true;
      }
      return;
    }
    const first = new Date(range.start);
    const last = new Date(range.end - 1);
    const y = first.getFullYear(), m = first.getMonth() + 1;
    const unit = billNames[billPeriod], title = unit + "账单";
    el("bill-heading").textContent = page === "history" ? "动账记录" : title;
    for (const id of ["dca-plans-back","bi-back"]) el(id).setAttribute("aria-label","返回" + title);
    el("bill-empty").querySelector("p").textContent =
      ({day:"这一天",week:"这一周",month:"这个月",year:"这一年"})[billPeriod] + "还没有符合条件的记录";
    const label = el("bill-month-label"), weekDates = el("bill-week-dates");
    weekDates.hidden = billPeriod !== "week";
    weekDates.textContent = "";
    if (billPeriod === "week") {
      label.textContent = range.weekYear + " 年 第 " + range.weekNo + " 周";
      const md = d => (d.getMonth() + 1) + "月" + d.getDate() + "日";
      weekDates.textContent = y === last.getFullYear() ? md(first) + " – " + md(last) :
        formatYmd(first) + " – " + formatYmd(last);
    } else if (billPeriod === "year") label.textContent = y + " 年";
    else label.textContent = billPeriod === "month" ? y + " 年 " + m + " 月" : formatYmd(first);
    for (const button of document.querySelectorAll("[data-month-step]")) {
      const step = Number(button.dataset.monthStep);
      const names = {day:["前一天","后一天"],week:["上一周","下一周"],month:["上个月","下个月"],year:["上一年","下一年"]};
      button.setAttribute("aria-label",names[billPeriod][step < 0 ? 0 : 1]);
      button.disabled = !supportedDate(stepDate(range,step));
    }
  }
  function refundTotals(rows = entries()) {
    const totals = new Map();
    for (const row of rows) {
      if (row.refundOf) totals.set(row.refundOf,(totals.get(row.refundOf) || 0) + row.amount);
    }
    return totals;
  }
  function adjustmentContent(event) {
    const [before,after] = movementAmounts(event);
    const delta = after - before, change = event.after - event.before;
    const meta = [local(new Date(event.at)).slice(11),event.categoryName,event.itemName].filter(Boolean);
    const balances = money(before) + " → " + money(after) +
      (change !== delta ? " · 分类变动 " + signedMoney(change) : "");
    return '<span class="bill-copy"><strong>' + escapeHtml(movementTitle(event)) +
      '</strong><b class="' + (delta < 0 ? "bk-expense" : delta > 0 ? "bk-income" : "") + '">' +
      signedMoney(delta) + '</b><small>' + escapeHtml(meta.join(" · ")) +
      '</small><small>' + balances + '</small></span>';
  }
  function billContent(row,refunded,linked = false,fullDate = false,flow) {
    const type = row.refundOf ? "expense" : row.kind;
    const name = row.debtAction === "repay" ? "还本" : categoryInfo(type,row.categoryId).name;
    const tone = flow ? (flow > 0 ? "income" : "expense") : row.kind;
    const amount = flow ? signedMoney(flow) : row.to ? money(row.amount) :
      signedMoney(row.kind === "expense" ? -row.amount : row.amount);
    const when = local(new Date(row.at));
    const meta = linked ? when.replace("T"," ") :
      (fullDate ? when.replace("T"," ") : when.slice(11)) + " · " + row.account.name + (row.to ? " → " + row.to.name : "");
    const status = row.refundOf ? '<span class="refund-tag">退款</span>' :
      refunded ? '<span class="refunded">已退' + (refunded/100).toFixed(2) + '元</span>' : "";
    return badge(row.categoryId,type) + '<span class="bill-copy' + (status ? ' with-refund' : '') + '"><strong>' + escapeHtml(name) +
      '</strong><b class="bk-' + tone + '">' + amount + '</b><small>' + escapeHtml(meta) + '</small>' +
      (row.note ? '<small>' + escapeHtml(row.note) + '</small>' : '') + status + '</span>';
  }
  function recycledContent(rows) {
    const totals = refundTotals(rows);
    return rows.map(row => '<span class="bk-line">' + billContent(row,totals.get(row.id),false,true) + '</span>').join("");
  }
  // Selection is limited to the visible period and filter. Keep stable IDs across refreshes.
  const billCheck = '<span class="dca-bill-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-6.5"/></svg></span>';
  let billSelection = null, batchRequest = null;
  const billLines = () => el("bill-days").querySelectorAll(":scope > .bk-day .bk-line, :scope > .bk-month-group.is-open .bk-line");

  function setBillBatch(enabled) {
    billSelection = enabled ? new Map() : null;
    el("bills-page").classList.toggle("batching",enabled);
    el("bill-batch").setAttribute("aria-pressed",String(enabled));
    el("bill-batch-bar").inert = !enabled;
    renderBills();
    if (!enabled) el("bill-batch").focus({preventScroll:true});
  }

  function markBill(line,selected) {
    const id = line.dataset.billId;
    if (selected) {
      // A due plan can insert an earlier posting while this list is open.
      // Never transfer a manual selection to a new occupant of the same index.
      billSelection.set(id,line.hasAttribute("data-movement") ?
        JSON.stringify(record().movements[line.dataset.movement]) : entries()[line.dataset.bill].kind);
    }
    else billSelection.delete(id);
    line.classList.toggle("selected",selected);
    line.setAttribute("aria-pressed",String(selected));
  }

  function updateBillBar() {
    const total = billLines().length, count = billSelection.size;
    const all = el("bill-batch-all");
    all.disabled = !total;
    all.checked = count > 0 && count === total;
    all.indeterminate = count > 0 && count < total;
    el("bill-batch-count").textContent = "已选 " + count + " 笔";
    el("bill-batch-delete").disabled = !count;
    el("bill-batch-refund").disabled = ![...billSelection.values()].includes("expense");
  }

  function syncBillBatch(empty) {
    el("bill-batch").disabled = !billSelection && empty;
    for (const button of el("bills-page").querySelectorAll("#bill-import-open,[data-book-open],[data-open-dca-plans]")) {
      button.disabled = !!billSelection;
    }
    if (!billSelection) return;
    const previous = billSelection;
    billSelection = new Map();
    for (const line of billLines()) {
      const key = previous.get(line.dataset.billId);
      markBill(line,!!key && (!line.hasAttribute("data-movement") ||
        key === JSON.stringify(record().movements[line.dataset.movement])));
    }
    if (previous.size !== billSelection.size) dismissBillBatch();
    updateBillBar();
  }

  function billBatchRows(action) {
    const rows = entries(), range = selectedRange();
    const candidates = page === "history" ? movementRows(range).rows : rows;
    const selected = candidates.filter(r => billSelection.has(r.id) && containsTime(range,r.at) && (!filterKind || r.kind === filterKind));
    if (selected.length !== billSelection.size ||
        selected.some(r => r.kind === "adjustment" && billSelection.get(r.id) !== JSON.stringify(r.event))) return [];
    if (action === "refund") {
      const refunded = refundTotals(rows);
      return selected.filter(r => r.kind === "expense" && !refunded.has(r.id));
    }
    // A selected principal or interest includes the entire repayment. Include
    // dependent refunds across periods, exactly once even if already selected.
    const groups = new Set(selected.map(r => r.repaymentId).filter(Boolean));
    const ids = new Set(billSelection.keys());
    for (const row of rows) if (groups.has(row.repaymentId)) ids.add(row.id);
    return rows.filter(row => ids.has(row.id) || ids.has(row.refundOf)).concat(selected.filter(r => r.kind === "adjustment"));
  }

  function dismissBillBatch() {
    if (!batchRequest) return;
    batchRequest = null;
    hideDialog("bill-batch-overlay");
  }

  function askBillBatch(action) {
    if (!billSelection?.size || batchRequest) return;
    const rows = billBatchRows(action), count = rows.length;
    const refund = action === "refund";
    if (!count) return notify(refund ? "批量退款仅支持尚未退款的支出" : "账单已更新，请重新选择");
    const diff = count - billSelection.size;
    let message;
    if (refund) {
      const amount = rows.reduce((total,r) => total + r.amount,0);
      if (!Number.isSafeInteger(amount)) return notify("退款总额过大，请分批处理");
      message = "将按原金额退回各自的付款账户，合计 " + money(amount) + "，以当前时间记为收入。请核对金额，确认后无法批量撤销。";
      if (diff) message += "已跳过 " + (-diff) + " 笔非支出或已有退款的账单。";
    } else {
      const refunds = rows.filter(r => !billSelection.has(r.id) && r.refundOf).length;
      const linked = [];
      if (diff > refunds) linked.push((diff - refunds) + " 笔关联还款本息");
      if (refunds) linked.push(refunds + " 笔关联退款");
      message = "已选 " + billSelection.size + " 笔" + (linked.length ? "，还将一并删除 " + linked.join("和") : "") +
        "。账户余额和动账将同步更新。" + (rows.some(r => r.planId) ? "定投执行记录也会更新。" : "") + recycleBin.notice;
    }
    if (!refund && rows.some(r => r.event && isTransferMovement(r.event))) {
      message += "分类转移仅移除记录，保留项目归属和余额。";
    }
    batchRequest = {action,snapshot:JSON.stringify(rows)};
    el("bill-batch-title").textContent = refund ? "全额退回 " + count + " 笔支出？" : "删除 " + count + (page === "history" ? " 条记录？" : " 笔账单？");
    el("bill-batch-copy").textContent = message;
    el("bill-batch-error").hidden = true;
    const confirm = el("bill-batch-confirm");
    confirm.textContent = refund ? "确认全额退款" : "确认删除";
    confirm.className = refund ? "primary" : "danger";
    showDialog("bill-batch-overlay",el("bill-batch-" + action),"bill-batch-dismiss");
  }

  function confirmBillBatch() {
    if (!batchRequest || !billSelection || !onListPage()) return;
    const {action,snapshot} = batchRequest;
    const rows = billBatchRows(action);
    if (JSON.stringify(rows) !== snapshot) {
      dismissBillBatch();
      setBillBatch(false);
      return notify("账单已更新，请重新选择");
    }
    try {
      // Replay the final set once, so offsetting changes cannot fail halfway
      // and no balance, plan or undo state is committed on a failed batch.
      const next = copy(state), active = next[state.mode], touched = new Set();
      if (action === "refund") {
        const list = accounts(active), at = Date.now();
        const refunds = rows.map(source => {
          const account = list.get(source.account.id);
          if (!account) throw Error("原付款账户已删除，无法原路退款。请取消勾选该笔支出。");
          const row = {id:newBillId(),kind:"income",at,account:accountSnapshot(account),to:null,
            amount:source.amount,categoryId:source.categoryId,refundOf:source.id,note:"#退款#"};
          row.debtAction = validateDirection("income",row);
          return row;
        });
        touched.refundSources = new Set(rows.map(r => r.id));
        replaceRows(active,[],refunds,touched);
      } else {
        const ids = new Set(rows.map(r => r.id));
        const removed = active.cashbook.entries.filter(r => ids.has(r.id));
        // Note-only repayment snapshots have no categories. Invalidate them by
        // bill ID before pruning, including both legs and any refund sources.
        touched.refundSources = new Set(removed.flatMap(r => [r.id,r.refundOf]).filter(Boolean));
        if (removed.length) recycleBin.bills(active,removed);
        const adjustments = rows.filter(r => r.kind === "adjustment");
        replaceRows(active,removed,[],touched,undefined,undefined,adjustments);
        for (const id of new Set(removed.map(r => r.planId).filter(Boolean))) syncPlanAfterBillDeleteOnDraft(active,id);
      }
      validateGroups(active.cashbook.entries);
      validateRefunds(active.cashbook.entries);
      commitBooks(next,touched);
    } catch (error) {
      el("bill-batch-error").textContent = error.message + (error.message.includes("保存") ? "" : " 本次操作未保存。");
      el("bill-batch-error").hidden = false;
      return;
    }
    dismissBillBatch();
    setBillBatch(false);
    notify(action === "refund" ? "已全额退款 " + rows.length + " 笔" : "已删除 " + rows.length + (page === "history" ? " 条" : " 笔"));
  }

  function bindBillBatch() {
    el("bill-batch").onclick = () => setBillBatch(!billSelection);
    el("bill-batch-cancel").onclick = () => setBillBatch(false);
    el("bill-batch-all").onchange = event => {
      for (const line of billLines()) markBill(line,event.target.checked);
      updateBillBar();
    };
    el("bill-batch-delete").onclick = () => askBillBatch("delete");
    el("bill-batch-refund").onclick = () => askBillBatch("refund");
    el("bill-batch-close").onclick = el("bill-batch-dismiss").onclick = dismissBillBatch;
    el("bill-batch-overlay").onclick = event => { if (event.target === event.currentTarget) dismissBillBatch(); };
    el("bill-batch-confirm").onclick = confirmBillBatch;
  }

  const onListPage = () => page === "bills" || page === "history";
  function renderDaySections(rowsList,indexes,totals,history,showDcaPill,dateMode) {
    const dates = new Map();
    for (const row of rowsList) {
      const key = local(new Date(row.at)).slice(0,10);
      if (!dates.has(key)) dates.set(key,[]);
      dates.get(key).push(row);
    }
    let html = "";
    let firstDay = true;
    for (const [day,items] of dates) {
      const date = new Date(day + "T12:00");
      const prefix = dateMode === "ymd" ? date.getFullYear() + " 年 " + (date.getMonth() + 1) + " 月 " :
        dateMode === "md" ? (date.getMonth() + 1) + " 月 " : "";
      const dayTitle = prefix + date.getDate() + ' 日　周' + "日一二三四五六"[date.getDay()];
      const head = firstDay && showDcaPill ?
        '<div class="bk-day-head"><h3>' + dayTitle + '</h3><button type="button" class="bk-dca-pill" data-open-dca-plans>' +
          icon("dca") + '<span>我的定投</span></button></div>' :
        '<h3>' + dayTitle + '</h3>';
      firstDay = false;
      html += '<section class="bk-day">' + head + '<div class="card">';
      for (const row of items) {
        const manual = row.kind === "adjustment";
        const attr = manual ? 'data-movement="' + row.index + '"' : 'data-bill="' + indexes.get(row) + '"';
        const content = manual ? adjustmentContent(row.event) :
          billContent(row,totals.get(row.id),false,false,history?.flow.get(row.id));
        html += '<button class="bk-line" ' + attr + ' data-bill-id="' + row.id + '">' +
          (billSelection ? billCheck : "") + content + '</button>';
      }
      html += '</div></section>';
    }
    return {html,count:dates.size};
  }
  let historyMonthCache = null;
  function historyMonthTitleHtml(key,range) {
    const [yyStr,mmStr] = key.split("-");
    const yy = Number(yyStr), mm = Number(mmStr) - 1;
    let top = (mm + 1) + "月";
    if (range?.custom) {
      const last = daysInMonth(yy,mm);
      const sDay = yy === range.from.y && mm === range.from.m ? range.from.d : 1;
      const eDay = yy === range.to.y && mm === range.to.m ? range.to.d : last;
      if (sDay !== 1 || eDay !== last) {
        top = sDay === eDay ? (mm + 1) + "月" + sDay + "日" :
          (mm + 1) + "月" + sDay + "日～" + eDay + "日";
      }
    }
    return '<strong>' + top + '</strong><small>' + yy + '</small>';
  }
  function toggleHistoryMonth(monthKey,button) {
    if (!isHistoryGrouped() || !monthKey) return;
    const group = button.closest(".bk-month-group");
    const body = group?.querySelector(".bk-month-body");
    const inner = body?.querySelector(".bk-month-body-inner");
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const opening = !isHistoryMonthOpen(monthKey);
    if (isHistoryRange()) {
      if (opening) historyCollapsedRangeMonths.delete(monthKey);
      else historyCollapsedRangeMonths.add(monthKey);
    } else {
      if (opening) historyExpandedMonths.add(monthKey);
      else historyExpandedMonths.delete(monthKey);
    }
    if (reduced || !group || !body || !inner || !historyMonthCache?.months.has(monthKey)) {
      renderBills();
      return;
    }
    const token = String((Number(body.dataset.animToken) || 0) + 1);
    body.dataset.animToken = token;
    button.setAttribute("aria-expanded",String(opening));
    if (opening) {
      const {months,indexes,totals,history} = historyMonthCache;
      inner.innerHTML = renderDaySections(months.get(monthKey),indexes,totals,history,false,"day").html;
      body.hidden = false;
      void body.offsetHeight;
      group.classList.add("is-open");
      if (billSelection) syncBillBatch(false);
    } else {
      group.classList.remove("is-open");
      if (billSelection) {
        for (const line of inner.querySelectorAll(".bk-line")) billSelection.delete(line.dataset.billId);
        updateBillBar();
      }
      const finish = () => {
        if (!body.isConnected || body.dataset.animToken !== token || isHistoryMonthOpen(monthKey)) return;
        body.hidden = true;
        inner.innerHTML = "";
        if (billSelection) syncBillBatch(false);
      };
      body.addEventListener("transitionend",event => {
        if (event.target === body) finish();
      },{once:true});
      setTimeout(finish,260);
    }
  }
  function renderBills() {
    const range = selectedRange();
    const history = page === "history" ? movementRows(range) : null;
    const rows = history?.rows ?? inRange(range);
    const header = el("bills-page").querySelector(".bk-head");
    header.querySelector("[data-book-back]").setAttribute("aria-label",billSelection ? "取消选择" : history ? "返回" : "返回总览");
    header.querySelector("[data-book-open]").hidden = el("bill-import-open").hidden = !!history;
    el("bill-empty").querySelector("[data-book-open]").hidden = !!history;
    for (const id of ["history-clear","history-export"]) {
      el(id).hidden = !history;
      el(id).disabled = !history?.hasHistory || !!billSelection;
    }
    if (history) {
      const exportLabel = range.custom ? "导出动账记录" : "导出所有月份的动账记录";
      el("history-export").setAttribute("aria-label",exportLabel);
      el("history-export").title = exportLabel;
    }
    el("bill-filters").querySelector('[data-filter-kind="adjustment"]').hidden = !history;
    renderBillDates(range);
    summary(el("bill-summary"),rows,history?.scoped ? history.flow : null,!!history);
    el("bill-filters").querySelectorAll("button").forEach(button =>
      button.setAttribute("aria-pressed",button.dataset.filterKind === filterKind));
    const totals = refundTotals();
    const sorted = rows.slice().reverse().sort((a,b) => b.at-a.at);
    const indexes = new Map(entries().map((row,i) => [row,i]));
    let html = "";
    let visibleCount = 0;
    historyMonthCache = null;
    if (isHistoryGrouped()) {
      const monthAll = new Map();
      const monthFiltered = new Map();
      for (const row of sorted) {
        const key = local(new Date(row.at)).slice(0,7);
        if (!monthAll.has(key)) monthAll.set(key,[]);
        monthAll.get(key).push(row);
        if (!filterKind || row.kind === filterKind) {
          if (!monthFiltered.has(key)) monthFiltered.set(key,[]);
          monthFiltered.get(key).push(row);
        }
      }
      visibleCount = monthFiltered.size;
      const trackSet = isHistoryRange() ? historyCollapsedRangeMonths : historyExpandedMonths;
      for (const key of [...trackSet]) {
        if (!monthFiltered.has(key)) trackSet.delete(key);
      }
      historyMonthCache = {months:monthFiltered,indexes,totals,history};
      for (const [key,items] of monthFiltered) {
        const stats = computeFlowTotals(monthAll.get(key),history.scoped ? history.flow : null);
        const expanded = isHistoryMonthOpen(key);
        const netLabel = history.scoped ? "净流入" : "结余";
        const netValue = stats.net < 0 ? signedMoney(stats.net) : money(stats.net);
        const outLabel = history.scoped ? "流出" : "支出";
        const inLabel = history.scoped ? "流入" : "收入";
        const bodyId = "history-month-" + key;
        const innerHtml = expanded ? renderDaySections(items,indexes,totals,history,false,"day").html : "";
        html += '<section class="bk-month-group' + (expanded ? ' is-open' : '') + '" data-history-month="' + key + '">' +
          '<button type="button" class="card bk-month-banner" data-month-toggle="' + key + '" aria-expanded="' + expanded + '" aria-controls="' + bodyId + '">' +
            '<span class="bk-month-ym">' + historyMonthTitleHtml(key,range) + '</span>' +
            '<span class="bk-month-metrics">' +
              '<span class="bk-month-net"><small>' + netLabel + '</small><strong>' + netValue + '</strong></span>' +
              '<span class="bk-month-flow"><span class="bk-flow-item"><em class="bk-flow-out">' + outLabel + '</em> ' + money(stats.expense) + '</span><span class="bk-flow-sep" aria-hidden="true">|</span><span class="bk-flow-item"><em class="bk-flow-in">' + inLabel + '</em> ' + money(stats.income) + '</span></span>' +
            '</span>' +
            '<span class="bk-month-chevron" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M2.8 4.2h6.4L6 8.2Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg></span>' +
          '</button>' +
          '<div class="bk-month-body" id="' + bodyId + '"' + (expanded ? '' : ' hidden') + '>' +
            '<div class="bk-month-body-inner">' + innerHtml + '</div>' +
          '</div>' +
        '</section>';
      }
    } else {
      const filtered = filterKind ? sorted.filter(row => row.kind === filterKind) : sorted;
      const dateMode = billPeriod === "year" || billPeriod === "week" ? "md" : "day";
      const rendered = renderDaySections(filtered,indexes,totals,history,!history,dateMode);
      html = rendered.html;
      visibleCount = rendered.count;
    }
    const entryBar = el("bill-dca-entry-bar");
    if (entryBar) entryBar.hidden = !!history || visibleCount > 0;
    el("bill-days").innerHTML = html;
    el("bill-empty").hidden = visibleCount > 0;
    syncBillBatch(!visibleCount);
  }

  function setInterest(on,value = "") {
    el("interest-toggle").setAttribute("aria-checked",String(on));
    el("book-interest").hidden = !on;
    el("book-interest").value = on ? value : "";
  }
  function isPlanForm() {
    return !!(editingPlanId || batchEditingBills || hasLivePlan(previous) || (kind === "transfer" && dcaEnabled));
  }
  function refundExpense() {
    return refundOf && entries().find(r => r.id === refundOf && r.kind === "expense");
  }
  function renderForm() {
    const repay = kind === "repay";
    const transfer = kind === "transfer" || repay;
    const list = accounts(record());
    const original = refundExpense();
    el("refund-original").hidden = !refundOf;
    const locked = !!original?.account.isLiability;
    const picker = el("book-accounts").querySelector('[data-pick="from"]');
    picker.disabled = locked;
    picker.querySelector('[data-bk-icon="arrow"]').hidden = locked;
    if (locked) from = original.account.id;
    if (!allowed(kind,"from",list.get(from),null,isPlanForm(),original)) from = null;
    if (refundOf) {
      to = null;
      category = original?.categoryId;
      el("refund-preview").innerHTML = original ? billContent(original,refundTotals().get(refundOf),true) : "请选择支出";
    }
    if (!allowed(kind,"to",list.get(to),from)) to = null;
    el("book-accounts").classList.toggle("repay",repay);
    el("book-amount-label").textContent = repay ? "还本：" : "金额：";
    el("book-amount").setAttribute("aria-label",repay ? "还本（元）" : "金额（元）");
    el("interest-row").hidden = !repay;
    el("book-copy").hidden = !previous?.repaymentId;
    el("book-to-label").textContent = repay ? "收款负债" : "转入账户";
    el("book-kinds").querySelectorAll("button").forEach(button =>
      button.setAttribute("aria-pressed",button.dataset.kind === kind));
    el("book-category-row").hidden = transfer || !!refundOf;
    el("book-category").innerHTML = transfer || refundOf ? "" : category ?
      badge(category,kind) + escapeHtml(categoryInfo(kind,category).name) : "请选择" + kinds[kind] + "分类";
    el("book-from-label").textContent = refundOf ? "收款账户" : repay ? "付款资产" : transfer ? "转出账户" : "账户";
    el("book-to-row").hidden = !transfer;
    el("book-swap").hidden = !transfer || repay || !!list.get(from)?.isLiability;
    renderDcaControls();
    for (const [id,key] of [[from,"from"],[to,"to"]]) {
      const account = list.get(id);
      const field = el("book-" + key);
      const isMixedUnedited = Boolean(batchEditMeta) &&
        (key === "from" ? (batchEditMeta.mixedFrom && !batchEditMeta.dirty.from) : (batchEditMeta.mixedTo && !batchEditMeta.dirty.to));
      const original = previous || currentEditingPlan();
      const old = key === "from" ? original?.account : original?.to;
      const deleted = !account && validPositionId(old?.id) && !list.has(old.id);
      const placeholder = refundOf ? "请选择收款账户" : repay ? (key === "from" ? "请选择付款资产" : "请选择收款负债") :
        transfer ? (key === "from" ? "请选择转出账户" : "请选择转入资产") :
        kind === "expense" ? "请选择付款账户" : "请选择具体资产";
      field.textContent = isMixedUnedited ? "各不相同（保留原账户）" :
        deleted ? "原账户已删除" : account ? account.name : placeholder;
      if (!isMixedUnedited && (account || (!id && isCategoryId(old?.id)))) {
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
      if (row.refundOf) continue;
      if (!lastFrom && row.account?.id && list.has(row.account.id)) lastFrom = row.account.id;
      if (!lastTo && row.to?.id && list.has(row.to.id)) lastTo = row.to.id;
      if (row.kind === "expense" && !cats.expense && validCategoryId("expense",row.categoryId,rec.cashbook.categories)) cats.expense = row.categoryId;
      if (row.kind === "income" && !cats.income && validCategoryId("income",row.categoryId,rec.cashbook.categories)) cats.income = row.categoryId;
      if (lastFrom && lastTo && cats.expense && cats.income) break;
    }
    return {from:lastFrom,to:lastTo,categories:cats};
  }
  let editingPlanId = null;
  let editingPlanSnap = null;
  let viewingPlanId = null;
  let batchEditingBills = null;
  let batchEditMeta = null;
  let dcaBillBatching = false;
  const dcaSelectedBillIds = new Set();

  function currentEditingPlan() {
    if (!editingPlanId) return null;
    return (record().cashbook.plans || []).find(p => p.id === editingPlanId) || null;
  }
  function syncPlanAfterBillDeleteOnDraft(active,planId) {
    if (!planId) return;
    const plansList = active.cashbook.plans || [];
    const targetPlan = plansList.find(p => p.id === planId);
    if (!targetPlan) return;
    const linked = active.cashbook.entries
      .filter(e => e.planId === planId)
      .sort((a,b) => slotTimestamp(a,targetPlan) - slotTimestamp(b,targetPlan));
    const doneCount = linked.length + (targetPlan.legacyUnlinked || 0);
    // Linked bills cover only the post-upgrade part of a legacy plan.
    const firstSlotAt = linked.length && !targetPlan.legacyUnlinked ? slotTimestamp(linked[0],targetPlan) : targetPlan.startAt;
    const lastSlotAt = linked.length ? slotTimestamp(linked[linked.length - 1],targetPlan) : firstSlotAt;
    if (planStatus(targetPlan) === "ended_locked") {
      // Ended & locked plans stay locked even if historical bills are deleted.
      active.cashbook.plans = plansList.map(p => p.id !== planId ? p : {
        ...p,doneCount,startAt:firstSlotAt,active:false,stopReason:"completed",endedAt:targetPlan.endedAt
      });
      return;
    }
    const nextStartAt = linked.length || targetPlan.legacyUnlinked ? firstSlotAt : (targetPlan.nextAt || targetPlan.startAt);
    let nextAt = targetPlan.nextAt;
    let activeFlag = targetPlan.active;
    let stopReason = targetPlan.stopReason ?? (activeFlag ? null : "paused");
    let endedAt = targetPlan.endedAt ?? null;
    if (targetPlan.repeatMode === "custom" && targetPlan.totalCount !== null) {
      if (doneCount < targetPlan.totalCount) {
        if (stopReason === "completed") {
          stopReason = "paused";
          endedAt = null;
          nextAt = nextResumeTime({...targetPlan,startAt:nextStartAt,stopReason:"paused",endedAt:null},targetPlan.freq,targetPlan.day);
        } else if (activeFlag && (!nextAt || (linked.length && nextAt <= lastSlotAt))) {
          nextAt = nextDcaTime(lastSlotAt,targetPlan.freq,targetPlan.day);
        }
      } else if (linked.length) {
        endedAt = lastSlotAt;
      }
    }
    active.cashbook.plans = plansList.map(p => p.id !== planId ? p : {
      ...p,doneCount,startAt:nextStartAt,nextAt,active:activeFlag,stopReason,endedAt
    });
  }
  function isEditingLocked() {
    const plan = currentEditingPlan();
    return Boolean(plan) && planStatus(plan) === "ended_locked";
  }
  function openBatchEditBills(rows) {
    setInterest(false);
    if (!rows || !rows.length) return;
    el("toast").hidden = true;
    origin = "dcaPlans";
    previous = null;
    editingPlanId = null;
    editingPlanSnap = null;
    batchEditingBills = rows.map(r => r.id);
    const uniqueAmounts = new Set(rows.map(r => r.amount));
    const uniqueFroms = new Set(rows.map(r => r.account?.id || ""));
    const uniqueTos = new Set(rows.map(r => r.to?.id || ""));
    const mixedAmount = uniqueAmounts.size > 1;
    const mixedFrom = uniqueFroms.size > 1;
    const mixedTo = uniqueTos.size > 1;
    const initialAmountStr = mixedAmount ? "" : (rows[0].amount / 100).toFixed(2);
    batchEditMeta = {
      mixedAmount,mixedFrom,mixedTo,initialAmountStr,
      dirty:{amount:false,from:false,to:false}
    };
    kind = "transfer";
    const first = rows[0];
    const list = accounts(record());
    from = !mixedFrom && validPositionId(first.account?.id) && list.has(first.account.id) ? first.account.id : null;
    to = !mixedTo && validPositionId(first.to?.id) && list.has(first.to.id) && first.to.id !== from ? first.to.id : null;
    selectedCategories = {};
    category = null;
    focusGroup = null;
    collapsed.clear();
    dcaEnabled = false;
    el("book-kinds").hidden = true;
    el("book-time-row").hidden = true;
    el("book-note-row").hidden = true;
    el("book-title").textContent = "批量编辑（" + rows.length + " 笔）";
    el("book-delete").hidden = true;
    el("book-again").hidden = true;
    el("book-amount").value = initialAmountStr;
    el("book-amount").placeholder = mixedAmount ? "各不相同（留空保留原值）" : "0.00";
    el("book-date").value = local(new Date(first.at));
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = "";
    renderForm();
    showPage("book");
  }
  function openEditPlan(plan) {
    setInterest(false);
    if (!plan) return;
    const live = (record().cashbook.plans || []).find(p => p.id === plan.id) || plan;
    el("toast").hidden = true;
    origin = "dcaPlans";
    previous = null;
    editingPlanId = live.id;
    batchEditingBills = null;
    batchEditMeta = null;
    el("book-amount").placeholder = "0.00";
    el("book-time-row").hidden = false;
    el("book-note-row").hidden = false;
    kind = "transfer";
    from = validPositionId(live.account.id) ? live.account.id : null;
    to = validPositionId(live.to.id) ? live.to.id : null;
    selectedCategories = {};
    category = null;
    focusGroup = null;
    collapsed.clear();
    dcaEnabled = true;
    dcaFreq = live.freq;
    dcaDay = clampDcaDay(live.freq,live.day);
    dcaRepeatMode = live.repeatMode === "custom" ? "custom" : "forever";
    dcaRepeatCount = live.totalCount || 12;
    const startDateStr = local(new Date(live.startAt || live.nextAt)).slice(0,10);
    const [eh,em] = planExecHourMin(live);
    const timeStr = pad2(eh) + ":" + pad2(em);
    editingPlanSnap = {
      startDateStr,timeStr,freq:dcaFreq,day:dcaDay,
      repeatMode:dcaRepeatMode,totalCount:dcaRepeatMode === "custom" ? dcaRepeatCount : null
    };
    el("book-kinds").hidden = true;
    el("book-title").textContent = "编辑定投";
    el("book-delete").hidden = true;
    el("book-again").hidden = true;
    el("book-amount").value = (live.amount / 100).toFixed(2);
    el("book-date").value = startDateStr + "T" + timeStr;
    displayDate();
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = live.note || "";
    renderForm();
    showPage("book");
  }
  function openRestartPlan(plan) {
    setInterest(false);
    if (!plan) return;
    el("toast").hidden = true;
    origin = "dcaPlans";
    previous = null;
    editingPlanId = null;
    editingPlanSnap = null;
    batchEditingBills = null;
    batchEditMeta = null;
    el("book-amount").placeholder = "0.00";
    el("book-time-row").hidden = false;
    el("book-note-row").hidden = false;
    kind = "transfer";
    const list = accounts(record());
    const validFrom = validPositionId(plan.account.id) && list.has(plan.account.id) ? plan.account.id : null;
    const validTo = validPositionId(plan.to.id) && list.has(plan.to.id) && plan.to.id !== validFrom ? plan.to.id : null;
    from = validFrom;
    to = validTo;
    selectedCategories = {};
    category = null;
    focusGroup = null;
    collapsed.clear();
    dcaEnabled = true;
    dcaFreq = plan.freq;
    dcaDay = clampDcaDay(plan.freq,plan.day);
    dcaRepeatMode = plan.repeatMode === "custom" ? "custom" : "forever";
    dcaRepeatCount = plan.totalCount || 12;
    el("book-kinds").hidden = false;
    el("book-title").textContent = "重新开始定投";
    el("book-delete").hidden = true;
    el("book-again").hidden = false;
    el("book-amount").value = (plan.amount / 100).toFixed(2);
    el("book-date").value = local(new Date());
    displayDate();
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = plan.note || "";
    renderForm();
    showPage("book");
    if (!validFrom || !validTo) notify("原定投账户已失效，请重新选择账户");
  }
  function openNewDca() {
    setInterest(false);
    el("toast").hidden = true;
    if (page !== "book") { origin = page; originScroll = window.scrollY; }
    previous = null;
    editingPlanId = null;
    editingPlanSnap = null;
    batchEditingBills = null;
    batchEditMeta = null;
    el("book-amount").placeholder = "0.00";
    el("book-kinds").hidden = false;
    el("book-time-row").hidden = false;
    el("book-note-row").hidden = false;
    kind = "transfer";
    const defaults = lastUsedDefaults(record());
    from = defaults?.from || null;
    to = defaults?.to && defaults.to !== from ? defaults.to : null;
    selectedCategories = {...(defaults?.categories || {})};
    category = null;
    focusGroup = null;
    collapsed.clear();
    dcaEnabled = true;
    dcaFreq = "weekly";
    dcaDay = 1;
    dcaRepeatMode = "forever";
    dcaRepeatCount = 12;
    el("book-title").textContent = "新增定投";
    el("book-delete").hidden = true;
    el("book-again").hidden = false;
    el("book-amount").value = "";
    el("book-date").value = local(new Date());
    displayDate();
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = "";
    renderForm();
    showPage("book");
    el("book-amount").focus({preventScroll:true});
  }
  function openEntry(row = null,again = false,preset = null,group = null,expense = null) {
    refundOf = row?.refundOf || expense?.id || null;
    const pair = groupFor(entries(),row);
    if (row?.repaymentId) row = pair.find(r => r.debtAction === "repay");
    const fee = pair.find(r => r.repaymentId && r.kind === "expense");
    setInterest(!!fee,fee ? (fee.amount / 100).toFixed(2) : "");
    el("toast").hidden = true;
    if (page !== "book") { origin = page; originScroll = window.scrollY; }
    previous = row;
    editingPlanId = null;
    editingPlanSnap = null;
    batchEditingBills = null;
    batchEditMeta = null;
    el("book-amount").placeholder = "0.00";
    el("book-kinds").hidden = !!refundOf || hasLivePlan(row);
    el("book-time-row").hidden = false;
    el("book-note-row").hidden = false;
    if (!again) {
      kind = refundOf ? "income" : row?.repaymentId ? "repay" : row?.kind || "expense";
      const defaults = row ? null : lastUsedDefaults(record());
      // Default once. Rerendering a refund must preserve the chosen recipient.
      from = refundOf ? (row ?? expense).account.id :
        validPositionId(row?.account.id) ? row.account.id : (preset || defaults?.from || null);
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
    el("book-title").textContent = refundOf ? (row ? "修改退款" : "退款") : row ? "修改账单" : "记一笔";
    el("book-delete").hidden = !row;
    el("book-again").hidden = !!row || !!refundOf;
    el("book-amount").value = row ? (row.amount / 100).toFixed(2) : "";
    const now = local(new Date());
    el("book-date").value = row ? local(new Date(row.at)) :
      !refundOf && origin === "bills" && billAnchor ?
        local(new Date(Math.max(+new Date(1970,0,1),selectedRange().start))).slice(0,10) + "T" + now.slice(11) : now;
    displayDate();
    if (typeof setInlinePicker === "function") setInlinePicker("");
    el("book-note").value = row?.note ?? (refundOf ? "#退款#" : "");
    renderForm();
    showPage("book");
    if (!row && !group) el("book-amount").focus({preventScroll:true});
  }
  function leaveEntry() {
    refundOf = null;
    el("refund-original").hidden = true;
    setInterest(false);
    const wasPlan = Boolean(editingPlanId) || Boolean(batchEditingBills);
    editingPlanId = null;
    editingPlanSnap = null;
    batchEditingBills = null;
    batchEditMeta = null;
    el("book-amount").placeholder = "0.00";
    el("book-kinds").hidden = false;
    el("book-time-row").hidden = false;
    el("book-note-row").hidden = false;
    showPage(origin);
    if (origin === "bills") renderBills();
    if (origin === "dcaPlans" || wasPlan) renderDcaPlans();
    if (origin === "history") renderMovementHistory();
    previous = null;
    window.scrollTo(0,originScroll);
  }
  function submit(action) {
    if (action === "delete" ? !pendingDelete || el("book-overlay").hidden : page !== "book") return;
    try {
      if (action === "delete") {
        bookkeeping.deleteBill(pendingDelete);
        pendingDelete = null;
        hideDialog("book-overlay");
        if (page === "book") leaveEntry();
        else if (onListPage()) renderBills();
        else renderDcaPlans();
        notify("账单已删除，余额已还原");
        return;
      }
      if (isEditingLocked()) {
        leaveEntry();
        notify("定投已结束！");
        return;
      }
      if (batchEditingBills) {
        const ids = [...batchEditingBills];
        const meta = batchEditMeta || {mixedAmount:false,mixedFrom:false,mixedTo:false,initialAmountStr:"",dirty:{amount:false,from:false,to:false}};
        const rawAmountStr = el("book-amount").value.trim();
        const amountChanged = meta.dirty.amount || rawAmountStr !== meta.initialAmountStr;
        const fromChanged = meta.dirty.from;
        const toChanged = meta.dirty.to;
        if (!amountChanged && !fromChanged && !toChanged) {
          setDcaBillBatchMode(false);
          leaveEntry();
          notify("未修改任何字段");
          return;
        }
        let parsedAmount = null;
        if (amountChanged) {
          parsedAmount = parseFixed(rawAmountStr,maxAmount,true);
          if (!parsedAmount) throw Error("请输入大于零的金额，最多两位小数。");
        }
        const list = accounts(record());
        const snapPick = (id,label) => {
          if (!validPositionId(id) || !list.has(id)) throw Error("请选择有效的" + label + "。");
          return accountSnapshot(list.get(id));
        };
        const newFrom = fromChanged ? snapPick(from,"转出账户") : null;
        const newTo = toChanged ? snapPick(to,"转入账户") : null;
        const next = copy(state), active = next[state.mode], touched = new Set();
        let count = 0;
        for (const id of ids) {
          const live = active.cashbook.entries.find(r => r.id === id);
          if (!live) continue;
          if (live.kind !== "transfer" || live.repaymentId || !live.planId) throw Error("所选记录包含非转账账单，无法按转账批量编辑。");
          const rowFrom = newFrom || live.account;
          const rowTo = newTo || live.to;
          if (!rowFrom || !rowTo || rowFrom.id === rowTo.id) throw Error("转入和转出账户不能相同。");
          const updated = {
            ...live,
            kind:"transfer",
            amount:amountChanged ? parsedAmount : live.amount,
            account:rowFrom,
            to:rowTo
          };
          applyPost(active,live,updated,touched);
          count++;
        }
        commitBooks(next,touched);
        setDcaBillBatchMode(false);
        leaveEntry();
        notify("已批量更新 " + count + " 笔账单");
        return;
      }
      const amount = parseFixed(el("book-amount").value,maxAmount,true);
      const repay = kind === "repay";
      const transfer = repay || kind === "transfer";
      const interest = repay && !el("book-interest").hidden ? parseFixed(el("book-interest").value,maxAmount,true) : 0;
      // A zero amount would otherwise reject the input or remove the fee
      // before validateRefunds can compare it with the refunded total.
      if (previous && ((kind === "expense" && amount === 0) || (repay && interest === 0))) {
        const expense = groupFor(entries(),previous).find(row => row.kind === "expense");
        const refunded = expense && refundTotals().get(expense.id);
        if (refunded) {
          notify((kind === "expense" ? "支出" : "利息") + "金额不能低于累计退款 " + money(refunded));
          return;
        }
      }
      if (!amount) throw Error("请输入大于零的金额，最多两位小数。");
      if (interest === null || interest + amount > maxAmount) throw Error("请填写有效利息，最多两位小数，本息合计不能超限。");
      if (!transfer && !category) throw Error("请选择" + kinds[kind] + "分类。");
      const list = accounts(record());
      if (previous && [previous.account,previous.to].some(a => validPositionId(a?.id) && !list.has(a.id))) {
        throw Error("原账户已删除，无法调整这笔账的余额。");
      }
      function snapshot(id,old) {
        if (!validPositionId(id) || !list.has(id)) throw Error(repay ? "请选择付款资产和收款负债。" :
          transfer ? "请选择转出账户和转入资产。" : "请选择记账账户。");
        if (old && old.id === id && list.has(id)) return {...old};
        return accountSnapshot(list.get(id));
      }
      if (refundOf && !list.has(from)) throw Error(refundExpense()?.account.isLiability ?
        "原负债账户已删除，无法原路退款。" : "请选择有效的退款收款账户。");
      const account = snapshot(from,previous?.account);
      const target = transfer ? snapshot(to,previous?.to) : null;
      if (target?.id === account.id) throw Error("转入和转出账户不能相同。");
      const input = el("book-date").value;
      // The picker shows minutes. Keep seconds on unchanged edits and ensure
      // a new bill follows any account created earlier in the same minute.
      const at = previous && input === local(new Date(previous.at)) ? previous.at :
        !isPlanForm() && input === local(new Date()) ? Date.now() : new Date(input).getTime();
      if (!Number.isFinite(at) || at < 0 || at >= 253402214400000 || local(new Date(at)) !== input) throw Error("请选择有效的记账时间。");
      const useDca = kind === "transfer" && !previous && (dcaEnabled || Boolean(editingPlanId));
      if ((useDca || hasLivePlan(previous)) && (list.get(from)?.isLiability || list.get(to)?.isLiability)) throw Error("定投仅支持资产账户。");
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
      if (editingPlanId) {
        const livePlan = currentEditingPlan();
        if (!livePlan) throw Error("定投计划已删除，请返回刷新。");
        const status = planStatus(livePlan);
        if (status === "ended_locked") {
          leaveEntry();
          notify("定投已结束！");
          return;
        }
        const snap = editingPlanSnap || {};
        const origStartDate = snap.startDateStr || local(new Date(livePlan.startAt || livePlan.nextAt)).slice(0,10);
        const origTimeStr = snap.timeStr || pad2(planExecHourMin(livePlan)[0]) + ":" + pad2(planExecHourMin(livePlan)[1]);
        const newStartDate = input.slice(0,10);
        const newTimeStr = input.slice(11,16);
        const dateChanged = newStartDate !== origStartDate;
        const timeChanged = newTimeStr !== origTimeStr;
        const clampedDay = clampDcaDay(dcaFreq,dcaDay);
        if (!dateChanged && dcaRepeatMode === "custom" && totalCount < livePlan.doneCount) {
          throw Error("重复次数不能小于已执行次数（" + livePlan.doneCount + " 次）。");
        }
        if (dateChanged) {
          if (status === "paused") {
            throw Error("暂停中的定投暂不支持修改起始日期，请先继续定投后再修改。");
          }
          if (livePlan.legacyUnlinked > 0) {
            throw Error("该定投存在 " + livePlan.legacyUnlinked + " 笔旧版未关联历史记录，为避免重复记账，暂不支持直接修改起始日期。");
          }
          const ok = window.confirm("修改起始日期会调整整个定投的起止时间，关联账单也会随之变化（保留重叠日期的原有账单与手工修改，撤销区间外旧账单并补记新增到期账单）。确定继续？");
          if (!ok) return;
          const now = Date.now();
          const newFirstAt = isCnWorkday(new Date(at)) ? at : nextWorkdayTime(at);
          const dueSlots = [];
          let cursor = newFirstAt;
          const maxRebuildSlots = 5000;
          const cap = totalCount !== null ? Math.min(totalCount,maxRebuildSlots) : maxRebuildSlots;
          while (cursor <= now && dueSlots.length < cap) {
            dueSlots.push({at:cursor,slotKey:local(new Date(cursor)).slice(0,10)});
            cursor = nextDcaTime(cursor,dcaFreq,clampedDay);
          }
          if (cursor <= now && (totalCount === null || dueSlots.length < totalCount)) {
            throw Error("起始日期跨度过大，超过单次重建上限，请调近起始日期。");
          }
          const dueSlotSet = new Set(dueSlots.map(s => s.slotKey));
          const next = copy(state), active = next[state.mode], touched = new Set();
          // 1. Revert existing bills outside the full new due range on one atomic draft
          const existingIds = active.cashbook.entries
            .filter(r => r.planId === livePlan.id)
            .filter(r => !dueSlotSet.has(r.planSlot || local(new Date(r.at)).slice(0,10)))
            .map(r => r.id);
          for (const id of existingIds) {
            const liveRow = active.cashbook.entries.find(r => r.id === id);
            if (liveRow) applyPost(active,liveRow,null,touched);
          }
          // 2. Post missing due bills on the same atomic draft (preserving kept bills & manual edits)
          const keptBills = active.cashbook.entries.filter(r => r.planId === livePlan.id);
          const keptSlotSet = new Set(keptBills.map(r => r.planSlot || local(new Date(r.at)).slice(0,10)));
          let actualCount = keptBills.length;
          for (const slot of dueSlots) {
            if (keptSlotSet.has(slot.slotKey)) continue;
            if (totalCount !== null && actualCount >= totalCount) break;
            const draftAccounts = accounts(active);
            const src = draftAccounts.get(account.id);
            const dst = draftAccounts.get(target.id);
            if (!src || !dst) throw Error("所选账户不可用，请重新选择账户。");
            if (src.balance < amount) {
              throw Error("「" + src.name + "」余额不足，无法补记 " + slot.slotKey + " 的定投（当前可用 " + money(src.balance) + "），本次修改未生效。");
            }
            applyPost(active,null,{
              kind:"transfer",amount,at:slot.at,planId:livePlan.id,planSlot:slot.slotKey,
              account:{id:src.item.id,name:src.path},
              to:{id:dst.item.id,name:dst.path},
              note:userNote ? userNote + "（定投）" : "定投"
            },touched);
            keptSlotSet.add(slot.slotKey);
            actualCount++;
          }
          const planTimeRef = {...livePlan,execTime:newTimeStr};
          const finalLinked = active.cashbook.entries
            .filter(r => r.planId === livePlan.id)
            .sort((a,b) => slotTimestamp(a,planTimeRef) - slotTimestamp(b,planTimeRef));
          const newDoneCount = finalLinked.length;
          const isCompleted = totalCount !== null && newDoneCount >= totalCount;
          const lastAt = finalLinked.length ? slotTimestamp(finalLinked[finalLinked.length - 1],planTimeRef) : newFirstAt;
          const nextAt = isCompleted ? lastAt : cursor;
          const resumeFromGrace = status === "completed_grace" && (totalCount === null || newDoneCount < totalCount);
          const nextActive = isCompleted ? false : (resumeFromGrace ? true : livePlan.active);
          const nextStopReason = isCompleted ? "completed" : (nextActive ? null : "paused");
          const nextEndedAt = isCompleted ? lastAt : null;
          active.cashbook.plans = (active.cashbook.plans || []).map(p => {
            if (p.id !== livePlan.id) return p;
            const updated = {
              ...p,amount,account,to:target,note:userNote,
              freq:dcaFreq,day:clampedDay,
              repeatMode:dcaRepeatMode,totalCount,doneCount:newDoneCount,
              startAt:newFirstAt,nextAt,execTime:newTimeStr,
              active:nextActive,stopReason:nextStopReason,endedAt:nextEndedAt
            };
            delete updated.lastError;
            return updated;
          });
          commitBooks(next,touched);
          leaveEntry();
          if (nextActive && newFirstAt > now) {
            const fd = new Date(newFirstAt);
            notify("已设置定投，将于" + (fd.getMonth() + 1) + "月" + fd.getDate() + "日开始记账");
          } else {
            notify("已更新定投起止时间及关联账单");
          }
          return;
        }
        // Date NOT changed: merge onto FRESH livePlan so background executions are never clobbered!
        const newTimeDate = new Date(at);
        const nh = newTimeDate.getHours(), nm = newTimeDate.getMinutes();
        const cycleChanged = dcaFreq !== (snap.freq ?? livePlan.freq) || clampedDay !== (snap.day ?? livePlan.day);
        let nextActive = livePlan.active;
        let nextStopReason = livePlan.stopReason || (livePlan.active ? null : "paused");
        let nextEndedAt = livePlan.endedAt || null;
        let nextStartAt = livePlan.startAt;
        let nextAt = livePlan.nextAt;
        if (timeChanged && nextAt) {
          const nd = new Date(nextAt);
          nd.setHours(nh,nm,0,0);
          nextAt = nd.getTime();
        }
        if (status === "completed_grace" && (totalCount === null || totalCount > livePlan.doneCount)) {
          nextActive = true;
          nextStopReason = null;
          nextEndedAt = null;
          nextAt = nextResumeTime({...livePlan,nextAt,execTime:newTimeStr},dcaFreq,clampedDay);
        } else if (nextActive && cycleChanged) {
          if (livePlan.doneCount === 0) {
            const ad = new Date(livePlan.startAt || nextAt || Date.now());
            ad.setHours(nh,nm,0,0);
            nextAt = ad.getTime() >= Date.now() ?
              firstSlotOnOrAfter(ad.getTime(),dcaFreq,clampedDay) :
              nextResumeTime({...livePlan,nextAt:ad.getTime(),execTime:newTimeStr},dcaFreq,clampedDay);
            nextStartAt = nextAt;
          } else {
            const anchor = Math.max(Date.now() - 1000,livePlan.startAt);
            const ad = new Date(anchor);
            ad.setHours(nh,nm,0,0);
            nextAt = nextDcaTime(ad.getTime(),dcaFreq,clampedDay);
          }
        }
        if (totalCount !== null && livePlan.doneCount >= totalCount) {
          nextActive = false;
          nextStopReason = "completed";
          nextEndedAt = nextEndedAt || Date.now();
        }
        const next = copy(state), active = next[state.mode], touched = new Set();
        active.cashbook.plans = (active.cashbook.plans || []).map(p => {
          if (p.id !== livePlan.id) return p;
          const updated = {
            ...p,amount,account,to:target,note:userNote,
            freq:dcaFreq,day:clampedDay,
            repeatMode:dcaRepeatMode,totalCount,startAt:nextStartAt,nextAt,execTime:newTimeStr,
            active:nextActive,stopReason:nextStopReason,endedAt:nextEndedAt
          };
          delete updated.lastError;
          return updated;
        });
        let postedNow = false;
        if (nextActive && nextAt && nextAt <= Date.now()) {
          const beforeCount = active.cashbook.entries.length;
          runDueForPlanOnDraft(active,livePlan.id,touched,Date.now());
          postedNow = active.cashbook.entries.length > beforeCount;
        }
        commitBooks(next,touched);
        leaveEntry();
        notify(postedNow ? "已更新定投计划并补记到期定投" :
          (status === "completed_grace" && nextActive ? "已继续定投" : "已更新定投计划"));
        return;
      }
      const now = Date.now();
      const effectiveFirstAt = useDca ? (isCnWorkday(new Date(at)) ? at : nextWorkdayTime(at)) : at;
      const deferFirstBill = useDca && effectiveFirstAt > now;
      const newDcaId = useDca ? newPlanId() : null;
      const keepPlanLink = kind === "transfer" && hasLivePlan(previous);
      const linkedPlanId = newDcaId || (keepPlanLink ? previous.planId : null);
      const billAt = useDca ? effectiveFirstAt : at;
      const planSlot = useDca ? local(new Date(effectiveFirstAt)).slice(0,10) : (keepPlanLink ? previous?.planSlot : undefined);
      const row = {kind:repay ? "transfer" : kind,amount,at:billAt,...(target ? {} : {categoryId:category}),
        ...(refundOf ? {refundOf} : {}),
        ...(linkedPlanId ? {planId:linkedPlanId} : {}),
        ...(linkedPlanId && planSlot ? {planSlot} : {}),
        account,to:target,note:userNote};
      const next = copy(state), active = next[state.mode], touched = new Set();
      if (!deferFirstBill) applyPost(active,previous,row,touched,kind,interest);
      if (!previous && !refundOf) {
        const prevLast = active.cashbook.last || {};
        const prevCats = prevLast.categories || {};
        active.cashbook.last = {
          from:account.id,
          to:target ? target.id : (prevLast.to || null),
          categories:{
            expense:kind === "expense" ? category : (prevCats.expense || null),
            income:kind === "income" ? category : (prevCats.income || null)
          }
        };
      }
      let firstWorkdayAt = null;
      if (useDca) {
        const clampedDay = clampDcaDay(dcaFreq,dcaDay);
        const execTime = input.slice(11,16);
        if (deferFirstBill) {
          firstWorkdayAt = effectiveFirstAt;
          const plan = {
            id:newDcaId,amount,account,to:target,note:userNote,
            freq:dcaFreq,day:clampedDay,
            repeatMode:dcaRepeatMode,totalCount,doneCount:0,
            startAt:firstWorkdayAt,nextAt:firstWorkdayAt,execTime,
            active:true,stopReason:null,endedAt:null
          };
          active.cashbook.plans = [...(active.cashbook.plans || []),plan];
        } else {
          const singleDone = totalCount !== null && totalCount <= 1;
          const plan = {
            id:newDcaId,amount,account,to:target,note:userNote,
            freq:dcaFreq,day:clampedDay,
            repeatMode:dcaRepeatMode,totalCount,doneCount:1,
            startAt:effectiveFirstAt,nextAt:singleDone ? effectiveFirstAt : nextDcaTime(effectiveFirstAt,dcaFreq,clampedDay),
            execTime,active:!singleDone,stopReason:singleDone ? "completed" : null,endedAt:singleDone ? effectiveFirstAt : null
          };
          active.cashbook.plans = [...(active.cashbook.plans || []),plan];
        }
      }
      commitBooks(next,touched);
      el("book-error").textContent = "";
      if (origin === "bills") {
        selectBillDate(new Date(at));
        filterKind = "";
      }
      if (action === "again") openEntry(null,true);
      else leaveEntry();
      if (useDca && deferFirstBill && firstWorkdayAt) {
        const fd = new Date(firstWorkdayAt);
        notify("已设置定投，将于" + (fd.getMonth() + 1) + "月" + fd.getDate() + "日开始记账");
      } else if (useDca) {
        const repeatText = dcaRepeatMode === "forever" ? "永久" : "共 " + totalCount + " 次";
        notify("已开启定投（" + dcaCycleLabel(dcaFreq,dcaDay) + " · " + repeatText + "），首笔 " + money(amount) + " 已记账");
      } else {
        notify("已记录" + (row.refundOf ? "退款" : repay ? "还本" : kinds[kind]) + " " + money(amount) + (interest ? "，利息 " + money(interest) : ""));
      }
    } catch (error) {
      if (error.refundLimit) {
        el("book-error").textContent = "";
        notify(error.message);
        return;
      }
      el(action === "delete" ? "book-delete-error" : "book-error").textContent = error.message;
    }
  }

  const pickingAccount = () => picking === "from" || picking === "to";
  let editingAccounts = false, accountDraft = null;
  const searchCollapsed = new Set();
  const accountFolds = () => el("book-search").value.trim() ? searchCollapsed : collapsed;
  function accountTargets(current) {
    if (current) return nodes.filter(n => n.isLiability === current.isLiability);
    const other = picking === "from" ? to : from;
    const original = refundExpense();
    return nodes.filter(n => allowed(kind,picking,{id:"new",isLiability:n.isLiability},other,isPlanForm(),original));
  }

  function showAccountEditor(id) {
    const current = accounts(record()).get(id);
    if (id && !current) return notify("账户已变更，请重新选择。");
    const targets = accountTargets(current);
    const preferred = current?.node.id || (picking === "from" && focusGroup);
    const target = targets.find(n => n.id === preferred);
    if (!targets.length) return;
    accountDraft = {id,category:target?.id || "",symbol:record().cashbook.accountIcons?.[id] || "",
      title:el("book-picker-title").textContent,scroll:el("book-options").scrollTop};
    el("book-picker-title").textContent = id ? "编辑账户" : "新增账户";
    for (const key of ["book-category-tools","book-options","book-hint"]) el(key).hidden = true;
    el("account-editor").hidden = false;
    el("account-error").textContent = "";
    el("account-save").disabled = false;
    el("account-name").value = current?.name || "";
    el("account-initial-row").hidden = !!id;
    el("account-initial").value = "";
    el("account-allocate").checked = false;
    el("account-art").innerHTML = Object.entries(bookArt.accountIcons).map(([key,art]) =>
      '<button type="button" data-account-art="' + key + '">' +
      bookArt.accountBadge("",null,byId,"",key) + escapeHtml(art.label) + '</button>').join("");
    syncAccountTarget();
    el("account-editor").querySelector(".bk-editor-body").scrollTop = 0;
    el(id ? "book-picker-title" : "account-name").focus({preventScroll:true});
  }

  function syncAccountTarget() {
    const node = byId[accountDraft.category];
    el("account-category").firstElementChild.textContent = node ? importCategoryPath(node.id) : "选择资产分类";
    el("account-initial-row").firstElementChild.textContent = node?.isLiability ? "初始欠额（元）" : "初始金额（元）";
    el("account-allocate-row").hidden = !!accountDraft.id || !node ||
      (record().amounts[node.id] || 0) === positionTotal(node.id,record().positions);
    el("account-allocate").checked = !el("account-allocate-row").hidden;
    syncAccountArt();
  }

  function syncAccountArt() {
    if (!accountDraft) return;
    const {symbol,category} = accountDraft;
    el("account-preview").innerHTML = bookArt.accountBadge(positionName(el("account-name").value),
      byId[category],byId,icon("wallet"),symbol);
    el("account-auto-icon").setAttribute("aria-pressed",String(!symbol));
    for (const button of el("account-art").children) {
      button.setAttribute("aria-pressed",String(button.dataset.accountArt === symbol));
    }
  }

  function closeAccountEditor() {
    closeImportCategoryMenu();
    imageRequest++;
    const {id,title,scroll} = accountDraft;
    accountDraft = null;
    el("account-editor").hidden = true;
    el("book-picker-title").textContent = title;
    el("book-category-tools").hidden = el("book-options").hidden = false;
    renderAccounts();
    el("book-options").scrollTop = scroll;
    (el("book-options").querySelector('[data-account="' + id + '"]') || el("book-picker-title")).focus({preventScroll:true});
  }

  function saveAccount(event) {
    event.preventDefault();
    if (!accountDraft || el("account-save").disabled) return;
    const {id,category:target,symbol} = accountDraft;
    const current = accounts(record()).get(id);
    const name = positionName(el("account-name").value);
    try {
      if (!name || name.length > 64) throw Error("请输入 1 到 64 个字符的账户名称。");
      if (id && !current) throw Error("账户已变更，请重新选择。");
      const node = accountTargets(current).find(n => n.id === target);
      if (!node) throw Error("请选择有效的资产分类。");
      const next = copy(state), active = next[state.mode];
      if (activePositions(target,active.positions).some(p => p.id !== id && positionKey(p.name) === positionKey(name))) {
        throw Error("该分类已有同名账户，请修改名称。");
      }
      const itemId = id || newPositionId();
      const icons = active.cashbook.accountIcons ??= {};
      if (symbol) icons[itemId] = symbol;
      else delete icons[itemId];
      if (!Object.keys(icons).length) delete active.cashbook.accountIcons;
      const source = current?.node.id;
      if (id && source !== target) {
        checkDraft(active,source);
        checkDraft(active,target);
        const moves = [{itemId,source,target,...(name !== current.name ? {name,oldName:current.name} : {})}];
        const scope = applyTransfers(next,moves);
        saveTransfers(next,scope);
        recordTransferEdit(moves);
      } else if (!id || current.name !== name) {
        checkDraft(active,target);
        const snapshot = captureAmountDraft();
        snapshot.autoCategories = new Set([target]);
        const before = active.amounts[target] || 0;
        const items = active.positions[target] ??= [];
        let item = items.find(p => p.id === itemId);
        let after = before;
        if (!id) {
          const magnitude = parseFixed(el("account-initial").value.trim() || "0",maxAmount,true);
          if (magnitude === null) throw Error("请输入有效的初始金额，最多两位小数。");
          const amount = node.isLiability ? -magnitude : magnitude;
          const available = before-positionTotal(target,active.positions);
          const allocation = el("account-allocate").checked ? Math.sign(amount)*Math.min(magnitude,Math.abs(available)) : 0;
          after += amount-allocation;
          if (!validBalance(after,node.isLiability)) throw Error("新增后分类金额超过上限。");
          item = {id:itemId,name,amount,isLiability:node.isLiability};
          items.push(item);
          active.amounts[target] = after;
        } else item.name = name;
        active.movements.push({category:target,categoryName:node.name,parents:node.parents,at:Date.now(),
          kind:id ? "rename" : el("account-allocate").checked && item.amount ? "allocate" : "create",before,after,
          item:itemId,itemName:name,itemBefore:id ? item.amount : 0,itemAfter:item.amount});
        if (!save(next,true)) throw Error("账户未保存，请重试。");
        resetCategoryDrafts(snapshot.autoCategories);
        markDetailSave(target);
        undoAmountEdits.push(snapshot);
        redoAmountEdits.length = 0;
        renderAmountEditButtons();
      } else if (!save(next,true)) throw Error("账户图标未保存，请重试。");
      for (const key of [node.id,...node.parents]) collapsed.delete(key);
      if (focusGroup && target !== focusGroup && !node.parents.includes(focusGroup)) {
        focusGroup = null;
        accountDraft.title = "选择账户";
      }
      if (id) el("book-search").value = "";
      closeAccountEditor();
      if (!id) chooseAccount(itemId);
      else renderForm();
      notify(id ? "账户已保存" : "账户已新增");
    } catch (err) {
      el("account-error").textContent = err.message;
    }
  }

  function chooseAccount(id) {
    if (picking === "from") {
      from = id;
      focusGroup = null;
    } else to = id;
    if (batchEditMeta) batchEditMeta.dirty[picking] = true;
    hideDialog("book-overlay");
    renderForm();
  }

  function bindAccountEditor() {
    el("account-cancel").onclick = closeAccountEditor;
    el("account-editor").onsubmit = saveAccount;
    el("account-name").oninput = syncAccountArt;
    el("account-category").onclick = event => {
      const trigger = event.currentTarget;
      if (importCategoryPicker?.trigger === trigger) return closeImportCategoryMenu(true);
      openImportCategoryMenu(trigger,{
        category:accountDraft.category,nodes:accountTargets(accounts(record()).get(accountDraft.id)),
        select:id => {
          accountDraft.category = id;
          el("account-error").textContent = "";
          syncAccountTarget();
        }
      });
    };
    function chooseArt(symbol) {
      imageRequest++;
      accountDraft.symbol = symbol;
      el("account-save").disabled = false;
      el("account-error").textContent = "";
      syncAccountArt();
    }
    el("account-auto-icon").onclick = () => chooseArt("");
    el("account-art").onclick = event => {
      const button = event.target.closest("[data-account-art]");
      if (button) chooseArt(button.dataset.accountArt);
    };
    el("account-upload").onclick = () => {
      el("book-file").value = "";
      el("book-file").click();
    };
    for (const type of ["contextmenu","selectstart","dragstart"]) el("account-editor").addEventListener(type,e => {
      if (e.target.closest("button,#account-preview")) e.preventDefault();
    });
  }

  function renderAccounts() {
    const term = positionKey(el("book-search").value.trim());
    const edit = el("book-edit-categories");
    edit.innerHTML = icon(editingAccounts ? "check" : "edit");
    edit.title = editingAccounts ? "完成编辑" : "编辑账户";
    edit.setAttribute("aria-label",edit.title);
    edit.setAttribute("aria-pressed",String(editingAccounts));
    const list = accounts(record());
    const selected = picking === "from" ? from : to;
    const other = picking === "from" ? to : from;
    const original = refundExpense();
    for (const [id,account] of list) {
      if (!allowed(kind,picking,account,other,isPlanForm(),original) ||
          (term && !positionKey(account.path).includes(term))) list.delete(id);
    }
    const pins = record().cashbook.pins.filter(id => list.has(id));
    const counts = new Map();
    for (const {node} of list.values()) {
      for (const id of [node.id,...node.parents]) counts.set(id,(counts.get(id) || 0) + 1);
    }

    function row(id,depth,shortcut = false) {
      const {node,name,group,balance} = list.get(id);
      const pinned = pins.includes(id);
      const art = bookArt.accountBadge(name,node,byId,icon("wallet"),record().cashbook.accountIcons?.[id]);
      return '<div class="bk-account" style="--level:' + depth + '">' +
        '<button data-account="' + id + (editingAccounts ? '" aria-label="编辑账户 · ' + escapeHtml(name) : "") + '" aria-pressed="' + (selected === id) + '">' +
        (editingAccounts ? '<span class="bk-pencil">' + art + icon("edit") + '</span>' : art) +
        '<span>' + escapeHtml(name) + '<small>' + money(balance) +
        (shortcut ? " · " + escapeHtml(group) : "") + '</small></span></button>' +
        (editingAccounts ? "" : '<button data-pin="' + id + '" aria-label="' + (pinned ? "取消置顶" : "置顶") + escapeHtml(name) +
        '" aria-pressed="' + pinned + '">' + icon("pin") + '</button>') + '</div>';
    }

    function tree(node) {
      const depth = node.parents.length;
      const count = counts.get(node.id) || 0;
      if (!count && node.id !== focusGroup && !byId[focusGroup]?.parents.includes(node.id)) return "";
      const open = !accountFolds().has(node.id);
      let html = '<button class="bk-group" style="--level:' + depth + '" data-expand="' + node.id +
        '" aria-expanded="' + open + '"><span>' + escapeHtml(node.name) + '</span><small>' + count +
        ' 项</small>' + icon("arrow") + '</button>';
      if (open) {
        if (!count && node.id === focusGroup) html += '<p class="bk-no-match">该分类下还没有具体资产</p>';
        for (const item of activePositions(node.id,record().positions)) if (list.has(item.id)) html += row(item.id,depth);
        for (const child of node.children || []) html += tree(child);
      }
      return html;
    }

    const scopedNode = picking === "from" && focusGroup && byId[focusGroup] ? byId[focusGroup] : null;
    el("book-hint").hidden = !list.size || editingAccounts || !!term;
    el("book-options").innerHTML = term && !(scopedNode ? counts.get(scopedNode.id) : list.size) ?
      '<p class="bk-no-match">未找到匹配的账户</p>' : scopedNode ?
      tree(scopedNode) :
      list.size ?
        (!term && pins.length ? '<h3>常用账户</h3>' + pins.map(id => row(id,0,true)).join("") : "") +
          portfolio.map(tree).join("") :
        '<div class="bk-empty">' + icon("wallet") + '<p>还没有可用的资产账户</p>点击上方加号新增账户。</div>';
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
        if (!row.refundOf && row.kind === kind) recent.add(row.categoryId);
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
  function pick(button,deletion = previous,trigger = button) {
    el("toast").hidden = true;
    imageRequest++;
    picking = button.dataset.pick;
    pendingDelete = picking === "delete" ? deletion : null;
    el("book-group-tools").hidden = true;
    el("book-backdrop-editor").hidden = picking !== "cover";
    editingCategories = false;
    el("book-category-tools").hidden = true;
    el("book-category-editor").hidden = true;
    el("book-options").hidden = false;
    el("book-options").classList.remove("bk-renaming");
    const options = el("book-options");
    const account = pickingAccount();
    editingAccounts = false;
    el("account-editor").hidden = true;
    const search = el("book-search");
    search.value = "";
    search.placeholder = account ? "搜索账户" : "搜索分类";
    search.setAttribute("aria-label",search.placeholder);
    const add = el("book-add-category");
    add.title = account ? "新增账户" : "新增分类";
    add.setAttribute("aria-label",add.title);
    el("book-category-tools").hidden = !account;
    let scrollTarget;
    const scopedNode = picking === "from" && focusGroup && byId[focusGroup] ? byId[focusGroup] : null;
    el("book-picker-title").textContent = scopedNode ? "选择「" + scopedNode.name + "」下的账户" :
      account && refundOf ? "选择收款账户" :
      account ? "选择" + (kind !== "transfer" && kind !== "repay" ? "" : picking === "from" ? "转出" : "转入") +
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
      options.innerHTML = (deletion.repaymentId ? '<p>将同时删除还本、关联利息和动账，并恢复账户余额。</p>' :
        '<p>将同时撤销这笔' + kinds[deletion.kind] + '对账户余额的影响。</p>') + refundDeleteNotice(deletion) + '<p>' + recycleBin.notice + '</p>' +
        '<p role="alert" id="book-delete-error"></p><div class="bk-actions"><button class="secondary" data-cancel>取消</button>' +
        '<button class="danger" data-confirm>确认删除</button></div>';
    }
    showDialog("book-overlay",trigger,"book-picker-title");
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
    for (const type of ["contextmenu","selectstart","dragstart"]) options.addEventListener(type,event => {
      if (event.target.closest(".bk-account")) event.preventDefault();
    });
    options.addEventListener("pointerdown",event => {
      cancelPress();
      blocked = false;
      const button = event.target.closest("[data-account]");
      if (!button || editingAccounts || event.button !== 0 || !event.isPrimary) return;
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
        const folds = accountFolds();
        if (folds.has(expand)) folds.delete(expand);
        else folds.add(expand);
        renderAccounts();
        options.querySelector('[data-expand="' + expand + '"]').focus({preventScroll:true});
        return;
      }
      if (pin) return togglePin(pin);
      if (confirm !== undefined) return submit("delete");
      if (cancel !== undefined) return back();
      if (account && !accounts(record()).has(account)) return;
      if (account) return editingAccounts ? showAccountEditor(account) : chooseAccount(account);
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
        else if (accountDraft) closeAccountEditor();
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
  function bindRefundPicker() {
    const overlay = el("refund-overlay"), list = el("refund-list"), handle = el("refund-handle");
    const close = () => hideDialog("refund-overlay");
    el("refund-original").onclick = () => {
      if (!refundOf) return;
      setInlinePicker("");
      const totals = refundTotals(), months = new Map();
      for (const row of entries().filter(r => r.kind === "expense").sort((a,b) => b.at - a.at)) {
        const month = local(new Date(row.at)).slice(0,7);
        if (!months.has(month)) months.set(month,[]);
        months.get(month).push(row);
      }
      list.replaceChildren();
      for (const [month,rows] of months) {
        const group = document.createElement("details");
        const [year,m] = month.split("-");
        group.innerHTML = '<summary>' + year + '年' + Number(m) + '月</summary>';
        // Defer building other months (including custom category images) until expanded.
        const fill = () => {
          if (!group.open || group.childElementCount > 1) return;
          group.insertAdjacentHTML("beforeend",rows.map(row =>
            '<button class="bk-line" data-expense="' + row.id + '" aria-pressed="' + (row.id === refundOf) + '">' +
            billContent(row,totals.get(row.id),true) + '</button>').join(""));
        };
        group.ontoggle = fill;
        group.open = rows.some(r => r.id === refundOf);
        fill();
        list.append(group);
      }
      showDialog("refund-overlay",el("refund-original"),"refund-title");
      const selected = list.querySelector('[aria-pressed="true"]');
      list.scrollTop = 0;
      if (selected) selected.scrollIntoView({block:"nearest"});
    };
    for (const type of ["contextmenu","dragstart","selectstart"]) overlay.addEventListener(type,event => event.preventDefault());
    overlay.onclick = event => {
      if (event.target === overlay || event.target.closest("#refund-close")) return close();
      const item = event.target.closest("[data-expense]");
      if (!item) return;
      if (refundOf !== item.dataset.expense) {
        refundOf = item.dataset.expense;
        from = refundExpense()?.account.id ?? null;
      }
      renderForm();
      close();
    };
    let drag;
    const sheet = handle.parentElement;
    handle.onpointerdown = event => {
      if (!event.isPrimary || event.button || event.target.closest("button")) return;
      drag = {id:event.pointerId,y:event.clientY};
      handle.setPointerCapture(drag.id);
    };
    handle.onpointermove = event => {
      if (event.pointerId !== drag?.id) return;
      sheet.style.transform = "translateY(" + Math.max(0,event.clientY-drag.y) + "px)";
    };
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = event => {
      if (event.pointerId !== drag?.id) return;
      const dismiss = event.type === "pointerup" && event.clientY-drag.y > 52;
      drag = null;
      sheet.style.transform = "";
      if (dismiss) close();
    };
  }
  function back() {
    if (importCategoryPicker?.select) return closeImportCategoryMenu(true);
    if (batchRequest) { dismissBillBatch(); return true; }
    if (!el("refund-overlay").hidden) { hideDialog("refund-overlay"); return true; }
    if (!el("bill-picker").hidden) { closeBillPicker(); return true; }
    if (page === "billImport") return billImport.back();
    if (inlinePickerMode) { setInlinePicker(""); return true; }
    if (!el("dca-cycle-overlay").hidden) { closeCyclePicker(); return true; }
    if (!el("book-overlay").hidden) {
      if (!el("book-crop").hidden) crop.cancel();
      else if (accountDraft) closeAccountEditor();
      else if (editingAccounts) {
        editingAccounts = false;
        renderAccounts();
      }
      else if (!el("book-category-editor").hidden) categoryList();
      else if (editingCategories) {
        editingCategories = false;
        renderCategories();
      } else { focusGroup = null; hideDialog("book-overlay"); }
    }
    else if (page === "book") leaveEntry();
    else if (page === "dcaPlans") {
      if (viewingPlanId && dcaBillBatching) { setDcaBillBatchMode(false); }
      else if (viewingPlanId) { viewingPlanId = null; renderDcaPlans(); }
      else { showPage("bills"); renderBills(); }
    }
    else if (onListPage() && billSelection) setBillBatch(false);
    else if (page === "history" && !detailOverlay) backFromMovementHistory();
    else if (page === "bills") showPage("dashboard");
    else return false;
    return true;
  }
  function bind() {
    el("interest-toggle").onclick = () => {
      const on = el("book-interest").hidden;
      setInterest(on);
      if (on) el("book-interest").focus({preventScroll:true});
    };
    el("book-copy").onclick = () => {
      if (!previous?.repaymentId) return;
      previous = null;
      el("book-title").textContent = "复制还款";
      el("book-delete").hidden = true;
      el("book-again").hidden = false;
      el("book-date").value = local(new Date());
      displayDate();
      renderForm();
    };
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
    bindAccountEditor();
    el("book-search").oninput = () => {
      if (!pickingAccount()) return renderCategories();
      searchCollapsed.clear();
      renderAccounts();
      el("book-options").scrollTop = 0;
    };
    el("book-add-category").onclick = () => pickingAccount() ? showAccountEditor() : editCategory("");
    el("book-edit-categories").onclick = () => {
      if (pickingAccount()) {
        editingAccounts = !editingAccounts;
        renderAccounts();
        return;
      }
      editingCategories = !editingCategories;
      renderCategories();
    };
    el("book-category-editor").onsubmit = saveCategory;
    el("book-category-cancel").onclick = categoryList;
    document.querySelectorAll("[data-bk-icon]").forEach(node => node.innerHTML = icon(node.dataset.bkIcon));
    bindArt();
    billImport.bind({accounts,allowed,catalog,foldersFor,postImport,renderBills,local});
    document.querySelectorAll("[data-book-open]").forEach(button => button.onclick = () => openEntry());
    document.querySelectorAll("[data-book-back]").forEach(button => button.onclick = back);
    document.querySelectorAll("#book-page [data-pick]").forEach(button => button.onclick = () => {
      if (isEditingLocked()) { notify("定投已结束！"); return; }
      pick(button);
    });
    el("book-swap").onclick = () => {
      if (isEditingLocked()) { notify("定投已结束！"); return; }
      if (batchEditMeta && (!from || !to)) {
        notify("当前账户各不相同，请分别选择转出和转入账户");
        return;
      }
      [from,to] = [to,from];
      if (batchEditMeta) {
        batchEditMeta.dirty.from = true;
        batchEditMeta.dirty.to = true;
      }
      renderForm();
    };
    el("book-amount").addEventListener("input",() => {
      if (batchEditMeta) batchEditMeta.dirty.amount = el("book-amount").value.trim() !== "";
    });
    const lockGuardInput = inputEl => {
      if (!inputEl) return;
      inputEl.addEventListener("pointerdown",event => {
        if (!isEditingLocked()) return;
        event.preventDefault();
        notify("定投已结束！");
      });
    };
    lockGuardInput(el("book-amount"));
    lockGuardInput(el("book-note"));
    lockGuardInput(el("book-repeat-count"));
    lockGuardInput(el("book-repeat-mode"));
    el("book-kinds").onclick = event => {
      if (refundOf) return;
      if (hasLivePlan(previous)) return;
      const next = event.target.closest("button")?.dataset.kind;
      if (next && next !== kind) {
        if (kind === "expense" || kind === "income") selectedCategories[kind] = category;
        if (kind === "repay") setInterest(false);
        kind = next;
        focusGroup = null;
        dcaEnabled = false;
        if (!to && !previous && (kind === "transfer" || kind === "repay")) to = lastUsedDefaults(record()).to;
        category = selectedCategories[kind] || null;
        renderForm();
      }
    };
    el("book-form").onsubmit = event => {
      event.preventDefault();
      submit(event.submitter?.id === "book-again" ? "again" : "save");
    };
    const banner = el("book-banner");
    const periodRow = el("book-period-row");
    if (periodRow) {
      initGlassRefractMap();
      let dragActive = false;
      let dragMoved = false;
      let dragPointerId = null;
      let startX = 0, startY = 0, startU = 0, anchorX = 0, anchorU = 0;
      let prevX = 0, prevY = 0, horizRun = 0;
      let dragChasing = false, dragTargetU = 0, dragLastX = 0, dragLastY = 0;
      let dragChaseRaf = 0, dragChaseLastTime = 0;
      let glideRaf = 0;
      let fadeTimer = 0;
      // A collapsed card starts expanding on pointerdown. Only a card that
      // was already at rest then can open on the corresponding native click.
      let tap = null;
      const ready = () => !dragActive && !glideRaf && !dragChaseRaf;
      const cancelTap = () => { tap = null; };
      const beginTap = (event,period) => {
        tap = ready() && event.isPrimary && event.button === 0 &&
          (period === "month" || periodU === periodIndex(period)) ?
          {period,id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp} : null;
      };
      const trackTap = event => {
        if (!tap || tap.id !== event.pointerId) return;
        if (Math.hypot(event.clientX - tap.x,event.clientY - tap.y) > 8 ||
            event.timeStamp - tap.time >= 450) cancelTap();
        else if (event.type === "pointerup") tap.released = true;
      };
      const activate = event => {
        const candidate = tap;
        cancelTap();
        if (!ready()) return;
        const isBanner = event.currentTarget === banner;
        // Pointer capture may retarget the click to the row. Keyboard and
        // assistive activation have no pointer sequence and use the button.
        if (event.detail) {
          if (candidate?.released && isBanner === (candidate.period === "month") &&
              (isBanner || candidate.period === activePeriod)) openBills(candidate.period);
          return;
        }
        const period = isBanner ? "month" : event.target.closest(".bk-period-card")?.dataset.period;
        if (!period) return;
        if (isBanner || period === activePeriod) openBills(period);
        else glideTo(periodIndex(period));
      };
      banner.addEventListener("pointerdown",event => beginTap(event,"month"));
      window.addEventListener("pointerdown",cancelTap,true);
      window.addEventListener("pointermove",trackTap,{passive:true});
      window.addEventListener("pointerup",trackTap,{passive:true});
      window.addEventListener("pointercancel",cancelTap);
      window.addEventListener("blur",cancelTap);
      for (const target of [banner,periodRow]) {
        target.addEventListener("click",activate);
        for (const type of ["contextmenu","selectstart","dragstart"]) {
          target.addEventListener(type,event => { cancelTap(); event.preventDefault(); });
        }
      }
      const lensEl = () => periodRow.querySelector(".bk-period-lens");
      const lensOutset = () => (window.innerWidth || 390) <= 359 ? 5 : 6;
      const rowGap = () => (window.innerWidth || 390) <= 359 ? 6 : 8;
      const lensReducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
      const rowGeometry = () => {
        const w = periodRow.offsetWidth;
        const h = periodRow.offsetHeight;
        if (w <= 0 || h <= 0) return null;
        const gap = rowGap();
        const outset = lensOutset();
        const unit = (w - 2 * gap) / 4;
        const step = unit + gap;
        return {w,h,gap,outset,unit,step,lensW:unit * 2 + outset * 2,lensH:h + outset * 2};
      };
      const setLensFocus = idx => {
        periodRow.querySelectorAll(".bk-period-card").forEach((card,i) => {
          card.classList.toggle("is-lens-focus",idx !== null && i === idx);
        });
      };
      const resetLensGeometry = lens => {
        if (!lens) return;
        lens.style.width = "0px";
        lens.style.height = "0px";
        lens.style.transform = "translate3d(0,0,0)";
      };
      const placeLens = (u,scale = 1) => {
        const lens = lensEl();
        const geo = rowGeometry();
        if (!lens || !geo) return null;
        const cardR = parseFloat(getComputedStyle(periodRow).getPropertyValue("--dash-period-radius")) || 16;
        initGlassRefractMap(geo.lensW,geo.lensH,cardR + geo.outset);
        const x = u * geo.step - geo.outset;
        lens.style.width = geo.lensW.toFixed(1) + "px";
        lens.style.height = geo.lensH.toFixed(1) + "px";
        lens.style.transform = "translate3d(" + x.toFixed(1) + "px," + (-geo.outset) + "px,0) scale(" + scale.toFixed(4) + ")";
        return {x,geo};
      };
      const updateLensSpecular = (clientX,clientY,placed) => {
        const lens = lensEl();
        if (!lens || !placed) return;
        const rect = periodRow.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const localX = clientX - rect.left - placed.x;
        const localY = clientY - rect.top + placed.geo.outset;
        const gx = Math.max(10,Math.min(90,(localX / Math.max(1,placed.geo.lensW)) * 100));
        const gy = Math.max(10,Math.min(90,(localY / Math.max(1,placed.geo.lensH)) * 100));
        lens.style.setProperty("--lens-gx",gx.toFixed(1) + "%");
        lens.style.setProperty("--lens-gy",gy.toFixed(1) + "%");
      };
      const stopDragChase = () => {
        dragChasing = false;
        if (dragChaseRaf) {
          cancelAnimationFrame(dragChaseRaf);
          dragChaseRaf = 0;
        }
      };
      const stopGlide = () => {
        stopDragChase();
        if (glideRaf) {
          cancelAnimationFrame(glideRaf);
          glideRaf = 0;
        }
      };
      const startDragChase = () => {
        dragChasing = true;
        if (dragChaseRaf) return;
        dragChaseLastTime = performance.now();
        const step = now => {
          dragChaseRaf = 0;
          if (!dragActive || !dragChasing) return;
          const geo = rowGeometry();
          if (!geo) {
            abortInteraction();
            return;
          }
          const dt = Math.max(4,Math.min(48,now - dragChaseLastTime));
          dragChaseLastTime = now;
          const diff = dragTargetU - periodU;
          if (Math.abs(diff) <= 0.005) {
            dragChasing = false;
            applyPeriodProgress(dragTargetU);
            const placed = placeLens(dragTargetU,1);
            setLensFocus(Math.round(dragTargetU));
            updateLensSpecular(dragLastX,dragLastY,placed);
            return;
          }
          const maxStep = (dt / 1000) * 6.5;
          const easeStep = Math.max(Math.abs(diff) * (1 - Math.exp(-dt / 55)),0.004);
          const delta = Math.sign(diff) * Math.min(Math.abs(diff),easeStep,maxStep);
          const nextU = Math.max(0,Math.min(2,periodU + delta));
          applyPeriodProgress(nextU);
          const placed = placeLens(nextU,1);
          setLensFocus(Math.round(nextU));
          updateLensSpecular(dragLastX,dragLastY,placed);
          dragChaseRaf = requestAnimationFrame(step);
        };
        dragChaseRaf = requestAnimationFrame(step);
      };
      const clearFadeTimer = () => {
        if (fadeTimer) {
          clearTimeout(fadeTimer);
          fadeTimer = 0;
        }
      };
      const fadeOutLens = () => {
        clearFadeTimer();
        setLensFocus(null);
        const lens = lensEl();
        if (!lens) return;
        const placed = placeLens(periodU,0.975);
        lens.classList.remove("is-visible");
        if (!placed) {
          resetLensGeometry(lens);
          return;
        }
        fadeTimer = setTimeout(() => {
          fadeTimer = 0;
          const cur = lensEl();
          if (cur && !cur.classList.contains("is-visible") && !dragActive && !glideRaf && !dragChaseRaf) {
            resetLensGeometry(cur);
          }
        },lensReducedMotion() ? 140 : 290);
      };
      const glideTo = (targetIdx,opts = {}) => {
        const {duration:customDur = null,easeOutOnly = false} = opts;
        stopGlide();
        clearFadeTimer();
        const lens = lensEl();
        const startVal = periodU;
        const dist = Math.abs(targetIdx - startVal);
        const reduced = lensReducedMotion();
        if (reduced || dist < 0.002 || !rowGeometry()) {
          applyPeriodProgress(targetIdx);
          if (lens && !dragActive) {
            fadeOutLens();
          } else if (lens) {
            placeLens(targetIdx,1);
            lens.classList.add("is-visible");
            setLensFocus(targetIdx);
          }
          return;
        }
        const dur = customDur ?? Math.round(Math.max(180,Math.min(340,dist * 210 + 90)));
        const t0 = performance.now();
        if (lens) {
          placeLens(startVal,1);
          lens.classList.add("is-visible");
          setLensFocus(Math.round(startVal));
        }
        const tick = now => {
          glideRaf = 0;
          if (!rowGeometry()) {
            applyPeriodProgress(targetIdx);
            if (lens) {
              lens.classList.remove("is-visible");
              resetLensGeometry(lens);
            }
            setLensFocus(null);
            return;
          }
          const raw = Math.max(0,Math.min(1,(now - t0) / dur));
          // 平滑匀速感缓动（无弹簧卡滞/回弹）
          const eased = easeOutOnly
            ? 1 - Math.pow(1 - raw,2.2)
            : (raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2,2) / 2);
          const u = startVal + (targetIdx - startVal) * eased;
          applyPeriodProgress(u);
          const placed = placeLens(u,1);
          setLensFocus(Math.round(u));
          if (placed) {
            const lensNode = lensEl();
            if (lensNode) {
              lensNode.style.setProperty("--lens-gx",(28 + (u / 2) * 44).toFixed(1) + "%");
              lensNode.style.setProperty("--lens-gy","22%");
            }
          }
          if (raw < 1) {
            glideRaf = requestAnimationFrame(tick);
          } else {
            applyPeriodProgress(targetIdx);
            placeLens(targetIdx,1);
            if (!dragActive) fadeOutLens();
          }
        };
        glideRaf = requestAnimationFrame(tick);
      };
      periodGlide = glideTo;
      const abortInteraction = () => {
        const restore = Math.round(dragActive ? startU : periodU);
        cancelTap();
        const pid = dragPointerId;
        dragActive = false;
        dragMoved = false;
        dragPointerId = null;
        stopGlide();
        clearFadeTimer();
        if (pid !== null) {
          try { if (periodRow.hasPointerCapture?.(pid)) periodRow.releasePointerCapture(pid); } catch {}
        }
        applyPeriodProgress(restore);
        setLensFocus(null);
        const lens = lensEl();
        if (lens) {
          lens.classList.remove("is-visible");
          resetLensGeometry(lens);
        }
      };
      periodRow.addEventListener("pointerdown",event => {
        if (event.isPrimary === false) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        const card = event.target.closest(".bk-period-card");
        const lens = lensEl();
        if (!card || !lens || !rowGeometry()) return;
        const hitIdx = periodIndex(card.dataset.period);
        beginTap(event,card.dataset.period);
        clearFadeTimer();
        stopGlide();
        dragActive = true;
        dragMoved = false;
        dragPointerId = event.pointerId;
        startX = prevX = dragLastX = event.clientX;
        startY = prevY = dragLastY = event.clientY;
        startU = dragTargetU = periodU;
        horizRun = 0;
        try { periodRow.setPointerCapture?.(dragPointerId); } catch {}
        const placed = placeLens(periodU,1);
        updateLensSpecular(event.clientX,event.clientY,placed);
        setLensFocus(Math.round(periodU));
        lens.classList.add("is-visible");
        if (hitIdx !== periodU) {
          glideTo(hitIdx,{duration:Math.abs(hitIdx - periodU) > 1.2 ? 290 : 210});
        }
      });
      const onLensMove = event => {
        if (!dragActive || event.pointerId !== dragPointerId) return;
        const geo = rowGeometry();
        if (!geo) {
          abortInteraction();
          return;
        }
        const dxFromStart = event.clientX - startX;
        const dy = Math.abs(event.clientY - startY);
        const stepDx = event.clientX - prevX;
        const stepDy = event.clientY - prevY;
        prevX = event.clientX;
        prevY = event.clientY;
        dragLastX = event.clientX;
        dragLastY = event.clientY;
        if (!dragMoved) {
          if (Math.abs(stepDx) >= Math.abs(stepDy)) {
            horizRun = (horizRun !== 0 && Math.sign(stepDx) !== Math.sign(horizRun)) ? stepDx : horizRun + stepDx;
          } else if (Math.abs(stepDy) > Math.abs(stepDx) * 1.5) {
            horizRun = 0;
          }
          // 起手先上滑/纵移后再转入横移，或总体横移超过纵移时即接管；落差较大时平滑动画追上，避免瞬移。
          const horizIntent = (Math.abs(dxFromStart) > 4 && Math.abs(dxFromStart) >= dy) ||
            (Math.abs(horizRun) > 6 && Math.abs(dxFromStart) > 4);
          if (horizIntent) {
            dragMoved = true;
            const wasGliding = Boolean(glideRaf);
            stopGlide();
            anchorX = wasGliding ? event.clientX : startX;
            // 自动滑行可能已结束，拖动从当前画面接管，起按位置仅用于取消。
            anchorU = periodU;
            const rawTarget = Math.max(0,Math.min(2,anchorU + (event.clientX - anchorX) / geo.step));
            if (!lensReducedMotion() && dy > 16 && Math.abs(rawTarget - periodU) > 0.12) {
              dragTargetU = rawTarget;
              startDragChase();
              return;
            }
          }
        }
        if (dragMoved) {
          // 1:1 严格跟手匀速移动，取消弹簧卡滞
          const nextU = Math.max(0,Math.min(2,anchorU + (event.clientX - anchorX) / geo.step));
          dragTargetU = nextU;
          if (dragChasing) return;
          applyPeriodProgress(nextU);
          const placed = placeLens(nextU,1);
          setLensFocus(Math.round(nextU));
          updateLensSpecular(event.clientX,event.clientY,placed);
        } else {
          const placed = placeLens(periodU,1);
          updateLensSpecular(event.clientX,event.clientY,placed);
        }
      };
      const finishPointer = () => {
        if (!dragActive) return;
        const pid = dragPointerId;
        const wasMoved = dragMoved;
        const wasChasing = dragChasing;
        const chaseTarget = dragTargetU;
        dragActive = false;
        dragMoved = false;
        dragPointerId = null;
        stopDragChase();
        if (wasMoved) cancelTap();
        if (pid !== null) {
          try { if (periodRow.hasPointerCapture?.(pid)) periodRow.releasePointerCapture(pid); } catch {}
        }
        if (!wasMoved) {
          // 轻点和纯竖滑都选中按下的卡片。仍在滑行时由原动画负责到位和淡出。
          if (!glideRaf) fadeOutLens();
          return;
        }
        const targetIdx = Math.round(wasChasing ? chaseTarget : periodU);
        const rem = Math.abs(targetIdx - periodU);
        if (rem > 0.004) {
          glideTo(targetIdx,{duration:Math.max(90,Math.min(240,Math.round(rem * 210))),easeOutOnly:true});
        } else {
          applyPeriodProgress(targetIdx);
          fadeOutLens();
        }
      };
      const onLensUp = event => {
        if (!dragActive || event.pointerId !== dragPointerId) return;
        finishPointer();
      };
      const onLensCancel = event => {
        if (!dragActive || event.pointerId !== dragPointerId) return;
        abortInteraction();
      };
      const onLensBlur = () => { if (dragActive || glideRaf || dragChaseRaf) abortInteraction(); };
      const onLensVisibility = () => { if (document.hidden && (dragActive || glideRaf || dragChaseRaf)) abortInteraction(); };
      window.addEventListener("pointermove",onLensMove,{passive:true});
      window.addEventListener("pointerup",onLensUp,{passive:true});
      window.addEventListener("pointercancel",onLensCancel,{passive:true});
      window.addEventListener("blur",onLensBlur);
      document.addEventListener("visibilitychange",onLensVisibility);
      periodRow.addEventListener("lostpointercapture",onLensCancel);
      periodRow.addEventListener("keydown",event => {
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const idx = periodIndex(activePeriod);
        event.preventDefault();
        const nextIdx = (idx + (event.key === "ArrowRight" ? 1 : periodOrder.length - 1)) % periodOrder.length;
        glideTo(nextIdx);
        periodRow.querySelector('[data-period="' + periodOrder[nextIdx] + '"]')?.focus();
      });
    }
    bindBillBatch();
    const refreshBillCalendar = bindBillPicker();
    document.querySelectorAll("[data-month-step]").forEach(button => button.onclick = () => {
      if (isHistoryAll() || isHistoryRange()) return;
      const date = stepDate(selectedRange(),Number(button.dataset.monthStep));
      if (supportedDate(date)) selectBillDate(date);
      renderBills();
    });
    el("bill-filters").onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (filterKind !== button.dataset.filterKind) billSelection?.clear();
      filterKind = button.dataset.filterKind;
      renderBills();
    };
    bindCardPress(el("bill-days"),"[data-bill-id]",() => onListPage() && !billSelection,openBillMenu);
    bindRefundPicker();
    el("bill-days").onclick = event => {
      const toggle = event.target.closest("[data-month-toggle]");
      if (toggle) return toggleHistoryMonth(toggle.dataset.monthToggle,toggle);
      const button = event.target.closest("[data-bill-id]");
      if (!button) return;
      if (!billSelection && button.hasAttribute("data-movement")) return openMovementAction(button,false);
      if (!billSelection) return openEntry(entries()[button.dataset.bill]);
      markBill(button,!billSelection.has(button.dataset.billId));
      updateBillBar();
    };
    bindOptions();
    bindDcaControls();
    bindDcaPlansPage();
    bindDateTimePicker();
    runDuePlans();
    // 每次按本地日历重算下一次零点，避免跨月、跨年或夏令时偏移。
    let midnightTimer;
    function scheduleMidnight() {
      clearTimeout(midnightTimer);
      if (document.hidden) return;
      const now = new Date();
      const next = new Date(now.getFullYear(),now.getMonth(),now.getDate() + 1);
      midnightTimer = setTimeout(refreshTimeSensitiveViews,next - now);
    }
    function refreshTimeSensitiveViews() {
      scheduleMidnight();
      if (document.hidden) return;
      const ran = runDuePlans();
      if (page === "dashboard") {
        if (ran) renderDashboard();
        else renderSummary();
      } else if (onListPage()) {
        renderBills();
        refreshBillCalendar();
      } else if (page === "dcaPlans") renderDcaPlans();
      else if (page === "book" && editingPlanId) renderDcaControls();
      else if (ran && page === "assets") renderAmounts();
      else if (ran && page === "details") renderAssetDetails();
      if (page === "book" && inlinePickerMode === "date" && !dtMonthPickMode) renderDtCalendar();
    }
    scheduleMidnight();
    document.addEventListener("visibilitychange",refreshTimeSensitiveViews);
  }
  function formatYmd(ms) {
    const d = new Date(ms);
    return d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }
  function computeDcaRangeText(plan) {
    if (dcaRepeatMode !== "custom") return "";
    const total = Math.max(1,Math.min(9999,Number(dcaRepeatCount) || 1));
    const raw = el("book-date")?.value;
    const parsed = raw ? new Date(raw).getTime() : NaN;
    const freq = dcaFreq, day = clampDcaDay(dcaFreq,dcaDay);
    if (!plan) {
      const baseMs = Number.isFinite(parsed) ? parsed : Date.now();
      const firstAt = isCnWorkday(new Date(baseMs)) ? baseMs : nextWorkdayTime(baseMs);
      let cur = firstAt;
      for (let i = 1; i < total; i++) cur = nextDcaTime(cur,freq,day);
      return formatYmd(firstAt) + " ～ " + formatYmd(cur);
    }
    const origDateStr = local(new Date(plan.startAt || plan.nextAt)).slice(0,10);
    const curDateStr = raw ? raw.slice(0,10) : origDateStr;
    const dateChanged = curDateStr !== origDateStr && Number.isFinite(parsed);
    if (dateChanged) {
      const firstAt = isCnWorkday(new Date(parsed)) ? parsed : nextWorkdayTime(parsed);
      let cur = firstAt;
      for (let i = 1; i < total; i++) cur = nextDcaTime(cur,freq,day);
      return formatYmd(firstAt) + " ～ " + formatYmd(cur);
    }
    // Start date strictly preserved!
    const startMs = plan.startAt || plan.nextAt;
    if (total <= plan.doneCount) {
      const endMs = plan.endedAt || plan.nextAt || startMs;
      return formatYmd(startMs) + " ～ " + formatYmd(endMs);
    }
    const rem = total - plan.doneCount;
    let firstRem;
    if (plan.doneCount === 0) {
      if (plan.active) {
        const cycleChanged = freq !== plan.freq || day !== plan.day;
        if (cycleChanged) {
          const anchor = plan.startAt || plan.nextAt || Date.now();
          firstRem = anchor >= Date.now() ?
            firstSlotOnOrAfter(anchor,freq,day) :
            nextResumeTime(plan,freq,day);
        } else {
          firstRem = plan.nextAt;
        }
      } else {
        firstRem = nextResumeTime(plan,freq,day);
      }
    } else if (plan.active) {
      const cycleChanged = freq !== plan.freq || day !== plan.day;
      firstRem = cycleChanged ? nextDcaTime(Math.max(Date.now() - 1000,startMs),freq,day) : plan.nextAt;
    } else {
      firstRem = nextResumeTime(plan,freq,day);
    }
    let endMs = firstRem;
    for (let i = 1; i < rem; i++) endMs = nextDcaTime(endMs,freq,day);
    return formatYmd(plan.doneCount === 0 ? firstRem : startMs) + " ～ " + formatYmd(endMs);
  }
  function renderDcaControls() {
    const editingPlan = currentEditingPlan();
    const showSwitch = kind === "transfer" && !previous && !editingPlanId && !batchEditingBills;
    const showCycle = Boolean(editingPlanId) || (showSwitch && dcaEnabled);
    const locked = isEditingLocked();
    const formCard = el("book-page")?.querySelector(".bk-form-card");
    if (formCard) formCard.classList.toggle("dca-locked",locked);
    ["book-amount","book-note","book-repeat-count"].forEach(id => {
      const inp = el(id);
      if (inp) inp.readOnly = locked;
    });
    const bar = el("book-dca-bar");
    const toggle = el("book-dca-toggle");
    const cycleRow = el("book-cycle-row");
    if (!bar || !toggle || !cycleRow) return;
    bar.hidden = !showSwitch;
    toggle.setAttribute("aria-checked",String(Boolean(showSwitch && dcaEnabled)));
    cycleRow.hidden = !showCycle;
    el("book-cycle-label").textContent = dcaCycleLabel(dcaFreq,dcaDay);
    el("book-repeat-mode").value = dcaRepeatMode;
    const selectWrap = el("book-repeat-select-wrap");
    if (selectWrap) selectWrap.hidden = dcaRepeatMode === "custom";
    el("book-repeat-custom-wrap").hidden = dcaRepeatMode !== "custom";
    if (document.activeElement !== el("book-repeat-count")) {
      el("book-repeat-count").value = String(dcaRepeatCount);
    }
    const rangeRow = el("book-dca-range-row");
    const rangeText = el("book-dca-range-text");
    if (rangeRow && rangeText) {
      const showRange = showCycle && dcaRepeatMode === "custom";
      rangeRow.hidden = !showRange;
      if (showRange) rangeText.textContent = computeDcaRangeText(editingPlan);
    }
    const stopBtn = el("book-dca-stop");
    if (stopBtn) {
      stopBtn.hidden = !editingPlan;
      if (editingPlan) {
        const status = planStatus(editingPlan);
        stopBtn.classList.toggle("resumed",status === "paused" || status === "completed_grace");
        stopBtn.classList.toggle("restart",status === "ended_locked");
        stopBtn.textContent = status === "active" ? "停止定投" :
          status === "ended_locked" ? "重新开始定投" : "继续定投";
      }
    }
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
      // Freeze a dismissed dropdown, or finish the pending tap before accepting.
      settle() {
        const slot = snapping ? targetPos / WHEEL_ITEM_H : Math.round(pos / WHEEL_ITEM_H);
        stopAnim();
        dragging = false;
        pos = (loop ? wrapIdx(slot) : clampIdx(slot)) * WHEEL_ITEM_H;
        renderFrame();
      },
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
      renderForm();
    };
    cycleBtn.onclick = () => {
      if (isEditingLocked()) { notify("定投已结束！"); return; }
      openCyclePicker();
    };
    repeatSelect.onchange = () => {
      if (isEditingLocked()) {
        repeatSelect.value = dcaRepeatMode;
        notify("定投已结束！");
        return;
      }
      dcaRepeatMode = repeatSelect.value === "custom" ? "custom" : "forever";
      renderDcaControls();
      if (dcaRepeatMode === "custom") {
        repeatCount.focus({preventScroll:true});
        repeatCount.select();
      }
    };
    repeatCount.oninput = () => {
      if (isEditingLocked()) {
        repeatCount.value = String(dcaRepeatCount);
        notify("定投已结束！");
        return;
      }
      const cleaned = repeatCount.value.replace(/\D+/g,"").slice(0,4);
      if (repeatCount.value !== cleaned) repeatCount.value = cleaned;
      const n = parseInt(cleaned,10);
      if (Number.isInteger(n) && n >= 1 && n <= 9999) {
        dcaRepeatCount = n;
        const rangeText = el("book-dca-range-text");
        if (rangeText) rangeText.textContent = computeDcaRangeText(currentEditingPlan());
      }
    };
    const stopBtn = el("book-dca-stop");
    if (stopBtn) {
      stopBtn.onclick = () => {
        const livePlan = currentEditingPlan();
        if (!livePlan) return;
        const status = planStatus(livePlan);
        if (status === "ended_locked") {
          openRestartPlan(livePlan);
          return;
        }
        if (status === "active") {
          const updatedPlan = {...livePlan,active:false,stopReason:"paused",endedAt:null};
          const plans = (record().cashbook.plans || []).map(p => p.id === livePlan.id ? updatedPlan : p);
          if (!saveBook({plans})) return;
          renderDcaControls();
          notify("已停止定投");
          return;
        }
        // Resuming from completed_grace or paused: validate and persist all edited form fields consistently.
        let amount, account, target, userNote;
        try {
          amount = parseFixed(el("book-amount").value,maxAmount,true);
          if (!amount) throw Error("请输入大于零的金额，最多两位小数。");
          const list = accounts(record());
          const pickSnap = (id,old) => {
            if (!validPositionId(id)) throw Error("请为转出和转入账户分别选择具体资产。");
            if (old && old.id === id && list.has(id)) return {...old};
            if (!list.has(id)) throw Error("请选择转出和转入账户。");
            return accountSnapshot(list.get(id));
          };
          if (list.get(from)?.isLiability || list.get(to)?.isLiability) throw Error("定投仅支持资产账户。");
          account = pickSnap(from,livePlan.account);
          target = pickSnap(to,livePlan.to);
          if (target.id === account.id) throw Error("转入和转出账户不能相同。");
          userNote = el("book-note").value.trim();
        } catch (err) {
          el("book-error").textContent = err.message;
          return;
        }
        const inputVal = el("book-date")?.value || "";
        const origStartDate = editingPlanSnap?.startDateStr || local(new Date(livePlan.startAt || livePlan.nextAt)).slice(0,10);
        const newStartDate = inputVal.slice(0,10);
        if (newStartDate && newStartDate !== origStartDate) {
          el("book-error").textContent = "已修改起始日期，请点击「完成」确认并重建定投排期。";
          notify("已修改起始日期，请点击「完成」保存");
          return;
        }
        const timeStr = inputVal.slice(11,16) || livePlan.execTime || pad2(planExecHourMin(livePlan)[0]) + ":" + pad2(planExecHourMin(livePlan)[1]);
        const clampedDay = clampDcaDay(dcaFreq,dcaDay);
        const curCount = dcaRepeatMode === "custom" ? parseInt(el("book-repeat-count").value.trim(),10) : null;
        if (dcaRepeatMode === "custom") {
          if (!Number.isInteger(curCount) || curCount < 1 || curCount > 9999) {
            el("book-error").textContent = "请输入 1～9999 之间的整数作为重复次数。";
            return;
          }
          if (curCount < livePlan.doneCount) {
            el("book-error").textContent = "重复次数不能小于已执行次数（" + livePlan.doneCount + " 次）。";
            return;
          }
          if (curCount <= livePlan.doneCount) {
            el("book-error").textContent = "当前已执行 " + livePlan.doneCount + " 次，若继续定投请增加重复次数。";
            notify("若继续定投，请增加重复次数！");
            return;
          }
        }
        const nextAt = nextResumeTime({...livePlan,execTime:timeStr},dcaFreq,clampedDay);
        const cycleChanged = dcaFreq !== livePlan.freq || clampedDay !== livePlan.day;
        const nextStartAt = livePlan.doneCount === 0 && cycleChanged ? nextAt : livePlan.startAt;
        const updatedPlan = {
          ...livePlan,
          amount,account,to:target,note:userNote,
          freq:dcaFreq,day:clampedDay,execTime:timeStr,
          repeatMode:dcaRepeatMode,
          totalCount:dcaRepeatMode === "custom" ? curCount : null,
          startAt:nextStartAt,active:true,stopReason:null,endedAt:null,nextAt
        };
        delete updatedPlan.lastError;
        const plans = (record().cashbook.plans || []).map(p => p.id === livePlan.id ? updatedPlan : p);
        if (!saveBook({plans})) return;
        el("book-error").textContent = "";
        if (editingPlanSnap) {
          editingPlanSnap.freq = dcaFreq;
          editingPlanSnap.day = clampedDay;
          editingPlanSnap.timeStr = timeStr;
          editingPlanSnap.repeatMode = dcaRepeatMode;
          editingPlanSnap.totalCount = updatedPlan.totalCount;
          if (livePlan.doneCount === 0 && cycleChanged) {
            editingPlanSnap.startDateStr = local(new Date(nextStartAt)).slice(0,10);
            el("book-date").value = editingPlanSnap.startDateStr + "T" + timeStr;
            displayDate();
          }
        }
        renderDcaControls();
        notify("已继续定投");
      };
    }
    repeatCount.onblur = () => {
      if (isEditingLocked()) return;
      if (!repeatCount.value.trim()) {
        dcaRepeatMode = "forever";
        renderDcaControls();
      }
    };
    const repeatReset = el("book-repeat-reset");
    if (repeatReset) {
      repeatReset.onclick = () => {
        if (isEditingLocked()) { notify("定投已结束！"); return; }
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
  function runDueForPlanOnDraft(active,planId,touched,now = Date.now()) {
    let changed = false;
    let guard = 0;
    while (guard < 24) {
      const plan = active.cashbook.plans.find(p => p.id === planId);
      if (!plan || !plan.active) break;
      if (plan.repeatMode === "custom" && plan.totalCount !== null && plan.doneCount >= plan.totalCount) {
        plan.active = false;
        plan.stopReason = "completed";
        plan.endedAt = plan.endedAt || plan.nextAt;
        delete plan.lastError;
        changed = true;
        break;
      }
      if (plan.nextAt > now) break;
      guard++;
      if (plan.freq === "daily" && !isCnWorkday(new Date(plan.nextAt))) {
        plan.nextAt = nextDcaTime(plan.nextAt,plan.freq,plan.day);
        changed = true;
        continue;
      }
      const slotKey = local(new Date(plan.nextAt)).slice(0,10);
      const alreadyPosted = active.cashbook.entries.some(e =>
        e.planId === plan.id && (e.planSlot === slotKey || (!e.planSlot && local(new Date(e.at)).slice(0,10) === slotKey)));
      if (alreadyPosted) {
        const linkedCount = active.cashbook.entries.filter(e => e.planId === plan.id).length + (plan.legacyUnlinked || 0);
        plan.doneCount = Math.max(plan.doneCount,linkedCount);
        delete plan.lastError;
        if (plan.repeatMode === "custom" && plan.totalCount !== null && plan.doneCount >= plan.totalCount) {
          plan.active = false;
          plan.stopReason = "completed";
          plan.endedAt = plan.endedAt || plan.nextAt;
        } else {
          plan.nextAt = nextDcaTime(plan.nextAt,plan.freq,plan.day);
        }
        changed = true;
        continue;
      }
      const list = accounts(active);
      const src = list.get(plan.account.id);
      const dst = list.get(plan.to.id);
      if (!src || !dst || src.isLiability || dst.isLiability || src.id === dst.id) {
        const msg = "原账户已失效";
        if (plan.lastError !== msg) { plan.lastError = msg; changed = true; }
        break;
      }
      const deficit = [src.node,dst.node].find(node => active.legacyDeficits?.[node.id]);
      if (deficit || src.balance < plan.amount) {
        const msg = deficit ? deficitMessage(deficit) : "转出账户余额不足";
        if (plan.lastError !== msg) { plan.lastError = msg; changed = true; }
        break;
      }
      const stepSnap = copy(active);
      const stepTouched = new Set(touched);
      try {
        applyPost(active,null,{
          kind:"transfer",amount:plan.amount,at:plan.nextAt,planId:plan.id,planSlot:slotKey,
          account:{id:src.item.id,name:src.path},
          to:{id:dst.item.id,name:dst.path},
          note:plan.note ? plan.note + "（定投）" : "定投"
        },touched);
        const livePlan = active.cashbook.plans.find(p => p.id === planId);
        livePlan.doneCount += 1;
        delete livePlan.lastError;
        if (livePlan.repeatMode === "custom" && livePlan.totalCount !== null && livePlan.doneCount >= livePlan.totalCount) {
          livePlan.active = false;
          livePlan.stopReason = "completed";
          livePlan.endedAt = livePlan.nextAt;
        } else {
          livePlan.nextAt = nextDcaTime(livePlan.nextAt,livePlan.freq,livePlan.day);
        }
        changed = true;
      } catch {
        Object.assign(active,stepSnap);
        touched.clear();
        stepTouched.forEach(id => touched.add(id));
        break;
      }
    }
    return changed;
  }
  function runDuePlans() {
    const plans = record().cashbook.plans;
    if (!Array.isArray(plans) || !plans.length) return false;
    const now = Date.now();
    const hasDue = plans.some(p => p.active && p.nextAt <= now);
    if (!hasDue) return false;
    const next = copy(state), active = next[state.mode], touched = new Set();
    let changed = false;
    const planIds = active.cashbook.plans.map(p => p.id);
    for (const planId of planIds) {
      if (runDueForPlanOnDraft(active,planId,touched,now)) changed = true;
    }
    if (!changed) return false;
    try {
      commitBooks(next,touched);
      return true;
    } catch {
      return false;
    }
  }

  function formatShortDateTime(ms) {
    const d = new Date(ms);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function planCycleText(plan) {
    return plan.freq === "daily" ? "每天（工作日）" : dcaCycleLabel(plan.freq,plan.day);
  }
  function planProgressText(plan) {
    if (plan.repeatMode === "custom" && plan.totalCount) return "已执行 " + plan.doneCount + " / " + plan.totalCount + " 次";
    return "已执行 " + plan.doneCount + " 次 · 永久";
  }
  function renderDcaPlans() {
    const listView = el("dca-plans-list-view");
    const billsView = el("dca-plan-bills-view");
    if (!listView || !billsView) return;
    const active = activeDcaPlans();
    if (viewingPlanId) {
      const plan = (record().cashbook.plans || []).find(p => p.id === viewingPlanId);
      if (!plan) { viewingPlanId = null; }
      else {
        listView.hidden = true;
        billsView.hidden = false;
        const st = planStatus(plan);
        const issue = st === "active" ? planIssue(plan) : "";
        const footSummary = st === "active" ?
          (issue ? '<span class="dca-plan-error">' + escapeHtml(issue) + '</span>' : "下次记账：" + escapeHtml(formatShortDateTime(plan.nextAt))) :
          st === "ended_locked" ? "已结束" :
          st === "completed_grace" ? "已到期（可编辑增加次数继续）" : "已暂停";
        el("dca-plan-summary").innerHTML =
          '<div class="dca-plan-top"><span class="dca-plan-route">' + escapeHtml(plan.account.name) + ' → ' + escapeHtml(plan.to.name) +
          '</span><strong class="dca-plan-amount">' + money(plan.amount) + '</strong></div>' +
          '<div class="dca-plan-meta"><span class="dca-plan-tag' + (st === "active" ? "" : " stopped") + '">' + escapeHtml(planCycleText(plan)) + '</span><span>' +
          escapeHtml(planProgressText(plan)) + '</span></div>' +
          '<div class="dca-plan-next"><span>' + footSummary + '</span>' +
          (plan.note ? '<span>备注：' + escapeHtml(plan.note) + '</span>' : '') + '</div>';
        const allEntries = entries();
        const indexes = new Map(allEntries.map((row,i) => [row,i]));
        const matched = allEntries.filter(row => row.planId === plan.id).sort((a,b) => b.at - a.at);
        const validSet = new Set(matched.map(r => r.id));
        for (const id of [...dcaSelectedBillIds]) {
          if (!validSet.has(id)) dcaSelectedBillIds.delete(id);
        }
        if (!matched.length && dcaBillBatching) dcaBillBatching = false;
        const batchBtn = el("dca-bill-batch-btn");
        if (batchBtn) {
          batchBtn.hidden = !matched.length;
          batchBtn.setAttribute("aria-pressed",String(dcaBillBatching));
        }
        billsView.classList.toggle("dca-bill-batching",dcaBillBatching);
        const batchBar = el("dca-bill-batch-bar");
        if (batchBar) batchBar.hidden = !dcaBillBatching;
        const listEl = el("dca-plan-bills-list");
        const emptyEl = el("dca-plan-bills-empty");
        const legacyNotice = "有 " + plan.legacyUnlinked + " 次旧版定投未关联账单，请在月账单中查看历史记录。";
        if (matched.length) {
          if (plan.legacyUnlinked) {
            const notice = document.createElement("div");
            notice.className = "dca-plan-next";
            notice.textContent = legacyNotice;
            el("dca-plan-summary").append(notice);
          }
          const byDay = new Map();
          for (const row of matched) {
            const key = local(new Date(row.at)).slice(0,10);
            if (!byDay.has(key)) byDay.set(key,[]);
            byDay.get(key).push(row);
          }
          let html = "";
          for (const [day,items] of byDay) {
            const d = new Date(day + "T12:00");
            html += '<section class="bk-day"><h3>' + d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日　周' + "日一二三四五六"[d.getDay()] + '</h3><div class="card">';
            for (const row of items) {
              const path = row.account.name + (row.to ? " → " + row.to.name : "");
              const selected = dcaSelectedBillIds.has(row.id);
              html += '<button class="bk-line' + (selected ? " selected" : "") + '" data-bill="' + indexes.get(row) + '" data-bill-id="' + row.id + '">' +
                billCheck +
                badge(row.categoryId,row.kind) +
                '<span><strong>' + escapeHtml(row.debtAction === "repay" ? "还本" : categoryInfo(row.kind,row.categoryId).name) + '</strong><b class="bk-' + row.kind + '">' + money(row.amount) + '</b>' +
                '<small>' + local(new Date(row.at)).slice(11) + ' · ' + escapeHtml(path) + '</small>' +
                (row.note ? '<small>' + escapeHtml(row.note) + '</small>' : '') + '</span></button>';
            }
            html += '</div></section>';
          }
          listEl.innerHTML = html;
          emptyEl.hidden = true;
        } else {
          listEl.innerHTML = "";
          const fd = new Date(plan.nextAt);
          el("dca-plan-bills-empty-text").textContent =
            plan.legacyUnlinked > 0 ? legacyNotice :
            st === "ended_locked" ? "该定投已结束，暂无关联账单记录" :
            st === "completed_grace" ? "该定投已到期，暂无关联账单记录" :
            st === "paused" ? "该定投已暂停，暂无关联账单记录" :
            "尚未产生定投账单，将于 " + (fd.getMonth() + 1) + "月" + fd.getDate() + "日 开始记账";
          emptyEl.hidden = false;
        }
        syncDcaBatchBar(matched.length);
        return;
      }
    }
    listView.hidden = false;
    billsView.hidden = true;
    const listEl = el("dca-plans-list");
    const emptyEl = el("dca-plans-empty");
    const allPlans = record().cashbook.plans || [];
    const stopped = allPlans.filter(p => !p.active);
    if (!active.length && !stopped.length) {
      listEl.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    const renderCard = plan => {
      const st = planStatus(plan);
      const issue = st === "active" ? planIssue(plan) : "";
      const tagText = st === "active" ? planCycleText(plan) :
        st === "ended_locked" ? "已结束 · " + planCycleText(plan) :
        st === "completed_grace" ? "已到期 · " + planCycleText(plan) :
        "已暂停 · " + planCycleText(plan);
      const footText = st === "active" ?
        (issue ? '<span class="dca-plan-error">' + escapeHtml(issue) + '</span>' : "下次记账：" + escapeHtml(formatShortDateTime(plan.nextAt))) :
        st === "ended_locked" ? "定投已结束，可长按重新开始" :
        st === "completed_grace" ? "已到期，可长按编辑增加次数继续" :
        "定投已暂停，可长按开始或编辑";
      return '<article class="card dca-plan-card' + (st === "active" ? "" : " stopped") + '" data-plan-id="' + plan.id + '" tabindex="0">' +
        '<div class="dca-plan-top"><span class="dca-plan-route">' + escapeHtml(plan.account.name) + ' → ' + escapeHtml(plan.to.name) +
        '</span><strong class="dca-plan-amount">' + money(plan.amount) + '</strong></div>' +
        '<div class="dca-plan-meta"><span class="dca-plan-tag' + (st === "active" ? "" : " stopped") + '">' +
        escapeHtml(tagText) + '</span><span>' +
        escapeHtml(planProgressText(plan)) + '</span></div>' +
        '<div class="dca-plan-next"><span>' + footText + '</span>' +
        (plan.note ? '<span>' + escapeHtml(plan.note) + '</span>' : '') + '</div>' +
      '</article>';
    };
    listEl.innerHTML =
      active.map(renderCard).join("") +
      (stopped.length ? '<h3 class="dca-section-title">已停止 / 已结束的定投</h3>' + stopped.map(renderCard).join("") : "");
  }
  function setDcaBillBatchMode(on) {
    dcaBillBatching = Boolean(on);
    if (!dcaBillBatching) dcaSelectedBillIds.clear();
    renderDcaPlans();
  }
  function syncDcaBatchBar(totalCount) {
    const count = dcaSelectedBillIds.size;
    const allBox = el("dca-batch-all");
    const countEl = el("dca-batch-count");
    const editBtn = el("dca-batch-edit");
    const delBtn = el("dca-batch-delete");
    if (allBox) {
      allBox.checked = totalCount > 0 && count === totalCount;
      allBox.indeterminate = count > 0 && count < totalCount;
    }
    if (countEl) countEl.textContent = "已选 " + count + " 项";
    if (editBtn) editBtn.disabled = count === 0;
    if (delBtn) delBtn.disabled = count === 0;
  }
  function openDcaPlans() {
    runDuePlans();
    viewingPlanId = null;
    dcaBillBatching = false;
    dcaSelectedBillIds.clear();
    renderDcaPlans();
    showPage("dcaPlans");
  }
  function deleteDcaPlan(planId) {
    if (!window.confirm("确定删除这项定投计划？已记账的历史账单会保留。")) return;
    const plans = (record().cashbook.plans || []).filter(p => p.id !== planId);
    if (!saveBook({plans})) return;
    if (viewingPlanId === planId) viewingPlanId = null;
    renderDcaPlans();
    notify("已删除定投计划");
  }
  function togglePlanFromCardMenu(planId) {
    const livePlan = (record().cashbook.plans || []).find(p => p.id === planId);
    if (!livePlan) return;
    const st = planStatus(livePlan);
    if (st === "ended_locked") {
      openRestartPlan(livePlan);
      return;
    }
    if (st === "completed_grace") {
      openEditPlan(livePlan);
      el("book-error").textContent = "当前已执行 " + livePlan.doneCount + " 次，若继续定投请增加重复次数。";
      notify("若继续定投，请增加重复次数！");
      return;
    }
    if (st === "active") {
      const updatedPlan = {...livePlan,active:false,stopReason:"paused",endedAt:null};
      const plans = (record().cashbook.plans || []).map(p => p.id === livePlan.id ? updatedPlan : p);
      if (!saveBook({plans})) return;
      renderDcaPlans();
      notify("已暂停定投");
      return;
    }
    const list = accounts(record());
    if (!validPositionId(livePlan.account?.id) || !list.has(livePlan.account.id) ||
        !validPositionId(livePlan.to?.id) || !list.has(livePlan.to.id) ||
        livePlan.account.id === livePlan.to.id) {
      openEditPlan(livePlan);
      el("book-error").textContent = "原定投账户已失效，请重新选择转出和转入账户。";
      notify("原定投账户已失效，请先编辑重新选择");
      return;
    }
    if (livePlan.repeatMode === "custom" && livePlan.totalCount !== null && livePlan.doneCount >= livePlan.totalCount) {
      openEditPlan(livePlan);
      el("book-error").textContent = "当前已执行 " + livePlan.doneCount + " 次，若继续定投请增加重复次数。";
      notify("若继续定投，请增加重复次数！");
      return;
    }
    const clampedDay = clampDcaDay(livePlan.freq,livePlan.day);
    const nextAt = nextResumeTime(livePlan,livePlan.freq,clampedDay);
    const updatedPlan = {...livePlan,day:clampedDay,active:true,stopReason:null,endedAt:null,nextAt};
    delete updatedPlan.lastError;
    const plans = (record().cashbook.plans || []).map(p => p.id === livePlan.id ? updatedPlan : p);
    if (!saveBook({plans})) return;
    runDuePlans();
    renderDcaPlans();
    notify("已开始定投");
  }
  function openPlanCardMenu(card, originPress = null) {
    const planId = card?.dataset.planId;
    const plan = (record().cashbook.plans || []).find(p => p.id === planId);
    if (!plan || typeof openFloatingCardMenu !== "function") return;
    const isActive = planStatus(plan) === "active";
    const vw = window.innerWidth;
    const spread = Math.min(88,Math.max(70,(vw - 96) / 3));
    const specs = [
      {
        action:"edit",label:"编辑",dx:-spread,dyAbove:-94,dyBelow:24,delay:0,
        svg:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'
      },
      {
        action:"toggle",label:isActive ? "暂停定投" : "开始定投",dx:0,dyAbove:-116,dyBelow:44,delay:45,
        svg:isActive
          ? '<rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/>'
          : '<polygon points="7 4 20 12 7 20 7 4"/>'
      },
      {
        action:"delete",label:"删除",dx:spread,dyAbove:-94,dyBelow:24,delay:90,
        svg:'<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6m4-6v6"/>'
      }
    ];
    openFloatingCardMenu(card,specs,action => {
      if (action === "edit") openEditPlan(plan);
      else if (action === "toggle") togglePlanFromCardMenu(plan.id);
      else if (action === "delete") deleteDcaPlan(plan.id);
    },"定投快捷操作",originPress);
  }
  function bindCardPress(listEl,selector,enabled,openMenu) {
    listEl.addEventListener("contextmenu",event => {
      if (event.target.closest(selector)) event.preventDefault();
    });
    let press = null, blocked = false;
    const cancel = () => {
      if (!press) return;
      clearTimeout(press.pressTimer);
      clearTimeout(press.timer);
      press.card.classList.remove("pressing");
      press = null;
    };
    listEl.addEventListener("selectstart",event => { if (enabled()) event.preventDefault(); });
    listEl.addEventListener("dragstart",event => { if (enabled()) event.preventDefault(); });
    listEl.addEventListener("pointerdown",event => {
      blocked = false;
      if (!enabled() || (typeof cardMenuState !== "undefined" && cardMenuState) || (typeof cardMenuClosing !== "undefined" && cardMenuClosing)) return;
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      const card = event.target.closest(selector);
      if (!card) return;
      cancel();
      const info = {card,id:event.pointerId,x:event.clientX,y:event.clientY,pressTimer:0,timer:0};
      info.pressTimer = setTimeout(() => {
        if (press !== info) return;
        card.classList.add("pressing");
      },110);
      info.timer = setTimeout(() => {
        if (press !== info) return;
        if (!card.isConnected || !enabled()) return cancel();
        press = null;
        blocked = true;
        openMenu(card, { id: info.id, x: info.x, y: info.y });
      },310);
      press = info;
    });
    window.addEventListener("pointermove",event => {
      if (!press || event.pointerId !== press.id) return;
      if (Math.hypot(event.clientX - press.x,event.clientY - press.y) > 10) { blocked = true; cancel(); }
    },{passive:true});
    window.addEventListener("pointerup",event => {
      if (press && event.pointerId === press.id) cancel();
    },{passive:true});
    window.addEventListener("pointercancel",event => {
      if (press && event.pointerId === press.id) cancel();
    },{passive:true});
    window.addEventListener("blur",cancel);
    window.addEventListener("orientationchange",cancel);
    document.addEventListener("visibilitychange",() => { if (document.hidden) cancel(); });
    window.addEventListener("scroll",cancel,{passive:true,capture:true});
    listEl.addEventListener("click",event => {
      if (!blocked || !event.detail) return;
      blocked = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
  }
  function openBillMenu(card,press) {
    const manual = card.hasAttribute("data-movement");
    const findRow = () => manual ? record().movements[card.dataset.movement] : entries().find(row => row.id === card.dataset.billId);
    const row = findRow();
    if (!row) return;
    const expense = !manual && row.kind === "expense";
    const specs = [];
    if (expense) specs.push({
      action:"refund",label:"退款",dx:-48,dyAbove:-104,dyBelow:22,delay:0,
      svg:'<path d="m8 3-5 5 5 5M3 8h12a6 6 0 0 1 0 12h-4"/><path d="m11 11 2 3 2-3m-4 4h4m-2-1v4"/>'
    });
    specs.push({
      action:"delete",label:"删除",dx:expense ? 48 : 0,dyAbove:-104,dyBelow:22,delay:expense ? 40 : 0,
      svg:'<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6m4-6v6"/>'
    });
    openFloatingCardMenu(card,specs,action => {
      const current = findRow();
      if (!current || current.kind !== row.kind || !card.isConnected) return;
      if (manual) return openMovementAction(card,true);
      if (action === "refund" && expense) openEntry(null,false,null,null,current);
      else if (action === "delete") pick(el("book-delete"),current,card);
    },"账单快捷操作",press);
  }
  function bindDcaPlansPage() {
    const billsPage = el("bills-page");
    if (billsPage) {
      billsPage.addEventListener("click",event => {
        if (event.target.closest("[data-open-dca-plans]")) openDcaPlans();
      });
    }
    const backBtn = el("dca-plans-back");
    if (backBtn) backBtn.onclick = () => { showPage("bills"); renderBills(); };
    const billsBack = el("dca-plan-bills-back");
    if (billsBack) billsBack.onclick = () => {
      dcaBillBatching = false;
      dcaSelectedBillIds.clear();
      viewingPlanId = null;
      renderDcaPlans();
    };
    const batchBtn = el("dca-bill-batch-btn");
    if (batchBtn) batchBtn.onclick = () => setDcaBillBatchMode(!dcaBillBatching);
    const batchCancel = el("dca-batch-cancel");
    if (batchCancel) batchCancel.onclick = () => setDcaBillBatchMode(false);
    const batchAll = el("dca-batch-all");
    if (batchAll) {
      batchAll.onchange = () => {
        const matched = viewingPlanId ? entries().filter(r => r.planId === viewingPlanId) : [];
        if (batchAll.checked) matched.forEach(r => dcaSelectedBillIds.add(r.id));
        else dcaSelectedBillIds.clear();
        renderDcaPlans();
      };
    }
    const batchEditBtn = el("dca-batch-edit");
    if (batchEditBtn) {
      batchEditBtn.onclick = () => {
        if (!dcaSelectedBillIds.size) return;
        const rows = entries().filter(r => dcaSelectedBillIds.has(r.id)).sort((a,b) => b.at - a.at);
        if (rows.length) openBatchEditBills(rows);
      };
    }
    const addPlanBtn = el("dca-plans-add");
    if (addPlanBtn) addPlanBtn.onclick = () => openNewDca();
    const emptyAddBtn = el("dca-plans-empty-add");
    if (emptyAddBtn) emptyAddBtn.onclick = () => openNewDca();
    const batchDeleteBtn = el("dca-batch-delete");
    if (batchDeleteBtn) {
      batchDeleteBtn.onclick = () => {
        const ids = [...dcaSelectedBillIds];
        if (!ids.length) return;
        if (!window.confirm("确定删除已选的 " + ids.length + " 笔定投账单？账户余额将还原，定投已执行次数与到期日期会同步更新。" + recycleBin.notice)) return;
        try {
          const next = copy(state), active = next[state.mode], touched = new Set();
          const affectedPlans = new Set();
          let deleted = 0;
          for (const id of ids) {
            const live = active.cashbook.entries.find(r => r.id === id);
            if (!live) continue;
            if (live.planId) affectedPlans.add(live.planId);
            applyPost(active,live,null,touched);
            deleted++;
          }
          affectedPlans.forEach(pid => syncPlanAfterBillDeleteOnDraft(active,pid));
          commitBooks(next,touched);
          setDcaBillBatchMode(false);
          notify("已删除 " + deleted + " 笔定投账单");
        } catch (err) {
          notify(err?.message || "删除失败，余额未变动");
        }
      };
    }
    const planBillsList = el("dca-plan-bills-list");
    if (planBillsList) {
      bindCardPress(planBillsList,"[data-bill-id]",() => page === "dcaPlans" && !dcaBillBatching,openBillMenu);
      planBillsList.addEventListener("click",event => {
        const btn = event.target.closest("[data-bill]");
        if (!btn) return;
        if (dcaBillBatching) {
          const id = btn.dataset.billId;
          if (!id) return;
          if (dcaSelectedBillIds.has(id)) dcaSelectedBillIds.delete(id);
          else dcaSelectedBillIds.add(id);
          btn.classList.toggle("selected",dcaSelectedBillIds.has(id));
          const total = viewingPlanId ? entries().filter(r => r.planId === viewingPlanId).length : 0;
          syncDcaBatchBar(total);
          return;
        }
        openEntry(entries()[btn.dataset.bill]);
      });
    }
    const listEl = el("dca-plans-list");
    if (!listEl) return;
    bindCardPress(listEl,".dca-plan-card",() => page === "dcaPlans",openPlanCardMenu);
    listEl.addEventListener("click",event => {
      const card = event.target.closest(".dca-plan-card");
      if (!card) return;
      runDuePlans();
      viewingPlanId = card.dataset.planId;
      renderDcaPlans();
    });
    listEl.addEventListener("keydown",event => {
      const card = event.target.closest(".dca-plan-card");
      if (!card) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        runDuePlans();
        viewingPlanId = card.dataset.planId;
        renderDcaPlans();
      }
    });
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
    if ((editingPlanId || (kind === "transfer" && dcaEnabled)) && dcaRepeatMode === "custom") {
      const rangeText = el("book-dca-range-text");
      if (rangeText) rangeText.textContent = computeDcaRangeText(currentEditingPlan());
    }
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
    grid.innerHTML = calendarDays(dtViewYear,dtViewMonth,
      dtViewYear === dtYear && dtViewMonth === dtMonth ? dtDay : 0);
  }
  function calendarCellAttrs(classes,isToday) {
    return 'class="' + classes + (isToday ? ' today' : '') + '"' + (isToday ? ' aria-current="date"' : '');
  }
  function calendarDays(year,month,selectedDay) {
    const today = new Date();
    const tY = today.getFullYear(), tM = today.getMonth(), tD = today.getDate();
    const firstDow = new Date(year,month,1).getDay();
    const daysInMonth = new Date(year,month + 1,0).getDate();
    let html = "";
    for (let i = 0; i < firstDow; i++) html += '<span class="dt-cal-blank" aria-hidden="true"></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const isSelected = d === selectedDay;
      const isToday = year === tY && month === tM && d === tD;
      const attrs = calendarCellAttrs(isSelected ? "dt-cal-day selected" : "dt-cal-day",isToday);
      html += '<button type="button" ' + attrs + ' data-cal-day="' + d + '" aria-pressed="' + isSelected + '">' + d + '</button>';
    }
    return html;
  }
  function calendarWeeks(year,month,range) {
    const start = new Date(calendarWeekInfo(new Date(year,month,1)).start);
    const today = new Date();
    let html = "";
    for (let offset = 0; offset < 42; offset += 7) {
      const days = Array.from({length:7},(_,i) =>
        new Date(start.getFullYear(),start.getMonth(),start.getDate() + offset + i));
      if (days[0].getMonth() !== month && offset) break;
      const {weekNo,weekYear} = calendarWeekInfo(days[0]);
      const selected = +days[0] === range.start;
      const title = weekYear + "年第" + weekNo + "周，" + formatYmd(days[0]) + "至" + formatYmd(days[6]);
      // Anchor in the displayed month, including weeks straddling a year boundary.
      const day = days.find(d => d.getMonth() === month).getDate();
      html += '<button type="button" class="bill-week' + (selected ? ' selected' : '') +
        '" aria-pressed="' + selected + '" aria-label="' + title + '" data-cal-day="' + day + '">' +
        '<span class="week-number">' + weekNo + '</span>';
      for (const d of days) {
        const isToday = d.toDateString() === today.toDateString();
        const attrs = calendarCellAttrs(d.getMonth() !== month ? "outside-month" : "",isToday);
        html += '<span ' + attrs + '>' + d.getDate() + '</span>';
      }
      html += '</button>';
    }
    return html;
  }

  let closeBillPicker;
  function bindBillPicker() {
    const trigger = el("bill-month"), panel = el("bill-picker"), calendar = el("bill-calendar");
    const wheels = el("bill-wheels"), yearCol = el("bill-wheel-year"), monthCol = el("bill-wheel-month"), dayCol = el("bill-wheel-day");
    const title = el("bill-cal-month-btn"), done = el("bill-picker-done");
    const foot = el("bill-picker-foot"), rangeBtn = el("bill-picker-range"), allBtn = el("bill-picker-all");
    const rangeWrap = el("bill-picker-range-wrap"), startBtn = el("bill-range-start"), endBtn = el("bill-range-end");
    const prev = el("bill-cal-prev"), next = el("bill-cal-next");
    let year, month, day = 1, dayCount = 0;
    let yearWheel, monthWheel, dayWheel;
    let pickerRangeOpen = false, pickerRangeField = null;
    let draftStart = null, draftEnd = null, savedMonthBeforeRange = null;
    let rangeHideTimer = 0;
    const withCalendar = () => billPeriod === "day" || billPeriod === "week";
    const activeDraft = () => pickerRangeField === "start" ? draftStart : pickerRangeField === "end" ? draftEnd : null;

    function syncDayWheel(y,m,d) {
      const count = daysInMonth(y,m);
      const clamped = Math.max(1,Math.min(count,d));
      day = clamped;
      if (dayCol) {
        dayCol.setAttribute("aria-valuemax",String(count));
        dayCol.setAttribute("aria-valuenow",String(clamped));
      }
      if (!dayWheel) return clamped;
      if (count !== dayCount) {
        dayCount = count;
        dayWheel.setItems(Array.from({length:count},(_,i) => ({value:i + 1,label:(i + 1) + "日"})),clamped);
      } else {
        dayWheel.setValue(clamped);
      }
      return clamped;
    }
    function updateRangeUI() {
      if (rangeBtn) {
        rangeBtn.setAttribute("aria-pressed",String(pickerRangeOpen));
        rangeBtn.setAttribute("aria-expanded",String(pickerRangeOpen));
      }
      if (allBtn) {
        allBtn.setAttribute("aria-pressed",String(isHistoryAll() && !pickerRangeOpen));
      }
      if (draftStart && startBtn) {
        startBtn.textContent = formatRangePill(draftStart);
        const active = pickerRangeOpen && pickerRangeField === "start";
        startBtn.classList.toggle("active",active);
        startBtn.setAttribute("aria-pressed",String(active));
      }
      if (draftEnd && endBtn) {
        endBtn.textContent = formatRangePill(draftEnd);
        const active = pickerRangeOpen && pickerRangeField === "end";
        endBtn.classList.toggle("active",active);
        endBtn.setAttribute("aria-pressed",String(active));
      }
      const showDay = page === "history" && pickerRangeOpen && !!pickerRangeField;
      wheels.classList.toggle("has-day",showDay);
      if (dayCol) {
        dayCol.tabIndex = showDay ? 0 : -1;
        dayCol.setAttribute("aria-hidden",String(!showDay));
      }
    }
    function setRangeOpen(open,instant = false) {
      clearTimeout(rangeHideTimer);
      if (!rangeWrap) return;
      if (open) {
        rangeWrap.hidden = false;
        rangeWrap.inert = false;
        if (instant) {
          rangeWrap.dataset.open = "true";
        } else {
          rangeWrap.dataset.open = "false";
          void rangeWrap.offsetHeight;
          rangeWrap.dataset.open = "true";
          setTimeout(() => {
            if (pickerRangeOpen && !panel.hidden && panel.scrollHeight > panel.clientHeight) {
              panel.scrollTop = panel.scrollHeight;
            }
          },270);
        }
      } else {
        rangeWrap.dataset.open = "false";
        rangeWrap.inert = true;
        const reduced = instant || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
        if (reduced) rangeWrap.hidden = true;
        else rangeHideTimer = setTimeout(() => {
          if (rangeWrap.dataset.open === "false") rangeWrap.hidden = true;
        },270);
      }
    }
    function updateTitle() {
      if (page === "history" && pickerRangeOpen && pickerRangeField) {
        const cur = activeDraft();
        el("bill-cal-month-label").textContent = cur ? formatRangePill(cur) : year + "年" + (month + 1) + "月";
        yearCol.setAttribute("aria-valuenow",year);
        monthCol.setAttribute("aria-valuenow",month + 1);
        if (dayCol) dayCol.setAttribute("aria-valuenow",day);
        return;
      }
      el("bill-cal-month-label").textContent = year + "年" + (billPeriod === "year" ? "" : (month + 1) + "月");
      yearCol.setAttribute("aria-valuenow",year);
      monthCol.setAttribute("aria-valuenow",month + 1);
    }
    function onYearOrMonthChange() {
      if (page === "history" && pickerRangeOpen && pickerRangeField) {
        dayWheel?.settle();
        const target = activeDraft();
        if (target) {
          target.y = year;
          target.m = month;
          target.d = syncDayWheel(year,month,target.d);
          updateRangeUI();
        }
      } else if (page === "history" && pickerRangeOpen && !pickerRangeField && draftStart && draftEnd) {
        draftStart = {y:year,m:month,d:1};
        draftEnd = {y:year,m:month,d:daysInMonth(year,month)};
        updateRangeUI();
      }
      updateTitle();
    }
    function prepareWheels() {
      if (!yearWheel) {
        yearWheel = createIosWheel(yearCol,i => { year = 1970 + i; onYearOrMonthChange(); });
        monthWheel = createIosWheel(monthCol,i => { month = i; onYearOrMonthChange(); },{loop:true});
        if (dayCol) {
          dayWheel = createIosWheel(dayCol,i => {
            day = i + 1;
            if (page === "history" && pickerRangeOpen && pickerRangeField) {
              const target = activeDraft();
              if (target) {
                target.d = day;
                updateRangeUI();
              }
            }
            updateTitle();
          },{loop:true});
        }
        yearWheel.setItems(Array.from({length:9999 - 1970 + 1},(_,i) =>
          ({value:1970 + i,label:(1970 + i) + "年"})),year);
        monthWheel.setItems(dtMonths,month);
        dayCount = 0;
        syncDayWheel(year,month,day);
      } else {
        yearWheel.setValue(year);
        monthWheel.setValue(month);
        syncDayWheel(year,month,day);
      }
    }
    function settleWheels() {
      if (wheels.hidden) return;
      yearWheel?.settle();
      monthWheel?.settle();
      if (wheels.classList.contains("has-day")) dayWheel?.settle();
    }
    function draw(showWheels) {
      const week = billPeriod === "week";
      const isHist = page === "history";
      title.disabled = !withCalendar();
      title.classList.toggle("open",showWheels);
      title.setAttribute("aria-expanded",String(showWheels));
      el("bill-cal-nav").hidden = showWheels;
      done.hidden = !showWheels;
      calendar.hidden = showWheels;
      wheels.hidden = !showWheels;
      monthCol.hidden = billPeriod === "year";
      if (dayCol) dayCol.hidden = !isHist || billPeriod === "year";
      wheels.classList.toggle("year-only",monthCol.hidden);
      if (foot) foot.hidden = !isHist;
      if (!isHist) {
        wheels.classList.remove("has-day");
        setRangeOpen(false,true);
      }
      updateRangeUI();
      updateTitle();
      if (showWheels) {
        prepareWheels();
        return;
      }
      prev.disabled = year === 1970 && month === 0;
      next.disabled = year === 9999 && month === 11;
      calendar.classList.toggle("is-week",week);
      el("bill-cal-weekdays").innerHTML = (week ? ["周号","一","二","三","四","五","六","日"] :
        ["周日","周一","周二","周三","周四","周五","周六"]).map(d => "<span>" + d + "</span>").join("");
      const range = selectedRange(), dayVal = new Date(range.start);
      el("bill-cal-grid").innerHTML = week ? calendarWeeks(year,month,range) :
        calendarDays(year,month,year === dayVal.getFullYear() && month === dayVal.getMonth() ? dayVal.getDate() : 0);
    }
    closeBillPicker = () => {
      settleWheels();
      clearTimeout(rangeHideTimer);
      pickerRangeOpen = false;
      pickerRangeField = null;
      wheels.classList.remove("has-day");
      if (dayCol) {
        dayCol.tabIndex = -1;
        dayCol.setAttribute("aria-hidden","true");
      }
      if (rangeWrap) {
        rangeWrap.dataset.open = "false";
        rangeWrap.inert = true;
        rangeWrap.hidden = true;
      }
      panel.hidden = true;
      trigger.setAttribute("aria-expanded","false");
      trigger.focus({preventScroll:true});
    };
    function accept(dayVal) {
      const wasMonth = historyMode === "month";
      historyMode = "month";
      historyRange = null;
      if (!wasMonth) { billSelection?.clear(); dismissBillBatch(); }
      el("toast").hidden = true;
      selectBillDate(new Date(year,month,dayVal,12));
      closeBillPicker();
      renderBills();
    }
    function editRangeField(field) {
      if (page !== "history" || !pickerRangeOpen) return;
      settleWheels();
      pickerRangeField = field;
      const target = field === "start" ? draftStart : draftEnd;
      if (!target) return;
      year = target.y;
      month = target.m;
      day = target.d;
      yearWheel?.setValue(year);
      monthWheel?.setValue(month);
      syncDayWheel(year,month,day);
      updateRangeUI();
      updateTitle();
    }
    if (rangeBtn) rangeBtn.onclick = () => {
      if (page !== "history") return;
      settleWheels();
      if (!pickerRangeOpen) {
        savedMonthBeforeRange = {year,month};
        draftStart = {y:year,m:month,d:1};
        draftEnd = {y:year,m:month,d:daysInMonth(year,month)};
        pickerRangeOpen = true;
        pickerRangeField = null;
        setRangeOpen(true);
        updateRangeUI();
        updateTitle();
      } else {
        pickerRangeOpen = false;
        pickerRangeField = null;
        const back = savedMonthBeforeRange || {
          year:(billAnchor || new Date()).getFullYear(),
          month:(billAnchor || new Date()).getMonth()
        };
        year = back.year;
        month = back.month;
        day = 1;
        yearWheel?.setValue(year);
        monthWheel?.setValue(month);
        setRangeOpen(false);
        updateRangeUI();
        updateTitle();
      }
    };
    if (startBtn) startBtn.onclick = () => editRangeField("start");
    if (endBtn) endBtn.onclick = () => editRangeField("end");
    if (allBtn) allBtn.onclick = () => {
      if (page !== "history") return;
      if (historyMode === "all" && !pickerRangeOpen) {
        settleWheels();
        return accept(1);
      }
      historyMode = "all";
      historyRange = null;
      historyExpandedMonths.clear();
      billSelection?.clear();
      dismissBillBatch();
      el("toast").hidden = true;
      closeBillPicker();
      renderBills();
    };
    trigger.onclick = () => {
      if (!panel.hidden) return closeBillPicker();
      const date = billAnchor || new Date();
      const baseYear = date.getFullYear(), baseMonth = date.getMonth();
      if (page === "history" && isHistoryRange()) {
        pickerRangeOpen = true;
        pickerRangeField = "start";
        savedMonthBeforeRange = {year:baseYear,month:baseMonth};
        draftStart = {...historyRange.start};
        draftEnd = {...historyRange.end};
        year = draftStart.y;
        month = draftStart.m;
        day = draftStart.d;
      } else {
        pickerRangeOpen = false;
        pickerRangeField = null;
        savedMonthBeforeRange = null;
        draftStart = null;
        draftEnd = null;
        year = baseYear;
        month = baseMonth;
        day = 1;
      }
      panel.hidden = false;
      panel.scrollTop = 0;
      trigger.setAttribute("aria-expanded","true");
      draw(!withCalendar());
      if (page === "history") {
        setRangeOpen(pickerRangeOpen,true);
        updateRangeUI();
        updateTitle();
        if (pickerRangeOpen && pickerRangeField) syncDayWheel(year,month,day);
      }
      (wheels.hidden ? title : yearCol).focus({preventScroll:true});
    };
    for (const button of [prev,next]) button.onclick = () => {
      const date = new Date(year,month + (button === prev ? -1 : 1),1);
      year = date.getFullYear();
      month = date.getMonth();
      draw(false);
    };
    title.onclick = () => {
      settleWheels();
      draw(wheels.hidden);
    };
    done.onclick = () => {
      settleWheels();
      if (page === "history" && pickerRangeOpen) {
        if (!draftStart || !draftEnd) return;
        if (compareYmd(draftStart,draftEnd) > 0) {
          notify("起始日期不能晚于结束日期");
          return;
        }
        const changed = historyMode !== "range" || !historyRange ||
          compareYmd(historyRange.start,draftStart) !== 0 || compareYmd(historyRange.end,draftEnd) !== 0;
        historyMode = "range";
        historyRange = {start:{...draftStart},end:{...draftEnd}};
        if (changed) {
          historyCollapsedRangeMonths.clear();
          billSelection?.clear();
          dismissBillBatch();
        }
        el("toast").hidden = true;
        closeBillPicker();
        renderBills();
        return;
      }
      if (!withCalendar()) return accept(1);
      draw(false);
      title.focus({preventScroll:true});
    };
    calendar.onclick = event => {
      const cell = event.target.closest("[data-cal-day]");
      if (cell) accept(Number(cell.dataset.calDay));
    };
    // The pointer-driven wheels handle inertia. Suppress native touch flings
    // here so the browser does not consume the next tap to stop scrolling.
    wheels.addEventListener("touchstart",event => event.preventDefault(),{passive:false});
    wheels.onkeydown = event => {
      if (event.key === "Enter") {
        event.preventDefault();
        done.click();
        return;
      }
      const step = {ArrowUp:-1,ArrowDown:1,PageUp:-10,PageDown:10}[event.key];
      if (!step) return;
      event.preventDefault();
      settleWheels();
      if (event.target === yearCol) {
        year = Math.max(1970,Math.min(9999,year + step));
        yearWheel.setValue(year);
        onYearOrMonthChange();
      } else if (event.target === monthCol) {
        month = (month + step + 12) % 12;
        monthWheel.setValue(month);
        onYearOrMonthChange();
      } else if (event.target === dayCol && wheels.classList.contains("has-day")) {
        const maxD = daysInMonth(year,month);
        day = ((day - 1 + step) % maxD + maxD) % maxD + 1;
        dayWheel.setValue(day);
        const target = activeDraft();
        if (target) {
          target.d = day;
          updateRangeUI();
        }
        updateTitle();
      }
    };
    document.addEventListener("click",event => {
      if (panel.hidden || panel.contains(event.target) || trigger.contains(event.target)) return;
      closeBillPicker();
      if (!event.target.closest("[data-month-step]")) {
        event.preventDefault();
        event.stopPropagation();
      }
    },true);
    return () => {
      if (!panel.hidden && !calendar.hidden) draw(false);
    };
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

    datePill.onclick = () => {
      if (isEditingLocked()) { notify("定投已结束！"); return; }
      const ep = currentEditingPlan();
      if (ep && planStatus(ep) === "paused") {
        notify("暂停中的定投暂不支持修改起始日期，请先继续定投");
        return;
      }
      setInlinePicker("date");
    };
    timePill.onclick = () => {
      if (isEditingLocked()) { notify("定投已结束！"); return; }
      setInlinePicker("time");
    };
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
  function historyExportRange() {
    if (!isHistoryRange()) return null;
    const range = selectedRange();
    return {
      start:range.start,
      end:range.end,
      label:formatRangeDot(range.from) + " 至 " + formatRangeDot(range.to),
      fileTag:formatRangeDot(range.from) + "-" + formatRangeDot(range.to)
    };
  }
  return {openHistory,renderBills,historyExportRange,legs,checkDraft,checkDeletedBills,restoreBills,recycledContent,commitBooks,
    clean,bind,monthly,replayRepayment,validateMovement,renderSummary,runDuePlans,back,openFor,validBillId,movementTitle,
    calendarWeekInfo,computePeriodStats,setActivePeriodCard,
    refundDeleteNotice,editBill:row => openEntry(row),deleteBill:row => {
      const pid = row?.planId || null;
      const next = copy(state), active = next[state.mode], touched = new Set();
      applyPost(active,row,null,touched);
      if (pid) syncPlanAfterBillDeleteOnDraft(active,pid);
      commitBooks(next,touched);
    }};

})();
