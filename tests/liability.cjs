// Node 22+ and Playwright. CHROMIUM_PATH=/usr/bin/chromium node --test tests/liability.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {join} = require("node:path");
const {chromium} = require("playwright");
let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function ledger(t,mobile = false) {
  const root = join(__dirname,mobile ? "../Asset ledger android/app/src/main/assets/ledger" : "../Asset ledger web/dist/client");
  const p = await browser.newPage({viewport:{width:320,height:720},hasTouch:true,isMobile:true,timezoneId:"Asia/Shanghai"});
  t.after(() => p.close());
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on("pageerror",e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors,[]));
  await p.route("**/*",route => {
    const u = new URL(route.request().url());
    return u.host === "ledger.test" && /^\/[\w.-]+\.(html|js|mjs)$/.test(u.pathname) ?
      route.fulfill({path:join(root,u.pathname)}) : route.abort();
  });
  await p.clock.setFixedTime(new Date("2026-07-15T12:30:20+08:00"));
  await p.goto("https://ledger.test/index.html");
  await p.evaluate(() => {
    window.setup = (bank = 10000,debt = 0,stock = 0) => {
      const personal = cleanRecord({amounts:{cash:bank*100,liability:debt*100,growth:stock*100},positions:{
        cash:[demoPosition(1,"银行卡",bank*100)],growth:[demoPosition(2,"南京高科",stock*100)],
        liability:[demoPosition(3,"花呗",debt*100),demoPosition(4,"信用卡",0)]
      },cashbook:{last:{from:demoPosition(1).id,categories:{expense:"snacks"}}}});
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
    const old = cleanDemoRecord(buildDemoRecord(new Date(),true));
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
