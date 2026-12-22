// Run offline with Node 22+, Playwright and Chromium: node --test tests/asset-tree.cjs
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
  const errors = [];
  page.on("pageerror",error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto("https://ledger.test/index.html");
  await page.tap('button[data-page="assets"]');
  return page;
}

async function settled(p) {
  await p.waitForFunction(() => !el("amount-groups").getAnimations({subtree:true}).length);
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.ok(await p.evaluate(() => !document.querySelector("#amount-groups canvas") &&
    [...el("amount-groups").querySelectorAll("[data-fold]")].every(button => {
      const list = el(button.getAttribute("aria-controls"));
      return list.hidden === (button.getAttribute("aria-expanded") === "false") && (list.hidden || !list.inert);
    })));
}

async function checkTree(p,count,expandDisabled,collapseDisabled) {
  await settled(p);
  assert.equal(await p.locator("#amount-groups .amount-row:visible").count(),count);
  assert.equal(await p.isDisabled("#expand-all"),expandDisabled);
  assert.equal(await p.isDisabled("#collapse-all"),collapseDisabled);
}

test("全部开合与单独开合联动，保留仓位、账本、金额草稿和撤销历史",async t => {
  const p = await demo(t,390,844);
  const snapshot = () => p.evaluate(() => JSON.stringify({
    state,amountDraft,positionsDraft,pendingMovements,undoAmountEdits,redoAmountEdits,
    legend:[...folded.legend],storage:localStorage.getItem(storageKey)
  }));
  await p.evaluate(() => {
    recordAmountEdit();
    setCategoryAmountDraft("gold",1500000);
    trackMovement("gold",1500000,"edit");
    renderAmounts();
  });
  const initial = await snapshot();
  await checkTree(p,16,true,false);
  await p.getByRole("button",{name:"全部折叠"}).tap();
  await checkTree(p,4,false,true);
  assert.deepEqual(await p.locator("#amount-groups .amount-row:visible").evaluateAll(rows =>
    rows.map(row => row.dataset.openDetails)),["cash","bond","securities","liability"]);
  await p.tap('#amount-groups [data-fold="securities"]');
  await checkTree(p,8,false,false);
  await p.getByRole("button",{name:"全部展开"}).tap();
  await checkTree(p,16,true,false);
  assert.ok(await p.isVisible('[data-open-details="gold"]'));
  assert.equal(await snapshot(),initial);
  await p.tap("#collapse-all");
  await settled(p);
  await p.tap("#undo-amount");
  await checkTree(p,11,false,false);
  assert.equal(await p.evaluate(() => categoryDraftAmount("gold")),1400000);
  await p.tap("#expand-all");
  await settled(p);
  await p.tap("#redo-amount");
  assert.equal(await p.evaluate(() => categoryDraftAmount("gold")),1500000);
});

test("筛选限定作用范围，无子类时禁用两项，管理模式新增与删除立即更新",async t => {
  const p = await demo(t,360,780);
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.tap('[data-filter="cash"]');
  await checkTree(p,1,true,true);
  await p.tap('[data-filter="securities"]');
  await p.tap("#collapse-all");
  await checkTree(p,1,false,true);
  await p.tap('[data-filter="all"]');
  await checkTree(p,9,false,false);
  await p.tap("#manage-categories");
  assert.ok(await p.isHidden("#save-top"));
  await p.tap("#collapse-all");
  await checkTree(p,4,false,true);
  await p.tap('[data-add-category="cash"]');
  const id = await p.evaluate(() => record().categories.added.at(-1).id);
  await checkTree(p,5,false,false);
  await p.locator('[data-rename-category="'+id+'"]').fill("测试子类");
  await p.keyboard.press("Enter");
  await p.tap("#collapse-all");
  await checkTree(p,4,false,true);
  await p.tap("#expand-all");
  await checkTree(p,17,true,false);
  assert.equal(await p.inputValue('[data-rename-category="'+id+'"]'),"测试子类");
  await p.tap('[data-delete-category="'+id+'"]');
  await p.tap("#confirm-category");
  await checkTree(p,16,true,false);
  await p.tap("#manage-categories");
  await p.tap('[data-filter="cash"]');
  await checkTree(p,1,true,true);
});

test("逐个折叠顶层后，全部展开途中反向收起不跳到展开终点",async t => {
  const p = await demo(t,390,844);
  for (const id of ["bond","securities","liability"]) {
    await p.tap('#amount-groups [data-fold="'+id+'"]');
    await settled(p);
  }
  await checkTree(p,4,false,true);
  const expanded = () => p.locator("#amount-groups [data-fold]").evaluateAll(buttons =>
    buttons.map(button => button.getAttribute("aria-expanded")));
  assert.deepEqual(await expanded(),["false","false","true","false","true"]);

  await p.tap("#expand-all");
  // Sample in the same frame as the reversal so input latency cannot mask a jump.
  const positions = await p.evaluate(async () => {
    const y = () => document.querySelector('[data-open-details="securities"]').getBoundingClientRect().top;
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const motion = el("amounts-children-bond").getAnimations()[0];
    while (motion.playState === "running" && motion.currentTime < 150) await nextFrame();
    const before = y();
    el("collapse-all").click();
    const immediate = y();
    await nextFrame();
    const next = y();
    await nextFrame();
    return {before,immediate,next,following:y()};
  });
  t.diagnostic(JSON.stringify(positions));
  assert.ok(Math.abs(positions.immediate-positions.before)<0.5);
  assert.ok(positions.next<=positions.before+0.5 && positions.following<positions.before);
  await checkTree(p,4,false,true);
  assert.deepEqual(await expanded(),["false","false","false","false","false"]);
  await p.tap("#expand-all");
  await checkTree(p,16,true,false);
  assert.deepEqual(await expanded(),["true","true","true","true","true"]);
});

test("多分支同步过渡、反向打断、旋转与底部收起后没有残留遮挡",async t => {
  const p = await demo(t,390,844);
  await p.tap("#collapse-all");
  await checkTree(p,4,false,true);
  const y = () => p.evaluate(() => document.querySelector('[data-open-details="securities"]').getBoundingClientRect().top);
  const start = await y();
  await p.tap("#expand-all");
  await p.waitForTimeout(135);
  const mid = await y();
  assert.ok(mid>start);
  assert.equal(await p.evaluate(() => [...document.querySelectorAll(".amount-group > .amounts-children")]
    .filter(list => list.getAnimations().some(a => a.playState === "running")).length),3);
  await p.tap("#collapse-all");
  await checkTree(p,4,false,true);
  assert.ok(Math.abs(await y()-start)<0.5);
  await p.tap("#expand-all");
  await p.setViewportSize({width:330,height:580});
  await checkTree(p,16,true,false);
  assert.ok(await y()>mid);
  await p.evaluate(() => scrollTo(0,document.documentElement.scrollHeight));
  const bottom = await p.evaluate(() => scrollY);
  await p.tap("#collapse-all");
  await p.waitForTimeout(150);
  assert.ok(await p.evaluate(() => scrollY)<bottom);
  await checkTree(p,4,false,true);
  assert.ok(await p.evaluate(() => Math.abs(document.documentElement.scrollHeight-innerHeight-scrollY)<=1));
  await p.tap("#expand-all");
  await p.tap('button[data-page="dashboard"]');
  await p.tap('button[data-page="assets"]');
  await checkTree(p,16,true,false);
});

test("六个按钮等距单行，保留导航间距和原悬浮栏高度",async t => {
  const p = await demo(t,390,844);
  for (const [width,height,barHeight] of [[320,568,56],[360,750,58],[390,844,60],[810,750,60]]) {
    await p.setViewportSize({width,height});
    await p.waitForTimeout(350);
    const layout = await p.evaluate(() => {
      const bar = el("asset-toolbar");
      const b = bar.getBoundingClientRect();
      const buttons = [...bar.querySelectorAll("button")];
      const boxes = buttons.map(node => node.getBoundingClientRect());
      const gaps = boxes.slice(1).map((box,i) => box.left-boxes[i].right);
      return {
        ids:buttons.map(btn => btn.id),height:b.height,navGap:el("navigation").getBoundingClientRect().top-b.bottom,
        fits:buttons.every((btn,i) => btn.scrollWidth<=btn.clientWidth+1 && boxes[i].left>=b.left &&
          boxes[i].right<=b.right && Math.abs(boxes[i].top+boxes[i].height/2-b.top-b.height/2)<0.5),
        even:Math.min(...gaps)>=3 && Math.max(...gaps)-Math.min(...gaps)<0.5,
        iconOnly:buttons.slice(2,4).every(btn => !btn.textContent.trim() && btn.querySelector("svg"))
      };
    });
    assert.deepEqual(layout.ids,["undo-amount","redo-amount","expand-all","collapse-all","manage-categories","save-top"]);
    assert.ok(layout.iconOnly && layout.fits && layout.even && Math.abs(layout.height-barHeight)<0.5 &&
      Math.abs(layout.navGap-10)<1,JSON.stringify({width,layout}));
  }
});

test("窄屏放大原文字标签后仍给图标保留完整点击区域",async t => {
  const p = await demo(t,320,568);
  await p.addStyleTag({content:"#asset-toolbar > button { font-size:24px !important }"});
  await p.waitForTimeout(400);
  for (const action of ["#collapse-all","#expand-all"]) {
    await p.tap(action);
    await settled(p);
    assert.ok(await p.evaluate(() => [...el("asset-toolbar").querySelectorAll("button")].every(button => {
      const b = button.getBoundingClientRect();
      const content = button.querySelector("svg,span").getBoundingClientRect();
      return b.width>=32 && b.height>=37 && content.left>=b.left && content.right<=b.right &&
        content.top>=b.top && content.bottom<=b.bottom;
    })));
  }
});

test("逐个折叠保留下层记忆，动画不可用时仍能恢复四级分类并进入明细",async t => {
  const p = await demo(t,390,844);
  await p.evaluate(() => {
    HTMLCanvasElement.prototype.getContext = () => { throw Error("no canvas"); };
  });
  await p.tap('#amount-groups [data-fold="bond"]');
  await p.tap('#amount-groups [data-fold="securities"]');
  await p.tap('#amount-groups [data-fold="liability"]');
  await checkTree(p,4,false,true);
  await p.tap('#amount-groups [data-fold="securities"]');
  await checkTree(p,11,false,false);
  await p.tap("#collapse-all");
  await checkTree(p,4,false,true);
  await p.focus("#expand-all");
  await p.keyboard.press("Enter");
  await checkTree(p,16,true,false);
  await p.locator('[data-details="gold"]').evaluate(node => node.scrollIntoView({block:"center"}));
  await p.tap('[data-details="gold"]');
  assert.ok(await p.isVisible("#detail-page"));
  await p.tap("#detail-back");
  await checkTree(p,16,true,false);
});
