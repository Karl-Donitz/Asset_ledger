export const stockFactsInstructions = `对个股自主核实财报、实际派息、股价并判断分类。按以下共同规则给有依据的建议，资料不足以确定时说明缺项，不得补造数据。
成长：近三年营收复合增速≥15%且至少两年同比增长，或经常性每股盈利三年复合增速≥15%且经营利润改善。高研发投入（>5%）仅辅助，警惕并表、周期、低基数。
红利：最近三完整年度归母盈利为正、连续普通派息、同股种同币种过去12个月普通股息率≥3%，剔除特别股息。关注支付率、分红持续性、非金融企业现金流覆盖。行业、PE和波动率仅供参考。两者同时符合或无法判断返回 unknown。
若有可靠数字，第二行之后可逐行追加 JSON 证据，无数据字段省略。annual 记录含 kind、year、currency、revenue、eps（经常性每股收益）、netProfit、operatingProfit、rd、ordinaryDps、reportedEps、dividendCash、operatingCash、capex，按同一币种、同一单位记录。market 记录含 kind、date（YYYY-MM-DD）、currency、price、ordinaryDpsTtm。context 记录可含 financial（布尔）、distortion（增长失真的事实）。仅用检索所得数据。`;

const annualFields = ["revenue","eps","reportedEps","operatingProfit","netProfit","ordinaryDps","dividendCash","rd","operatingCash","capex"];
const present = value => typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1e13;
const complete = values => values.every(present);
const positive = values => complete(values) && values.every(value => value > 0);
const percent = value => (value * 100).toFixed(1) + "%";
const compound = (start,end) => (end / start) ** (1 / 3) - 1;
const sum = values => values.reduce((total,value) => total + value,0);
const text = value => typeof value === "string" ? value.trim().slice(0,120) : "";

function stockFacts(facts, today) {
  const year = today.getUTCFullYear();
  const fiscal = new Map();
  let market = null;
  let context = {};
  for (const {item,source} of facts) {
    if (item.kind === "annual" && Number.isInteger(item.year) && item.year >= year - 7 && item.year < year &&
        /^[A-Z]{3}$/.test(item.currency ?? "")) {
      const annual = fiscal.get(item.year) ?? {currency:item.currency,sources:[],conflicts:new Set()};
      if (annual.currency !== item.currency) continue;
      for (const field of annualFields) {
        const value = item[field];
        if (!present(value) || (["revenue","ordinaryDps","dividendCash","rd","capex"].includes(field) && value < 0) ||
            annual.conflicts.has(field)) continue;
        if (present(annual[field]) && Math.abs(annual[field] - value) > Math.abs(value) * 0.005) {
          delete annual[field];
          annual.conflicts.add(field);
        } else {
          annual[field] = value;
        }
      }
      annual.sources.push(source);
      fiscal.set(item.year,annual);
    }
    if (item.kind === "market" && /^\d{4}-\d\d-\d\d$/.test(item.date ?? "") &&
        /^[A-Z]{3}$/.test(item.currency ?? "") && positive([item.price]) &&
        present(item.ordinaryDpsTtm) && item.ordinaryDpsTtm >= 0) {
      const date = new Date(item.date + "T00:00:00Z");
      const age = (today - date) / 86400000;
      if (age >= 0 && age <= 31 && date.toISOString().slice(0,10) === item.date &&
          (!market || item.date > market.date)) market = {...item,source};
    }
    if (item.kind === "context") {
      context = {
        financial:typeof item.financial === "boolean" ? item.financial : context.financial,
        distortion:text(item.distortion) || context.distortion,
        milestone:text(item.milestone) || context.milestone,
        source
      };
    }
  }
  const latest = Math.max(...fiscal.keys());
  const annuals = latest >= year - 2 ? Array.from({length:6},(_,i) => fiscal.get(latest - i)) : [];
  return {annuals,latest,market,context};
}

function growthStyle(annuals, latest, context) {
  const period = annuals.slice(0,4).reverse();
  if (period.length !== 4 || !period[3] || period.some(year => year?.currency !== period[3].currency)) {
    return {state:null,note:"缺少连续四个完整财年的可比数据。"};
  }
  const revenue = period.map(year => year.revenue);
  const eps = period.map(year => year.eps);
  const profit = period.map(year => year.operatingProfit);
  const revenueGrowth = positive(revenue) ? compound(revenue[0],revenue[3]) : null;
  const epsGrowth = positive(eps) ? compound(eps[0],eps[3]) : null;
  const rises = revenue.slice(1).filter((value,i) => value > revenue[i]).length;
  const revenuePass = revenueGrowth !== null && revenueGrowth >= 0.15 - 1e-10 && rises >= 2;
  const epsPass = epsGrowth !== null && epsGrowth >= 0.15 - 1e-10 && complete(profit) && profit[3] > profit[0];
  if (!revenuePass && !epsPass) {
    if (context.milestone) return {state:null,note:"待确认成长。已披露进展：" + context.milestone};
    const sufficient = complete(revenue) && complete(eps) &&
      (epsGrowth === null || epsGrowth < 0.15 || complete(profit));
    return {state:sufficient ? false : null,note:sufficient ? "未达到成长门槛。" : "缺少可比营收、经常性每股收益或经营利润。"};
  }
  if (context.distortion) return {state:null,review:true,note:"需核对增长来源：" + context.distortion};
  const rd = period[3].rd;
  const rdRatio = present(rd) && revenue[3] > 0 ? rd / revenue[3] : null;
  const note = latest - 3 + "–" + latest + "财年" +
    (revenuePass ? "营收复合增速 " + percent(revenueGrowth) + "，" + rises + " 年同比增长" :
      "经常性每股收益复合增速 " + percent(epsGrowth) + "，经营利润改善") +
    (rdRatio !== null && rdRatio > 0.05 ? "，最新财年研发费用率 " + percent(rdRatio) : "") + "。";
  return {state:true,note,sources:period.flatMap(year => year.sources)};
}

function dividendStyle(annuals, market, context) {
  const recent = annuals.slice(0,3);
  const shares = recent.map(year => year?.ordinaryDps);
  const profits = recent.map(year => year?.netProfit);
  const yieldRatio = market ? market.ordinaryDpsTtm / market.price : null;
  if (shares.includes(0) || profits.some(value => present(value) && value <= 0) ||
      (yieldRatio !== null && yieldRatio < 0.03 - 1e-10)) {
    return {state:false,note:"未达到连续派息、正盈利或普通股息率门槛。",
      sources:[...recent.flatMap(year => year?.sources ?? []),...(market ? [market.source] : [])]};
  }
  if (recent.length !== 3 || !positive(shares) || !positive(profits) || !market) {
    const missing = [];
    if (recent.length !== 3 || !positive(shares) || !positive(profits)) missing.push("近三年普通派息或归母净利润");
    if (!market) missing.push("有日期的同股种价格与过去十二个月普通股息");
    return {state:null,note:"缺少" + missing.join("、") + "。"};
  }
  const dpsCuts = shares.some((value,index) => {
    const prior = recent[index + 1];
    return prior && present(prior.ordinaryDps) && recent[index].currency === prior.currency &&
      prior.ordinaryDps > 0 && value < prior.ordinaryDps * 0.8;
  });
  const payoutRates = annuals.slice(0,5).map(year =>
    year?.netProfit > 0 && present(year.dividendCash) ? year.dividendCash / year.netProfit :
    year?.reportedEps > 0 && present(year.ordinaryDps) ? year.ordinaryDps / year.reportedEps : null)
    .filter(present).sort((a,b) => a - b);
  const median = payoutRates.length >= 3 ?
    (payoutRates[Math.floor((payoutRates.length - 1) / 2)] + payoutRates[Math.floor(payoutRates.length / 2)]) / 2 : null;
  const flow = recent.map(year => year?.operatingCash);
  const capex = recent.map(year => year?.capex);
  const commonCurrency = recent.every(year => year.currency === recent[0].currency);
  const dividendCash = recent.map(year => year.dividendCash);
  const cashShortfall = context.financial === false && commonCurrency && complete(flow) && complete(capex) &&
    (sum(flow) - sum(capex) < (complete(dividendCash) ? sum(dividendCash) : 0));
  if (payoutRates.filter(value => value > 1).length >= 2 || cashShortfall || dpsCuts) {
    return {state:null,review:true,note:"达到红利门槛，需复核分红持续性（派息超盈利、现金流覆盖不足或每股股息明显下降）。"};
  }
  const fiveYears = annuals.slice(0,5).length === 5 && annuals.slice(0,5).every(year => year?.ordinaryDps > 0);
  const note = "近三年连续普通派息且归母净利润为正，" + market.date + " 普通股息率 " + percent(yieldRatio) +
    (median !== null && median >= 0.3 ? "，近 " + payoutRates.length + " 年支付率中位数 " + percent(median) : "") +
    (fiveYears ? "，连续五年普通派息" : "") + "。";
  return {state:true,note,sources:[market.source,...recent.flatMap(year => year.sources)]};
}

export function stockStyleResult(facts, categories, today = new Date()) {
  const root = categories.find(category => category.id === "securities" || category.path === "证券");
  const {annuals,latest,market,context} = stockFacts(facts,today);
  const growth = growthStyle(annuals,latest,context);
  const dividend = dividendStyle(annuals,market,context);
  const states = [growth,dividend];
  const chosen = growth.state === true && dividend.state === false ? growth :
    dividend.state === true && growth.state === false ? dividend : null;
  const family = chosen === growth ? ["growth","成长资产"] : ["dividend","红利资产"];
  const category = chosen && categories.find(item => item.id === family[0] ||
    item.path === [root?.path ?? "证券",family[1]].join(" / "));
  const evidence = chosen ? [chosen,...states.filter(style => style !== chosen)] : states;
  const sources = [...new Map(evidence.flatMap(style => style.sources ?? [])
    .map(source => [source.url,source])).values()].slice(0,4);
  const note = category ? chosen.note : states.every(style => style.state === true) ?
    "同时符合成长和红利门槛，请手动选择分类。" :
    chosen ? "已符合" + family[1] + "门槛，当前导入范围内没有该分类。" :
    states.map(style => style.note).join(" ");
  return {
    conflict:growth.state === true && dividend.state === true,
    review:Boolean(growth.review || dividend.review),
    canSuggest:states.some(style => style.state === null),
    excluded:["growth","dividend"].filter((id,index) => states[index].state === false),
    isStock:true,
    category:category?.id ?? root?.id ?? null,
    searchStatus:category ? "verified" : "style_review",
    searchReason:note,
    searchSource:sources[0] ?? null,
    searchSources:sources
  };
}
