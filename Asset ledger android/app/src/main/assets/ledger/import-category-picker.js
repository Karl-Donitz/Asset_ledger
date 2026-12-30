let importCategoryPicker = null;
let categoryHoverTimer = null;
const desktopCategoryPicker = matchMedia("(min-width: 680px) and (hover: hover) and (pointer: fine)");

function importCategoryPath(id) {
  const node = byId[id];
  return node ? [...node.parents].reverse().map(parent => byId[parent].name).concat(node.name).join(" / ") : "";
}

function importCategoryTrigger(row) {
  const label = importCategoryPath(row.category) || "选择分类";
  return '<button type="button" class="import-category-trigger" data-import-category-trigger aria-expanded="false" ' +
    'aria-controls="import-category-menu" aria-label="' + escapeHtml(row.label + "的分类：" + label) +
    '"><span>' + escapeHtml(label) + '</span></button>';
}

function openImportCategoryMenu(trigger,options) {
  closeImportCategoryMenu();
  const entry = trigger.closest("[data-import-row]");
  const row = options || importRows[Number(entry.dataset.importRow)];
  const nodes = options?.nodes ?? importCategories();
  const ids = new Set(nodes.map(node => node.id));
  const children = new Map();
  for (const node of nodes) {
    const parent = ids.has(node.parents[0]) ? node.parents[0] : "";
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(node);
  }
  const selected = ids.has(row.category) ? byId[row.category] : null;
  const desktop = desktopCategoryPicker.matches;
  importCategoryPicker = {trigger,entry,row,children,ids,desktop,select:options?.select,
    levels:nodes.length ? 1 + Math.max(...nodes.map(node => node.parents.filter(id => ids.has(id)).length)) : 1};
  trigger.setAttribute("aria-expanded","true");
  const menu = el("import-category-menu");
  if (options) trigger.closest(".overlay").append(menu);
  menu.hidden = false;
  layoutImportCategoryMenu();
  if (!importCategoryPicker) return;
  if (desktop) {
    menu.replaceChildren(importCategoryList(""));
    if (selected) {
      for (const id of [...selected.parents].reverse().filter(id => ids.has(id))) {
        expandDesktopCategory(menu.querySelector('[data-category-choice="' + id + '"]'));
      }
    }
    focusCategoryChoice(menu.querySelector('[aria-current="true"]') ?? menu.querySelector("button"));
  } else {
    const current = selected && (children.has(selected.id) ? selected.id : selected.parents[0]);
    showImportCategoryLevel(ids.has(current) ? current : "");
  }
}

function closeImportCategoryMenu(restoreFocus = false) {
  if (!importCategoryPicker) return false;
  clearTimeout(categoryHoverTimer);
  const {trigger} = importCategoryPicker;
  importCategoryPicker = null;
  const menu = el("import-category-menu");
  menu.hidden = true;
  menu.replaceChildren();
  if (menu.parentElement === el("book-overlay")) el("import-overlay").firstElementChild.append(menu);
  trigger.setAttribute("aria-expanded","false");
  if (restoreFocus && trigger.isConnected) trigger.focus({preventScroll:true});
  return true;
}

function makeImportCategoryChoice(label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "import-category-choice";
  button.textContent = label;
  return button;
}

function importCategoryList(parent) {
  const {children,row,desktop} = importCategoryPicker;
  const list = document.createElement("div");
  list.className = "import-category-list";
  list.setAttribute("role","group");
  list.setAttribute("aria-label",parent ? importCategoryPath(parent) + "的下级分类" : "可选分类");
  for (const node of children.get(parent) ?? []) {
    const choice = makeImportCategoryChoice(node.name);
    choice.dataset.categoryChoice = node.id;
    if (children.has(node.id)) {
      choice.dataset.categoryBranch = "";
      if (desktop) {
        choice.setAttribute("aria-expanded","false");
        choice.title = "点击归入本级，悬停查看下级";
      } else choice.setAttribute("aria-label","展开" + node.name);
    }
    if (row.category === node.id) choice.setAttribute("aria-current","true");
    list.append(choice);
  }
  if (!parent && row.category && !importCategoryPicker.select) {
    const clear = makeImportCategoryChoice("清除分类");
    clear.dataset.categoryClear = "";
    list.append(clear);
  }
  if (!list.children.length) {
    const empty = document.createElement("p");
    empty.className = "import-category-empty";
    empty.textContent = "暂无可选分类";
    list.append(empty);
  }
  return list;
}

function showImportCategoryLevel(parent) {
  const {ids,row} = importCategoryPicker;
  const list = importCategoryList(parent);
  if (parent) {
    const back = makeImportCategoryChoice("返回上一级");
    const previous = byId[parent].parents[0];
    back.dataset.categoryBack = ids.has(previous) ? previous : "";
    const path = importCategoryPath(parent);
    const current = makeImportCategoryChoice(path);
    current.dataset.categoryCurrent = parent;
    current.setAttribute("aria-label",path + "，归入此分类");
    if (row.category === parent) current.setAttribute("aria-current","true");
    list.prepend(back,current);
  }
  el("import-category-menu").replaceChildren(list);
  focusCategoryChoice(list.querySelector('[aria-current="true"]') ?? list.querySelector("button"));
}

function focusCategoryChoice(button) {
  if (!button) {
    el("import-category-menu").focus({preventScroll:true});
    return;
  }
  button.focus({preventScroll:true});
  const list = button.parentElement;
  const item = button.getBoundingClientRect();
  const visible = list.getBoundingClientRect();
  if (item.top < visible.top) list.scrollTop += item.top - visible.top;
  else if (item.bottom > visible.bottom) list.scrollTop += item.bottom - visible.bottom;
}

function expandDesktopCategory(button, focus = false) {
  const list = button.closest(".import-category-list");
  const open = list.querySelector('[aria-expanded="true"]');
  if (open !== button) {
    while (list.nextElementSibling) list.nextElementSibling.remove();
    open?.setAttribute("aria-expanded","false");
    if (button.hasAttribute("data-category-branch")) {
      button.setAttribute("aria-expanded","true");
      list.after(importCategoryList(button.dataset.categoryChoice));
    }
  }
  if (focus) focusCategoryChoice(list.nextElementSibling?.querySelector("button"));
}

function applyImportCategory(id) {
  const {row,entry,trigger,select} = importCategoryPicker;
  if (select) {
    closeImportCategoryMenu(true);
    select(id);
    return;
  }
  row.manualCategory = true;
  setImportRetry(entry,row,false);
  row.pending = false;
  row.status = id ? "已手动选择分类。" : "";
  const status = entry.querySelector(".import-row-status");
  status.textContent = row.status;
  status.hidden = !row.status;
  status.dataset.pending = "false";
  if (row.category !== id) {
    row.category = id;
    if (row.positionId) delete row.positionName;
    delete row.positionId;
    const label = importCategoryPath(id) || "选择分类";
    trigger.querySelector("span").textContent = label;
    trigger.setAttribute("aria-label",row.label + "的分类：" + label);
    updatePositionImportFields(entry,row);
    el("import-error").hidden = true;
    updateImportSummary();
  }
  closeImportCategoryMenu(true);
}

function layoutImportCategoryMenu() {
  if (!importCategoryPicker) return;
  const {trigger,desktop,levels} = importCategoryPicker;
  const menu = el("import-category-menu");
  const viewport = window.visualViewport;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? document.documentElement.clientHeight;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const anchor = trigger.getBoundingClientRect();
  const dialog = trigger.closest(".overlay").firstElementChild.getBoundingClientRect();
  if (anchor.bottom < Math.max(top,dialog.top) || anchor.top > Math.min(top + height,dialog.bottom)) {
    closeImportCategoryMenu();
    return;
  }
  const size = desktop ? Math.min(218,Math.floor((width - 18) / levels)) : Math.min(420,width - 18);
  const reserved = size * (desktop ? levels : 1) + 2;
  const x = desktop ? Math.max(left + 8,Math.min(anchor.left,left + width - reserved - 8)) : left + (width - reserved) / 2;
  const above = anchor.top - top - 12;
  const below = top + height - anchor.bottom - 12;
  const openBelow = below >= 265 || below >= above;
  menu.style.setProperty("--import-category-column",size + "px");
  menu.style.setProperty("--import-category-height",Math.max(44,Math.min(340,openBelow ? below : above)) + "px");
  menu.style.left = x + "px";
  menu.style.top = openBelow ? (anchor.bottom + 4) + "px" : "";
  menu.style.bottom = openBelow ? "" : (window.innerHeight - anchor.top + 4) + "px";
}

function handleImportCategoryKeys(event) {
  if (!importCategoryPicker) return false;
  if (event.key === "Escape") {
    event.preventDefault();
    return closeImportCategoryMenu(true);
  }
  if (event.key === "Tab") {
    closeImportCategoryMenu(true);
    return false;
  }
  const button = event.target.closest(".import-category-choice");
  if (!button) return false;
  const list = button.closest(".import-category-list");
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    focusCategoryChoice((event.key === "ArrowDown" ? button.nextElementSibling : button.previousElementSibling) ?? button);
  } else if (event.key === "ArrowRight" && button.hasAttribute("data-category-branch")) {
    event.preventDefault();
    if (importCategoryPicker.desktop) expandDesktopCategory(button,true);
    else showImportCategoryLevel(button.dataset.categoryChoice);
  } else if (event.key === "ArrowLeft") {
    const back = list.querySelector("[data-category-back]");
    const parent = list.previousElementSibling?.querySelector('[aria-expanded="true"]');
    if (back || parent) event.preventDefault();
    if (back) showImportCategoryLevel(back.dataset.categoryBack);
    if (parent) focusCategoryChoice(parent);
  }
  return true;
}

function bindImportCategoryPicker() {
  const menu = el("import-category-menu");
  el("import-results").addEventListener("click",event => {
    const trigger = event.target.closest("[data-import-category-trigger]");
    if (!trigger) return;
    if (importCategoryPicker?.trigger === trigger) closeImportCategoryMenu(true);
    else openImportCategoryMenu(trigger);
  });
  menu.addEventListener("click",event => {
    const button = event.target.closest(".import-category-choice");
    if (!button || !importCategoryPicker) return;
    const options = button.dataset;
    if ("categoryBack" in options) showImportCategoryLevel(options.categoryBack);
    else if ("categoryClear" in options) applyImportCategory("");
    else if (!importCategoryPicker.desktop && "categoryBranch" in options) showImportCategoryLevel(options.categoryChoice);
    else applyImportCategory(options.categoryCurrent ?? options.categoryChoice);
  });
  menu.addEventListener("pointerover",event => {
    const button = event.target.closest("[data-category-choice]");
    if (!importCategoryPicker?.desktop || event.pointerType !== "mouse") return;
    clearTimeout(categoryHoverTimer);
    if (button) categoryHoverTimer = setTimeout(() => {
      if (button.isConnected) expandDesktopCategory(button);
    },100);
  });
  menu.addEventListener("pointerleave",() => clearTimeout(categoryHoverTimer));
  document.addEventListener("pointerdown",event => {
    if (!importCategoryPicker || menu.contains(event.target) || importCategoryPicker.trigger.contains(event.target)) return;
    closeImportCategoryMenu();
  });
  el("book-overlay").firstElementChild.addEventListener("scroll",layoutImportCategoryMenu,{passive:true,capture:true});
  el("import-overlay").firstElementChild.addEventListener("scroll",layoutImportCategoryMenu,{passive:true,capture:true});
  window.addEventListener("resize",layoutImportCategoryMenu,{passive:true});
  window.visualViewport?.addEventListener("resize",layoutImportCategoryMenu,{passive:true});
  window.visualViewport?.addEventListener("scroll",layoutImportCategoryMenu,{passive:true});
  desktopCategoryPicker.addEventListener("change",() => closeImportCategoryMenu(true));
}
