(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const input = byId("input");
  const preview = byId("preview");
  const source = byId("source");
  const copy = byId("copy");
  const download = byId("download");
  const notice = byId("status");
  const guide = byId("guide");
  const sample = [
    "feat: 支持按标签筛选列表",
    "feat: 新增深色模式",
    "fix: 修复搜索结果重复显示的问题",
    "fix: 修复导出文件名乱码",
    "docs: 补充安装说明",
    "chore: 更新依赖版本"
  ].join("\n");

  let showSource = false;
  let noticeTimer;
  byId("shortcut").textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ ↵" : "Ctrl ↵";

  function notify(message, duration = 2400) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    if (message) noticeTimer = setTimeout(() => { notice.textContent = ""; }, duration);
  }

  function setView(asSource) {
    showSource = asSource;
    const hasResult = Boolean(source.value);
    byId("preview-mode").setAttribute("aria-pressed", String(!asSource));
    byId("source-mode").setAttribute("aria-pressed", String(asSource));
    byId("empty").hidden = hasResult;
    byId("empty").querySelector("p").textContent = asSource
      ? "生成的 Markdown 源码会显示在这里"
      : "生成的发版说明会显示在这里";
    source.hidden = !hasResult || !asSource;
    preview.hidden = !hasResult || asSource;
    copy.disabled = download.disabled = !hasResult;
  }

  function resetResult() {
    source.value = "";
    preview.replaceChildren();
    setView(showSource);
    notify("");
  }

  function updateInput() {
    const value = input.value;
    byId("lines").textContent = (value ? value.split("\n").length : 0) + " 行";
    byId("clear").disabled = value.length === 0;
    byId("error").textContent = "";
    input.removeAttribute("aria-invalid");
    // 在输入变化时立即使上一次的结果失效，避免误导出旧内容。
    if (source.value) resetResult();
  }

  function setInput(text) {
    input.value = text;
    updateInput();
    input.focus();
    input.setSelectionRange(text.length, text.length);
  }

  function renderSection({ title, items }) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = title;
    section.append(heading);

    if (items.length) {
      const list = document.createElement("ul");
      for (const item of items) {
        const li = document.createElement("li");
        li.textContent = item;
        list.append(li);
      }
      section.append(list);
    } else {
      const empty = document.createElement("p");
      empty.textContent = "无";
      section.append(empty);
    }
    return section;
  }

  function generate() {
    const result = ReleaseNotes.generate(input.value);
    if (!result.total) {
      resetResult();
      byId("error").textContent = input.value.trim()
        ? "未找到有效的提交说明，请检查输入内容。"
        : "请先输入提交记录，或点击「填入示例」。";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    preview.replaceChildren(...result.sections.map(renderSection));
    preview.scrollTop = 0;
    source.value = result.markdown;
    source.scrollTop = 0;
    setView(showSource);
    notify("已生成发版说明，共 " + result.total + " 条改动");
    if (matchMedia("(max-width: 820px)").matches) {
      byId("result").scrollIntoView({ block: "start" });
    }
  }

  function selectSource() {
    setView(true);
    source.focus();
    source.select();
  }

  async function copyMarkdown() {
    const text = source.value;
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        // 部分浏览器在本地文件上只提供旧式复制命令。
        const wasSource = showSource;
        selectSource();
        if (!document.execCommand("copy")) throw new Error("复制命令不可用");
        setView(wasSource);
        copy.focus();
      }
      if (text === source.value) notify("已复制 Markdown 到剪贴板");
    } catch {
      if (text !== source.value) return;
      selectSource();
      notify("浏览器未允许复制，已选中源码，请手动复制。", 6500);
    }
  }

  function downloadMarkdown() {
    if (!source.value) return;
    const blob = new Blob([source.value], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "发版说明.md";
    document.body.append(link);
    link.click();
    link.remove();
    // 给浏览器留出读取 Blob 的时间。
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notify("已请求下载「发版说明.md」");
  }

  input.addEventListener("input", updateInput);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      generate();
    }
  });
  byId("sample").addEventListener("click", () => setInput(sample));
  byId("clear").addEventListener("click", () => setInput(""));
  byId("generate").addEventListener("click", generate);
  byId("preview-mode").addEventListener("click", () => setView(false));
  byId("source-mode").addEventListener("click", () => setView(true));
  copy.addEventListener("click", copyMarkdown);
  download.addEventListener("click", downloadMarkdown);
  byId("help").addEventListener("click", () => guide.showModal());
  byId("close").addEventListener("click", () => guide.close());
  updateInput();
})();
