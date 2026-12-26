// Run offline with Node 22+, Playwright and Chromium: node --test tests/account-icons.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function demo(t,width = 390,height = 844) {
  const page = await browser.newPage({
    viewport:{width,height}, hasTouch:true, isMobile:true, timezoneId:"Asia/Shanghai", reducedMotion:"reduce"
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
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto("https://ledger.test/index.html");
  return page;
}

async function readPickerIcons(page) {
  // Expand all groups so every active account is rendered in the picker.
  await page.evaluate(() => {
    let guard = 0;
    while (guard++ < 30) {
      const closed = el("book-options").querySelector('.bk-group[aria-expanded="false"]');
      if (!closed) break;
      closed.click();
    }
  });
  return page.evaluate(() => {
    const rows = [...el("book-options").querySelectorAll(".bk-account [data-account]")];
    const map = {};
    const sizes = [];
    for (const btn of rows) {
      const id = btn.dataset.account;
      const wallet = btn.querySelector(".bk-wallet");
      const rect = wallet.getBoundingClientRect();
      const nameNode = btn.querySelector(":scope > span:last-child");
      const label = nameNode.firstChild.textContent.trim();
      const iconKey = wallet.dataset.accountIcon;
      if (!map[id]) map[id] = {label,iconKey,svgCount:wallet.querySelectorAll("svg").length};
      sizes.push({w:Math.round(rect.width),h:Math.round(rect.height)});
    }
    return {map,sizes,totalRows:rows.length};
  });
}

test("示例账本覆盖全部资产与现金子类型图标，按支出/收入/转账/还款/定投过滤且图标一致", async t => {
  const p = await demo(t,390,844);
  await p.tap("#book-add");
  await p.tap('button[data-pick="from"]');
  const expenseRes = await readPickerIcons(p);
  const expected = {
    "position-0000000000000101":"deposit",    // 棠湾银行日常活期
    "position-0000000000000102":"money-fund", // 青屿日日盈货币 A
    "position-0000000000000103":"money-fund", // 松露溪现金管理货币 B
    "position-0000000000000104":"card",       // 招商银行储蓄卡
    "position-0000000000000105":"payment",    // 支付宝余额
    "position-0000000000000106":"cash",       // 手头备用现金
    "position-0000000000000201":"long-bond",
    "position-0000000000000202":"long-bond",
    "position-0000000000000203":"long-bond",
    "position-0000000000000301":"short-bond",
    "position-0000000000000302":"short-bond",
    "position-0000000000000303":"short-bond",
    "position-0000000000000401":"dividend",
    "position-0000000000000402":"dividend",
    "position-0000000000000403":"dividend",
    "position-0000000000000501":"growth",
    "position-0000000000000502":"growth",
    "position-0000000000000503":"growth",
    "position-0000000000000601":"dividend",
    "position-0000000000000602":"dividend",
    "position-0000000000000701":"broad-index",
    "position-0000000000000702":"broad-index",
    "position-0000000000000801":"gold",
    "position-0000000000000802":"gold",       // 棠湾银行积存金 -> 黄金而非银行卡
    "position-0000000000000901":"securities", // 证券/其它 -> 通用证券兜底
    "position-0000000000000902":"securities"  // 青屿大宗商品指数 A -> 通用证券而非宽基
  };
  for (const [id,want] of Object.entries(expected)) {
    assert.equal(expenseRes.map[id]?.iconKey,want,id + " (" + expenseRes.map[id]?.label + ")");
    assert.equal(expenseRes.map[id]?.svgCount,1,id);
  }
  assert.ok(expenseRes.sizes.every(s => s.w === 34 && s.h === 34),"all icon tiles 34x34");
  // Pinned shortcut rows also show the same matched icons.
  const pinIcons = await p.evaluate(() => [...el("book-options").querySelectorAll("h3 ~ .bk-account")].slice(0,2)
    .map(row => row.querySelector(".bk-wallet").dataset.accountIcon));
  assert.deepEqual(pinIcons,["deposit","money-fund"]);
  await p.tap("#book-close");

  // 独立列出合法账户，不能用支出列表替代其他角色的权限。
  const debt = {
    "position-0000000000001001":"mortgage",
    "position-0000000000001002":"consumer-loan",
    "position-0000000000001003":"consumer-loan",
    "position-0000000000001004":"default"
  };
  const all = {...expected,...debt};
  assert.deepEqual(Object.keys(expenseRes.map).sort(),Object.keys(all).sort());
  for (const [id,icon] of Object.entries(debt)) assert.equal(expenseRes.map[id].iconKey,icon);
  async function checkPicker(role,allowed,select) {
    await p.tap('button[data-pick="' + role + '"]');
    const {map} = await readPickerIcons(p);
    const wanted = Object.fromEntries(Object.keys(allowed).map(id => [id,expenseRes.map[id]]));
    assert.deepEqual(map,wanted);
    if (select) await p.locator('#book-options [data-account="' + select + '"]').first().tap();
    else await p.tap("#book-close");
  }
  await p.tap('#book-kinds button[data-kind="income"]');
  await checkPicker("from",expected);
  await p.tap('#book-kinds button[data-kind="repay"]');
  await checkPicker("from",expected);
  await checkPicker("to",debt);
  await p.tap('#book-kinds button[data-kind="transfer"]');
  const bank = "position-0000000000000101";
  // 示例上次转入的沪深300 ETF 不能同时作为付款账户。
  const fund = "position-0000000000000701";
  const sources = {...expected};
  delete sources[fund];
  await checkPicker("from",{...sources,...debt},bank);
  const targets = {...expected};
  delete targets[bank];
  await checkPicker("to",targets);
  await p.tap("#book-dca-toggle");
  await checkPicker("from",sources);
  await checkPicker("to",targets);
});

test("关键词重叠、自定义分类近义词、房贷/消费贷、防误判与未识别兜底全部准确", async t => {
  const p = await demo(t,390,844);
  const results = await p.evaluate(() => {
    const map = {};
    const mk = (id,name,parents = []) => {
      const n = {id,name,parents,color:"#348267"};
      map[id] = n;
      return n;
    };
    const cash = mk("cash","现金与货币基金");
    const cashSubDeposit = mk("c-dep","定期存款",["cash"]);
    const bond = mk("bond","债券");
    const longB = mk("c-long","长久期债券",["bond"]);
    const shortB = mk("c-short","短期债券",["bond"]);
    const sec = mk("securities","证券");
    const bankStock = mk("c-bank-stock","银行股",["securities"]);
    const cashFlowEtf = mk("c-cf-etf","自由现金流ETF",["securities"]);
    const broad = mk("c-broad","宽基指数",["securities"]);
    const mortgage = mk("c-mort","住房贷款");
    const bizMortgage = mk("c-biz-mort","商业房贷");
    const consumer = mk("c-cons","消费贷");
    const misc = mk("c-misc","自定义杂项");

    const cases = [
      // Cash overlaps from spec
      ["支付宝余额",cash,"payment"],
      ["支付宝余额宝",cash,"money-fund"],
      ["微信零钱",cash,"payment"],
      ["微信零钱通",cash,"money-fund"],
      ["建设银行定期存款",cash,"deposit"],
      ["招商银行储蓄卡",cash,"card"],
      ["建设银行(0657)",cash,"card"],
      ["余额宝",cash,"money-fund"],
      ["日常零钱",cash,"cash"],
      ["手头纸币",cash,"cash"],
      ["未知资金池",cash,null],
      ["备用账户A",cashSubDeposit,"deposit"],
      // Synonyms & custom categories
      ["十年国债A",longB,"long-bond"],
      ["超短债C",shortB,"short-bond"],
      ["中信稳鸿长债A",bond,"long-bond"],
      ["安盈短债E",bond,"short-bond"],
      ["普通国债",bond,null],
      ["某宽基A",broad,"broad-index"],
      ["招商银行股票",bankStock,"securities"],
      ["中证自由现金流ETF",cashFlowEtf,"securities"],
      ["首套房按揭",mortgage,"mortgage"],
      ["商业贷款",bizMortgage,"mortgage"],
      ["蚂蚁花呗",consumer,"consumer-loan"],
      ["支付宝余利宝",byId.cash,"money-fund"],
      ["易方达短债A",{id:"custom-fund",name:"我的基金",parents:[]},"short-bond"],
      ["招商中长期纯债C",{id:"custom-fund",name:"我的基金",parents:[]},"long-bond"],
      ["余额宝货币基金",{id:"custom-fund",name:"我的基金",parents:[]},"money-fund"],
      ["神秘资产X",misc,null]
    ];
    return cases.map(([name,node,expected]) => ({
      name,cat:node.name,expected,actual:bookArt.matchAccountIcon(name,node,map)
    }));
  });
  for (const row of results) {
    assert.equal(row.actual,row.expected,`${row.cat} / ${row.name}`);
  }
});

test("修改账户名称、分类名称或转移账户分类后，记账账户图标自动重新匹配且不污染账本数据", async t => {
  const p = await demo(t,390,844);
  // 1. Add custom category "自定义杂项" + position "神秘资产X", plus rename cash position -> deposit
  const ids = await p.evaluate(() => {
    const next = copy(state);
    const rec = next[state.mode];
    const catId = "custom-misc-test";
    const posId = "position-0000000000009901";
    rec.categories.added.push({id:catId,name:"自定义杂项",parent:null,color:"#607d8b"});
    rec.amounts[catId] = 100000;
    rec.positions[catId] = [{id:posId,name:"神秘资产X",amount:100000}];
    // Rename cash account P104 ("招商银行储蓄卡") -> "建设银行定期存款"
    const p104 = rec.positions.cash.find(x => x.id === "position-0000000000000104");
    p104.name = "建设银行定期存款";
    save(next,true);
    return {catId,posId};
  });

  await p.tap("#book-add");
  await p.tap('button[data-pick="from"]');
  let icons = (await readPickerIcons(p)).map;
  assert.equal(icons["position-0000000000000104"].iconKey,"deposit");
  assert.equal(icons[ids.posId].iconKey,"default");
  await p.tap("#book-close");

  // 2. Rename custom category "自定义杂项" -> "住房贷款" => icon switches to mortgage
  await p.evaluate(({catId}) => {
    const next = copy(state);
    next[state.mode].categories.added.find(c => c.id === catId).name = "住房贷款";
    save(next,true);
  },ids);
  await p.tap('button[data-pick="from"]');
  icons = (await readPickerIcons(p)).map;
  assert.equal(icons[ids.posId].iconKey,"mortgage");
  await p.tap("#book-close");

  // 3. Transfer position from "住房贷款" to "longBond" => icon switches to long-bond, no icon field stored
  await p.evaluate(({catId,posId}) => {
    const next = copy(state);
    const rec = next[state.mode];
    const [item] = rec.positions[catId].splice(0,1);
    rec.amounts[catId] = 0;
    rec.positions.longBond.push(item);
    rec.amounts.longBond += item.amount;
    save(next,true);
  },ids);
  await p.tap('button[data-pick="from"]');
  icons = (await readPickerIcons(p)).map;
  assert.equal(icons[ids.posId].iconKey,"long-bond");
  const hasStoredIcon = await p.evaluate(({posId}) => {
    const item = record().positions.longBond.find(x => x.id === posId);
    return "icon" in item || "accountIcon" in item;
  },ids);
  assert.equal(hasStoredIcon,false);
});
