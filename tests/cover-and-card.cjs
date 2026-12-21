// Run offline with Node 22+, Playwright and Chromium: node --test tests/cover-and-card.cjs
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
  await page.goto("https://ledger.test/index.html");
  return page;
}

async function resize(page,width,height) {
  await page.setViewportSize({width,height});
  // Wait for dashboard fitting and ResizeObserver delivery before reading geometry.
  await page.waitForTimeout(80);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
}

test("背景样张与首页等比例，末行收入与结余完整可见", async t => {
  const page = await demo(t,600,800);
  await page.tap("#book-wallpaper");
  for (const [width,height] of [[600,800],[320,480],[290,480],[320,568],[740,320],[1280,800]]) {
    await resize(page,width,height);
    const result = await page.evaluate(() => {
      const banner = el("book-banner").getBoundingClientRect();
      const sample = el("book-sample").getBoundingClientRect();
      const amounts = [...el("book-sample-stats").querySelectorAll("strong")];
      return {
        error:Math.abs(sample.height - sample.width * banner.height / banner.width),
        visible:amounts.filter(n => n.offsetHeight && n.getBoundingClientRect().bottom <= sample.bottom).length
      };
    });
    assert.ok(result.error < 1, width + "×" + height);
    assert.equal(result.visible,3,width + "×" + height);
  }
});

test("裁剪途中旋转保留缩放和取景中心，样张与导出跟随横幅", async t => {
  const page = await demo(t,390,844);
  await page.tap("#book-wallpaper");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 800;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0,0,1200,0);
    g.addColorStop(0,"black");
    g.addColorStop(1,"white");
    ctx.fillStyle = g;
    ctx.fillRect(0,0,1200,800);
    return c.toDataURL().split(",")[1];
  });
  await page.setInputFiles("#book-file",{name:"gradient.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await page.waitForSelector("#book-crop-image");
  await page.locator("#book-zoom").evaluate(n => { n.value = 2; n.dispatchEvent(new Event("input")); });
  await page.press("#book-crop-image","Shift+ArrowLeft");
  const center = () => page.evaluate(() => {
    const c = el("book-crop-preview");
    return c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data[0];
  });
  const before = await center();
  assert.ok(before > 135);
  for (const [width,height] of [[844,390],[390,844],[600,480]]) {
    await resize(page,width,height);
    assert.equal(await page.inputValue("#book-zoom"),"2");
    assert.ok(Math.abs(await center() - before) < 3);
    const frame = await page.locator(".bk-crop-frame").boundingBox();
    const banner = await page.locator("#book-banner").boundingBox();
    assert.ok(Math.abs(frame.height - frame.width * banner.height / banner.width) < 1);
  }
  await page.tap("#book-crop-accept");
  await resize(page,844,390);
  const rotated = await page.locator("#book-sample").boundingBox();
  const home = await page.locator("#book-banner").boundingBox();
  assert.ok(Math.abs(rotated.height - rotated.width * home.height / home.width) < 1);
  await resize(page,600,480);
  const sample = await page.locator("#book-sample").boundingBox();
  await page.tap("#book-save-cover");
  await page.reload();
  const banner = await page.locator("#book-banner").boundingBox();
  const saved = await page.evaluate(async () => {
    const image = new Image();
    image.src = record().cashbook.cover;
    await image.decode();
    return {width:image.width,height:image.height};
  });
  for (const box of [sample,saved]) assert.ok(Math.abs(box.height - box.width * banner.height / banner.width) < 1);
});

test("矮屏定投卡原地松手与拖回不启动，拖到图标中心只启动一次", async t => {
  const page = await demo(t,640,240);
  await page.tap("#book-banner");
  await page.tap("[data-open-dca-plans]:visible");
  const card = page.locator("#dca-plans-list .dca-plan-card").nth(2);
  const id = await card.getAttribute("data-plan-id");
  const state = () => page.evaluate(id => {
    const book = record().cashbook;
    const plan = book.plans.find(p => p.id === id);
    return [plan.active,plan.doneCount,book.entries.filter(e => e.planId === id).length];
  },id);
  assert.deepEqual(await state(),[false,1,1]);
  const session = await page.context().newCDPSession(page);
  const touch = (type,point) => session.send("Input.dispatchTouchEvent",{
    type:"touch"+type, touchPoints:point ? [{...point,id:1}] : []
  });
  const center = box => ({x:box.x+box.width/2,y:box.y+box.height/2});
  const stage = page.locator(".card-menu-stage");
  const orb = page.locator("[data-card-action=toggle] .card-menu-orb");
  async function checkGlass() {
    const style = await orb.evaluate(node => {
      const css = getComputedStyle(node);
      const label = node.nextElementSibling.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return {
        round:css.borderRadius === "50%" && box.width === box.height,
        glass:css.backgroundImage.includes("linear-gradient") && css.backdropFilter.includes("blur"),
        labelBelow:label.top >= box.bottom && label.bottom <= innerHeight
      };
    });
    assert.deepEqual(style,{round:true,glass:true,labelBelow:true});
  }
  for (const mode of ["hold","return","start"]) {
    await card.evaluate(node => node.scrollIntoView({block:"center"}));
    const rect = await card.boundingBox();
    const origin = center(rect);
    await touch("Start",mode === "hold" ? {x:origin.x,y:rect.y+rect.height-2} : origin);
    await page.waitForSelector(".card-menu-stage.open");
    await checkGlass();
    if (mode !== "hold") {
      const target = center(await orb.boundingBox());
      assert.ok(target.y < rect.y || target.y > rect.y + rect.height);
      await touch("Move",target);
      await page.waitForSelector("[data-card-action=toggle].hovered");
      await checkGlass();
      if (mode === "return") await touch("Move",origin);
    }
    await touch("End");
    if (mode !== "start") {
      await page.keyboard.press("Escape");
      await stage.waitFor({state:"hidden"});
      assert.deepEqual(await state(),[false,1,1]);
    }
  }
  await stage.waitFor({state:"hidden"});
  await page.waitForFunction(id => record().cashbook.plans.find(p => p.id === id).active,id);
  await page.reload();
  assert.deepEqual(await state(),[true,1,1]);
});

test("正常动效下资产与定投卡片屏蔽蓝框高亮，且长按弹出与点击外部返回无变形", async t => {
  const page = await browser.newPage({
    viewport:{width:390,height:844}, hasTouch:true, isMobile:true, timezoneId:"Asia/Shanghai"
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
  await page.goto("https://ledger.test/index.html");
  await page.waitForTimeout(200);

  async function verifyCard(selector, childSelector) {
    const res = await page.evaluate(async ({selector, childSelector}) => {
      const card = document.querySelector(selector);
      const child = card.querySelector(childSelector);
      const csCard = getComputedStyle(card);
      const csChild = getComputedStyle(child);
      const orig = card.getBoundingClientRect();
      card.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles:true, isPrimary:true, pointerId:17, pointerType:"touch",
        clientX:orig.left + orig.width / 2, clientY:orig.top + orig.height / 2
      }));
      await new Promise(r => setTimeout(r, 430));
      const clone = document.querySelector(".card-menu-clone");
      const cloneInline = {
        left:parseFloat(clone.style.left),
        top:parseFloat(clone.style.top),
        width:parseFloat(clone.style.width),
        height:parseFloat(clone.style.height)
      };
      const cloneDuration = getComputedStyle(clone).transitionDuration;
      await new Promise(r => setTimeout(r, 420));
      window.dispatchEvent(new PointerEvent("pointerup", {
        bubbles:true, isPrimary:true, pointerId:17, pointerType:"touch",
        clientX:orig.left + orig.width / 2, clientY:orig.top + orig.height / 2
      }));
      await new Promise(r => setTimeout(r, 100));
      let beforeSwap = null;
      clone.addEventListener("transitionend", ev => {
        if (ev.target === clone && ev.propertyName === "transform" && !beforeSwap) {
          const r = clone.getBoundingClientRect();
          beforeSwap = {left:r.left, top:r.top, width:r.width, height:r.height};
        }
      }, true);
      closeCardMenu();
      await new Promise(r => setTimeout(r, 260));
      if (!beforeSwap) {
        const r = (clone.isConnected ? clone : card).getBoundingClientRect();
        beforeSwap = {left:r.left, top:r.top, width:r.width, height:r.height};
      }
      const afterSwap = card.getBoundingClientRect();
      return {
        tapCard:csCard.webkitTapHighlightColor,
        tapChild:csChild.webkitTapHighlightColor,
        selectCard:csCard.userSelect,
        selectChild:csChild.userSelect,
        cloneDuration,
        orig:{left:orig.left, top:orig.top, width:orig.width, height:orig.height},
        cloneInline,
        beforeSwap,
        afterSwap:{left:afterSwap.left, top:afterSwap.top, width:afterSwap.width, height:afterSwap.height}
      };
    }, {selector, childSelector});
    assert.equal(res.tapCard, "rgba(0, 0, 0, 0)");
    assert.equal(res.tapChild, "rgba(0, 0, 0, 0)");
    assert.equal(res.selectCard, "none");
    assert.equal(res.selectChild, "none");
    assert.ok(res.cloneDuration.includes("0.32s"), `expected spring 0.32s transition, got ${res.cloneDuration}`);
    for (const k of ["left","top","width","height"]) {
      assert.ok(Math.abs(res.cloneInline[k] - res.orig[k]) <= 0.5, `cloneInline.${k} drift: ${res.cloneInline[k]} vs ${res.orig[k]}`);
      assert.ok(Math.abs(res.beforeSwap[k] - res.orig[k]) <= 0.5, `beforeSwap.${k} drift: ${res.beforeSwap[k]} vs ${res.orig[k]}`);
      assert.ok(Math.abs(res.afterSwap[k] - res.orig[k]) <= 0.5, `afterSwap.${k} drift: ${res.afterSwap[k]} vs ${res.orig[k]}`);
    }
  }

  const settle = () => page.evaluate(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const anims = document.getAnimations ? document.getAnimations() : [];
    await Promise.allSettled(anims.map(a => a.finished));
    await new Promise(r => requestAnimationFrame(r));
  });
  await page.click('[data-page="assets"]');
  await page.waitForSelector("#amount-groups .amount-row");
  await settle();
  await verifyCard("#amount-groups .amount-row", ".label-text");

  await page.click('[data-page="dashboard"]');
  await page.click("#book-banner");
  await page.locator("#bills-page [data-open-dca-plans]").locator("visible=true").first().click();
  await page.waitForSelector("#dca-plans-list .dca-plan-card");
  await settle();
  await verifyCard("#dca-plans-list .dca-plan-card", ".dca-plan-route");
});
