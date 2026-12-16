const assetFolder = new URL("./ocr/", import.meta.url);
const primaryHeader = /持有金额|持仓金额|持仓市值|参考市值|当前市值|最新市值|持有市值|资产金额|资产市值|市值|金额|余额/g;
const otherHeader = /持有收益率|持仓收益率|累计收益率|持有收益|持仓收益|累计收益|浮动盈亏|当日盈亏|当日收益|持仓盈亏|持有份额|持仓份额|持有数量|成本金额|持仓成本|成本价|收益率|涨跌幅|涨跌|盈亏|收益|占比|比例|成本|价格|净值|份额|数量|代码/g;
const snapshotTotal = /^(?:账户|当前|我的|预估)?(?:总资产|总市值|总净值|总金额|总权益|资产总额|资产合计|总持仓|持仓总额|持仓总市值|资产总计|参考总市值|合计|总计|累计收益|持有收益|当日收益|浮动盈亏|持仓盈亏|总收益|今日盈亏|净资产)/;
const cashLabel = /^(?:可用资金|可用余额|现金余额|资金余额|人民币余额|可取资金|可用现金)/;
const amountLabel = /^(?:持有金额|持仓金额|持仓市值|参考市值|当前市值|最新市值|持有市值|资产金额|资产市值|市值|金额|余额)[:：]?$/;
const compact = text => text.normalize("NFKC").replace(/\s+/g, "");
const amountPattern = /[¥$€£]?\s*[+\-−]?\s*(?:\d{1,3}(?:\s*,\s*\d{3})+|\d+)(?:\s*\.\s*\d{1,2})?(?:\s*(?:万元|万|元))?/g;

// 中信保诚稳悦债券 2026 年三季报 §2.1、§4.4。
const wenyueName = /(?:中信(?:保诚)?|信诚)稳悦债券|^(?:(?:中信(?:保诚)?|信诚)稳悦|稳悦债券)[ACD]?$/;
const wenyueCode = /(?:^|[^0-9])(?:004102|004103|021266)(?![0-9])/;

const aliases = {
  cash:["现金","可用资金","可用余额","现金余额","资金余额","人民币余额","可取资金","可用现金","货币基金","余额宝","零钱","零钱通","现金管理"],
  longBond:["长期国债","长期债券","超长期国债","超长债","30年国债","30年期国债","二十年期国债","三十年期国债","长久期国债","中信保诚稳鸿","006011"],
  shortBond:["短期债券","短久期","超短债","短融","短期国债","短债基金","泰康悦享60天持有期债券","020807","020810"],
  dividend:["红利ETF","红利指数","中证红利","上证红利","红利50","南京高科","600064"],
  growth:["港互联网","中概互联"],
  lowVol:["红利低波ETF","红利低波动","低波红利","红利低波100","515450"],
  csi300:["沪深300ETF","沪深300指数","沪深300指增","HS300ETF","510300","510310"],
  gold:["黄金ETF","黄金基金","黄金联接","518880"],
  other:["报价式逆回购"]
};

function lineText(words, separator) {
  let text = "";
  const positions = [];
  for (const word of words) {
    if (text && separator) {
      text += separator;
      positions.push(word.bbox.x0);
    }
    const normalized = compact(word.text);
    const width = word.bbox.x1 - word.bbox.x0;
    for (let i = 0; i < normalized.length; i += 1) {
      text += normalized[i];
      positions.push(word.bbox.x0 + (i + .5) * width / normalized.length);
    }
  }
  return {text,positions};
}

function getLines(blocks) {
  const words = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph =>
    (paragraph.lines || []).flatMap(line => line.words || [])))
    .filter(word => word.text?.trim() && word.bbox && word.bbox.y1 > word.bbox.y0)
    .map(word => ({...word, height:word.bbox.y1 - word.bbox.y0, y:(word.bbox.y0 + word.bbox.y1) / 2}))
    .sort((a,b) => a.y - b.y || a.bbox.x0 - b.bbox.x0);
  const rows = [];
  for (const word of words) {
    const nearest = rows.slice(-4).find(row =>
      Math.abs(row.y - word.y) < .48 * Math.max(row.height, word.height));
    if (nearest) {
      const count = nearest.words.length;
      nearest.y = (nearest.y * count + word.y) / (count + 1);
      nearest.height = (nearest.height * count + word.height) / (count + 1);
      nearest.words.push(word);
    } else {
      rows.push({words:[word], y:word.y, height:word.height});
    }
  }
  return rows.map(row => {
    const ordered = row.words.sort((a,b) => a.bbox.x0 - b.bbox.x0);
    return {...row, words:ordered, ...lineText(ordered," "),
      confidence:ordered.reduce((sum,word) => sum + (word.confidence ?? 100),0) / ordered.length};
  });
}

function headerColumns(line) {
  const {text,positions} = lineText(line.words,"");
  const columns = [];
  // Match specific competing headings before generic terms such as “金额”.
  for (const [pattern, amount] of [[otherHeader,false],[primaryHeader,true]]) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length - 1;
      if (!columns.some(column => start <= column.end && end >= column.start)) {
        columns.push({amount,start,end,x:(positions[start] + positions[end]) / 2});
      }
    }
  }
  return columns.sort((a,b) => a.x - b.x);
}

function numberSpans(line) {
  const {text,positions} = line;
  const amounts = [];
  for (const match of text.matchAll(amountPattern)) {
    const raw = compact(match[0]);
    const left = match.index + match[0].search(/\S/);
    const right = match.index + match[0].length - 1;
    const before = text.slice(0,left);
    const trailing = text.slice(right + 1);
    const attached = /[A-Za-z\d.]$/.test(before) || /^[A-Za-z\d.]/.test(trailing);
    if (attached || /^[%‰]/.test(trailing.trimStart()) || /^\d{1,4}[-/:]\d/.test(text.slice(left))) continue;
    const foreign = /^[$€£]/.test(raw) || /(?:USD|HKD|JPY|EUR)$/i.test(before.trim());
    const mantissa = Number(raw.replace(/[¥$€£,元万]/g,"").replace("−","-"));
    const cents = Math.round(mantissa * (raw.includes("万") ? 1000000 : 100));
    if (!Number.isSafeInteger(cents) || cents < 0) continue;
    const x = (positions[left] + positions[right]) / 2;
    amounts.push({cents,x,left,marked:/[¥$€£元万]/.test(raw),money:/[¥$€£元万,.]/.test(raw),foreign,
      change:raw.includes("+"),
      possibleCode:/^\d{6}$/.test(raw)});
  }
  return amounts;
}

function nearestColumn(columns, x) {
  return columns.reduce((best,column) => Math.abs(x - column.x) < Math.abs(x - best.x) ? column : best);
}

function labelText(text) {
  return text
    .replace(/^(?:[+\-]?\d[\d,.]*%\s*)+/,"")
    .replace(/\b(?:RMB|CNY)\b/gi,"")
    .trim();
}

function usableLabel(text) {
  const label = compact(text);
  if (/^\d{6}$/.test(label)) return true;
  return /[\p{Script=Han}A-Za-z]/u.test(label) && !snapshotTotal.test(label) && !amountLabel.test(label) &&
    !/^(?:持仓|持有|基金|证券|资产|名称|产品|股票|债券|交易|当前|行情|余额)(?:明细|列表|详情|单位|名称|简称)?$/.test(label);
}

function rowText(row) {
  return compact(row.text);
}

function rowRegion(row, start, end) {
  const words = row.words.filter(word => {
    const center = (word.bbox.x0 + word.bbox.x1) / 2;
    return center >= start && center <= end;
  });
  if (!words.length) return null;
  return {
    ...row,
    words,
    ...lineText(words," "),
    confidence:words.reduce((sum,word) => sum + (word.confidence ?? 100),0) / words.length
  };
}

function displayedMoney(row) {
  if (!row) return null;
  const text = rowText(row);
  if (!/^¥?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}(?:元)?$/.test(text)) return null;
  return numberSpans(row)[0] ?? null;
}

function fieldCandidate(label, value, amount, title = value) {
  const reliable = value.confidence >= 65 && title.confidence >= 65;
  return {
    label,
    raw:value.text,
    amount:amount.cents,
    alternatives:[amount.cents],
    note:reliable ? "" : "文字识别清晰度较低，请核对。",
    reliable
  };
}

function firstColumnEnd(header) {
  const headings = headerColumns(header);
  const first = headings.find(column => column.amount);
  const second = first && headings.find(column => !column.amount && column.x > first.x);
  return second ? first.x + (second.x - first.x) * .65 : null;
}

function galaxyHoldings(rows) {
  const title = rows.find(row => /持仓股/.test(rowText(row)));
  const header = title && rows.find(row => row.y > title.y && /市值.*盈亏.*(?:持仓|现价)/.test(rowText(row)));
  if (!header || !rows.some(row => row.y < title.y && /银河证券/.test(rowText(row)))) return null;
  const end = firstColumnEnd(header);
  if (end === null) return {candidates:[]};
  const candidates = [];
  let name = null;
  for (const row of rows) {
    if (row.y <= header.y) continue;
    if (/查看已清仓|持仓管理|批量买入|批量卖出/.test(rowText(row))) break;
    const cell = rowRegion(row,0,end);
    if (!cell) continue;
    const amount = displayedMoney(cell);
    if (amount) {
      if (name && row.y - name.y <= 2.6 * Math.max(header.height,name.height)) {
        candidates.push({...fieldCandidate(rowText(name),cell,amount,name),type:"stock"});
      }
      name = null;
    } else {
      name = usableLabel(cell.text) ? cell : null;
    }
  }

  // These two adjacent amount slots directly above “持仓股” are total market value and available funds.
  const width = Math.max(...rows.map(row => row.words.at(-1).bbox.x1));
  const summary = rows.filter(row => row.y < title.y && title.y - row.y <= title.height * 6)
    .map(row => {
      const total = rowRegion(row,0,end);
      const cash = rowRegion(row,end,width * .62);
      return {total:displayedMoney(total),available:displayedMoney(cash),cash};
    }).find(row => row.total && row.available);
  if (!summary) return {candidates};
  const holdingsAmount = candidates.reduce((sum,entry) => sum + entry.amount,0);
  const gap = summary.total.cents - holdingsAmount;
  const notice = gap ? "已识别持仓市值与顶部总市值相差 ¥" +
    (Math.abs(gap) / 100).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2}) + "，请核对截图范围。" : "";
  if (gap > 0 && candidates.length) {
    candidates.push({
      label:"市值差额（核对报价式逆回购）",
      raw:"顶部总市值 − 已识别持仓市值",
      amount:gap,
      alternatives:[gap],
      note:"确认这笔差额来自报价式逆回购后，可勾选并归入证券 · 其它。",
      reliable:false
    });
  }
  return {
    candidates:[fieldCandidate("证券账户可用资金",summary.cash,summary.available),...candidates],
    notice
  };
}

const holdingDecoration = /^(?:基金[”"·]*(?:稳健理财|进阶理财|基金)|稳健理财|进阶理财|灵活取用|占比|你关心的|宜搭配|以上按照|本页面)/;

function alipayHoldings(rows) {
  const header = rows.find(row => /名称[/／]?金额.*日收益.*持有收益/.test(rowText(row)));
  if (!header || !rows.some(row => row.y < header.y && /全部持有/.test(rowText(row)))) return null;
  const end = firstColumnEnd(header);
  if (end === null) return {candidates:[]};
  const candidates = [];
  let name = null;
  for (const row of rows) {
    if (row.y <= header.y) continue;
    const text = rowText(row);
    const left = rowRegion(row,0,end);
    if (!left) continue;
    const amount = displayedMoney(left);
    if (amount) {
      if (name && row.y - name.y <= 3.7 * Math.max(header.height,name.height)) {
        candidates.push({...fieldCandidate(rowText(name),left,amount,name),type:"fund"});
      }
      name = null;
      continue;
    }
    if (!holdingDecoration.test(text)) {
      name = usableLabel(text) && /^[\p{Script=Han}A-Z]/u.test(text) ? row : null;
    }
  }
  return {candidates};
}

function wechatWallet(rows) {
  if (!rows.some(row => /钱包.*账单/.test(rowText(row))) ||
      !rows.some(row => /银行卡/.test(rowText(row)))) return null;
  const width = Math.max(...rows.map(row => row.words.at(-1).bbox.x1));
  const candidates = [];
  for (const row of rows) {
    const label = rowRegion(row,0,width * .48)?.text.match(/零\s*钱\s*(通)?/);
    if (!label) continue;
    const right = rowRegion(row,width * .59,width);
    const amount = displayedMoney(right);
    if (amount) candidates.push(fieldCandidate(label[1] ? "零钱通" : "零钱",right,amount,row));
  }
  return {candidates};
}

const bankName = /建设[^\p{Script=Han}\d]{0,6}银行/u;
const bankBalance = /可用余[额額](?:\(?元\)?)?|余[额額]\(?元\)?/;
const bankFooter = /明细|转账|扫码办|买理财|充值|提现/;
const hiddenBankBalance = /点击查询|点击查看余额|余额查询|余额隐藏/;
const bankCardNumber = /查看卡号|卡号尾号|(?:银行|银行卡|储蓄卡)\D{0,4}\(\d{4,8}\)/;

function bankField(candidate, row) {
  return {...candidate, bankPosition:{
    y:row.y,height:row.height,
    left:row.words[0].bbox.x0,
    right:row.words.at(-1).bbox.x1
  }};
}

function locateText(row, pattern) {
  const {text,positions} = lineText(row.words,"");
  const hit = pattern.exec(text);
  return hit ? {
    row,
    start:positions[hit.index],
    end:positions[hit.index + hit[0].length - 1]
  } : null;
}

function amountsBelowBankLabel(rows, anchor, card) {
  const start = anchor.start - anchor.row.height * 1.55;
  const end = anchor.start + Math.max((anchor.end - anchor.start) * 2.7, anchor.row.height * 8);
  const inline = rowRegion(anchor.row,anchor.end + anchor.row.height * .6,end);
  const choices = [{value:inline,amount:displayedMoney(inline)}];
  for (const row of rows) {
    if (row.y <= anchor.row.y || row.y - anchor.row.y > Math.max(row.height,anchor.row.height) * 2.85) continue;
    const value = rowRegion(row,start,end);
    const amount = displayedMoney(value);
    if (amount) choices.push({value,amount});
  }
  const visible = choices.filter(choice => choice.amount);
  const entry = visible[0];
  return entry && visible.length === 1 ?
    bankField(fieldCandidate("建设银行 · 第 " + card + " 张卡可用余额",entry.value,entry.amount,anchor.row),entry.value) : null;
}

function amountsInsideBankCard(rows, heading, footer, card) {
  if (!heading || !footer) return null;
  const title = heading.row;
  const start = heading.start - title.height * 1.6;
  const end = heading.start + title.height * 7.5;
  const threshold = title.y + (footer.y - title.y) * .36;
  const found = [];
  for (const row of rows) {
    if (row.y < threshold) continue;
    const field = rowRegion(row,start,end);
    const amount = displayedMoney(field);
    if (amount) found.push({field,amount});
  }
  if (found.length !== 1) return null;
  const {field,amount} = found[0];
  return bankField({
    ...fieldCandidate("建设银行 · 第 " + card + " 张卡可用余额候选",field,amount,title),
    note:"根据卡片内的金额位置匹配，请核对这是可用余额。",
    reliable:false
  },field);
}

function constructionBank(rows, force = false) {
  const sorted = rows.slice().sort((a,b) => a.y - b.y);
  const headings = sorted.map(row => locateText(row,bankName)).filter(Boolean);
  const signals = sorted.some(row => /账户总览|储蓄卡|龙卡通|建行钱包/.test(rowText(row)) ||
    bankBalance.test(rowText(row)) || bankCardNumber.test(rowText(row)));
  const bankIdentified = headings.length > 0 || sorted.some(row => /龙卡通|建行钱包/.test(rowText(row)));
  if (!force && !(bankIdentified && signals)) return null;

  const anchors = sorted.map(row => locateText(row,bankBalance)).filter(Boolean);
  const starts = headings.length ? headings : anchors;
  const candidates = [];
  let missing = 0;
  starts.forEach((start,index) => {
    const next = starts[index + 1]?.row.y ?? Infinity;
    const inside = sorted.filter(row => row.y > start.row.y && row.y < next);
    const footerIndex = inside.findIndex(row => bankFooter.test(rowText(row)));
    const body = footerIndex < 0 ? inside : inside.slice(0,footerIndex);
    if (body.some(row => hiddenBankBalance.test(rowText(row)))) return;
    const anchor = headings.length ?
      anchors.find(anchor => body.includes(anchor.row)) : start;
    const candidate = anchor ?
      amountsBelowBankLabel(body,anchor,index + 1) :
      amountsInsideBankCard(body,start,inside[footerIndex],index + 1);
    if (candidate) candidates.push(candidate);
    else missing += 1;
  });
  return {
    candidates, layout:"ccb", missing,
    notice:missing ? "有 " + missing + " 张建行卡的可用余额未能读清，可查看原图或补录。" : ""
  };
}

function bankReviewRequired(entry) {
  return {...entry,amount:null,reliable:false,note:"这笔余额仅在一次识别中读到，请对照原图核对。"};
}

function readBankFieldAgain(entry, rows) {
  const field = entry.bankPosition;
  const alternatives = [];
  for (const row of rows) {
    if (Math.abs(row.y - field.y) >= Math.max(row.height,field.height) * .8) continue;
    const cell = rowRegion(row,field.left - field.height * .3,field.right + field.height * .3);
    const amount = displayedMoney(cell);
    if (amount) {
      const reading = fieldCandidate(entry.label,cell,amount);
      alternatives.push(bankField({...reading,reliable:entry.reliable && reading.reliable,
        note:entry.note || reading.note},cell));
    }
  }
  return alternatives.length === 1 ? alternatives[0] : null;
}

function compareBankPasses(first, second, retryRows) {
  const unpaired = second.candidates.slice();
  const candidates = first.candidates.map(entry => {
    const position = entry.bankPosition;
    const match = unpaired.findIndex(({bankPosition:other}) =>
      Math.abs(other.y - position.y) < Math.max(position.height,other.height) * .8);
    const alternate = match < 0 ? readBankFieldAgain(entry,retryRows) : unpaired.splice(match,1)[0];
    if (!alternate) return bankReviewRequired(entry);
    if (entry.amount === alternate.amount) return entry.reliable ? entry : alternate;
    return {
      ...entry,
      amount:null,
      alternatives:[entry.amount,alternate.amount],
      note:"两次识别读到不同金额，请对照原图填写。",
      reliable:false
    };
  });
  candidates.push(...unpaired.map(bankReviewRequired));
  candidates.sort((a,b) => a.bankPosition.y - b.bankPosition.y);
  const missing = Math.min(first.missing,second.missing);
  return {
    candidates,layout:"ccb",missing,
    notice:missing ? "有 " + missing + " 张建行卡的可用余额未能读清，可查看原图或补录。" : ""
  };
}

function genericCandidates(rows) {
  const heading = rows.slice(0,18).map(row => compact(row.text)).join(" ");
  const type = /股票持仓|总市值|持仓市值|证券名称|持仓\/可用|股票名称/.test(heading) ? "stock" :
    /基金持仓|基金名称|持有基金|我的基金/.test(heading) ? "fund" : "";
  let columns = [];
  let previousLabel = null;
  const result = [];
  for (const row of rows) {
    const amounts = numberSpans(row);
    const plain = compact(row.text);
    if (snapshotTotal.test(plain) || bankCardNumber.test(plain)) {
      previousLabel = null;
      continue;
    }
    if (!amounts.some(amount => amount.money || !amount.possibleCode)) {
      const headings = headerColumns(row);
      if (headings.some(column => column.amount)) {
        columns = headings;
        continue;
      }
    }
    const left = row.words[0].bbox.x0;
    const right = row.words.at(-1).bbox.x1;
    const decorated = amounts.some(amount => amount.money);
    const isCash = cashLabel.test(plain);
    const values = amounts.filter(amount => {
      if (isCash) return true;
      if (columns.length >= 2) return nearestColumn(columns,amount.x).amount;
      if (amount.money) return true;
      if (amount.possibleCode && amount.x < left + (right - left) * .5) return false;
      return !decorated && amount.x > left + row.height * 1.7;
    });
    const firstAmount = values.at(0);
    let label = labelText(firstAmount ? row.text.slice(0,firstAmount.left) : row.text);
    if (amountLabel.test(compact(label))) label = "";
    if (!usableLabel(label) && firstAmount && previousLabel &&
        row.y - previousLabel.y < Math.max(previousLabel.height,row.height) * 3.2) {
      label = previousLabel.text + (label ? " " + label : "");
    }
    if (!firstAmount) {
      previousLabel = usableLabel(label) && !amounts.some(amount => amount.money) ? {text:label,y:row.y,height:row.height} : null;
      continue;
    }
    previousLabel = null;
    if (!usableLabel(label)) continue;
    const explicitlyMarked = values.filter(amount => amount.marked);
    const chosen = values.length === 1 ? values[0] : explicitlyMarked.length === 1 ? explicitlyMarked[0] : null;
    const foreign = values.some(amount => amount.foreign);
    const possibleChange = chosen?.change && columns.length < 2 && !isCash;
    result.push({
      label,
      type:isCash ? "cash" : type,
      raw:row.text,
      amount:foreign ? null : chosen?.cents ?? null,
      alternatives:foreign ? [] : [...new Set(values.map(amount => amount.cents))],
      note:foreign ? "可能是外币，请手动填写人民币金额。" :
        !chosen ? "这一行有多个金额，请核对持有金额。" :
        possibleChange ? "金额带有正号，请核对是持有金额还是收益。" :
        row.confidence < 65 ? "文字识别清晰度较低，请核对。" : "",
      reliable:!foreign && Boolean(chosen) && !possibleChange && row.confidence >= 65
    });
  }
  return result;
}

function extractScreenshot(blocks) {
  const rows = getLines(blocks);
  return galaxyHoldings(rows) ?? alipayHoldings(rows) ?? wechatWallet(rows) ??
    constructionBank(rows) ?? {candidates:genericCandidates(rows)};
}

export function extractCandidates(blocks) {
  return extractScreenshot(blocks).candidates;
}

function matchCategoryName(name, categories) {
  const growth = categories.find(category => category.id === "growth" || category.ocrParent?.id === "growth");
  if (name === "互联网" && growth) return growth.id;
  const scores = categories.map(category => {
    const terms = [category.name, ...(aliases[category.id] || [])];
    if (category.ocrParent) terms.push(category.ocrParent.name,...(aliases[category.ocrParent.id] || []));
    const matched = terms.map(term => compact(term).toUpperCase()).filter(term => {
      if (/^\d+$/.test(term)) return new RegExp("(^|[^0-9])" + term + "([^0-9]|$)").test(name);
      return term.length >= 2 ? name.includes(term) : name === term;
    });
    return {id:category.id, score:Math.max(0,...matched.map(term => term.length))};
  }).sort((a,b) => b.score - a.score);
  return scores[0]?.score > (scores[1]?.score ?? 0) ? scores[0].id : "";
}

export function importAssetInfo(row, categories) {
  const label = compact(row.label).toUpperCase();
  const codeMatch = row.label.normalize("NFKC").trim().match(/(?:^|[·•(]|\s)\s*(\d{5,6})(?:\.[A-Z]{2})?\)?$/i);
  const symbol = compact(row.symbol || codeMatch?.[1] || "").toUpperCase();
  const code = symbol.split(".")[0];
  const fund = /ETF|LOF|基金|联接|指数增强|(?:混合|指数|债券|短债|纯债|持有期)[ACDEFIY]$/.test(label) ||
    ["fund","etf"].includes(row.type) || /\.OF$/.test(symbol);
  const pinnedDividend = /南京高科/.test(label) || code === "600064";
  const isStock = (row.type === "stock" || pinnedDividend) && !fund;
  const cash = ["cash","card","demand","deposit"].includes(row.type) ||
    /银行卡|借记卡|储蓄卡|信用卡|卡号|尾号|零钱|余额宝|可用资金|钱包|定期存款|定存|活期|存款|现金余额|账户余额|可用余额|人民币余额|资金余额|可取资金|^现金$|^可用$/.test(label) ||
    (!fund && /存单|可用现金/.test(label)) ||
    (!isStock && !fund && /银行.*(?:卡|余额|账户|\d{4}$)/.test(label));
  const gold = !fund && (row.type === "gold" || /^(?:实物|积存|账户|纸|投资|银行|上海)?黄金(?:余额|资产|持仓|积存|账户|存款|金条)?$|积存金|金条/.test(label));
  let preset = "";
  if (cash || gold) {
    const preferred = gold ? ["黄金"] : /定存|定期|存单/.test(label) || row.type === "deposit"
      ? ["定期存款","定存","存款"] : /活期/.test(label) || row.type === "demand" ? ["活期存款","活期","存款"] :
        row.type === "card" || /银行卡|借记卡|储蓄卡/.test(label) ? ["银行卡","现金"] : ["现金"];
    preset = preferred.map(name => categories.find(node => node.name === name)).find(Boolean)?.id ||
      categories.find(node => node.id === (gold ? "gold" : "cash"))?.id || "";
    return {preset,product:null};
  }
  if (pinnedDividend) preset = "dividend";
  if (/报价式逆回购/.test(label)) return {preset:"other",product:null};
  if (/账户|帐户|余额|转账|手机号码|卡号|尾号|银行卡|(?:\d[ -]?){7,}|[*＊]{2,}/.test(label)) return {preset,product:null};
  const type = fund ? (/ETF/.test(label) || row.type === "etf" ? "etf" : "fund") :
    isStock || (!row.online && (/^\d{5,6}$/.test(code) || /-[WH]$/.test(label))) ? "stock" : "";
  if (!type) return {preset,product:null};
  const name = (row.publicName || row.label).normalize("NFKC").trim().replace(/\s+/g," ");
  if (!name || name.length > 80 || /(?:\d[ -]?){7,}|银行卡|尾号|账户|余额|卡号/.test(name) ||
      !/^[\p{Script=Han}A-Za-z0-9 ()·.&+_/-]+$/u.test(name)) return {preset,product:null};
  const safeCode = /^(?:\d{4,6}(?:\.[A-Z]{2})?|[A-Z][A-Z0-9.-]{0,9})$/.test(symbol) ? symbol : "";
  return {preset,product:{name,symbol:safeCode,type}};
}

export function suggestCategory(label, categories, {symbol = "", reportedCategory = "", searchStatus = ""} = {}) {
  const name = compact(label).toUpperCase();
  const code = compact(symbol ?? "").toUpperCase();
  if (wenyueName.test(name) || wenyueCode.test(name) || wenyueCode.test(code)) {
    return categories.find(category => category.id === "longBond" || category.ocrParent?.id === "longBond")?.id ?? "";
  }
  const accepted = categories.some(category => category.id === reportedCategory) ? reportedCategory : "";
  if (searchStatus === "verified") return accepted;
  return matchCategoryName(name,categories) || (code && matchCategoryName(code,categories)) || accepted;
}

async function loadEngine() {
  if (globalThis.Tesseract) return;
  await new Promise((resolve,reject) => {
    const script = document.createElement("script");
    script.src = new URL("tesseract.min.js",assetFolder).href;
    script.onload = resolve;
    script.onerror = () => reject(new Error("OCR module unavailable"));
    document.head.append(script);
  });
}

async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const scale = Math.min(Math.max(1,1100 / width), 1600 / width, 4600 / height, Math.sqrt(6000000 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1,Math.round(width * scale));
    canvas.height = Math.max(1,Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readScreenshot(file, report, signal) {
  signal.throwIfAborted();
  let worker;
  let rejectAbort;
  let rejectWorker;
  const aborted = new Promise((resolve,reject) => { rejectAbort = reject; });
  const failed = new Promise((resolve,reject) => { rejectWorker = reject; });
  const stop = () => rejectAbort(signal.reason);
  const interruptible = promise => Promise.race([promise, aborted, failed]);
  signal.addEventListener("abort",stop,{once:true});
  try {
    const canvas = await interruptible(prepareImage(file));
    await interruptible(loadEngine());
    const creation = globalThis.Tesseract.createWorker("chi_sim+eng",1,{
      workerPath:new URL("worker.min.js",assetFolder).href,
      corePath:assetFolder.href,
      langPath:new URL("lang",assetFolder).href,
      workerBlobURL:false,
      errorHandler:error => rejectWorker(new Error(String(error))),
      logger:event => { if (!signal.aborted) report(event.status,event.progress); }
    });
    void creation.then(value => { if (signal.aborted) void value.terminate(); }, () => {});
    worker = await interruptible(creation);
    await interruptible(worker.setParameters({tessedit_pageseg_mode:"11",preserve_interword_spaces:"1"}));
    const {data} = await interruptible(worker.recognize(canvas,{}, {blocks:true,text:true}));
    const result = extractScreenshot(data.blocks);
    if (result.layout === "ccb") {
      try {
        await interruptible(worker.setParameters({tessedit_pageseg_mode:"6"}));
        const {data:retry} = await interruptible(worker.recognize(canvas,{}, {blocks:true,text:true}));
        const retryRows = getLines(retry.blocks);
        const alternate = constructionBank(retryRows,true);
        return {...compareBankPasses(result,alternate,retryRows),text:result.candidates.length ? data.text : retry.text};
      } catch (error) {
        signal.throwIfAborted();
        return {...result,candidates:result.candidates.map(bankReviewRequired),text:data.text};
      }
    }
    return {...result,text:data.text};
  } finally {
    signal.removeEventListener("abort",stop);
    if (worker) await worker.terminate();
  }
}
