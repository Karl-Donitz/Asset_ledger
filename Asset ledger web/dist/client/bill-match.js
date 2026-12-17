// All inference is offline. Model inputs are restricted to three text fields.
// The export's payment channel is a separate local lookup, not a model feature.
const billMatch = (() => {
  const seeds = {
    expense:{
      meals:"餐饮 美食 饭店 小吃 食堂 餐厅 外卖 肯德基 麦当劳 快餐 早餐 午餐 晚餐 火锅 烧烤 面馆 包子 汉堡 麻辣烫 美团外卖 饿了么",
      drinks:"咖啡 奶茶 茶饮 饮料 瑞幸 星巴克 蜜雪 甜品",snacks:"水果 零食 面包 烘焙 蛋糕",
      groceries:"买菜 菜场 生鲜 食材 鲜果 蔬菜 叮咚买菜 盒马",
      taxi:"滴滴 网约车 打车 出租车 租车 曹操出行 代驾 快车",
      transit:"公交 乘车 地铁 巴士 骑行 单车 轨道交通 公共交通",
      rail:"高铁 铁路 车票 火车 机票 航空 12306 长途",
      vehicle:"加油 停车 高速 通行费 充电桩 洗车 汽车 养车",
      rent:"房租 房贷 物业 租房",utility:"电费 水费 燃气 水电 煤气 暖气 供暖",
      supplies:"日用 家居 家具 洗衣 家装",phone:"话费 电信 移动通信 中国移动 联通 通讯 宽带",
      pets:"宠物 猫粮 狗粮",clothes:"服装 衣服 鞋帽 服饰",
      beauty:"理发 美容 美发 美妆 护肤 美甲",digital:"数码 电脑 手机配件 家电",
      shopping:"购物 商城 超市 便利 京东 淘宝 拼多多 天猫 百货 零售 快递 运费",
      film:"电影 影院 演出 演唱会",exercise:"运动 健身 游泳 瑜伽 羽毛球",
      fun:"娱乐 音乐 视频 游戏 网吧 会员 休闲 文化休闲",travel:"住宿 酒店 旅游 景区 民宿 旅行",
      books:"图书 书店 书籍 教材",tuition:"教育 培训 课程 网课",school:"学费 杂费 学杂费",
      medical:"医疗 医院 门诊 挂号 诊所 牙科 体检",medicine:"药店 药房 药物 药品",insurance:"保险 保费",
      gifts:"红包 礼金 随礼",social:"聚会 聚餐 请客",family:"孝敬 赡养",charity:"捐款 捐赠 公益",
      fees:"手续费 服务费",tax:"税款 缴税 税费"
    },
    income:{
      salary:"工资 薪资 薪酬 发薪",overtime:"加班",bonus:"奖金 绩效 年终奖",parttime:"兼职 稿费 劳务费",
      business:"经营 收款码 商家收款",investment:"投资 收益 理财收益 基金收益 零钱通收益 余额宝收益",
      interest:"利息 结息",dividend:"分红 股息",rental:"房租 租金",gift:"礼金 随礼",
      redpacket:"红包",resale:"二手 闲鱼 转卖",refund:"退款 退回 退还 退货",reimburse:"报销",prize:"中奖 彩票"
    }
  };
  const tokens = Object.fromEntries(Object.entries(seeds).map(([kind,classes]) =>
    [kind,Object.entries(classes).flatMap(([id,words])=>words.split(" ").map(word=>[id,word]))]));
  // Weakly supervised, smoothed token weights. Only aggregate counts from the
  // fixed vocabulary are retained. No receipt strings or bank identifiers.
  // 243 redacted samples, 147 unambiguous seed labels. Retain a field/token
  // pair with >=2 votes and >=80% agreement with the seed category.
  // Boost = 0.25 * log((votes+1)/(disagreements+1)), rounded to 2 decimals.
  const learned = {"expense":{"0休闲":["fun",0.64],"0文化休闲":["fun",0.64],"0红包":["gifts",0.27],"0美食":["meals",0.69],"0餐饮":["meals",0.69],"1便利":["shopping",0.66],"1汉堡":["meals",0.27],"1淘宝":["shopping",0.27],"1滴滴":["taxi",0.62],"1超市":["shopping",0.27],"1音乐":["fun",0.35],"1餐饮":["meals",0.27],"1麦当劳":["meals",0.4],"2会员":["fun",0.49],"2便利":["shopping",0.66],"2服务费":["fees",0.49],"2汉堡":["meals",0.58],"2购物":["shopping",0.66],"2超市":["shopping",0.27],"2运费":["shopping",0.27],"2麦当劳":["meals",0.49]},"income":{"0投资":["investment",1.07],"0红包":["redpacket",0.35],"2余额宝收益":["investment",1.07],"2收益":["investment",1.07]}};
  const norm = s => String(s||"").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu,"");
  function features({type,party,product}) {
    return [type,party,product].map(value=>norm(value).replace(/\d{5,}/g,""));
  }
  function predict(kind,fields,choices) {
    if (!tokens[kind]) return "";
    const values = features(fields);
    const scores = new Map();
    for (const [id,word] of tokens[kind]) {
      for (let i=0;i<values.length;i++) {
        if (!values[i].includes(word)) continue;
        const prior = [2.6,3,2.8][i] + Math.min(word.length,5)*.3;
        const weight = learned[kind]?.[i+word];
        const score = prior + (weight?.[0]===id ? weight[1] : 0);
        scores.set(id,Math.max(scores.get(id)||0,score));
      }
    }
    for (const item of choices) {
      const name = norm(item.name);
      if (name.length>=2 && values.some(v=>v.includes(name))) scores.set(item.id,6);
    }
    const ranked = [...scores].sort((a,b)=>b[1]-a[1]);
    if (!ranked.length || ranked[1] && ranked[0][1]-ranked[1][1]<.1) return "";
    return ranked[0][0];
  }
  const bankAliases = {中国建设银行:"建行",建设银行:"建行",工商银行:"工行",农业银行:"农行",中国银行:"中行",招商银行:"招行",交通银行:"交行",邮储银行:"邮储",中信银行:"中信",浦发银行:"浦发",兴业银行:"兴业",民生银行:"民生",光大银行:"光大",平安银行:"平安"};
  function accountName(value) {
    let name = norm(value);
    for (const [full,short] of Object.entries(bankAliases)) name = name.replace(full,short);
    if (/^(零钱|微信余额|微信钱包|微信支付零钱)$/.test(name)) return "微信零钱";
    return name.replace(/储蓄卡|借记卡|银行卡|信用卡|贷记卡|快捷支付|支付方式|尾号|来自/g,"");
  }
  function cardType(value) {
    if (/贷记卡|信用卡/.test(value)) return "credit";
    if (/储蓄卡|借记卡/.test(value)) return "debit";
    return "";
  }
  function matchAccount(value,accounts) {
    const key = accountName(value);
    if (key.length<2 || /[+＋]|组合支付/.test(value)) return "";
    const tail = key.match(/\d{4}$/)?.[0];
    const label = key.replace(/\d{4,}$/,"");
    const roles = ["零钱通","余额宝","支付宝余额","微信零钱","花呗"];
    const role = roles.find(r=>key.includes(r));
    const candidates = [];
    for (const [id,acct] of accounts) {
      const name = accountName(acct.name);
      if (cardType(value) && cardType(acct.name) && cardType(value)!==cardType(acct.name)) continue;
      if (!name || tail && /\d{4}/.test(name) && !name.includes(tail)) continue;
      let score = 0;
      if (name===key) score = 10;
      else if (role) {
        if (name.includes(role) && !(role==="微信零钱" && name.includes("零钱通"))) score = 6;
      } else if (label.length>=2 && name.includes(label)) score = 4;
      if (tail && name.includes(tail) && (score || !label)) score += 5;
      if (score) candidates.push({id,score});
    }
    candidates.sort((a,b)=>b.score-a.score);
    return candidates.length && candidates[0].score!==candidates[1]?.score ? candidates[0].id : "";
  }
  function channels(row,platform) {
    let method = row.method.replace(/^[-/]+$/,"");
    if (row.fund && /^(余额宝|零钱通)$/.test(row.fund)) method = row.fund;
    if (method==="余额" && platform==="支付宝") method = "支付宝余额";
    if (row.kind!=="transfer") {
      if (!method && row.kind==="income") method = /入零钱通/.test(row.status) ? "零钱通" : /入零钱/.test(row.status) ? "微信零钱" : "";
      return [method,""];
    }
    const desc = row.type+" "+row.product;
    if (/买入|申购|还款/.test(desc)) return [method,/花呗/.test(desc) ? "花呗" : ""];
    const fund = /零钱通/.test(desc) ? "零钱通" : /余额宝/.test(desc) ? "余额宝" :
      platform==="微信支付" ? "微信零钱" : platform==="支付宝" ? "支付宝余额" : "";
    const other = row.type.match(/(?:到|来自|至)([^,，;；]+)/)?.[1] || method;
    if (/转出|提现/.test(desc)) return [fund,other===fund ? "" : other];
    if (/转入|充值/.test(desc)) return [other===fund ? "" : other,fund];
    return [method,""];
  }

  async function digest(...parts) {
    if (!crypto.subtle) throw Error("请在应用、HTTPS 网页或本机 localhost 打开账本，以便安全核对重复流水。");
    const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(parts)));
    return Array.from(new Uint8Array(hash).slice(0,16),b=>b.toString(16).padStart(2,"0")).join("");
  }
  async function identify(platform,row) {
    const fields = {type:row.type,party:row.party,product:row.product};
    const parts = features(fields);
    const useful = parts.some(v=>v && !/^(商户消费|扫二维码付款|收款|收款方|交易|转账|付款|二维码收款|个人|其他)$/.test(v));
    const [from,to] = channels(row,platform);
    // Dedupe uses an order identifier if present. Keep it out of both inference
    // and the ledger. A fallback fingerprint never doubles as a learning key.
    const key = await digest(platform,...(row.order ? ["order",row.order] :
      ["row",row.at,row.type,row.party,row.product,row.method,row.kind,row.amount]));
    const pattern = row.fund ? await digest(platform,"yield",norm(row.fund)) :
      useful ? await digest(platform,...parts) : await digest(platform,"unknown",row.at,...parts);
    const pay = accountName(from) ? await digest(platform,"method",accountName(from),cardType(from)) : pattern;
    const dest = accountName(to) ? await digest(platform,"method",accountName(to),cardType(to)) : pattern;
    return {source:{platform,key,pattern,pay,dest},fields,from,to};
  }
  const hash = /^[a-f0-9]{32}$/;
  function cleanSource(data) {
    if (!data || !["微信支付","支付宝","账单"].includes(data.platform)) return;
    const {platform,key,pattern,pay,dest} = data;
    if ([key,pattern,pay,dest].every(s=>typeof s==="string" && hash.test(s))) {
      const members = Array.isArray(data.members) ? [...new Set(data.members.filter(s=>typeof s==="string" && hash.test(s)))].slice(0,10000) : [];
      return {platform,key,pattern,pay,dest,...(members.length ? {members} : {})};
    }
  }
  function cleanRules(data) {
    const rules = {};
    for (const [key,value] of Object.entries(data||{})) {
      if (!/^(expense|income|from|to)-[a-f0-9]{32}$/.test(key) || typeof value!=="string") continue;
      if (/^(from|to)-/.test(key) ? validPositionId(value) : /^[a-zA-Z0-9-]{1,48}$/.test(value)) rules[key] = value;
    }
    return rules;
  }
  function ruleKey(source,kind,field) {
    if (field==="categoryId") return kind+"-"+source.pattern;
    return field==="to" ? "to-"+source.dest : "from-"+source.pay;
  }
  function rememberEdit(book,previous,entry) {
    if (!previous?.source || !entry) return;
    entry.source = previous.source;
    const rules = book.rules;
    for (const field of ["categoryId","from","to"]) {
      const get = bill => field==="categoryId" ? bill.categoryId : field==="from" ? bill.account.id : bill.to?.id;
      if (get(entry) && get(previous)!==get(entry)) rules[ruleKey(entry.source,entry.kind,field)] = get(entry);
    }
  }
  return {predict,matchAccount,identify,cleanRules,cleanSource,ruleKey,rememberEdit};
})();
