"""Real Vue pages with isolated fake APIs; never touches business data.

Start Vite on port 5186, then run this script with Python Playwright.
"""
import asyncio
import copy
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect


async def run():
    summary = dict(contractCount=1, pendingCostCount=0, actualAmountCents=60000,
                   procurementCostCents=10000, knownMarginCents=50000,
                   marginCents=50000, expenseCents=None, profitCents=None)
    report = dict(month="2026-10", expense=None, summary=summary,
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
    state = dict(admin=False, view=False, edit=False, reads=0, saves=[])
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
            data = report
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
            base = "http://127.0.0.1:5186"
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
            assert state["reads"] == 1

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
            print("PASS: contract-number month and estimated margin; denied route; read-only report; edit draft; admin access; permission toggles and revoke")
        finally:
            await browser.close()


asyncio.run(run())
