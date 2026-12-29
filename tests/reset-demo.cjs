// Run offline with Node 22+, Playwright and Chromium: node --test tests/reset-demo.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function demo(t,width,height) {
  const page = await browser.newPage({
    viewport:{width,height}, hasTouch:true, isMobile:true, timezoneId:"Asia/Shanghai", reducedMotion:"no-preference"
  });
  t.after(() => page.close());
  page.setDefaultTimeout(10000);
  await page.route("**/*",route => {
    const url = new URL(route.request().url());
    if (url.host !== "ledger.test" || !/^\/[\w.-]+\.(js|mjs|html)$/.test(url.pathname)) return route.abort();
    return route.fulfill({
      body:readFileSync(join(__dirname,"../Asset ledger web/dist/client",url.pathname)),
      contentType:url.pathname.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript"
    });
  });
  await page.clock.setFixedTime(new Date("2026-07-15T12:00:00+08:00"));
  await page.goto("https://ledger.test/index.html");
  return page;
}

async function openSettings(t,mode="demo") {
  const p = await demo(t,360,760);
  await p.evaluate(mode => {
    const old = copy(state);
    old.mode = mode;
    old.personal = copy(old.demo);
    old.personal.cashbook.plans = [];
    old.personal.positions.cash[0].name = "个人活期";
    old.personal.extra = "保留未知字段";
    old.demo.positions.cash[0].name = "改过的示例";
    old.demo.cashbook.entries = [];
    old.demo.cashbook.plans = [];
    old.demo.movements = [];
    localStorage.setItem(storageKey,JSON.stringify(old));
  },mode);
  await p.reload();
  await p.tap("button[data-page=assets]");
  await p.evaluate(() => {
    recordAmountEdit();
    amountDraft = {cash:"88888.00"};
    positionsDraft = copy(record().positions);
    pendingMovements = [{category:"cash",after:8888800}];
    trackedAmounts.set("cash",8888800);
  });
  await p.tap("#open-settings");
  await p.tap("#reset-demo");
  return p;
}

const snapshot = p => p.evaluate(() => ({
  raw:localStorage.getItem(storageKey), personal:state.personal, demo:state.demo,
  mode:state.mode, drafts:[amountDraft,positionsDraft,pendingMovements,[...trackedAmounts],undoAmountEdits.length,redoAmountEdits.length]
}));

for (const mode of ["demo","personal"]) test("reset demo from " + mode + " preserves personal data across reload",async t => {
  const p = await openSettings(t,mode);
  const before = await snapshot(p);
  await p.clock.setFixedTime(new Date("2026-08-17T12:00:00+08:00"));
  await p.tap("#reset-demo-confirm");
  const after = await snapshot(p);
  assert.deepEqual(after.personal,before.personal);
  assert.equal(after.mode,mode);
  assert.deepEqual(after.drafts,mode === "personal" ? before.drafts : [null,null,[],[],0,0]);
  assert.deepEqual(after.demo,await p.evaluate(() => cleanRecord(buildDemoRecord())));
  assert.equal(after.demo.cashbook.entries.length,24);
  assert.equal(after.demo.cashbook.plans.length,5);
  assert.equal(after.demo.movements.length,38);
  assert.deepEqual(JSON.parse(after.raw),{...JSON.parse(before.raw),demo:JSON.parse(JSON.stringify(after.demo))});
  await p.tap("#back-from-settings");
  assert.equal(await p.evaluate(() => page),"assets");
  assert.deepEqual((await snapshot(p)).drafts,after.drafts);
  await p.reload();
  const restored = await snapshot(p);
  assert.equal(restored.mode,mode);
  // The fixture jumps from July 15 to August 17. Reset itself leaves the
  // personal bin intact, then startup must remove only its expired groups.
  assert.equal(before.personal.recycleBin.length,6);
  assert.deepEqual(restored.personal,{...before.personal,recycleBin:[]});
  assert.deepEqual(JSON.parse(restored.raw).personal,{...JSON.parse(before.raw).personal,recycleBin:[]});
  assert.deepEqual(restored.demo,after.demo);
  if (mode === "personal") await p.tap("#switch-mode");
  await p.tap("#book-banner");
  await p.tap("[data-open-dca-plans]:visible");
  assert.equal(await p.locator("#dca-plans-list .dca-plan-card:visible").count(),5);
});

test("cancel, backdrop, Escape and Android back only close the reset dialog",async t => {
  const p = await openSettings(t);
  const before = await snapshot(p);
  for (const close of [() => p.tap("#reset-demo-cancel"),() => p.tap("#reset-demo-close"),
    () => p.touchscreen.tap(20,20),() => p.keyboard.press("Escape"),() => p.evaluate(() => closeLedgerSettings())]) {
    assert.equal(await p.evaluate(() => document.activeElement.id),"reset-demo-cancel");
    await close();
    assert.equal(await p.evaluate(() => document.activeElement.id),"reset-demo");
    assert.deepEqual(await snapshot(p),before);
    await p.tap("#reset-demo");
  }
});

test("storage failure keeps demo edits and allows retry",async t => {
  const p = await openSettings(t);
  const before = await snapshot(p);
  await p.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key === storageKey) {
        Storage.prototype.setItem = write;
        throw new Error("storage full");
      }
      return write.call(this,key,value);
    };
  });
  await p.tap("#reset-demo-confirm");
  assert.ok(await p.isVisible("#reset-demo-error"));
  assert.deepEqual(await snapshot(p),before);
  await p.tap("#reset-demo-confirm");
  assert.ok(await p.isHidden("#reset-demo-overlay"));
  assert.equal((await snapshot(p)).demo.cashbook.plans.length,5);
});

test("reset refuses to overwrite a newer ledger from another tab",async t => {
  const p = await openSettings(t);
  await p.evaluate(() => {
    const newer = JSON.parse(localStorage.getItem(storageKey));
    newer.personal.positions.cash[0].name = "其他窗口的修改";
    localStorage.setItem(storageKey,JSON.stringify(newer));
  });
  const before = await snapshot(p);
  await p.tap("#reset-demo-confirm");
  assert.ok(await p.isVisible("#reset-demo-error"));
  assert.deepEqual(await snapshot(p),before);
});

test("fresh install can reset repeatedly after switching ledgers",async t => {
  const p = await demo(t,320,480);
  for (const mode of ["demo","personal"]) {
    if (mode === "personal") await p.tap("#switch-mode");
    await p.tap("#open-settings");
    await p.tap("#reset-demo");
    await p.tap("#reset-demo-confirm");
    const stored = JSON.parse((await snapshot(p)).raw);
    assert.equal(stored.mode,mode);
    assert.equal(stored.demo.cashbook.plans.length,5);
    assert.equal(stored.personal.cashbook.entries.length,0);
    await p.tap("#back-from-settings");
  }
});

test("a corrupt ledger is never replaced by the empty fallback on reset",async t => {
  const p = await demo(t,320,480);
  await p.evaluate(() => localStorage.setItem(storageKey,'{"personal":'));
  await p.reload();
  await p.tap("#open-settings");
  await p.tap("#reset-demo");
  await p.tap("#reset-demo-confirm");
  assert.ok(await p.isVisible("#reset-demo-error"));
  assert.equal((await snapshot(p)).raw,'{"personal":');
});
