// Node 22+ and Playwright. CHROMIUM_PATH=/usr/bin/chromium node --test tests/liability.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {join} = require("node:path");
const {chromium} = require("playwright");
let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function ledger(t,mobile = false,revision) {
  const root = join(__dirname,mobile ? "../Asset ledger android/app/src/main/assets/ledger" : "../Asset ledger web/dist/client");
  const p = await browser.newPage({viewport:{width:320,height:720},hasTouch:true,isMobile:true,timezoneId:"Asia/Shanghai"});
  t.after(() => p.close());
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror",e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors,[]));
  await p.route("**/*",route => {
    const u = new URL(route.request().url());
    if (u.host !== "ledger.test" || !/^\/[\w.-]+\.(html|js|mjs)$/.test(u.pathname)) return route.abort();
    if (revision) {
      const path = require("node:path").relative(join(__dirname,".."),root).split(require("node:path").sep).join("/");
      const body = require("node:child_process").execFileSync("git",["show",revision+":"+path+u.pathname],{cwd:__dirname});
      return route.fulfill({body,contentType:u.pathname.endsWith(".html") ? "text/html" : "application/javascript"});
    }
    return route.fulfill({path:join(root,u.pathname)});
  });
  await p.clock.setFixedTime(new Date("2026-07-15T12:30:20+08:00"));
  // Historical fixtures read each script via git show. Keep the interaction timeout separate.
  await p.goto("https://ledger.test/index.html",{timeout:revision ? 30000 : 15000});
  await p.evaluate(() => {
    window.setup = (bank = 10000,debt = 0,stock = 0) => {
      const personal = cleanRecord({amounts:{cash:bank*100,liability:debt*100,growth:stock*100},positions:{
        cash:[demoPosition(1,"银行卡",bank*100)],growth:[demoPosition(2,"南京高科",stock*100)],
        liability:[demoPosition(3,"花呗",debt*100),demoPosition(4,"信用卡",0)]
      },cashbook:{last:{from:demoPosition(1).id,categories:{expense:"snacks",income:"salary"}}}});
      save({...state,mode:"personal",personal},true);
      resetAmountEdits();
      clearDetailDrafts();
      amountDraft = null;
      showPage("dashboard");
    };
    window.enter = (mode,source,target,amount,interest,date="2026-07-05T12:00") => {
      el("book-add").click();
      document.querySelector('[data-kind="'+mode+'"]').click();
      const pick = (role,id) => {
        document.querySelector('[data-pick="'+role+'"]').click();
        const button = document.querySelector('[data-account="'+demoPosition(id).id+'"]');
        if (!button) throw Error("Missing account " + id);
        button.click();
      };
      pick("from",source);
      if (target) pick("to",target);
      el("book-date").value = date;
      el("book-note").value = "核对";
      el("book-amount").value = amount;
      if (interest !== null && interest !== undefined) {
        el("interest-toggle").click();
        el("book-interest").value = interest;
      }
      el("book-form").requestSubmit();
      return el("book-error").textContent;
    };
    window.inspect = (month="2026-07") => {
      const r = record();
      const {total,net} = totals(r.amounts);
      return [r.amounts.cash,r.amounts.growth,r.amounts.liability,total,net,
        r.cashbook.entries.length,r.movements.length,bookkeeping.monthly(month)];
    };
  });
  return p;
}

test("借债消费、融资买股、借款到账、只还本金及跨月统计",async t => {
  const p = await ledger(t);
  const results = await p.evaluate(() => {
    const values = [];
    setup();
    enter("expense",3,null,30);
    values.push(inspect());
    enter("repay",1,3,30,null,"2026-08-01T08:00");
    values.push(inspect("2026-08"));
    setup(8000,0,2000);
    enter("transfer",3,2,5000);
    values.push(inspect());
    setup();
    enter("transfer",3,1,800);
    values.push(inspect());
    setup(10000,-30);
    enter("repay",1,3,20,0);
    values.push(inspect());
    return values;
  });
  const empty = {income:0,expense:0,borrowExpense:0,borrowFinance:0,repaid:0,cashFlow:0,netBorrow:0};
  assert.deepEqual(results,[
    [1000000,0,-3000,1000000,997000,1,1,{...empty,expense:3000,borrowExpense:3000,netBorrow:3000}],
    [997000,0,0,997000,997000,2,3,{...empty,repaid:3000,cashFlow:-3000,netBorrow:-3000}],
    [800000,700000,-500000,1500000,1000000,1,2,{...empty,borrowFinance:500000,netBorrow:500000}],
    [1080000,0,-80000,1080000,1000000,1,2,{...empty,borrowFinance:80000,netBorrow:80000,cashFlow:80000}],
    [998000,0,-1000,998000,997000,1,2,{...empty,repaid:2000,cashFlow:-2000,netBorrow:-2000}]
  ]);
});

for (const mobile of [false,true]) test((mobile?"Android 资源":"网页")+" · 窄屏带息还款、动账编辑、撤销重做及重载",async t => {
  const p = await ledger(t,mobile);
  await p.evaluate(() => { setup(10000,-8000); document.body.style.fontSize="24px"; });
  await p.tap("#book-add");
  assert.deepEqual(await p.locator("#book-kinds button").allTextContents(),["支出","收入","转账","还款"]);
  await p.tap("[data-kind=transfer]");
  assert.equal(await p.innerText("#book-amount-label"),"金额：");
  assert.ok(await p.isHidden("#interest-row"));
  await p.tap("[data-kind=repay]");
  assert.equal(await p.innerText("#book-amount-label"),"还本：");
  assert.ok(await p.isHidden("#book-interest"));
  await p.tap("#book-to-row");
  assert.equal(await p.locator('[data-account$="0001"]').count(),0);
  await p.tap('[data-account$="0003"]');
  await p.fill("#book-amount","3500");
  await p.tap("#interest-toggle");
  assert.equal(await p.inputValue("#book-interest"),"");
  await p.fill("#book-interest","1500");
  await p.fill("#book-note","还贷款");
  assert.ok(await p.evaluate(() => {
    const box = id => el(id).getBoundingClientRect();
    return box("interest-toggle").right <= box("book-interest").left && box("book-interest").bottom <= box("book-time-row").top &&
      box("book-from").right <= box("book-to").left && document.documentElement.scrollWidth <= innerWidth;
  }));
  await p.tap("#book-form .primary");
  const data = () => p.evaluate(() => [record().amounts.cash,record().amounts.liability,record().cashbook.entries.length,record().movements.length]);
  assert.deepEqual(await data(),[500000,-450000,2,3]);
  await p.reload();
  assert.deepEqual(await data(),[500000,-450000,2,3]);
  const {rows,events,stats} = await p.evaluate(() => ({rows:record().cashbook.entries,events:record().movements,stats:bookkeeping.monthly("2026-07")}));
  assert.deepEqual([stats.repaid,stats.expense,stats.cashFlow],[350000,150000,-500000]);
  assert.equal(rows[0].repaymentId,rows[1].repaymentId);
  assert.notEqual(rows[0].id,rows[1].id);
  assert.deepEqual(events.map(e => e.bookId),[rows[0].id,rows[0].id,rows[1].id]);
  assert.equal(rows[1].categoryId,"interestExpense");
  await p.tap("#book-banner");
  await p.getByText("利息支出",{exact:true}).first().tap();
  assert.equal(await p.inputValue("#book-amount"),"3500.00");
  assert.equal(await p.inputValue("#book-interest"),"1500.00");
  assert.equal(await p.inputValue("#book-note"),"还贷款");
  await p.tap("#interest-toggle");
  assert.equal(await p.inputValue("#book-interest"),"");
  await p.tap("#book-form .primary");
  assert.deepEqual(await data(),[650000,-450000,1,2]);
  await p.evaluate(()=>replayAmountEdit(true));
  assert.deepEqual(await data(),[500000,-450000,2,3]);
  await p.evaluate(()=>replayAmountEdit(false));
  assert.deepEqual(await data(),[650000,-450000,1,2]);
  await p.reload();
  assert.deepEqual(await data(),[650000,-450000,1,2]);
});

test("结清、非法金额、双击、草稿隔离、写入失败和跨月冲突拒绝",async t => {
  const p = await ledger(t);
  const errors = await p.evaluate(() => {
    const failures = [];
    for (const [bank,principal,interest] of [[600,501,0],[519,500,20],[600,0,0],[600,1,""],[600,1,"0.001"],[600,1,-1]]) {
      setup(bank,-500);
      const before = JSON.stringify(state);
      if (!enter("repay",1,3,principal,interest) || before !== JSON.stringify(state)) failures.push([bank,principal,interest]);
    }
    setup(600,-500);
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error("quota"); };
    const before = JSON.stringify(state);
    if (!enter("repay",1,3,500,20) || before !== JSON.stringify(state)) failures.push("quota");
    Storage.prototype.setItem = set;
    setCategoryAmountDraft("gold",1234);
    el("book-form").requestSubmit();
    el("book-form").requestSubmit();
    if (record().amounts.cash !== 8000 || record().amounts.liability !== 0 || record().amounts.gold || categoryDraftAmount("gold") !== 1234) failures.push("double");
    setup();
    enter("expense",3,null,30);
    enter("repay",1,3,30,null,"2026-08-01T09:00");
    enter("expense",3,null,40,null,"2026-09-01T09:00");
    const saved = JSON.stringify(state);
    try { bookkeeping.deleteBill(record().cashbook.entries[0]); failures.push("deleted"); }
    catch(e) { if (!e.message.includes("花呗") || !e.message.includes("8")) failures.push(e.message); }
    if (JSON.stringify(state)!==saved) failures.push("mutated");
    if (!enter("repay",1,3,1,null,"2026-06-01T08:00") || JSON.stringify(state)!==saved) failures.push("backdate");
    return failures;
  });
  assert.deepEqual(errors,[]);
});

test("仓位、示例数据、旧同名分类、备份校验与转移边界",async t => {
  const p = await ledger(t);
  const values = await p.evaluate(() => {
    const result = [];
    const demo = cleanRecord(buildDemoRecord());
    if (totals(demo.amounts).total !== 24000000) result.push("total");
    for (const row of demo.cashbook.entries) {
      if (demo.movements.filter(e=>e.bookId===row.id).length !== (row.to?2:1)) result.push(row.id);
      if (row.planId && !demo.cashbook.plans.some(plan=>plan.id===row.planId)) result.push(row.planId);
    }
    const old = cleanDemoRecord(buildDemoRecord(new Date(),"3.1.8.3"));
    if (!old.positions.liability) result.push("demo migration");
    const custom = {id:"custom-0000000000000142",parent:null,name:"负债"};
    const migrated = cleanRecord({categories:{added:[custom]},amounts:{[custom.id]:100}});
    const roots = buildCatalog(cleanRecord(migrated).categories).portfolio;
    if (roots.at(-1).id!=="liability" || roots.at(-2).isLiability || roots.filter(n=>n.name==="负债").length!==2) result.push("roots");
    for (const [current,ratio] of [[0,0],[50,10],[250,50],[500,100],[600,120]]) {
      const m = limitMetrics("liability",{base:"total",rate:500},{total:1000000,liability:-current*100},{});
      if (m.ratio!==ratio || m.max!==-50000 || m.remaining!==50000-current*100 || m.fill!==Math.min(100,ratio)) result.push(m);
    }
    for (const current of [0,-1]) {
      const m = limitMetrics("liability",{baseType:"fixed",fixed:0},{total:100,liability:current},{});
      if (m.ratio!==(current?null:0) || Object.is(m.max,-0)) result.push(m);
    }
    const bad = copy(demo);
    bad.positions.liability[0].isLiability = false;
    try { cleanRecord(bad); result.push("wrong flag"); } catch {}
    const source = demo.positions.liability[0].id;
    try { commitTransfers([{source:"liability",target:"cash",itemId:source}]); result.push("wrong tree"); } catch {}
    if (!planAssetImport([{category:"liability",cents:100,name:"x"}],true).invalid) result.push("ocr");
    return result;
  });
  assert.deepEqual(values,[]);
});

test("本息第二笔构造失败、复制、从动账成组删除及备份与 CSV 往返",async t => {
  const p = await ledger(t);
  const check = await p.evaluate(async () => {
    const result = [];
    setup(10000,-8000);
    const raw = localStorage.getItem(storageKey);
    const random = crypto.getRandomValues.bind(crypto);
    let count = 0;
    crypto.getRandomValues = data => {
      if (++count === 3) throw Error("利息账单失败");
      return random(data);
    };
    const error = enter("repay",1,3,3500,1500);
    delete crypto.getRandomValues;
    if (!error.includes("利息账单失败") || raw !== localStorage.getItem(storageKey) || record().movements.length) result.push("rollback");
    el("book-form").requestSubmit();
    const [principal,fee] = record().cashbook.entries;
    bookkeeping.editBill(fee);
    el("book-copy").click();
    el("book-form").requestSubmit();
    const rows = record().cashbook.entries;
    if (new Set(rows.map(r=>r.id)).size!==4 || new Set(rows.map(r=>r.repaymentId)).size!==2) result.push("copy");
    openMovementHistory(null,null,null);
    const csv = movementCsv(visibleMovements());
    if (!csv.includes(principal.id) || !csv.includes(fee.id) || !csv.includes(fee.repaymentId) || csv.split("\r\n").length!==8) result.push("csv");
    updateMovement(2,0,true);
    if (record().cashbook.entries.length!==2 || record().movements.length!==3 || record().amounts.cash!==500000 ||
        record().cashbook.entries.some(row=>row.repaymentId===fee.repaymentId)) result.push("delete");
    replayAmountEdit(true);
    if (record().movements.length!==6 || record().amounts.cash!==0) result.push("undo");
    replayAmountEdit(false);
    const backup = JSON.stringify({format:"asset-ledger",version:1,state});
    const expected = JSON.stringify(cleanRecord(record()));
    setup();
    window.confirm = () => true;
    await importLedgerBackup(new File([backup],"backup.json"));
    if (JSON.stringify(record())!==expected) result.push("backup");
    return result;
  });
  assert.deepEqual(check,[]);
  await p.reload();
  assert.deepEqual(await p.evaluate(()=>[record().amounts.cash,record().amounts.liability,record().movements.length]),[500000,-450000,3]);
});

test("收支方向、回填、先选转入端、跨类型清理及定投限制",async t => {
  const p = await ledger(t);
  assert.deepEqual(await p.evaluate(() => {
    setup();
    bookkeeping.openFor(demoPosition(3).id);
    const choose = mode => document.querySelector('[data-kind="'+mode+'"]').click();
    const options = role => {
      document.querySelector('[data-pick="'+role+'"]').click();
      const list = [...document.querySelectorAll("[data-account]")].map(b=>+b.dataset.account.slice(-1));
      el("book-close").click();
      return list;
    };
    const result = [options("from")];
    choose("income");
    result.push(el("book-from").textContent,options("from"));
    choose("transfer");
    document.querySelector('[data-pick="to"]').click();
    document.querySelector('[data-account$="0002"]').click();
    result.push(options("from"));
    el("book-dca-toggle").click();
    result.push(options("from"));
    choose("repay");
    result.push(options("to"),options("from"));
    choose("transfer");
    result.push(options("to"));
    return result;
  }),[[1,2,3,4],"请选择具体资产",[1,2],[1,3,4],[1],[3,4],[1,2],[1,2]]);
});

test("批量导入过滤负债收款端，后续行余额不足时整批拒绝",async t => {
  const p = await ledger(t);
  await p.evaluate(() => { setup(1,0); window.confirm=()=>true; el("book-banner").click(); el("bill-import-open").click(); });
  const csv = ["交易时间,收/支,金额,交易对方,商品,状态","2026-07-12 10:15:02,支出,30,便利店,水果,交易成功",
    "2026-07-13 12:00:00,支出,20,餐厅,午餐,交易成功"].join("\n");
  await p.setInputFiles("#bi-file",{name:"账单.csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
  const field = (n,key) => p.locator('[data-number="'+n+'"] [data-field="'+key+'"]');
  await field(1,"kind").selectOption("income");
  assert.equal(await field(1,"from").locator('option[value$="0003"]').count(),0);
  await field(1,"kind").selectOption("expense");
  for (const n of [1,2]) {
    await field(n,"categoryId").selectOption("snacks");
    await field(n,"from").selectOption(n===1?"position-0000000000000003":"position-0000000000000001");
    await field(n,"checked").check();
  }
  await p.tap("#bi-confirm");
  assert.match(await p.innerText("#bi-error"),/余额不足/);
  assert.deepEqual(await p.evaluate(()=>[record().cashbook.entries.length,record().amounts.liability]),[0,0]);
  await field(2,"from").selectOption("position-0000000000000004");
  await p.tap("#bi-confirm");
  assert.deepEqual(await p.evaluate(()=>[record().cashbook.entries.map(r=>r.debtAction),record().amounts.liability]),[["borrow","borrow"],-5000]);
});

test("负债项目归类、改期、按上级固定额度计算及系统节点保护",async t => {
  const p = await ledger(t);
  const errors = await p.evaluate(() => {
    const errors = [];
    setup(2000,-500);
    const node = byId.liability;
    const first = makeCategory("贷款","liability",[]);
    const second = {...makeCategory("房贷",first.id,[]),isLiability:true};
    const id = demoPosition(3).id;
    enter("repay",1,3,200,10);
    commitTransfers([{source:"liability",target:second.id,itemId:id}],[first,second]);
    const r = record();
    if (r.amounts.liability!==0 || r.amounts[second.id]!==-30000 || !r.positions[second.id][0].isLiability) errors.push("move");
    const limits = {[first.id]:{baseType:"fixed",fixed:50001},[second.id]:{baseType:"limit",base:first.id,rate:5000}};
    const m = limitMetrics(second.id,limits[second.id],totals(r.amounts),limits);
    if (m.max!==-25000 || m.ratio!==120 || m.status!=="over") errors.push("cap");
    if (canUseCurrentBase("cash",byId[second.id]) || canUseCurrentBase("liability",byId[second.id])) errors.push("base");
    bookkeeping.editBill(r.cashbook.entries[0]);
    el("book-date").value = "2026-07-04T09:00";
    el("book-amount").value = "300";
    el("book-form").requestSubmit();
    if (record().amounts[second.id]!==-20000 || record().movements[1].category!=="liability" ||
        record().movements.at(-1).itemAfter!==-20000 || record().movements.at(-1).after!==-20000) errors.push("edit");
    deleteCategory(node);
    renameCategory("liability","其它");
    if (byId.liability.name!=="负债" || portfolio.at(-1).id!=="liability") errors.push("root");
    return errors;
  });
  assert.deepEqual(errors,[]);
});

test("清空历史后保留账单的时间约束，新账不会复活已清空动账",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(() => {
    setup();
    enter("expense",3,null,30);
    enter("repay",1,3,30,null,"2026-08-01T09:00");
    openMovementHistory(null,null,null);
    el("history-clear").click();
    el("clear-confirm").click();
    enter("expense",3,null,40,null,"2026-09-01T09:00");
    try { bookkeeping.deleteBill(record().cashbook.entries[0]); return "unexpected success"; }
    catch (e) { return [record().movements.length,record().cashbook.entries.length,record().amounts.liability,e.message.includes("花呗")]; }
  });
  assert.deepEqual(result,[1,3,-4000,true]);
});

test("新建项目同分钟还款、固定额度保存和重载，普通仓位排除负债",async t => {
  const p = await ledger(t);
  await p.evaluate(() => setup());
  await p.tap("button[data-page=assets]");
  await p.tap('[data-details="liability"]');
  await p.tap("#detail-add");
  await p.fill("#position-name","测试贷款");
  await p.fill("#position-value","500");
  await p.tap("#position-submit");
  await p.tap("#detail-back");
  await p.evaluate(() => openLimit("liability",el("manage-categories")));
  await p.selectOption("#limit-mode","fixed");
  await p.fill("#limit-fixed","250");
  await p.tap("#save-limit");
  assert.match(await p.innerText('[data-open-details="liability"]'),/200%/);
  await p.tap("#book-add");
  await p.tap("[data-kind=repay]");
  await p.tap("#book-to-row");
  await p.locator("#book-options [data-account]").filter({hasText:"测试贷款"}).tap();
  await p.fill("#book-amount","500");
  await p.tap("#book-form .primary");
  await p.reload();
  assert.deepEqual(await p.evaluate(() => [record().positions.liability.at(-1).amount,record().limits.liability.fixed,
    record().amounts.cash,record().movements.length,canUseCurrentBase("cash",byId.liability)]),[0,25000,950000,3,false]);
});

for (const mobile of [false,true]) test((mobile ? "Android" : "Web")+" 清空后保留调账差额、同刻顺序和超还校验",async t => {
  const p = await ledger(t,mobile);
  const results = await p.evaluate(() => {
    const clear = (category = null) => {
      openMovementHistory(category,null,null);
      el("history-clear").click();
      el("clear-confirm").click();
      backFromMovementHistory();
      const reloaded = load();
      if (reloaded.mode !== "personal") throw Error("无法重载");
      save(reloaded,true);
    };
    const edit = (category,id,amount) => {
      openAssetDetails(category);
      openPositionDialog("edit",category,demoPosition(id).id,el("detail-add"));
      el("position-value").value = amount;
      el("position-submit").click();
      backFromAssetDetails();
    };
    const results = [];
    const later = "2026-07-16T09:00";
    setup(0);
    results.push(enter("income",1,null,1000));
    edit("cash",1,200);
    clear();
    results.push(enter("expense",1,null,10,null,later),record().amounts.cash,record().movements.length);
    setup();
    results.push(enter("expense",3,null,1000),enter("repay",1,3,800,null,"2026-07-06T10:00"));
    edit("liability",3,100);
    clear("liability");
    results.push(enter("expense",3,null,50,null,later),record().amounts.liability,record().movements.length);
    setup(0);
    results.push(enter("income",1,null,5000));
    clear();
    results.push(enter("expense",1,null,3000));
    clear();
    bookkeeping.editBill(record().cashbook.entries[0]);
    el("book-note").value = "仅改备注";
    el("book-form").requestSubmit();
    results.push(el("book-error").textContent,record().cashbook.entries[0].note,record().amounts.cash,record().movements.length);
    setup();
    enter("expense",3,null,30);
    enter("repay",1,3,30,null,"2026-07-06T10:00");
    edit("liability",3,40);
    clear();
    const raw = localStorage.getItem(storageKey);
    try { bookkeeping.deleteBill(record().cashbook.entries[0]); }
    catch (e) { results.push(e.message.includes("花呗"),raw === localStorage.getItem(storageKey)); }
    return results;
  });
  assert.deepEqual(results,["","",19000,1,"","","",-15000,2,"","","","仅改备注",200000,0,true,true]);
});

test("旧账载入、备份与核对，正常操作无迁移提示，旧异常不能污染新账",async t => {
  const p = await ledger(t);
  p.on("dialog",d => d.accept());
  const result = await p.evaluate(async () => {
    const old = {amounts:{cash:10000,growth:5000},limits:{},cashbook:{entries:[]},
      positions:{cash:[demoPosition(1,"银行卡",10000)],growth:[demoPosition(2,"股票",7000)]},
      movements:[{category:"cash",kind:"bookExpense",at:100,before:0,after:-5000},
        {category:"cash",kind:"bookIncome",at:200,before:-5000,after:10000,bookId:demoBillId(9)}]};
    const original = {mode:"personal",demo:{amounts:{},limits:{}},personal:old};
    localStorage.setItem(storageKey,JSON.stringify(original));
    const migrated = load();
    const out = [migrated.mode,migrated.personal.movements.length,!!migrated.personal.movements[1]?.bookId];
    const backup = state => new File([JSON.stringify({format:"asset-ledger",version:1,state})],"ledger.json");
    await importLedgerBackup(backup(original));
    const notices = [];
    const originalNotify = notify;
    notify = msg => { notices.push(msg); originalNotify(msg); };
    showPage("assets");
    openAssetDetails("cash");
    backFromAssetDetails();
    out.push(notices.length,record().amounts.growth,positionTotal("growth"));
    record().cashbook.last = {from:demoPosition(1).id,categories:{expense:"snacks"}};
    out.push(enter("expense",1,null,10),record().amounts.cash,notices.filter(s=>!s.startsWith("已记录支出")).length);
    await importLedgerBackup(backup(load()));
    out.push(record().amounts.cash,record().amounts.growth);
    out.push(enter("expense",2,null,1).includes("未分配"),record().amounts.growth);
    bookkeeping.back();
    openAssetDetails("growth");
    el("remainder-edit").click();
    const field = el("remainder-first");
    out.push(field.value,el("remainder-submit").disabled);
    field.value = "0";
    field.dispatchEvent(new Event("input",{bubbles:true}));
    el("remainder-submit").click();
    const r = load().personal;
    out.push(r.amounts.growth,!!r.legacyDeficits,r.cashbook.entries.length);
    for (const bad of [ {...r,amounts:{...r.amounts,cash:-1}}, {...r,amounts:{...r.amounts,liability:1}},
        {...r,movements:[{...r.movements[1],bookId:demoBillId(5)}]} ]) {
      try { cleanRecord(bad); out.push(false); } catch { out.push(true); }
    }
    return out;
  });
  assert.deepEqual(result,["personal",2,false,0,5000,7000,"",9000,0,9000,5000,true,5000,"",true,7000,false,1,true,true,true]);
  await p.reload();
  assert.deepEqual(await p.evaluate(()=>[state.mode,record().amounts.cash,el("toast").hidden]),["personal",9000,true]);
});

test("旧负分类金额须手动核对，修正后可重载并正常记账",async t => {
  const p = await ledger(t);
  const actual = await p.evaluate(() => {
    const personal = cleanRecord({amounts:{cash:-5000},limits:{},cashbook:{entries:[]}});
    save({...state,mode:"personal",personal},true);
    openAssetDetails("cash");
    el("remainder-edit").click();
    const field = el("remainder-first");
    const initial = [field.value,el("remainder-submit").disabled,record().amounts.cash];
    field.value = "20.00";
    field.dispatchEvent(new Event("input",{bubbles:true}));
    el("remainder-submit").click();
    const restored = load().personal;
    return [...initial,restored.amounts.cash,restored.movements[0].before,restored.cashbook.entries.length];
  });
  assert.deepEqual(actual,["",true,-5000,2000,-5000,0]);
});

test("退出带息还款再从定投进入，利息清空，原还款保留，已删账户有明确提示",async t => {
  const p = await ledger(t);
  assert.deepEqual(await p.evaluate(() => {
    setup(10000,-3500);
    enter("repay",1,3,3500,1500);
    const inspectForm = () => [el("interest-toggle").getAttribute("aria-checked"),el("book-interest").value];
    bookkeeping.editBill(record().cashbook.entries[1]);
    const out = [inspectForm()];
    bookkeeping.back();
    el("dca-plans-add").click();
    document.querySelector('[data-kind="repay"]').click();
    out.push(inspectForm());
    bookkeeping.back();
    openAssetDetails("liability");
    openPositionDialog("delete","liability",demoPosition(3).id,el("detail-add"));
    el("position-submit").click();
    saveDetailCategories(new Set(["liability"]));
    backFromAssetDetails();
    bookkeeping.editBill(record().cashbook.entries[0]);
    out.push(inspectForm(),el("book-to").textContent);
    el("book-form").requestSubmit();
    out.push(el("book-error").textContent.includes("原账户已删除"),record().amounts.cash);
    return out;
  }),[["true","1500.00"],["false",""],["true","1500.00"],"原账户已删除",true,500000]);
});

test("正负最大金额从未分配划入、撤销、重做，不越界或丢动账",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(() => ["cash","liability"].map(category => {
    setup(0);
    const debt = category === "liability";
    record().amounts[category] = debt ? -maxAmount : maxAmount;
    openAssetDetails(category);
    el("detail-add").click();
    el("position-name").value = "测试";
    el("position-value").value = "100";
    el("position-submit").click();
    el("detail-undo").click();
    const undo = load().personal.movements.length;
    el("detail-redo").click();
    const r = load().personal;
    return [undo,r.movements.length,r.movements.every(e=>validBalance(e.before,debt)&&validBalance(e.after,debt)),
      r.amounts[category]===record().amounts[category]];
  }));
  assert.deepEqual(result,[[3,5,true,true],[3,5,true,true]]);
});

test("旧版已清空的账单允许改备注及正常续记，拦截无法还原的旧金额调整",async t => {
  const p = await ledger(t);
  const results = await p.evaluate(() => {
    const bank = demoPosition(1,"银行卡",20000);
    const personal = cleanRecord({positions:{cash:[bank]},amounts:{cash:20000},limits:{},
      cashbook:{entries:[{id:demoBillId(7),kind:"income",categoryId:"salary",amount:100000,
        account:{id:bank.id,name:bank.name},at:Date.parse("2026-07-01T10:00:00+08:00")}],
        last:{from:bank.id,categories:{expense:"snacks"}}},movements:[]});
    save({...state,mode:"personal",personal},true);
    bookkeeping.editBill(record().cashbook.entries[0]);
    el("book-note").value = "核对完成";
    el("book-form").requestSubmit();
    const out = [record().cashbook.entries[0].note,record().movements.length,enter("expense",1,null,10)];
    const raw = localStorage.getItem(storageKey);
    try { bookkeeping.deleteBill(record().cashbook.entries[0]); }
    catch (e) { out.push(e.message.includes("无法核对"),raw === localStorage.getItem(storageKey)); }
    return [...out,record().amounts.cash];
  });
  assert.deepEqual(results,["核对完成",0,"",true,true,19000]);
});

test("部分清空后恢复备份、改期、删除及撤销，不复活动账或丢归类记录",async t => {
  const p = await ledger(t);
  p.on("dialog",d => d.accept());
  const result = await p.evaluate(async () => {
    setup(2000,-500);
    enter("repay",1,3,200,10);
    const target = {...makeCategory("房贷","liability",[]),isLiability:true};
    commitTransfers([{source:"liability",target:target.id,itemId:demoPosition(3).id}],[target]);
    openMovementHistory("liability",null,null);
    el("history-clear").click();
    el("clear-confirm").click();
    const out = [record().movements.length,record().checks.length,visibleMovements().length];
    if (movementCsv(visibleMovements()).includes(record().cashbook.entries[0].id)) throw Error("清空后 CSV 残留");
    const bad = copy(record());
    bad.checks.find(e=>e.bookId).delta++;
    let rejected = false;
    try { cleanRecord(bad); } catch { rejected = true; }
    if (!rejected) throw Error("已清空账单关联损坏仍可恢复");
    const file = new File([JSON.stringify({format:"asset-ledger",version:1,state})],"ledger.json");
    await importLedgerBackup(file);
    bookkeeping.editBill(record().cashbook.entries[0]);
    el("book-amount").value = "300";
    el("book-date").value = "2026-07-04T09:00";
    el("book-form").requestSubmit();
    out.push(el("book-error").textContent,record().amounts[target.id],record().movements.length);
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    out.push(record().amounts[target.id],record().movements.length);
    replayAmountEdit(true);
    const restored = load().personal;
    out.push(restored.amounts[target.id],restored.movements.length,restored.checks.length,
      restored.checks.every(e => !e.itemName && !e.note && !e.categoryName));
    return out;
  });
  assert.deepEqual(result,[2,3,0,"",-20000,2,-50000,0,-20000,2,3,true]);
});

test("旧带息账单退出后长按已结束定投，重新开始定投再改为还款",async t=>{
  const p=await ledger(t);
  await p.evaluate(()=>{bookkeeping.editBill(record().cashbook.entries.find(e=>e.repaymentId&&e.kind==="expense"));});
  assert.equal(await p.getAttribute("#interest-toggle","aria-checked"),"true");
  await p.tap("#book-page [data-book-back]");
  await p.tap("#book-banner");
  await p.tap("[data-open-dca-plans]:visible");
  const card=p.locator('.dca-plan-card').filter({hasText:"已结束"}).first();
  await card.scrollIntoViewIfNeeded();
  const box=await card.boundingBox();
  await p.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await p.mouse.down();
  await p.locator('[data-card-action=toggle]').waitFor({state:"visible"});
  await p.mouse.up();
  await p.waitForTimeout(550);
  await p.tap('[data-card-action=toggle]');
  await p.waitForTimeout(550);
  assert.equal(await p.innerText("#book-title"),"重新开始定投");
  await p.tap("[data-kind=repay]");
  assert.equal(await p.getAttribute("#interest-toggle","aria-checked"),"false");
  assert.equal(await p.inputValue("#book-interest"),"");
});

async function transferFixture(p) {
  await p.evaluate(() => {
    window.createLoan = function(asset=false){
      setup(2000,0);
      const old=makeCategory("旧分类",asset?"cash":"liability",[]);
      const cur=asset?"cash":"liability";
      const r=copy(record());
      r.categories.added.push(old);
      r.positions[old.id]=[{...demoPosition(5,"A",asset?50000:-50000),isLiability:!asset}];
      r.amounts[old.id]=asset?50000:-50000;
      save({...state,personal:cleanRecord(r)},true);
      return {old,cur};
    };
    window.moveAndDelete = function(old,cur,how){
      commitTransfers([{source:old.id,target:cur,itemId:demoPosition(5).id}]);
      if(how==='clear'){
        openMovementHistory(old.id,null,null);el('history-clear').click();el('clear-confirm').click();backFromMovementHistory();
      }else if(how==='delete')updateMovement(record().movements.findIndex(e=>e.kind==='transferOut'),0,true);
      showPage("assets");deleteCategory(byId[old.id]);showPage("dashboard");
    };
  });
}

for (const mobile of [false,true]) test((mobile ? "Android" : "Web")+"｜删除转出分类后按发生时间补账、续记、重载",async t => {
  const p = await ledger(t,mobile);
  await transferFixture(p);
  for (const how of ["keep","clear","delete"]) for (const mode of ["repay","expense","asset"]) {
    const asset = mode === "asset";
    const before = asset ? 50000 : -50000;
    const after = before + (mode === "repay" ? 10000 : -10000);
    const result = await p.evaluate(({how,mode,asset}) => {
      const {old,cur} = createLoan(asset);
      moveAndDelete(old,cur,how);
      const msg = mode === "repay" ? enter("repay",1,5,100) : enter("expense",5,null,100);
      const prior = () => record().movements.find(e => e.category === old.id && e.bookId);
      const e = prior();
      const saved = JSON.stringify(e);
      const later = enter("expense",5,null,20,null,"2026-07-16T10:00");
      movementHistory = {category:cur};
      const visible = visibleMovements().length;
      movementHistory = null;
      const data = load();
      const r = data.personal;
      return [msg,later,e.before,e.after,e.itemBefore,e.itemAfter,e.categoryName,e.parents,visible>0,
        saved === JSON.stringify(prior()),data.mode,r.amounts[cur],r.cashbook.entries.length,
        r.movements.some(m=>m.kind==="transferOut"),JSON.stringify(r.checks || []).includes("旧分类")];
    },{how,mode,asset});
    assert.deepEqual(result,["","",before,after,before,after,how==="keep"?"旧分类":"已删除分类",
      [asset?"cash":"liability"],true,true,"personal",(asset?200000:0)+after-2000,2,how==="keep",false],how+"/"+mode);
  }
});

test("早期清空记录缺少原分类路径时只拦截跨转移的补记",async t => {
  const p = await ledger(t);
  await transferFixture(p);
  const result = await p.evaluate(() => {
    const {old,cur} = createLoan();
    moveAndDelete(old,cur,"clear");
    const next = copy(state);
    next.personal.checks.forEach(e => delete e.parents);
    save(next,true);
    const before = localStorage.getItem(storageKey);
    const error = enter("repay",1,5,100);
    const unchanged = before === localStorage.getItem(storageKey);
    el("book-date").value = "2026-07-16T10:00";
    el("book-form").requestSubmit();
    return [error,unchanged,el("book-error").textContent,load().personal.amounts.liability];
  });
  assert.match(result[0],/原分类已删除.*未保存/);
  assert.deepEqual(result.slice(1),[true,"",-40000]);
});

test("旧预览版异常账本可重载、导入并再次保存，证据不足时保留原文",async t => {
  const previous = await ledger(t,false,"ff46ec07514af4b0f2713d9f420320d6656b8e49");
  await transferFixture(previous);
  const p = await ledger(t);
  for (const how of ["keep","clear","delete"]) {
    const raw = await previous.evaluate(how => {
      const {old,cur} = createLoan();
      moveAndDelete(old,cur,how);
      enter("repay",1,5,100,10);
      return localStorage.getItem(storageKey);
    },how);
    const original = JSON.parse(raw).personal;
    const leg = original.movements.find(e=>e.bookId && e.category.startsWith("custom-"));
    assert.deepEqual([leg.before,leg.after],[0,10000]);
    await p.evaluate(raw => localStorage.setItem(storageKey,raw),raw);
    await p.reload();
    const restored = await p.evaluate(async raw => {
      const read = r => {
        const e = r.movements.find(e=>e.bookId && e.category.startsWith("custom-"));
        return [e?.before,e?.after,e?.parents,r.amounts.cash,r.amounts.liability,
          r.cashbook.entries.length,r.movements.length,r.checks?.length || 0];
      };
      const initial = [state.mode,localStorage.getItem(storageKey) === raw,read(record())];
      window.confirm = () => true;
      await importLedgerBackup(new File([JSON.stringify({format:"asset-ledger",version:1,state:JSON.parse(raw)})],"old.json"));
      return [...initial,JSON.parse(localStorage.getItem(storageKey)).personal.ledgerRevision,read(load().personal)];
    },raw);
    const expected = [-50000,-40000,["liability"],189000,-40000,2,original.movements.length,original.checks?.length || 0];
    assert.deepEqual(restored,["personal",true,expected,3,expected],how);
    const broken = JSON.parse(raw);
    broken.personal.movements = broken.personal.movements.filter(e=>e.kind!=="transferIn");
    const text = JSON.stringify(broken);
    await p.evaluate(text => localStorage.setItem(storageKey,text),text);
    await p.reload();
    assert.deepEqual(await p.evaluate(async text => {
      let exported;
      window.ledgerOffline = {exportBackup:async json => { exported = JSON.parse(json); }};
      await exportLedger();
      return [lastStoredLedger === undefined,JSON.stringify(exported.state) === text,localStorage.getItem(storageKey) === text];
    },text),[true,true,true]);
  }
});

test("还款备注独立撤销与重做，保留资产快照，写入失败可重试，新编辑清除重做",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(() => {
    setup(10000,-3000);
    openAssetDetails("growth");
    el("detail-add").click();
    el("position-name").value = "ETF";
    el("position-value").value = "100";
    el("position-submit").click();
    backFromAssetDetails();
    enter("repay",1,3,1000,100);
    const edit = note => {
      bookkeeping.editBill(record().cashbook.entries[1]);
      el("book-note").value = note;
      el("book-form").requestSubmit();
    };
    const snapshot = () => [undoAmountEdits.length,redoAmountEdits.length,record().amounts.cash,
      record().amounts.liability,record().amounts.growth,record().cashbook.entries.map(row=>row.note)];
    const billHistory = () => JSON.stringify(record().movements.filter(e=>e.bookId));
    const before = billHistory();
    edit("第一次");
    const results = [snapshot()];
    showPage("assets");
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error("quota"); };
    el("undo-amount").click();
    Storage.prototype.setItem = set;
    results.push(snapshot());
    for (const action of ["undo","undo","undo","redo","redo","redo","undo"]) {
      el(action+"-amount").click();
      results.push(snapshot());
    }
    edit("第二次");
    results.push(snapshot(),before === billHistory());
    return results;
  });
  const paid = (undo,redo,note) => [undo,redo,890000,-200000,10000,[note,note]];
  const original = [1,2,1000000,-300000,10000,[]];
  assert.deepEqual(result,[paid(3,0,"第一次"),paid(3,0,"第一次"),paid(2,1,"核对"),original,
    [0,3,1000000,-300000,0,[]],original,paid(2,1,"核对"),paid(3,0,"第一次"),paid(2,1,"核对"),paid(3,0,"第二次"),true]);
});

test("删除转出分类后跨现金类改期，按账单发生时间统计现金流",async t => {
  const p = await ledger(t);
  await transferFixture(p);
  const result = await p.evaluate(() => {
    const {old} = createLoan(true);
    moveAndDelete(old,"growth","clear");
    enter("expense",5,null,100,null,"2026-06-30T12:00");
    const stats = () => [bookkeeping.monthly("2026-06").cashFlow,bookkeeping.monthly("2026-07").cashFlow,
      load().personal.cashbook.entries[0].account.isCash,record().movements.find(e=>e.bookId).category===old.id];
    const out = [stats()];
    for (const date of ["2026-07-16T12:00","2026-06-30T12:00"]) {
      bookkeeping.editBill(record().cashbook.entries[0]);
      el("book-date").value = date;
      el("book-form").requestSubmit();
      out.push(stats());
    }
    return out;
  });
  assert.deepEqual(result,[[-10000,0,true,true],[0,0,false,false],[-10000,0,true,true]]);
});

test("还款备注独立撤销不恢复已清空的动账，删除还款再支出不遗留失效快照",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(() => {
    setup(10000,-3000);
    enter("repay",1,3,1000,100);
    openMovementHistory("liability",null,null);
    el("history-clear").click();
    el("clear-confirm").click();
    backFromMovementHistory();
    bookkeeping.editBill(record().cashbook.entries[0]);
    el("book-note").value = "新备注";
    el("book-form").requestSubmit();
    const snapshot = () => [record().movements.length,record().checks.length,record().cashbook.entries[0].note];
    const result = [snapshot()];
    replayAmountEdit(true);
    result.push(snapshot());
    replayAmountEdit(false);
    result.push(snapshot());
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    enter("expense",1,null,100);
    return [...result,undoAmountEdits.length,redoAmountEdits.length,load().personal.amounts.cash];
  });
  assert.deepEqual(result,[[2,1,"新备注"],[2,1,"核对"],[2,1,"新备注"],0,0,990000]);
});

test("从 3.1.8.3 升级原样示例，保留用户修改，切账本不丢 3.2.0 负债",async t => {
  // 历史数据来自实际发布代码，避免用改过的模板同时生成输入和预期。
  const legacy = await ledger(t,false,"a95327023657b79230afb4aa437be2f28b7caee6");
  const stable = await ledger(t,false,"f876feb2f03008a6cbe60f60add82291d1528d3b");
  const demo = await legacy.evaluate(() => copy(state.demo));
  const personal = await stable.evaluate(() => copy(state.demo));
  assert.equal(demo.cashbook.entries.length,14);
  assert.equal(personal.positions.liability.length,1);
  const p = await ledger(t);
  for (const custom of [false,true]) {
    const input = structuredClone(demo);
    if (custom) input.positions.cash[0].name = "我的活期";
    await p.evaluate(data => localStorage.setItem(storageKey,JSON.stringify(data)),
      {mode:"personal",demo:input,personal});
    await p.reload();
    await p.tap("#switch-mode");
    await p.reload();
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem(storageKey)));
    assert.equal(saved.mode,"demo");
    for (const key of ["positions","amounts","categories","cashbook","movements"]) {
      assert.deepEqual(saved.personal[key],personal[key],key);
    }
    assert.equal(saved.demo.cashbook.entries.length,custom ? 14 : 30);
    assert.equal(saved.demo.positions.liability?.length || 0,custom ? 0 : 1);
    assert.equal(saved.demo.positions.cash.length,custom ? 3 : 6);
    if (custom) assert.equal(saved.demo.positions.cash[0].name,"我的活期");
  }
});

for (const [version,revision,cashCount] of [
  ["3.2.0","f876feb2f03008a6cbe60f60add82291d1528d3b",3],
  ["3.2.2","200dcf3cf6d32b50f1b3c03090d26f22d3ae09b9",6]
]) test(version + " 原样示例补齐当日收入，仅改名称或备注的示例保持完整",async t => {
  const stable = await ledger(t,false,revision);
  await stable.tap("#switch-mode");
  const saved = await stable.evaluate(() => JSON.parse(localStorage.getItem(storageKey)));
  assert.equal(saved.demo.positions.cash.length,cashCount);
  assert.equal(saved.demo.cashbook.entries.length,22);
  const p = await ledger(t);
  for (const field of ["none","name","note"]) {
    const input = structuredClone(saved);
    if (field === "name") input.demo.positions.cash[0].name = "我的活期";
    if (field === "note") input.demo.cashbook.entries[0].note = "自定义备注";
    await p.evaluate(data => localStorage.setItem(storageKey,JSON.stringify(data)),input);
    await p.reload();
    await p.tap("#switch-mode");
    await p.reload();
    const loaded = await p.evaluate(() => copy(state));
    assert.equal(loaded.mode,"demo");
    assert.deepEqual(loaded.personal,input.personal);
    assert.equal(loaded.demo.cashbook.entries.length,field === "none" ? 30 : 22);
    assert.deepEqual(loaded.demo.positions.liability,input.demo.positions.liability);
    assert.deepEqual(loaded.demo.amounts,input.demo.amounts);
    if (field !== "none") assert.deepEqual(loaded.demo,input.demo);
    else {
      assert.equal(loaded.demo.positions.cash.length,6);
      assert.equal(loaded.demo.movements.length,50);
      assert.deepEqual(loaded.demo.positions.cash.slice(3).map(r => r.name),["招商银行储蓄卡","支付宝余额","手头备用现金"]);
    }
  }
});

for (const scenario of ["新还款","调高利息","仅改退款关联"]) {
  test("跨分类利息退款保留无关的撤销记录 · " + scenario,async t => {
    const p = await ledger(t,scenario === "调高利息");
    const source = await p.evaluate(scenario => {
      setup(10000,-8000);
      openAssetDetails("longBond");
      el("detail-add").click();
      el("position-name").value = "独立持仓";
      el("position-value").value = "100";
      el("position-submit").click();
      backFromAssetDetails();
      if (scenario === "仅改退款关联") enter("expense",1,null,600);
      enter("repay",1,3,3500,scenario === "调高利息" ? 100 : 1500);
      const fee = record().cashbook.entries.find(row=>row.kind==="expense" && row.repaymentId);
      if (scenario === "调高利息") {
        bookkeeping.editBill(fee);
        el("book-interest").value = "1500";
        el("book-form").requestSubmit();
      }
      showPage("dashboard");
      el("book-banner").click();
      return scenario === "仅改退款关联" ? record().cashbook.entries[0].id : fee.id;
    },scenario);
    const line = p.locator('#bill-days [data-bill-id="'+source+'"]');
    await line.evaluate(node=>node.scrollIntoView({block:"center"}));
    await p.waitForTimeout(350);
    const box = await line.boundingBox();
    await p.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await p.mouse.down();
    await p.waitForSelector('[data-card-action="refund"]');
    await p.mouse.up();
    await p.tap('[data-card-action="refund"]');
    await p.tap('#book-accounts [data-pick="from"]');
    await p.locator("#book-options [data-account]").filter({hasText:"南京高科"}).first().tap();
    await p.fill("#book-amount","500");
    if (scenario === "新还款") {
      const failed = await p.evaluate(() => {
        const saveItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => { throw Error("quota"); };
        try { el("book-form").requestSubmit(); }
        finally { Storage.prototype.setItem = saveItem; }
        return [undoAmountEdits.length,record().amounts.growth,record().cashbook.entries.length];
      });
      assert.deepEqual(failed,[2,0,2]);
    }
    await p.tap("#book-form .primary");
    const result = await p.evaluate(scenario => {
      const rows = () => record().cashbook.entries;
      const fee = rows().find(row=>row.kind==="expense" && row.repaymentId);
      if (scenario === "仅改退款关联") {
        bookkeeping.editBill(rows().find(r=>r.refundOf));
        el("refund-original").click();
        el("refund-list").querySelector('[data-expense="'+fee.id+'"]').click();
        document.querySelector('#book-accounts [data-pick="from"]').click();
        document.querySelector('[data-account="'+demoPosition(2).id+'"]').click();
        el("book-form").requestSubmit();
      }
      showPage("assets");
      const balances = () => [record().amounts.longBond||0,record().amounts.growth,record().amounts.liability,
        rows().filter(r=>r.refundOf===fee.id).length,undoAmountEdits.length];
      const before = balances();
      el("undo-amount").click();
      const undo = balances();
      el("redo-amount").click();
      return [before,undo,balances()];
    },scenario);
    const saved = [10000,50000,-450000,1,1];
    assert.deepEqual(result,[saved,[0,50000,-450000,1,0],saved]);
  });
}

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") +
  " · 批量删除已改备注的还款后，一次撤销即可恢复无关持仓",async t => {
  const p = await ledger(t,mobile);
  const start = await p.evaluate(mobile => {
    setup(10000,-8000);
    openAssetDetails("longBond");
    el("detail-add").click();
    el("position-name").value = "独立持仓";
    el("position-value").value = "100";
    el("position-submit").click();
    backFromAssetDetails();
    enter("repay",1,3,100,50);
    // Select only one leg: the batch must expand to both principal and fee.
    const row = record().cashbook.entries.find(r => r.kind === (mobile ? "expense" : "transfer"));
    bookkeeping.editBill(row);
    el("book-note").value = "修改后的还款备注";
    el("book-form").requestSubmit();
    showPage("dashboard");
    el("book-banner").click();
    return {id:row.id,stack:undoAmountEdits.map(s => s.repayment?.metadataOnly ?? null),
      categories:undoAmountEdits.at(-1).categories,notes:record().cashbook.entries.map(r => r.note)};
  },mobile);
  assert.deepEqual(start.stack,[null,false,true]);
  assert.deepEqual(start.categories,[]);
  assert.deepEqual(start.notes,["修改后的还款备注","修改后的还款备注"]);
  await p.tap("#bill-batch");
  await p.tap('#bill-days [data-bill-id="'+start.id+'"]');
  await p.tap("#bill-batch-delete");
  assert.equal(await p.innerText("#bill-batch-title"),"删除 2 笔账单？");
  const failed = await p.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error("quota"); };
    try { el("bill-batch-confirm").click(); }
    finally { Storage.prototype.setItem = write; }
    return [undoAmountEdits.length,record().cashbook.entries.length,el("bill-batch-error").hidden];
  });
  assert.deepEqual(failed,[3,2,false]);
  await p.tap("#bill-batch-confirm");
  const result = await p.evaluate(() => {
    showPage("assets");
    const snapshot = () => {
      const r = record();
      return [undoAmountEdits.length,redoAmountEdits.length,r.amounts.longBond || 0,
        r.amounts.cash,r.amounts.liability,r.cashbook.entries.length,r.movements.filter(m => m.bookId).length];
    };
    const afterDelete = snapshot();
    el("undo-amount").click();
    const afterUndo = snapshot(), message = el("toast").textContent;
    el("redo-amount").click();
    return {afterDelete,afterUndo,message,afterRedo:snapshot()};
  });
  const saved = [1,0,10000,1000000,-800000,0,0];
  assert.deepEqual(result.afterDelete,saved);
  assert.deepEqual(result.afterUndo,[0,1,0,1000000,-800000,0,0]);
  assert.doesNotMatch(result.message,/还款已变更|无法恢复/);
  assert.deepEqual(result.afterRedo,saved);
});

test("批量删除已改备注的还款时，保留同账户另一笔还款的备注撤销",async t => {
  const p = await ledger(t);
  const id = await p.evaluate(() => {
    setup(10000,-8000);
    enter("repay",1,3,100,50);
    enter("repay",1,3,200,30);
    const fees = record().cashbook.entries.filter(r => r.kind === "expense");
    for (const row of fees) {
      bookkeeping.editBill(row);
      el("book-note").value = "已修改";
      el("book-form").requestSubmit();
    }
    showPage("dashboard");
    el("book-banner").click();
    return fees[1].id;
  });
  await p.tap("#bill-batch");
  await p.tap('#bill-days [data-bill-id="'+id+'"]');
  await p.tap("#bill-batch-delete");
  await p.tap("#bill-batch-confirm");
  const result = await p.evaluate(() => {
    showPage("assets");
    const snapshot = () => [undoAmountEdits.length,record().cashbook.entries.map(r => r.note),
      record().amounts.cash,record().amounts.liability];
    const before = snapshot();
    el("undo-amount").click();
    return [before,snapshot()];
  });
  assert.deepEqual(result,[[1,["已修改","已修改"],985000,-790000],[0,["核对","核对"],985000,-790000]]);
});

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") +
  " · 回收站还款整组还原、相等归零、超额拦截及撤销重做",async t => {
  const p = await ledger(t,mobile);
  const before = await p.evaluate(() => {
    setup(10000,-500);
    enter("repay",1,3,500,50);
    const snapshot = record().cashbook.entries.map(r => [r.id,r.note,r.at,r.amount,r.repaymentId]);
    updateMovement(2,0,true);
    replayAmountEdit(true);
    const undo = [record().recycleBin.length,record().movements.length,record().amounts.liability];
    replayAmountEdit(false);
    return {snapshot,undo,redo:[record().recycleBin.length,record().movements.length,record().amounts.liability]};
  });
  assert.deepEqual(before.undo,[0,3,0]);
  assert.deepEqual(before.redo,[1,0,-50000]);
  await p.evaluate(() => { showPage("dashboard"); el("open-settings").click(); });
  await p.tap("#open-recycle");
  assert.equal(await p.locator(".recycle-card").count(),1);
  assert.equal(await p.locator(".recycle-card .bk-line").count(),2);
  await p.tap(".recycle-card");
  await p.tap("#recycle-cancel");
  await p.tap(".recycle-card");
  await p.tap("#recycle-confirm");
  assert.equal(await p.innerText("#toast"),"已还原");
  assert.deepEqual(await p.evaluate(() => [
    record().cashbook.entries.map(r => [r.id,r.note,r.at,r.amount,r.repaymentId]),
    record().movements.length,record().amounts.cash,record().amounts.liability,
    record().recycleBin.length,undoAmountEdits.length,redoAmountEdits.length
  ]),[before.snapshot,3,945000,0,0,0,0]);
  assert.deepEqual(await p.evaluate(() => {
    setup(10000,-600);
    enter("repay",1,3,600,50);
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    enter("repay",1,3,100,null,"2026-07-06T12:00");
    showPage("dashboard");
    el("open-settings").click();
    el("open-recycle").click();
    const previous = JSON.stringify(state);
    document.querySelector(".recycle-card").click();
    el("recycle-confirm").click();
    return [previous === JSON.stringify(state),el("toast").textContent,record().recycleBin.length];
  }),[true,"请先确保负债欠额不小于还款金额",1]);
});

test("回收站清空仅恢复可见性、同刻双向转账及新增项目的未分配金额",async t => {
  const p = await ledger(t);
  const out = await p.evaluate(() => {
    setup(10000,0,0);
    enter("transfer",1,2,400);
    record().cashbook.last = {from:demoPosition(2).id,to:demoPosition(1).id};
    enter("transfer",2,1,200);
    const result = [];
    const snapshot = () => [record().amounts.cash,record().amounts.growth,record().cashbook.entries.length,
      record().movements.length,record().checks?.length || 0,record().recycleBin?.length || 0];
    const n = copy(state);
    clearVisibleHistory(n.personal,()=>true);
    save(n,true);
    result.push(snapshot());
    recycleBin.restore(record().recycleBin[0]);
    result.push(snapshot());
    recycleBin.restore(record().recycleBin[0]);
    result.push(snapshot());
    bookkeeping.deleteBill(record().cashbook.entries[1]);
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    result.push(snapshot());
    recycleBin.restore(record().recycleBin[1]);
    recycleBin.restore(record().recycleBin[0]);
    result.push(snapshot());
    result.push(cleanRecord(record()).movements.map(e=>e.itemAfter));
    setup();
    const draft = copy(state), r = draft.personal;
    r.amounts.cash += 10000;
    r.positions.cash.push(demoPosition(9,"使用未分配",6000));
    r.movements.push({category:"cash",categoryName:"现金",parents:[],at:Date.now(),kind:"create",
      before:r.amounts.cash,after:r.amounts.cash,item:demoPosition(9).id,itemName:"使用未分配",itemBefore:0,itemAfter:6000});
    save(draft,true);
    updateMovement(0,0,true);
    result.push([record().amounts.cash,record().positions.cash[1].amount]);
    recycleBin.restore(record().recycleBin[0]);
    result.push([record().amounts.cash,record().positions.cash[1].amount]);
    return result;
  });
  assert.deepEqual(out,[[980000,20000,2,0,4,2],[980000,20000,2,2,2,1],[980000,20000,2,4,0,0],
    [1000000,0,0,0,0,2],[980000,20000,2,4,0,0],[960000,40000,20000,980000],[1010000,0],[1010000,6000]]);
});

test("回收站退款需原支出，写入失败不丢记录，备份往返及 168 小时到期清理",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(async () => {
    const row = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    const group = n => record().recycleBin.find(g=>g.rows.some(r=>r.id===demoBillId(n)));
    bookkeeping.deleteBill(row(24));
    bookkeeping.deleteBill(row(12));
    let missing,quota;
    try { recycleBin.restore(group(24)); } catch (e) { missing = e.message; }
    const before = JSON.stringify(state);
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error("quota"); };
    try { recycleBin.restore(group(12)); } catch (e) { quota = e.message; }
    finally { Storage.prototype.setItem = write; }
    const atomic = before === JSON.stringify(state);
    recycleBin.restore(group(12));
    recycleBin.restore(group(24));
    const link = row(24).refundOf === row(12).id;
    setup();
    enter("income",1,null,100);
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    let backup;
    window.ledgerOffline = {exportBackup:value => { backup = value; }};
    await exportLedger();
    setup();
    window.confirm = ()=>true;
    await importLedgerBackup(new File([backup],"ledger.json"));
    return [missing,quota,atomic,link,state.demo.recycleBin.length,state.personal.recycleBin.length];
  });
  assert.match(result[0],/关联有效支出/);
  assert.match(result[1],/保存失败/);
  assert.deepEqual(result.slice(2),[true,true,6,1]);
  const deleted = await p.evaluate(()=>record().recycleBin[0].deletedAt);
  await p.clock.setFixedTime(new Date(deleted+168*3600000-1));
  await p.reload();
  assert.equal(await p.evaluate(()=>record().recycleBin.length),1);
  await p.clock.setFixedTime(new Date(deleted+168*3600000));
  await p.reload();
  assert.deepEqual(await p.evaluate(()=>[record().recycleBin.length,state.demo.recycleBin.length,
    JSON.parse(localStorage.getItem(storageKey)).personal.recycleBin.length]),[0,0,0]);
});

test("回收站按账户清空转账后再删整单，重载只显示一组，缺失账户阻止双方还原",async t => {
  const p = await ledger(t);
  await p.evaluate(() => {
    setup();
    enter("transfer",1,2,300);
    const next = copy(state);
    clearVisibleHistory(next.personal,e=>e.category === "cash");
    save(next,true);
    updateMovement(0,0,true);
  });
  await p.reload();
  await p.tap("#open-settings");
  await p.tap("#open-recycle");
  assert.equal(await p.locator(".recycle-card").count(),1);
  const failed = await p.evaluate(() => {
    const positions = record().positions;
    const [account] = positions.growth.splice(0,1);
    const before = JSON.stringify(state);
    document.querySelector(".recycle-card").click();
    el("recycle-confirm").click();
    const result = [el("toast").textContent,before === JSON.stringify(state)];
    positions.growth.push(account);
    return result;
  });
  assert.match(failed[0],/原账户/);
  assert.equal(failed[1],true);
  await p.tap(".recycle-card");
  await p.tap("#recycle-confirm");
  assert.deepEqual(await p.evaluate(() => {
    const r = load().personal;
    return [r.amounts.cash,r.amounts.growth,r.cashbook.entries.length,r.movements.length,
      r.checks?.length || 0,r.recycleBin.length];
  }),[970000,30000,1,2,0,0]);
});

test("回收站从 3.2.4 升级只补原样示例，保留个人账本和已修改的示例",async t => {
  const stable = await ledger(t,false,"d3a0382e0b5ab42fc6d899839bd515f92d615b74");
  await stable.tap("#switch-mode");
  const saved = await stable.evaluate(() => JSON.parse(localStorage.getItem(storageKey)));
  const p = await ledger(t);
  for (const changed of [false,true]) {
    if (changed) saved.demo.cashbook.entries[0].note = "我的备注";
    const loaded = await p.evaluate(data => {
      localStorage.setItem(storageKey,JSON.stringify(data));
      return copy(load());
    },saved);
    const {recycleBin,...prior} = loaded.demo;
    assert.equal(recycleBin?.length || 0,changed ? 0 : 6);
    if (changed) assert.deepEqual(prior,saved.demo);
    else {
      assert.equal(prior.cashbook.entries.length,30);
      assert.deepEqual(prior.positions,saved.demo.positions);
      assert.deepEqual(prior.amounts,saved.demo.amounts);
    }
    assert.deepEqual(loaded.personal,saved.personal);
  }
});

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") +
  " · 回收站批量编辑仅选可见卡片，全选、取消、永久删除和混合还原",async t => {
  const p = await ledger(t,mobile);
  const before = await p.evaluate(()=>copy(record()));
  await p.tap("#open-settings");
  await p.tap("#open-recycle");
  const cards = p.locator(".recycle-card");
  assert.equal(await cards.count(),6);
  await p.tap("#recycle-batch");
  assert.ok(await p.isDisabled("#recycle-delete"));
  assert.ok(await p.isDisabled("#recycle-restore"));
  await cards.nth(3).tap();
  assert.equal(await p.innerText("#recycle-count"),"已选 1");
  assert.equal(await p.evaluate(()=>el("recycle-all").indeterminate),true);
  assert.equal(await p.isVisible("#recycle-overlay"),false);
  await p.tap("#recycle-all");
  assert.equal(await p.innerText("#recycle-count"),"已选 6");
  await p.tap("#recycle-all");
  assert.equal(await p.innerText("#recycle-count"),"已选 0");
  await cards.first().tap();
  await cards.last().tap();
  await p.tap("#recycle-delete");
  assert.match(await p.innerText("#recycle-title"),/永久删除.*2 条/);
  assert.match(await p.innerText("#recycle-warning"),/无法恢复/);
  assert.equal(await p.evaluate(()=>document.activeElement.id),"recycle-cancel");
  await p.keyboard.press("Escape");
  assert.deepEqual(await p.evaluate(()=>copy(record())),before);
  assert.equal(await p.innerText("#recycle-count"),"已选 2");
  await p.tap("#recycle-delete");
  await p.tap("#recycle-confirm");
  const expected = structuredClone(before);
  expected.recycleBin = before.recycleBin.slice(1,-1);
  assert.deepEqual(await p.evaluate(()=>copy(record())),expected);
  await p.reload();
  await p.tap("#open-settings");
  await p.tap("#open-recycle");
  assert.equal(await cards.count(),4);
  await p.tap("#recycle-batch");
  await p.evaluate(()=>closeLedgerSettings());
  assert.equal(await p.getAttribute("#recycle-batch","aria-pressed"),"false");
  await p.tap("#recycle-batch");
  await p.tap("#recycle-all");
  await p.tap("#recycle-restore");
  assert.ok(await p.isHidden("#recycle-warning"));
  await p.tap("#recycle-confirm");
  assert.ok(await p.isVisible("#recycle-empty"));
  assert.ok(await p.isDisabled("#recycle-batch"));
  const after = await p.evaluate(()=>load().demo);
  assert.equal(after.recycleBin.length,0);
  assert.equal(after.cashbook.entries.length,before.cashbook.entries.length+4);
  assert.equal(after.movements.length,before.movements.length+7);
  assert.equal(after.amounts.liability,before.amounts.liability+50000);
  assert.equal(after.amounts.cash,before.amounts.cash-3600-20000-50000-1500);
});

test("回收站批量还原独立删除的退款和支出，写入失败保留选择，过期后不替换所选项",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(()=>{
    const before = copy(record());
    const row = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    bookkeeping.deleteBill(row(24));
    bookkeeping.deleteBill(row(12));
    el("open-settings").click();
    el("open-recycle").click();
    el("recycle-batch").click();
    const cards = document.querySelectorAll(".recycle-card");
    cards[0].click();
    cards[1].click();
    const previous = JSON.stringify(state);
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = ()=>{throw Error("quota");};
    try {
      for (const action of ["delete","restore"]) {
        el("recycle-"+action).click();
        el("recycle-confirm").click();
        if (JSON.stringify(state)!==previous || el("recycle-count").textContent!=="已选 2") return false;
      }
    } finally { Storage.prototype.setItem = write; }
    el("recycle-restore").click();
    el("recycle-confirm").click();
    const r = record();
    if (JSON.stringify(r.amounts)!==JSON.stringify(before.amounts) || row(24)?.refundOf!==demoBillId(12) ||
        r.movements.length!==before.movements.length || r.recycleBin.length!==before.recycleBin.length) return false;
    el("recycle-batch").click();
    el("recycle-all").click();
    el("recycle-delete").click();
    r.recycleBin.at(-1).deletedAt = Date.now()-168*3600000;
    el("recycle-confirm").click();
    return [record().recycleBin.length,el("recycle-count").textContent,el("toast").textContent];
  });
  assert.deepEqual(result,[5,"已选 5","记录已过期或已还原。"]);
});

test("回收站合计还本超过当前欠额时整批回滚，永久删除后清理关联撤销",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(()=>{
    setup(10000,-600);
    enter("repay",1,3,300,10);
    enter("repay",1,3,300,20,"2026-07-06T12:00");
    bookkeeping.deleteBill(record().cashbook.entries.at(-1));
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    enter("repay",1,3,100,null,"2026-07-07T12:00");
    el("open-settings").click();
    el("open-recycle").click();
    el("recycle-batch").click();
    el("recycle-all").click();
    const previous = JSON.stringify(state);
    el("recycle-restore").click();
    el("recycle-confirm").click();
    const status = [previous===JSON.stringify(state),el("toast").textContent,el("recycle-count").textContent];
    el("recycle-delete").click();
    el("recycle-confirm").click();
    return [...status,record().recycleBin.length,record().cashbook.entries.length,
      record().amounts.liability,undoAmountEdits.some(s=>s.repayment?.deletedAt!==undefined)];
  });
  assert.deepEqual(result,[true,"请先确保负债欠额不小于还款金额","已选 2",0,1,-50000,false]);
});

test("回收站批量永久删除转账清空记录，保留余额校验，关联账单再删除时不复活动账",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(()=>{
    setup();
    enter("transfer",1,2,300);
    const balances = copy(record().amounts);
    for (const category of ["cash","growth"]) {
      const next = copy(state);
      clearVisibleHistory(next.personal,e=>e.category === category);
      save(next,true);
    }
    el("open-settings").click();
    el("open-recycle").click();
    const cards = document.querySelectorAll(".recycle-card").length;
    el("recycle-batch").click();
    el("recycle-all").click();
    el("recycle-delete").click();
    el("recycle-confirm").click();
    const deleted = [record().recycleBin.length,record().cashbook.entries.length,record().checks.length];
    bookkeeping.deleteBill(record().cashbook.entries[0]);
    recycleBin.restore(record().recycleBin[0]);
    return [cards,deleted,record().movements.length,record().checks.length,
      JSON.stringify(record().amounts)===JSON.stringify(balances)];
  });
  assert.deepEqual(result,[1,[0,1,2],0,2,true]);
});

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") +
  " · 回收站批量跳过未同选原支出的退款，其余记录照常还原",async t => {
  const p = await ledger(t,mobile);
  const before = await p.evaluate(()=>{
    const row = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    bookkeeping.deleteBill(row(24));
    bookkeeping.deleteBill(row(12));
    el("open-settings").click();
    el("open-recycle").click();
    return copy(record());
  });
  await p.tap("#recycle-batch");
  const cards = p.locator(".recycle-card");
  await cards.nth(1).tap();
  await p.tap("#recycle-restore");
  assert.ok(await p.isHidden("#recycle-overlay"));
  assert.match(await p.innerText("#toast"),/跳过.*退款/);
  assert.deepEqual(await p.evaluate(()=>copy(record())),before);
  await cards.nth(2).tap();
  await p.tap("#recycle-restore");
  assert.match(await p.innerText("#recycle-title"),/1 条/);
  await p.tap("#recycle-confirm");
  assert.match(await p.innerText("#toast"),/已还原.*跳过.*退款/);
  assert.deepEqual(await p.evaluate(()=>{
    const r = load().demo;
    return [r.recycleBin.length,r.cashbook.entries.length,r.amounts.cash,
      r.recycleBin.some(g=>g.rows.some(row=>row.id===demoBillId(24))),
      r.cashbook.entries.some(row=>row.id===demoBillId(24))];
  }),[before.recycleBin.length-1,before.cashbook.entries.length+1,before.amounts.cash+320000,true,false]);
});

test("回收站批量还原原支出仍在账单中的退款，不提示跳过",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(()=>{
    const row = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    const before = copy(record().amounts);
    bookkeeping.deleteBill(row(24));
    el("open-settings").click();
    el("open-recycle").click();
    el("recycle-batch").click();
    document.querySelector(".recycle-card").click();
    el("recycle-restore").click();
    el("recycle-confirm").click();
    return [el("toast").textContent,row(24)?.refundOf===row(12).id,record().amounts,before];
  });
  assert.deepEqual(result.slice(0,2),["已还原",true]);
  assert.deepEqual(result[2],result[3]);
});

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") +
  " · 统一动账按账户和历史分类计算，内部转账抵消、估值不计、单边清空不改变方向",async t => {
  const p = await ledger(t,mobile);
  const data = await p.evaluate(() => {
    setup(10000,-3000,10000);
    enter("income",1,null,8000);
    enter("transfer",2,1,2000);
    enter("expense",1,null,1500);
    enter("transfer",1,2,3000);
    enter("repay",1,3,2000,500);
    const draft = copy(state), r = draft.personal;
    const add = (category,n) => {
      const item = demoPosition(n,"ETF "+n,0);
      r.positions[category] = [item];
      r.amounts[category] = 0;
    };
    add("csi300",5);
    add("lowVol",6);
    save(draft,true);
    enter("transfer",3,2,3000);
    record().cashbook.last.to = demoPosition(5).id;
    enter("transfer",2,5,1000);
    record().cashbook.last.to = demoPosition(6).id;
    enter("transfer",5,6,1000);
    const snapshot = (category,id) => {
      openMovementHistory(category,id && record().positions[category][0],null);
      const totals = [...el("bill-summary").children].map(n=>n.textContent);
      const list = [...el("bill-days").querySelectorAll(".bk-line")].map(line => line.querySelector("b").textContent);
      backFromMovementHistory();
      return {totals,list};
    };
    const all = snapshot(null), bank = snapshot("cash",1), debt = snapshot("liability",3);
    const securities = snapshot("securities"), reserve = snapshot("reserve"), csi = snapshot("csi300"), stock = snapshot("growth",2);
    const next = copy(state);
    clearVisibleHistory(next.personal,e=>e.category==="lowVol");
    save(next,true);
    const cleared = snapshot("reserve");
    return {all,bank,debt,securities,reserve,csi,stock,cleared};
  });
  assert.deepEqual(data.bank.totals,["净流入¥3,000.00","流入¥10,000.00","流出¥7,000.00"]);
  assert.deepEqual(data.debt.totals,["净流入−¥1,000.00","流入¥2,000.00","流出¥3,000.00"]);
  assert.deepEqual(data.all.totals,["结余¥6,000.00","总支出¥2,000.00","总收入¥8,000.00"]);
  assert.equal(data.all.list.length,9);
  assert.deepEqual(data.securities.totals,["净流入¥4,000.00","流入¥6,000.00","流出¥2,000.00"]);
  assert.deepEqual(data.reserve.totals,["净流入¥1,000.00","流入¥1,000.00","流出¥0.00"]);
  assert.deepEqual(data.cleared,data.reserve);
  assert.deepEqual(data.csi.totals,["净流入¥0.00","流入¥1,000.00","流出¥1,000.00"]);
  assert.deepEqual(data.csi.list,["−¥1,000.00","+¥1,000.00"]);
  assert.deepEqual(data.stock.totals,["净流入¥3,000.00","流入¥6,000.00","流出¥3,000.00"]);
});

test("统一动账混合批量删除、失败回滚、回收站还原及原记录编辑",async t => {
  const p = await ledger(t);
  const result = await p.evaluate(() => {
    const initial = copy(record());
    showPage("assets");
    el("open-all-history").click();
    const line = n=>document.querySelector('#bill-days [data-bill-id="'+demoBillId(n)+'"]');
    const adjust = () => document.querySelector("#bill-days [data-movement]");
    const scope = () => el("bill-summary").textContent;
    const stats = scope();
    const noBadge = !adjust().querySelector(".bk-badge");
    adjust().click();
    el("movement-value").value = "-35";
    el("movement-form").requestSubmit();
    const delta = record().amounts.growth - initial.amounts.growth;
    const same = stats === scope() && record().cashbook.entries.length === initial.cashbook.entries.length;
    line(25).click();
    el("book-note").value = "调仓备注";
    el("book-form").requestSubmit();
    const edited = page === "history" && line(25).textContent.includes("调仓备注");
    const base = copy(record());
    el("bill-batch").click();
    adjust().click();
    const disabled = el("bill-batch-refund").disabled;
    line(25).click();
    line(22).click();
    el("bill-batch-delete").click();
    const original = Storage.prototype.setItem;
    try {
      Storage.prototype.setItem = () => { throw Error("quota"); };
      el("bill-batch-confirm").click();
    } finally { Storage.prototype.setItem = original; }
    const failed = !el("bill-batch-error").hidden && JSON.stringify(record()) === JSON.stringify(base);
    el("bill-batch-confirm").click();
    const after = cleanRecord(record());
    const count = after.recycleBin.length - base.recycleBin.length;
    if (count !== 3) throw Error(el("bill-batch-error").textContent);
    const removed = [base.cashbook.entries.length - after.cashbook.entries.length,
      base.movements.length - after.movements.length,after.amounts.growth-base.amounts.growth];
    while (record().recycleBin.length>base.recycleBin.length) recycleBin.restore(record().recycleBin.at(-1));
    const restored = cleanRecord(record());
    return {noBadge,delta,same,edited,disabled,failed,removed,
      balances:JSON.stringify(restored.amounts)===JSON.stringify(base.amounts),
      positions:JSON.stringify(restored.positions)===JSON.stringify(base.positions)};
  });
  assert.deepEqual(result,{noBadge:true,delta:-1300,same:true,edited:true,disabled:true,failed:true,
    removed:[3,6,3500],balances:true,positions:true});
});

test("统一动账升级 3.2.5 与 3.2.6 示例保留回收站与自定义内容，不补回永久删除记录",async t => {
  const p = await ledger(t);
  assert.deepEqual(await p.evaluate(()=>{
    const out = [];
    for (const ver of ["3.2.4","3.2.6"]) {
      const old = buildDemoRecord(new Date(),ver);
      old.recycleBin = copy(record().recycleBin.slice(1));
      const result = cleanDemoRecord(old);
      old.recycleBin = [];
      const empty = cleanDemoRecord(old);
      old.cashbook.entries[0].note = "手改备注";
      const custom = cleanDemoRecord(old);
      out.push([result.cashbook.entries.length,result.movements.length,result.recycleBin.length,
        empty.recycleBin.length,custom.cashbook.entries.length,custom.cashbook.entries[0].note]);
    }
    return out;
  }),[[30,50,5,0,24,"手改备注"],[30,50,5,0,26,"手改备注"]]);
});

test("统一动账示例估值不计资金流，插入更早记录不会把勾选转移至其他调整",async t=>{
  const p = await ledger(t);
  const data = await p.evaluate(()=>{
    showPage("assets");
    openMovementHistory("growth",null,null);
    const totals = [...el("bill-summary").children].map(n=>n.textContent);
    const lines = () => [...el("bill-days").querySelectorAll("[data-movement]")];
    el("bill-batch").click();
    lines()[0].click();
    const next = copy(state), r = next.demo;
    const e = r.movements.find(m=>m.category==="growth" && m.kind==="import");
    r.movements.unshift({...e,at:r.movements[0].at-1,after:e.before,itemAfter:e.itemBefore});
    save(next,true);
    renderMovementHistory();
    return [totals,lines().length,el("bill-batch-count").textContent,el("bill-batch-delete").disabled];
  });
  assert.deepEqual(data,[["净流入¥0.00","流入¥0.00","流出¥0.00"],2,"已选 0 笔",true]);
});
