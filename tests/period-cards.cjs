// Run offline with Node 22+, Playwright and Chromium: node --test tests/period-cards.cjs
const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {chromium} = require("playwright");

let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH}); });
after(async () => browser?.close());

async function openDash(t,width = 390,height = 844,fixedIso = "2026-12-26T10:30:00+08:00", ticking = false, mobile = false, timezoneId = "Asia/Shanghai") {
  const page = await browser.newPage({
    viewport:{width,height}, hasTouch:true, isMobile:true, timezoneId, reducedMotion:"no-preference"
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
      // Tapping the already expanded day now opens its bills.
      if (id !== "day") await p.tap('.bk-period-card[data-period="' + id + '"]');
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
  // CDP 往返和固定延时可能跨过多帧。在页面内采样，逐帧检查原来的 45px 上限。
  await p.evaluate(start => {
    const lens = document.querySelector(".bk-period-lens");
    const samples = window.lensSamples = [start];
    const sample = () => {
      samples.push(new DOMMatrixReadOnly(lens.style.transform).m41);
      window.lensFrame = requestAnimationFrame(sample);
    };
    sample();
  },s2Start);
  await send("touchMove",103,-150);
  await p.waitForTimeout(320);
  const samples = await p.evaluate(() => {
    cancelAnimationFrame(window.lensFrame);
    return window.lensSamples;
  });
  const largest = Math.max(...samples.slice(1).map((x,i) => Math.abs(x - samples[i])));
  assert.ok(largest < 45,`斜上滑转横移各帧都应平滑移动: jump=${largest.toFixed(1)}px`);
  const caughtUpX = samples.at(-1);
  assert.ok(caughtUpX - s2Start > 80,`平滑追赶动画应连续抵达目标位: moved=${(caughtUpX - s2Start).toFixed(1)}px`);
  assert.equal(await active(),"week");
  await send("touchEnd");
  await p.waitForTimeout(400);
  assert.equal(await active(),"week");
});

const cardFor = id => '.bk-period-card[data-period="' + id + '"]';
const billBack = "#bills-page [data-book-back]";
const prevPeriod = '[data-month-step="-1"]', nextPeriod = '[data-month-step="1"]';
async function expandCard(p,id) {
  await p.tap(cardFor(id));
  await p.waitForTimeout(480);
  assert.equal(await p.isVisible("#dashboard"),true);
  assert.equal(await p.getAttribute(cardFor(id),"aria-selected"),"true");
}

for (const mobile of [false,true]) test((mobile ? "Android 资源" : "网页") + " 周期账单与首页金额一致，折叠只展开，返回保留选中，支持跨年切换",async t => {
  const p = await openDash(t,320,720,"2026-12-31T14:00:00+08:00",false,mobile);
  for (const [id,title] of [["day","日"],["week","周"],["year","年"],["month","月"]]) {
    if (id === "week" || id === "year") await expandCard(p,id);
    const expected = await p.evaluate(id => {
      if (id === "month") return Array.from(document.querySelectorAll("#book-summary strong"),e => e.textContent);
      const {expense,income,balance} = bookkeeping.computePeriodStats().find(x => x.id === id);
      return [expense,income,balance].map(v => (v < 0 ? "−" : "") + "¥" +
        (Math.abs(v)/100).toLocaleString("zh-CN",{minimumFractionDigits:2}));
    },id);
    await p.tap(id === "month" ? "#book-banner" : cardFor(id));
    assert.equal(await p.innerText("#bill-heading"),title+"账单");
    assert.deepEqual(await p.locator("#bill-summary strong").allTextContents(),expected);
    await p.tap('[data-filter-kind="income"]');
    assert.match(await p.innerText("#bill-days"),/货币基金收益到账/);
    assert.deepEqual(await p.locator("#bill-summary strong").allTextContents(),expected);
    if (id === "week") {
      assert.equal(await p.innerText("#bill-month-label"),"2026 年 第 53 周");
      assert.equal(await p.innerText("#bill-week-dates"),"2026年12月28日 – 2027年1月3日");
      await p.tap("#bill-import-open");
      await p.tap("#bi-back");
      await p.tap("#bills-page [data-open-dca-plans]:visible");
      await p.tap("#dca-plans-back");
      assert.equal(await p.innerText("#bill-heading"),"周账单");
    }
    const before = await p.innerText("#bill-month-label");
    await p.tap(nextPeriod);
    assert.equal(await p.innerText("#bill-month-label"),{
      day:"2027年1月1日",week:"2027 年 第 1 周",month:"2027 年 1 月",year:"2027 年"
    }[id]);
    assert.ok(await p.isVisible("#bill-empty"));
    await p.tap(prevPeriod);
    assert.equal(await p.innerText("#bill-month-label"),before);
    if (id === "year") {
      await p.tap("#bill-month");
      assert.equal(await p.isVisible("#bill-wheel-month"),false);
      await p.press("#bill-wheel-year","ArrowUp");
      await p.press("#bill-wheel-year","ArrowUp");
      await p.press("#bill-wheel-year","Enter");
      assert.equal(await p.isVisible("#bill-picker"),false);
      assert.equal(await p.innerText("#bill-month-label"),"2024 年");
      await p.tap("#bills-page .bk-head [data-book-open]");
      assert.match(await p.inputValue("#book-date"),/^2024-01-01T/);
      await p.evaluate(() => bookkeeping.back());
    }
    if (mobile) await p.evaluate(() => bookkeeping.back());
    else await p.tap(billBack);
    assert.equal(await p.isVisible("#dashboard"),true);
    assert.equal(await p.getAttribute(".bk-period-card.is-expanded","data-period"),id === "month" ? "year" : id);
  }
});

test("周期账单按本地记账时间处理闰日、夏令时和周日末毫秒",async t => {
  const p = await openDash(t,390,844,"2024-02-29T12:00:00-05:00",false,false,"America/New_York");
  await p.evaluate(() => {
    const sample = record().cashbook.entries.find(row => row.id === demoBillId(13));
    record().cashbook.entries = [
      "02-28T23:59:59.999","02-29T00:00:00","02-29T23:59:59.999","03-01T00:00:00",
      "03-03T23:59:59.999","03-04T00:00:00","03-10T00:00:00","03-10T23:59:59.999","03-11T00:00:00"
    ].map((time,i) => ({...sample,id:demoBillId(500+i),amount:100*(i+1),at:+new Date("2024-"+time)}));
    bookkeeping.renderSummary();
  });
  const expense = () => p.innerText("#bill-summary strong");
  await p.tap(cardFor("day"));
  assert.equal(await expense(),"¥5.00");
  await p.tap(nextPeriod);
  assert.equal(await expense(),"¥4.00");
  await p.tap(prevPeriod);
  assert.equal(await p.innerText("#bill-month-label"),"2024年2月29日");
  await p.tap("#bill-month");
  await p.tap("#bill-cal-next");
  await p.tap('#bill-cal-grid [data-cal-day="10"]');
  assert.equal(await expense(),"¥15.00");
  await p.tap(nextPeriod);
  assert.equal(await expense(),"¥9.00");
  await p.tap(billBack);
  await expandCard(p,"week");
  await p.tap(cardFor("week"));
  assert.equal(await expense(),"¥15.00");
  await p.tap("#bill-month");
  await p.tap("#bill-cal-next");
  await p.tap('#bill-cal-grid [data-cal-day="4"] span:last-child');
  assert.equal(await p.innerText("#bill-week-dates"),"3月4日 – 3月10日");
  assert.equal(await expense(),"¥21.00");
  await p.tap(billBack);
  await p.tap("#book-banner");
  assert.equal(await expense(),"¥6.00");
  await p.tap(nextPeriod);
  assert.equal(await expense(),"¥39.00");
});

test("周期账单长按、滑回原位和动画中点按均不跳转，停稳后可用键盘进入",async t => {
  const p = await openDash(t);
  for (const target of [cardFor("day"),"#book-banner"]) {
    const b = await p.locator(target).boundingBox();
    const x = b.x + b.width/2, y = b.y + b.height/2;
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.waitForTimeout(520);
    await p.mouse.up();
    assert.ok(await p.isVisible("#dashboard"));
    await p.mouse.down();
    await p.mouse.move(x+35,y,{steps:5});
    await p.mouse.move(x,y,{steps:5});
    await p.mouse.up();
    await p.waitForTimeout(480);
    assert.ok(await p.isVisible("#dashboard"));
  }
  await p.press(cardFor("week"),"Enter");
  await p.press(cardFor("week"),"Enter");
  await p.waitForTimeout(480);
  assert.ok(await p.isVisible("#dashboard"));
  await p.press(cardFor("week"),"Enter");
  assert.equal(await p.innerText("#bill-heading"),"周账单");
});

test("周期账单跨日改期、删除后同步更新收支、余额和关联动账",async t => {
  const p = await openDash(t,360,740,"2026-12-31T14:00:00+08:00");
  const snapshot = () => p.evaluate(() => {
    const rec = record();
    const moves = rec.movements.filter(m => m.bookId === demoBillId(23));
    return [rec.amounts.cash,moves.length,moves[0]?.itemAfter - moves[0]?.itemBefore || 0,
      bookkeeping.computePeriodStats().find(s => s.id === "day").income];
  });
  const [cash,count,delta,dayIncome] = await snapshot();
  assert.deepEqual([count,delta,dayIncome],[1,1860,1860]);
  await p.tap(cardFor("day"));
  const bill = p.locator("#bill-days [data-bill]").filter({hasText:"货币基金收益到账"});
  await bill.tap();
  await p.fill("#book-amount","20");
  await p.evaluate(() => {el("book-date").value="2026-12-30T08:00";});
  await p.tap("#book-form .primary");
  assert.equal(await p.innerText("#bill-month-label"),"2026年12月30日");
  assert.deepEqual(await snapshot(),[cash+140,1,2000,0]);
  await bill.tap();
  await p.tap("#book-delete");
  await p.tap("#book-options [data-confirm]");
  assert.equal(await bill.count(),0);
  await p.tap(billBack);
  await p.reload();
  assert.deepEqual(await snapshot(),[cash-1860,0,0,0]);
});

for (const [width,mobile] of [[320,false],[360,true],[810,false]]) test(width+"px 周历下拉不推移账单，整周可选，月首月尾跨年补灰",async t => {
  const p = await openDash(t,width,740,"2026-12-31T13:00:00+08:00",false,mobile);
  await expandCard(p,"week");
  await p.tap(cardFor("week"));
  await p.waitForTimeout(320);
  const cover = p.locator("#bill-cover");
  const before = await cover.boundingBox();
  await p.tap("#bill-month");
  await p.waitForTimeout(260);
  assert.deepEqual(await cover.boundingBox(),before);
  const panel = await p.locator("#bill-picker").boundingBox();
  assert.ok(panel.y < before.y && panel.x >= 0 && panel.x + panel.width <= width);
  const row = p.locator(".bill-week.selected");
  assert.deepEqual(await row.locator("span").allTextContents(),["53","28","29","30","31","1","2","3"]);
  assert.deepEqual(await row.locator(".outside-month").allTextContents(),["1","2","3"]);
  await checkCalendarMark(row,true,false,"18px");
  await checkCalendarMark(row.locator(".today"),false,true,"50%");
  assert.equal(await row.locator(".today").innerText(),"31");
  assert.ok(await row.evaluate(r => getComputedStyle(r.lastChild).color !== getComputedStyle(r.children[1]).color));
  await p.tap("#bill-cal-next");
  assert.equal(await p.innerText("#bill-cal-month-label"),"2027年1月");
  assert.deepEqual(await row.locator(".outside-month").allTextContents(),["28","29","30","31"]);
  await checkCalendarMark(row.locator(".outside-month.today"),false,true,"50%");
  assert.equal(await row.locator(".outside-month.today").innerText(),"31");
  await p.tap(".bill-week.selected .outside-month");
  assert.equal(await p.innerText("#bill-month-label"),"2026 年 第 53 周");
  assert.equal(await p.isVisible("#bill-picker"),false);
  await p.tap("#bill-month");
  await p.tap("#bill-cal-next");
  await p.tap('.bill-week[data-cal-day="4"] .week-number');
  assert.equal(await p.innerText("#bill-month-label"),"2027 年 第 1 周");
  assert.equal(await p.innerText("#bill-week-dates"),"1月4日 – 1月10日");
  await p.tap("#bill-month");
  assert.ok(await p.evaluate(() => closeLedgerSettings()));
  assert.ok(await p.isVisible("#bills-page"));
  assert.equal(await p.getAttribute("#bill-month","aria-expanded"),"false");
});

test("年月双滚轮循环、快速确认、外点与返回取消，日历内可跳至闰年",async t => {
  const p = await openDash(t,360,740,"2026-12-31T13:00:00+08:00");
  const button = "#bill-month", label = "#bill-month-label";
  await p.tap("#book-banner");
  await p.tap(button);
  await p.waitForTimeout(260);
  const month = await p.locator("#bill-wheel-month").boundingBox();
  await p.touchscreen.tap(month.x+month.width/2,month.y+month.height/2+36);
  await p.tap("#bill-picker-done");
  assert.equal(await p.innerText(label),"2026 年 1 月");
  await p.tap(button);
  await p.press("#bill-wheel-year","ArrowDown");
  await p.press("#bill-wheel-month","ArrowUp");
  assert.equal(await p.innerText("#bill-cal-month-label"),"2027年12月");
  await p.keyboard.press("Escape");
  assert.equal(await p.innerText(label),"2026 年 1 月");
  await p.tap(button);
  assert.equal(await p.innerText("#bill-cal-month-label"),"2026年1月");
  await p.press("#bill-wheel-year","PageUp");
  await p.tap("#bills-page .bk-head [data-book-open]");
  assert.ok(await p.isVisible("#bills-page"));
  assert.equal(await p.isVisible("#bill-picker"),false);
  assert.equal(await p.innerText(label),"2026 年 1 月");
  await p.tap(billBack);
  await p.tap(cardFor("day"));
  await p.tap(button);
  await p.tap("#bill-cal-month-btn");
  for (let i=0;i<2;i++) {
    await p.press("#bill-wheel-year","ArrowUp");
    await p.press("#bill-wheel-month","ArrowDown");
  }
  await p.tap("#bill-picker-done");
  assert.equal(await p.innerText("#bill-cal-month-label"),"2024年2月");
  await p.tap('#bill-cal-grid [data-cal-day="29"]');
  assert.equal(await p.innerText(label),"2024年2月29日");
  await p.tap(nextPeriod);
  assert.equal(await p.innerText(label),"2024年3月1日");
});

test("年份滚轮甩动时取消不串值，重新打开后触摸滚动可提交",async t => {
  const p = await openDash(t,360,740,"2026-12-31T13:00:00+08:00",false,true);
  await expandCard(p,"year");
  await p.tap(cardFor("year"));
  for (const cancel of [true,false]) {
    await p.tap("#bill-month");
    await p.waitForTimeout(270);
    assert.equal(await p.getAttribute("#bill-wheel-year","aria-valuenow"),"2026");
    const send = await periodTouch(p,"#bill-wheel-year");
    await send("touchStart",0,-50);
    for (const y of [-20,10,40,65]) await send("touchMove",0,y);
    await send("touchEnd");
    if (cancel) await p.evaluate(() => closeLedgerSettings());
    else await p.tap("#bill-picker-done");
    assert.equal(await p.isVisible("#bill-picker"),false);
    const value = await p.innerText("#bill-month-label");
    if (cancel) assert.equal(value,"2026 年");
    else assert.ok(parseInt(value,10)<2026);
    await p.waitForTimeout(400);
    assert.equal(await p.innerText("#bill-month-label"),value);
  }
});

async function checkCalendarMark(cell,selected,today,radius) {
  const state = await cell.evaluate(node => {
    const style = getComputedStyle(node), ring = getComputedStyle(node,"::after");
    return {
      fill:style.backgroundImage.includes("gradient"),
      current:node.getAttribute("aria-current"),
      radius:style.borderRadius,
      ring:ring.borderTopStyle === "solid" && ring.borderTopWidth === "2px" &&
        ring.borderColor === "rgb(38, 115, 82)" && ring.borderRadius === style.borderRadius
    };
  });
  assert.deepEqual(state,{fill:today,current:today?"date":null,radius,ring:selected});
}

for (const mobile of [false,true]) test((mobile?"Android 资源":"网页")+" 记账与日账单日历分别显示今天的底色和选中日的绿圈",async t => {
  const p = await openDash(t,360,760,"2026-12-31T14:00:00+08:00",false,mobile);
  await p.tap(cardFor("day"));
  await p.tap("#bill-month");
  const day = p.locator("#bill-cal-grid");
  await checkCalendarMark(day.locator(".selected"),true,true,"50%");
  await p.tap('#bill-cal-grid [data-cal-day="30"]');
  await p.tap("#bill-month");
  await checkCalendarMark(day.locator(".selected"),true,false,"50%");
  await checkCalendarMark(day.locator(".today"),false,true,"50%");
  await p.tap("#bill-month");
  await p.tap("#bills-page .bk-head [data-book-open]");
  await p.tap("#book-date-pill");
  const entry = p.locator("#dt-cal-grid");
  await checkCalendarMark(entry.locator(".selected"),true,false,"50%");
  await checkCalendarMark(entry.locator(".today"),false,true,"50%");
  await entry.locator(".today").tap();
  await checkCalendarMark(entry.locator(".selected"),true,true,"50%");
  await p.tap("#dt-cal-next");
  assert.equal(await entry.locator(".today,.selected").count(),0);
});

test("零点后打开中的日历更新今天，保留手动选中的历史日",async t => {
  const p = await openDash(t,360,760,"2026-12-21T23:59:30+08:00",true);
  await p.tap(cardFor("day"));
  await p.tap(prevPeriod);
  await p.tap("#bill-month");
  const grid = p.locator("#bill-cal-grid");
  assert.equal(await grid.locator(".today").innerText(),"21");
  await p.clock.fastForward(35000);
  assert.equal(await grid.locator(".today").innerText(),"22");
  assert.equal(await grid.locator(".selected").innerText(),"20");
  await p.tap("#bill-month");
  await p.tap("#bills-page .bk-head [data-book-open]");
  await p.tap("#book-date-pill");
  await p.clock.fastForward(86400000);
  assert.equal(await p.innerText("#dt-cal-grid .today"),"23");
  assert.equal(await p.innerText("#dt-cal-grid .selected"),"20");
});

const demoLine = n => '#bill-days [data-bill-id="bill-' + String(n).padStart(32,"0") + '"]';
async function holdBill(p,selector,action,guideCount) {
  const target = p.locator(selector);
  await target.evaluate(n => n.scrollIntoView({block:"center"}));
  await p.waitForTimeout(350);
  const rect = await target.boundingBox();
  const client = await p.context().newCDPSession(p);
  const touch = (type,x,y) => client.send("Input.dispatchTouchEvent",{type,touchPoints:x ? [{x,y}] : []});
  await touch("touchStart",rect.x+rect.width/2,rect.y+rect.height/2);
  await p.waitForTimeout(810);
  const orb = p.locator('[data-card-action="'+action+'"] .card-menu-orb');
  assert.ok(await orb.isVisible());
  assert.equal(await p.locator(".card-menu-arrow").count(),guideCount);
  assert.equal(await p.locator(".card-menu-action").count(),await target.locator(".bk-expense").count() ? 2 : 1);
  const clone = await p.locator(".card-menu-clone").boundingBox();
  assert.ok(Math.abs(clone.width-rect.width*1.024)<2);
  assert.deepEqual(await p.locator(".card-menu-clone").evaluate(row => {
    const style = getComputedStyle(row), plate = getComputedStyle(row,"::before");
    return [style.backgroundColor,style.borderTopWidth,style.boxShadow,plate.borderRadius,
      plate.opacity,getComputedStyle(row,"::after").content];
  }),["rgba(0, 0, 0, 0)","0px","none","17px","1","none"]);
  const dest = await orb.boundingBox();
  assert.ok(dest.y < rect.y);
  await touch("touchMove",dest.x+dest.width/2,dest.y+dest.height/2);
  await p.waitForTimeout(80);
  await touch("touchEnd");
  await client.detach();
  await p.waitForTimeout(480);
}
for (const mobile of [false,true]) test((mobile ? "Android" : "Web")+" 账单快捷删除、退款分次限额、撤销及跨月关联",async t => {
  const p = await openDash(t,mobile?320:390,780,undefined,false,mobile);
  const data = () => p.evaluate(() => {
    const rec=record(), id=demoBillId(13);
    const refunds=rec.cashbook.entries.filter(r=>r.refundOf===id);
    return [rec.amounts.cash,refunds.map(r=>[r.amount,r.categoryId,r.note]),rec.movements.filter(m=>refunds.some(r=>r.id===m.bookId)).length];
  });
  const [cash] = await data();
  await p.tap(cardFor("day"));
  await holdBill(p,demoLine(13),"refund",2);
  assert.equal(await p.inputValue("#book-note"),"#退款#");
  assert.match(await p.innerText("#refund-preview"),/2026-12-26 10:15/);
  for (const id of ["book-kinds","book-category-row","book-again"]) assert.equal(await p.isVisible("#"+id),false);
  assert.ok(await p.isVisible("#book-accounts"));
  assert.equal(await p.innerText("#book-from-label"),"收款账户");
  assert.ok(await p.evaluate(() => {
    const source = record().cashbook.entries.find(r=>r.id===demoBillId(13));
    return el("book-from").firstChild.textContent === source.account.name.split(" / ").pop();
  }));
  await p.tap("#refund-original");
  assert.equal(await p.locator("#refund-list details[open]").count(),1);
  assert.equal(await p.innerText("#refund-list details[open] summary"),"2026年12月");
  await p.tap("#refund-list summary >> text=2026年11月");
  await p.locator("#refund-list button").filter({hasText:"信用卡消费"}).tap();
  assert.match(await p.innerText("#refund-preview"),/信用卡消费/);
  await p.tap("#refund-original");
  assert.equal(await p.innerText("#refund-list details[open] summary"),"2026年11月");
  await p.locator("#refund-list summary").filter({hasText:"2026年12月"}).tap();
  await p.locator("#refund-list button").filter({hasText:"超市水果"}).tap();
  await p.fill("#book-amount","20.01");
  await p.tap("#book-form .primary");
  assert.deepEqual(await data(),[cash+2001,[[2001,"snacks","#退款#"]],1]);
  await p.reload();
  await p.tap(cardFor("day"));
  assert.equal(await p.innerText(demoLine(13)+" .refunded"),"已退20.01元");
  await holdBill(p,demoLine(13),"refund",0);
  await p.fill("#book-amount","46.50");
  await p.tap("#book-form .primary");
  assert.match(await p.innerText("#toast"),/累计退款不能超过/);
  await p.fill("#book-amount","46.49");
  await p.tap("#book-form .primary");
  assert.equal(await p.locator("#bill-days .refund-tag").count(),2);
  await p.tap(demoLine(13));
  await p.fill("#book-amount","66.49");
  await p.tap("#book-form .primary");
  assert.match(await p.innerText("#toast"),/不能低于累计退款/);
  await p.tap("#book-page [data-book-back]");
  await holdBill(p,"#bill-days .bk-line:has(.refund-tag) >> nth=0","delete",0);
  await p.tap("#book-options [data-confirm]");
  assert.equal(await p.locator("#bill-days .refund-tag").count(),1);
  await holdBill(p,demoLine(13),"delete",0);
  assert.match(await p.innerText("#book-options"),/1 笔关联退款/);
  await p.tap("#book-options [data-confirm]");
  assert.deepEqual(await data(),[cash+6650,[],0]);
  await p.reload();
  assert.deepEqual(await data(),[cash+6650,[],0]);
});

test("借债退款只能抵欠款，退款改单、删除和导入校验不丢失关联",async t => {
  const p = await openDash(t);
  const result = await p.evaluate(() => {
    const find = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    const balance = n => Object.values(record().positions).flat().find(a=>a.id===find(n).account.id).amount;
    const select = n => {
      el("refund-original").click();
      const opt = '[data-expense="'+demoBillId(n)+'"]';
      for (const group of el("refund-list").children) {
        group.open = true;
        group.ontoggle();
      }
      el("refund-list").querySelector(opt).click();
    };
    const submit = value => {
      el("book-amount").value = value;
      el("book-form").requestSubmit();
    };
    const stats = () => bookkeeping.monthly("2026-12");
    const before = stats(), debt = balance(15), cash = record().amounts.cash;
    bookkeeping.editBill(find(24));
    select(16);
    submit("1");
    const error = el("book-error").textContent;
    const untouched = balance(16)===0 && find(24).refundOf===demoBillId(12);
    select(15);
    submit("10");
    const after = stats();
    const payment = [debt,balance(15),record().amounts.cash-cash,after.netBorrow-before.netBorrow,after.income-before.income,
      find(24).categoryId,find(24).refundOf===demoBillId(15),cleanRecord(record()).cashbook.entries.length];
    const rejected = [];
    for (const change of [
      r=>r.refundOf=demoBillId(23),r=>r.refundOf=demoBillId(777),r=>r.refundOf=r.id,
      r=>r.refundOf=demoBillId(12),r=>r.refundOf=demoBillId(16),
      r=>r.amount=3001,r=>r.refundOf="",r=>r.id=demoBillId(15),r=>delete r.refundOf
    ]) {
      const snapshot=copy(record());
      change(snapshot.cashbook.entries.find(r=>r.id===demoBillId(24)));
      try { cleanRecord(snapshot); rejected.push(false); } catch { rejected.push(true); }
    }
    bookkeeping.deleteBill(find(24));
    return {error,untouched,payment,rejected,restored:balance(15)===debt && !find(24)};
  });
  assert.match(result.error,/余额将为正/);
  assert.equal(result.untouched,true);
  assert.deepEqual(result.payment,[-1000,0,-2400,-1000,-1400,"snacks",true,30]);
  assert.deepEqual(result.rejected,Array(9).fill(true));
  assert.equal(result.restored,true);
});

test("还款利息退款跟随整组删除，撤销、重做和重载均能复核",async t => {
  const p = await openDash(t);
  const checks = await p.evaluate(() => {
    const find = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    bookkeeping.editBill(find(24));
    el("refund-original").click();
    el("refund-list").querySelector('[data-expense="'+demoBillId(22)+'"]').click();
    el("book-form").requestSubmit();
    const snapshot = () => [!!find(21),!!find(22),find(24)?.refundOf===demoBillId(22),
      cleanRecord(record()).cashbook.entries.length,record().amounts.cash];
    const states = [snapshot()];
    bookkeeping.deleteBill(find(21));
    states.push(snapshot());
    showPage("assets");
    el("undo-amount").click();
    states.push(snapshot());
    el("redo-amount").click();
    states.push(snapshot());
    return states;
  });
  assert.deepEqual(checks[0].slice(0,4),[true,true,true,30]);
  assert.deepEqual(checks[1],[false,false,false,27,checks[0][4]+500000-2400]);
  assert.deepEqual(checks[2],checks[0]);
  assert.deepEqual(checks[3],checks[1]);
  await p.reload();
  assert.equal(await p.evaluate(()=>record().cashbook.entries.length),27);
});

test("周月年账单与定投明细共用快捷删除，取消不改账，单删退款清除标记",async t => {
  const p = await openDash(t);
  for (const id of ["week","year","month"]) {
    if (id !== "month") {
      await p.tap(cardFor(id));
      await p.waitForTimeout(520);
    }
    await p.tap(id === "month" ? "#book-banner" : cardFor(id));
    await holdBill(p,demoLine(24),"delete",id==="week" ? 1 : 0);
    if (id === "month") {
      await p.tap("#book-options [data-confirm]");
      assert.equal(await p.locator(demoLine(12)+" .refunded").count(),0);
      break;
    }
    await p.tap("#book-options [data-cancel]");
    assert.equal(await p.innerText(demoLine(12)+" .refunded"),"已退24.00元");
    await p.tap(billBack);
  }
  await p.tap("[data-open-dca-plans]:visible");
  await p.locator("#dca-plans-list .dca-plan-card").first().tap();
  const selector = "#dca-plan-bills-list .bk-line >> nth=0";
  const id = await p.getAttribute(selector,"data-bill-id");
  await holdBill(p,selector,"delete",0);
  await p.tap("#book-options [data-confirm]");
  await p.reload();
  assert.equal(await p.evaluate(id=>record().cashbook.entries.some(r=>r.id===id || r.id===demoBillId(24)),id),false);
});

for (const mobile of [false,true]) test((mobile ? "Android" : "Web")+" 普通退款可换资产，负债退款锁定原账户，普通收入禁选负债",async t => {
  const p = await openDash(t,360,780,undefined,false,mobile);
  const result = await p.evaluate(() => {
    const find = n => record().cashbook.entries.find(r => r.id === demoBillId(n));
    const target = find(13).account.id;
    const picker = document.querySelector('#book-accounts [data-pick="from"]');
    const receiver = () => el("book-from").firstChild.textContent;
    const choice = id => el("book-options").querySelector('[data-account="'+id+'"]');
    const hasDebt = () => !!(choice(find(15).account.id) || choice(find(16).account.id));
    const select = n => {
      el("refund-original").click();
      for (const group of el("refund-list").children) {
        group.open = true;
        group.ontoggle();
      }
      el("refund-list").querySelector('[data-expense="'+demoBillId(n)+'"]').click();
    };
    bookkeeping.editBill(find(23));
    picker.click();
    const incomeExcluded = !hasDebt();
    el("book-close").click();
    bookkeeping.back();
    bookkeeping.editBill(find(24));
    const initial = receiver() === find(12).account.name.split(" / ").pop();
    select(15);
    picker.click();
    const locked = picker.disabled && el("book-overlay").hidden &&
      picker.querySelector('[data-bk-icon="arrow"]').hidden && receiver() === find(15).account.name.split(" / ").pop();
    select(12);
    picker.click();
    const unlocked = !picker.disabled && !hasDebt() && !el("book-overlay").hidden;
    choice(target).click();
    el("book-amount").value = "10";
    el("book-form").requestSubmit();
    const row = find(24);
    const moves = record().movements.filter(e=>e.bookId===row.id);
    const restored = cleanRecord(record()).cashbook.entries.find(r=>r.id===row.id);
    bookkeeping.editBill(row);
    const retained = receiver() === find(13).account.name.split(" / ").pop();
    bookkeeping.back();
    return [incomeExcluded,initial,locked,unlocked,retained,restored.account.id===target,
      restored.refundOf===demoBillId(12),moves.length,moves[0].item===target];
  });
  assert.deepEqual(result,[true,true,true,true,true,true,true,1,true]);
  await p.reload();
  assert.ok(await p.evaluate(() => {
    const find = n => record().cashbook.entries.find(r=>r.id===demoBillId(n));
    return find(24).account.id === find(13).account.id && find(24).refundOf === find(12).id;
  }));
});

for (const mobile of [false,true]) test((mobile?"Android 资源":"网页")+" 批量管理按可见范围全选，切换日期或筛选后不保留隐藏项",async t => {
  const p = await openDash(t,mobile?320:390,760,undefined,false,mobile);
  for (const id of ["day","week","year","month"]) {
    if (id === "week" || id === "year") {
      await p.tap(cardFor(id));
      await p.waitForTimeout(550);
    }
    await p.tap(id==="month"?"#book-banner":cardFor(id));
    assert.ok(await p.evaluate(() => {
      const trigger = el("bill-month-label");
      const arrows = [...document.querySelectorAll("[data-month-step]")];
      return getComputedStyle(trigger,"::after").content!== "none" && arrows.length===2 &&
        arrows.every(b=>getComputedStyle(b).backgroundColor==="rgba(0, 0, 0, 0)") &&
        el("bill-import-open").previousElementSibling===el("bill-batch") && document.body.scrollWidth<=innerWidth;
    }));
    await p.tap("#bill-month-label");
    assert.ok(await p.isVisible("#bill-picker"));
    await p.keyboard.press("Escape");
    await p.tap("#bill-batch");
    await p.tap("#bill-batch-all");
    assert.equal(await p.locator("#bill-days .selected").count(),await p.locator("#bill-days .bk-line").count());
    assert.ok(await p.isDisabled("#bill-import-open"));
    await p.tap('[data-filter-kind="expense"]');
    assert.equal(await p.innerText("#bill-batch-count"),"已选 0 笔");
    await p.tap(demoLine(13));
    assert.ok(await p.evaluate(()=>el("bill-batch-all").indeterminate));
    await p.tap('[data-month-step="-1"]');
    assert.equal(await p.innerText("#bill-batch-count"),"已选 0 笔");
    assert.ok(await p.isDisabled("#bill-batch-delete"));
    await p.tap(billBack);
    assert.ok(await p.isVisible("#bills-page"));
    assert.equal(await p.getAttribute("#bill-batch","aria-pressed"),"false");
    await p.tap(billBack);
  }
});

for (const mobile of [false,true]) test((mobile?"Android 资源":"网页")+" 批量退款仅原路全退未退款支出，保留部分退款，取消和保存失败均不写账",async t => {
  const p = await openDash(t,360,790,undefined,false,mobile);
  await p.tap("#book-banner");
  await p.tap("#bill-batch");
  const snapshot = () => p.evaluate(() => {
    const rec = record(), entries = rec.cashbook.entries;
    const refunds = entries.filter(r=>r.refundOf);
    const data = refunds.map(r=>{
      const orig = entries.find(a=>a.id===r.refundOf);
      return [Number(r.refundOf.slice(5)),r.amount,orig.account.id===r.account.id,
        orig.categoryId===r.categoryId,rec.movements.filter(e=>e.bookId===r.id).length,r.note];
    }).sort((a,b)=>a[0]-b[0]);
    return {cash:rec.amounts.cash,data,n:cleanRecord(rec).cashbook.entries.length};
  });
  const initial = await snapshot();
  await p.tap(demoLine(23));
  assert.ok(await p.isDisabled("#bill-batch-refund"));
  for (const i of [13,14,12]) await p.tap(demoLine(i));
  await p.tap("#bill-batch-refund");
  assert.match(await p.innerText("#bill-batch-copy"),/111\.50.*跳过 2 笔/);
  await p.keyboard.press("Escape");
  assert.deepEqual(await snapshot(),initial);
  assert.equal(await p.innerText("#bill-batch-count"),"已选 4 笔");
  await p.tap("#bill-batch-refund");
  await p.evaluate(()=>{
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error("quota"); };
    try { el("bill-batch-confirm").click(); } finally { Storage.prototype.setItem = orig; }
  });
  assert.ok(await p.isVisible("#bill-batch-error"));
  assert.deepEqual(await snapshot(),initial);
  await p.tap("#bill-batch-confirm");
  const expected = {cash:initial.cash+11150,n:initial.n+2,data:[...initial.data,
    [13,6650,true,true,1,"#退款#"],[14,4500,true,true,1,"#退款#"]]};
  assert.deepEqual(await snapshot(),expected);
  await p.reload();
  assert.deepEqual(await snapshot(),expected);
  await p.tap("#book-banner");
  await p.tap("#bill-batch");
  await p.tap(demoLine(13));
  await p.tap("#bill-batch-refund");
  assert.equal(await p.isVisible("#bill-batch-overlay"),false);
  assert.deepEqual(await snapshot(),expected);
});

test("批量管理删除自动合并本息、跨筛选退款及定投，去重并核对动账和余额",async t => {
  const p = await openDash(t);
  await p.tap("#book-banner");
  await p.tap("#bill-batch");
  for (const n of [12,24,22,9]) await p.tap(demoLine(n));
  const read = () => p.evaluate(()=>{
    const r = record(), ids = [12,24,21,22,9].map(n=>demoBillId(n));
    return [r.cashbook.entries.filter(e=>ids.includes(e.id)).length,
      r.movements.filter(m=>ids.includes(m.bookId)).length,r.amounts.cash,r.amounts.liability,
      r.cashbook.plans.find(plan=>plan.note==="沪深300 日定投").doneCount,cleanRecord(r).cashbook.entries.length];
  });
  const before = await read();
  await p.tap("#bill-batch-delete");
  assert.equal(await p.innerText("#bill-batch-title"),"删除 5 笔账单？");
  assert.match(await p.innerText("#bill-batch-copy"),/1 笔关联还款本息.*定投/);
  await p.tap("#bill-batch-dismiss");
  assert.deepEqual(await read(),before);
  await p.tap("#bill-batch-delete");
  await p.tap("#bill-batch-confirm");
  const expected = [0,0,before[2]+610400,before[3]-350000,1,before[5]-5];
  assert.deepEqual(await read(),expected);
  assert.match(await p.textContent("#bill-batch-copy"),/7天内可在［设置］-［回收站］中找回。/);
  await p.reload();
  assert.deepEqual(await read(),expected);
  assert.deepEqual(await p.evaluate(() => {
    const count = record().recycleBin.length;
    const groups = [];
    for (const n of [9,12,22]) {
      const g = record().recycleBin.find(group => group.rows.some(r=>r.id===demoBillId(n)));
      groups.push([g.rows.length,g.events.length]);
      recycleBin.restore(g);
    }
    return [count - record().recycleBin.length,groups];
  }),[3,[[1,2],[2,2],[2,3]]]);
  assert.deepEqual(await read(),before);
});

test("批量管理中负债退款不能变正，取消勾选后可重试，跨日期删除原支出连带退款",async t => {
  const p = await openDash(t);
  await p.tap(cardFor("year"));
  await p.waitForTimeout(550);
  await p.tap(cardFor("year"));
  await p.tap("#bill-batch");
  for (const i of [16,11]) await p.tap(demoLine(i));
  const read = () => p.evaluate(()=>JSON.stringify(record()));
  const before = await read();
  await p.tap("#bill-batch-refund");
  await p.tap("#bill-batch-confirm");
  assert.ok(await p.isVisible("#bill-batch-error"));
  assert.equal(await read(),before);
  await p.tap("#bill-batch-dismiss");
  await p.tap(demoLine(16));
  await p.tap("#bill-batch-refund");
  await p.tap("#bill-batch-confirm");
  assert.equal(await p.innerText(demoLine(11)+" .refunded"),"已退320.00元");
  await p.tap(billBack);
  await p.tap(cardFor("day"));
  await p.waitForTimeout(550);
  await p.tap(cardFor("day"));
  await p.tap('[data-month-step="-1"]');
  await p.tap('[data-month-step="-1"]');
  await p.tap("#bill-batch");
  await p.tap(demoLine(11));
  await p.tap("#bill-batch-delete");
  assert.match(await p.innerText("#bill-batch-copy"),/1 笔关联退款/);
  await p.tap("#bill-batch-confirm");
  assert.ok(await p.evaluate(()=>!record().cashbook.entries.some(r=>r.id===demoBillId(11)||r.refundOf===demoBillId(11))));
});

test("批量管理长按不打开快捷菜单，负债原路全退后可重载并删除退款",async t => {
  const p = await openDash(t,390,800);
  await p.tap(cardFor("year"));
  await p.waitForTimeout(550);
  await p.tap(cardFor("year"));
  await p.tap("#bill-batch");
  await p.locator(demoLine(20)).click({delay:550});
  assert.equal(await p.locator(".card-menu-action").count(),0);
  assert.equal(await p.innerText("#bill-batch-count"),"已选 1 笔");
  await p.tap("#bill-batch-delete");
  await p.tap("#bill-batch-confirm");
  await p.tap("#bill-batch");
  await p.tap(demoLine(16));
  await p.tap("#bill-batch-refund");
  await p.tap("#bill-batch-confirm");
  const status = () => p.evaluate(() => {
    const r = record(), card = r.cashbook.entries.find(e=>e.id===demoBillId(16)).account;
    const refunds = r.cashbook.entries.filter(e=>e.refundOf===demoBillId(16));
    return [Object.values(r.positions).flat().find(a=>a.id===card.id).amount,
      refunds.map(e=>[e.amount,e.account.id===card.id,e.account.isLiability])];
  });
  assert.deepEqual(await status(),[0,[[80000,true,true]]]);
  await p.reload();
  assert.deepEqual(await status(),[0,[[80000,true,true]]]);
  await p.tap("#book-banner");
  await p.tap("#bill-batch");
  await p.locator("#bill-days .bk-line").filter({hasText:"+¥800.00"}).filter({hasText:"#退款#"}).tap();
  await p.tap("#bill-batch-delete");
  await p.tap("#bill-batch-confirm");
  assert.deepEqual(await status(),[-80000,[]]);
});

async function openCashBatch(p) {
  await p.evaluate(() => { showPage("assets"); openAssetDetails("cash"); });
  await p.tap("#detail-batch");
}

test("排序引导只在前两次出现，交换不修改账户，减少动态效果时保留箭头但不移动", async t => {
  const p = await openDash(t);
  const snapshot = () => p.evaluate(() => JSON.stringify(record()));
  const before = await snapshot();
  await openCashBatch(p);
  assert.equal(await p.locator(".position-swap-cue").count(),2);
  const guide = await p.evaluate(() => {
    const [a,b,c] = el("detail-items").children;
    const veil = document.querySelector(".position-swap-backdrop");
    const cues = [...document.querySelectorAll(".position-swap-cue")];
    for (const node of [a,b,veil,...cues]) {
      const [animation] = node.getAnimations();
      animation.pause();
      animation.currentTime = 1100;
    }
    const style = getComputedStyle(veil);
    const z = node => Number(getComputedStyle(node).zIndex) || 0;
    return {
      swapped:a.getBoundingClientRect().top > b.getBoundingClientRect().top,
      isolated:[a,b].every(row => z(row)>z(veil)) && z(c)<z(veil),
      blurred:style.backdropFilter.includes("blur(") && style.opacity === "1",
      arrows:cues.map(cue => [cue.style.getPropertyValue("--angle"),z(cue)>z(a),
        !!cue.querySelector(".card-menu-arrow-glass"),!!cue.querySelector(".card-menu-arrow-stroke")])
    };
  });
  assert.deepEqual(guide,{swapped:true,isolated:true,blurred:true,arrows:[
    ["90.00deg",true,true,true],["-90.00deg",true,true,true]
  ]});
  assert.equal(await snapshot(),before);
  await p.tap("#batch-cancel");
  assert.equal(await p.locator(".position-swap-cue,.position-swap-backdrop,.swap-focus").count(),0);
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.tap("#detail-batch");
  assert.equal(await p.locator(".position-swap-cue").count(),2);
  assert.equal(await p.locator(".position-card").first().evaluate(row => row.getAnimations().length),0);
  await p.waitForSelector(".position-swap-cue",{state:"detached"});
  assert.equal(await p.locator(".position-swap-backdrop,.swap-focus").count(),0);
  assert.equal(await snapshot(),before);
  await p.reload();
  await openCashBatch(p);
  assert.equal(await p.locator(".position-swap-cue,.position-swap-backdrop,.swap-focus").count(),0);
});

test("Android 排序引导自动结束后清除模糊、恢复两卡位置，滚动可立即中断", async t => {
  const p = await openDash(t,320,710,undefined,false,true);
  await openCashBatch(p);
  const rows = p.locator("#detail-items .position-card");
  const original = await rows.evaluateAll(nodes => nodes.map(n => [n.dataset.position,n.offsetTop]));
  await p.waitForSelector(".position-swap-backdrop");
  assert.equal(await p.locator(".swap-focus").count(),2);
  await p.waitForSelector(".position-swap-backdrop",{state:"detached"});
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => [n.dataset.position,n.offsetTop])),original);
  assert.ok(await rows.evaluateAll(nodes => nodes.every(n => getComputedStyle(n).transform === "none")));
  await p.tap("#batch-cancel");
  await p.tap("#detail-batch");
  await p.waitForSelector(".position-swap-backdrop");
  await p.evaluate(() => scrollBy(0,56));
  await p.waitForSelector(".position-swap-backdrop",{state:"detached",timeout:1000});
  assert.equal(await p.locator(".swap-focus,.position-swap-cue").count(),0);
  assert.equal(await p.getAttribute("#detail-batch","aria-pressed"),"true");
});

for (const mobile of [false,true]) test((mobile ? "Android" : "Web")+" 账户排序保留勾选和金额草稿，取消不写入，记账同步且常用顺序独立", async t => {
  const p = await openDash(t,mobile ? 320 : 810,800,undefined,false,mobile);
  const before = await p.evaluate(() => {
    const next = copy(state), rec = next[next.mode];
    const [a,b] = rec.positions.cash;
    rec.cashbook.pins = [a.id,b.id];
    save(next,true);
    return record();
  });
  const ids = before.positions.cash.map(item => item.id);
  await openCashBatch(p);
  await p.locator(".batch-choice input").first().check();
  await p.evaluate(() => {
    recordAmountEdit();
    positionsDraft = copy(record().positions);
    positionsDraft.cash[0].amount -= 100;
  });
  const client = await p.context().newCDPSession(p);
  async function drag(end) {
    const points = await p.locator(".position-grip").evaluateAll(rows => rows.map(r => {
      const box = r.getBoundingClientRect();
      return {x:box.left+box.width/2,y:box.top+box.height/2};
    }));
    const touch = (type,point) => client.send("Input.dispatchTouchEvent",{type,touchPoints:point ? [point] : []});
    await touch("touchStart",points[0]);
    await touch("touchMove",points[2]);
    await p.waitForSelector(".position-card.lifted");
    await touch(end);
    await p.waitForTimeout(230);
  }
  await drag("touchCancel");
  assert.deepEqual(await p.evaluate(() => record()),before);
  await drag("touchEnd");
  await client.detach();
  const expected = structuredClone(before);
  const rows = expected.positions.cash;
  rows.splice(2,0,rows.shift());
  const order = rows.map(item => item.id);
  assert.deepEqual(await p.evaluate(() => record()),expected);
  assert.ok(await p.locator(".batch-choice input").nth(2).isChecked());
  assert.equal(await p.evaluate(() => positionsDraft.cash[2].amount),rows[2].amount-100);
  await p.tap("#batch-cancel");
  await p.tap("#detail-undo");
  assert.deepEqual(await p.evaluate(() => draftPositions().cash),rows);
  await p.tap("#detail-redo");
  assert.equal(await p.evaluate(() => draftPositions().cash[2].amount),rows[2].amount-100);
  await p.reload();
  assert.deepEqual(await p.evaluate(() => record().positions.cash),rows);
  await p.tap("#book-banner");
  await p.tap("#bills-page .bk-head [data-book-open]");
  await p.tap('#book-accounts [data-pick="from"]');
  const pick = await p.locator("#book-options [data-account]").evaluateAll(buttons => buttons.map(b => b.dataset.account));
  assert.deepEqual(pick.filter(id => ids.includes(id)),[...ids.slice(0,2),...order]);
});

test("账户排序保存失败时恢复原顺序，方向键可重试", async t => {
  const p = await openDash(t);
  await openCashBatch(p);
  const before = await p.evaluate(() => {
    Storage.prototype.setItem = () => { throw Error("quota"); };
    return record().positions.cash.map(item => item.id);
  });
  const order = () => p.locator("#detail-items .position-card").evaluateAll(rows => rows.map(row => row.dataset.position));
  const grip = p.locator(".position-grip").nth(1);
  await grip.press("ArrowUp");
  assert.deepEqual(await order(),before);
  assert.deepEqual(await p.evaluate(() => record().positions.cash.map(item => item.id)),before);
  await p.reload();
  await openCashBatch(p);
  await grip.press("ArrowUp");
  assert.deepEqual(await order(),[before[1],before[0],...before.slice(2)]);
});

test("统一动账的年月选择、切月、快捷操作、余额联动和返回路径",async t => {
  const p = await openDash(t,360,790);
  await p.tap('[data-page="assets"]');
  await p.tap("#open-all-history");
  assert.equal(await p.innerText("#bill-heading"),"动账记录");
  assert.equal(await p.locator(demoLine(25)).count(),1);
  const total = await p.innerText("#bill-summary");
  await p.tap("#bill-month");
  assert.ok(await p.isVisible("#bill-wheels"));
  await p.keyboard.press("Escape");
  await p.tap("#bill-batch");
  await p.tap("#bill-batch-all");
  await p.tap('[data-month-step="-1"]');
  assert.equal(await p.innerText("#bill-batch-count"),"已选 0 笔");
  assert.notEqual(await p.innerText("#bill-summary"),total);
  assert.equal(await p.locator(demoLine(25)).count(),0);
  await p.tap(billBack);
  await p.tap('[data-month-step="1"]');
  await p.tap('[data-filter-kind="adjustment"]');
  const manual = "#bill-days [data-movement]:has(.bk-income)";
  await holdBill(p,manual,"delete",1);
  assert.ok(await p.isVisible("#movement-overlay"));
  await p.tap("#movement-submit");
  assert.equal(await p.locator(manual).count(),0);
  assert.equal(await p.innerText("#bill-summary"),total);
  await p.tap('[data-filter-kind=""]');
  const before = await p.evaluate(()=>record().amounts.cash);
  await holdBill(p,demoLine(13),"delete",0);
  await p.tap("#book-options [data-confirm]");
  assert.equal(await p.locator(demoLine(13)).count(),0);
  assert.equal(await p.evaluate(()=>record().amounts.cash),before+6650);
  await p.tap(billBack);
  assert.ok(await p.isVisible("#asset-page"));
  await p.tap('[data-page="dashboard"]');
  await p.tap("#book-banner");
  assert.equal(await p.innerText("#bill-heading"),"月账单");
  assert.equal(await p.locator(demoLine(13)).count(),0);
  assert.equal(await p.locator("#bill-filters button:visible").count(),4);
});

test("动账无分类小标题、墨绿汇总及月份浮窗全部时间按月折叠视图",async t => {
  const p = await openDash(t,360,790);
  // 1. 月账单月份浮窗不显示“全部”按钮
  await p.tap("#book-banner");
  await p.tap("#bill-month");
  assert.equal(await p.isVisible("#bill-picker-all"),false);
  await p.keyboard.press("Escape");
  await p.tap(billBack);

  // 2. 全部分类动账：无 #history-scope，汇总数字墨绿色，切“全部”后按月折叠并显示结余/支出/收入
  await p.tap('[data-page="assets"]');
  await p.tap("#open-all-history");
  assert.equal(await p.locator("#history-scope").count(),0);
  assert.equal(await p.locator("#bill-summary .bk-income, #bill-summary .bk-expense").count(),0);
  await p.tap("#bill-month");
  assert.equal(await p.isVisible("#bill-picker-all"),true);
  await p.tap("#bill-picker-all");
  assert.equal(await p.innerText("#bill-month-label"),"全部");
  assert.equal(await p.locator('[data-month-step="-1"]').isDisabled(),true);
  assert.equal(await p.locator('[data-month-step="1"]').isDisabled(),true);
  const allGroups = p.locator(".bk-month-group");
  assert.ok(await allGroups.count() >= 2);
  // 默认全部折叠
  assert.equal(await p.locator(".bk-month-banner[aria-expanded='true']").count(),0);
  assert.equal(await p.locator("#bill-days .bk-line").count(),0);
  const firstBannerText = await allGroups.first().locator(".bk-month-banner").innerText();
  assert.equal(await allGroups.first().locator(".bk-month-ym strong").innerText(),"7月");
  assert.equal(await allGroups.first().locator(".bk-month-ym small").innerText(),"2026");
  assert.match(firstBannerText,/结余/);
  assert.match(firstBannerText,/支出/);
  assert.match(firstBannerText,/收入/);
  const netColor = await allGroups.first().locator(".bk-month-net strong").evaluate(el => getComputedStyle(el).color);
  assert.equal(netColor,"rgb(17, 60, 48)");
  const flowColors = await allGroups.first().evaluate(group => ({
    out:getComputedStyle(group.querySelector(".bk-flow-out")).color,
    in:getComputedStyle(group.querySelector(".bk-flow-in")).color
  }));
  assert.equal(flowColors.out,"rgb(169, 66, 47)");
  assert.equal(flowColors.in,"rgb(38, 115, 82)");

  // 展开与收起，以及批量全选只作用于已展开月份
  await allGroups.first().locator(".bk-month-banner").tap();
  assert.equal(await allGroups.first().locator(".bk-month-banner").getAttribute("aria-expanded"),"true");
  const openLines = await p.locator("#bill-days .bk-line").count();
  assert.ok(openLines > 0);
  await p.tap("#bill-batch");
  await p.tap("#bill-batch-all");
  assert.equal(await p.innerText("#bill-batch-count"),"已选 " + openLines + " 笔");
  // 收起该月时自动清除该月已选条目
  await allGroups.first().locator(".bk-month-banner").tap();
  assert.equal(await p.innerText("#bill-batch-count"),"已选 0 笔");
  assert.equal(await p.locator("#bill-batch-all").isDisabled(),true);
  await p.tap("#bill-batch-cancel");

  // 切回单月：支持点“完成”以及再次点“全部”
  await p.tap("#bill-month");
  assert.equal(await p.locator("#bill-picker-all").getAttribute("aria-pressed"),"true");
  await p.tap("#bill-picker-all");
  assert.notEqual(await p.innerText("#bill-month-label"),"全部");
  assert.equal(await p.locator('[data-month-step="-1"]').isDisabled(),false);
  await p.tap("#bill-month");
  assert.equal(await p.locator("#bill-picker-all").getAttribute("aria-pressed"),"false");
  await p.tap("#bill-picker-all");
  assert.equal(await p.innerText("#bill-month-label"),"全部");
  await p.tap("#bill-month");
  await p.tap("#bill-picker-done");
  assert.notEqual(await p.innerText("#bill-month-label"),"全部");
  assert.equal(await p.locator('[data-month-step="-1"]').isDisabled(),false);
  await p.tap(billBack);

  // 3. 分类动账：无 #history-scope，顶部大字为净流入且全部墨绿色，按月折叠统一显示净流入（净流出为负）及红绿流出/流入标签
  await p.evaluate(() => openMovementHistory("cash",null,null));
  assert.equal(await p.locator("#history-scope").count(),0);
  const summaryMeta = await p.locator("#bill-summary > span").evaluateAll(nodes => nodes.map(n => ({
    label:n.childNodes[0].textContent,
    color:getComputedStyle(n.querySelector("strong")).color
  })));
  assert.deepEqual(summaryMeta.map(x => x.label),["净流入","流入","流出"]);
  assert.ok(summaryMeta.every(x => x.color === "rgb(17, 60, 48)"));
  await p.tap("#bill-month");
  await p.tap("#bill-picker-all");
  const scopedGroups = p.locator(".bk-month-group");
  assert.ok(await scopedGroups.count() >= 2);
  const scopedBannerLabels = await p.locator(".bk-month-net small").allTextContents();
  assert.ok(scopedBannerLabels.every(label => label === "净流入"));
  const scopedBannerText = await scopedGroups.first().locator(".bk-month-banner").innerText();
  assert.match(scopedBannerText,/流出/);
  assert.match(scopedBannerText,/流入/);
  // 校验各月流出/流入合计与顶部全部时间汇总一致
  const sumCheck = await p.evaluate(() => {
    const parse = text => Math.round(Number(text.replace(/[^0-9.]/g,"")) * 100);
    const parseSigned = text => (text.includes("−") || text.includes("-") ? -1 : 1) * parse(text);
    const topNodes = [...el("bill-summary").querySelectorAll("strong")];
    const topNet = parseSigned(topNodes[0].textContent);
    const topIn = parse(topNodes[1].textContent);
    const topOut = parse(topNodes[2].textContent);
    let sumIn = 0, sumOut = 0;
    for (const row of document.querySelectorAll(".bk-month-flow")) {
      const items = [...row.querySelectorAll(".bk-flow-item")].map(s => parse(s.textContent));
      sumOut += items[0];
      sumIn += items[1];
    }
    return {topIn,topOut,topNet,sumIn,sumOut,sumNet:sumIn - sumOut};
  });
  assert.equal(sumCheck.sumIn,sumCheck.topIn);
  assert.equal(sumCheck.sumOut,sumCheck.topOut);
  assert.equal(sumCheck.sumNet,sumCheck.topNet);
});

test("动账自定义时间段：三滚轮联动、大小月闰年、非法校验、跨年查询与三模式切换",async t => {
  const p = await openDash(t,360,790);
  // 1. 月账单浮窗不显示“选择时间段”
  await p.tap("#book-banner");
  await p.tap("#bill-month");
  assert.equal(await p.isVisible("#bill-picker-range"),false);
  await p.keyboard.press("Escape");
  await p.tap(billBack);

  // 2. 全部分类动账打开月份浮窗 -> 左下角「选择时间段」与右下角「全部」同行同样式
  await p.tap('[data-page="assets"]');
  await p.tap("#open-all-history");
  await p.tap("#bill-month");
  assert.equal(await p.isVisible("#bill-picker-range"),true);
  assert.equal(await p.innerText("#bill-picker-range"),"选择时间段");
  assert.equal(await p.locator("#bill-wheels.has-day").count(),0);

  // 3. 点击「选择时间段」展开当月首尾日；再点击收起不应用草稿
  await p.tap("#bill-picker-range");
  assert.equal(await p.innerText("#bill-range-start"),"2026年07月01日");
  assert.equal(await p.innerText("#bill-range-end"),"2026年07月31日");
  assert.equal(await p.locator("#bill-wheels.has-day").count(),0);

  // 4. 点击「自」切三滚轮，校验日期按钮仅淡绿底纹无外框，以及闰年/平年 2 月日期自动收敛
  await p.tap("#bill-range-start");
  assert.equal(await p.locator("#bill-wheels.has-day").count(),1);
  assert.equal(await p.locator("#bill-range-start").getAttribute("aria-pressed"),"true");
  const pillStyle = await p.locator("#bill-range-start").evaluate(el => {
    const cs = getComputedStyle(el);
    return {bg:cs.backgroundColor,shadow:cs.boxShadow};
  });
  assert.equal(pillStyle.bg,"rgb(226, 239, 230)");
  assert.equal(pillStyle.shadow,"none");
  // 将起始日期设为 2024-01-31 -> 切到 2 月 -> 应自动收敛为 2024-02-29 -> 年份 +1 到 2025 -> 应收敛为 2025-02-28
  await p.locator("#bill-wheel-year").focus();
  await p.keyboard.press("ArrowUp");
  await p.keyboard.press("ArrowUp"); // 2024
  await p.locator("#bill-wheel-month").focus();
  for (let i = 0; i < 6; i++) await p.keyboard.press("ArrowUp"); // 1月
  await p.locator("#bill-wheel-day").focus();
  await p.keyboard.press("ArrowUp"); // 循环至 31日
  assert.equal(await p.innerText("#bill-range-start"),"2024年01月31日");
  await p.locator("#bill-wheel-month").focus();
  await p.keyboard.press("ArrowDown"); // 2月
  assert.equal(await p.innerText("#bill-range-start"),"2024年02月29日");
  await p.locator("#bill-wheel-year").focus();
  await p.keyboard.press("ArrowDown"); // 2025
  assert.equal(await p.innerText("#bill-range-start"),"2025年02月28日");

  // 5. 再次点击「选择时间段」收起，恢复年月双滚轮与进入前年月，不改变页面
  await p.tap("#bill-picker-range");
  assert.equal(await p.locator("#bill-wheels.has-day").count(),0);
  assert.equal(await p.innerText("#bill-cal-month-label"),"2026年7月");
  assert.equal(await p.innerText("#bill-month-label"),"2026 年 7 月");

  // 6. 起始日期晚于结束日期禁止完成并弹胶囊提示
  await p.tap("#bill-picker-range");
  await p.tap("#bill-range-start");
  await p.locator("#bill-wheel-year").focus();
  await p.keyboard.press("ArrowDown"); // 2027-07-01 > 2026-07-31
  await p.tap("#bill-picker-done");
  assert.equal(await p.isVisible("#bill-picker"),true);
  assert.equal(await p.innerText("#toast"),"起始日期不能晚于结束日期");

  // 7. 跨年时间段查询：2025-11-18 至 2026-07-15，验证按自然月横幅汇总（左上月份/xx月xx日～xx日、左下年份小字、统一字号）、顶部大字为结余、自定义导出选项与回显
  await p.locator("#bill-wheel-year").focus();
  await p.keyboard.press("ArrowUp");
  await p.keyboard.press("ArrowUp"); // 2025
  await p.locator("#bill-wheel-month").focus();
  for (let i = 0; i < 4; i++) await p.keyboard.press("ArrowDown"); // 11月
  await p.locator("#bill-wheel-day").focus();
  for (let i = 0; i < 17; i++) await p.keyboard.press("ArrowDown"); // 18日
  await p.tap("#bill-range-end");
  await p.locator("#bill-wheel-day").focus();
  for (let i = 0; i < 16; i++) await p.keyboard.press("ArrowUp"); // 15日
  assert.equal(await p.innerText("#bill-range-start"),"2025年11月18日");
  assert.equal(await p.innerText("#bill-range-end"),"2026年07月15日");
  await p.tap("#bill-picker-done");
  assert.equal(await p.innerText("#bill-month-label"),"2025.11.18 至 2026.7.15");
  assert.equal(await p.locator('[data-month-step="-1"]').isDisabled(),true);
  assert.equal(await p.locator('[data-month-step="1"]').isDisabled(),true);
  assert.deepEqual(
    await p.locator("#bill-summary > span").evaluateAll(nodes => nodes.map(n => n.childNodes[0].textContent)),
    ["结余","总支出","总收入"]
  );
  const bannerMeta = await p.locator(".bk-month-ym").evaluateAll(nodes => nodes.map(n => ({
    title:n.querySelector("strong").textContent,
    year:n.querySelector("small").textContent,
    fontSize:getComputedStyle(n.querySelector("strong")).fontSize
  })));
  assert.deepEqual(bannerMeta.map(x => x.title),[
    "7月1日～15日",
    "6月",
    "5月",
    "12月",
    "11月18日～30日"
  ]);
  assert.deepEqual(bannerMeta.map(x => x.year),["2026","2026","2026","2025","2025"]);
  assert.equal(new Set(bannerMeta.map(x => x.fontSize)).size,1);
  assert.equal(await p.locator(".bk-month-banner[aria-expanded='false']").count(),0);
  // 自定义时间段模式下点击导出：弹出选项框，默认「导出当前时间段」，可切换「导出全部动账」，保留 14 个 CSV 字段
  const exported = await p.evaluate(() => {
    const out = [];
    const orig = downloadText;
    window._origDownloadText = orig;
    downloadText = (content,type,filename) => out.push({content,type,filename});
    window._exportedCsv = out;
    return true;
  });
  assert.equal(exported,true);
  await p.tap("#history-export");
  assert.equal(await p.isVisible("#history-export-overlay"),true);
  assert.equal(await p.isChecked("#history-export-range"),true);
  await p.tap("#history-export-submit");
  assert.equal(await p.isVisible("#history-export-overlay"),false);
  await p.tap("#history-export");
  await p.tap("#history-export-all");
  await p.tap("#history-export-submit");
  const csvCheck = await p.evaluate(() => {
    const out = window._exportedCsv;
    downloadText = window._origDownloadText;
    const rangeLines = out[0].content.trim().split("\r\n");
    const allLines = out[1].content.trim().split("\r\n");
    return {
      count:out.length,
      rangeFile:out[0].filename,
      allFile:out[1].filename,
      sameHeader:rangeLines[0] === allLines[0],
      headerCols:rangeLines[0].split(",").length,
      rangeRows:rangeLines.length - 1,
      allRows:allLines.length - 1
    };
  });
  assert.equal(csvCheck.count,2);
  assert.equal(csvCheck.rangeFile,"动账记录-2025.11.18-2026.7.15.csv");
  assert.equal(csvCheck.allFile,"动账记录.csv");
  assert.equal(csvCheck.sameHeader,true);
  assert.equal(csvCheck.headerCols,14);
  assert.ok(csvCheck.rangeRows > 0 && csvCheck.rangeRows < csvCheck.allRows);
  // 再次打开回显原起止日期，并验证单日时间段横幅仅示「X月X日」不带波浪号
  await p.tap("#bill-month");
  assert.equal(await p.innerText("#bill-range-start"),"2025年11月18日");
  assert.equal(await p.innerText("#bill-range-end"),"2026年07月15日");
  await p.locator("#bill-wheel-year").focus();
  await p.keyboard.press("ArrowDown"); // 2026
  await p.locator("#bill-wheel-month").focus();
  for (let i = 0; i < 4; i++) await p.keyboard.press("ArrowUp"); // 7月
  await p.locator("#bill-wheel-day").focus();
  for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowUp"); // 15日
  await p.tap("#bill-picker-done");
  assert.equal(await p.innerText("#bill-month-label"),"2026.7.15 至 2026.7.15");
  assert.equal(await p.locator(".bk-month-ym strong").first().innerText(),"7月15日");
  // 点「全部」清除时间段筛选切到全部按月折叠
  await p.tap("#bill-month");
  await p.tap("#bill-picker-all");
  assert.equal(await p.innerText("#bill-month-label"),"全部");
  assert.ok(await p.locator(".bk-month-group").count() >= 4);
  assert.equal(await p.locator(".bk-month-banner[aria-expanded='true']").count(),0);
});
