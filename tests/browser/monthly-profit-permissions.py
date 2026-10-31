"""Real Vue pages with isolated fake APIs; never touches business data.

Start Vite on port 5189, then run this script with Python Playwright.
"""
import asyncio
import copy
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect


async def run():
    summary = dict(contractCount=1, pendingCostCount=0, actualAmountCents=60000,
                   procurementCostCents=10000, knownMarginCents=50000,
                   marginCents=50000, expenseCents=None, profitCents=None)
    signals = dict(completeMonth=True, expenseCoverageRatio=2.5,
                   coverageNote="预计合同毛利 ÷ 当月已确认四项费用",
                   weightedMarginRatePct=30, previousSixMonthsRatePct=50,
                   clues=["销售额和毛利增长，但综合毛利率较前六个月下降超过 10 个百分点"])
    decomposition = dict(month="2026-10", previousMonth="2026-09", comparable=True,
                         note="仅比较同款同配置商品；月度费用不分摊。",
                         items=[dict(label="虚构品牌 型号A · 标准配置", previousQuantity=2, currentQuantity=3,
                                     priceEffectCents=60000, quantityEffectCents=100000, costEffectCents=30000)],
                         previousNonComparableCents=0, currentNonComparableCents=50000,
                         mixEffectCents=50000, previousReconciliationCents=0,
                         currentReconciliationCents=40000, reconciliationEffectCents=40000,
                         salesChangeCents=250000, explainedSalesChangeCents=250000)
    report = dict(signals=signals, month="2026-10", expense=None, summary=summary,
                  trend=[dict(month="2026-10", expenseStatus=None, summary=summary)],
                  items=[dict(id=900001, contractNo="RD261009001", title="虚构权限测试合同",
                              buyerName="虚构客户", recognitionMonth="2026-10",
                              actualAmountCents=60000, procurementCostCents=10000,
                              marginCents=50000, status="estimated", fullyShipped=False,
                              problems=[])], total=1, page=1, pageSize=20)
    permission = dict(module="monthly_profit", canView=False, canEdit=False, canArchive=False)
    target = dict(id=2, username="fake-profit", displayName="虚构利润账号",
                  isAdmin=False, isActive=True, mustChangePassword=False, rowVersion=1,
                  permissions=[copy.deepcopy(permission)], contractFieldPermissions={})
    state = dict(admin=False, view=False, edit=False, reads=0, saves=[], decomposition_error=False, report_error=False, downloads=0)
    errors = []

    async def api(route):
        path = urlparse(route.request.url).path
        if path == "/api/v1/auth/me":
            data = dict(id=1, username="fake-browser", displayName="虚构测试员",
                        isAdmin=state["admin"], isActive=True, mustChangePassword=False,
                        permissions=[dict(permission, canView=state["view"], canEdit=state["edit"])],
                        contractFieldPermissions={})
        elif path == "/api/v1/monthly-profit":
            state["reads"] += 1
            if state["report_error"]:
                await route.fulfill(status=500, json=dict(error=dict(code="INTERNAL_ERROR", message="虚构月报加载失败")))
                return
            data = report
        elif path == "/api/v1/monthly-profit/decomposition":
            if state["decomposition_error"]:
                await route.fulfill(status=500, json=dict(error=dict(code="INTERNAL_ERROR", message="虚构拆解加载失败")))
                return
            data = decomposition
        elif path == "/api/v1/monthly-profit/export":
            state["downloads"] += 1
            await route.fulfill(body='月份,合同号\n2026-10,虚构合同', headers={"Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="monthly-profit-2026-10.csv"'})
            return
        elif path.endswith("/expenses"):
            state["saves"].append(route.request.post_data_json)
            data = dict(state["saves"][-1], expenseMonth="2026-10", updatedAt="2026-10-09")
        elif path == "/api/v1/system/accounts":
            data = [target]
        elif path.endswith("/permissions"):
            state["saves"].append(route.request.post_data_json)
            data = target
        elif path == "/api/v1/notifications/unread-count":
            data = dict(count=0)
        else:
            await route.fulfill(status=403, json=dict(error=dict(code="FORBIDDEN", message="虚构接口未授权")))
            return
        await route.fulfill(json=dict(data=data, requestId="fake-ui-test"))

    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="msedge", headless=True)
        try:
            page = await browser.new_page(viewport=dict(width=1440, height=1100))
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.route("**/api/v1/**", api)
            base = os.environ.get("CRM_UI_BASE", "http://127.0.0.1:5189")
            output = Path("output/monthly-remove-coverage-20261030")
            output.mkdir(parents=True, exist_ok=True)
            await page.goto(base + "/monthly-profit?month=2026-10")
            await page.wait_for_load_state("networkidle")
            try:
                await page.wait_for_url(base + "/", timeout=10000)
            except Exception:
                raise AssertionError(dict(url=page.url, body=await page.locator('body').inner_text(), errors=errors))
            assert state["reads"] == 0
            await expect(page.locator('.el-menu-item[index="/monthly-profit"]')).to_have_count(0)

            state["view"] = True
            await page.goto(base + "/monthly-profit?month=2026-10")
            await page.wait_for_load_state("networkidle")
            await expect(page.get_by_role("heading", name="月度利润", exact=True)).to_be_visible()
            await expect(page.get_by_text("虚构权限测试合同", exact=True)).to_be_visible()
            await expect(page.get_by_role("columnheader", name="合同号月份")).to_be_visible()
            await expect(page.get_by_text("预计毛利", exact=True)).to_be_visible()
            await expect(page.get_by_text("按合同号中的年月归属，不要求发货完成", exact=True)).to_be_visible()
            await expect(page.get_by_role("columnheader", name="整单发完日期")).to_have_count(0)
            await expect(page.get_by_role("button", name="录入月度费用")).to_have_count(0)
            await expect(page.locator('a[href="/contracts/900001"]')).to_have_count(0)
            assert state["reads"] >= 1

            await expect(page.get_by_text("费用覆盖率", exact=False)).to_have_count(0)
            await expect(page.get_by_text(signals["clues"][0], exact=True)).to_have_count(0)
            await expect(page.get_by_text("前六个月综合毛利率", exact=False)).to_have_count(0)
            export = page.get_by_role("link", name="导出全月 CSV")
            await expect(export).to_have_attribute("href", "/api/v1/monthly-profit/export?month=2026-10")
            async with page.expect_download() as download_info:
                await export.click()
            download = await download_info.value
            assert download.suggested_filename == "monthly-profit-2026-10.csv"
            assert state["downloads"] == 1
            await page.screenshot(path=str(output / "monthly-desktop.png"), full_page=True, animations="disabled")
            await page.get_by_role("button", name="量价成本拆解", exact=True).click()
            await expect(page.get_by_role("dialog", name="量、价、采购到岸成本拆解")).to_be_visible()
            await expect(page.get_by_text("虚构品牌 型号A · 标准配置", exact=True)).to_be_visible()
            await expect(page.get_by_text("2,500.00 / 2,500.00 元", exact=True)).to_be_visible()
            await page.screenshot(path=str(output / "decomposition.png"), full_page=True, animations="disabled")
            await page.keyboard.press("Escape")
            await expect(page.get_by_role("dialog")).to_have_count(0)
            state["decomposition_error"] = True
            await page.get_by_role("button", name="量价成本拆解", exact=True).click()
            await expect(page.get_by_text("虚构拆解加载失败", exact=True)).to_be_visible()
            await page.screenshot(path=str(output / "decomposition-error.png"), full_page=True, animations="disabled")
            await page.keyboard.press("Escape")
            await expect(page.get_by_role("dialog")).to_have_count(0)
            state["decomposition_error"] = False
            state["report_error"] = True
            await page.get_by_role("button", name="刷新", exact=True).click()
            await expect(page.get_by_text("虚构月报加载失败", exact=True)).to_be_visible()
            state["report_error"] = False
            await page.get_by_role("button", name="刷新", exact=True).click()
            await expect(page.get_by_text("费用覆盖率", exact=False)).to_have_count(0)
            signals["expenseCoverageRatio"] = None
            signals["coverageNote"] = "待核实：成本或月度费用尚未确认"
            signals["clues"] = []
            await page.get_by_role("button", name="刷新", exact=True).click()
            await expect(page.get_by_text("待核实：成本或月度费用尚未确认", exact=True)).to_have_count(0)
            await page.set_viewport_size(dict(width=390, height=844))
            await page.screenshot(path=str(output / "monthly-mobile.png"), full_page=True, animations="disabled")
            for action in [page.get_by_role("button", name="量价成本拆解", exact=True), export]:
                bounds = await action.bounding_box()
                assert bounds and bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= 390, bounds
            await page.get_by_role("button", name="量价成本拆解", exact=True).click()
            await expect(page.get_by_text("虚构品牌 型号A · 标准配置", exact=True)).to_be_visible()
            await page.screenshot(path=str(output / "decomposition-mobile.png"), full_page=True, animations="disabled")
            await page.keyboard.press("Escape")
            await expect(page.get_by_role("dialog")).to_have_count(0)
            assert await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Mobile page overflow"
            await page.set_viewport_size(dict(width=1440, height=1100))

            state["edit"] = True
            await page.reload()
            await page.wait_for_load_state("networkidle")
            await page.get_by_role("button", name="录入月度费用").click()
            await expect(page.get_by_role("button", name="保存草稿", exact=True)).to_be_visible()
            await page.get_by_role("button", name="保存草稿", exact=True).click()
            await expect(page.get_by_role("dialog")).to_have_count(0)
            assert state["saves"][-1]["status"] == "draft"

            state["admin"] = True
            state["view"] = state["edit"] = False
            await page.reload()
            await page.wait_for_load_state("networkidle")
            await expect(page.get_by_role("button", name="录入月度费用")).to_be_visible()
            await page.goto(base + "/system/accounts")
            await page.wait_for_load_state("networkidle")
            await page.get_by_role("button", name="权限", exact=True).click()
            view = page.get_by_test_id("perm-monthly_profit-view")
            edit = page.get_by_test_id("perm-monthly_profit-edit")
            archive = page.get_by_test_id("perm-monthly_profit-archive")
            await expect(view).to_be_visible()
            await expect(archive).to_have_class("el-switch is-disabled")
            await view.click()
            await edit.click()
            await expect(edit.locator("input")).to_be_checked()
            await view.click()
            await expect(edit.locator("input")).not_to_be_checked()
            await page.get_by_role("dialog").get_by_role("button", name="保存", exact=True).click()
            saved = state["saves"][-1]["permissions"][0]
            assert not saved["canView"] and not saved["canEdit"] and not saved["canArchive"]
            assert not errors, errors
            print("PASS: coverage panel and related clues removed for all coverage values; decomposition, CSV download, errors, mobile; contract-number month and estimated margin; denied route; read-only report; edit draft; admin access; permission toggles and revoke")
        finally:
            await browser.close()


asyncio.run(run())

