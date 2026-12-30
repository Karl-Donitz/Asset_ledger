// Run offline with Node 22+, Playwright and Chromium: node --test tests/account-management.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function demo(t,width = 390,height = 844,mobile = false) {
  const page = await browser.newPage({
    viewport:{width,height}, hasTouch:true, isMobile:true, timezoneId:"Asia/Shanghai", reducedMotion:"no-preference"
  });
  t.after(() => page.close());
  page.setDefaultTimeout(10000);
  await page.route("**/*",route => {
    const url = new URL(route.request().url());
    if (url.host !== "ledger.test" || !/^\/[\w.-]+\.(js|mjs|html)$/.test(url.pathname)) return route.abort();
    return route.fulfill({
      body:readFileSync(join(__dirname,mobile ? "../Asset ledger android/app/src/main/assets/ledger" : "../Asset ledger web/dist/client",url.pathname)),
      contentType:url.pathname.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript"
    });
  });
  await page.clock.setFixedTime(new Date("2026-07-15T12:00:00+08:00"));
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto("https://ledger.test/index.html");
  return page;
}
async function openPicker(p) {
  await p.tap("#book-add");
  await p.fill("#book-amount","28.50");
  await p.fill("#book-note","保留未提交的备注");
  await p.tap('[data-pick="from"]');
}

for (const mobile of [false,true]) {
  const platform = mobile ? "Android" : "Web";
  test(platform+" 父分类混排长债短债、子分类独立排序和记账分组",async t => {
    const p = await demo(t,390,920,mobile);
    const before = await p.evaluate(()=>{
      localStorage.setItem("asset-ledger.position-order-hint.v1","2");
      showPage("assets");
      openAssetDetails("bond");
      setBatchMode(true);
      return copy(record());
    });
    const cards = () => p.locator("#detail-items .position-card").evaluateAll(rows=>rows.map(r=>r.dataset.position));
    const ids = [...before.positions.longBond,...before.positions.shortBond].map(r=>r.id);
    assert.deepEqual(await cards(),ids);
    const points = await p.locator(".position-grip").evaluateAll(list=>list.map(b=>{
      const r=b.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    }));
    const client = await p.context().newCDPSession(p);
    for (const [type,touchPoints] of [["touchStart",[points[3]]],["touchMove",[points[1]]],["touchEnd",[]]]) {
      await client.send("Input.dispatchTouchEvent",{type,touchPoints});
    }
    await client.detach();
    await p.waitForTimeout(250);
    const order=[ids[0],ids[3],ids[1],ids[2],ids[4],ids[5]];
    assert.deepEqual(await cards(),order);
    const {accountOrder,...rest} = await p.evaluate(()=>copy(record()));
    assert.ok(accountOrder);
    assert.deepEqual(rest,before);
    await p.reload();
    await p.evaluate(()=>{showPage("assets");openAssetDetails("bond");});
    assert.deepEqual(await cards(),order);
    assert.equal(await p.locator("#detail-items .bk-wallet").count(),0);
    await p.evaluate(()=>{showPage("assets");openAssetDetails("shortBond");setBatchMode(true);});
    await p.locator(".position-grip").nth(1).press("ArrowUp");
    assert.deepEqual(await cards(),[ids[4],ids[3],ids[5]]);
    await p.evaluate(()=>{setBatchMode(false);showPage("assets");openAssetDetails("bond");});
    assert.deepEqual(await cards(),[ids[0],ids[4],ids[1],ids[2],ids[3],ids[5]]);
    await p.reload();
    await openPicker(p);
    const pickerIds = () => p.locator("#book-options [data-account]").evaluateAll(list=>list.map(b=>b.dataset.account));
    assert.deepEqual((await pickerIds()).filter(id=>ids.includes(id)),[...ids.slice(0,3),ids[4],ids[3],ids[5]]);
    await p.fill("#book-search","短债");
    assert.deepEqual(await pickerIds(),[ids[4],ids[3],ids[5]]);
    assert.equal(await p.locator('#book-options [data-pin][aria-pressed="true"]').count(),0);
  });

  test(platform+" 搜索账户、修改名称图标与归属，失败回滚、转移撤销、恢复自动图标",async t => {
    const p = await demo(t,mobile ? 320 : 390,760,mobile);
    const before=await p.evaluate(()=>copy(record()));
    const item=before.positions.longBond[0];
    await openPicker(p);
    await p.fill("#book-search","鹭原十年期");
    await p.tap("#book-edit-categories");
    await p.tap(".bk-account .bk-pencil");
    assert.equal(await p.locator("[data-account-art]").count(),14);
    await p.fill("#account-name",before.positions.shortBond[0].name);
    await p.tap("[data-account-art=gold]");
    await p.tap("#account-category");
    assert.equal(await p.locator("[data-category-choice=liability]").count(),0);
    await p.tap("[data-category-choice=shortBond]");
    await p.tap("#account-save");
    assert.match(await p.innerText("#account-error"),/同名/);
    await p.fill("#account-name","改名后的短债");
    const failed = await p.evaluate(()=>{
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem=()=>{throw Error("quota");};
      try { el("account-save").click(); }
      finally { Storage.prototype.setItem=save; }
      return [copy(record()),el("account-error").textContent,undoAmountEdits.length];
    });
    assert.deepEqual(failed[0],before);
    assert.match(failed[1],/保存失败/);
    assert.equal(failed[2],0);
    await p.tap("#account-save");
    const selector = '[data-account="'+item.id+'"]';
    assert.equal(await p.getAttribute(selector+" .bk-wallet","data-account-icon"),"gold");
    await p.tap("#book-edit-categories");
    await p.tap(selector);
    assert.equal(await p.inputValue("#book-amount"),"28.50");
    assert.equal(await p.inputValue("#book-note"),"保留未提交的备注");
    assert.match(await p.innerText("#book-from"),/改名后的短债.*|短债/);
    const moved = await p.evaluate(()=>copy(load().demo));
    assert.deepEqual(moved.positions.shortBond.at(-1),{...item,name:"改名后的短债"});
    assert.equal(moved.amounts.longBond,before.amounts.longBond-item.amount);
    assert.equal(moved.amounts.shortBond,before.amounts.shortBond+item.amount);
    assert.deepEqual(moved.movements.slice(-2).map(m=>[m.item,m.kind]),[[item.id,"transferOut"],[item.id,"transferIn"]]);
    assert.deepEqual(moved.cashbook.entries,before.cashbook.entries);
    await p.evaluate(()=>replayAmountEdit(true));
    assert.equal(await p.evaluate(()=>record().positions.longBond.at(-1).name),item.name);
    await p.evaluate(()=>replayAmountEdit(false));
    await p.reload();
    await openPicker(p);
    assert.equal(await p.getAttribute(selector+" .bk-wallet","data-account-icon"),"gold");
    await p.tap("#book-edit-categories");
    await p.tap(selector+" .bk-pencil");
    await p.tap("#account-auto-icon");
    await p.tap("#account-save");
    assert.notEqual(await p.getAttribute(selector+" .bk-wallet","data-account-icon"),"gold");
  });
}

test("新增账户上传裁剪、使用未分配金额、备份往返及资产页隐藏图标",async t=>{
  const p=await demo(t,360,730);
  await openPicker(p);
  const before=await p.evaluate(()=>record().amounts.shortBond);
  await p.tap("#book-add-category");
  await p.fill("#account-name","新短债");
  await p.fill("#account-initial","100");
  await p.tap("#account-category");
  await p.tap("[data-category-choice=bond]");
  await p.tap("[data-category-choice=shortBond]");
  assert.ok(await p.isChecked("#account-allocate"));
  const data = await p.evaluate(()=>{
    const c=document.createElement("canvas");
    c.width=c.height=96;
    const ctx=c.getContext("2d");ctx.fillStyle="#3a8264";ctx.fillRect(0,0,96,96);
    return c.toDataURL().split(",")[1];
  });
  await p.setInputFiles("#book-file",{name:"test.png",mimeType:"image/png",buffer:Buffer.from(data,"base64")});
  await p.tap("#book-crop-accept");
  await p.tap("#account-save");
  assert.match(await p.innerText("#book-from"),/新短债/);
  const r=await p.evaluate(()=>cleanRecord(copy(record())));
  const account=r.positions.shortBond.at(-1);
  assert.equal(account.amount,10000);
  assert.equal(r.amounts.shortBond,before);
  assert.equal(r.movements.at(-1).item,account.id);
  assert.match(r.cashbook.accountIcons[account.id],/^data:image\/(webp|png);base64,/);
  await p.reload();
  await openPicker(p);
  assert.equal(await p.locator('[data-account="'+account.id+'"] img').count(),1);
  await p.evaluate(()=>{hideDialog("book-overlay");showPage("assets");openAssetDetails("bond");});
  assert.equal(await p.locator("#detail-items img").count(),0);
});

test("负债收款角色只能新增负债，普通收入不能新增负债，取消和返回不改账",async t=>{
  const p=await demo(t);
  const before=await p.evaluate(()=>copy(record()));
  await p.tap("#book-add");
  await p.tap('[data-kind="income"]');
  await p.tap('[data-pick="from"]');
  await p.tap("#book-add-category");
  await p.tap("#account-category");
  assert.equal(await p.locator("[data-category-choice=liability]").count(),0);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  assert.deepEqual(await p.evaluate(()=>copy(record())),before);
  await p.tap('[data-kind="repay"]');
  await p.tap('[data-pick="to"]');
  await p.tap("#book-add-category");
  await p.tap("#account-category");
  assert.equal(await p.locator("[data-category-choice]").count(),1);
  await p.tap("[data-category-choice=liability]");
  await p.tap("[data-category-current=liability]");
  await p.fill("#account-name","新贷款");
  await p.fill("#account-initial","100");
  await p.tap("#account-save");
  assert.equal(await p.evaluate(()=>record().positions.liability.at(-1).amount),-10000);
  assert.match(await p.innerText("#book-to"),/新贷款/);
});
