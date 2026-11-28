// Serapi Web Workspace v2 — synthetic prototype data, no network.
let segments = [];
let contextLines = [];
let qaIssues = [];
let hits = [];
let projectInfo = {};
let workspaceSource = "synthetic";
let qaConfig = null;
let uiConfig = { outer_theme: "teal", editor_font_size: 16, editor_line_style: "zebra" };

const statusLabels = {
  confirmed: "已确认", edited: "编辑", reviewer1: "R1", reviewer2: "R2",
  rejected: "拒绝", untranslated: "未译", draft: "草稿"
};
const statusClass = { confirmed: "confirmed", edited: "edited", reviewer1: "r1", reviewer2: "r2", rejected: "rejected", untranslated: "untranslated", draft: "edited" };

function applySnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.segments) || !snapshot.segments.length) return false;
  segments = snapshot.segments;
  contextLines = Array.isArray(snapshot.contextLines) ? snapshot.contextLines : [];
  qaIssues = Array.isArray(snapshot.qa) ? snapshot.qa : [];
  hits = Array.isArray(snapshot.hits) ? snapshot.hits : [];
  projectInfo = snapshot.project || {};
  workspaceSource = snapshot.source || (snapshot.synthetic ? "synthetic" : "engine-listRows");
  state.current = Math.max(0, Math.min(segments.length - 1, Number(snapshot.current) || 0));
  state.currentLine = Math.max(0, Number(snapshot.currentLine) || 0);
  state.selectedHit = 0;
  if (projectInfo.name) document.querySelector(".crumb-project").textContent = projectInfo.name;
  if ("file" in projectInfo) document.querySelector(".crumb-file").textContent = projectInfo.file || "—";
  if ("languages" in projectInfo) document.querySelector(".lang").textContent = projectInfo.languages || "—";
  if (projectInfo.progress) {
    const p = projectInfo.progress;
    $("#progressText").textContent = `${Number(p.done || 0).toLocaleString()} / ${Number(p.total || 0).toLocaleString()}`;
    const bar = document.querySelector(".mini-progress i");
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(p.percent) || 0))}%`;
    document.querySelector("#statusProgress").textContent =
      `${Number(p.done || 0).toLocaleString()} / ${Number(p.total || 0).toLocaleString()} · ${Number(p.percent || 0).toFixed(1)}%`;
  } else {
    document.querySelector("#statusProgress").textContent = "—";
  }
  document.querySelector("#contextPanel").hidden = contextLines.length === 0;
  const dictionary = snapshot.dictionary || null;
  document.querySelector("#dictSection").hidden = !dictionary;
  if (dictionary) {
    document.querySelector("#dictTerm").textContent = dictionary.term || "";
    document.querySelector("#dictReading").textContent = dictionary.reading || "";
    document.querySelector("#dictMeaning").textContent = dictionary.meaning || "";
    document.querySelector(".dict-source").textContent = dictionary.source || "个人库";
  }
  return true;
}

async function loadEngineSnapshot() {
  const host = window.serapiHost;
  if (!host || !host.invokeEngineApi || !host.sidecar) return false;
  // The engine page may still be loading when the workspace boots. Retry
  // briefly before falling back to the synthetic snapshot.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const listed = await host.invokeEngineApi("listRows", []);
      if (listed && listed.ok && listed.value && listed.value.ok) {
        const rows = listed.value.rows;
        if (Array.isArray(rows) && rows.length) {
          const normalized = await host.sidecar.call("workspace.normalize", {
            rows,
            project: { name: "memoQ", file: "", languages: "", progress: null },
          });
          if (normalized && normalized.ok && normalized.result) {
            return applySnapshot(normalized.result);
          }
        }
      }
    } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return false;
}

async function loadSyntheticSnapshot() {
  if (!window.serapiHost || !window.serapiHost.sidecar) return false;
  try {
    const reply = await window.serapiHost.sidecar.call("workspace.snapshot", {});
    if (!reply || !reply.ok || !reply.result) return false;
    return applySnapshot(reply.result);
  } catch (_) {
    return false;
  }
}

async function loadWorkspaceSnapshot() {
  if (await loadEngineSnapshot()) return true;
  return loadSyntheticSnapshot();
}

const state = { current: 2, currentLine: 3, filter: "all", hitFilter: "all", selectedHit: 0, contextCollapsed: false };
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function visibleSegments() {
  if (state.filter === "all") return segments;
  if (state.filter === "attention") return segments.filter((s) => s.qa > 0);
  if (state.filter === "review") return segments.filter((s) => ["reviewer1", "reviewer2"].includes(s.status));
  if (state.filter === "done") return segments.filter((s) => ["confirmed", "reviewer1", "reviewer2"].includes(s.status));
  return segments;
}

function renderSegmentList() {
  $("#segList").innerHTML = visibleSegments().map((s) => {
    const active = segments[state.current].no === s.no;
    const rate = s.rate === null ? "—" : s.rate + "%";
    const qa = s.qa ? `<span class="seg-qas">● ${s.qa}</span>` : "";
    return `<div class="seg ${active ? "active" : ""}" data-no="${s.no}" data-status="${s.status}">
      <div class="seg-no">${s.no}</div><div class="seg-indicator"></div>
      <div class="seg-txt"><div class="seg-src">${esc(s.src)}</div><div class="seg-tgt">${esc(s.tgt)}</div>
        <div class="seg-meta"><span class="badge ${statusClass[s.status]}">${statusLabels[s.status]}</span>${qa}<span class="seg-rate">${rate}</span></div>
      </div></div>`;
  }).join("");
  $("#segCount").textContent = visibleSegments().length;
  $$("#segList .seg").forEach((el) => el.addEventListener("click", () => selectSegment(Number(el.dataset.no))));
}

function renderContext() {
  const seg = segments[state.current];
  $("#ctxSpeaker").textContent = seg.speaker || "—";
  $("#contextTrack").innerHTML = contextLines.map(([label, text], i) => `<div class="ctx-item ${i === 2 ? "current" : ""}">
    <div class="ctx-no">${i === 2 ? '<span class="ctx-current-mark"></span>' : ""}${label}</div>
    <div class="ctx-src">${esc(text)}</div></div>`).join("");
}

function codeRows(seg, qaLine = -1) {
  const count = Math.max(seg.srcLines.length, seg.tgtLines.length);
  const rows = [];
  for (let i = 0; i < count; i++) {
    const classes = ["code-row"];
    if (i === state.currentLine) classes.push("current");
    if (i === qaLine) classes.push("qa-row");
    const src = seg.srcLines[i] === undefined ? "" : seg.srcLines[i];
    const tgt = seg.tgtLines[i] === undefined ? "" : seg.tgtLines[i];
    rows.push(`<div class="${classes.join(" ")}" data-line="${i}">
      <div class="line-no">${String(i + 1).padStart(2, "0")}</div>
      <div class="line-text source-text">${esc(src)}</div>
      <div class="row-divider"></div>
      <div class="line-no">${String(i + 1).padStart(2, "0")}</div>
      <div class="line-text target-text" contenteditable="true" spellcheck="false">${esc(tgt)}</div>
    </div>`);
  }
  return rows.join("");
}

function renderEditor(seg) {
  $("#editorRow").textContent = "第 " + seg.no + " 段";
  $("#editorKey").textContent = seg.key;
  const srcChars = (seg.src || "").length;
  const tgtChars = (seg.tgt || "").length;
  $("#editorStat").textContent = `${seg.srcLines.length} 行 · ${srcChars} / ${tgtChars} 字`;
  $("#codePane").innerHTML = codeRows(seg, qaIssues[0] ? qaIssues[0].line : -1);
  const qaLine = qaIssues.find((q) => q.severity === "error");
  if (qaLine) {
    const row = $("#codePane").querySelector(`.code-row[data-line="${qaLine.line}"]`);
    const text = row && row.querySelector(".target-text");
    if (text && text.textContent.includes(qaLine.match)) {
      text.innerHTML = esc(text.textContent).replace(qaLine.match, `<span class="qa-mark">${qaLine.match}</span>`);
    }
  }
  $$("#codePane .target-text").forEach((el) => el.addEventListener("input", () => {
    $("#statusNote").textContent = "草稿 · 有未保存修改";
    $("#targetState").textContent = "草稿";
    seg._dirty = true;
  }));
  $$("#codePane .code-row").forEach((row) => {
    row.addEventListener("click", () => {
      state.currentLine = Number(row.dataset.line);
      $$("#codePane .code-row.current").forEach((r) => r.classList.remove("current"));
      row.classList.add("current");
    });
  });
  $("#targetState").textContent = statusLabels[seg.status];
  $("#infoSpeaker").textContent = seg.speaker || "—";
  $("#infoContext").textContent = seg.contextId || "—";
  $("#infoComments").textContent = Number.isFinite(seg.comments) ? seg.comments : "—";
  $("#infoLocked").textContent = seg.locked ? "是" : "—";
  document.querySelector("#statusCurrent").textContent =
    `${seg.no} / ${segments.length ? segments[segments.length - 1].no : seg.no}`;
  document.querySelector("#railId").textContent = "#" + seg.no;
}

function renderQA() {
  const errors = qaIssues.filter((q) => q.severity === "error").length;
  const warnings = qaIssues.filter((q) => q.severity === "warn").length;
  $("#qaCount").textContent = qaIssues.length;
  const severity = $("#qaSeverity");
  severity.innerHTML = qaIssues.length
    ? `${errors ? '<i class="dot error"></i>' + errors + " 错误 " : ""}${warnings ? '<i class="dot warn"></i>' + warnings + " 警告" : ""}`
    : "无问题";
  $("#qaList").innerHTML = qaIssues.length ? qaIssues.map((q, i) => `<div class="qa-item ${q.severity}" data-index="${i}" tabindex="0">
    <div class="qa-icon">!</div><div class="qa-line">${q.line + 1}</div>
    <div><div class="qa-rule">${q.rule}</div><div class="qa-msg">${esc(q.msg)}</div></div></div>`).join("") : '<div class="rail-empty">当前段没有质量问题</div>';
  $$("#qaList .qa-item").forEach((el) => {
    el.addEventListener("click", () => focusQA(Number(el.dataset.index)));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusQA(Number(el.dataset.index)); } });
  });
}

function visibleHits() { return state.hitFilter === "all" ? hits : hits.filter((h) => h.type === state.hitFilter); }

function renderHits() {
  const list = visibleHits();
  $("#hitCount").textContent = list.length;
  $("#hitList").innerHTML = list.length ? list.map((h, i) => {
    const idx = hits.indexOf(h);
    return `<div class="hit ${idx === state.selectedHit ? "selected" : ""}" data-index="${idx}" tabindex="0">
      <div class="hit-rate ${h.type === "TB" ? "tb" : ""}">${h.type === "TB" ? "TB" : h.rate}</div>
      <div><div class="hit-src">${esc(h.src)}</div><div class="hit-tgt">${esc(h.tgt)}</div></div></div>`;
  }).join("") : '<div class="rail-empty">当前段没有记忆或术语命中</div>';
  $$("#hitList .hit").forEach((el) => {
    const choose = () => selectHit(Number(el.dataset.index));
    el.addEventListener("click", choose);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
  });
  renderHitDetail();
}

function selectHit(index) {
  state.selectedHit = index;
  renderHits();
}
function renderHitDetail() {
  const h = hits[state.selectedHit];
  if (!h) { $("#hitDetail").innerHTML = ""; return; }
  $("#hitDetail").innerHTML = `<div class="detail-title"><span class="detail-rate">${h.type === "TB" ? "TB" : h.rate}</span><span>${h.type === "TB" ? "术语库命中" : "TM 命中"}</span></div>
    <div class="detail-meta">${esc(h.meta)}</div>
    <div class="detail-segments"><div><span>原文</span><p>${esc(h.src)}</p></div><div><span>译文</span><p>${esc(h.tgt)}</p></div></div>
    <div class="detail-actions"><b>双击插入</b><span>·</span><span>Ctrl+数字快捷插入</span></div>`;
}

function focusQA(index) {
  const q = qaIssues[index]; if (!q) return;
  const row = $("#codePane").querySelector(`.code-row[data-line="${q.line}"]`);
  if (row) {
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    const text = row.querySelector(".target-text");
    if (text && q.match) {
      text.innerHTML = esc(text.textContent).replace(q.match, `<span class="qa-mark">${q.match}</span>`);
      text.querySelector(".qa-mark")?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
  $("#statusNote").textContent = `QA · ${q.rule} · 第 ${segments[state.current].no} 段`;
}

async function ensureQaConfig() {
  if (qaConfig) return qaConfig;
  try {
    const reply = await window.serapiHost.sidecar.call("qa.config", {});
    qaConfig = reply && reply.ok && reply.result
      ? { rules: reply.result.rules || {}, options: reply.result.options || {} }
      : { rules: {}, options: {} };
  } catch (_) {
    qaConfig = { rules: {}, options: {} };
  }
  return qaConfig;
}

async function loadHitsForSegment(seg, index) {
  if (workspaceSource !== "engine-listRows") return;
  const host = window.serapiHost;
  if (!host || !host.invokeEngineApi || !host.sidecar) return;
  try {
    const started = await host.invokeEngineApi("tmHitsReq", [seg.no]);
    if (!started || !started.ok) return;
    let raw = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      const polled = await host.invokeEngineApi("tmHitsPoll", []);
      if (!polled || !polled.ok || !polled.value) continue;
      raw = polled.value;
      const status = typeof raw === "string" ? (() => { try { return JSON.parse(raw).status; } catch (_) { return ""; } })() : raw.status;
      if (status === "done") break;
    }
    if (!raw) return;
    const normalized = await host.sidecar.call("workspace.normalize_hits", { raw });
    if (!normalized || !normalized.ok || !normalized.result || !normalized.result.ok) return;
    if (segments[index] !== seg) return;
    hits = normalized.result.hits || [];
    state.selectedHit = 0;
    renderHits();
  } catch (_) {}
}

async function applyContextRows(rows, currentNo, currentText) {
  const host = window.serapiHost;
  if (!host || !host.sidecar) return;
  try {
    const normalized = await host.sidecar.call("workspace.normalize_context", {
      rows: rows || [], currentNo, currentText: currentText || "",
    });
    if (!normalized || !normalized.ok || !normalized.result || !normalized.result.ok) return;
    contextLines = normalized.result.contextLines || [];
    renderContext();
    document.querySelector("#contextPanel").hidden = !contextLines.some((line) => line[1]);
  } catch (_) {}
}

async function loadContextForSegment(seg, index) {
  if (workspaceSource !== "engine-listRows") return;
  const host = window.serapiHost;
  if (!host || !host.invokeEngineApi) return;
  try {
    const started = await host.invokeEngineApi("previewContextReq", []);
    if (segments[index] !== seg) return;
    if (started && started.ok && started.value && Array.isArray(started.value.rows)) {
      await applyContextRows(started.value.rows, seg.no, seg.src);
    }
  } catch (_) {}
}

let dictTimer = null;

async function lookupSelectedWord(word) {
  const host = window.serapiHost;
  const section = document.querySelector("#dictSection");
  if (!host || !host.sidecar || !section) return;
  try {
    const reply = await host.sidecar.call("dictionary.query", { word });
    const result = reply && reply.ok ? reply.result : null;
    if (!result || !result.ok || !Array.isArray(result.hits) || !result.hits.length) {
      section.hidden = true;
      return;
    }
    const hit = result.hits[0];
    const entry = String((hit.entries && hit.entries[0]) || "").trim();
    if (!entry) { section.hidden = true; return; }
    const lines = entry.split("\n");
    const first = lines.shift() || "";
    let reading = "";
    if (first.includes(word)) reading = first.replace(word, "").trim();
    document.querySelector("#dictTerm").textContent = result.word || word;
    document.querySelector("#dictReading").textContent = reading;
    document.querySelector("#dictMeaning").textContent = lines.join(" · ").trim() || entry;
    document.querySelector("#dictSection .dict-source").textContent = hit.name || "词典";
    section.hidden = false;
  } catch (_) {}
}

async function saveCurrentSegment(confirm) {
  if (workspaceSource !== "engine-listRows") {
    toast("当前是合成快照，不能写回 memoQ");
    return;
  }
  const host = window.serapiHost;
  const seg = segments[state.current];
  if (!host || !seg || !seg.key) return;
  if (seg._hasTags) {
    toast("该段含 memoQ tag，暂不支持从 Web 编辑器写回");
    return;
  }
  const targetEls = Array.from(document.querySelectorAll("#codePane .target-text"));
  const tgtLines = targetEls.map((el) => String(el.textContent || ""));
  const tokens = [];
  tgtLines.forEach((line, i) => {
    if (i) tokens.push({ t: "newline" });
    if (line) tokens.push({ t: "text", v: line });
  });
  try {
    const stateReply = await host.invokeEngineApi("editorState", []);
    const flags = (stateReply && stateReply.ok && stateReply.value) || {};
    const decisionReply = await host.sidecar.call("write.decide", {
      intent: confirm ? "confirm" : "save",
      state: {
        tracking: !!(flags.tracking || (flags.editFlags && flags.editFlags.tracking)),
        read_only: !!(flags.readOnly || flags.read_only || (flags.editFlags && flags.editFlags.readOnly)),
        locked: !!seg.locked,
        has_row_id: true,
        author: String(flags.author || ""),
      },
    });
    const decision = decisionReply && decisionReply.ok ? decisionReply.result : null;
    if (!decision || !decision.ok || !decision.allowed) {
      toast((decision && (decision.reason || toastError(decision.error)))
        || i18nText("workspace.toast.write_blocked", null, "写入被策略阻止"));
      return;
    }
    const write = await host.invokeEngineApi("writeSegment", [tokens, seg.key]);
    if (!write || !write.ok || !write.value || !write.value.ok) {
      const failure = write && (write.value && write.value.err || write.error);
      toast(i18nText("workspace.toast.write_failed", { reason: toastError(failure) }, toastError(failure)));
      return;
    }
    if (confirm) {
      const confirmed = await host.invokeEngineApi("confirmSegment", [seg.no]);
      if (!confirmed || !confirmed.ok || !confirmed.value || !confirmed.value.ok) {
        toast("保存完成，但确认失败");
        return;
      }
    }
    seg.tgtLines = tgtLines;
    seg.tgt = tgtLines.join(" ");
    seg.status = confirm ? "confirmed" : "edited";
    seg._dirty = false;
    seg._detailLoaded = false;
    renderSegmentList();
    renderEditor(seg);
    $("#statusNote").textContent = confirm
      ? `第 ${seg.no} 段 · 已保存并确认`
      : `第 ${seg.no} 段 · 已保存`;
    toast(confirm ? "已确认当前段" : "已保存当前段");
  } catch (err) {
    toast(i18nText("workspace.toast.write_error", { reason: toastError(err) }, toastError(err)));
  }
}

function initDictionarySelection() {
  if (!window.serapiHost || !window.serapiHost.sidecar) return;
  document.addEventListener("selectionchange", () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const text = String(selection.toString() || "").trim();
    if (!text || text.length > 40) return;
    const node = selection.anchorNode;
    const el = node && (node.nodeType === 3 ? node.parentElement : node);
    if (!el || !el.closest || !el.closest("#codePane")) return;
    clearTimeout(dictTimer);
    dictTimer = setTimeout(() => lookupSelectedWord(text), 220);
  });
  // Double-click inside a paired row is the deliberate lookup gesture.
  document.querySelector("#codePane").addEventListener("dblclick", () => {
    const selection = window.getSelection();
    const text = String(selection ? selection.toString() : "").trim();
    if (text) lookupSelectedWord(text);
  });
}

function initEngineEvents() {
  const host = window.serapiHost;
  if (!host || !host.onEngineEvent) return;
  host.onEngineEvent((event) => {
    if (!event || event.type !== "preview-context") return;
    const data = event.data || {};
    if (!data.ok || !Array.isArray(data.rows) || !segments[state.current]) return;
    applyContextRows(data.rows, segments[state.current].no, segments[state.current].src);
  });
}

async function loadSegmentDetail(index) {
  if (workspaceSource !== "engine-listRows") return;
  const host = window.serapiHost;
  const seg = segments[index];
  if (!host || !host.invokeEngineApi || !host.sidecar || !seg || seg._detailLoaded) return;
  seg._detailLoaded = true;
  if (workspaceSource === "engine-listRows") {
    qaIssues = [];
    hits = [];
    renderQA();
    renderHits();
  }
  try {
    const raw = await host.invokeEngineApi("readSegment", [seg.key]);
    if (!raw || !raw.ok || !raw.value) return;
    const normalized = await host.sidecar.call("workspace.normalize_segment", { segment: raw.value });
    if (!normalized || !normalized.ok || !normalized.result || !normalized.result.ok) return;
    Object.assign(seg, normalized.result.segment);
    seg._hasTags = Array.isArray(raw.value.tokens) && raw.value.tokens.some((t) => t && t.t === "tag");
    if (segments[state.current] !== seg) return;
    try {
      const info = await host.invokeEngineApi("segmentInfo", [seg.no]);
      if (info && info.ok && info.value && info.value.ok) {
        seg.contextId = info.value.contextId || "";
        seg.originalId = info.value.originalId || "";
        seg.comments = Array.isArray(info.value.comments) ? info.value.comments.length : 0;
        if (info.value.speaker) seg.speaker = String(info.value.speaker);
      }
    } catch (_) {}
    if (host.lintEngine) {
      const config = await ensureQaConfig();
      const lint = await host.lintEngine({
        rules: config.rules,
        options: config.options,
        source: raw.value.srcTokens || [],
        target: raw.value.tokens || [],
        terms: [],
      });
      if (lint && lint.ok && lint.result && lint.result.ok) {
        qaIssues = (lint.result.warnings || []).map((w) => ({
          severity: ["digits", "terms", "tags"].includes(w.rule) ? "error" : "warn",
          rule: w.label || w.rule || "",
          msg: w.message || "",
          line: Math.max(0, Number(w.line) || 0),
          match: "",
        }));
        seg.qa = qaIssues.length;
      }
    }
    renderSegmentList();
    renderQA();
    renderEditor(seg);
    loadHitsForSegment(seg, index);
    loadContextForSegment(seg, index);
    $("#statusNote").textContent = `第 ${seg.no} 段 · 已载入译文`;
  } catch (_) {
    seg._detailLoaded = false;
  }
}

function selectSegment(no) {
  const idx = segments.findIndex((s) => s.no === no); if (idx < 0) return;
  state.current = idx;
  renderSegmentList(); renderContext(); renderEditor(segments[idx]);
  $("#statusNote").textContent = `第 ${segments[idx].no} 段 · ${statusLabels[segments[idx].status]}`;
  document.querySelector(`#segList .seg[data-no="${no}"]`)?.scrollIntoView({ block: "nearest" });
  loadSegmentDetail(idx);
}

$$("#filters .filter").forEach((btn) => btn.addEventListener("click", () => {
  $$("#filters .filter").forEach((b) => b.classList.toggle("active", b === btn));
  state.filter = btn.dataset.filter; renderSegmentList();
}));
$$("#hitFilters .mini-filter").forEach((btn) => btn.addEventListener("click", () => {
  $$("#hitFilters .mini-filter").forEach((b) => b.classList.toggle("active", b === btn));
  state.hitFilter = btn.dataset.type; renderHits();
}));
$("#ctxToggle").addEventListener("click", () => {
  state.contextCollapsed = !state.contextCollapsed;
  $("#contextPanel").classList.toggle("collapsed", state.contextCollapsed);
  $("#ctxToggle").textContent = state.contextCollapsed ? "展开" : "收起";
});
$("#themeToggle").addEventListener("click", () => {
  const next = document.body.classList.contains("dark") ? "teal" : "dark";
  saveUiConfig({ outer_theme: next });
});
$("#moreBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const open = $("#moreMenu").classList.toggle("open");
  $("#moreBtn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("#moreMenu") && !e.target.closest("#moreBtn")) $("#moreMenu").classList.remove("open");
});
$$("[data-action]").forEach((el) => el.addEventListener("click", () => {
  if (el.dataset.action === "引擎" && window.serapiHost) {
    window.serapiHost.showEngine();
    toast("切换到 memoQ Engine WebView");
  } else if (el.dataset.action === "账号" && window.serapiHost) {
    const welcome = document.querySelector("#welcome");
    if (welcome) welcome.hidden = false;
  } else if (el.dataset.action === "设置") {
    openSettings();
  } else {
    toast(`${el.dataset.action} · 原型入口`);
  }
  $("#moreMenu").classList.remove("open");
}));
$("#openDict").addEventListener("click", () => toast("打开完整词典浮层 · 原型入口"));
$("#commandBtn").addEventListener("click", () => toast("命令面板 · 原型入口"));

// Prefixes belong in the catalog too: concatenating a literal prefix with a
// translated tail produced mixed-language output ("写回失败：This segment is read-only…").
function i18nText(key, params, fallback) {
  const i18n = window.serapiI18n;
  const text = i18n && typeof i18n.t === "function" ? i18n.t(key, params) : "";
  return text || fallback || "";
}

// Sidecar failures reach the toast as a code; show the localized text (electron.error.<code>).
function toastError(input) {
  const i18n = window.serapiI18n;
  if (i18n && typeof i18n.error === "function") return i18n.error(input);
  const raw = input && typeof input === "object" ? (input.code || input.error || input.message) : input;
  return String(raw || "");
}

function toast(text) {
  const el = $("#toast"); el.textContent = text; el.classList.add("show");
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 1800);
}

$("#segList").addEventListener("keydown", (e) => {
  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  const next = Math.max(0, Math.min(segments.length - 1, state.current + (e.key === "ArrowDown" ? 1 : -1)));
  selectSegment(segments[next].no);
});

/* column splitter: one handle, CSS variables, persisted ratio */
const split = { value: 40 };
try { const saved = Number(localStorage.getItem("serapi:split")); if (saved >= 28 && saved <= 65) split.value = saved; } catch (_) {}

function applySplit(value) {
  split.value = Math.max(28, Math.min(65, value));
  const body = document.querySelector(".editor-body");
  if (body) {
    body.style.setProperty("--src-fr", split.value + "fr");
    body.style.setProperty("--tgt-fr", (100 - split.value) + "fr");
  }
  requestAnimationFrame(updateSplitHandle);
}
function updateSplitHandle() {
  const handle = document.querySelector("#colResizer");
  const pane = document.querySelector("#codePane");
  const first = pane && pane.querySelector(".code-row");
  if (!handle || !first) return;
  const body = document.querySelector(".editor-body");
  const bodyRect = body.getBoundingClientRect();
  const source = first.querySelector(".source-text");
  if (!source) return;
  handle.style.left = (source.getBoundingClientRect().right - bodyRect.left + 3) + "px";
}
function initSplitter() {
  const handle = document.querySelector("#colResizer");
  const body = document.querySelector(".editor-body");
  if (!handle || !body) return;
  applySplit(split.value);

  let dragging = false;
  const onMove = (e) => {
    if (!dragging) return;
    const pane = document.querySelector("#codePane");
    const first = pane && pane.querySelector(".code-row");
    if (!first) return;
    const bodyRect = body.getBoundingClientRect();
    const source = first.querySelector(".source-text");
    if (!source) return;
    const left = bodyRect.left + 30 + 7;
    const right = bodyRect.right - 16 - 30 - 7;
    const pct = ((e.clientX - left) / Math.max(1, right - left)) * 100;
    applySplit(pct);
  };
  const stop = () => {
    dragging = false;
    handle.classList.remove("dragging");
    try { localStorage.setItem("serapi:split", String(Math.round(split.value))); } catch (_) {}
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", stop);
  };
  handle.addEventListener("pointerdown", (e) => {
    dragging = true;
    handle.classList.add("dragging");
    handle.setPointerCapture?.(e.pointerId);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
  });
  handle.addEventListener("dblclick", () => applySplit(40));
  handle.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    applySplit(split.value + (e.key === "ArrowLeft" ? -2 : 2));
    try { localStorage.setItem("serapi:split", String(Math.round(split.value))); } catch (_) {}
  });
  window.addEventListener("resize", updateSplitHandle);
  updateSplitHandle();
}

/* Web welcome / account surface (step 4 skeleton). */
function applyUiConfig(config) {
  if (!config) return;
  uiConfig = {
    outer_theme: config.outer_theme || uiConfig.outer_theme,
    editor_font_size: Number(config.editor_font_size) || uiConfig.editor_font_size,
    editor_line_style: config.editor_line_style || uiConfig.editor_line_style,
  };
  document.body.classList.toggle("dark", uiConfig.outer_theme === "dark");
  document.documentElement.style.setProperty("--editor-fs", uiConfig.editor_font_size + "px");
  const body = document.querySelector(".editor-body");
  if (body) body.classList.toggle("focus-lines", uiConfig.editor_line_style === "focus");
  renderSettingsState();
}

function renderSettingsState() {
  const font = document.querySelector("#fontValue");
  if (font) font.textContent = String(uiConfig.editor_font_size);
  document.querySelectorAll("#outerTheme button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.outer === (uiConfig.outer_theme === "dark" ? "dark" : "teal"));
  });
  document.querySelectorAll("#lineStyle button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.line === uiConfig.editor_line_style);
  });
}

async function saveUiConfig(patch) {
  applyUiConfig({ ...uiConfig, ...patch });
  const host = window.serapiHost;
  if (!host || !host.sidecar) return;
  try {
    const reply = await host.sidecar.call("config.update", patch);
    if (reply && reply.ok && reply.result && reply.result.ok) {
      applyUiConfig(reply.result.config || { ...uiConfig, ...patch });
    }
  } catch (_) {}
}

function initSettings() {
  const overlay = document.querySelector("#settings");
  if (!overlay) return;
  document.querySelector("#settingsClose").addEventListener("click", () => { overlay.hidden = true; });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.hidden = true; });
  document.querySelectorAll("#outerTheme button").forEach((btn) => {
    btn.addEventListener("click", () => saveUiConfig({ outer_theme: btn.dataset.outer }));
  });
  document.querySelectorAll("#lineStyle button").forEach((btn) => {
    btn.addEventListener("click", () => saveUiConfig({ editor_line_style: btn.dataset.line }));
  });
  document.querySelector("#fontMinus").addEventListener("click", () => {
    saveUiConfig({ editor_font_size: Math.max(12, uiConfig.editor_font_size - 1) });
  });
  document.querySelector("#fontPlus").addEventListener("click", () => {
    saveUiConfig({ editor_font_size: Math.min(28, uiConfig.editor_font_size + 1) });
  });
  renderSettingsState();
}

function openSettings() {
  const overlay = document.querySelector("#settings");
  if (!overlay) return;
  overlay.hidden = false;
  renderSettingsState();
}

async function initWelcome() {
  const el = document.querySelector("#welcome");
  const host = window.serapiHost;
  if (!el) return;
  if (!host || !host.sidecar) return;
  let config = null;
  try {
    const reply = await host.sidecar.call("config.get", {});
    config = reply && reply.ok ? reply.result : null;
  } catch (_) {}
  applyUiConfig(config);
  const query = new URLSearchParams(location.search);
  if (query.has("workspace")) return;
  const force = query.has("welcome") || location.hash === "#welcome";
  if (!force && config && config.memoq_url) return;
  const input = document.querySelector("#serverInput");
  const history = document.querySelector("#serverHistory");
  if (config && config.memoq_url) input.value = config.memoq_url;
  if (config && Array.isArray(config.server_history)) {
    const names = config.server_names || {};
    history.innerHTML = config.server_history.filter(Boolean).slice(0, 4).map((url) => {
      const name = names[url] || "";
      let label = name || url;
      try { label = name || new URL(url).host; } catch (_) {}
      return `<button class="quick-server" data-url="${esc(url)}" title="${esc(url)}">${esc(label)}</button>`;
    }).join("");
    history.querySelectorAll(".quick-server").forEach((btn) => {
      btn.addEventListener("click", () => { input.value = btn.dataset.url; input.focus(); });
    });
  }
  el.hidden = false;
  input.focus();
  input.select();

  const error = document.querySelector("#welcomeError");
  const connect = async () => {
    const raw = String(input.value || "").trim();
    if (!/^https?:\/\/[^\s]+$/i.test(raw)) {
      error.textContent = "请输入完整的 http(s) 服务器地址。";
      input.focus();
      return;
    }
    error.textContent = "";
    const btn = document.querySelector("#connectBtn");
    btn.disabled = true;
    btn.textContent = "连接中…";
    try {
      const saved = await host.sidecar.call("config.remember_server", { url: raw });
      if (!saved || !saved.ok || !saved.result || !saved.result.ok) {
        error.textContent = "服务器地址保存失败，请检查配置权限。";
        return;
      }
      const loaded = await host.loadEngine(raw);
      if (!loaded || !loaded.ok) {
        const reason = toastError(loaded && loaded.error);
        error.textContent = i18nText("workspace.toast.open_engine_failed", { reason }, reason);
        return;
      }
      el.hidden = true;
      toast("memoQ 登录页已打开；登录完成后按 Ctrl+Shift+W 返回工作区");
    } catch (err) {
      const reason = String(err && err.message || err);
      error.textContent = i18nText("workspace.toast.connect_failed", { reason }, reason);
    } finally {
      btn.disabled = false;
      btn.textContent = "连接";
    }
  };
  document.querySelector("#connectBtn").addEventListener("click", connect);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") connect(); });
  document.querySelector("#demoBtn").addEventListener("click", () => { el.hidden = true; });
}

document.addEventListener("keydown", (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (!ctrl) return;
  if (e.key.toLowerCase() === "s") {
    e.preventDefault();
    saveCurrentSegment(false);
  } else if (e.key === "Enter") {
    e.preventDefault();
    saveCurrentSegment(true);
  }
});

if (location.hash === "#dark") document.body.classList.add("dark");

async function bootWorkspace() {
  await loadWorkspaceSnapshot();
  if (!segments.length) {
    $("#segList").innerHTML = '<div class="empty-workspace">未收到工作区数据<br><span>请检查 Python sidecar</span></div>';
    return;
  }
  renderSegmentList();
  renderContext();
  renderEditor(segments[state.current]);
  renderQA();
  renderHits();
  initSplitter();
  initWelcome();
  initSettings();
  initEngineEvents();
  initDictionarySelection();
  loadSegmentDetail(state.current);
}
bootWorkspace();
