(() => {
  "use strict";

  const DATA = window.QUIZ_DATA;
  const QUESTIONS = DATA.questions.filter((q) => q.type !== "multi");
  const FILLS = DATA.fills;
  const SHORTS = DATA.shorts;
  const COMP = DATA.comp;
  const EXAM = DATA.exam;
  const MATERIALS = DATA.materials;

  const STORAGE_KEY = "dsh_quiz_v1";
  const app = document.getElementById("app");
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxClose = document.getElementById("lightboxClose");

  const TYPE_LABELS = { single: "单选题", judge: "判断题" };
  const MODE_LABELS = {
    all: "全部题库",
    single: "单选题",
    judge: "判断题",
    wrong: "错题本",
    fav: "收藏夹",
    random: "随机 20 题"
  };

  let view = "home";
  let practice = null;
  let fillSession = null;
  let shortSession = null;
  let exam = null;
  let examTimer = null;
  let compOpen = {};
  let compAllOpen = false;

  const cloneDefaultStore = () => ({
    progress: {},
    wrong: {},
    fav: [],
    fill: {},
    short: {},
    examBest: 0
  });

  let store = loadStore();
  saveStore();

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneDefaultStore();
      const parsed = JSON.parse(raw);
      const cleaned = {
        ...cloneDefaultStore(),
        ...parsed,
        progress: parsed.progress && typeof parsed.progress === "object" ? parsed.progress : {},
        wrong: parsed.wrong && typeof parsed.wrong === "object" ? parsed.wrong : {},
        fav: Array.isArray(parsed.fav) ? parsed.fav : [],
        fill: parsed.fill && typeof parsed.fill === "object" ? parsed.fill : {},
        short: parsed.short && typeof parsed.short === "object" ? parsed.short : {},
        examBest: Number(parsed.examBest) || 0
      };
      const validIds = new Set(QUESTIONS.map((q) => q.id));
      Object.keys(cleaned.progress).forEach((id) => {
        if (!validIds.has(id)) delete cleaned.progress[id];
      });
      Object.keys(cleaned.wrong).forEach((id) => {
        if (!validIds.has(id)) delete cleaned.wrong[id];
      });
      cleaned.fav = cleaned.fav.filter((id) => validIds.has(id));
      return cleaned;
    } catch (e) {
      return cloneDefaultStore();
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
      // file:// 或隐私模式下 localStorage 可能不可用，忽略即可。
    }
  }

  const esc = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];
  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const scoreText = (n) => Number.isInteger(n) ? String(n) : Number(n).toFixed(1);
  const pad2 = (n) => String(n).padStart(2, "0");

  function stats() {
    const entries = Object.values(store.progress);
    const attempts = entries.reduce((sum, p) => sum + (p.attempts || 0), 0);
    const correct = entries.reduce((sum, p) => sum + (p.correct || 0), 0);
    return {
      done: Object.keys(store.progress).length,
      attempts,
      correct,
      accuracy: attempts ? Math.round((correct / attempts) * 100) : 0,
      wrong: Object.keys(store.wrong).length,
      fav: store.fav.length
    };
  }

  function typeStats(type) {
    const list = QUESTIONS.filter((q) => q.type === type);
    const done = list.filter((q) => store.progress[q.id]).length;
    return { total: list.length, done, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
  }

  function recordAnswer(q, correct) {
    const p = store.progress[q.id] || { attempts: 0, correct: 0 };
    p.attempts = (p.attempts || 0) + 1;
    p.correct = (p.correct || 0) + (correct ? 1 : 0);
    p.lastCorrect = correct;
    store.progress[q.id] = p;
    if (correct) delete store.wrong[q.id];
    else store.wrong[q.id] = (store.wrong[q.id] || 0) + 1;
    saveStore();
  }

  function recordFill(fill, correctBlanks) {
    const p = store.fill[fill.no] || { attempts: 0, correctBlanks: 0, totalBlanks: fill.blanks };
    p.attempts = (p.attempts || 0) + 1;
    p.correctBlanks = Math.max(p.correctBlanks || 0, correctBlanks);
    p.totalBlanks = fill.blanks;
    p.lastCorrectBlanks = correctBlanks;
    store.fill[fill.no] = p;
    saveStore();
  }

  function recordShort(no, mastered) {
    const p = store.short[no] || { attempts: 0 };
    p.attempts = (p.attempts || 0) + 1;
    p.seen = true;
    if (mastered !== undefined) p.mastered = mastered;
    store.short[no] = p;
    saveStore();
  }

  function updateTopbar() {
    const el = document.getElementById("topbarProgress");
    if (el) el.textContent = `已练 ${Object.keys(store.progress).length}/${QUESTIONS.length}`;
    qsa(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  }

  function updateNav() {
    qsa(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  }

  function closeLightbox() {
    lightbox.hidden = true;
    document.body.style.overflow = "";
  }

  function openLightbox(src) {
    if (!src) return;
    lightboxImg.src = src;
    lightbox.hidden = false;
    document.body.style.overflow = "hidden";
  }

  // ---------- practice ----------
  function practiceStats() {
    const states = practice ? Object.values(practice.state) : [];
    return {
      answered: states.filter((s) => s.answered).length,
      correct: states.filter((s) => s.answered && s.correct).length
    };
  }

  function makePractice(mode) {
    let list = [];
    if (mode === "all") list = [...QUESTIONS];
    else if (mode === "random") list = shuffle(QUESTIONS).slice(0, 20);
    else if (mode === "single") list = QUESTIONS.filter((q) => q.type === "single");
    else if (mode === "judge") list = QUESTIONS.filter((q) => q.type === "judge");
    else if (mode === "wrong") list = QUESTIONS.filter((q) => store.wrong[q.id]);
    else if (mode === "fav") list = QUESTIONS.filter((q) => store.fav.includes(q.id));

    if (!list.length) {
      if (mode === "wrong") alert("错题本还是空的，先去刷几题吧。");
      else if (mode === "fav") alert("还没有收藏题目，刷题时点一下收藏。");
      return null;
    }
    return {
      mode,
      list,
      index: 0,
      state: {},
      showPicker: false
    };
  }

  function startPractice(mode) {
    const p = makePractice(mode);
    if (!p) return;
    if (!leaveExamIfNeeded()) return;
    practice = p;
    view = "practice";
    updateNav();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function currentPracticeQuestion() {
    if (!practice) return null;
    return practice.list[practice.index] || null;
  }

  function answerQuestion(value) {
    const q = currentPracticeQuestion();
    if (!q || practice.state[q.id]) return;
    gradePractice(value);
  }

  function gradePractice(answerValue) {
    const q = currentPracticeQuestion();
    if (!q || practice.state[q.id]) return;
    const correct = answerValue === q.answer;
    practice.state[q.id] = { selected: answerValue, answered: true, correct };
    recordAnswer(q, correct);
    render();
  }

  function nextPractice() {
    if (!practice) return;
    practice.showPicker = false;
    practice.index += 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function prevPractice() {
    if (!practice || practice.index === 0) return;
    practice.showPicker = false;
    practice.index -= 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpPractice(index) {
    if (!practice) return;
    const i = Number(index);
    if (Number.isNaN(i) || i < 0 || i >= practice.list.length) return;
    practice.showPicker = false;
    practice.index = i;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openPicker() {
    if (!practice) return;
    practice.showPicker = true;
    render();
  }

  function closePicker() {
    if (!practice) return;
    practice.showPicker = false;
    render();
  }

  function practiceOptionsHTML(q) {
    const options = q.type === "judge"
      ? [["对", "A", "对"], ["错", "B", "错"]]
      : [["A", "A", ""], ["B", "B", ""], ["C", "C", ""], ["D", "D", ""]];
    const st = practice.state[q.id];
    const answered = !!st;
    const selected = st ? st.selected : "";

    return options.map(([value, letter, label]) => {
      let cls = "option-btn";
      if (answered) {
        const isCorrect = q.answer === value;
        const isSelected = selected === value;
        if (isCorrect) cls += " correct";
        else if (isSelected) cls += " wrong";
        else cls += " muted";
      }
      return `<button class="${cls}" data-action="answer" data-value="${value}" ${answered ? "disabled" : ""}>
        <span class="letter">${letter}</span><span>${label}</span>
      </button>`;
    }).join("");
  }

  function renderPracticePicker() {
    if (!practice || !practice.showPicker) return "";
    const groups = [];
    practice.list.forEach((q, i) => {
      if (!groups.length || groups[groups.length - 1].src !== q.src) {
        groups.push({ src: q.src, srcName: q.srcName, items: [] });
      }
      groups[groups.length - 1].items.push({ q, i });
    });

    return `
      <div class="picker-overlay" id="pickerOverlay">
        <div class="picker-card">
          <div class="picker-head">
            <h3>选择题号</h3>
            <button class="picker-close" data-action="close-picker" aria-label="关闭">×</button>
          </div>
          <p class="picker-sub">本轮共 ${practice.list.length} 题。点击题号可跳转，题目按题库顺序排列。</p>
          ${groups.map((g) => `
            <div class="picker-group">
              <div class="picker-group-label">${esc(g.srcName)}</div>
              <div class="picker-grid">
                ${g.items.map(({ q, i }) => {
                  const st = practice.state[q.id];
                  let cls = "picker-num";
                  if (i === practice.index) cls += " current";
                  else if (st && st.answered) cls += st.correct ? " correct" : " wrong";
                  return `<button class="${cls}" data-action="jump-question" data-index="${i}" title="${esc(q.srcName)} 第${q.qno}题">${i + 1}</button>`;
                }).join("")}
              </div>
            </div>
          `).join("")}
          <div class="picker-legend">
            <span><i class="dot current"></i>当前</span>
            <span><i class="dot correct"></i>已答对</span>
            <span><i class="dot wrong"></i>已答错</span>
            <span><i class="dot"></i>未作答</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderPractice() {
    if (!practice) practice = makePractice("all");
    if (!practice) {
      app.innerHTML = renderHome();
      return;
    }

    const mode = practice.mode;
    const list = practice.list;
    const total = list.length;
    const q = list[practice.index];
    const st = practiceStats();

    const modeChips = [
      ["all", "全部"],
      ["single", "单选"],
      ["judge", "判断"],
      ["wrong", "错题"],
      ["fav", "收藏"]
    ].map(([m, label]) => `<button class="filter-chip ${mode === m ? "active" : ""}" data-action="start-practice" data-mode="${m}">${label}</button>`).join("");

    if (!q) {
      app.innerHTML = `
        <div class="practice-head">
          <div class="practice-head-left">
            <button class="back-btn" data-view="home">← 退出</button>
            <strong>${MODE_LABELS[mode] || "练习"}</strong>
          </div>
        </div>
        <div class="filter-row">${modeChips}</div>
        <div class="card empty">
          <h3>这一轮完成啦</h3>
          <p>本轮共 ${total} 题，已答 ${st.answered} 题，答对 ${st.correct} 题，正确率 ${st.answered ? Math.round((st.correct / st.answered) * 100) : 0}%。</p>
          <div class="hero-actions">
            <button class="btn btn-primary" data-action="repeat-practice">再来一轮</button>
            <button class="btn btn-ghost" data-view="home">回首页</button>
            ${Object.keys(store.wrong).length ? `<button class="btn btn-soft" data-action="start-practice" data-mode="wrong">复习错题</button>` : ""}
          </div>
        </div>
      `;
      return;
    }

    const state = practice.state[q.id];
    const answered = !!state;
    const correct = state ? state.correct : false;
    const selected = state ? state.selected : "";
    const isLast = practice.index === total - 1;
    const nextLabel = isLast ? "完成本轮" : "下一题 →";
    const resultHTML = answered ? `
      <div class="result ${correct ? "correct" : "wrong"}">
        <div class="result-head">
          <span class="mark">${correct ? "✓" : "×"}</span>
          <span>${correct ? "回答正确" : "回答错误"}</span>
          <span class="muted" style="font-weight:500;font-size:12px;margin-left:auto">正确答案：${esc(q.answer)}</span>
        </div>
        <div class="result-line">你的答案：<b>${esc(selected)}</b>　·　本题考查：<b>${esc(q.topic)}</b></div>
        ${q.eimg ? `<div class="image-scroll"><img class="explanation-image zoomable" src="${esc(q.eimg)}" alt="答案解析"></div><div class="scroll-hint">解析图片可左右滑动，点击可放大</div>` : ""}
        <div class="result-actions">
          <button class="btn btn-sm btn-ghost" data-action="toggle-fav" data-id="${q.id}">${store.fav.includes(q.id) ? "★ 已收藏" : "☆ 收藏"}</button>
          <button class="btn btn-sm btn-primary" data-action="next-question">${nextLabel}</button>
        </div>
      </div>
    ` : "";

    const keyboardHint = q.type === "judge" ? "快捷键：A 对 / B 错" : "快捷键：A / B / C / D";

    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 退出</button>
          <strong>${MODE_LABELS[mode] || "练习"}</strong>
          <span class="tag primary">${practice.index + 1} / ${total}</span>
        </div>
        <div class="progress-pill">本轮正确 <b>${st.correct}</b> / ${st.answered}</div>
      </div>
      <div class="filter-row">${modeChips}</div>

      <div class="card question-card">
        <div class="qmeta">
          <span class="tag primary">${esc(q.typeName)}</span>
          <span class="tag">${esc(q.srcName)}</span>
          <span class="tag green">${esc(q.topic)}</span>
          <span class="tag amber">${q.points} 分</span>
          <span class="qnum">第 ${practice.index + 1} 题 · 共 ${total} 题</span>
        </div>
        <div class="image-scroll"><img class="question-image zoomable" src="${esc(q.qimg)}" alt="${esc(q.srcName)}第${q.qno}题"></div>
        <div class="scroll-hint">题目图片可左右滑动，点击可放大</div>
        <div class="options ${q.type === "judge" ? "judge" : ""}">
          ${practiceOptionsHTML(q)}
        </div>
        <div class="answer-hint">${keyboardHint}</div>
        ${resultHTML}
      </div>

      <div class="practice-footer">
        <button class="btn btn-sm btn-ghost" data-action="prev-question" ${practice.index === 0 ? "disabled" : ""}>← 上一题</button>
        <button class="btn btn-sm btn-soft" data-action="open-picker">选择题号</button>
        <button class="btn btn-sm btn-primary" data-action="next-question">${nextLabel}</button>
      </div>
      ${renderPracticePicker()}
    `;
  }

  // ---------- fill-in ----------
  function makeFillSession() {
    return { list: [...FILLS], index: 0, state: {}, showPicker: false };
  }

  function fillPromptHTML(fill, values = [], results = null, opts = {}) {
    const { checked = false, disabled = false, dataPrefix = "fill", examNo = null } = opts;
    const parts = fill.prompt.split("______");
    let html = "";
    parts.forEach((part, i) => {
      html += esc(part);
      if (i < parts.length - 1) {
        const value = values && values[i] !== undefined ? values[i] : "";
        let cls = "blank-input";
        if (checked && results) cls += results[i] ? " correct" : " wrong";
        const data = examNo !== null
          ? `data-exam-fill="${examNo}" data-exam-blank="${i}"`
          : `data-${dataPrefix}-blank="${i}"`;
        html += `<input class="${cls}" value="${esc(value)}" ${data} ${disabled ? "disabled" : ""} autocomplete="off" spellcheck="false" aria-label="填空 ${i + 1}">`;
      }
    });
    return html;
  }

  const normText = (s) => String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/×/g, "*")
    .replace(/[−–—]/g, "-")
    .replace(/÷/g, "/")
    .replace(/\s+/g, "")
    .replace(/["'“”‘’]/g, "");

  const FILL_ALTS = {
    "第三方HTTP客户端": ["第三方HTTP客户端", "第三方HTTP客户端库", "第三方 HTTP 客户端", "第三方http客户端"],
    "空列表[]": ["空列表[]", "空列表", "[]"],
    "双": ["双", "双引号"],
    "第三": ["第三", "第三方"],
    "首次出现": ["首次出现", "第一次出现", "首次", "first"],
    "自动跟随": ["自动跟随", "自动跟随重定向"],
    "左开右闭(a,b]": ["左开右闭(a,b]", "左开右闭", "(a,b]"],
    "z=(x-均值)/标准差": ["z=(x-均值)/标准差", "(x-均值)/标准差", "z=(x-mean)/std"],
    "x'=(x-min)/(max-min)": ["x'=(x-min)/(max-min)", "x′=(x-min)/(max-min)", "(x-min)/(max-min)"],
    "缺失": ["缺失", "缺失值"],
    "折线": ["折线", "折线图"],
    "柱状": ["柱状", "柱状图"]
  };

  function isFillCorrect(input, answer) {
    const n = normText(input);
    const candidates = [answer, ...(FILL_ALTS[answer] || [])];
    if (candidates.some((a) => normText(a) === n)) return true;
    if (answer.includes("或")) {
      return answer.split("或").some((a) => normText(a) === n);
    }
    return false;
  }

  function startFill() {
    if (!leaveExamIfNeeded()) return;
    if (!fillSession) fillSession = makeFillSession();
    view = "fill";
    updateNav();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderFillPicker() {
    if (!fillSession || !fillSession.showPicker) return "";
    return `
      <div class="picker-overlay">
        <div class="picker-card">
          <div class="picker-head">
            <h3>选择填空题号</h3>
            <button class="picker-close" data-action="close-fill-picker" aria-label="关闭">×</button>
          </div>
          <p class="picker-sub">本轮共 ${fillSession.list.length} 题。点击题号可跳转。</p>
          <div class="picker-group">
            <div class="picker-group-label">填空题（1—${fillSession.list.length}）</div>
            <div class="picker-grid">
              ${fillSession.list.map((fill, i) => {
                const st = fillSession.state[fill.no];
                let cls = "picker-num";
                if (i === fillSession.index) cls += " current";
                else if (st) cls += st.results.every(Boolean) ? " correct" : " wrong";
                return `<button class="${cls}" data-action="jump-fill" data-index="${i}" title="${esc(fill.source)}">${i + 1}</button>`;
              }).join("")}
            </div>
          </div>
          <div class="picker-legend">
            <span><i class="dot current"></i>当前</span>
            <span><i class="dot correct"></i>全对</span>
            <span><i class="dot wrong"></i>有错</span>
            <span><i class="dot"></i>未做</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderFill() {
    if (!fillSession) fillSession = makeFillSession();
    if (fillSession.index >= fillSession.list.length) {
      const totalBlanks = Object.values(store.fill).reduce((s, f) => s + (f.correctBlanks || 0), 0);
      const attempted = Object.keys(store.fill).length;
      app.innerHTML = `
        <div class="practice-head">
          <div class="practice-head-left">
            <button class="back-btn" data-view="home">← 退出</button>
            <strong>填空专项</strong>
          </div>
        </div>
        <div class="card empty">
          <h3>填空专项完成</h3>
          <p>已练 ${attempted} / ${FILLS.length} 题，历史最佳共答对 ${totalBlanks} 个空。</p>
          <div class="hero-actions">
            <button class="btn btn-primary" data-action="fill-repeat">再练一轮</button>
            <button class="btn btn-ghost" data-view="home">回首页</button>
          </div>
        </div>
      `;
      return;
    }

    const fill = fillSession.list[fillSession.index];
    const st = fillSession.state[fill.no];
    const checked = !!st;
    const values = st ? st.values : [];
    const results = st ? st.results : [];
    const correctCount = results.filter(Boolean).length;
    const isLast = fillSession.index === fillSession.list.length - 1;
    const nextLabel = isLast ? "完成本轮" : "下一题 →";
    const promptHTML = fillPromptHTML(fill, values, checked ? results : null, {
      checked,
      disabled: checked,
      dataPrefix: "fill"
    });

    const resultHTML = checked ? `
      <div class="fill-result">
        <div class="result-head" style="color:${correctCount === fill.blanks ? "var(--green)" : "var(--amber)"}">
          <span class="mark" style="background:${correctCount === fill.blanks ? "var(--green)" : "var(--amber)"}">${correctCount === fill.blanks ? "✓" : "!"}</span>
          <span>答对 ${correctCount} / ${fill.blanks} 个空</span>
        </div>
        <div class="answer-pills">
          ${fill.answers.map((a) => `<span class="answer-pill">${esc(a)}</span>`).join("")}
        </div>
        <div class="result-actions">
          <button class="btn btn-sm btn-primary" data-action="fill-next">${nextLabel}</button>
        </div>
      </div>
    ` : `
      <div class="options-actions">
        <button class="btn btn-primary" id="fillSubmit" data-action="fill-submit">提交答案</button>
      </div>
      <div class="answer-hint">按 Enter 也可以提交；不确定也可以先看下一题。</div>
    `;

    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 退出</button>
          <strong>填空专项</strong>
          <span class="tag primary">${fillSession.index + 1} / ${fillSession.list.length}</span>
        </div>
        <div class="progress-pill">已练 <b>${Object.keys(store.fill).length}</b> / ${FILLS.length} 题</div>
      </div>

      <div class="card fill-card">
        <div class="qmeta">
          <span class="tag primary">填空题</span>
          <span class="tag">${esc(fill.source)}</span>
          <span class="tag amber">每空 1 分</span>
          <span class="qnum">填空第 ${fill.no} 题</span>
        </div>
        <div class="fill-prompt">${promptHTML}</div>
        ${resultHTML}
      </div>

      <div class="practice-footer">
        <button class="btn btn-sm btn-ghost" data-action="fill-prev" ${fillSession.index === 0 ? "disabled" : ""}>← 上一题</button>
        <button class="btn btn-sm btn-soft" data-action="open-fill-picker">选择题号</button>
        <button class="btn btn-sm btn-primary" data-action="fill-next">${nextLabel}</button>
      </div>
      ${renderFillPicker()}
    `;
  }

  function submitFill() {
    if (!fillSession) return;
    const fill = fillSession.list[fillSession.index];
    if (fillSession.state[fill.no]) return;
    const inputs = qsa("[data-fill-blank]", app);
    const values = inputs.map((i) => i.value);
    const results = values.map((v, i) => isFillCorrect(v, fill.answers[i]));
    fillSession.state[fill.no] = { values, results };
    recordFill(fill, results.filter(Boolean).length);
    render();
  }

  function nextFill() {
    if (!fillSession) return;
    fillSession.showPicker = false;
    fillSession.index += 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function prevFill() {
    if (!fillSession || fillSession.index === 0) return;
    fillSession.showPicker = false;
    fillSession.index -= 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpFill(index) {
    if (!fillSession) return;
    const i = Number(index);
    if (Number.isNaN(i) || i < 0 || i >= fillSession.list.length) return;
    fillSession.showPicker = false;
    fillSession.index = i;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openFillPicker() {
    if (!fillSession) return;
    fillSession.showPicker = true;
    render();
  }

  function closeFillPicker() {
    if (!fillSession) return;
    fillSession.showPicker = false;
    render();
  }

  function repeatFill() {
    fillSession = makeFillSession();
    render();
  }

  // ---------- short answer ----------
  function makeShortSession() {
    return { list: [...SHORTS], index: 0, state: {}, showPicker: false };
  }

  function startShort() {
    if (!leaveExamIfNeeded()) return;
    if (!shortSession) shortSession = makeShortSession();
    view = "short";
    updateNav();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderShortPicker() {
    if (!shortSession || !shortSession.showPicker) return "";
    return `
      <div class="picker-overlay">
        <div class="picker-card">
          <div class="picker-head">
            <h3>选择简答题号</h3>
            <button class="picker-close" data-action="close-short-picker" aria-label="关闭">×</button>
          </div>
          <p class="picker-sub">本轮共 ${shortSession.list.length} 题。点击题号可跳转。</p>
          <div class="picker-group">
            <div class="picker-group-label">简答题（1—${shortSession.list.length}）</div>
            <div class="picker-grid">
              ${shortSession.list.map((s, i) => {
                const rec = store.short[s.no] || {};
                const st = shortSession.state[s.no];
                let cls = "picker-num";
                if (i === shortSession.index) cls += " current";
                else if (rec.mastered === true) cls += " correct";
                else if (rec.mastered === false) cls += " wrong";
                else if ((st && st.shown) || rec.seen) cls += " partial";
                return `<button class="${cls}" data-action="jump-short" data-index="${i}" title="${esc(s.source)}">${i + 1}</button>`;
              }).join("")}
            </div>
          </div>
          <div class="picker-legend">
            <span><i class="dot current"></i>当前</span>
            <span><i class="dot correct"></i>已掌握</span>
            <span><i class="dot wrong"></i>需复习</span>
            <span><i class="dot partial"></i>已看</span>
            <span><i class="dot"></i>未看</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderShort() {
    if (!shortSession) shortSession = makeShortSession();
    if (shortSession.index >= shortSession.list.length) {
      app.innerHTML = `
        <div class="practice-head">
          <div class="practice-head-left">
            <button class="back-btn" data-view="home">← 退出</button>
            <strong>简答专项</strong>
          </div>
        </div>
        <div class="card empty">
          <h3>简答专项完成</h3>
          <p>简答题建议按“定义 + 要点 + 参数 + 注意事项”作答，能口述出关键词即可。</p>
          <div class="hero-actions">
            <button class="btn btn-primary" data-action="short-repeat">再练一轮</button>
            <button class="btn btn-ghost" data-view="home">回首页</button>
          </div>
        </div>
      `;
      return;
    }

    const s = shortSession.list[shortSession.index];
    const st = shortSession.state[s.no];
    const shown = !!(st && st.shown);
    const record = store.short[s.no] || {};
    const mastery = record.mastered;
    const isLast = shortSession.index === shortSession.list.length - 1;
    const pointsHTML = shown ? `
      <div class="points-box">
        <h4>答题要点（采分点）</h4>
        <p>${esc(s.points)}</p>
        <div class="self-row">
          <label>自评：</label>
          <button class="btn btn-sm ${mastery === true ? "btn-green" : "btn-ghost"}" data-action="short-mastery" data-value="true" data-no="${s.no}">✓ 掌握了</button>
          <button class="btn btn-sm btn-ghost" data-action="short-mastery" data-value="false" data-no="${s.no}">还要再看</button>
          <span class="muted small">${mastery === true ? "已标记为掌握" : mastery === false ? "已加入待复习" : "学完后点一下自评"}</span>
        </div>
      </div>
    ` : "";

    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 退出</button>
          <strong>简答专项</strong>
          <span class="tag primary">${shortSession.index + 1} / ${shortSession.list.length}</span>
        </div>
        <div class="progress-pill">已练 <b>${Object.keys(store.short).length}</b> / ${SHORTS.length} 题</div>
      </div>

      <div class="card fill-card">
        <div class="qmeta">
          <span class="tag primary">简答题</span>
          <span class="tag">${esc(s.source)}</span>
          <span class="tag amber">20 分题型</span>
          <span class="qnum">简答第 ${s.no} 题</span>
        </div>
        <p class="short-prompt">${esc(s.question)}</p>
        <textarea class="textarea short-note" placeholder="先写下你的答题要点，再展开参考答案……">${esc(st && st.note ? st.note : "")}</textarea>
        <div class="options-actions">
          <button class="btn btn-primary" data-action="short-show" ${shown ? "disabled" : ""}>${shown ? "已显示答题要点" : "查看答题要点"}</button>
        </div>
        ${pointsHTML}
      </div>

      <div class="practice-footer">
        <button class="btn btn-sm btn-ghost" data-action="short-prev" ${shortSession.index === 0 ? "disabled" : ""}>← 上一题</button>
        <button class="btn btn-sm btn-soft" data-action="open-short-picker">选择题号</button>
        <button class="btn btn-sm btn-primary" data-action="short-next">${isLast ? "完成 →" : "下一题 →"}</button>
      </div>
      ${renderShortPicker()}
    `;
  }

  function showShort() {
    if (!shortSession) return;
    const s = shortSession.list[shortSession.index];
    if (shortSession.state[s.no] && shortSession.state[s.no].shown) return;
    shortSession.state[s.no] = { ...(shortSession.state[s.no] || {}), shown: true };
    recordShort(s.no);
    render();
  }

  function nextShort() {
    if (!shortSession) return;
    shortSession.showPicker = false;
    shortSession.index += 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function prevShort() {
    if (!shortSession || shortSession.index === 0) return;
    shortSession.showPicker = false;
    shortSession.index -= 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpShort(index) {
    if (!shortSession) return;
    const i = Number(index);
    if (Number.isNaN(i) || i < 0 || i >= shortSession.list.length) return;
    shortSession.showPicker = false;
    shortSession.index = i;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openShortPicker() {
    if (!shortSession) return;
    shortSession.showPicker = true;
    render();
  }

  function closeShortPicker() {
    if (!shortSession) return;
    shortSession.showPicker = false;
    render();
  }

  function repeatShort() {
    shortSession = makeShortSession();
    render();
  }

  // ---------- comprehensive ----------
  function renderComp() {
    const partHTML = COMP.parts.map((p) => {
      const open = !!compOpen[p.no];
      return `
        <div class="comp-part">
          <div class="comp-head">
            <h3><span class="comp-num">${p.no}</span>${esc(p.title)}</h3>
            <button class="btn btn-sm btn-ghost" data-action="comp-toggle" data-part="${p.no}">${open ? "收起" : "查看参考答案"}</button>
          </div>
          <p class="comp-desc">${esc(p.desc)}</p>
          ${open ? `
            <div class="comp-answer">
              <div class="comp-result"><b>关键结果：</b>${esc(p.result)}</div>
              <div class="code-caption">参考代码</div>
              <pre class="code-block"><code>${esc(p.code)}</code></pre>
            </div>
          ` : ""}
        </div>
      `;
    }).join("");

    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 返回</button>
          <strong>综合题专项</strong>
        </div>
        <div class="progress-pill">老师范例 · 4 小问 · 30 分</div>
      </div>

      <div class="card comp-hero">
        <div class="qmeta">
          <span class="tag primary">综合题</span>
          <span class="tag">老师发放范例</span>
          <span class="tag amber">4 小问</span>
        </div>
        <h2>${esc(COMP.title)}</h2>
        <p>${esc(COMP.intro)}</p>
        <div class="image-scroll comp-scroll"><img class="comp-image zoomable" src="${esc(COMP.dataImage)}" alt="门店经营原始数据"></div>
        <div class="scroll-hint">原始数据表可左右滑动，点击可放大</div>
        <div class="hero-actions">
          <a class="btn btn-ghost btn-sm" href="${esc(COMP.rawCsv)}" download>下载 raw_sales.csv</a>
          <a class="btn btn-soft btn-sm" href="${esc(COMP.guide)}" target="_blank" rel="noopener">下载完整解析</a>
          <button class="btn btn-ghost btn-sm" data-action="comp-toggle-all">${compAllOpen ? "全部收起" : "全部展开"}</button>
        </div>
      </div>

      ${partHTML}

      <div class="section-head">
        <div>
          <h2 class="section-title">最终结论</h2>
          <p class="section-sub">做完四小问后对照这里检查。</p>
        </div>
      </div>
      <div class="card fill-card">
        <ul class="final-answers">
          ${COMP.finalAnswers.map((x) => `<li>${esc(x)}</li>`).join("")}
        </ul>
        <div class="image-scroll comp-scroll"><img class="comp-image zoomable" src="${esc(COMP.summaryImage)}" alt="最终汇总表"></div>
        <div class="scroll-hint">汇总表可左右滑动，点击可放大</div>
      </div>
    `;
  }

  function toggleComp(part) {
    compOpen[part] = !compOpen[part];
    compAllOpen = COMP.parts.every((p) => compOpen[p.no]);
    render();
  }

  function toggleCompAll() {
    compAllOpen = !compAllOpen;
    compOpen = {};
    if (compAllOpen) COMP.parts.forEach((p) => (compOpen[p.no] = true));
    render();
  }

  // ---------- exam ----------
  function leaveExamIfNeeded() {
    if (exam && exam.active && !exam.submitted && view === "exam") {
      if (!confirm("考试正在进行中，离开会结束本次考试，确定吗？")) return false;
      stopExamTimer();
      exam = null;
    }
    return true;
  }

  function startExam() {
    if (exam && exam.active && !exam.submitted) {
      if (!confirm("重新开始考试会清空当前作答，确定吗？")) return;
    }
    stopExamTimer();
    const singles = shuffle(QUESTIONS.filter((q) => q.type === "single")).slice(0, EXAM.single.count);
    const judges = shuffle(QUESTIONS.filter((q) => q.type === "judge")).slice(0, EXAM.judge.count);
    const fills = shuffle(FILLS.filter((f) => f.blanks === 2)).slice(0, EXAM.fill.blanks / 2);
    const shorts = shuffle(SHORTS).slice(0, EXAM.short.count);

    exam = {
      active: true,
      submitted: false,
      singles,
      judges,
      fills,
      shorts,
      comp: COMP,
      answers: {},
      fillValues: {},
      shortNotes: {},
      compNote: "",
      remaining: 120 * 60,
      startedAt: Date.now(),
      autoScore: 0,
      totalScore: 0,
      selfShort: {},
      selfComp: 0,
      fillResults: {},
      singleScore: 0,
      judgeScore: 0,
      fillScore: 0
    };

    view = "exam";
    updateNav();
    render();
    startExamTimer();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startExamTimer() {
    stopExamTimer();
    examTimer = setInterval(() => {
      if (!exam || !exam.active || exam.submitted) return;
      exam.remaining = Math.max(0, exam.remaining - 1);
      updateExamTimerDisplay();
      if (exam.remaining === 0) submitExam(true);
    }, 1000);
  }

  function stopExamTimer() {
    if (examTimer) {
      clearInterval(examTimer);
      examTimer = null;
    }
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
  }

  function updateExamTimerDisplay() {
    const el = document.getElementById("examTimer");
    if (!el || !exam) return;
    el.textContent = fmtTime(exam.remaining);
    el.classList.toggle("warn", exam.remaining < 600);
  }

  function examOptionButtons(q) {
    const options = q.type === "judge"
      ? [["对", "A 对"], ["错", "B 错"]]
      : [["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]];
    return options.map(([value, label]) => {
      const selected = exam.answers[q.id] === value;
      return `<button class="exam-option ${selected ? "selected" : ""}" data-action="exam-option" data-qid="${q.id}" data-value="${value}">${label}</button>`;
    }).join("");
  }

  function renderExamStart() {
    const best = store.examBest || 0;
    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 返回</button>
          <strong>全卷模拟</strong>
        </div>
        <div class="progress-pill">${best ? `历史最佳 <b>${scoreText(best)}</b> / 100` : "尚未考试"}</div>
      </div>

      <div class="card exam-start">
        <div class="qmeta">
          <span class="tag primary">全卷模拟</span>
          <span class="tag">100 分</span>
          <span class="tag amber">120 分钟</span>
        </div>
        <h2>期末模拟卷</h2>
        <p>按你给的期末分值和老师发的综合题范例组卷。单选、判断、填空自动判分；简答与综合题交卷后对照参考答案自评。</p>
        <div class="exam-breakdown">
          <div class="exam-brow"><span>一、单选题</span><span><b>10 题 × 2 分 = 20 分</b></span></div>
          <div class="exam-brow"><span>二、判断题</span><span><b>10 题 × 2 分 = 20 分</b></span></div>
          <div class="exam-brow"><span>三、填空题</span><span><b>5 题 × 2 空，每空 1 分 = 10 分</b></span></div>
          <div class="exam-brow"><span>四、简答题</span><span><b>4 题 × 5 分 = 20 分</b></span></div>
          <div class="exam-brow"><span>五、综合题</span><span><b>1 题 4 小问 = 30 分</b></span></div>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary" data-action="exam-start">开始考试</button>
          <button class="btn btn-ghost" data-view="comp">先看综合题范例</button>
        </div>
      </div>
    `;
  }

  function renderExamPaper() {
    const singleHTML = exam.singles.map((q, i) => `
      <div class="exam-q">
        <div class="exam-q-head">
          <span class="exam-q-no">第 ${i + 1} 题</span>
          <span class="tag primary">单选题</span>
          <span class="tag">${esc(q.topic)}</span>
          <span class="tag amber">2 分</span>
        </div>
        <div class="image-scroll"><img class="question-image zoomable" src="${esc(q.qimg)}" alt="单选题第${i + 1}题"></div>
        <div class="exam-options">${examOptionButtons(q)}</div>
      </div>
    `).join("");

    const judgeHTML = exam.judges.map((q, i) => `
      <div class="exam-q">
        <div class="exam-q-head">
          <span class="exam-q-no">第 ${i + 1} 题</span>
          <span class="tag primary">判断题</span>
          <span class="tag">${esc(q.topic)}</span>
          <span class="tag amber">2 分</span>
        </div>
        <div class="image-scroll"><img class="question-image zoomable" src="${esc(q.qimg)}" alt="判断题第${i + 1}题"></div>
        <div class="exam-options">${examOptionButtons(q)}</div>
      </div>
    `).join("");

    const fillHTML = exam.fills.map((fill, i) => `
      <div class="exam-fill-item">
        <div class="qmeta">
          <span class="tag primary">填空第 ${i + 1} 题</span>
          <span class="tag">每空 1 分</span>
        </div>
        <div class="fill-prompt">${fillPromptHTML(fill, exam.fillValues[fill.no] || [], null, {
          checked: false,
          disabled: false,
          examNo: fill.no
        })}</div>
      </div>
    `).join("");

    const shortHTML = exam.shorts.map((s, i) => `
      <div class="exam-subjective">
        <h3>第 ${i + 1} 题（5 分）</h3>
        <p>${esc(s.question)}</p>
        <textarea class="textarea" data-exam-short="${s.no}" placeholder="写下你的答题要点……">${esc(exam.shortNotes[s.no] || "")}</textarea>
      </div>
    `).join("");

    const compDetailHTML = exam.comp.parts.map((p) => `
      <details>
        <summary>第 ${p.no} 小问：${esc(p.title)}</summary>
        <p>${esc(p.desc)}</p>
      </details>
    `).join("");

    app.innerHTML = `
      <div class="exam-top">
        <div>
          <span class="exam-title">期末模拟卷</span>
          <span class="exam-timer" id="examTimer">${fmtTime(exam.remaining)}</span>
        </div>
        <button class="btn btn-sm btn-primary" data-action="exam-submit">交卷</button>
      </div>

      <div class="exam-paper">
        <section class="card exam-section">
          <h2>一、单选题（10 题，共 20 分）</h2>
          <p class="sec-hint">每题 2 分，只有一个正确答案。题目图片可左右滑动查看。</p>
          ${singleHTML}
        </section>

        <section class="card exam-section">
          <h2>二、判断题（10 题，共 20 分）</h2>
          <p class="sec-hint">每题 2 分，对 / 错。题目图片可左右滑动查看。</p>
          ${judgeHTML}
        </section>

        <section class="card exam-section">
          <h2>三、填空题（5 题，共 10 空，每空 1 分，共 10 分）</h2>
          <p class="sec-hint">在横线处输入答案，共 10 个空。</p>
          ${fillHTML}
        </section>

        <section class="card exam-section">
          <h2>四、简答题（4 题，共 20 分）</h2>
          <p class="sec-hint">每题 5 分。先写关键词，交卷后对照答题要点自评。</p>
          ${shortHTML}
        </section>

        <section class="card exam-section">
          <h2>五、综合题（1 题，4 小问，共 30 分）</h2>
          <p class="sec-hint">老师发放的《门店经营数据分析》范例，按 4 小问作答；交卷后对照参考答案自评。数据表可左右滑动。</p>
          <div class="image-scroll comp-scroll"><img class="question-image zoomable" src="${esc(exam.comp.dataImage)}" alt="综合题原始数据"></div>
          <div class="scroll-hint">综合题数据表可左右滑动，点击可放大</div>
          <div class="comp-desc">
            ${compDetailHTML}
          </div>
          <textarea class="textarea" data-exam-comp placeholder="写下你的解题步骤、关键代码或最终结论……">${esc(exam.compNote || "")}</textarea>
        </section>

        <div class="exam-bottom">
          <span class="hint">交卷后客观题和填空题自动判分，主观题自评。</span>
          <button class="btn btn-primary" data-action="exam-submit">交卷并查看结果</button>
        </div>
      </div>
    `;
  }

  function submitExam(auto = false) {
    if (!exam || exam.submitted) return;
    if (!auto && !confirm("确定交卷吗？交卷后不能再修改答案。")) return;

    // 从 DOM 读取最新输入
    qsa("[data-exam-fill]", app).forEach((inp) => {
      const no = inp.dataset.examFill;
      const i = Number(inp.dataset.examBlank);
      exam.fillValues[no] = exam.fillValues[no] || [];
      exam.fillValues[no][i] = inp.value;
    });
    qsa("[data-exam-short]", app).forEach((ta) => {
      exam.shortNotes[ta.dataset.examShort] = ta.value;
    });
    const compTa = qs("[data-exam-comp]", app);
    if (compTa) exam.compNote = compTa.value;

    let total = 0;
    let singleScore = 0;
    let judgeScore = 0;
    let fillScore = 0;

    exam.singles.forEach((q) => {
      const selected = exam.answers[q.id] || "";
      const correct = selected === q.answer;
      if (correct) singleScore += EXAM.single.points;
      recordAnswer(q, correct);
    });
    exam.judges.forEach((q) => {
      const selected = exam.answers[q.id] || "";
      const correct = selected === q.answer;
      if (correct) judgeScore += EXAM.judge.points;
      recordAnswer(q, correct);
    });

    exam.fills.forEach((fill) => {
      const values = exam.fillValues[fill.no] || [];
      const results = fill.answers.map((ans, i) => isFillCorrect(values[i], ans));
      const blanksCorrect = results.filter(Boolean).length;
      exam.fillResults[fill.no] = results;
      fillScore += blanksCorrect;
      recordFill(fill, blanksCorrect);
    });

    exam.shortNotes = { ...exam.shortNotes };
    exam.shorts.forEach((s) => {
      const p = store.short[s.no] || { attempts: 0 };
      p.attempts = (p.attempts || 0) + 1;
      p.seen = true;
      store.short[s.no] = p;
    });
    saveStore();

    exam.singleScore = singleScore;
    exam.judgeScore = judgeScore;
    exam.fillScore = fillScore;
    exam.autoScore = singleScore + judgeScore + fillScore;
    exam.totalScore = exam.autoScore;
    exam.submitted = true;
    exam.active = false;
    stopExamTimer();
    render();
    updateExamTotal();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateExamTotal() {
    if (!exam || !exam.submitted) return;

    let shortSum = 0;
    qsa("[data-self-short]", app).forEach((inp) => {
      const no = inp.dataset.selfShort;
      let v = parseFloat(inp.value);
      if (Number.isNaN(v)) v = 0;
      v = Math.max(0, Math.min(EXAM.short.points, v));
      exam.selfShort[no] = v;
      shortSum += v;
    });

    const compInp = qs("[data-self-comp]", app);
    let compScore = 0;
    if (compInp) {
      compScore = parseFloat(compInp.value);
      if (Number.isNaN(compScore)) compScore = 0;
      compScore = Math.max(0, Math.min(EXAM.comp.points, compScore));
      exam.selfComp = compScore;
    }

    const total = Math.min(100, exam.autoScore + shortSum + compScore);
    exam.totalScore = total;
    exam.selfShortSum = shortSum;

    const totalEl = document.getElementById("examTotal");
    const selfEl = document.getElementById("examSelfScore");
    if (totalEl) totalEl.textContent = scoreText(total);
    if (selfEl) selfEl.textContent = scoreText(shortSum + compScore);

    store.examBest = Math.max(store.examBest || 0, total);
    saveStore();
  }

  function examObjectiveReviewHTML(q, i, selected) {
    const correct = selected === q.answer;
    const selectedText = selected || "未作答";
    const pts = q.type === "single" ? EXAM.single.points : EXAM.judge.points;
    return `
      <div class="review-q ${correct ? "correct" : "wrong"}">
        <div class="review-q-head">
          <b>第 ${i + 1} 题</b>
          <span class="review-tag ${correct ? "good" : "bad"}">${correct ? "正确" : "错误"}</span>
          <span class="review-tag">${esc(q.typeName)} · ${pts} 分</span>
          <span class="muted small">${esc(q.topic)}</span>
        </div>
        <div class="review-line">你的答案：<b>${esc(selectedText)}</b>　正确答案：<b>${esc(q.answer)}</b></div>
        <div class="review-actions">
          <button class="btn btn-sm btn-ghost" data-action="exam-show" data-img="${esc(q.qimg)}">查看题目</button>
          <button class="btn btn-sm btn-ghost" data-action="exam-show" data-img="${esc(q.eimg)}">查看解析</button>
        </div>
      </div>
    `;
  }

  function renderExamResult() {
    const objectiveHTML = [
      ...exam.singles.map((q, i) => examObjectiveReviewHTML(q, i, exam.answers[q.id] || "")),
      ...exam.judges.map((q, i) => examObjectiveReviewHTML(q, i + 10, exam.answers[q.id] || ""))
    ].join("");

    const fillHTML = exam.fills.map((fill, i) => {
      const values = exam.fillValues[fill.no] || [];
      const results = exam.fillResults[fill.no] || [];
      const correct = results.filter(Boolean).length;
      return `
        <div class="review-q">
          <div class="review-q-head">
            <b>填空第 ${i + 1} 题</b>
            <span class="review-tag ${correct === fill.blanks ? "good" : "bad"}">${correct}/${fill.blanks} 空</span>
          </div>
          <div class="fill-prompt" style="font-size:13px;line-height:2">${fillPromptHTML(fill, values, results, {
            checked: true,
            disabled: true,
            dataPrefix: "review"
          })}</div>
          <div class="answer-pills">${fill.answers.map((a) => `<span class="answer-pill">${esc(a)}</span>`).join("")}</div>
        </div>
      `;
    }).join("");

    const shortHTML = exam.shorts.map((s, i) => `
      <div class="exam-subjective">
        <h3>简答第 ${i + 1} 题（5 分）</h3>
        <p>${esc(s.question)}</p>
        <div class="points-box">
          <h4>答题要点</h4>
          <p>${esc(s.points)}</p>
        </div>
        <div class="self-row">
          <label>自评：</label>
          <input class="score-input" type="number" min="0" max="5" step="0.5" data-self-short="${s.no}" value="${exam.selfShort[s.no] !== undefined ? exam.selfShort[s.no] : ""}"> 分
        </div>
      </div>
    `).join("");

    const compHTML = `
      <div class="exam-subjective">
        <h3>综合题（30 分，4 小问）</h3>
        <p>${esc(COMP.title)}</p>
        <div class="points-box">
          <h4>最终结论</h4>
          <ul class="final-answers">
            ${COMP.finalAnswers.map((x) => `<li>${esc(x)}</li>`).join("")}
          </ul>
        </div>
        <div class="image-scroll comp-scroll"><img class="comp-image zoomable" src="${esc(COMP.summaryImage)}" alt="最终汇总表"></div>
        <div class="self-row">
          <label>自评：</label>
          <input class="score-input" type="number" min="0" max="30" step="0.5" data-self-comp value="${exam.selfComp || ""}"> 分
          <a class="btn btn-sm btn-ghost" href="${esc(COMP.guide)}" target="_blank" rel="noopener">查看完整解析</a>
        </div>
      </div>
    `;

    app.innerHTML = `
      <div class="practice-head">
        <div class="practice-head-left">
          <button class="back-btn" data-view="home">← 返回首页</button>
          <strong>模拟考试结果</strong>
        </div>
        <div class="progress-pill">交卷完成</div>
      </div>

      <div class="card score-box">
        <div class="score-big"><strong id="examTotal">${scoreText(exam.autoScore)}</strong><span>/ 100</span></div>
        <div class="score-sub">
          <span>自动判分（单选+判断+填空）：<b>${exam.autoScore}</b> / 50</span>
          <span>主观题自评：<b id="examSelfScore">0</b> / 50</span>
          <span>单选 ${exam.singleScore} / 20　判断 ${exam.judgeScore} / 20　填空 ${exam.fillScore} / 10</span>
        </div>
        <p class="small muted" style="margin:8px 0 0">简答题、综合题请对照参考答案在下方输入自评分数，总分会自动更新。</p>
      </div>

      <div class="section-head">
        <div>
          <h2 class="section-title">客观题回顾</h2>
          <p class="section-sub">点击“查看题目 / 查看解析”可放大原图。</p>
        </div>
      </div>
      <div class="card fill-card">${objectiveHTML}</div>

      <div class="section-head">
        <div>
          <h2 class="section-title">填空题回顾</h2>
        </div>
      </div>
      <div class="card fill-card">${fillHTML}</div>

      <div class="section-head">
        <div>
          <h2 class="section-title">主观题自评</h2>
          <p class="section-sub">对照参考答案给自己打分，总分实时更新。</p>
        </div>
      </div>
      <div class="card fill-card">${shortHTML}${compHTML}</div>

      <div class="exam-bottom">
        <button class="btn btn-ghost" data-view="home">回首页</button>
        <button class="btn btn-primary" data-action="exam-repeat">再考一次</button>
      </div>
    `;
  }

  function renderExam() {
    if (!exam) return renderExamStart();
    if (exam.submitted) return renderExamResult();
    if (!exam.active) return renderExamStart();
    return renderExamPaper();
  }

  // ---------- home ----------
  function progressRow(label, done, total, cls = "") {
    const pct = total ? Math.round((done / total) * 100) : 0;
    return `
      <div class="type-row">
        <span class="type-name">${label}</span>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        <span class="type-count ${cls}">${done}/${total}</span>
      </div>
    `;
  }

  function renderHome() {
    const s = stats();
    const single = typeStats("single");
    const judge = typeStats("judge");
    const fillDone = Object.keys(store.fill).length;
    const shortDone = Object.keys(store.short).length;

    return `
      <section class="hero">
        <div>
          <span class="hero-kicker">期末冲刺 · 题库已整理</span>
          <h1>把题库刷成自己的<br>答题肌肉记忆</h1>
          <p class="lead">${QUESTIONS.length} 道客观题 + 45 个填空 + 20 道简答 + 老师综合题范例。按题型分块练、按模拟卷整套练，错题自动收进错题本。</p>
          <div class="chips">
            <span class="chip">单选 10×2=20</span>
            <span class="chip">判断 10×2=20</span>
            <span class="chip">填空 10 空=10</span>
            <span class="chip">简答 4×5=20</span>
            <span class="chip">综合 4 小问=30</span>
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary" data-action="start-practice" data-mode="random">开始随机 20 题</button>
            <button class="btn btn-ghost" data-action="exam-start">全卷模拟</button>
            ${s.wrong ? `<button class="btn btn-soft" data-action="start-practice" data-mode="wrong">复习错题（${s.wrong}）</button>` : ""}
          </div>
        </div>
        <div class="hero-side">
          <div class="big-label">已练客观题</div>
          <div class="big-number">${s.done}<span style="font-size:15px;color:var(--muted);font-weight:600"> / ${QUESTIONS.length}</span></div>
          <div class="mini-row">
            <div><strong>${s.accuracy}%</strong><span>正确率</span></div>
            <div><strong>${s.wrong}</strong><span>错题</span></div>
            <div><strong>${s.fav}</strong><span>收藏</span></div>
          </div>
        </div>
      </section>

      <div class="stats-grid">
        <div class="stat-card"><div class="label">已练客观题</div><div class="value">${s.done}<span class="small muted"> / ${QUESTIONS.length}</span></div><div class="hint">听过不如做过</div></div>
        <div class="stat-card"><div class="label">累计正确率</div><div class="value">${s.accuracy}<span class="small muted">%</span></div><div class="hint">${s.correct}/${s.attempts} 次作答</div></div>
        <div class="stat-card"><div class="label">错题本</div><div class="value">${s.wrong}</div><div class="hint">答对后会自动移除</div></div>
        <div class="stat-card"><div class="label">收藏夹</div><div class="value">${s.fav}</div><div class="hint">考前重点回看</div></div>
      </div>

      <div class="section-head">
        <div><h2 class="section-title">学习进度</h2><p class="section-sub">按模块看，哪里薄弱补哪里。</p></div>
        <button class="btn btn-sm btn-ghost" data-action="start-practice" data-mode="all">查看全部 ${QUESTIONS.length} 题</button>
      </div>
      <div class="grid-2">
        <div class="card type-progress">
          ${progressRow("单选题", single.done, single.total)}
          ${progressRow("判断题", judge.done, judge.total)}
          ${progressRow("填空题", fillDone, FILLS.length)}
          ${progressRow("简答题", shortDone, SHORTS.length)}
        </div>
        <div class="card exam-card">
          <div class="qmeta" style="margin-bottom:10px"><span class="tag primary">期末结构</span><span class="tag">100 分</span></div>
          <div class="exam-row"><span>一、单选题</span><span><b>10</b> 题 × 2 分 = 20 分</span></div>
          <div class="exam-row"><span>二、判断题</span><span><b>10</b> 题 × 2 分 = 20 分</span></div>
          <div class="exam-row"><span>三、填空题</span><span><b>10</b> 空，每空 1 分 = 10 分</span></div>
          <div class="exam-row"><span>四、简答题</span><span><b>4</b> 题 × 5 分 = 20 分</span></div>
          <div class="exam-row"><span>五、综合题</span><span><b>4</b> 小问，共 30 分</span></div>
          <div class="exam-total"><span>合计</span><strong>100 分</strong></div>
          <div class="hero-actions" style="margin-top:14px">
            <button class="btn btn-primary btn-sm" data-action="exam-start">开始全卷模拟</button>
          </div>
        </div>
      </div>

      <div class="section-head">
        <div><h2 class="section-title">综合题与资料</h2><p class="section-sub">老师发的综合题范例已经按 4 小问拆好。</p></div>
      </div>
      <div class="grid-2">
        <div class="card exam-card">
          <div class="qmeta" style="margin-bottom:8px"><span class="tag primary">综合题</span><span class="tag amber">老师原题</span></div>
          <h3 style="margin:0 0 6px;font-size:17px">连锁门店季度经营数据分析</h3>
          <p class="muted small" style="margin:0 0 12px">缺失值清洗 → 层级拆分与去重 → 派生指标与排序 → 编码分档与评价 → 多级分组汇总，共 4 小问、30 分。</p>
          <div class="hero-actions" style="margin-top:0">
            <button class="btn btn-primary btn-sm" data-view="comp">进入综合题专项</button>
          </div>
        </div>
        <div class="card materials">
          <a class="material-link" href="${esc(MATERIALS.guidePdf)}" target="_blank" rel="noopener"><span>📘 期末题库知识点梳理（PDF）</span><small>26 页</small></a>
          <a class="material-link" href="${esc(MATERIALS.guideDocx)}" download><span>📝 期末题库知识点梳理（Word）</span><small>可编辑</small></a>
          <a class="material-link" href="${esc(MATERIALS.rawCsv)}" download><span>📊 综合题原始数据 raw_sales.csv</span><small>16 行 × 12 列</small></a>
        </div>
      </div>

      <div class="section-head"><div><h2 class="section-title">复习建议</h2></div></div>
      <div class="card tips">
        <ul>
          <li><strong>先刷客观题：</strong>单选 10 题、判断 10 题是基本盘，争取 40 分拿满；错题会自动进错题本。</li>
          <li><strong>填空背准关键词：</strong>题库里能挖空的地方集中在参数默认值、公式、状态码、方法名，网站单独做了 45 个填空。</li>
          <li><strong>简答按关键词写：</strong>不要只写结论，按“定义 + 要点 + 参数 + 注意事项”展开，20 分至少拿 16 分。</li>
          <li><strong>综合题按小问递进：</strong>老师范例的 4 小问前后依赖，先清洗再去重、先编码再分档、最后 groupby 汇总，不要跳步。</li>
        </ul>
      </div>
    `;
  }

  // ---------- render ----------
  function render() {
    updateTopbar();
    let html = "";
    if (view === "home") html = renderHome();
    else if (view === "practice") {
      renderPractice();
      return;
    } else if (view === "fill") {
      renderFill();
      return;
    } else if (view === "short") {
      renderShort();
      return;
    } else if (view === "comp") {
      renderComp();
      return;
    } else if (view === "exam") {
      if (!exam) {
        renderExamStart();
        return;
      }
      if (exam.submitted) {
        renderExamResult();
        updateExamTotal();
        return;
      }
      if (!exam.active) {
        renderExamStart();
        return;
      }
      renderExamPaper();
      updateExamTimerDisplay();
      return;
    } else {
      html = renderHome();
    }
    app.innerHTML = html;
  }

  function setView(nextView) {
    if (nextView === view) {
      render();
      return;
    }
    if (exam && exam.active && !exam.submitted && view === "exam" && nextView !== "exam") {
      if (!confirm("考试正在进行中，离开会结束本次考试，确定吗？")) return;
      stopExamTimer();
      exam = null;
    }

    if (nextView === "practice" && !practice) practice = makePractice("all");
    if (nextView === "fill" && !fillSession) fillSession = makeFillSession();
    if (nextView === "short" && !shortSession) shortSession = makeShortSession();

    view = nextView;
    updateNav();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- events ----------
  document.addEventListener("click", (e) => {
    if (e.target.classList && e.target.classList.contains("picker-overlay")) {
      if (view === "practice") closePicker();
      else if (view === "fill") closeFillPicker();
      else if (view === "short") closeShortPicker();
      return;
    }

    const zoom = e.target.closest(".zoomable");
    if (zoom) {
      openLightbox(zoom.getAttribute("src"));
      return;
    }

    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      e.preventDefault();
      setView(viewBtn.dataset.view);
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === "start-practice") {
      startPractice(actionEl.dataset.mode || "all");
    } else if (action === "repeat-practice") {
      if (practice) startPractice(practice.mode);
    } else if (action === "answer") {
      answerQuestion(actionEl.dataset.value);
    } else if (action === "prev-question") {
      prevPractice();
    } else if (action === "next-question") {
      nextPractice();
    } else if (action === "open-picker") {
      openPicker();
    } else if (action === "close-picker") {
      closePicker();
    } else if (action === "jump-question") {
      jumpPractice(actionEl.dataset.index);
    } else if (action === "toggle-fav") {
      const id = actionEl.dataset.id;
      if (store.fav.includes(id)) store.fav = store.fav.filter((x) => x !== id);
      else store.fav.push(id);
      saveStore();
      render();
    } else if (action === "fill-submit") {
      submitFill();
    } else if (action === "fill-next") {
      nextFill();
    } else if (action === "fill-prev") {
      prevFill();
    } else if (action === "open-fill-picker") {
      openFillPicker();
    } else if (action === "close-fill-picker") {
      closeFillPicker();
    } else if (action === "jump-fill") {
      jumpFill(actionEl.dataset.index);
    } else if (action === "fill-repeat") {
      repeatFill();
    } else if (action === "short-show") {
      showShort();
    } else if (action === "short-next") {
      nextShort();
    } else if (action === "short-prev") {
      prevShort();
    } else if (action === "open-short-picker") {
      openShortPicker();
    } else if (action === "close-short-picker") {
      closeShortPicker();
    } else if (action === "jump-short") {
      jumpShort(actionEl.dataset.index);
    } else if (action === "short-repeat") {
      repeatShort();
    } else if (action === "short-mastery") {
      if (shortSession) {
        const s = shortSession.list[shortSession.index];
        recordShort(s.no, actionEl.dataset.value === "true");
        render();
      }
    } else if (action === "comp-toggle") {
      toggleComp(Number(actionEl.dataset.part));
    } else if (action === "comp-toggle-all") {
      toggleCompAll();
    } else if (action === "exam-start") {
      startExam();
    } else if (action === "exam-option") {
      if (!exam || exam.submitted) return;
      const qid = actionEl.dataset.qid;
      const value = actionEl.dataset.value;
      exam.answers[qid] = value;
      qsa('[data-action="exam-option"]', app).forEach((b) => {
        if (b.dataset.qid === qid) b.classList.toggle("selected", b.dataset.value === value);
      });
    } else if (action === "exam-submit") {
      submitExam(false);
    } else if (action === "exam-show") {
      openLightbox(actionEl.dataset.img);
    } else if (action === "exam-repeat") {
      startExam();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.matches('[data-exam-fill]')) {
      if (!exam) return;
      const no = e.target.dataset.examFill;
      const i = Number(e.target.dataset.examBlank);
      exam.fillValues[no] = exam.fillValues[no] || [];
      exam.fillValues[no][i] = e.target.value;
    } else if (e.target.matches('[data-exam-short]')) {
      if (!exam) return;
      exam.shortNotes[e.target.dataset.examShort] = e.target.value;
    } else if (e.target.matches('[data-exam-comp]')) {
      if (!exam) return;
      exam.compNote = e.target.value;
    } else if (e.target.matches(".short-note")) {
      if (shortSession) {
        const s = shortSession.list[shortSession.index];
        shortSession.state[s.no] = { ...(shortSession.state[s.no] || {}), note: e.target.value };
      }
    } else if (e.target.matches('[data-self-short], [data-self-comp]')) {
      updateExamTotal();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (!lightbox.hidden) {
      if (e.key === "Escape") closeLightbox();
      return;
    }

    if (view === "fill" && fillSession && fillSession.showPicker) {
      if (e.key === "Escape") closeFillPicker();
      return;
    }
    if (view === "short" && shortSession && shortSession.showPicker) {
      if (e.key === "Escape") closeShortPicker();
      return;
    }

    if (view === "practice" && practice) {
      if (practice.showPicker && e.key === "Escape") {
        e.preventDefault();
        closePicker();
        return;
      }
      if (practice.showPicker) return;

      const q = currentPracticeQuestion();
      if (!q) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        prevPractice();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        nextPractice();
        return;
      }

      if (practice.state[q.id]) return;
      const key = e.key.toUpperCase();
      if (q.type === "judge") {
        if (key === "A" || key === "1") {
          e.preventDefault();
          answerQuestion("对");
        } else if (key === "B" || key === "2") {
          e.preventDefault();
          answerQuestion("错");
        }
      } else if (["A", "B", "C", "D"].includes(key)) {
        e.preventDefault();
        answerQuestion(key);
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (view === "fill" && e.key === "Enter" && e.target.matches(".blank-input")) {
      e.preventDefault();
      const btn = document.getElementById("fillSubmit");
      if (btn) btn.click();
    }
  });

  lightboxClose.addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  window.addEventListener("beforeunload", (e) => {
    if (exam && exam.active && !exam.submitted) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // init
  updateNav();
  render();
})();
