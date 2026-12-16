"use strict";

function switchImportResults(source) {
  if (importJob || onlineReviewJob) return;
  const results = recognitionResults.get(source);
  if (!results) return;
  importResultSource = source;
  importRows = importScreenshots.flatMap(file => results.get(file.number) ?? []).concat(manualImportRows);
  el("import-classification-details").open = false;
  setOnlineReviewStatus("");
  reviewImport();
}

async function requestRecognition(form, signal) {
  const response = await fetch("/api/ocr-review",{method:"POST",body:form,signal});
  const payload = await response.json();
  if (!response.ok) throw new Error(onlineStatusError(payload.error,form.get("provider")));
  return payload;
}

function recognitionRow(candidate, screenshot, source, categories, ocr) {
  const online = source !== "local";
  const {preset,product} = ocr.importAssetInfo({...candidate,online},categories);
  const symbol = product?.symbol || "";
  const label = symbol && !candidate.label.includes(symbol) ? candidate.label + " · " + symbol : candidate.label;
  const saved = savedImportCategory(label,categories);
  const suggested = ocr.suggestCategory(candidate.label,categories,{symbol});
  const known = categories.find(node => node.id === preset)?.id;
  const parent = product?.type === "stock" ? categories.find(node => node.id === "securities")?.id : "";
  const category = saved || known || suggested || parent || (categories.length === 1 ? categories[0].id : "");
  const valid = Number.isSafeInteger(candidate.amount) && candidate.amount >= 0 && candidate.amount <= maxAmount;
  return {
    label,category,online,screenshot:screenshot.number,product,
    amountText:valid ? (candidate.amount / 100).toFixed(2) : "",
    selected:!online && Boolean(category && candidate.reliable && valid),
    alternatives:candidate.alternatives ?? [],note:candidate.note || (valid ? "" : "金额需对照原图确认。"),
    status:saved ? "已沿用账本分类。" : known ? "已按预设分类。" : "",
    savedCategory:saved || known
  };
}

function showRecognitionProgress(job, notice = "") {
  const {pending,index,fraction} = job;
  el("import-progress").value = (index + fraction) / pending.length;
  setImportStatus("正在识别截图 " + pending[index].number + "（" + (index + 1) + "/" + pending.length + "）…" + notice);
}

async function recognizeImport(source, files = importScreenshots) {
  if (!importScreenshots.length || importJob || onlineReviewJob) return;
  const results = recognitionResults.get(source) ?? new Map();
  const pending = files.filter(file => !results.get(file.number)?.length);
  const provider = onlineProviders[source];
  const label = provider ? "联网" : "本机";
  if (!pending.length) {
    switchImportResults(source);
    setImportStatus("已显示" + label + "识别结果。");
    return;
  }
  const job = new AbortController();
  const task = {controller:job,source,pending,index:0,fraction:0};
  importJob = task;
  updateImportControls();
  setOnlineReviewStatus("");
  el("import-error").hidden = true;
  const progress = el("import-progress");
  progress.hidden = false;
  showRecognitionProgress(task);
  const notes = [];
  let completed = 0;
  try {
    const ocr = await import("./asset-ocr.mjs?v=2.4.2");
    const categories = importCategories();
    // Read the live queue length on each pass, including files added mid-request.
    for (let index = 0; index < pending.length; index++) {
      if (job.signal.aborted) return;
      const file = pending[index];
      task.index = index;
      task.fraction = 0;
      showRecognitionProgress(task);
      try {
        let rows;
        if (source === "local") {
          const data = await processScreenshot(job,120000,signal => ocr.readScreenshot(file.file,(stage,value) => {
            if (!job.signal.aborted && stage === "recognizing text") {
              task.fraction = value;
              progress.value = (index + value) / pending.length;
            }
          },signal));
          rows = data.candidates;
          if (data.notice) notes.push("图 " + file.number + "：" + data.notice);
        } else {
          if (file.file.size > 10 * 1024 * 1024) throw new Error(onlineStatusError("image_too_large",source));
          const form = new FormData();
          form.set("action","recognize");
          form.set("provider",source);
          form.set("screenshot",file.file);
          const data = await processScreenshot(job,65000,signal => requestRecognition(form,signal));
          if (!Array.isArray(data.rows)) throw new Error(onlineStatusError("incomplete_review",source));
          rows = data.rows;
        }
        if (job.signal.aborted) return;
        completed++;
        if (rows.length) results.set(file.number,rows.map(row => recognitionRow(row,file,source,categories,ocr)));
        else notes.push("图 " + file.number + " 未识别出持仓，可补录。");
      } catch (error) {
        if (job.signal.aborted) return;
        const detail = error.name === "TimeoutError" ? "识别超时。" :
          error.name === "Error" && provider ? error.message : "识别失败，可重试或切换识别方式。";
        notes.push("图 " + file.number + "：" + detail);
      }
      progress.value = (index + 1) / pending.length;
    }
  } catch {
    if (!job.signal.aborted) notes.push("识别模块加载失败，请重试。");
  } finally {
    if (task === importJob) {
      importJob = null;
      progress.hidden = true;
      const count = [...results.values()].reduce((sum,rows) => sum + rows.length,0);
      setImportStatus(label + "识别出 " + count + " 行。" + notes.join(" "));
      if (count || (completed && !recognitionResults.size)) {
        recognitionResults.set(source,results);
        switchImportResults(source);
      } else updateImportControls();
    }
  }
}

function setImportRetry(entry,row,visible) {
  row.canRetry = visible;
  entry.querySelector(".import-retry").hidden = !visible;
}

function updateClassification(row, index, data, seconds) {
  if (row.manualCategory || row.manualPosition) return;
  const entry = el("import-results").querySelector('[data-import-row="' + index + '"]');
  if (!entry) return;
  const category = importCategories().find(node => node.id === data.category);
  const suggested = category && ["verified","suggested"].includes(data.searchStatus);
  const locked = Boolean(row.savedCategory);
  if (suggested && !locked && category.id !== row.category) {
    if (row.positionId) delete row.positionName;
    delete row.positionId;
    row.category = category.id;
    const trigger = entry.querySelector("[data-import-category-trigger]");
    const path = importCategoryPath(row.category);
    trigger.querySelector("span").textContent = path;
    trigger.setAttribute("aria-label",row.label + "的分类：" + path);
    updatePositionImportFields(entry,row);
  }
  const messages = {
    timeout:"搜索超时（每条最多 " + seconds + " 秒）。",
    not_run:data.retried ? "已自动重试一次，模型仍未发起联网搜索。" : "模型未发起联网搜索。",
    search_failed:"已发起联网搜索，但搜索失败。",
    uncited:"资料不足，未返回可核对的网页引用。",
    unavailable:"查询请求失败或模型返回不完整。",
    insufficient_evidence:"资料不足，请手动选择。",
    style_review:"请核对分类。"
  };
  const reason = data.searchReason || "";
  const details = suggested ? reason : (data.message || messages[data.searchStatus] || "请核对分类。") + reason;
  row.pending = data.searchStatus === "suggested" && Boolean(category);
  row.status = (row.pending ? "待确认 · " : "") + (locked ? "已沿用账本分类。" +
    (suggested ? "模型建议「" + category.name + "」。" : "") : "") + details;
  row.sources = data.searchSources ?? [];
  row.source = data.searchSource ? {...data.searchSource,reason} : null;
  row.suggestions = data.searchSuggestions ?? [];
  const status = entry.querySelector(".import-row-status");
  // Store the decision immediately. Defer only the long text while sliding.
  importDeck.afterSlide(status,() => {
    if (!status.isConnected || row.manualCategory) return;
    status.hidden = false;
    status.dataset.pending = String(row.pending);
    status.textContent = row.status;
  });
  setImportRetry(entry,row,!suggested);
}

async function classifyImport(retryIndex = null) {
  if (!importRows.length || importJob || onlineReviewJob) return;
  const targets = importRows.map((row,index) => ({row,index}))
    .filter(({row,index}) => (retryIndex === null || (index === retryIndex && row.canRetry)) &&
      row.product && !row.manualCategory && !row.manualPosition);
  if (!targets.length) {
    setOnlineReviewStatus("没有需要联网核查的公开证券。");
    return;
  }
  const provider = el("auto-classify-model").value;
  const {concurrency,seconds} = classificationLimits;
  const job = new AbortController();
  onlineReviewJob = job;
  const categories = JSON.stringify(importCategories().map(node => ({id:node.id,path:importCategoryPath(node.id)})));
  let next = 0;
  let done = 0;
  let failed = 0;
  let skipped = 0;
  const showProgress = () => setOnlineReviewStatus("正在分类 " + done + "/" + targets.length + "，每条最多 " + seconds + " 秒。");
  updateImportControls();
  const retryButton = retryIndex === null ? null :
    el("import-results").querySelector('[data-import-row="' + retryIndex + '"] .import-retry');
  if (retryButton) retryButton.textContent = "搜索中…";
  showProgress();
  async function processNext() {
    while (!job.signal.aborted && next < targets.length) {
      const {row,index} = targets[next++];
      if (row.manualCategory || row.manualPosition) {
        skipped++;
        done++;
        continue;
      }
      const form = new FormData();
      form.set("action","classify");
      form.set("provider",provider);
      form.set("categories",categories);
      form.set("type",row.product.type);
      form.set("name",row.product.name);
      form.set("symbol",row.product.symbol);
      let result;
      try {
        result = await processScreenshot(job,seconds * 1000,signal => requestRecognition(form,signal));
      } catch (error) {
        if (job.signal.aborted) return;
        result = error.name === "TimeoutError" ? {searchStatus:"timeout"} :
          {searchStatus:"unavailable",message:error.name === "Error" ? error.message : ""};
      }
      if (job.signal.aborted) return;
      if (row.manualCategory || row.manualPosition) skipped++;
      else {
        updateClassification(row,index,result,seconds);
        if (!["verified","suggested"].includes(result.searchStatus)) failed++;
      }
      done++;
      showProgress();
    }
  }
  try {
    await Promise.all(Array.from({length:Math.min(concurrency,targets.length)},processNext));
    if (job.signal.aborted) return;
    renderImportSources();
    const checked = done - skipped;
    setOnlineReviewStatus("已处理 " + checked + " 条，获得 " + (checked - failed) + " 条分类建议。" +
      (failed ? "另有 " + failed + " 条需核对。" : "") + (skipped ? "保留 " + skipped + " 条手动修改。" : ""));
  } finally {
    if (onlineReviewJob === job) {
      if (retryButton) retryButton.textContent = "重新搜索";
      onlineReviewJob = null;
      updateImportControls();
    }
  }
}
