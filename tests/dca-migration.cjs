// Node 22+, Playwright and Chromium. Run with node --test tests/dca-migration.cjs
// Requires the 3.1.7 commit in local Git history. Both versions run offline.
const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

const root = join(__dirname, "..");
const client = "Asset ledger web/dist/client";
const old = "e8b0e2be764527e62a560e47e9d8957b61f170df";
const cache = new Map();
let browser;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
});
after(async () => browser?.close());

// Compare the JSON shape used for storage, including original IDs and both legs.
async function snapshot(page) {
  return page.evaluate(() => {
    const r = record();
    // Compare the legacy fixture with the exact 3.2 defaults it should acquire.
    // The old build had neither debt actions nor account flags.
    const old = typeof bookkeeping.monthly !== "function";
    if (old) {
      const cashIds = new Set(r.positions.cash.map(item => item.id));
      const upgraded = structuredClone(r);
      for (const items of Object.values(upgraded.positions)) for (const item of items) item.isLiability = false;
      for (const row of upgraded.cashbook.entries) {
        row.debtAction = "none";
        for (const a of [row.account,row.to].filter(Boolean)) {
          a.isLiability = false;
          a.isCash = cashIds.has(a.id);
        }
      }
      return JSON.parse(JSON.stringify({entries:upgraded.cashbook.entries,movements:upgraded.movements,
        positions:upgraded.positions,amounts:upgraded.amounts}));
    }
    return JSON.parse(JSON.stringify({
      entries:r.cashbook.entries, movements:r.movements, positions:r.positions, amounts:r.amounts
    }));
  });
}

async function oldLedger(t, day, single) {
  const page = await browser.newPage({timezoneId:"Asia/Shanghai", reducedMotion:"reduce"});
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  page.on("dialog", dialog => dialog.accept());
  let upgraded = false;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.host !== "ledger.test" || !/^\/[\w.-]+\.(js|mjs|html)$/.test(url.pathname)) return route.abort();
    const file = client + url.pathname;
    const key = (upgraded ? "worktree" : old) + ":" + file;
    if (!cache.has(key)) {
      cache.set(key, upgraded ? readFileSync(join(root,file)) :
        execFileSync("git", ["show",key], {cwd:root, maxBuffer:10000000}));
    }
    return route.fulfill({body:cache.get(key), contentType:file.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript"});
  });
  await page.clock.setFixedTime(new Date("2026-07-15T12:00:00+08:00"));
  await page.goto("https://ledger.test/index.html");
  await page.click("#book-banner");
  const setDate = value => page.evaluate(v => { el("book-date").value = v; },value);
  const save = () => page.click("#book-form .primary");
  async function transfer() {
    await page.click("#bills-page [data-book-open]");
    await page.click("[data-kind=transfer]");
    await page.click("[data-pick=from]");
    await page.click('[data-account$="0101"]');
    await page.click("[data-pick=to]");
    await page.click('[data-account$="0701"]');
    await page.fill("#book-amount","100");
    await setDate("2026-07-" + day + "T09:30");
  }
  await transfer();
  await page.click("#book-dca-toggle");
  if (single) {
    await page.selectOption("#book-repeat-mode","custom");
    await page.fill("#book-repeat-count","1");
  }
  await save();
  const plan = () => page.evaluate(() => record().cashbook.plans[0]);
  const original = await plan();
  assert.equal(original.doneCount,1);
  const card = page.locator(".dca-plan-card");
  async function upgrade() {
    upgraded = true;
    await page.reload();
    await page.click("#book-banner");
    await page.click("[data-open-dca-plans]:visible");
    assert.equal((await plan()).id,original.id);
  }
  async function edit() {
    await card.click({delay:350});
    await page.click("[data-card-action=edit]");
  }
  return {page,original,plan,card,transfer,setDate,save,upgrade,edit};
}

for (const change of ["改时间","换账户","删除"]) {
  test("旧版原单" + change + "后，唯一匹配的普通转账不得随计划重建", async t => {
    const {page,plan,transfer,setDate,save,upgrade,edit} = await oldLedger(t,13,false);
    await page.click("#bill-days [data-bill]");
    if (change === "删除") {
      await page.click("#book-delete");
      await page.click("[data-confirm]");
    } else {
      if (change === "改时间") await setDate("2026-07-13T09:31");
      else {
        await page.click("[data-pick=to]");
        await page.click('[data-account$="0702"]');
      }
      await save();
    }
    // Identical account pair, amount, timestamp and note.
    await transfer();
    await save();
    const before = await snapshot(page);
    await upgrade();
    assert.equal((await plan()).legacyUnlinked,1);
    await edit();
    await setDate("2026-07-27T09:30");
    await save();
    assert.match(await page.textContent("#book-error"),/未关联/);
    await page.reload();
    assert.deepEqual(await snapshot(page),before);
  });
}

test("单次定投结束两天后锁定", async t => {
  const {page,original,plan,card,upgrade,edit} = await oldLedger(t,13,true);
  await upgrade();
  assert.equal((await plan()).endedAt,original.startAt);
  assert.match(await card.locator(".dca-plan-tag").innerText(),/已结束/);
  await edit();
  assert.ok(!await page.locator("#book-amount").isEditable());
});

for (const day of [14,15]) {
  test("7 月 " + day + " 日单次定投续期后，20 日只记一次，批量删除仅影响新账单", async t => {
    const {page,original,plan,card,upgrade,edit} = await oldLedger(t,day,true);
    const before = await snapshot(page);
    const history = before.entries;
    assert.equal(history.length,1);
    await upgrade();
    assert.equal((await plan()).endedAt,original.startAt);
    await edit();
    await page.fill("#book-repeat-count","2");
    await page.click("#book-dca-stop");
    await page.click("#book-page [data-book-back]");
    const due = Date.parse("2026-07-20T09:30:00+08:00");
    assert.equal((await plan()).nextAt,due);
    await page.clock.setFixedTime(new Date(due + 60000));
    await page.reload();
    await page.click("#book-banner");
    await page.click("[data-open-dca-plans]:visible");
    const bills = (await snapshot(page)).entries;
    assert.equal(bills.length,2);
    assert.deepEqual(bills.filter(b => !b.planId),history);
    assert.deepEqual(bills.filter(b => b.planId === original.id).map(b => b.at),[due]);
    assert.equal((await plan()).doneCount,2);
    await card.click();
    assert.match(await page.innerText("#dca-plan-summary"),/1 次旧版定投/);
    await page.click("#dca-bill-batch-btn");
    await page.check("#dca-batch-all");
    await page.click("#dca-batch-delete");
    await page.reload();
    assert.deepEqual(await snapshot(page),before);
    assert.equal((await plan()).doneCount,1);
    assert.equal((await plan()).startAt,original.startAt);
    assert.equal((await plan()).legacyUnlinked,1);
  });
}

test("旧版个人账本备份导入及再次导出导入保留未关联历史和完成日", async t => {
  const {page,original,plan,upgrade} = await oldLedger(t,14,true);
  const before = await snapshot(page);
  // Copy the synthetic ledger into the personal slot before exporting in 3.1.7.
  await page.evaluate(() => { state.personal = structuredClone(state.demo); });
  async function backup() {
    const download = page.waitForEvent("download");
    await page.evaluate(() => exportLedger());
    return readFileSync(await (await download).path(),"utf8");
  }
  const legacy = await backup();
  await upgrade();
  for (let round = 0; round < 2; round++) {
    const data = round === 0 ? legacy : await backup();
    await page.evaluate(text => importLedgerBackup(new File([text],"backup.json")),data);
    await page.reload();
    assert.equal(await page.evaluate(() => state.mode),"personal");
    assert.deepEqual(await snapshot(page),before);
    assert.equal((await plan()).endedAt,original.startAt);
    assert.equal((await plan()).legacyUnlinked,1);
  }
});
