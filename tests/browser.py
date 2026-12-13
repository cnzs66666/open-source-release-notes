"""在独立的本地无头 Chromium 中验收。仅需 Python 3 标准库，适用于 macOS 和 Linux。"""

import itertools
import json
import os
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def browser_path():
    if len(sys.argv) > 1:
        return str(Path(sys.argv[1]).resolve())
    for name in ["chromium", "chromium-browser", "google-chrome",
                 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]:
        if shutil.which(name):
            return name
    raise SystemExit("请在命令行参数中提供 Chrome 或 Chromium 可执行文件的路径。")


class Browser:
    """通过匿名管道操作独立浏览器，无需打开调试端口。"""

    def __init__(self, folder):
        self.folder = folder
        self.session = None
        self.errors = []
        self.sequence = itertools.count(1)
        self.buffer = b""
        child_in, self.writer = os.pipe()
        self.reader, child_out = os.pipe()
        command = [
            browser_path(), "--headless", "--disable-gpu", "--remote-debugging-pipe",
            "--user-data-dir=" + str(folder / "profile"),
            "--disk-cache-dir=" + str(folder / "cache"),
            "--no-default-browser-check", "--no-first-run", "--disable-extensions",
            "--disable-component-update", "--disable-background-networking",
            "--disable-sync", "--disable-default-apps", "--disable-breakpad",
            "--disable-domain-reliability", "--no-pings", "--use-mock-keychain",
            "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND",
            "about:blank",
        ]

        # Chromium 从文件描述符 3 读入命令，并将回复写入文件描述符 4。
        def setup_pipe():
            os.dup2(child_in, 3)
            os.dup2(child_out, 4)

        self.process = subprocess.Popen(
            command, preexec_fn=setup_pipe, pass_fds=tuple({3, 4, child_in, child_out}),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=folder,
            env={"HOME": str(folder), "TMPDIR": str(folder), "LANG": "zh_CN.UTF-8"},
        )
        os.close(child_in)
        os.close(child_out)

    def close(self):
        try:
            self.call("Browser.close", browser=True)
            self.process.wait(timeout=5)
        except (OSError, TimeoutError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait()
        finally:
            os.close(self.writer)
            os.close(self.reader)

    def call(self, method, params=None, browser=False):
        request = {"id": next(self.sequence), "method": method, "params": params or {}}
        if self.session and not browser:
            request["sessionId"] = self.session
        data = json.dumps(request).encode() + b"\0"
        while data:
            data = data[os.write(self.writer, data):]
        while True:
            while b"\0" not in self.buffer:
                if not select.select([self.reader], [], [], 12)[0]:
                    raise TimeoutError(method)
                part = os.read(self.reader, 65536)
                if not part:
                    raise OSError(f"浏览器已退出（{self.process.wait(timeout=2)}），无法执行 {method}")
                self.buffer += part
            raw, self.buffer = self.buffer.split(b"\0", 1)
            event = json.loads(raw)
            if event.get("method") == "Runtime.exceptionThrown":
                self.errors.append(event["params"]["exceptionDetails"]["text"])
            if event.get("method") == "Network.requestWillBeSent":
                url = event["params"]["request"]["url"]
                if not url.startswith(("file:", "blob:", "data:")):
                    self.errors.append("检测到外部请求 " + url)
            if event.get("id") == request["id"]:
                if "error" in event:
                    raise RuntimeError(f"{method}: {event['error']}")
                return event.get("result", {})

    def evaluate(self, expression):
        result = self.call("Runtime.evaluate", {
            "expression": expression, "returnByValue": True, "awaitPromise": True,
        })
        if "exceptionDetails" in result:
            raise AssertionError(result["exceptionDetails"])
        return result["result"].get("value")

    def open(self, path):
        print(self.call("Browser.getVersion")["product"], flush=True)
        target = self.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.session = self.call("Target.attachToTarget", {
            "targetId": target, "flatten": True,
        })["sessionId"]
        self.call("Page.enable")
        self.call("Runtime.enable")
        self.call("Network.enable")
        self.call("Network.emulateNetworkConditions", {
            "offline": True, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1,
        })
        self.call("Browser.setDownloadBehavior", {
            "behavior": "allow", "downloadPath": str(self.folder / "downloads"),
        }, browser=True)
        self.resize(1440, 900)
        self.call("Page.navigate", {"url": path.as_uri()})
        self.wait("location.protocol === 'file:' && document.readyState === 'complete'")

    def wait(self, condition):
        for _ in range(100):
            if self.evaluate(condition):
                return
            time.sleep(0.05)
        raise AssertionError(condition)

    def resize(self, width, height):
        self.call("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": height, "mobile": False, "deviceScaleFactor": 1,
        })

    def click(self, selector):
        x, y = self.evaluate(f"""(() => {{
            const el = document.querySelector({json.dumps(selector)});
            el.scrollIntoView({{block: 'nearest', behavior:'instant'}});
            const r = el.getBoundingClientRect();
            return [r.x+r.width/2, r.y+r.height/2];
        }})()""")
        for kind in ["mousePressed", "mouseReleased"]:
            self.call("Input.dispatchMouseEvent", {
                "type": kind, "x": x, "y": y, "button": "left", "clickCount": 1,
            })

    def type_input(self, text):
        self.evaluate("document.getElementById('input').select()")
        self.call("Input.insertText", {"text": text})


SAMPLE = """feat: 支持按标签筛选列表
feat: 新增深色模式
fix: 修复搜索结果重复显示的问题
fix: 修复导出文件名乱码
docs: 补充安装说明
chore: 更新依赖版本"""
EXPECTED = """# 发版说明

## 新功能

- 支持按标签筛选列表
- 新增深色模式

## 修复

- 修复搜索结果重复显示的问题
- 修复导出文件名乱码

## 其他改动

- 补充安装说明
- 更新依赖版本
"""


def run(b):
    b.open(ROOT / "index.html")
    assert b.evaluate("typeof ReleaseNotes === 'object' && !navigator.onLine")
    assert b.evaluate("Array.from(document.images).every(i => i.naturalWidth > 0)")
    b.evaluate("window.el = id => document.getElementById(id)")
    assert b.evaluate("el('copy').disabled && el('download').disabled && !el('empty').hidden")
    print("通过　离线直开、初始状态及本地插画")
    b.click("#sample")
    assert b.evaluate("el('input').value") == SAMPLE
    assert b.evaluate("el('lines').innerText === '6 行' && !el('empty').hidden")
    print("通过　填入示例，未自动生成")
    b.click("#generate")
    assert b.evaluate("el('source').value") == EXPECTED
    assert b.evaluate("[...el('preview').querySelectorAll('h3')].map(h => h.textContent)") == [
        "新功能", "修复", "其他改动",
    ]
    assert b.evaluate("[...el('preview').querySelectorAll('li')].map(i => i.textContent)") == [
        line[2:] for line in EXPECTED.splitlines() if line.startswith("- ")
    ]
    b.click("#source-mode")
    assert b.evaluate("!el('source').hidden && el('preview').hidden")
    b.click("#preview-mode")
    assert b.evaluate("!el('preview').hidden && el('source').hidden")
    print("通过　生成、三组预览和完整 Markdown 源码")
    b.evaluate("document.fonts.ready.then(() => true)")
    for width, height in [(1366, 768), (1024, 720), (820, 980), (390, 844), (320, 640)]:
        b.resize(width, height)
        assert b.evaluate("el('preview').scrollHeight <= el('preview').clientHeight"), width
        assert b.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert b.evaluate("[...document.querySelectorAll('button')].every(btn => btn.scrollWidth <= btn.clientWidth + 1)")
    b.resize(1440, 900)
    print("通过　五种宽度均无横向溢出，示例预览无需滚动")

    # 先确认页面的真实写入已完成，再在同一无头浏览器的空白输入框粘贴。
    b.click("#copy")
    b.wait("el('status').textContent.includes('已复制')")
    b.evaluate("document.body.append(document.createElement('textarea')); document.body.lastElementChild.focus()")
    b.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "v", "code": "KeyV",
                                      "commands": ["Paste"]})
    b.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "v", "code": "KeyV"})
    assert b.evaluate("document.body.lastElementChild.value === " + json.dumps(EXPECTED)), "粘贴结果有误"
    b.evaluate("document.body.lastElementChild.remove()")
    print("通过　复制后执行浏览器粘贴，全文一致")

    b.click("#download")
    path = b.folder / "downloads" / "发版说明.md"
    for _ in range(100):
        if path.is_file() and path.stat().st_size == len(EXPECTED.encode("utf-8")):
            break
        time.sleep(0.05)
    assert path.read_bytes() == EXPECTED.encode("utf-8")
    print(f"通过　真实下载 {path.name}，{path.stat().st_size} 字节与预期完全一致")

    b.click("#clear")
    for value in ["", " \n\t　", "commit 0123456789abcdef\nAuthor: 示例\nDate: 今天"]:
        if value:
            b.type_input(value)
        b.click("#generate")
        assert b.evaluate("el('error').textContent.length && el('input').getAttribute('aria-invalid') === 'true'")
        assert b.evaluate("!el('source').value && !el('preview').childElementCount && !el('empty').hidden")
        assert b.evaluate("el('copy').disabled && el('download').disabled")
    print("通过　清空、纯空白、仅元数据均提示错误，无残留内容，导出禁用")

    b.type_input("""commit 427aabf1234567890abcdef12345678901234567 (HEAD -> main)
Author: 示例
Date: 今天

    fix(列表): 保留筛选项

    新增一段正文
    Signed-off-by: 示例
commit 3dbeaba0123456789abcdef0123456789abcdef1
Author: 示例
Date: 昨天

    修复导出乱码""")
    assert b.evaluate("!el('error').textContent")
    for kind in ["keyDown", "keyUp"]:
        b.call("Input.dispatchKeyEvent", {
            "type": kind, "modifiers": 2, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13,
        })
    assert b.evaluate("el('source').value") == (
        "# 发版说明\n\n## 新功能\n\n无\n\n## 修复\n\n- 列表: 保留筛选项\n- 修复导出乱码\n\n## 其他改动\n\n无\n"
    )
    assert b.evaluate("[...el('preview').querySelectorAll('p')].map(p => p.textContent)") == ["无", "无"]
    print("通过　键盘快捷键、标准日志、元数据与正文过滤、空分类")

    b.type_input("abdcdef feat: 新增批量下载\nbe77890 fix: 处理空行\n8badf00 docs: 更新指引")
    assert b.evaluate("el('copy').disabled && el('download').disabled && !el('source').value")
    b.click("#generate")
    assert b.evaluate("[...el('preview').querySelectorAll('li')].map(i => i.textContent)") == [
        "新增批量下载", "处理空行", "更新指引",
    ]
    print("通过　修改后禁用旧结果、单行日志重新生成")

    b.type_input("新增 <b>高亮</b>\n修复 [列表] 溢出\n• 更新说明")
    b.click("#generate")
    assert b.evaluate("!el('preview').querySelector('b')")
    assert b.evaluate("el('preview').querySelector('li').textContent") == "新增 <b>高亮</b>"
    assert r"\<b\>高亮\</b\>" in b.evaluate("el('source').value")
    print("通过　中文说明和特殊字符按文本预览")

    b.click("#help")
    assert b.evaluate("el('guide').open")
    b.click("#close")
    assert b.evaluate("!el('guide').open")
    print("通过　使用说明弹窗")

    b.resize(390, 844)
    b.click("#sample")
    b.click("#generate")
    assert b.evaluate("el('source').value") == EXPECTED
    assert b.evaluate("el('download').getBoundingClientRect().bottom <= innerHeight")
    print("通过　窄屏操作并定位到结果")

    # 在同一独立测试配置中拒绝写入，确认会选中源码并提供可操作的提示。
    b.call("Browser.setPermission", {
        "permission": {"name": "clipboard-write", "allowWithoutSanitization": False},
        "setting": "denied",
    }, browser=True)
    b.click("#copy")
    b.wait("el('status').textContent.includes('手动复制')")
    assert b.evaluate("document.activeElement === el('source') && el('source').selectionStart === 0"
                      " && el('source').selectionEnd === el('source').value.length")
    print("通过　拒绝写入剪贴板时选中全文，提示手动复制")
    assert not b.errors, b.errors
    print("通过　全程未检测到外部页面请求或未捕获异常")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("请关闭 Python 优化选项，以便执行全部断言。")
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".browser-") as temp:
        instance = Browser(Path(temp))
        try:
            run(instance)
        finally:
            instance.close()
