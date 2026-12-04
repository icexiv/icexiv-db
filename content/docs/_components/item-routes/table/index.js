import styles from "./style.js";

const PAGE_SIZE = 25;
const number = new Intl.NumberFormat("zh-CN");
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
const kinds = new Map(Object.entries({
  emote: "情感动作", customize: "发型／面妆", mount: "坐骑", companion: "宠物",
  ornament: "时尚配饰", barding: "陆行鸟装甲", facewear: "面部配饰",
  indoor: "室内家具", outdoor: "庭具", weapon: "武器／工具",
  equipment: "防具／首饰", heldProp: "手持道具", outfit: "幻化套装", none: "无配方",
  ridingMap: "详细地图（坐骑提速）", mahjongVoice: "方城语音",
}));
const verdicts = new Map(Object.entries({
  match: "一致", "wrong-kind": "分支错误", missing: "缺少配方",
  "missing-targets": "遗漏目标", "extra-targets": "多出目标", "wrong-target": "目标错误",
  "wrong-unlock": "解锁分类错误", conflict: "证据冲突", unchecked: "未核对",
}));

const template = `
  <style>${styles}</style>
  <p class="notice" role="status">正在读取物品分流表…</p>
  <section hidden aria-label="物品分流表">
    <dl class="summary">
      <div><dt>源表 ID 已入库</dt><dd id="total"></dd></div>
      <div><dt>导出与现行规则重算一致</dt><dd id="matches"></dd></div>
      <div><dt>导出有配方</dt><dd id="recipes"></dd></div>
      <div><dt>已按原表核对目标</dt><dd id="verified"></dd></div>
      <div><dt>目标核对发现差异</dt><dd id="reviews"></dd></div>
    </dl>
    <p class="source"></p>
    <div class="filters">
      <label class="search">查找物品<input type="search" id="search" placeholder="物品 ID 或名称"></label>
      <label>DB 导出配方<select id="route"></select></label>
      <label>按证据应有的分支<select id="expected-route"></select></label>
      <label>原表目标核对<select id="verdict"></select></label>
      <label>规则重算<select id="check">
        <option value="">全部</option><option value="match">一致</option><option value="mismatch">有差异</option>
      </select></label>
    </div>
    <table aria-label="物品分流与原表目标核对">
      <colgroup><col class="id-col"><col class="name-col"><col><col><col class="verdict-col"></colgroup>
      <thead><tr><th scope="col">ID</th><th scope="col">物品名</th><th scope="col">DB 导出配方</th><th scope="col">按证据应有</th><th scope="col">原表目标核对</th></tr></thead>
      <tbody></tbody>
    </table>
    <nav class="pagination" aria-label="物品分流分页">
      <span class="count" role="status" aria-live="polite"></span>
      <div class="pages">
        <button id="prev" type="button">上一页</button>
        <label>页码<input id="page" type="number" min="1" step="1" inputmode="numeric"></label>
        <span id="page-count"></span><button id="next" type="button">下一页</button>
      </div>
    </nav>
  </section>`;

const routeKey = row => row.preview?.kind ?? "none";
const routeLabel = kind => kinds.get(kind) ?? kind;
function ratio(n, total) {
  if (!total) return "0 / 0";
  const rounded = percent.format(n / total);
  const percentage = n < total && rounded === percent.format(1) ? "<100%" : rounded;
  return `${number.format(n)} / ${number.format(total)}（${percentage}）`;
}

function basis({ input, preview, check }) {
  if (check === "mismatch") return "导出与重算不一致，展开查看差异";
  if (!preview) return input.unlock ? `解锁分类 · ${input.unlock}，未导出 3D 配方` : "未命中现有配方规则";
  switch (preview.kind) {
    case "emote": return `ItemAction.Data[0] = ${input.data0} → Emote.UnlockLink`;
    case "outfit": return "套装 Item ID → MirageStoreSetItem → 各成员的装备 Item ID";
    case "customize": return `CharaMakeCustomize.HintItem → ${preview.featureKind === "facepaint" ? "面妆" : "发型"} #${preview.featureId}`;
    case "mount":
    case "companion":
    case "ornament": {
      const sheet = { mount: "Mount", companion: "Companion", ornament: "Ornament" }[preview.kind];
      return `动作类型 ${input.actionType} · Data[0] → ${sheet} #${preview.target} → ModelChara`;
    }
    case "barding": return `动作类型 ${input.actionType} · Data[0] → BuddyEquip #${preview.target}`;
    case "facewear": return input.actionType === 20086
      ? `旧眼镜 Ornament #${input.data0} → 迁移配对 → Glasses #${preview.glasses}`
      : `动作类型 ${input.actionType} · AdditionalData → Glasses #${preview.glasses}`;
    case "indoor":
    case "outdoor": {
      const sheet = preview.kind === "indoor" ? "HousingFurniture" : "HousingYardObject";
      return `物品 ID → ${sheet} · ModelKey ${preview.housingKey}`;
    }
    case "weapon":
    case "equipment": {
      const models = [input.main && `主模型 ${input.main}`, input.sub && `副模型 ${input.sub}`].filter(Boolean);
      return [`装备槽 ${input.slot}`, ...models].join(" · ");
    }
    case "heldProp": return "无装备槽 · 主模型低 16 位为 9901";
    default: return "展开查看配方";
  }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function actualTarget(preview) {
  if (!preview) return null;
  return preview.emotes?.map(entry => entry.emote) ?? preview.itemIds ?? preview.glasses ?? preview.target ??
    preview.featureIds ?? preview.featureId ?? preview.housingKeys ?? preview.housingKey;
}

function expectedTarget(semantic) {
  const target = semantic?.target;
  if (!target) return null;
  return target.selectable ?? target.itemIds ?? target.glasses ?? target.target ?? target.featureIds ?? target.placeName ?? target.voice;
}

function routeCell(kind, target, variants) {
  const cell = element("td", kind ? routeLabel(kind) : "—");
  if (target != null) {
    const ids = Array.isArray(target) ? target : [target];
    if (ids.length) cell.append(element("small", ids.map(id => `#${id}`).join("、")));
  }
  if (variants?.length) cell.append(element("small", `附属变体 ${variants.map(id => `#${id}`).join("、")}`));
  return cell;
}

function setOptions(select, label, counts, names) {
  select.replaceChildren(new Option(label, ""));
  for (const [key, count] of counts) {
    select.add(new Option(`${names.get(key) ?? key}（${number.format(count)}）`, key));
  }
}

function count(map, key) { map.set(key, (map.get(key) ?? 0) + 1); }

export default class ItemRoutes extends HTMLElement {
  static observedAttributes = ["notist-source"];
  #root;
  #loadController;
  #rows = [];
  #filtered = [];
  #page = 1;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
    this.#root.innerHTML = template;
    this.#get("#search").addEventListener("input", () => this.#filter());
    for (const id of ["#route", "#expected-route", "#verdict", "#check"]) {
      this.#get(id).addEventListener("change", () => this.#filter());
    }
    this.#get("#prev").addEventListener("click", () => this.#renderPage(this.#page - 1));
    this.#get("#next").addEventListener("click", () => this.#renderPage(this.#page + 1));
    const page = this.#get("#page");
    page.addEventListener("change", () => this.#renderPage(page.valueAsNumber));
    page.addEventListener("keydown", event => {
      if (event.key === "Enter") this.#renderPage(page.valueAsNumber);
    });
    this.#get("tbody").addEventListener("click", event => {
      const button = event.target.closest("button.item");
      if (button) this.#toggle(button);
    });
  }
  #get(selector) { return this.#root.querySelector(selector); }

  connectedCallback() { this.#load(); }
  disconnectedCallback() { this.#loadController?.abort(); }
  attributeChangedCallback() { if (this.isConnected) this.#load(); }

  async #load() {
    this.#loadController?.abort();
    const controller = this.#loadController = new AbortController();
    const notice = this.#get(".notice");
    notice.textContent = "正在读取物品分流表…";
    notice.hidden = false;
    this.#get("section").hidden = true;
    try {
      const embedded = this.querySelector('script[type="application/json"]');
      let snapshot;
      if (embedded) snapshot = JSON.parse(embedded.textContent);
      else {
        const source = this.getAttribute("notist-source");
        if (!source) throw new Error("缺少数据地址");
        const response = await fetch(new URL(source, this.baseURI), { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const file = await response.blob();
        const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        const body = header[0] === 0x1f && header[1] === 0x8b
          ? file.stream().pipeThrough(new DecompressionStream("gzip"))
          : file;
        snapshot = await new Response(body).json();
      }
      if (controller.signal.aborted) return;
      this.#setData(snapshot);
      this.#get("section").hidden = false;
      notice.hidden = true;
    } catch (error) {
      if (!controller.signal.aborted) notice.textContent = `物品分流表读取失败（${error.message}）`;
    }
  }

  #setData({ source, rows }) {
    this.#rows = rows;
    const counts = new Map();
    const expectedCounts = new Map();
    const verdictCounts = new Map();
    let matches = 0;
    for (const row of rows) {
      count(counts, routeKey(row));
      if (row.semantic) count(expectedCounts, row.semantic.kind);
      count(verdictCounts, row.semantic?.status ?? "unchecked");
      if (row.check === "match") matches++;
    }
    const missing = counts.get("none") ?? 0;
    const verified = rows.length - (verdictCounts.get("unchecked") ?? 0);
    const differences = verified - (verdictCounts.get("match") ?? 0);
    this.#get("#total").textContent = ratio(source.commonIds, source.sourceIds);
    this.#get("#matches").textContent = ratio(matches, rows.length);
    this.#get("#recipes").textContent = ratio(rows.length - missing, rows.length);
    this.#get("#verified").textContent = ratio(verified, rows.length);
    this.#get("#reviews").textContent = ratio(differences, verified);
    this.#get(".source").textContent = [
      `库中缺少源表 ID ${number.format(source.sourceIds - source.commonIds)} 个 · 库中多出 ID ${number.format(source.extraIds)} 个`,
      source.gameVersion && `数据版本 ${source.gameVersion}`,
      source.csvCommit && `CSV 提交 ${source.csvCommit.slice(0, 10)}`,
      source.itemsSha256 && `items.json SHA-256 ${source.itemsSha256.slice(0, 12)}…`,
    ].filter(Boolean).join(" · ");
    setOptions(this.#get("#route"), "全部配方", counts, kinds);
    setOptions(this.#get("#expected-route"), "全部分支", expectedCounts, kinds);
    const verdict = this.#get("#verdict");
    setOptions(verdict, "全部结果", verdictCounts, verdicts);
    verdict.add(new Option(`全部差异（${number.format(differences)}）`, "differences"), 1);
    this.#filter();
  }

  #filter() {
    const query = this.#get("#search").value.trim().toLowerCase();
    const route = this.#get("#route").value;
    const check = this.#get("#check").value;
    const expectedRoute = this.#get("#expected-route").value;
    const verdict = this.#get("#verdict").value;
    const id = /^\d+$/.test(query) ? Number(query) : null;
    this.#filtered = this.#rows.filter(row => {
      const status = row.semantic?.status ?? "unchecked";
      const verdictMatches = verdict === "differences" ? status !== "unchecked" && status !== "match" : !verdict || verdict === status;
      return verdictMatches && (!expectedRoute || row.semantic?.kind === expectedRoute) &&
        (!route || routeKey(row) === route) && (!check || row.check === check) &&
        (!query || (id !== null ? row.id === id : row.name.toLowerCase().includes(query)));
    });
    this.#renderPage(1);
  }

  #renderPage(requested) {
    const count = this.#filtered.length;
    const pages = Math.ceil(count / PAGE_SIZE);
    const page = Number.isFinite(requested) ? Math.floor(requested) : this.#page;
    this.#page = Math.min(Math.max(1, page), pages || 1);
    const start = (this.#page - 1) * PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, count);
    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const row = this.#filtered[i];
      const detailId = `detail-${row.id}`;
      const tr = element("tr");
      const button = element("button", row.name || "（无名称）", "item");
      button.type = "button";
      button.dataset.index = i;
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", detailId);
      const name = element("td");
      name.append(button);
      const route = routeCell(routeKey(row), actualTarget(row.preview), row.preview?.variants?.map(entry => entry.emote));
      if (row.check === "mismatch") route.append(element("span", "重算有差异", "mismatch"));
      const semantic = row.semantic;
      const status = semantic?.status ?? "unchecked";
      const expected = routeCell(semantic?.kind, expectedTarget(semantic), semantic?.target?.variants);
      if (["ridingMap", "mahjongVoice"].includes(semantic?.kind)) expected.append(element("small", "无需 3D 配方"));
      tr.append(element("td", row.id, "id"), name, route, expected,
        element("td", verdicts.get(status) ?? status, status === "unchecked" ? "muted" : undefined));
      const detail = element("tr", undefined, "detail");
      detail.id = detailId;
      detail.hidden = true;
      fragment.append(tr, detail);
    }
    if (!count) {
      const tr = element("tr");
      const td = element("td", "没有符合条件的物品", "empty");
      td.colSpan = 5;
      tr.append(td);
      fragment.append(tr);
    }
    this.#get("tbody").replaceChildren(fragment);
    this.#get(".count").textContent = count ? `第 ${number.format(start + 1)}–${number.format(end)} 项，共 ${number.format(count)} 项` : "共 0 项";
    this.#get("#prev").disabled = this.#page <= 1;
    this.#get("#next").disabled = this.#page >= pages;
    const input = this.#get("#page");
    input.disabled = !pages;
    input.max = pages || 1;
    input.value = pages ? this.#page : "";
    this.#get("#page-count").textContent = `/ ${number.format(pages)}`;
  }

  #toggle(button) {
    const detail = this.#root.getElementById(button.getAttribute("aria-controls"));
    if (!detail.firstChild) {
      const row = this.#filtered[Number(button.dataset.index)];
      const cell = element("td");
      cell.colSpan = 5;
      const section = (label, value) => cell.append(element("h4", label), element("pre", JSON.stringify(value, null, 2)));
      section("物品与动作输入", row.input);
      cell.append(element("p", basis(row)));
      section("导出配方 · item.preview", row.preview);
      if (row.check === "mismatch" && "expected" in row) {
        section("规则重算配方", row.expected);
        section("规则重算解锁分类", row.expectedUnlock);
      }
      if (row.issue) cell.append(element("p", row.issue));
      if (row.semantic) {
        section(`应有的目标 · ${routeLabel(row.semantic.kind)}`, row.semantic.target);
        cell.append(element("p", row.semantic.evidence));
      }
      if (row.review) cell.append(element("h4", "分流差异"), element("p", row.review));
      detail.append(cell);
    }
    detail.hidden = !detail.hidden;
    button.setAttribute("aria-expanded", String(!detail.hidden));
  }
}
