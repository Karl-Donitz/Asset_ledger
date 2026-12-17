// Offline readers for official transaction exports. No workbook code, formulas,
// external links or HTML are executed. Read only worksheet cells and strings.
const billFile = (() => {
  const limit = 16*1024*1024;
  const invalid = () => Error("无法读取文件。请先解压官方账单，选择未加密的 XLSX 或 CSV 文件。");
  function csv(bytes) {
    let data;
    try { data = new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
    catch { data = new TextDecoder("gb18030").decode(bytes); }
    const header = data.split(/\r?\n/,100).find(line => /交易时间|交易创建时间/.test(line) && line.includes("金额"));
    const separator = header?.includes("\t") && !header.includes(",") ? "\t" : ",";
    const rows = [];
    let row = [], value = "", quoted = false;
    for (let i=0;i<=data.length;i++) {
      const c = i === data.length ? "\n" : data[i];
      if (c === '"') {
        if (quoted && data[i+1] === '"') { value += '"'; i++; }
        else if (quoted || !value.trim()) quoted = !quoted;
        else value += c;
      } else if (!quoted && (c === separator || c === "\n" || c === "\r")) {
        row.push(value.trim());
        value = "";
        if (c !== separator) {
          if (row.some(Boolean)) rows.push(row);
          row = [];
          if (c === "\r" && data[i+1] === "\n") i++;
        }
      } else value += c;
      if (row.length > 256 || rows.length > 10200 || value.length > 65536) throw invalid();
    }
    if (quoted) throw invalid();
    return rows;
  }

  function workbook(bytes) {
    const view = new DataView(bytes.buffer);
    const u16 = i => view.getUint16(i,true), u32 = i => view.getUint32(i,true);
    const decoder = new TextDecoder();
    let end = bytes.length-22;
    while (end>=0 && end>=bytes.length-65557 && u32(end)!==0x06054b50) end--;
    if (end<0 || u32(end)!==0x06054b50 || u16(end+10)>2048) throw invalid();
    const parts = new Map();
    let pos = u32(end+16), budget = 32*1024*1024;
    for (let n=0;n<u16(end+10);n++) {
      if (u32(pos)!==0x02014b50 || u16(pos+8)&1) throw invalid();
      const length = u16(pos+28);
      const path = decoder.decode(bytes.subarray(pos+46,pos+46+length));
      parts.set(path,{method:u16(pos+10),size:u32(pos+24),compressed:u32(pos+20),offset:u32(pos+42)});
      pos += 46+length+u16(pos+30)+u16(pos+32);
    }
    async function xml(path) {
      const {method,size,compressed,offset} = parts.get(path);
      const start = offset+30+u16(offset+26)+u16(offset+28);
      if (u32(offset)!==0x04034b50 || start+compressed>bytes.length || (budget-=size)<0) throw invalid();
      let data = bytes.subarray(start,start+compressed);
      if (method===8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const reader = stream.getReader();
        let count = 0;
        data = new Uint8Array(size);
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          if (count+value.length>size) { await reader.cancel(); throw invalid(); }
          data.set(value,count);
          count += value.length;
        }
        if (count!==size) throw invalid();
      } else if (method!==0 || size!==compressed) throw invalid();
      const source = decoder.decode(data);
      if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw invalid();
      const doc = new DOMParser().parseFromString(source,"application/xml");
      if (doc.querySelector("parsererror")) throw invalid();
      return doc;
    }
    return {parts,xml};
  }

  const fields = {
    when:["交易时间","交易创建时间","付款时间","交易日期","时间"],
    type:["交易类型","交易分类","类型","交易类别","分类"],
    party:["交易对方","对方名称","商户名称","交易对象"],
    product:["商品","商品说明","商品名称","商品描述","交易说明","摘要"],
    direction:["收/支","收支","收支类型","收支方向","收入/支出"],
    amount:["金额(元)","金额","交易金额(元)","交易金额","金额(人民币)"],
    method:["支付方式","收/付款方式","收付款方式","付款方式","支付渠道"],
    status:["当前状态","交易状态","状态"], order:["交易单号","交易订单号","交易号","订单号","交易流水号"]
  };
  const tidy = v => String(v??"").normalize("NFKC").trim();
  function locate(rows) {
    for (let index=0;index<Math.min(rows.length,100);index++) {
      const header = rows[index].map(v=>tidy(v).replace(/\s/g,""));
      const columns = {};
      for (const [key,labels] of Object.entries(fields)) columns[key] = labels.map(s=>header.indexOf(s)).find(i=>i>=0);
      if (["when","direction","amount"].every(k=>columns[k]!=null) && (columns.party!=null || columns.product!=null)) {
        const platform = header.some(v=>["交易订单号","交易分类","收/付款方式","交易号"].includes(v)) ? "支付宝" :
          header.includes("交易单号") || header.includes("当前状态") ? "微信支付" : "账单";
        return {index,columns,platform};
      }
    }
    return null;
  }

  async function xlsx(bytes) {
    const {parts,xml} = workbook(bytes);
    const richText = node => Array.from(node.querySelectorAll("t"),t=>t.textContent).join("");
    const strings = parts.has("xl/sharedStrings.xml") ?
      Array.from((await xml("xl/sharedStrings.xml")).querySelectorAll("si"),richText) : [];
    const date1904 = parts.has("xl/workbook.xml") &&
      /^(1|true)$/.test((await xml("xl/workbook.xml")).querySelector("workbookPr")?.getAttribute("date1904"));
    for (const path of parts.keys()) {
      if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(path)) continue;
      const sheet = await xml(path);
      const rows = [];
      for (const row of sheet.querySelectorAll("sheetData row")) {
        const values = [];
        for (const cell of row.querySelectorAll("c")) {
          const col = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          const i = col ? Array.from(col).reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1 : values.length;
          if (i>255 || cell.querySelector("f")) continue;
          const raw = cell.querySelector("v")?.textContent || "";
          const type = cell.getAttribute("t");
          values[i] = type==="s" ? strings[Number(raw)] || "" : type==="inlineStr" ? richText(cell) : raw;
        }
        if (values.some(Boolean)) rows.push(values);
        if (rows.length>10200) throw invalid();
      }
      if (locate(rows)) return {rows,date1904};
    }
    return {rows:[]};
  }

  function timestamp(raw,date1904) {
    // Excel serial dates are wall time in the export, not UTC instants.
    if (/^\d{4,5}(\.\d+)?$/.test(raw)) {
      const seconds = Math.round((Number(raw)-(date1904 ? 24107 : 25569))*86400);
      raw = new Date(seconds*1000).toISOString().slice(0,19);
    }
    const match = raw.match(/^(\d{4})[-/年](\d\d?)[-/月](\d\d?)日?(?:[T ]+(\d\d?):(\d\d?)(?::(\d\d?)(?:\.\d+)?)?)?$/);
    if (!match) return null;
    const [y,m,d,h,min,s] = match.slice(1).map(n=>Number(n||0));
    const dt = new Date(y,m-1,d,h,min,s);
    if (+dt<0 || dt.getFullYear()!==y || dt.getMonth()!==m-1 || dt.getDate()!==d || h>23 || min>59 || s>59) return null;
    return +dt;
  }

  async function read(file) {
    if (!file.size || file.size>limit) throw Error("请选择 16 MB 以内的非空账单文件。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let sheet;
    if (bytes[0]===80 && bytes[1]===75) {
      if (!window.DecompressionStream) throw Error("请更新浏览器或 Android System WebView，或将账单另存为 CSV。");
      try { sheet = await xlsx(bytes); } catch { throw invalid(); }
    } else {
      if (bytes[0]===208 && bytes[1]===207) throw invalid();
      sheet = {rows:csv(bytes)};
    }
    const header = locate(sheet.rows);
    if (!header) throw Error("没有找到交易明细表头，请选择微信支付或支付宝官方导出的 XLSX、CSV 明细。");
    const {index,columns,platform} = header;
    const rows = [];
    let skipped = 0;
    for (const line of sheet.rows.slice(index+1)) {
      const field = key => tidy(line[columns[key]]);
      const time = field("when");
      if (!time && !field("amount") && !field("party")) continue;
      if (/^[-=]{3}|^共\d+笔|^合计/.test(time)) continue;
      const at = timestamp(time,sheet.date1904);
      const status = field("status"), direction = field("direction");
      if (at===null || /关闭|失败|撤销|未支付|待付款|待支付|已取消|已过期|处理中|确认中|待确认|待到账|待发放|未到账|未发放|已全额退款|已全额退还/.test(status)) {
        skipped++;
        continue;
      }
      const type = field("type"), party = field("party"), product = field("product");
      const refund = /退款|退回|退还/.test(type+product+status);
      const desc = type+" "+party+" "+product;
      const raw = field("amount").replace(/[¥￥\s]/g,"");
      const negative = /^[-−]/.test(raw);
      const amount = parseFixed(raw.replace(/^[-−+]/,""),maxAmount,true);
      const internal = /^(不计收支|不计入收支|其他|\/|-|中性交易|)$/.test(direction);
      // A financial product alone does not establish that a payment was yield.
      const yieldPaid = (internal || direction==="收入") && !refund && !negative &&
        /余额宝|零钱通|理财|基金|存款|活期|定期|货币宝|债券/.test(desc) &&
        /收益|分红|利息|结息|派息/.test(type+product) &&
        !/预期|预计|估算|年化|参考|本金|申购|赎回|买入|卖出|转出|提现|扣款|还款|手续费|亏损|收益率|未到账|待发放|未发放|冻结|回撤|累计收益|收益抵扣/.test(type+product) &&
        !/转入/.test((type+product).replace(/收益转入|分红转入/g,"")) &&
        /成功|已到账|已发放|已入账|已转入|已存入|已完成/.test(status);
      const kind = yieldPaid ? "income" : /^(支出|付|支)$/.test(direction) ? "expense" : /^(收入|收)$/.test(direction) ? "income" :
        /转出|转入|提现|充值|理财|零钱通|余额宝|银行卡转账|还款/.test(type+product) ? "transfer" : "";
      const fund = yieldPaid ? (type+" "+product+" "+party).match(/余额宝|零钱通/)?.[0] ||
        (product.replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g,"").replace(/[- ]*(收益发放|收益到账|每日收益|收益|利息|分红|结息|派息)[- ]*/g,"").trim() || party || type) : "";
      const order = field("order").replace(/^['‘]/,"");
      const review = !yieldPaid && (refund || !kind || negative && kind!=="expense" || kind==="transfer" || !/成功|已到账|已转账|已收款|已存入|已转入|已支付|交易完成|已完成/.test(status));
      rows.push({at,type,party,product,kind,amount,amountMissing:raw==="",fund,method:field("method"),status,review,refund,
        order:order.length>=6 && !/[*＊]|[eE][+-]\d+$/.test(order) ? order : ""});
    }
    if (!rows.length) throw Error("没有可核对的流水，请检查交易时间、交易状态和文件内容。");
    if (rows.length>10000) throw Error("单次最多导入一万条，请分时段导出。");
    return {platform,rows,skipped};
  }
  return {read};
})();
