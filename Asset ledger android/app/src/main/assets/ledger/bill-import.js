const billImport = (() => {
  const pageSize = 20;
  let api, rows, accounts, choices, view, offset, version = 0, pendingRules;
  const labels = {expense:"支出",income:"收入",transfer:"转账"};
  const monthOf = row => api.local(new Date(row.at)).slice(0,7);
  function permitted(r,role,id) {
    return api.allowed(r.kind,role,accounts.get(id),role === "to" ? r.from : r.kind === "transfer" ? r.to : null);
  }
  function sanitize(r) {
    if (!permitted(r,"to",r.to)) r.to = "";
    if (!permitted(r,"from",r.from)) r.from = "";
  }
  function issue(r) {
    if (!r.kind) return "请选择动账类型";
    if (!permitted(r,"from",r.from) || (r.kind === "transfer" && !permitted(r,"to",r.to))) return "请核对账户方向";
    if (!r.amount) return "请输入有效金额";
    if (r.kind==="transfer") {
      if (!accounts.has(r.from) || !accounts.has(r.to)) return "请选择转出和转入账户";
      if (r.from===r.to) return "转出和转入账户不能相同";
    } else {
      if (!choices[r.kind].some(c=>c.id===r.categoryId)) return "请选择收支分类";
      if (!accounts.has(r.from)) return "请选择资产账户";
    }
    return "";
  }
  const ready = r => !issue(r);
  const missingCount = () => rows.filter(r=>r.rawAmount==null ? r.amountMissing : !r.rawAmount.trim()).length;
  const matched = r => ready(r) && !r.review;
  function remembered(r,field) {
    const key = billMatch.ruleKey(r.source,r.kind,field);
    return pendingRules[key] || record().cashbook.rules[key];
  }

  function begin() {
    version++;
    pendingRules = {};
    rows = [];
    el("bi-start").hidden = false;
    el("bi-review").hidden = el("bi-replace").hidden = true;
    el("bi-notice").textContent = el("bi-error").textContent = "";
    el("bi-rows").replaceChildren();
    el("bi-pick").disabled = false;
    el("bi-file").value = "";
    showPage("billImport");
    window.scrollTo(0,0);
  }
  function close() {
    version++;
    rows = [];
    pendingRules = {};
    accounts = choices = null;
    el("bi-rows").replaceChildren();
    el("bi-file").value = "";
    showPage("bills");
    api.renderBills();
    el("bill-import-open").focus({preventScroll:true});
  }
  function discard() {
    return !(Object.keys(pendingRules).length || rows.some(r=>r.checked || r.edited)) ||
      window.confirm("尚有未导入的选择或未保存的修改，确定放弃吗？");
  }
  function back() {
    if (discard()) close();
    return true;
  }
  async function read(file) {
    if (!file) return;
    begin();
    const job = version;
    el("bi-notice").textContent = "正在本机读取明细…";
    el("bi-pick").disabled = true;
    try {
      const data = await billFile.read(file);
      if (job!==version) return;
      const {platform} = data;
      const known = new Set(record().cashbook.entries.flatMap(e=>e.source?.members || [e.source?.key]));
      const found = [];
      let repeats = 0;
      accounts = api.accounts(record());
      choices = {expense:api.catalog("expense"),income:api.catalog("income")};
      for (let start=0;start<data.rows.length;start+=64) {
        const batch = data.rows.slice(start,start+64);
        const ids = await Promise.all(batch.map(r=>billMatch.identify(platform,r)));
        if (job!==version) return;
        batch.forEach((r,i)=>{
          const {source,fields,from,to} = ids[i];
          if (known.has(source.key)) { repeats++; return; }
          known.add(source.key);
          r.source = source;
          r.fields = fields;
          r.number = start+i+1;
          r.missing = !r.amount;
          r.fromHint = from;
          r.toHint = to;
          r.checked = false;
          r.manual = new Set();
          suggest(r);
          found.push(r);
        });
      }
      // For missing payment methods, use only unanimous evidence from the
      // same kind and three-field pattern. Don't bulk-select inferred accounts.
      const channels = new Map();
      for (const row of found) {
        if (!row.fromHint || !row.from || row.review) continue;
        const key = row.kind+"-"+row.source.pattern;
        const previous = channels.get(key);
        if (!previous) channels.set(key,{id:row.from,count:1});
        else if (previous.id===row.from) previous.count++;
        else previous.id = "";
      }
      for (const row of found) {
        if (row.fromHint || row.from || row.kind==="transfer") continue;
        const hint = channels.get(row.kind+"-"+row.source.pattern);
        if (hint?.id && hint.count>=2) {
          row.from = hint.id;
          row.inferred = row.review = true;
        }
      }
      rows = found;
      view = "all";
      offset = 0;
      el("bi-notice").textContent = "";
      el("bi-start").hidden = true;
      el("bi-review").hidden = el("bi-replace").hidden = false;
      el("bi-title").textContent = platform+" · "+rows.length+" 笔待导入";
      el("bi-mode").textContent = state.mode==="demo" ? "示例账本" : "我的账本";
      el("bi-summary").textContent = "跳过重复 "+repeats+" 笔，未完成或无效 "+data.skipped+" 笔";

      render();
    } catch (error) {
      if (job===version) el("bi-notice").textContent = error.message || "读取失败，请检查文件格式。";
    } finally {
      if (job===version) el("bi-pick").disabled = false;
    }
  }
  function suggest(r) {
    const category = remembered(r,"categoryId");
    r.categoryId = !choices[r.kind] ? "" : choices[r.kind].some(c=>c.id===category) ? category :
      r.fund ? "investment" : billMatch.predict(r.kind,r.fields,choices[r.kind]);
    for (const role of ["from","to"]) {
      const saved = remembered(r,role);
      r[role] = accounts.has(saved) ? saved : billMatch.matchAccount(r[role+"Hint"],accounts);
    }
    sanitize(r);
  }
  function options(groups,selected) {
    let html = "";
    for (const [group,items] of groups) {
      if (!items.length) continue;
      html += '<optgroup label="'+escapeHtml(group)+'">'+items.map(({id,name})=>
        '<option value="'+id+'"'+(id===selected?' selected':'')+'>'+escapeHtml(name)+'</option>').join("")+'</optgroup>';
    }
    return html;
  }
  function select(r,key,label,groups) {
    return '<label>'+label+'<select required data-field="'+key+'"><option value="">请选择</option>'+
      options(groups,r[key])+'</select></label>';
  }
  function tagFor(r) {
    return r.kind==="transfer" && r.from && r.from===r.to ? "转出和转入账户不能相同" :
      r.refund ? "退款待核对" : !r.kind ? "不计收支，核对类型" :
      r.inferred ? "账户推测 · 请核对" : r.review ? "需核对" : r.fund && r.categoryId==="investment" ? "投资收益 · "+monthOf(r) :
      !ready(r) ? "待补全" : r.manual.size ? "已调整" :
      remembered(r,"categoryId")===r.categoryId || remembered(r,"from")===r.from ? "已记住" : "已匹配";
  }
  function rowHTML(r,accountGroups) {
    const give = r.kind==="transfer";
    const stamp = api.local(new Date(r.at)).replace("T"," ");
    const name = [r.party,r.product,r.type].find(v=>v && v!=="/" && v!=="-") || "交易明细";
    const info = [r.type,r.product,r.method].filter(v=>v && v!=="/" && v!=="-" && v!==name);
    const meta = [stamp,...info,r.status].filter(Boolean).join(" · ");
    const inputs = ['<label>动账类型<select required data-field="kind"><option value="">请选择</option>'+
      Object.entries(labels).map(([k,name])=>'<option value="'+k+'"'+(r.kind===k?' selected':'')+'>'+name+'</option>').join("")+'</select></label>'];
    if (r.missing) inputs.push('<label>金额（元）<input required maxlength="18" inputmode="decimal" data-field="amount" placeholder="待补金额" value="'+escapeHtml(r.rawAmount||"")+'"></label>');
    if (!give && r.kind) {
      const folders = api.foldersFor(r.kind);
      inputs.push(select(r,"categoryId","收支分类",[...folders].map(([key,name])=>[name,choices[r.kind].filter(item=>item.group===key)])));
    }
    const filtered = role => [...accountGroups].map(([name,items]) => [name,items.filter(item => permitted(r,role,item.id))]);
    inputs.push(select(r,"from",give?"转出账户":"账户",filtered("from")));
    if (give) inputs.push(select(r,"to","转入账户",filtered("to")));
    return '<article class="card bi-row" data-number="'+r.number+'"><div class="bi-flex">'+
      '<label class="bi-check"><input type="checkbox" data-field="checked"'+(r.checked?" checked":"")+'><strong>'+escapeHtml(name)+'</strong></label>'+
      '<b>'+(r.missing?"":money(r.amount))+'</b></div><p class="bi-meta">'+escapeHtml(meta)+'</p>'+
      '<span class="bi-pill'+(matched(r)?"":" pending")+'">'+escapeHtml(tagFor(r))+'</span>'+
      '<div class="bi-fields">'+inputs.join("")+'</div></article>';
  }
  function visible(r) {
    return view==="selected" ? r.checked : view==="pending" ? !matched(r) : view==="ready" ? matched(r) : true;
  }
  function updateSummary() {
    const missing = missingCount();
    const invalid = rows.filter(r=>!r.amount).length - missing;
    el("bi-learn").hidden = !missing;
    el("bi-warning").textContent = [
      missing ? missing+" 笔流水缺少金额，可补填或仅保存纠正。" : "",
      invalid ? invalid+" 笔金额无效，请填写有效金额。" : "",
      !accounts.size && rows.length ? "请先在「资产管理」新增具体资产。" : ""
    ].join("");
    const yields = new Map();
    for (const r of rows) {
      if (!r.fund || r.kind!=="income" || r.categoryId!=="investment") continue;
      const key = monthOf(r);
      const group = yields.get(key) || {count:0,total:0,missing:false};
      group.count++;
      group.total += r.amount || 0;
      if (!r.amount) group.missing = true;
      yields.set(key,group);
    }
    const panel = el("bi-yield");
    panel.hidden = !yields.size;
    panel.innerHTML = !yields.size ? "" : "<strong>投资收益</strong> · 按自然月、产品和账户合并"+
      [...yields].sort().map(([key,g])=>'<div class="bi-flex"><span>'+escapeHtml(key)+'</span><span>'+g.count+' 笔</span><b>'+
        (g.missing ? "待补金额" : money(g.total))+'</b></div>').join("");
  }
  function totals() {
    const selected = rows.filter(r=>r.checked);
    const sum = k => selected.reduce((n,r)=>r.kind===k ? n+(r.amount||0) : n,0);
    el("bi-total").textContent = selected.length ? "收 "+money(sum("income"))+" · 支 "+money(sum("expense")) : "请选择需要导入的流水";
    el("bi-confirm").textContent = "确认导入 "+selected.length+" 笔";
    el("bi-confirm").disabled = !selected.length || selected.some(r=>!ready(r));
    el("bi-learn").disabled = !Object.keys(pendingRules).length;
    el("bi-clear").disabled = !selected.length;
    el("bi-select").disabled = !rows.some(r=>matched(r) && !r.checked);
    const all = el("bi-all");
    all.disabled = !rows.length;
    all.checked = selected.length>0 && selected.length===rows.length;
    all.indeterminate = selected.length>0 && !all.checked;
  }
  function render() {
    const filtered = rows.filter(visible);
    offset = Math.min(Math.max(0,offset),Math.max(0,Math.ceil(filtered.length/pageSize)-1));
    const groups = new Map();
    for (const [id,item] of accounts) {
      if (!groups.has(item.group)) groups.set(item.group,[]);
      groups.get(item.group).push({id,name:item.name});
    }
    for (const btn of el("bi-tabs").children) btn.setAttribute("aria-pressed",String(btn.dataset.view===view));
    const list = filtered.slice(offset*pageSize,(offset+1)*pageSize);
    const empty = rows.length ? "没有符合条件的流水" : "没有新的可导入流水";
    el("bi-rows").innerHTML = list.map(r=>rowHTML(r,groups)).join("") || '<p class="bk-no-match">'+empty+'</p>';
    el("bi-pages").hidden = filtered.length<=pageSize;
    el("bi-prev").disabled = !offset;
    el("bi-next").disabled = (offset+1)*pageSize>=filtered.length;
    el("bi-page").textContent = (offset+1)+" / "+Math.ceil(filtered.length/pageSize);
    updateSummary();
    totals();
  }
  function promptIncomplete(row) {
    window.alert("第 "+row.number+" 笔，"+issue(row)+"。请补充完整账目信息后再勾选。");
    // The first incomplete entry may be on another page or hidden by a filter.
    if (!visible(row)) view = "all";
    offset = Math.floor(rows.filter(visible).indexOf(row)/pageSize);
    render();
    el("bi-rows").querySelector('[data-number="'+row.number+'"]')?.scrollIntoView({block:"center"});
  }
  function toggleAll() {
    const checked = el("bi-all").checked;
    if (checked) {
      const incomplete = rows.find(r=>!ready(r));
      if (incomplete) return promptIncomplete(incomplete);
      if (rows.some(r=>r.review && !r.checked) &&
          !window.confirm("有需要确认的账目信息，是否已核对完成？")) {
        totals();
        return;
      }
    }
    for (const row of rows) row.checked = checked;
    render();
  }
  function change(event) {
    const field = event.target.dataset.field;
    if (!field) return;
    const r = rows.find(row=>row.number===Number(event.target.closest("[data-number]").dataset.number));
    const value = event.target.value;
    el("bi-error").textContent = "";
    if (field==="checked") {
      if (event.target.checked && !ready(r)) {
        event.target.checked = false;
        return promptIncomplete(r);
      }
      r.checked = event.target.checked;
      if (view==="selected") render();
      else totals();
      return;
    }
    if (field==="amount") {
      r.rawAmount = value;
      r.amount = parseFixed(value,maxAmount,true);
      r.edited = true;
      const card = event.target.closest("[data-number]");
      const checkbox = card.querySelector("input[type=checkbox]");
      if (!ready(r)) checkbox.checked = r.checked = false;
      event.target.setCustomValidity(r.amount ? "" : "请输入有效的正数金额");
      const pill = card.querySelector(".bi-pill");
      pill.textContent = tagFor(r);
      pill.classList.toggle("pending",!matched(r));
      // Keep the focused input mounted while typing and tapping the next control.
      updateSummary();
      totals();
      return;
    } else if (field==="kind") {
      r.kind = value;
      r.checked = false;
      r.review = true;
      r.inferred = false;
      r.manual.clear();
      suggest(r);
    } else {
      if (field==="from") r.inferred = false;
      r[field] = value;
      r.manual.add(field);
      const key = billMatch.ruleKey(r.source,r.kind,field);
      if (value) pendingRules[key] = value;
      else delete pendingRules[key];
      // Never replace another deliberate correction in the same preview.
      for (const other of rows) {
        if (!value || other===r || other.manual.has(field)) continue;
        if (billMatch.ruleKey(other.source,other.kind,field)!==key) continue;
        other[field] = value;
        sanitize(other);
        if (!ready(other)) other.checked = false;
      }
    }
    sanitize(r);
    r.edited = true;
    if (!ready(r)) r.checked = false;
    render();
  }

  function combine(selected) {
    const groups = new Map(), result = [];
    for (const r of selected) {
      if (!r.fund || r.kind!=="income" || r.categoryId!=="investment") { result.push(r); continue; }
      const key = JSON.stringify([monthOf(r),r.fund,r.from]);
      if (!groups.has(key)) {
        const group = {...r,amount:0,party:r.fund,source:{...r.source,members:[]}};
        result.push(group);
        groups.set(key,group);
      }
      const group = groups.get(key);
      group.source.members.push(r.source.key);
      group.at = Math.max(group.at,r.at);
      group.amount += r.amount;
      group.product = monthOf(r)+" 投资收益（"+group.source.members.length+" 笔）";
    }
    return result;
  }
  function submit(learnOnly) {
    const selected = learnOnly ? [] : rows.filter(r=>r.checked);
    if (!learnOnly && (!selected.length || !selected.every(ready))) return;
    const entries = combine(selected);
    const count = Object.keys(pendingRules).length;
    const missing = learnOnly ? missingCount() : 0;
    if (learnOnly && (!count || !missing)) return;
    const message = learnOnly ? missing+"笔流水缺少金额。\n保存 "+count+" 条匹配纠正？不会写入流水或修改余额。\n将用于纠正自动匹配。" :
      "将 "+selected.length+" 笔流水写入"+(state.mode==="demo"?"示例账本":"我的账本")+
      (entries.length!==selected.length ? "，按月合并收益后共 "+entries.length+" 笔" : "")+
      "。这会调整具体资产余额，并保存本次纠正。已手动记账或已更新过余额的流水请勿重复导入。";
    if (!window.confirm(message)) return;
    try {
      api.postImport(entries,pendingRules);
      pendingRules = {};
      if (learnOnly) {
        rows.forEach(r=>{ r.manual.clear(); if (!r.rawAmount) r.edited = false; });
        render();
        notify("已记住匹配纠正，未写入流水");
      } else {
        close();
        notify("已导入 "+entries.length+" 笔账单");
      }
    } catch (error) {
      el("bi-error").textContent = error.message;
    }
  }

  function bind(deps) {
    api = deps;
    el("bill-import-open").onclick = begin;
    el("bi-back").onclick = back;
    el("bi-pick").onclick = () => el("bi-file").click();
    el("bi-replace").onclick = () => {
      if (discard()) { el("bi-file").value = ""; el("bi-file").click(); }
    };
    el("bi-file").onchange = e => read(e.target.files[0]);
    el("bi-rows").oninput = e => { if (e.target.dataset.field==="amount") change(e); };
    el("bi-rows").onchange = e => { if (e.target.dataset.field!=="amount") change(e); };
    el("bi-tabs").onclick = e => {
      const button = e.target.closest("[data-view]");
      if (!button) return;
      view = button.dataset.view;
      offset = 0;
      render();
    };
    for (const name of ["prev","next"]) el("bi-"+name).onclick = () => {
      offset += name==="next" ? 1 : -1;
      render();
      el("bi-tabs").scrollIntoView();
    };
    el("bi-all").onchange = toggleAll;
    el("bi-select").onclick = () => { for (const r of rows) if (matched(r)) r.checked = true; render(); };
    el("bi-clear").onclick = () => { for (const r of rows) r.checked = false; render(); };
    el("bi-confirm").onclick = () => submit(false);
    el("bi-learn").onclick = () => submit(true);
  }
  return {bind,back};
})();
