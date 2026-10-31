"""Real Vue desktop and mobile-settings checks with synthetic APIs. No business data is read or written.

Start Vite on 5189, then run with bundled Python Playwright.
"""
import asyncio
import os
from urllib.parse import parse_qs, urlparse
from playwright.async_api import async_playwright, expect


def group(index, product=False):
    sales = (30 - index) * 100000
    margin = sales // 3 if index != 2 else -20000
    return dict(key=f"product:{index+1}" if product else f"brand:demo-{index}",
                label=(f"演示·北辰传感 型号-{index+1}" if product else ["演示·北辰传感", "演示·晴川气象", "演示·负贡献品牌"][index] if index < 3 else f"演示·品牌-{index+1}"),
                brand="演示品牌", productId=index+1 if product else None, salesCents=sales,
                category='low_sales_high_margin', availableInventoryQuantity=3, availableInventoryValueCents=100000, longestAvailableDays=200, clues=['长库龄无成交'] if index == 0 else [],
                quantity=5, contractCount=2, procurementCostCents=sales-margin,
                marginCents=margin, marginRatePct=margin/sales*100, contributionCents=margin,
                pendingContractCount=0, estimatedContractCount=1,
                inventoryQuantity=3, inventoryValueCents=100000*(index+1),
                knownInventoryValueCents=100000*(index+1), pendingInventoryQuantity=0,
                oldestInboundDate="2026-06-01", repairCaseCount=2 if index == 1 else 0,
                repairAssetCount=1 if index == 1 else 0, repeatRepairAssetCount=1 if index == 1 else 0,
                afterSalesCostCents=None if index == 1 else 0,
                monthly=[dict(month=f"2026-{m:02d}", salesCents=sales//12, procurementCostCents=(sales-margin)//12, marginCents=margin//12, marginRatePct=margin/sales*100) for m in range(1, 13)])


async def run():
    state = dict(error=False, empty=False, admin=True, denied=False, reads=[], delay=False)
    errors = []
    output = os.environ.get("CONTRIBUTION_ARTIFACT_DIR", r"C:\Users\dev\.codex\visualizations\2026\10\19\01a151f8-4ed9-7281-b726-757c1340446d")
    os.makedirs(output, exist_ok=True)

    async def api(route):
        parsed = urlparse(route.request.url)
        params = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        if parsed.path == "/api/v1/auth/me":
            data = dict(id=1, username="fake-contribution", displayName="演示核验账号", isAdmin=state["admin"],
                        isActive=True, mustChangePassword=False, permissions=[] if state["denied"] else [dict(module="monthly_profit", canView=True, canEdit=False, canArchive=False)], contractFieldPermissions={})
        elif parsed.path == "/api/v1/notifications/unread-count":
            data = dict(count=0)
        elif parsed.path == "/api/v1/profit-contribution/details":
            data = dict(items=[dict(contractId=990001, contractNo="RD261019001", itemId=1, productId=1,
                                   label="演示·北辰传感 型号-1", quantity=5, salesCents=3000000,
                                   productCostCents=2000000, costOwner=True, problems=[])], total=1, page=1, pageSize=20)
        elif parsed.path == "/api/v1/profit-contribution":
            state["reads"].append(params)
            if state["delay"]:
                await asyncio.sleep(0.7)
            if state["error"]:
                await route.fulfill(status=500, json=dict(error=dict(code="INTERNAL_ERROR", message="演示核验：暂时无法核算，请重试")))
                return
            product = params.get("dimension") == "product"
            rows = [] if state["empty"] else [group(i, product) for i in range(24 if product else 5)]
            if params.get("q"):
                rows = [row for row in rows if params["q"] in row["label"]]
            include = params.get("includeAfterSales") == "true"
            thresholds = dict(highSalesCents=int(params['highSalesCents']), highMarginRatePct=float(params['highMarginRatePct']))
            for row in rows:
                row['category'] = ('loss' if row['marginRatePct'] < 0 else
                    ('high_sales' if row['salesCents'] >= thresholds['highSalesCents'] else 'low_sales') + '_' +
                    ('high_margin' if row['marginRatePct'] >= thresholds['highMarginRatePct'] else 'low_margin'))
                if include and row["afterSalesCostCents"] is None:
                    row["contributionCents"] = None
                if not state["admin"]:
                    for key in ["inventoryQuantity", "inventoryValueCents", "knownInventoryValueCents", "pendingInventoryQuantity", "oldestInboundDate", "repairCaseCount", "repairAssetCount", "repeatRepairAssetCount", "afterSalesCostCents", "availableInventoryQuantity", "availableInventoryValueCents", "longestAvailableDays"]:
                        row[key] = None
            offset = (int(params.get("page", "1")) - 1) * 20
            margins = sum(row["marginCents"] for row in rows)
            summary = dict(salesCents=sum(row["salesCents"] for row in rows), knownMarginCents=margins,
                           marginCents=margins, contributionCents=None if include and any(row["contributionCents"] is None for row in rows) else margins,
                           contractCount=6, pendingContractCount=0, emptyContractCount=0,
                           inventoryValueCents=1000000 if state["admin"] else None,
                           knownInventoryValueCents=1000000 if state["admin"] else None,
                           pendingInventoryQuantity=0 if state["admin"] else None,
                           repairCaseCount=2 if state["admin"] else None,
                           repairAssetCount=1 if state["admin"] else None,
                           repeatRepairAssetCount=1 if state["admin"] else None,
                           monthly=[dict(month=f"2026-{m:02d}", salesCents=sum(row["salesCents"] for row in rows)//12, procurementCostCents=0, marginCents=margins//12, marginRatePct=33.3) for m in range(1, 13)])
            data = dict(dimension=params.get("dimension", "brand"), startMonth=params.get("startMonth"), endMonth=params.get("endMonth"),
                        includeAfterSales=include, visibility=dict(inventory=state["admin"], repairs=state["admin"]),
                        inventoryAsOf="2026-10-19", thresholds=thresholds, summary=summary, groups=rows, items=rows[offset:offset+20],
                        total=len(rows), page=int(params.get("page", "1")), pageSize=20)
        else:
            await route.fulfill(status=403, json=dict(error=dict(code="FORBIDDEN", message="演示接口未授权")))
            return
        await route.fulfill(json=dict(data=data, requestId="synthetic-contribution-ui"))

    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="msedge", headless=True)
        try:
            page = await browser.new_page(viewport=dict(width=1440, height=1050))
            page.set_default_timeout(10000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.route("**/api/v1/**", api)
            base = "http://localhost:5189/profit-contribution"
            state["delay"] = True
            await page.goto(base)
            await expect(page.get_by_role("status")).to_be_visible()
            await page.wait_for_load_state("networkidle")
            state["delay"] = False
            await expect(page.get_by_role("heading", name="品牌与单品贡献", exact=True)).to_be_visible()
            await expect(page.locator(".aftersales-switch input")).not_to_be_checked()
            await expect(page.get_by_role("heading", name="销售与毛利矩阵")).to_be_visible()
            await expect(page.locator(".group-link", has_text="演示·负贡献品牌").first).to_be_visible()
            assert await page.locator("body").evaluate("el => el.scrollWidth <= window.innerWidth"), "page overflows desktop viewport"
            # 验证点击矩阵元素/图例触发右侧月度趋势图联动
            await page.locator(".legend-pill").first.click()
            await expect(page.locator(".trend-card h2 .active-badge")).to_be_visible()
            await page.locator(".clear-icon").click()
            await expect(page.locator(".trend-card h2 .active-badge")).to_have_count(0)
            await expect(page.get_by_role('columnheader', name='ABC', exact=True)).to_have_count(0)
            await expect(page.locator('.classification-boundaries line')).to_have_count(2)
            await expect(page.locator('.classification-caption')).to_contain_text('1,000,000')
            await page.get_by_role('button', name='阈值设置', exact=True).click()
            settings = page.get_by_role('dialog', name='品牌阈值设置')
            await settings.get_by_role('spinbutton', name='高销售额分界', exact=True).fill('10000')
            await settings.get_by_role('spinbutton', name='高毛利率分界', exact=True).fill('40')
            await settings.screenshot(path=os.path.join(output, 'classification-settings-desktop.png'))
            reads_before = len(state['reads'])
            await settings.get_by_role('button', name='取消', exact=True).click()
            assert len(state['reads']) == reads_before, 'cancel must not apply draft thresholds'
            await page.get_by_role('button', name='阈值设置', exact=True).click()
            assert float(await settings.get_by_role('spinbutton', name='高毛利率分界', exact=True).input_value()) == 20
            await settings.get_by_role('spinbutton', name='高销售额分界', exact=True).fill('10000')
            await settings.get_by_role('spinbutton', name='高毛利率分界', exact=True).fill('40')
            await settings.get_by_role('button', name='应用并保存', exact=True).click()
            await page.wait_for_load_state('networkidle')
            assert state['reads'][-1]['highSalesCents'] == '1000000'
            assert state['reads'][-1]['highMarginRatePct'] == '40'
            await expect(page.locator('.detail-panel').get_by_text('高销售额·低毛利率', exact=True).first).to_be_visible()
            await page.reload()
            await page.wait_for_load_state('networkidle')
            assert state['reads'][-1]['highSalesCents'] == '1000000'
            assert state['reads'][-1]['highMarginRatePct'] == '40'
            assert await page.evaluate("localStorage.getItem('contribution:1:stockAgeDays')") == '180'
            async with page.expect_download() as download_info:
                await page.get_by_role("button", name="导出", exact=True).click()
            download = await download_info.value
            csv_path = await download.path()
            with open(csv_path, encoding="utf-8-sig") as csv_file:
                content = csv_file.read()
            assert 'ABC' not in content and '经营分类' in content and '高销售额·低毛利率' in content and '高销售额分界(元)' in content and '可用库存估值(元)' in content and '长库龄无成交' in content
            await page.screenshot(path=os.path.join(output, "profit-contribution-brand.png"), full_page=True)
            await page.locator(".aftersales-switch").click()
            await page.wait_for_load_state("networkidle")
            await expect(page.get_by_text("1 个分组有维修记录，实际售后成本待核对；基础成交额与销售毛利仍可查看。", exact=True)).to_be_visible()
            await expect(page.get_by_role("columnheader", name="销售毛利（元）")).to_be_visible()
            assert state["reads"][-1]["includeAfterSales"] == "true"
            await page.screenshot(path=os.path.join(output, "profit-contribution-after-sales.png"), full_page=True)
            await page.locator(".aftersales-switch").click()
            await page.get_by_text("单一产品", exact=True).click()
            await page.wait_for_load_state("networkidle")
            await expect(page.get_by_role("columnheader", name="产品型号 / 规格")).to_be_visible()
            assert state['reads'][-1]['highSalesCents'] == '10000000'
            assert state['reads'][-1]['highMarginRatePct'] == '20'
            await page.get_by_role('button', name='阈值设置', exact=True).click()
            product_settings = page.get_by_role('dialog', name='单品阈值设置')
            await product_settings.get_by_role('spinbutton', name='高销售额分界', exact=True).fill('20000')
            await product_settings.get_by_role('spinbutton', name='高毛利率分界', exact=True).fill('25')
            await product_settings.get_by_role('button', name='应用并保存', exact=True).click()
            await page.wait_for_load_state('networkidle')
            await page.get_by_text('品牌', exact=True).first.click()
            await page.wait_for_load_state('networkidle')
            await page.get_by_role('button', name='刷新', exact=True).click()
            await page.wait_for_load_state('networkidle')
            assert state['reads'][-1]['highSalesCents'] == '1000000'
            assert state['reads'][-1]['highMarginRatePct'] == '40'
            await page.get_by_text('单一产品', exact=True).click()
            await page.wait_for_load_state('networkidle')
            await page.get_by_role('button', name='刷新', exact=True).click()
            await page.wait_for_load_state('networkidle')
            assert state['reads'][-1]['highSalesCents'] == '2000000'
            assert state['reads'][-1]['highMarginRatePct'] == '25'
            await page.get_by_role('button', name='阈值设置', exact=True).click()
            await product_settings.get_by_role('button', name='恢复默认', exact=True).click()
            await product_settings.get_by_role('button', name='应用并保存', exact=True).click()
            await page.wait_for_load_state('networkidle')
            await page.get_by_role('button', name='刷新', exact=True).click()
            await page.wait_for_load_state('networkidle')
            assert state['reads'][-1]['highSalesCents'] == '10000000'
            assert state['reads'][-1]['highMarginRatePct'] == '20'
            await page.set_viewport_size(dict(width=390, height=844))
            await page.get_by_role('button', name='阈值设置', exact=True).click()
            await expect(product_settings.get_by_role('spinbutton', name='高毛利率分界', exact=True)).to_be_visible()
            await product_settings.screenshot(path=os.path.join(output, 'classification-settings-mobile.png'))
            await product_settings.get_by_role('button', name='取消', exact=True).click()
            await expect(product_settings).not_to_be_visible()
            await page.screenshot(path=os.path.join(output, 'classification-mobile.png'), full_page=True)
            await page.set_viewport_size(dict(width=1440, height=1050))
            await page.locator(".detail-panel .el-pagination .btn-next").click()
            await page.wait_for_load_state("networkidle")
            assert await page.locator(".detail-panel .group-link").count() == 4
            await page.get_by_role("combobox", name="统计期间").focus()
            await page.keyboard.press("ArrowDown")
            await page.get_by_role("option", name="季度", exact=True).click()
            await page.wait_for_load_state("networkidle")
            assert await page.locator(".detail-panel .group-link").count() == 20
            assert int(state["reads"][-1]["endMonth"][-2:]) - int(state["reads"][-1]["startMonth"][-2:]) == 2
            await page.get_by_role("textbox", name="搜索分析分组").fill("型号-1")
            await page.get_by_role("button", name="查询", exact=True).click()
            await page.wait_for_load_state("networkidle")
            await page.locator(".detail-panel").screenshot(path=os.path.join(output, "profit-contribution-products.png"))
            await page.locator(".detail-panel .group-link").first.click()
            await expect(page.get_by_role("dialog")).to_be_visible()
            await expect(page.get_by_text("RD261019001", exact=True)).to_be_visible()
            await page.wait_for_function("document.querySelector('.el-drawer').getBoundingClientRect().left < innerWidth - 800")
            await page.screenshot(path=os.path.join(output, "profit-contribution-details.png"), full_page=True)
            await page.keyboard.press("Escape")
            await expect(page.get_by_role("dialog")).to_have_count(0)
            state["empty"] = True
            await page.get_by_role("button", name="刷新", exact=True).click()
            await expect(page.get_by_text("当前期间及搜索条件下没有销售、库存或维修记录", exact=True)).to_be_visible()
            state["empty"] = False
            state["error"] = True
            await page.get_by_role("button", name="刷新", exact=True).click()
            await expect(page.get_by_text("演示核验：暂时无法核算，请重试", exact=True)).to_be_visible()
            state["error"] = False
            await page.get_by_role("button", name="重试加载", exact=True).click()
            await expect(page.get_by_text("演示核验：暂时无法核算，请重试", exact=True)).to_have_count(0)
            state["admin"] = False
            await page.reload()
            await page.wait_for_load_state("networkidle")
            await expect(page.locator(".aftersales-switch input")).to_be_disabled()
            await expect(page.get_by_role("columnheader", name="维修工单", exact=True)).to_have_count(0)
            await page.locator(".detail-panel .group-link").first.click()
            await expect(page.get_by_text("RD261019001", exact=True)).to_be_visible()
            await expect(page.locator('a[href="/contracts/990001"]')).to_have_count(0)
            state["denied"] = True
            await page.goto(base)
            await page.wait_for_load_state("networkidle")
            assert page.url.endswith("/"), page.url
            assert not errors, errors
            print("PASS: classification thresholds save/cancel/reset/reload/dimension isolation; mobile settings; CSV categories and boundaries; desktop loading; brand/product; year/quarter; pagination; search; negative contribution; after-sales switch; drawer; empty/error/retry; permission-gated metrics and links; denied route; no browser runtime errors")
        finally:
            await browser.close()


asyncio.run(run())
