# -*- coding: utf-8 -*-
"""稳不稳 v0.1 · 浏览器验收 / 截图（Playwright, Python）
运行：python tests/browser_check.py   （需要 playwright + chromium）
"""
import contextlib
import functools
import http.server
import json
import socketserver
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextlib.contextmanager
def static_server():
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    try:
        yield "http://127.0.0.1:%d/" % httpd.server_address[1]
    finally:
        httpd.shutdown()
        httpd.server_close()


problems = []
def check(cond, msg):
    print(("  ok  " if cond else "  FAIL ") + msg)
    if not cond:
        problems.append(msg)


def wait_demo(page):
    page.wait_for_function("window.WenApp && window.WenApp.state.result && window.WenApp.state.result.validCount === 128", timeout=15000)
    page.wait_for_selector("#specSvg .pt", state="attached")
    page.wait_for_timeout(900)


def attach_error_collectors(page, bucket):
    page.on("console", lambda m: bucket.append("console:" + m.type + ": " + m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: bucket.append("pageerror: " + str(e)))
    page.on("requestfailed", lambda r: bucket.append("requestfailed: " + r.url))


def test_desktop(browser, base_url, label, do_shots):
    errs = []
    ctx = browser.new_context(viewport={"width": 1440, "height": 980}, device_scale_factor=1)
    page = ctx.new_page()
    attach_error_collectors(page, errs)
    page.goto(base_url, wait_until="load")
    wait_demo(page)
    print("\n[desktop %s] %s" % (label, base_url))
    body_text = page.locator("body").inner_text()
    check("稳不稳" in body_text, "产品名 稳不稳 可见")
    check("换个合理做法" in body_text and "还站得住吗" in body_text, "hero 主问句可见")
    check("不是判定对错，是让你看到结论有多依赖分析选择" in body_text, "honest note 可见")
    check("模拟数据 · 仅演示" in body_text, "模拟数据标注可见")
    st = page.evaluate("""() => ({
        valid: WenApp.state.result.validCount, total: WenApp.state.result.totalEnumerated,
        sk: WenApp.state.result.skippedCount, verdict: WenApp.state.result.verdict.label,
        level: WenApp.state.result.verdict.level, sig: WenApp.state.result.verdict.sigCount,
        opp: WenApp.state.result.verdict.oppositeSignificant,
        top: WenApp.state.result.dimensions[0].name,
        topGap: WenApp.state.result.dimensions[0].gap,
        pts: document.querySelectorAll('#specSvg .pt').length,
        mxs: document.querySelectorAll('#specSvg .mx').length,
        rows: document.querySelectorAll('#specSvg .row-label').length,
        docW: document.documentElement.scrollWidth, winW: window.innerWidth,
        scrollNeed: document.getElementById('chartScroll').scrollWidth - document.getElementById('chartScroll').clientWidth,
        resultsHidden: document.getElementById('results').hidden,
        tag: document.getElementById('dataTag').textContent,
        stamp: document.getElementById('verdictStamp').textContent,
        headline: document.getElementById('verdictHeadline').textContent,
        statSig: document.getElementById('statSig').textContent,
        statN: document.getElementById('statN').textContent,
        statRate: document.getElementById('statRate').textContent,
        statOpp: document.getElementById('statOpposite').textContent,
        fatalTitle: document.querySelector('.fatal-title') ? document.querySelector('.fatal-title').textContent : '',
        fatalNum: document.querySelector('.fg-num') ? document.querySelector('.fg-num').textContent : '',
        dimRows: document.querySelectorAll('.dim-row').length,
        flips: document.querySelectorAll('.flip').length,
        sampleRows: document.querySelectorAll('#sampleTableBody tr').length,
        sdId: document.getElementById('sdId').textContent,
        sdModel: document.getElementById('sdModel').textContent,
        sdEffect: document.getElementById('sdEffect').textContent,
        sdCI: document.getElementById('sdCI').textContent,
        sdP: document.getElementById('sdP').textContent,
        sdN: document.getElementById('sdN').textContent
    })""")
    print("  state:", json.dumps({k: st[k] for k in ("valid","verdict","sig","opp","top","topGap","pts","mxs","rows")}, ensure_ascii=False))
    check(st["valid"] == 128 and st["total"] == 128 and st["sk"] == 0, "128 个演示模型全部有效，跳过 0")
    check(st["pts"] == 128 and st["mxs"] == 128 * 7 and st["rows"] == 7, "128 个点 / 128×7 个矩阵点 / 7 行")
    check(st["verdict"] == "不稳" and st["level"] == "unstable", "结论 = 不稳")
    check(st["sig"] == 57 and st["opp"] == 0, "显著 57 / 反向显著 0")
    check(st["top"] == "基线成绩" and abs(st["topGap"] - 57/64) < 1e-9, "最致命 = 基线成绩，差 89.1 个百分点")
    check(st["statSig"] == "57" and st["statN"] == "128" and st["statRate"] == "44.5%", "结论区关键数字 57/128, 44.5%")
    check(st["fatalNum"] == "89.1", "最致命卡片的百分点数字 89.1")
    check(st["fatalTitle"] == "是否控制「基线成绩」", "最致命标题正确")
    check(st["dimRows"] == 7, "全部 7 个二元维度列出")
    check((st["flips"] == 3), "展示 3 对翻转方案")
    check(st["sampleRows"] == 2, "样本量表 2 行")
    check(st["sdModel"].startswith("期末数学成绩 ~ 组别"), "方案详情含模型公式")
    check("+3." in st["sdEffect"] or "+4." in st["sdEffect"] or "+" in st["sdEffect"], "方案详情含正效应")
    check(st["docW"] <= st["winW"] + 1, "1440 宽无页面级横向溢出 (scrollWidth=%d, innerWidth=%d)" % (st["docW"], st["winW"]))
    check(st["scrollNeed"] <= 6, "1440 宽图表无需横向滚动")

    # --- hover / click detail interaction ---
    page.locator("#chartScroll").scroll_into_view_if_needed()
    page.wait_for_timeout(350)
    box = page.locator("#chartHit").bounding_box()
    check(box is not None and box["width"] > 100, "图表有可交互区域")
    if box:
        page.mouse.move(box["x"] + box["width"] * 0.72, box["y"] + 70)
        page.wait_for_timeout(220)
        hover_state = page.evaluate("() => ({temp: document.getElementById('specDetail').dataset.temp, id: document.getElementById('sdId').textContent, hint: document.getElementById('sdHint').textContent, hover: WenApp.state.hoverIndex})")
        check(hover_state["temp"] == "1" and hover_state["hover"] is not None, "悬停图表显示临时模型详情 (%s)" % hover_state["id"])
        page.mouse.click(box["x"] + box["width"] * 0.72, box["y"] + 70)
        page.wait_for_timeout(220)
        pin_state = page.evaluate("() => ({temp: document.getElementById('specDetail').dataset.temp, id: document.getElementById('sdId').textContent, sel: WenApp.state.selectedIndex, val: document.getElementById('selBand').getAttribute('display')})")
        check(pin_state["temp"] == "0" and pin_state["sel"] is not None and pin_state["val"] == "inline", "点击固定选中方案 (%s)" % pin_state["id"])
        before = page.locator("#sdId").inner_text()
        page.locator("#specNext").click()
        page.wait_for_timeout(150)
        after = page.locator("#sdId").inner_text()
        check(before != after, "→ 按钮切换方案详情")

    # --- self-consistency of detail against result ---
    detail_ok = page.evaluate("""() => {
        const r = WenApp.state.result; const s = r.specs[WenApp.state.selectedIndex];
        const id = document.getElementById('sdId').textContent;
        return {
          id: '#' + String(s.id).padStart(3,'0'), inText: id.includes('#' + String(s.id).padStart(3,'0')),
          effectHasNumber: Math.abs(s.effect).toFixed(2).split('.')[1] === document.getElementById('sdEffect').textContent.split('.')[1].slice(0,2),
          pOk: s.sig ? !document.getElementById('sdBadge').textContent.includes('不显著') : document.getElementById('sdBadge').textContent.includes('不显著'),
          sig: s.sig
        };
    }""")
    check(detail_ok["inText"] and detail_ok["pOk"], "详情编号 / 显著徽章与结果对象一致")

    # --- change outlier policy: uncheck trim3 -> 64 specs ---
    page.locator("#outlierTrim").uncheck(force=True)
    page.wait_for_function("WenApp.state.result && WenApp.state.result.validCount === 64", timeout=8000)
    page.wait_for_timeout(300)
    s2 = page.evaluate("() => ({valid: WenApp.state.result.validCount, sig: WenApp.state.result.verdict.sigCount, dims: WenApp.state.result.dimensions.length, pts: document.querySelectorAll('#specSvg .pt').length, rows: document.querySelectorAll('#specSvg .row-label').length})")
    check(s2["valid"] == 64 and s2["pts"] == 64 and s2["dims"] == 6 and s2["rows"] == 6, "取消 |z|>3：64 个模型、6 个维度、图表 64 点（异常值行消失）")
    check(s2["sig"] == 25, "仅保留全部时显著 25 个")
    page.locator("#outlierTrim").check(force=True)
    page.wait_for_function("WenApp.state.result.validCount === 128", timeout=8000)

    # --- uncheck baseline covariate: story flips to all non-significant ---
    page.locator('input[data-cov="基线成绩"]').uncheck(force=True)
    page.wait_for_function("WenApp.state.result.validCount === 64 && WenApp.state.result.verdict.sigCount === 0", timeout=8000)
    page.wait_for_timeout(300)
    s3 = page.evaluate("() => ({verdict: WenApp.state.result.verdict.label, level: WenApp.state.result.verdict.level, top: WenApp.state.result.dimensions[0].name, pts: document.querySelectorAll('#specSvg .pt').length})")
    check(s3["verdict"] == "全不显著" and s3["level"] == "null" and s3["pts"] == 64, "不控制基线成绩：64 个模型全不显著 → 结论 全不显著")
    check(s3["top"] != "基线成绩", "被取消的协变量不再作为最致命选择")
    rep3 = page.evaluate("() => WenApp.reportTexts()")
    check("全不显著" in rep3["all"] and "64" in rep3["result"] and "全不显著" in rep3["result"], "取消基线成绩后，报告包结果句同步变为全不显著（64 个模型）")
    page.locator('input[data-cov="基线成绩"]').check(force=True)
    page.wait_for_function("WenApp.state.result.validCount === 128 && WenApp.state.result.verdict.sigCount === 57", timeout=8000)
    page.wait_for_timeout(300)

    # --- export helpers ---
    text = page.evaluate("() => WenApp.verdictText()")
    check("稳不稳" in text and "57" in text and "89.1" in text and "不是判定对错" in text, "复制结论文本包含关键数字与说明")
    export = page.evaluate("() => WenApp.buildExportJSON()")
    check(export["specs"].__len__() == 128 and export["counts"]["validSpecs"] == 128 and export["config"]["outcome"] == "期末数学成绩", "JSON 摘要含 128 个模型与配置")
    check(all(abs(s["effect"]) < 1e3 and 0 <= s["p"] <= 1 for s in export["specs"]), "导出 specs 有限且 p 在 [0,1]")
    try:
        with page.expect_download(timeout=5000) as dl:
            page.locator("#downloadJson").click()
        d = dl.value
        check(d.suggested_filename.endswith(".json"), "下载 JSON 摘要触发下载：" + d.suggested_filename)
    except Exception as e:
        check(False, "下载 JSON 摘要触发下载: " + str(e)[:120])


    # --- report kit: auto-written result/method/limits + print sheet (2026-12-25) ---
    rep = page.evaluate("() => WenApp.reportTexts()")
    check(bool(rep and rep.get("all")), "报告包：能生成整段报告文本")
    check(all(k in rep["result"] for k in ("57", "44.5%", "89.1", "不稳")), "报告包结果句含真实数字与结论标签")
    check("不是预先注册" in rep["limits"] and "模拟数据" in rep["limits"], "报告包边界句含诚实边界与模拟数据标注")
    check(all(k in rep["method"] for k in ("期末数学成绩", "组别", "OLS", "α = 0.05")), "报告包方法句含结局/分组/模型/阈值")
    rk_dom = page.evaluate("() => ({r: document.getElementById('rkResult').textContent === WenApp.reportTexts().result, m: document.getElementById('rkMethod').textContent === WenApp.reportTexts().method, l: document.getElementById('rkLimits').textContent === WenApp.reportTexts().limits})")
    check(all(rk_dom.values()), "报告包三段落显示与函数一致")
    check(page.locator("#rkCopyAll").is_visible() and page.locator("#printReport").is_visible(), "报告包：复制整段/打印按钮可见")
    page.emulate_media(media="print")
    page.set_viewport_size({"width": 794, "height": 1123})  # A4 at 96dpi; print media wraps to this width
    page.wait_for_timeout(150)
    check(page.locator("#printSheet").is_visible() and "稳不稳" in page.locator("#printSheet").inner_text() and "结果句" in page.locator("#printSheet").inner_text(), "打印媒体下显示一页体检单（含结果句）")
    pbox = page.locator("#printSheet").bounding_box()
    check(pbox and pbox["height"] <= 1123.2, "A4 视口下打印单量得高度 %.1fpx，能放进一页 A4（1123px@96dpi）" % (pbox["height"] if pbox else -1))
    page.emulate_media(media="screen")
    page.set_viewport_size({"width": 1440, "height": 980})
    page.wait_for_timeout(120)
    check(not page.locator("#printSheet").is_visible(), "屏幕媒体下打印单隐藏")

    # --- upload demo.csv via file input → same demo, source upload ---
    page.locator("#fileInput").set_input_files(str(ROOT / "demo.csv"))
    page.wait_for_function("WenApp.state.source === 'upload' && WenApp.state.result.validCount === 128", timeout=10000)
    page.wait_for_timeout(400)
    up = page.evaluate("() => ({tag: document.getElementById('dataTag').textContent, src: WenApp.state.source, demo: WenApp.state.isDemo, v: WenApp.state.result.validCount, notice: document.getElementById('dataNotice').textContent})")
    check(up["src"] == "upload" and up["demo"] is False and up["v"] == 128, "上传 demo.csv 成功并重新计算 128 个模型")
    check("本地上传" in up["tag"], "上传后数据标签改为本地上传")

    # --- CSV without binary group: friendly error, no crash ---
    page.locator("#fileInput").set_input_files({"name": "no_group.csv", "mimeType": "text/csv", "buffer": "y,g\n1,1\n2,2\n3,3\n4,4\n5,5\n6,6\n7,7\n8,8\n9,9\n10,10\n11,11\n12,12\n".encode("utf-8")})
    page.wait_for_timeout(700)
    err = page.evaluate("() => ({hidden: document.getElementById('results').hidden, alert: document.getElementById('configError').hidden, text: document.getElementById('configError').textContent, ds: WenApp.state.isDemo})")
    check(err["hidden"] is True and err["alert"] is False and "2 个非空组别" in err["text"], "无二分类组的上传 → 清晰报错并隐藏旧结果")
    check(err["ds"] is False, "新 CSV 已替换为上传数据源")

    # --- reload demo for screenshots ---
    page.locator("#loadDemo").click()
    wait_demo(page)
    check(page.evaluate("() => WenApp.state.isDemo && WenApp.state.result.validCount === 128"), "重新载入模拟示例恢复 128 个模型")

    if do_shots:
        page.evaluate("window.scrollTo(0, 0)")
        page.evaluate("document.fonts.ready")
        page.evaluate("document.getElementById('toast').classList.remove('is-on')")
        page.mouse.move(4, 4)
        page.wait_for_timeout(650)
        page.screenshot(path=str(SHOTS / "desktop-1440-hero.png"))
        page.screenshot(path=str(SHOTS / "desktop-1440-full.png"), full_page=True)
        # readable section screenshots: hide sticky chrome so element clips stay clean
        page.add_style_tag(content=".site-header,.skip-link,.toast{display:none!important}")
        for sel, name in [("#verdict", "desktop-1440-verdict.png"), ("#reportKit", "desktop-1440-report-kit.png"), ("#overview", "desktop-1440-overview.png"), ("#fatal", "desktop-1440-fatal.png"), ("#ledger", "desktop-1440-ledger.png"), ("#limits", "desktop-1440-limits.png")]:
            page.locator(sel).scroll_into_view_if_needed()
            page.wait_for_timeout(220)
            page.locator(sel).screenshot(path=str(SHOTS / name))
        print("  screenshots ->", ", ".join(p.name for p in sorted(SHOTS.glob("desktop-*"))))
    check(len(errs) == 0, "无 console error / pageerror / 失败请求；实际: " + "; ".join(errs[:4]))
    ctx.close()
    return st


def test_mobile(browser, base_url, do_shots):
    errs = []
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    attach_error_collectors(page, errs)
    page.goto(base_url, wait_until="load")
    wait_demo(page)
    print("\n[mobile 390] %s" % base_url)
    m = page.evaluate("""() => ({
        docW: document.documentElement.scrollWidth, winW: window.innerWidth,
        bodyW: document.body.scrollWidth,
        chartScrollW: document.getElementById('chartScroll').scrollWidth,
        chartClientW: document.getElementById('chartScroll').clientWidth,
        hint: document.getElementById('scrollHint').classList.contains('is-on'),
        h1: document.querySelector('.hero h1').getBoundingClientRect().height,
        statsCols: getComputedStyle(document.querySelector('.vstat-grid')).gridTemplateColumns,
        topbarH: document.querySelector('.site-header').getBoundingClientRect().height,
        navDisplay: getComputedStyle(document.querySelector('.site-nav')).display,
        pts: document.querySelectorAll('#specSvg .pt').length,
        verdictPanelW: document.getElementById('verdictPanel').getBoundingClientRect().width,
        winH: window.innerHeight
    })""")
    print("  mobile metrics:", json.dumps(m))
    check(abs(m["winW"] - 390) <= 1, "手机布局视口为 390（meta viewport 生效，无自动放大）— 实际 %s" % m["winW"])
    check(m["docW"] <= m["winW"] + 1 and m["bodyW"] <= m["winW"] + 1, "390 宽无页面级横向溢出 (scrollWidth=%d, innerWidth=%d)" % (m["docW"], m["winW"]))
    check(m["chartScrollW"] > m["chartClientW"] + 40, "手机上图表格可横向滚动 (scrollW=%d)" % m["chartScrollW"])
    check(m["hint"] is True, "手机显示横向滑动提示")
    check(m["pts"] == 128, "手机也渲染全部 128 个点")
    check(m["verdictPanelW"] <= 390, "结论面板适配 390 宽")
    check(m["navDisplay"] == "none", "手机隐藏顶部导航")

    # touch click on chart selects a spec and no page overflow from detail
    page.locator("#chartScroll").evaluate("el => el.scrollLeft = 0")
    page.locator("#specNext").tap()
    page.wait_for_timeout(250)
    m2 = page.evaluate("() => ({sel: WenApp.state.selectedIndex, id: document.getElementById('sdId').textContent, temp: document.getElementById('specDetail').dataset.temp, docW: document.documentElement.scrollWidth, winW: window.innerWidth})")
    check(m2["sel"] == 1 and m2["temp"] == "0" and m2["id"].startswith("方案 #002"), "手机点 → 可切换方案详情 (%s)" % m2["id"])
    check(m2["docW"] <= m2["winW"] + 1, "交互后仍无横向溢出")

    # mobile screenshot: back to top for full page
    page.evaluate("window.scrollTo(0, 0)")
    page.evaluate("document.fonts.ready")
    page.evaluate("document.getElementById('toast').classList.remove('is-on')")
    page.wait_for_timeout(500)
    if do_shots:
        page.screenshot(path=str(SHOTS / "mobile-390-hero.png"))
        page.screenshot(path=str(SHOTS / "mobile-390-full.png"), full_page=True)
        page.add_style_tag(content=".site-header,.skip-link,.toast{display:none!important}")
        for sel, name in [("#verdict", "mobile-390-verdict.png"), ("#overview", "mobile-390-overview.png"), ("#fatal", "mobile-390-fatal.png"), ("#ledger", "mobile-390-ledger.png")]:
            page.locator(sel).scroll_into_view_if_needed()
            page.wait_for_timeout(220)
            page.locator(sel).screenshot(path=str(SHOTS / name))
        print("  mobile screenshots saved")
    check(len(errs) == 0, "手机端无 console error / pageerror；实际: " + "; ".join(errs[:4]))
    ctx.close()


def test_http_smoke(browser):
    with static_server() as base:
        print("\n[http smoke] %s" % base)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        errs = []
        attach_error_collectors(page, errs)
        page.goto(base, wait_until="load")
        wait_demo(page)
        r = page.evaluate("() => ({valid: WenApp.state.result.validCount, sig: WenApp.state.result.verdict.sigCount, proto: location.protocol, title: document.title, ext: [...document.querySelectorAll('script[src],link[href]')].map(e => e.src || e.href).filter(u => !u.startsWith(location.origin) && !u.startsWith('data:'))})")
        check(r["proto"] == "http:" and r["valid"] == 128 and r["sig"] == 57, "HTTP 本地服务下同样自动运行 128 个模型")
        check(len(r["ext"]) == 0, "没有外部脚本/样式/字体（零依赖、离线可用）")
        check(page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1"), "HTTP 1280 宽无横向溢出")
        check(len(errs) == 0, "HTTP 下无 console/page 错误: " + "; ".join(errs[:3]))
        ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--allow-file-access-from-files"])
        file_url = (ROOT / "index.html").as_uri()
        try:
            st = test_desktop(browser, file_url, "file://", True)
            test_mobile(browser, file_url, True)
            test_http_smoke(browser)
        finally:
            browser.close()
    print("\n================ RESULT ================")
    if problems:
        print("FAILED: %d" % len(problems))
        for p in problems:
            print(" -", p)
        raise SystemExit(1)
    print("ALL BROWSER CHECKS PASSED")
    print("screenshots:", ", ".join(sorted(p.name for p in SHOTS.glob("*.png"))))


if __name__ == "__main__":
    main()