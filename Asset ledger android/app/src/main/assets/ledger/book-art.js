// Original 24 × 24 outlines, drawn at the same stroke width as the ledger controls.
const bookArt = (() => {
  const paths = {
    图片:"M3 5q0-2 2-2h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2zM3 16l5-5 6 6m-2-2 4-4 5 5M15 7a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
    面食:"M3 11h18q-1 8-9 8t-9-8M9 21h6M11 8l9-6M6 8l9-6",
    外卖:"M4 10h16l-1 11H5zM7 10V8a5 5 0 0 1 10 0v2M9 14l3 3 3-3",
    蛋糕:"M3 21v-9q0-2 2-2h14q2 0 2 2v9zM3 15q3 3 6 0 3 3 6 0 3 3 6 0M12 10V7m0-3V2",
    奶茶:"M5 7h14l-2 14H7zM4 7h16m-8 0 2-4h5M6 12q3-2 6 0t6 0M10 16h.1m3 2h.1",
    零食:"M5 3h14l-1 4 1 14H5L6 7zM6 7h12M10 14a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
    生鲜:"M17 8q-3-5-7-2L3 18q-1 3 2 3l13-8q3-3-1-5zM15 6V2m2 5 4-4m-2 6h3M8 10l3 3m-6 2 2 2",
    酒水:"M6 3h12l1 7a7 6 0 0 1-14 0zM6 9h12M12 16v5m-5 0h10",
    超市:"M2 4h3l3 12h11l3-9H6M11 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0m8 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
    快递:"M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M8 4l9 5",
    停车:"M3 6q0-3 3-3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3zM10 17V7h3a3 3 0 1 1 0 6h-3",
    充电:"M7 3h11v18H7q-2 0-2-2V5q0-2 2-2zM13 7l-4 6h5l-3 4M18 9h3v6h-3",
    地铁:"M5 6q0-4 7-4t7 4v9q0 3-3 3H8q-3 0-3-3zM5 11h14M8 14h.5m7 0h.5M9 18l-3 4m9-4 3 4M12 5v6",
    骑行:"M9 16a4 4 0 1 1-8 0 4 4 0 1 1 8 0m14 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 16l4-8h7l-4 8-4-11H6m13 11L15 4h4",
    机票:"M10 10V5Q12 0 14 5v5l8 5v2l-8-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-8 2v-2z",
    高速:"M3 21 8 3m8 0 5 18M12 4v3m0 4v3m0 4v3",
    维修:"M21 5l-4 4-3-3 4-4a6 6 0 0 0-8 8L3 17a3 3 0 0 0 4 4l7-8a6 6 0 0 0 7-8z",
    住宿:"M3 20V5m0 11h18v4M3 13h18v-2q0-3-3-3h-6v5M9 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    电费:"M14 2 4 14h7l-1 8 10-13h-7z",
    燃气:"M12 2q1 6-3 9l-2-4Q-2 20 12 22q13-2 5-15l-1 4zM12 21q-4-1 0-6 4 5 0 6",
    宽带:"M2 8q10-9 20 0M5 12q7-6 14 0m-11 4q4-4 8 0m-4 4h.1",
    物业:"M4 21V3h11v18H2m13-13h5v13h-5M8 7h3m-3 4h3m-3 4h3m-1 6v-3",
    家具:"M6 11V7a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v4M3 18v-6a2 2 0 1 1 4 0v2h10v-2a2 2 0 1 1 4 0v6zM6 18v2m12-2v2",
    洗衣:"M5 2h14v20H5zM8 5h.5M15 5h1M8 14a4 4 0 1 0 8 0 4 4 0 1 0-8 0M8 14q2-2 4 0t4 0",
    理发:"M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0m0-10a3 3 0 1 1-6 0 3 3 0 0 1 6 0M8 9l12 11M8 15 20 4",
    美妆:"M7 21V11h10v10zM9 11V5l6-3v9M7 15h10",
    育儿:"M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M9 12h.1m6 0h.1M10 16q2 2 4 0M12 3q-3 5 2 5",
    牙科:"M12 5Q2 0 4 11l2 8q2 5 4-1 2-8 4 0 2 6 4 1l2-8Q22 0 12 5l3 2",
    眼镜:"M3 14 5 5h3m13 9-2-9h-3M9 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0h6a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
    游戏:"M8 6h8q4 0 5 7l1 5q-1 4-6-2H8q-5 6-6 2l1-5q1-7 5-7zM6 11h4m-2-2v4m7-1h.2m2-2h.2",
    订阅:"M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M9 15l2 2 4-4",
    摄影:"M3 7h5l2-3h4l2 3h5v13H3zM8 13a4 4 0 1 1 8 0 4 4 0 0 1-8 0",
    直播:"M3 7h18v14H3zM8 3l4 4 4-4M10 11l5 3-5 3z",
    露营:"M2 21 14 3m8 18L10 3M2 21h20m-13 0 3-6 3 6",
    宠粮:"M3 15h18l-2 6H5zM7 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0M14 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 14q3-8 6 0",
    学费:"M2 9l10-5 10 5-10 5zM6 11v6q6 5 12 0v-6m3-1v7",
    稿费:"M4 20l2-6L17 3l4 4-11 11zM14 6l4 4M5 14l5 5M14 21h7",
    租金:"M11 9a5 5 0 1 1-10 0 5 5 0 1 1 10 0h11v4m-4-4v3M5 9h.1",
    经营:"M4 11v10h16V11M2 9l2-6h16l2 6q-2 5-5 1-2 4-5 0-3 4-5 0-3 4-5-1zM9 21v-6h6v6",
    佣金:"M4 20 20 4M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0m12 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    分红:"M10 4a9 9 0 1 0 10 10H10zM14 2v8h8q-1-7-8-8z",
    利息:"M4 7a8 4 0 1 0 16 0 8 4 0 1 0-16 0v10c0 5 16 5 16 0V7M4 12c0 5 16 5 16 0",
    养老金:"M2 12a10 9 0 0 1 20 0Q20 9 17 12q-2-3-5 0-2-3-5 0-2-3-5 0M12 12v6a3 3 0 1 0 6 0M12 2v1",
    补贴:"M2 18h3l6 3 11-6q0-3-4-2l-5 2H8m-6-3 5-2 7 2q2 1-1 3M10 5a3 3 0 1 1 6 0 3 3 0 1 1-6 0",
    二手:"M3 10a9 9 0 0 1 16-4l2 3m0-5v5h-5M21 14a9 9 0 0 1-16 4l-2-3m0 5v-5h5",
    理赔:"M3 6l9-4 9 4v6q-1 6-9 10-8-4-9-10zM9 12h6m-3-3v6",
    奖学金:"M7 14l-2 8 7-3 7 3-2-8M5 9a7 7 0 1 0 14 0A7 7 0 1 0 5 9M9 9l2 2 4-4",
    退税:"M4 8l8-5 8 5zM7 11v4m5-4v2m5-2v2M3 19h17m-3-3 3 3-3 3",
    礼券:"M2 6h20v4a2 2 0 1 0 0 4v4H2v-4a2 2 0 1 0 0-4zM14 7v2m0 2v2m0 2v2",
    基金:"M4 20V10h4v10zm6 0V4h4v16zm6 0V8h4v12z",
    股票:"M3 3v18h18M6 15l4-5 4 3 6-8M16 5h4v4",

    // Expense-only drawings. Outgoing gifts and fees have their own symbols.
    数码:"M3 4h18v13H3zM8 21h8m-4-4v4M6 14h12",
    书包:"M5 21V10a7 7 0 0 1 14 0v11zM9 4V2h6v2M8 21v-7h8v7M10 9h4",
    培训:"M3 4h18v13H3zM12 17v4m-4 0h8M7 12l3-3 3 2 4-5",
    文具:"M4 4h6v16H4zM4 8h3m-3 4h2m-2 4h3M15 5l2-3 2 3v12l-2 4-2-4zM15 8h4m-4 9h4",
    考试:"M8 5H4v16h16V5h-4M8 3h8v4H8zM8 13l3 3 5-6",
    医院:"M4 21V4h16v17M2 21h20M12 7v6m-3-3h6M9 21v-5h6v5",
    体检:"M4 3v6a5 5 0 0 0 10 0V3M4 3h2m6 0h2M9 14v2a5 5 0 0 0 10 0v-3m0 0a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5",
    疫苗:"M4 20l4-4m-1-2 3 3 9-9-5-5-9 9zM11 6l6 6m0-7 3-3m-2 0 4 4M8 9l2 2",
    护理:"M8 7V4h8v3M3 7h18v14H3zM9 14h6m-3-3v6",
    送礼:"M3 9h18v4H3zM5 13v8h14v-8M12 9v12m0-12q-9 0-6-5 3-3 6 5 3-8 6-5 3 5-6 5",
    捐赠:"M3 15h4l5 2 7-4q3-1 3 2l-9 6-10-3zM12 13 6 7c-2-5 4-6 6-2 2-4 8-3 6 2z",
    聚餐:"M2 11h20M4 14h16q-2 6-8 6t-8-6zM10 20h4M6 8q-2-2 0-5m6 5q-2-2 0-5m6 5q-2-2 0-5",
    税费:"M3 8l9-5 9 5H3zM6 11v6m5-6v6M3 20h10m2-5h7",
    手续费:"M4 3h15v7m-7 10-3-2-5 3V3m4 5h7m-7 4h3M22 17a5 5 0 1 1-10 0 5 5 0 1 1 10 0m-7 0h4",
    还款:"M3 6h18v13H3zM3 10h18m-11 4h7m-3-2 3 2-3 2",

    // Income-only drawings. Distinguish inflows even when an expense has a similar name.
    薪金:"M3 7h18v13H3zM8 7V4h8v3m-7 3 3 4 3-4m-6 4h6m-3 0v3",
    加班:"M20 10a9 9 0 1 0-9 10M11 6v5l3 2m4 1v8m-4-4h8",
    绩效:"M3 20h18M5 17v-4h4v4m2 0V9h4v8m2 0V5h3v12M3 8l7-6m-4 0h4v4",
    年终奖:"M4 6h16v15H4zM8 3v5m8-5v5M4 10h16m-8 3v5m-3-3h6",
    提成:"M4 17l8-8M5 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3m6 5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3M18 21V4m-4 4 4-4 4 4",
    劳务:"M3 12V6h10v6H3zm5 0v9M16 7l5-4v8l-5 3zM18 13v8",
    版税:"M4 6h10v15H4zM8 6V3h11v11M7 11h4m-4 4h3M18 16v6m-3-3h6",
    卖货:"M3 7l9-5 9 5-9 5zM3 7v10l9 5V12m9-5v5m-3 2v8m-4-4h8",
    债券:"M3 4h18v14h-6M3 4v14h5M7 8h10M7 11h3m3 1a3 3 0 1 0 .1 6 3 3 0 0 0-.1-6m-2 6v4l2-1 2 1v-4",
    定存:"M4 7h16v14H4zM8 7V5a4 3 0 0 1 8 0v2M9 12l3 3 3-3m-6 3h6m-3 0v3",
    汇兑:"M3 8h17l-4-4M21 16H4l4 4M12 10v4m-2-2h4",
    收红包:"M4 8h16v13H4zM4 10q8 7 16 0M12 2v8M9 7l3 3 3-3M12 15v2",
    礼金:"M4 9h16v12H4zM8 5l4 4 4-4M12 3v5M4 10l8 6 8-6M4 21l6-6m4 0 6 6",
    中奖:"M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z",
    返现:"M4 5h16v11H4zM4 9h16m-12 3H7m9 1v9m-3-3 3 3 3-3",
    收款:"M3 8h4m10 0h4v13H3V8M12 2v11m-4-4 4 4 4-4M3 15h5l2 2h4l2-2h5",
    赡养费:"M4 9c-2-5 5-8 8-3 3-5 10-2 8 3l-8 8zM2 14l5 7h10l5-7",
    公积金:"M2 10l10-8 10 8M5 9v12h14V9m-7 2v7m-3-4h6"
  };
  // Key names are stable in backups. The two pickers never share selectable
  // symbols. Older manually assigned icons can still be rendered in either book.
  const sections = {
    expense:{
      食品酒水:"餐饮 面食 外卖 饮品 奶茶 蛋糕 零食 水果 生鲜 酒水",
      行车交通:"交通 加油 停车 充电 维修 公交 地铁 骑行 高速 机票",
      居家生活:"居家 家具 物业 水滴 电费 燃气 宽带 洗衣 通讯 育儿 宠物 宠粮",
      购物消费:"超市 购物 快递 衣物 美妆 理发 数码 礼券",
      休闲娱乐:"运动 电影 娱乐 游戏 订阅 摄影 直播 露营 住宿 旅行",
      教育医疗:"学习 学费 培训 书包 文具 考试 医疗 医院 体检 药品 疫苗 护理 牙科 眼镜 保障",
      人情往来:"人情 送礼 红包 聚餐 捐赠",
      其他支出:"手续费 税费 还款 钱包 标签"
    },
    income:{
      职业收入:"工资 加班 奖金 绩效 年终奖 兼职 经营 提成 佣金 劳务 稿费 版税 卖货",
      投资收益:"理财收益 股票 基金 债券 分红 利息 定存 租金 汇兑",
      其他收入:"礼金 收红包 二手 退款 报销 中奖 返现 补贴 养老金 公积金 理赔 退税 奖学金 赡养费 收款"
    }
  };
  const aliases = {钱包:"wallet",标签:"tag",工资:"薪金",奖金:"奖杯"};
  const libraries = {};
  const tints = new Map([["time",1],["图片",2],["工资",3],["奖金",2],["银行",3],["金币",3]]);
  for (const [type,groups] of Object.entries(sections)) {
    libraries[type] = Object.entries(groups).map(([group,names],index) => ({
      group,items:names.split(" ").map(name => {
        const key = aliases[name] || name;
        const tint = index % 4;
        tints.set(key,tint);
        return {name,key};
      })
    }));
  }
  const validImage = (url,cover) => typeof url === "string" && url.length <= (cover ? 320000 : 32000)
    && /^data:image\/(?:webp|jpeg|png);base64,[a-zA-Z0-9+/]+=*$/.test(url);

  // Hold the decoded source only while editing. The ledger receives the cropped
  // pixels, never an original file, object URL, or user-supplied markup.
  async function readImage(file) {
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type)) throw Error("请选择 JPG、PNG、WebP 或 GIF 图片。");
    if (file.size > 20 * 1024 * 1024) throw Error("图片过大，请选择 20 MB 以内的图片。");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } catch {
      throw Error("无法读取图片，请换一张重试。");
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function encode(image,cover) {
    const canvas = document.createElement("canvas");
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    const scale = Math.min(1,(cover ? 1280 : 96)/Math.max(w,h));
    for (const factor of [1,.75,.5,.35]) {
      canvas.width = Math.max(1,Math.round(w*scale*factor));
      canvas.height = Math.max(1,Math.round(h*scale*factor));
      const ctx = canvas.getContext("2d");
      if (cover) {
        ctx.fillStyle = "#e0efe6";
        ctx.fillRect(0,0,canvas.width,canvas.height);
      }
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const result = canvas.toDataURL(cover ? "image/jpeg" : "image/webp",.84);
      if (validImage(result,cover)) return result;
    }
    throw Error("图片过大，请换一张重试。");
  }

  // Sample the visible area behind the glyph, not the original photo's corner.
  // The banner uses background-size:cover with centered positioning, so changing
  // the viewport or the line wrapping of an amount can move that area.
  function bindCoverTone(banner,button) {
    const sample = document.createElement("canvas");
    sample.width = sample.height = 12;
    const context = sample.getContext("2d",{willReadFrequently:true});
    const glyph = button.querySelector("svg");
    let previous = "", photo = null;
    function measure() {
      if (!photo?.naturalWidth) return;
      const box = banner.getBoundingClientRect();
      const target = glyph.getBoundingClientRect();
      if (!box.width || !target.width) return;
      const scale = Math.max(box.width/photo.naturalWidth,box.height/photo.naturalHeight);
      const left = target.left-box.left, top = target.top-box.top;
      const x = photo.naturalWidth/2 + (left-box.width/2)/scale;
      const y = photo.naturalHeight/2 + (top-box.height/2)/scale;
      context.clearRect(0,0,12,12);
      context.drawImage(photo,x,y,target.width/scale,target.height/scale,0,0,12,12);

      // Account for the green gradient over the photo at the center of the button.
      const angle = 5*Math.PI/180;
      const fraction = ((left+target.width/2)*Math.cos(angle)+(top+target.height/2)*Math.sin(angle)) /
        (box.width*Math.cos(angle)+box.height*Math.sin(angle));
      const shade = .12 + .44*(1-fraction)/.52;
      const pixels = context.getImageData(0,0,12,12).data;
      let brightness = 0;
      for (let i=0;i<pixels.length;i+=4) {
        brightness += .2126*pixels[i] + .7152*pixels[i+1] + .0722*pixels[i+2];
      }
      const light = (1-shade)*brightness/(pixels.length/4) + shade*29;
      button.classList.toggle("on-dark",light < 184);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(banner);
    return image => {
      if (previous === image) return;
      previous = image;
      photo = null;
      button.classList.remove("on-dark");
      if (!image) return; // The default landscape always has a bright sky.
      const next = new Image();
      next.onload = () => {
        if (previous !== image) return;
        photo = next;
        measure();
      };
      next.src = image;
    };
  }

  function bindCrop(onAccept) {
    const panel = el("book-crop"), stage = el("book-crop-image"), preview = el("book-crop-preview");
    const stageBox = stage.parentElement, frame = stageBox.querySelector(".bk-crop-frame");
    const title = el("book-picker-title"), zoom = el("book-zoom"), acceptBtn = el("book-crop-accept");
    const pointers = new Map();
    // Coordinates are source pixels. The crop frame sits centered inside the
    // stage so panning, pinching, keyboard nudge and export agree at any DPR.
    let source, oldTitle, returnPanel, returnFocus, activeAccept, isCover = false;
    let aspect = 1, stageW = 600, stageH = 600, frameW = 480, frameH = 480;
    let cx = 0, cy = 0, cropW = 1, cropH = 1, baseW = 1, baseH = 1;
    const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
    function configureLayout(cover, ratio) {
      isCover = Boolean(cover);
      // A short dashboard can be wider than 5:1. Bound the canvas sizes
      // rather than changing the actual crop ratio.
      aspect = isCover ? (Number(ratio) || 2.35) : 1;
      stageW = 600;
      stageH = isCover ? 420 : 600;
      if (isCover) {
        frameW = Math.round(stageW * .88);
        frameH = Math.round(frameW / aspect);
        if (frameH > Math.round(stageH * .8)) {
          frameH = Math.round(stageH * .8);
          frameW = Math.round(frameH * aspect);
        }
      } else {
        frameW = frameH = Math.round(stageW * .8);
      }
      stage.width = stageW;
      stage.height = stageH;
      stageBox.classList.toggle("cover-mode", isCover);
      frame.style.left = ((stageW - frameW) / 2 / stageW * 100).toFixed(4) + "%";
      frame.style.top = ((stageH - frameH) / 2 / stageH * 100).toFixed(4) + "%";
      frame.style.width = (frameW / stageW * 100).toFixed(4) + "%";
      frame.style.height = (frameH / stageH * 100).toFixed(4) + "%";
      frame.style.right = frame.style.bottom = "auto";
      preview.classList.toggle("cover-mode", isCover);
      if (isCover) {
        preview.height = Math.max(1, Math.min(76, Math.round(stageW / aspect)));
        preview.width = Math.max(1, Math.round(preview.height * aspect));
        preview.style.aspectRatio = aspect.toFixed(4);
        preview.setAttribute("aria-label", "背景预览");
        acceptBtn.textContent = "使用背景";
      } else {
        preview.width = 96;
        preview.height = 96;
        preview.style.aspectRatio = "";
        preview.setAttribute("aria-label", "图标预览");
        acceptBtn.textContent = "使用图标";
      }
    }
    function draw() {
      if (!source) return;
      const halfW = cropW / 2, halfH = cropH / 2;
      cx = clamp(cx, halfW, source.naturalWidth - halfW);
      cy = clamp(cy, halfH, source.naturalHeight - halfH);
      const scale = frameW / cropW;
      const ctx = stage.getContext("2d");
      ctx.clearRect(0, 0, stageW, stageH);
      if (isCover) {
        ctx.fillStyle = "#e0efe6";
        ctx.fillRect(0, 0, stageW, stageH);
      }
      ctx.drawImage(source, stageW / 2 - cx * scale, stageH / 2 - cy * scale, source.naturalWidth * scale, source.naturalHeight * scale);
      const thumb = preview.getContext("2d");
      thumb.clearRect(0, 0, preview.width, preview.height);
      if (isCover) {
        thumb.fillStyle = "#e0efe6";
        thumb.fillRect(0, 0, preview.width, preview.height);
      }
      thumb.imageSmoothingQuality = "high";
      thumb.drawImage(source, cx - halfW, cy - halfH, cropW, cropH, 0, 0, preview.width, preview.height);
      const z = baseW / cropW;
      zoom.value = z;
      el("book-scale").value = Math.round(100 * z) + "%";
    }
    function fitSource(z) {
      const sw = source.naturalWidth, sh = source.naturalHeight;
      if (sw / sh >= aspect) {
        baseH = sh;
        baseW = sh * aspect;
      } else {
        baseW = sw;
        baseH = sw / aspect;
      }
      cropW = baseW / z;
      cropH = baseH / z;
      draw();
    }
    function reset() {
      if (!source) return;
      cx = source.naturalWidth / 2;
      cy = source.naturalHeight / 2;
      fitSource(1);
    }
    function resizeCover(ratio) {
      if (!source || !isCover || ratio === aspect) return;
      const z = baseW / cropW;
      pointers.clear();
      configureLayout(true, ratio);
      // Keep the source-pixel focal point. draw() only shifts it at the edges.
      fitSource(z);
    }
    function open(image, options = {}) {
      const cover = options.mode === "cover";
      source = image;
      oldTitle = title.textContent;
      returnPanel = options.returnPanel || el(cover ? "book-backdrop-editor" : "book-category-editor");
      returnFocus = options.returnFocus || el(cover ? "book-upload-cover" : "book-upload-icon");
      activeAccept = options.onAccept || onAccept;
      configureLayout(cover, options.aspect);
      title.textContent = cover ? "裁剪账单背景" : "裁剪分类图标";
      if (returnPanel) returnPanel.hidden = true;
      panel.hidden = false;
      el("book-crop-error").textContent = "";
      reset();
      title.focus();
    }
    function cancel() {
      pointers.clear();
      source = null;
      for (const canvas of [stage, preview]) canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      panel.hidden = true;
      if (returnPanel) returnPanel.hidden = false;
      if (oldTitle != null) title.textContent = oldTitle;
      returnFocus?.focus?.({preventScroll:true});
    }
    function exportCropped() {
      if (!isCover) return encode(preview, false);
      const out = document.createElement("canvas");
      const scale = Math.min(1, 1280 / Math.max(cropW, cropH));
      const outW = Math.max(1, Math.round(cropW * scale));
      const outH = Math.max(1, Math.round(cropH * scale));
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext("2d");
      ctx.fillStyle = "#e0efe6";
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, cx - cropW / 2, cy - cropH / 2, cropW, cropH, 0, 0, outW, outH);
      return encode(out, true);
    }
    el("book-crop-reset").onclick = reset;
    el("book-crop-cancel").onclick = cancel;
    acceptBtn.onclick = () => {
      if (!source) return;
      try {
        const result = exportCropped();
        const cb = activeAccept;
        cancel();
        cb?.(result);
      } catch (error) {
        el("book-crop-error").textContent = error.message;
      }
    };
    zoom.oninput = () => {
      if (!source) return;
      const z = Math.max(1, Number(zoom.value) || 1);
      cropW = baseW / z;
      cropH = baseH / z;
      draw();
    };
    function gesture() {
      const [a,b] = pointers.values();
      if (!b) return {x:a.x,y:a.y,distance:1};
      return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
    }
    stage.onpointerdown = e => {
      if (e.button || pointers.size >= 2 || !source) return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    };
    stage.onpointermove = e => {
      if (!pointers.has(e.pointerId) || !source) return;
      const before = gesture();
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const after = gesture();
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const newW = clamp(cropW * before.distance / after.distance, baseW / Number(zoom.max), baseW);
      const newH = newW / aspect;
      const dx = rect.left + rect.width / 2, dy = rect.top + rect.height / 2;
      const frameCssW = rect.width * (frameW / stageW);
      const frameCssH = rect.height * (frameH / stageH);
      cx += ((before.x - dx) * cropW - (after.x - dx) * newW) / frameCssW;
      cy += ((before.y - dy) * cropH - (after.y - dy) * newH) / frameCssH;
      cropW = newW;
      cropH = newH;
      draw();
    };
    stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = e => pointers.delete(e.pointerId);
    stage.onkeydown = e => {
      if (!source) return;
      const stepX = cropW / (e.shiftKey ? 10 : 100);
      const stepY = cropH / (e.shiftKey ? 10 : 100);
      if (e.key === "ArrowLeft") cx += stepX;
      else if (e.key === "ArrowRight") cx -= stepX;
      else if (e.key === "ArrowUp") cy += stepY;
      else if (e.key === "ArrowDown") cy -= stepY;
      else return;
      e.preventDefault();
      draw();
    };
    return {open,cancel,resizeCover};
  }
  return {paths,libraries,tints,validImage,readImage,encode,bindCrop,bindCoverTone};
})();
