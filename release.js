(function () {
  "use strict";

  const commitHeader = /^(?:commit|提交)\s+[a-f0-9]{4,64}(?:\s+\(.*\))?$/i;
  const shortHash = /^(?!\d{8}\b)(?![a-f]{6}\b)[a-f0-9]{6,64}(?:\s+\([^)]*\))?(?:\s+|$)/i;
  const metadata = /^(?:author(?:date)?|commit(?:date)?|date|merge|作者|提交者|日期|合并|作者日期|提交日期|signed-off-by|co-authored-by|reviewed-by)\s*[:：]/i;
  const marker = /^(?:[-+*](?:\s+|$)|(?:•|\d+(?:[、)）]|\.(?!\d)))\s*)/;

  function* subjects(input) {
    // 普通说明每行一条。标准 git log 每个提交只取标题，跳过正文和签名。
    let mode = "lines";
    for (const raw of input.split(/\r\n?|\n/)) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trim()
        .replace(/^[|*\\/ ]+(?:\s|$)/, "").trim();
      if (commitHeader.test(line)) {
        mode = "title";
        continue;
      }
      if (!line || metadata.test(line)) continue;

      if (mode === "body") {
        // 标准日志的正文有缩进。允许在它后面继续粘贴无缩进的单行说明。
        if (/^[|\\/ ]*\s/.test(raw)) continue;
        mode = "lines";
      }
      if (mode === "title") mode = "body";
      const subject = line.replace(marker, "").replace(shortHash, "");
      if (subject) yield subject;
    }
  }

  const conventional = /^(feat(?:ure)?|fix|bug|bugfix|hotfix|docs?|style|build|test|ci|perf|refactor|chore|revert|新增|新功能|修复|其他改动)(?:\(([^()]+)\))?!?\s*([:：])\s*(.*)$/i;
  const feature = /^(?:新增|添加|增加|加入|支持|实现|提供|上线|引入|新功能|允许|(?:feat(?:ure)?|add(?:s|ed|ing)?|support(?:s|ed)?|implement(?:s|ed)?|introduce[sd]?|enable[sd]?)\b)/i;
  const fix = /^(?:修复|修正|解决|纠正|修补|(?:fix(?:es|ed|ing)?|bugfix|bug|hotfix|resolve[sd]?|correct(?:s|ed)?)\b)/i;

  function classify(subject) {
    // 显式类型优先。保留作用域，避免短标题丢失所属模块。
    const tagged = subject.replace(/^[\[【](\S+?)[\]】][:：]?\s*/, "$1: ");
    const match = tagged.match(conventional);
    const [, type, scope, separator, description] = match || [];
    const item = match ? description : subject;
    const hint = type || subject.replace(/^\d{4}-?\d{2}-?\d{2}\s+/, "");
    const index = feature.test(hint) ? 0 : fix.test(hint) ? 1 : 2;
    return { index, text: scope && item ? scope + separator + " " + item : item };
  }

  function toMarkdown({ title, items }) {
    // 按字面输出 HTML、图片和链接，防止查看导出的 Markdown 时加载外部内容。
    const lines = items.map(item => "- " + item.replace(/[\\<>[\]]/g, "\\$&"));
    return "## " + title + "\n\n" + (lines.join("\n") || "无");
  }

  function generate(input = "") {
    const sections = ["新功能", "修复", "其他改动"].map(title => ({ title, items: [] }));
    let total = 0;
    for (const subject of subjects(input)) {
      const { index, text } = classify(subject);
      if (!text) continue;
      sections[index].items.push(text);
      total++;
    }
    const markdown = total ? "# 发版说明\n\n" + sections.map(toMarkdown).join("\n\n") + "\n" : "";
    return { sections, markdown, total };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { generate };
  } else {
    globalThis.ReleaseNotes = { generate };
  }
})();
