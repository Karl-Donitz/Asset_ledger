// Run offline with Node 22+, Playwright and Chromium: node --test tests/period-cards.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function openDash(t,width = 390,height = 844,fixedIso = "2026-12-26T10:30:00+08:00", ticking = false) {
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
  if (ticking) await page.clock.install({time:new Date(fixedIso)});
  else await page.clock.setFixedTime(new Date(fixedIso));
  const errors = [];
  page.on("pageerror",err => errors.push(err.message));
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto("https://ledger.test/index.html");
  await page.waitForTimeout(200);
  return page;
}

test("卡片位于本月收支统计与资产分布之间，四等分 2:1:1 切换平滑且屏蔽安卓点击蓝框", async t => {
  const p = await openDash(t,390,844);
  const geom = await p.evaluate(() => {
    const banner = el("book-banner").getBoundingClientRect();
    const row = el("book-period-row").getBoundingClientRect();
    const dist = document.querySelector("#dashboard .distribution").getBoundingClientRect();
    const cards = [...el("book-period-row").querySelectorAll(".bk-period-card")];
    return {
      orderOk:banner.bottom < row.top && row.bottom < dist.top,
      titles:cards.map(c => c.querySelector(".bk-period-title").textContent),
      selected:cards.map(c => c.getAttribute("aria-selected")),
      widths:cards.map(c => c.getBoundingClientRect().width),
      tapHighlights:cards.map(c => getComputedStyle(c).webkitTapHighlightColor),
      userSelects:cards.map(c => getComputedStyle(c).userSelect)
    };
  });
  assert.equal(geom.orderOk,true);
  assert.deepEqual(geom.titles,["12月26日","第52周","2026年"]);
  assert.deepEqual(geom.selected,["true","false","false"]);
  assert.ok(Math.abs(geom.widths[0] / geom.widths[1] - 2) < 0.08,"initial 2:1:1 ratio");
  assert.ok(Math.abs(geom.widths[1] - geom.widths[2]) < 1,"collapsed equal width");
  assert.deepEqual(geom.tapHighlights,["rgba(0, 0, 0, 0)","rgba(0, 0, 0, 0)","rgba(0, 0, 0, 0)"]);
  assert.deepEqual(geom.userSelects,["none","none","none"]);

  // Tap week -> 1:2:1
  await p.tap('.bk-period-card[data-period="week"]');
  await p.waitForTimeout(480);
  let w = await p.evaluate(() => [...el("book-period-row").querySelectorAll(".bk-period-card")]
    .map(c => ({id:c.dataset.period,sel:c.getAttribute("aria-selected"),w:c.getBoundingClientRect().width})));
  assert.deepEqual(w.map(x => x.sel),["false","true","false"]);
  assert.ok(Math.abs(w[1].w / w[0].w - 2) < 0.08,"week 1:2:1 ratio");
  assert.ok(Math.abs(w[0].w - w[2].w) < 1);

  // Tap year -> 1:1:2
  await p.tap('.bk-period-card[data-period="year"]');
  await p.waitForTimeout(480);
  w = await p.evaluate(() => [...el("book-period-row").querySelectorAll(".bk-period-card")]
    .map(c => ({id:c.dataset.period,sel:c.getAttribute("aria-selected"),w:c.getBoundingClientRect().width})));
  assert.deepEqual(w.map(x => x.sel),["false","false","true"]);
  assert.ok(Math.abs(w[2].w / w[0].w - 2) < 0.08,"year 1:1:2 ratio");
  assert.ok(Math.abs(w[0].w - w[1].w) < 1);

  // Tap day -> back to 2:1:1
  await p.tap('.bk-period-card[data-period="day"]');
  await p.waitForTimeout(480);
  w = await p.evaluate(() => [...el("book-period-row").querySelectorAll(".bk-period-card")]
    .map(c => ({sel:c.getAttribute("aria-selected"),w:c.getBoundingClientRect().width})));
  assert.deepEqual(w.map(x => x.sel),["true","false","false"]);
  assert.ok(Math.abs(w[0].w / w[1].w - 2) < 0.08);
});

test("年度日历周数（ISO 8601 周一至周日）跨年边界计算准确", async t => {
  const p = await openDash(t,390,844);
  const cases = await p.evaluate(() => {
    const samples = [
      ["2024-01-01",1],["2024-12-29",52],["2024-12-30",1],
      ["2025-01-01",1],["2025-12-28",52],
      ["2026-01-01",1],["2026-01-04",1],["2026-01-05",2],
      ["2026-07-15",29],["2026-12-21",52],["2026-12-25",52],["2026-12-26",52],["2026-12-27",52],
      ["2026-12-28",53],["2027-01-01",53],["2027-01-04",1]
    ];
    return samples.map(([iso,expected]) => {
      const [y,m,d] = iso.split("-").map(Number);
      const info = bookkeeping.calendarWeekInfo(new Date(y,m - 1,d,12,0,0));
      return {iso,expected,actual:info.weekNo};
    });
  });
  for (const row of cases) assert.equal(row.actual,row.expected,row.iso);
});

test("本日/本周/本年真实数据汇总准确（排除转账）且记账/切账本后实时联动", async t => {
  // 2026-12-26 is Saturday (Week 52: Mon Dec 21 ~ Sun Dec 27)
  const p = await openDash(t,390,844,"2026-12-26T14:00:00+08:00");
  const stats = await p.evaluate(() => {
    const rec = copy(state);
    const active = rec[state.mode];
    const acc = {id:"position-0000000000000101",name:"现金与货币基金 / 棠湾银行日常活期"};
    const to = {id:"position-0000000000000701",name:"证券 / 再平衡底仓 / 沪深300 / 鹭原沪深300 ETF"};
    active.cashbook.entries = [
      // Today (Dec 26): expense 128.50, income 200.00, transfer 5000.00 (excluded!)
      {id:"b1",kind:"expense",amount:12850,at:new Date(2026,11,26,9,0).getTime(),categoryId:"meals",account:acc,to:null,note:""},
      {id:"b2",kind:"income",amount:20000,at:new Date(2026,11,26,11,0).getTime(),categoryId:"parttime",account:acc,to:null,note:""},
      {id:"b3",kind:"transfer",amount:500000,at:new Date(2026,11,26,12,0).getTime(),account:acc,to,note:""},
      // Earlier same calendar week (Mon Dec 21): expense 555.50, income 3000.00 -> week expense 684.00, income 3200.00
      {id:"b4",kind:"expense",amount:55550,at:new Date(2026,11,21,8,0).getTime(),categoryId:"shopping",account:acc,to:null,note:""},
      {id:"b5",kind:"income",amount:300000,at:new Date(2026,11,22,10,0).getTime(),categoryId:"salary",account:acc,to:null,note:""},
      // Previous week (Sun Dec 20): counted in year, NOT in week!
      {id:"b6",kind:"expense",amount:3179600,at:new Date(2026,11,20,23,59).getTime(),categoryId:"rent",account:acc,to:null,note:""},
      {id:"b7",kind:"income",amount:15540000,at:new Date(2026,5,10,10,0).getTime(),categoryId:"salary",account:acc,to:null,note:""},
      // Previous year (2025-12-31): excluded from all 3!
      {id:"b8",kind:"expense",amount:999900,at:new Date(2025,11,31,23,59).getTime(),categoryId:"rent",account:acc,to:null,note:""}
    ];
    save(rec,true);
    bookkeeping.renderSummary();
    return ["day","week","year"].map(id => {
      const c = el("book-period-row").querySelector('[data-period="' + id + '"]');
      return {
        id,
        title:c.querySelector(".bk-period-title").textContent,
        expLarge:c.querySelector(".bk-period-expense").textContent,
        expSmall:c.querySelector(".bk-period-col-expense").textContent,
        income:c.querySelector('[data-field="income"]').textContent,
        balance:c.querySelector('[data-field="balance"]').textContent
      };
    });
  });
  assert.deepEqual(stats,[
    {id:"day",title:"12月26日",expLarge:"¥128.50",expSmall:"¥128.5",income:"¥200.00",balance:"¥71.50"},
    {id:"week",title:"第52周",expLarge:"¥684.00",expSmall:"¥684",income:"¥3,200",balance:"¥2,516"},
    {id:"year",title:"2026年",expLarge:"¥32,480",expSmall:"¥3.25万",income:"¥15.86万",balance:"¥12.61万"}
  ]);

  // Switch to personal ledger (0 bills) -> cards reset to ¥0 cleanly
  await p.tap("#switch-mode");
  await p.waitForTimeout(150);
  const personalDay = await p.evaluate(() => {
    const c = el("book-period-row").querySelector('[data-period="day"]');
    return {
      expLarge:c.querySelector(".bk-period-expense").textContent,
      expSmall:c.querySelector(".bk-period-col-expense").textContent,
      income:c.querySelector('[data-field="income"]').textContent,
      balance:c.querySelector('[data-field="balance"]').textContent
    };
  });
  assert.deepEqual(personalDay,{expLarge:"¥0.00",expSmall:"¥0",income:"¥0.00",balance:"¥0.00"});
});

test("窄屏 320px、常规 360px/390px 与 1.35x 大字号下三卡文字均无裁切溢出", async t => {
  for (const [w,h,scale] of [[320,568,1],[360,780,1],[390,844,1],[360,780,1.35]]) {
    const p = await openDash(t,w,h,"2026-12-26T14:00:00+08:00");
    if (scale > 1) {
      await p.addStyleTag({content:`html, body { font-size: ${Math.round(14 * scale)}px !important; }`});
      await p.evaluate(() => syncAdaptiveFrame());
      await p.waitForTimeout(150);
    }
    for (const id of ["day","week","year"]) {
      await p.tap('.bk-period-card[data-period="' + id + '"]');
      await p.waitForTimeout(450);
      const check = await p.evaluate(activeId => {
        const cards = [...el("book-period-row").querySelectorAll(".bk-period-card")];
        const problems = [];
        for (const c of cards) {
          const cr = c.getBoundingClientRect();
          const selector = c.dataset.period === activeId
            ? ".bk-period-title,.bk-period-expense,.bk-period-metric-val"
            : ".bk-period-col-title,.bk-period-col-expense";
          for (const node of c.querySelectorAll(selector)) {
            const nr = node.getBoundingClientRect();
            if (nr.left < cr.left - 0.5 || nr.right > cr.right + 0.5 || nr.top < cr.top - 0.5 || nr.bottom > cr.bottom + 0.5) {
              problems.push({card:c.dataset.period,cls:node.className,text:node.textContent,nr,cr});
            }
          }
        }
        return problems;
      },id);
      assert.deepEqual(check,[],`viewport ${w}x${h} scale=${scale} active=${id}`);
    }
  }
});

test("资产分布按大类一屏完整，展开子类或按明细时保持所有元素字体与位置不变并可下拉浏览完整内容", async t => {
  const p = await openDash(t, 390, 844, "2026-12-26T14:00:00+08:00");
  await p.waitForTimeout(150);

  const snapshot = () => p.evaluate(() => {
    const cs = sel => {
      const node = document.querySelector(sel);
      const r = node.getBoundingClientRect();
      return {
        top: Math.round(r.top * 10) / 10,
        left: Math.round(r.left * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        fontSize: getComputedStyle(node).fontSize
      };
    };
    const b = document.body;
    return {
      compact: b.style.getPropertyValue("--dash-compact"),
      fit: b.style.getPropertyValue("--dash-fit"),
      headerFit: b.style.getPropertyValue("--dash-header-fit"),
      scaled: b.getAttribute("data-dash-scaled"),
      overflow: b.getAttribute("data-dash-overflow"),
      scrollH: document.documentElement.scrollHeight,
      vh: window.innerHeight,
      header: cs("#header h1"),
      hero: cs(".hero"),
      heroNum: cs(".hero-number"),
      banner: cs("#book-banner"),
      period: cs("#book-period-row"),
      distHead: cs(".distribution .card-head"),
      donut: cs(".donut"),
      firstLegend: cs("#legend .legend-item"),
      firstLegendName: cs("#legend .legend-name"),
      firstLegendAmt: cs("#legend .legend-amount"),
      nav: cs("#navigation")
    };
  });

  // 1. 按大类时整页应在一屏内完整显示
  const base = await snapshot();
  assert.equal(base.overflow, null, "按大类时不应溢出视口");
  assert.ok(base.scrollH <= base.vh + 1, `按大类应一屏完整: scrollH=${base.scrollH} vh=${base.vh}`);

  const assertSameLayout = (after, label) => {
    assert.equal(after.compact, base.compact, `${label}: --dash-compact 不得变化`);
    assert.equal(after.fit, base.fit, `${label}: --dash-fit 不得变化`);
    assert.equal(after.headerFit, base.headerFit, `${label}: --dash-header-fit 不得变化`);
    assert.equal(after.scaled, base.scaled, `${label}: data-dash-scaled 不得变化`);
    for (const key of ["header","hero","heroNum","banner","period","distHead","donut","firstLegend","firstLegendName","firstLegendAmt","nav"]) {
      assert.equal(after[key].fontSize, base[key].fontSize, `${label}: ${key}.fontSize 不得变化`);
      assert.ok(Math.abs(after[key].top - base[key].top) <= 0.5, `${label}: ${key}.top 漂移 ${base[key].top} -> ${after[key].top}`);
      assert.ok(Math.abs(after[key].left - base[key].left) <= 0.5, `${label}: ${key}.left 漂移 ${base[key].left} -> ${after[key].left}`);
      assert.ok(Math.abs(after[key].height - base[key].height) <= 0.5, `${label}: ${key}.height 变化 ${base[key].height} -> ${after[key].height}`);
    }
  };

  // 2. 展开单个子类（证券）
  const foldIds = await p.evaluate(() => [...document.querySelectorAll("#legend [data-fold]")].filter(b => b.offsetParent !== null).map(b => b.dataset.fold));
  assert.ok(foldIds.length >= 2, "示例数据应有至少 2 个可展开大类");
  await p.tap('#legend [data-fold="' + foldIds[foldIds.length - 1] + '"]');
  await p.waitForTimeout(150);
  const afterSingle = await snapshot();
  assertSameLayout(afterSingle, "展开单个子类");

  // 3. 点击「按明细」
  await p.tap('[data-chart="leaves"]');
  await p.waitForTimeout(150);
  const afterLeaves = await snapshot();
  assertSameLayout(afterLeaves, "点击按明细");
  assert.ok(afterLeaves.scrollH > afterLeaves.vh, `按明细应允许下拉滚动: scrollH=${afterLeaves.scrollH} vh=${afterLeaves.vh}`);

  // 4. 滚动到底部，确认最后一项完整显示在底部导航栏上方，且操作子折叠时保持滚动位置不跳顶
  const scrollCheck = await p.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const items = [...document.querySelectorAll("#legend .legend-item")];
    const lastRect = items[items.length - 1].getBoundingClientRect();
    const navRect = el("navigation").getBoundingClientRect();
    return {scrollY: window.scrollY, lastBottom: lastRect.bottom, navTop: navRect.top};
  });
  assert.ok(scrollCheck.scrollY > 20, "按明细下应能向下滚动");
  assert.ok(scrollCheck.lastBottom <= scrollCheck.navTop + 0.5, `最后一项被底部导航遮挡: ${scrollCheck.lastBottom} > ${scrollCheck.navTop}`);

  const beforeSubFoldY = scrollCheck.scrollY;
  await p.tap('#legend [data-fold="' + foldIds[0] + '"]');
  await p.waitForTimeout(150);
  const afterSubFoldY = await p.evaluate(() => window.scrollY);
  assert.ok(afterSubFoldY > 0 && Math.abs(afterSubFoldY - beforeSubFoldY) < 120, `收起子项不应突然跳回顶部: ${beforeSubFoldY} -> ${afterSubFoldY}`);

  // 5. 切回「按大类」，恢复一屏完整且字号/位置完全一致
  await p.tap('[data-chart="groups"]');
  await p.waitForTimeout(150);
  await p.evaluate(() => window.scrollTo(0, 0));
  const backGroups = await snapshot();
  assert.equal(backGroups.overflow, null, "切回按大类后应恢复一屏完整");
  assertSameLayout(backGroups, "切回按大类");

  // 6. 在「按明细」展开状态下改变视口尺寸（如旋转/分屏）仍以「按大类」为基线计算，切回「按大类」不跳变
  await p.tap('[data-chart="leaves"]');
  await p.waitForTimeout(120);
  await p.setViewportSize({width: 360, height: 740});
  await p.evaluate(() => syncAdaptiveFrame());
  await p.waitForTimeout(150);
  const leavesResized = await snapshot();
  await p.tap('[data-chart="groups"]');
  await p.waitForTimeout(150);
  const groupsResized = await snapshot();
  assert.equal(leavesResized.compact, groupsResized.compact, "视口变化后按明细与按大类 --dash-compact 必须一致");
  assert.equal(leavesResized.fit, groupsResized.fit, "视口变化后按明细与按大类 --dash-fit 必须一致");
  assert.equal(groupsResized.overflow, null, "360x740 按大类应一屏完整");
});

test("三卡具备液态玻璃材质，触碰与左右滑动时外圈大液态玻璃跟随切换，松手后自然渐隐", async t => {
  const p = await openDash(t, 390, 844, "2026-12-26T14:00:00+08:00");
  await p.waitForTimeout(200);

  // 1. 检查液态玻璃材质、边缘折射 SVG 滤镜与初始隐藏的外圈透镜
  const initGlass = await p.evaluate(() => {
    const row = el("book-period-row");
    const dayCard = row.querySelector('[data-period="day"]');
    const lens = row.querySelector(".bk-period-lens");
    const disp = el("bk-glass-disp");
    const csCard = getComputedStyle(dayCard);
    const csLens = getComputedStyle(lens);
    return {
      cardBackdrop: csCard.backdropFilter || csCard.webkitBackdropFilter,
      lensBackdrop: csLens.backdropFilter || csLens.webkitBackdropFilter,
      dispHref: disp?.getAttribute("href") || "",
      cardShadow: csCard.boxShadow,
      lensExists: Boolean(lens),
      lensVisible: lens.classList.contains("is-visible"),
      lensOpacity: parseFloat(csLens.opacity)
    };
  });
  assert.match(initGlass.cardBackdrop, /blur\(/, "卡片应启用液态玻璃背景模糊折射");
  assert.match(initGlass.lensBackdrop, /bk-glass-refract/, "外圈液态玻璃应启用边缘光学折射滤镜");
  assert.match(initGlass.dispHref, /^data:image\/png;base64,/, "边缘折射位移贴图应离线生成就绪");
  assert.match(initGlass.cardShadow, /inset/, "卡片应具备内壁高光边");
  assert.equal(initGlass.lensExists, true);
  assert.equal(initGlass.lensVisible, false);
  assert.equal(initGlass.lensOpacity, 0);

  // 2. 模拟手指触碰并从 本日(25%) -> 半程(37.5%) -> 本周(50%) -> 本年(75%) 1:1 匀速跟手滑动
  const rowBox = await p.locator("#book-period-row").boundingBox();
  const yMid = rowBox.y + rowBox.height / 2;
  const xDay = rowBox.x + rowBox.width * 0.25;
  const xHalf = rowBox.x + rowBox.width * 0.375;
  const xWeek = rowBox.x + rowBox.width * 0.50;
  const xYear = rowBox.x + rowBox.width * 0.75;

  const dispatchPointer = (type, x, y, pointerId = 7) => p.evaluate(({type, x, y, pointerId}) => {
    const target = type === "pointerdown" ? document.elementFromPoint(x, y) : window;
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, isPrimary: true, pointerId, pointerType: "touch",
      clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1
    }));
  }, {type, x, y, pointerId});

  await dispatchPointer("pointerdown", xDay, yMid);
  await p.waitForTimeout(180);
  const atDay = await p.evaluate(() => {
    const row = el("book-period-row");
    const lens = row.querySelector(".bk-period-lens");
    const card = row.querySelector('[data-period="day"]');
    const lr = lens.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    return {
      visible: lens.classList.contains("is-visible"),
      opacity: parseFloat(getComputedStyle(lens).opacity),
      focus: card.classList.contains("is-lens-focus"),
      lensW: lr.width, cardW: cr.width, lensH: lr.height, cardH: cr.height, lensLeft: lr.left
    };
  });
  assert.equal(atDay.visible, true, "触碰卡片时外圈液态玻璃应立即浮现");
  assert.ok(atDay.opacity > 0.7, `外圈液态玻璃应可见: opacity=${atDay.opacity}`);
  assert.equal(atDay.focus, true, "当前触碰卡片应获得透镜聚焦态");
  assert.ok(atDay.lensW > atDay.cardW + 4 && atDay.lensH > atDay.cardH + 4, "外圈液态玻璃尺寸应包裹并大于卡片");

  // 滑到半程（u ≈ 0.5）：三卡应连续展开折叠（约 1.5 : 1.5 : 1.0），无卡滞跳变
  await dispatchPointer("pointermove", xHalf, yMid);
  await p.waitForTimeout(40);
  const atHalf = await p.evaluate(() => {
    const row = el("book-period-row");
    const widths = [...row.querySelectorAll(".bk-period-card")].map(c => c.getBoundingClientRect().width);
    const lensLeft = row.querySelector(".bk-period-lens").getBoundingClientRect().left;
    return {widths, lensLeft};
  });
  assert.ok(Math.abs(atHalf.widths[0] - atHalf.widths[1]) < 14, `半程时本日与本周应近似等宽连续过渡: ${atHalf.widths}`);
  assert.ok(atHalf.widths[0] > atHalf.widths[2] * 1.25, `半程时本日应宽于未展开本年: ${atHalf.widths}`);
  assert.ok(atHalf.lensLeft > atDay.lensLeft + 30, "半程时外圈玻璃应 1:1 跟手右移");

  // 滑到本周（u ≈ 1.0）
  await dispatchPointer("pointermove", xWeek, yMid);
  await p.waitForTimeout(60);
  const atWeek = await p.evaluate(() => {
    const row = el("book-period-row");
    const lens = row.querySelector(".bk-period-lens");
    const active = row.querySelector(".bk-period-card.is-expanded")?.dataset.period;
    return {active, visible: lens.classList.contains("is-visible"), lensLeft: lens.getBoundingClientRect().left};
  });
  assert.equal(atWeek.active, "week", "向右滑至中段应切换到本周");
  assert.equal(atWeek.visible, true);
  assert.ok(atWeek.lensLeft > atHalf.lensLeft + 30, "外圈玻璃应匀速跟手右移至本周卡片");

  // 继续滑到本年（u ≈ 2.0）
  await dispatchPointer("pointermove", xYear, yMid);
  await p.waitForTimeout(60);
  const atYear = await p.evaluate(() => {
    const row = el("book-period-row");
    const lens = row.querySelector(".bk-period-lens");
    const active = row.querySelector(".bk-period-card.is-expanded")?.dataset.period;
    return {active, visible: lens.classList.contains("is-visible"), lensLeft: lens.getBoundingClientRect().left};
  });
  assert.equal(atYear.active, "year", "继续向右滑至右侧应切换到本年");
  assert.ok(atYear.lensLeft > atWeek.lensLeft + 60, "外圈玻璃应继续跟手右移至本年卡片");

  // 3. 手指离开后外圈液态玻璃自然渐隐，本年保持展开
  // 松手后先吸附再渐隐，等待浏览器实际完成渲染，避免固定延时采到过渡首帧。
  const waitForFade = () => p.waitForFunction(() => {
    const lens = document.querySelector(".bk-period-lens");
    return !lens.classList.contains("is-visible") && parseFloat(getComputedStyle(lens).opacity) < 0.05;
  },null,{timeout:1500});
  await dispatchPointer("pointerup", xYear, yMid);
  await waitForFade();
  const afterUp = await p.evaluate(() => {
    const row = el("book-period-row");
    const lens = row.querySelector(".bk-period-lens");
    return {
      active: row.querySelector(".bk-period-card.is-expanded")?.dataset.period,
      visible: lens.classList.contains("is-visible"),
      opacity: parseFloat(getComputedStyle(lens).opacity),
      focusCount: row.querySelectorAll(".is-lens-focus").length
    };
  });
  assert.equal(afterUp.active, "year", "松手后应保持最终选中的本年卡片展开");
  assert.equal(afterUp.visible, false);
  assert.ok(afterUp.opacity < 0.05, `松手后外圈玻璃应自然渐隐至 0: opacity=${afterUp.opacity}`);
  assert.equal(afterUp.focusCount, 0);

  // 4. 带轻微弧度的真机拇指左右滑选（略带纵向偏移）仍应稳定跟手回滑切回本日
  await dispatchPointer("pointerdown", xYear, yMid, 8);
  await p.waitForTimeout(40);
  await dispatchPointer("pointermove", xWeek, yMid - 14, 8);
  await p.waitForTimeout(60);
  await dispatchPointer("pointermove", xDay, yMid + 12, 8);
  await p.waitForTimeout(60);
  const afterBackScrub = await p.evaluate(() => ({
    visible: el("book-period-row").querySelector(".bk-period-lens").classList.contains("is-visible"),
    active: el("book-period-row").querySelector(".bk-period-card.is-expanded")?.dataset.period
  }));
  assert.equal(afterBackScrub.visible, true, "带轻微纵向弧度横滑时外圈玻璃不得被误取消");
  assert.equal(afterBackScrub.active, "day", "从本年向左连滑应顺滑切回本日");
  await dispatchPointer("pointerup", xDay, yMid + 12, 8);
  await waitForFade();

  // 4b. 点击选项切换时，外圈液态玻璃应浮现并平滑移动至目标卡，到达后自然渐隐
  await p.click('.bk-period-card[data-period="year"]');
  await p.waitForTimeout(90);
  const midClickGlide = await p.evaluate(() => ({
    visible: el("book-period-row").querySelector(".bk-period-lens").classList.contains("is-visible")
  }));
  assert.equal(midClickGlide.visible, true, "点击切换选项途中外圈液态玻璃应可见并跟随移动");
  await waitForFade();
  const endClickGlide = await p.evaluate(() => ({
    active: el("book-period-row").querySelector(".bk-period-card.is-expanded")?.dataset.period,
    visible: el("book-period-row").querySelector(".bk-period-lens").classList.contains("is-visible"),
    opacity: parseFloat(getComputedStyle(el("book-period-row").querySelector(".bk-period-lens")).opacity)
  }));
  assert.equal(endClickGlide.active, "year", "点击本年后应切换至本年展开");
  assert.equal(endClickGlide.visible, false, "点击切换到达后外圈液态玻璃应自然渐隐");
  assert.ok(endClickGlide.opacity < 0.05);
  await p.click('.bk-period-card[data-period="day"]');
  await waitForFade();

  // 5. 按住卡片期间发生窗口失焦（切后台），外圈玻璃立即撤销不滞留
  await dispatchPointer("pointerdown", xDay, yMid, 9);
  await p.waitForTimeout(120);
  await p.evaluate(() => window.dispatchEvent(new Event("blur")));
  await p.waitForTimeout(120);
  const afterBlur = await p.evaluate(() => ({
    visible: el("book-period-row").querySelector(".bk-period-lens").classList.contains("is-visible"),
    focusCount: el("book-period-row").querySelectorAll(".is-lens-focus").length
  }));
  assert.equal(afterBlur.visible, false, "失焦后外圈玻璃应立即撤销");
  assert.equal(afterBlur.focusCount, 0);

  // 6. 紧凑金额四舍五入进位临界点与千分位一致性
  const fmtEdge = await p.evaluate(() => {
    const t = Date.now();
    const rec = record();
    const acct = {id: "position-0000000000000101", name: "现金与货币基金 / 棠湾银行日常活期"};
    const run = exp => {
      rec.cashbook.entries = [{id: "edge", kind: "expense", amount: exp, at: t, categoryId: "meals", account: acct, to: null, note: ""}];
      bookkeeping.renderSummary();
      const card = el("book-period-row").querySelector('[data-period="day"]');
      return {
        large: card.querySelector(".bk-period-expense").textContent,
        small: card.querySelector(".bk-period-col-expense").textContent,
        bal: card.querySelector('[data-field="balance"]').textContent
      };
    };
    return {
      nearYi: run(9_999_995_000),
      nearWan: run(999_999),
      thousandHalf: run(100_050)
    };
  });
  assert.deepEqual(fmtEdge.nearYi, {large: "¥1亿", small: "¥1亿", bal: "−¥1亿"});
  assert.deepEqual(fmtEdge.nearWan, {large: "¥9,999.99", small: "¥1万", bal: "−¥9,999.99"});
  assert.deepEqual(fmtEdge.thousandHalf, {large: "¥1,000.50", small: "¥1,000.5", bal: "−¥1,000.50"});
});

test("点击任意日周年卡片后再切换按大类/按明细，首页显示比例与三块卡片位置尺寸严格锁死不重排", async t => {
  for (const [w, h] of [[390, 844], [412, 915], [760, 900]]) {
    const p = await openDash(t, w, h, "2026-12-26T14:00:00+08:00");
    await p.waitForTimeout(200);
    const snap = () => p.evaluate(() => {
      const box = sel => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          height: Math.round(r.height * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          fontSize: getComputedStyle(document.querySelector(sel)).fontSize
        };
      };
      const b = document.body;
      return {
        compact: b.style.getPropertyValue("--dash-compact"),
        fit: b.style.getPropertyValue("--dash-fit"),
        headerFit: b.style.getPropertyValue("--dash-header-fit"),
        scaled: b.getAttribute("data-dash-scaled"),
        hero: box(".hero"),
        heroNum: box(".hero-number"),
        banner: box("#book-banner"),
        period: box("#book-period-row")
      };
    });
    const base = await snap();
    for (const id of ["week", "year", "day"]) {
      await p.click('.bk-period-card[data-period="' + id + '"]');
      await p.waitForTimeout(450);
      await p.click('[data-chart="leaves"]');
      await p.waitForTimeout(120);
      const afterLeaves = await snap();
      await p.click('[data-chart="groups"]');
      await p.waitForTimeout(120);
      const afterGroups = await snap();
      for (const [tag, cur] of [["按明细", afterLeaves], ["按大类", afterGroups]]) {
        assert.equal(cur.compact, base.compact, `${w}x${h} 点击 ${id} 后切${tag}：--dash-compact 变化`);
        assert.equal(cur.fit, base.fit, `${w}x${h} 点击 ${id} 后切${tag}：--dash-fit 变化`);
        assert.equal(cur.headerFit, base.headerFit, `${w}x${h} 点击 ${id} 后切${tag}：--dash-header-fit 变化`);
        assert.equal(cur.scaled, base.scaled, `${w}x${h} 点击 ${id} 后切${tag}：data-dash-scaled 变化`);
        for (const k of ["hero", "heroNum", "banner", "period"]) {
          assert.equal(cur[k].fontSize, base[k].fontSize, `${w}x${h} 点击 ${id} 后切${tag}：${k}.fontSize 变化`);
          assert.ok(Math.abs(cur[k].top - base[k].top) <= 0.5, `${w}x${h} 点击 ${id} 后切${tag}：${k}.top 变化 ${base[k].top} -> ${cur[k].top}`);
          assert.ok(Math.abs(cur[k].height - base[k].height) <= 0.5, `${w}x${h} 点击 ${id} 后切${tag}：${k}.height 变化 ${base[k].height} -> ${cur[k].height}`);
        }
      }
    }
  }
});

test("首页持续前台跨年自动刷新日、周、年收支，次日继续调度",async t => {
  const p = await openDash(t,390,844,"2026-12-31T23:59:30+08:00",true);
  const labels = () => p.locator(".bk-period-card").evaluateAll(cards => cards.map(c => c.getAttribute("aria-label")));
  const before = await labels();
  // 3.2.0 示例当天另含还款利息 1500 元，本金不计支出。
  assert.match(before[0],/12月31日.*支出 ¥1,611\.50/);
  await p.clock.fastForward(35000);
  const after = await labels();
  assert.match(after[0],/1月1日.*支出 ¥0\.00/);
  assert.equal(after[1],before[1]);
  assert.match(after[2],/2027年.*支出 ¥0\.00，收入 ¥0\.00/);
  await p.clock.fastForward(86400000);
  assert.match((await labels())[0],/1月2日/);
});

async function periodTouch(p,selector = '[data-period="year"]') {
  const session = await p.context().newCDPSession(p);
  const rect = await p.locator(selector).boundingBox();
  const x = Math.round(rect.x + rect.width/2), y = Math.round(rect.y + rect.height/2);
  return (type,dx = 0,dy = 0) => session.send("Input.dispatchTouchEvent", {
    type,touchPoints:type === "touchEnd" ? [] : [{x:x+dx,y:y+dy,id:1}]
  });
}

test("按住本年到位后再左移 15px，透镜从当前帧接管，松手仍在本年",async t => {
  const p = await openDash(t);
  const send = await periodTouch(p);
  const left = () => p.locator(".bk-period-lens").evaluate(el => el.getBoundingClientRect().left);
  const active = () => p.locator(".bk-period-card.is-expanded").getAttribute("data-period");
  await send("touchStart");
  await p.waitForTimeout(550);
  assert.equal(await active(),"year");
  const start = await left();
  await send("touchMove",-15);
  await p.waitForTimeout(100);
  assert.ok(Math.abs(start - await left() - 15) < 2);
  await send("touchEnd");
  await p.waitForTimeout(400);
  assert.equal(await active(),"year");
});

test("三卡内点按本年带 7px 指腹微移仍能切换",async t => {
  const p = await openDash(t);
  assert.ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2));
  const actions = await p.locator(".bk-period-row,.bk-period-card").evaluateAll(
    nodes => nodes.map(node => getComputedStyle(node).touchAction));
  assert.deepEqual(actions,["none","none","none","none"]);
  const send = await periodTouch(p);
  await send("touchStart");
  await send("touchMove",2,7);
  await p.waitForTimeout(60);
  await send("touchEnd");
  await p.waitForTimeout(450);
  assert.equal(await p.locator(".bk-period-card.is-expanded").getAttribute("data-period"),"year");
});

test("三卡微弧起手后连续横滑十次，按大类与按明细都不误断",async t => {
  const p = await openDash(t,390,844);
  const active = () => p.locator(".bk-period-card.is-expanded").getAttribute("data-period");
  const lens = p.locator(".bk-period-lens.is-visible");
  for (const detail of [false,true]) {
    if (detail) {
      await p.tap('[data-chart="leaves"]');
      await p.evaluate(() => scrollTo(0,0));
      await p.waitForTimeout(350);
    }
    for (let i = 0;i < 5;i++) {
      const right = await active() === "day";
      const sign = right ? 1 : -1;
      const send = await periodTouch(p,".bk-period-card.is-expanded");
      await send("touchStart");
      await send("touchMove",sign * (right ? 4 : 6),right ? 7 : -8);
      await p.waitForTimeout(50);
      assert.equal(await lens.count(),1);
      for (const dx of [30,60,95,130,165,200]) {
        await send("touchMove",sign * dx,sign * 12);
        if (dx === 95) {
          await p.waitForTimeout(60);
          assert.equal(await lens.count(),1);
          assert.equal(await active(),"week");
        }
      }
      await send("touchEnd");
      await p.waitForTimeout(320);
      assert.equal(await active(),right ? "year" : "day");
      assert.equal(await p.evaluate(() => scrollY),0);
    }
  }
});

test("三卡纯竖滑在动画途中松手，透镜沿原轨迹滑至按下的周期",async t => {
  const p = await openDash(t,390,844,"2026-12-26T10:30:00+08:00",true);
  await p.clock.pauseAt(new Date("2026-12-26T10:31:00+08:00"));
  const read = () => p.evaluate(() => {
    const lens = document.querySelector(".bk-period-lens");
    return {
      x:new DOMMatrixReadOnly(lens.style.transform).m41,
      visible:lens.classList.contains("is-visible"),
      selected:document.querySelector(".bk-period-card.is-expanded").dataset.period
    };
  });
  for (const [target,direction,dy] of [["year",1,-80],["week",-1,60],["day",-1,-40]]) {
    const send = await periodTouch(p,'[data-period="' + target + '"]');
    await send("touchStart");
    const start = await read();
    await p.clock.runFor(80);
    await send("touchMove",0,dy);
    const moving = await read();
    assert.ok(direction * (moving.x - start.x) > 0);
    await send("touchEnd");
    assert.deepEqual(await read(),moving,"松手当帧位置、透镜和当前高亮连续");
    await p.clock.runFor(32);
    const next = await read();
    assert.ok(direction * (next.x - moving.x) > 1,"松手后继续向触碰的卡片移动");
    await p.clock.runFor(208);
    const end = await read();
    assert.equal(end.selected,target);
    assert.equal(end.visible,false,"原滑行动画按时结束，松手不重启动画");
    assert.ok(direction * (end.x - next.x) > 0);
    await p.clock.runFor(320);
    assert.equal((await read()).selected,target);
  }
});

test("明细页三卡内竖滑选中触碰的本年且不滚页，卡片外竖滑正常滚页",async t => {
  const p = await openDash(t,360,700);
  await p.tap('[data-chart="leaves"]');
  await p.evaluate(() => scrollTo(0,0));
  await p.waitForTimeout(400);
  for (const selector of ['[data-period="year"]',".distribution"]) {
    const send = await periodTouch(p,selector);
    await send("touchStart");
    await p.waitForTimeout(350);
    for (let i = 1;i <= 10;i++) {
      await send("touchMove",0,-13*i);
      await p.waitForTimeout(24);
    }
    await send("touchEnd");
    await p.waitForTimeout(500);
    const y = await p.evaluate(() => scrollY);
    assert.ok(selector === ".distribution" ? y > 40 : y === 0,selector + " scrollY=" + y);
    assert.equal(await p.locator(".bk-period-card.is-expanded").getAttribute("data-period"),"year");
    assert.equal(await p.locator(".bk-period-lens.is-visible").count(),0);
  }
});

test("减少动画时触摸本年，轻移后仍可沿微弧横滑到本周",async t => {
  const p = await openDash(t,320,640);
  await p.emulateMedia({reducedMotion:"reduce"});
  const send = await periodTouch(p);
  const active = () => p.locator(".bk-period-card.is-expanded").getAttribute("data-period");
  await send("touchStart");
  await send("touchMove",-15,2);
  await p.waitForTimeout(100);
  assert.equal(await active(),"year");
  for (let i = 2;i <= 5;i++) {
    await send("touchMove",-15*i,2*i);
    await p.waitForTimeout(30);
  }
  await send("touchEnd");
  await p.waitForTimeout(200);
  assert.equal(await active(),"week");
  assert.equal(await p.evaluate(() => scrollY),0);
});

test("前台零点自动处理到期定投，恢复可见和重载均不重复记账",async t => {
  const p = await openDash(t,390,844,"2026-07-14T23:59:30+08:00",true);
  const before = await p.evaluate(() => {
    const plan = record().cashbook.plans.find(v => v.active && v.freq === "daily");
    plan.execTime = "00:00";
    plan.nextAt = new Date(2026,6,15).getTime();
    return {id:plan.id,count:plan.doneCount,amount:plan.amount,cash:record().amounts.cash,stock:record().amounts.csi300};
  });
  const read = () => p.evaluate(id => {
    const r = record();
    const plan = r.cashbook.plans.find(v => v.id === id);
    const bills = r.cashbook.entries.filter(e => e.planId === id && e.planSlot === "2026-07-15");
    return [plan.doneCount,bills.length,r.amounts.cash,r.amounts.csi300];
  },before.id);
  await p.clock.fastForward(35000);
  const expected = [before.count + 1,1,before.cash - before.amount,before.stock + before.amount];
  assert.deepEqual(await read(),expected);
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.deepEqual(await read(),expected);
  await p.reload();
  assert.deepEqual(await read(),expected);
});

test("液态玻璃移出卡片时支出数字连续缩小至折叠大小，移入卡片时连续放大至展开大小，其余渐隐渐显不变",async t => {
  const p = await openDash(t,390,844,"2026-12-26T14:00:00+08:00");
  await p.waitForTimeout(180);
  const rowBox = await p.locator("#book-period-row").boundingBox();
  const yMid = rowBox.y + rowBox.height / 2;
  const xStart = rowBox.x + rowBox.width * 0.25;
  const stepPx = (rowBox.width - 16) / 4 + 8;

  const dispatchPointer = (type,x,y,pointerId = 19) => p.evaluate(({type,x,y,pointerId}) => {
    const target = type === "pointerdown" ? document.elementFromPoint(x,y) : window;
    target.dispatchEvent(new PointerEvent(type,{
      bubbles:true,cancelable:true,isPrimary:true,pointerId,pointerType:"touch",
      clientX:x,clientY:y,button:0,buttons:type === "pointerup" ? 0 : 1
    }));
  },{type,x,y,pointerId});

  const sample = () => p.evaluate(() => ["day","week"].map(id => {
    const card = el("book-period-row").querySelector('[data-period="' + id + '"]');
    const cr = card.getBoundingClientRect();
    const expEl = card.querySelector(".bk-period-expense");
    const colEl = card.querySelector(".bk-period-col-expense");
    const expOp = parseFloat(getComputedStyle(expEl).opacity);
    const colOp = parseFloat(getComputedStyle(colEl).opacity);
    const visEl = expOp >= colOp ? expEl : colEl;
    const vr = visEl.getBoundingClientRect();
    const visFontPx = parseFloat(getComputedStyle(visEl).fontSize) * (vr.height / Math.max(1,visEl.offsetHeight));
    const er = expEl.getBoundingClientRect();
    const colr = colEl.getBoundingClientRect();
    return {
      id,
      expOp,colOp,
      maxNumOp:Math.max(expOp,colOp),
      visHeight:vr.height,
      visFontPx,
      prefixLeftGap:Math.abs(er.left - colr.left),
      visLeftOk:vr.left >= cr.left - 1,
      visRightOk:vr.right <= cr.right + 1,
      labelOp:parseFloat(getComputedStyle(card.querySelector(".bk-period-label")).opacity),
      footOp:parseFloat(getComputedStyle(card.querySelector(".bk-period-foot")).opacity),
      dotOp:parseFloat(getComputedStyle(card.querySelector(".bk-period-col-dot")).opacity),
      expTransform:expEl.style.transform,
      colTransform:colEl.style.transform
    };
  }));

  const restDay = await sample();
  assert.equal(restDay[0].expOp,1);
  assert.equal(restDay[0].colOp,0);
  assert.equal(restDay[1].expOp,0);
  assert.equal(restDay[1].colOp,1);
  assert.equal(restDay[0].expTransform,"");
  assert.equal(restDay[1].colTransform,"");
  const bigFs = restDay[0].visFontPx;
  const smallFs = restDay[1].visFontPx;
  assert.ok(bigFs > smallFs * 1.25,`展开支出数字应明显大于折叠态: big=${bigFs}, small=${smallFs}`);

  await dispatchPointer("pointerdown",xStart,yMid);
  const daySizes = [bigFs];
  const weekSizes = [smallFs];
  for (const frac of [0.25,0.5,0.75,1.0]) {
    await dispatchPointer("pointermove",xStart + stepPx * frac,yMid);
    await p.waitForTimeout(30);
    const s = await sample();
    daySizes.push(s[0].visFontPx);
    weekSizes.push(s[1].visFontPx);
    assert.ok(s[0].maxNumOp >= 0.55,`本日在 u=${frac} 时支出数字应保持清晰可见: op=${s[0].maxNumOp}`);
    assert.ok(s[1].maxNumOp >= 0.55,`本周在 u=${frac} 时支出数字应保持清晰可见: op=${s[1].maxNumOp}`);
    assert.equal(s[0].visLeftOk && s[0].visRightOk,true,`本日在 u=${frac} 时支出数字不越界`);
    assert.equal(s[1].visLeftOk && s[1].visRightOk,true,`本周在 u=${frac} 时支出数字不越界`);
    if (frac === 0.5) {
      assert.ok(s[0].prefixLeftGap <= 1.2,`本日中段交接前缀应左对齐无重影: gap=${s[0].prefixLeftGap}`);
      assert.ok(s[1].prefixLeftGap <= 1.2,`本周中段交接前缀应左对齐无重影: gap=${s[1].prefixLeftGap}`);
      // 其它元素的渐隐渐显曲线保持原样（e=0.5 时 label/foot 与 dot 均处于低透明过渡态）
      assert.ok(s[0].labelOp < 0.25 && s[0].footOp < 0.25,`本日其它展开元素保持原渐隐: ${s[0].labelOp}/${s[0].footOp}`);
      assert.ok(s[1].dotOp < 0.15,`本周底部横条保持原渐隐: ${s[1].dotOp}`);
    }
  }
  await dispatchPointer("pointerup",xStart + stepPx,yMid);
  await p.waitForTimeout(450);

  // 本日支出数字从大到小单调缩小，本周支出数字从小到大单调放大
  for (let i = 1; i < daySizes.length; i++) {
    assert.ok(daySizes[i] < daySizes[i - 1] - 0.5,`本日移出应逐步缩小: ${daySizes.map(v => v.toFixed(1))}`);
    assert.ok(weekSizes[i] > weekSizes[i - 1] + 0.5,`本周移入应逐步放大: ${weekSizes.map(v => v.toFixed(1))}`);
  }
  const restWeek = await sample();
  assert.equal(restWeek[0].colTransform,"","停稳后本日应清空过渡 transform");
  assert.equal(restWeek[1].expTransform,"","停稳后本周应清空过渡 transform");
});

test("从卡片先上滑或斜上滑再缓慢右移到其他卡片时，液态玻璃平滑动画移动不发生瞬移",async t => {
  const p = await openDash(t,390,844,"2026-12-26T14:00:00+08:00");
  await p.waitForTimeout(180);
  const lensX = () => p.locator(".bk-period-lens").evaluate(el => new DOMMatrixReadOnly(el.style.transform).m41);
  const active = () => p.locator(".bk-period-card.is-expanded").getAttribute("data-period");

  // 场景 1：鼠标/手指从本日先垂直上滑 120px，再以每步 6px 缓慢右移 192px 到本年，全程无瞬移
  const dayBox = await p.locator('[data-period="day"]').boundingBox();
  const sx = Math.round(dayBox.x + dayBox.width * 0.45), sy = Math.round(dayBox.y + dayBox.height / 2);
  await p.mouse.move(sx,sy);
  await p.mouse.down();
  await p.waitForTimeout(40);
  const startX = await lensX();
  for (let y = 1; y <= 10; y++) {
    await p.mouse.move(sx,sy - y * 12);
    await p.waitForTimeout(16);
  }
  assert.ok(Math.abs(await lensX() - startX) < 1,"纯上滑阶段透镜保持在原位");
  let prev = await lensX();
  let maxStepJump = 0;
  for (let x = 6; x <= 192; x += 6) {
    await p.mouse.move(sx + x,sy - 120);
    await p.waitForTimeout(16);
    const cur = await lensX();
    maxStepJump = Math.max(maxStepJump,Math.abs(cur - prev));
    prev = cur;
  }
  assert.ok(maxStepJump < 16,`先上滑再慢右移不得发生瞬移: maxStepJump=${maxStepJump.toFixed(1)}px`);
  assert.equal(await active(),"year","缓慢右移到位后应停在本年");
  await p.mouse.up();
  await p.waitForTimeout(450);
  assert.equal(await active(),"year");

  // 切回本日，测场景 2：先沿陡斜角上滑 (dx=+95, dy=-150)，再缓慢右移触发平滑追赶动画，同样不得瞬移
  await p.tap('[data-period="day"]');
  await p.waitForTimeout(500);
  assert.equal(await active(),"day");
  const send = await periodTouch(p,'[data-period="day"]');
  await send("touchStart",0,0);
  await p.waitForTimeout(40);
  const s2Start = await lensX();
  for (let i = 1; i <= 5; i++) {
    await send("touchMove",i * 19,-i * 30);
    await p.waitForTimeout(18);
  }
  // 转入水平慢移，触发平滑追赶而非单帧跳 95px
  await send("touchMove",103,-150);
  await p.waitForTimeout(20);
  const immediateX = await lensX();
  assert.ok(immediateX - s2Start < 45,`斜上滑转横移首帧应平滑起步而非瞬移: jump=${(immediateX - s2Start).toFixed(1)}px`);
  await p.waitForTimeout(320);
  const caughtUpX = await lensX();
  assert.ok(caughtUpX - s2Start > 80,`平滑追赶动画应连续抵达目标位: moved=${(caughtUpX - s2Start).toFixed(1)}px`);
  assert.equal(await active(),"week");
  await send("touchEnd");
  await p.waitForTimeout(400);
  assert.equal(await active(),"week");
});
