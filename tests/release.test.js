// Node.js 直接运行本文件即可。其他命令行 JS 运行时先加载 release.js。
(function () {
  "use strict";
  const isNode = typeof require === "function";
  const { generate } = isNode ? require("../release.js") : globalThis.ReleaseNotes;
  const log = isNode ? console.log : print;
  const check = isNode ? require("node:assert/strict").deepEqual : (actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error("预期 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual));
    }
  };

  function test(name, run) {
    run();
    log("通过　" + name);
  }

  function groups(text) {
    return generate(text).sections.map(section => section.items);
  }

  test("空白、元数据、空标签、纯哈希均不生成空说明", () => {
    for (const text of ["", " \r\n\t　", "Author: 测试\nDate: 昨天", "feat: \nfix(列表):", "a1b2c3d"]) {
      const result = generate(text);
      check(result.total, 0);
      check(result.markdown, "");
    }
  });

  test("固定顺序和标题，缺少分类显示无", () => {
    const result = generate("fix: 解决列表重复的问题");
    check(result.total, 1);
    check(result.sections.map(section => section.title), ["新功能", "修复", "其他改动"]);
    check(result.markdown, "# 发版说明\n\n## 新功能\n\n无\n\n## 修复\n\n- 解决列表重复的问题\n\n## 其他改动\n\n无\n");
  });

  test("中文说明按行分类，保留顺序和重复项", () => {
    check(groups("新增主题\r\n修正颜色\r\n优化动画\r\n支持离线\r\n新增主题"),
      [["新增主题", "支持离线", "新增主题"], ["修正颜色"], ["优化动画"]]);
  });

  test("常规提交保留作用域，显式类型优先", () => {
    check(groups("FEAT(筛选)!: 多选\nfix：解决溢出\ndocs: 新增指南\nchore: 更新依赖"),
      [["筛选: 多选"], ["解决溢出"], ["新增指南", "更新依赖"]]);
    check(groups("[feat] 选择主题\n【修复】界面乱码\n[说明] 更新截图"),
      [["选择主题"], ["界面乱码"], ["[说明] 更新截图"]]);
  });

  test("标准日志只取各提交的首个标题，忽略作者、日期、正文和签名", () => {
    const input = [
      "commit 1234567890abcdef1234567890abcdef12345678 (HEAD -> main)",
      "Merge: 1234567 7654321", "Author: 测试", "Date: 今天", "",
      "    feat: 支持筛选", "", "    fix: 正文不应成为新条目", "    Signed-off-by: 测试",
      "commit 9876543210abcdef9876543210abcdef98765432",
      "作者：测试", "日期：昨天", "", "    修复加载失败"
    ];
    check(groups(input.join("\n")), [["支持筛选"], ["修复加载失败"], []]);
    input.push("    abcdef0 正文引用", "abcdef1 调整配置");
    check(groups(input.join("\n")), [["支持筛选"], ["修复加载失败"], ["调整配置"]]);
  });

  test("单行日志移除提交图、颜色、哈希和分支标记", () => {
    const input = "* \x1b[33ma1b2c3d\x1b[m (HEAD -> main) feat: 新增搜索\n|\\\n| * aabbccd fix: 修复空白\n|/\n* 537bae2 调整格式";
    check(groups(input), [["新增搜索"], ["修复空白"], ["调整格式"]]);
  });

  test("中文和英文列表可混排，未知内容保留原文", () => {
    const list = "- Add keyboard shortcuts\n* Fixed layout\n1、增加目录\n2）修复导出\n3. 补充示例\n• 版本 1.2";
    check(groups(list), [["Add keyboard shortcuts", "增加目录"], ["Fixed layout", "修复导出"], ["补充示例", "版本 1.2"]]);
  });

  test("标准日志后仍可追加普通说明，日期和英文单词不误删", () => {
    const text = "commit abcdef1\n\n    feat: 新增搜索\n\nfix: 修复搜索闪退\nbug: 导出异常";
    check(groups(text), [["新增搜索"], ["修复搜索闪退", "导出异常"], []]);
    check(groups("20261213 修复列表重复加载\nfacade 增加接口"),
      [[], ["20261213 修复列表重复加载"], ["facade 增加接口"]]);
  });

  test("原始条目保留特殊字符，导出转义尖括号、方括号和反斜线", () => {
    const text = "支持 <b>、![示例](图) 和 \\";
    const result = generate(text);
    check(result.sections[0].items, [text]);
    check(result.markdown.includes("- 支持 \\<b\\>、!\\[示例\\](图) 和 \\\\"), true);
  });
})();
