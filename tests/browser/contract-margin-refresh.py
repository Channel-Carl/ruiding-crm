"""Browser regression for the real contract detail page with isolated fake API data.

Start Vite, then run: python tests/browser/contract-margin-refresh.py
Use --baseline to measure/reproduce the old flicker without the fixed assertions.
Requires Python Playwright with Chromium available. Never accesses a business database.
"""

import argparse
import asyncio
import copy
import json
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect


async def run(base_url, baseline):
    contract = {
        "id": 900001, "contractNo": "RD260990001", "title": "虚构毛利刷新回归",
        "status": "draft", "amountCents": 100000, "actualAmountCents": 100000,
        "rowVersion": 1, "ownerAccountId": 1, "archivedAt": None,
        "signDate": None, "opportunityIds": [], "parties": [], "items": [],
        "shipments": [], "warnings": [], "installmentCount": 0,
        "derived": {
            "itemTotalCents": 0, "plannedTotalCents": 0, "receivedTotalCents": 0,
            "outstandingCents": 100000, "amountDifferenceCents": 100000,
            "planDifferenceCents": 100000, "missingRoles": [],
        },
    }
    state = {"margin_calls": 0, "fail_margin": False, "fail_items": False, "writes": []}
    unexpected = []
    errors = []

    async def api(route):
        request = route.request
        path = urlparse(request.url).path
        status = 200
        if path == "/api/v1/auth/me":
            data = {
                "id": 1, "username": "fake-browser-test", "displayName": "虚构测试员",
                "isAdmin": True, "isActive": True, "mustChangePassword": False,
                "permissions": [], "contractFieldPermissions": {},
            }
        elif path == "/api/v1/notifications/unread-count":
            data = {"count": 0}
        elif path == "/api/v1/contracts/900001/margin":
            state["margin_calls"] += 1
            await asyncio.sleep(0.09)
            if state["fail_margin"]:
                await route.fulfill(status=500, json={"error": {"code": "TEST_ERROR", "message": "模拟毛利读取失败"}})
                return
            amount = contract["actualAmountCents"]
            data = {
                "actualAmountCents": amount, "knownCostCents": 20000,
                "procurementCostCents": 20000, "marginCents": amount - 20000,
                "marginRatePct": (amount - 20000) / amount * 100,
                "status": "estimated", "fullyShipped": False,
                "recognitionMonth": None, "problems": [],
            }
        elif path.startswith("/api/v1/contracts/900001") and request.method in ("PATCH", "PUT"):
            state["writes"].append(path)
            await asyncio.sleep(0.24)
            if path.endswith("/items") and state["fail_items"]:
                await route.fulfill(status=409, json={"error": {"code": "STALE_WRITE", "message": "模拟产品保存冲突"}})
                return
            body = request.post_data_json
            if request.method == "PATCH":
                contract.update(body)
            elif path.endswith("/parties"):
                contract["parties"] = body["parties"]
            elif path.endswith("/opportunities"):
                contract["opportunityIds"] = body["opportunityIds"]
            elif path.endswith("/items"):
                contract["items"] = body["items"]
            contract["rowVersion"] += 1
            data = copy.deepcopy(contract)
        elif path == "/api/v1/contracts/900001":
            data = copy.deepcopy(contract)
        elif path.endswith("/payment-feed"):
            data = {"installments": [], "receipts": []}
        elif path == "/api/v1/service-cases":
            data = {"items": [], "total": 0, "page": 1, "pageSize": 5}
        elif path == "/api/v1/timeline":
            data = {"items": [], "nextCursor": None}
        else:
            unexpected.append(f"{request.method} {path}")
            await route.fulfill(status=500, json={"error": {"code": "UNMOCKED", "message": path}})
            return
        await route.fulfill(status=status, json={"data": data})

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        try:
            page = await browser.new_page(viewport={"width": 1440, "height": 1000})
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.route(f"{base_url}/api/**", api)
            await page.goto(f"{base_url}/contracts/900001")
            await page.wait_for_load_state("networkidle")
            panel = page.get_by_role("region", name="合同毛利")
            await expect(panel.locator(".margin-values")).to_be_visible()
            buttons = await page.get_by_role("button").all_text_contents()
            assert "保存基本信息与产品" in [value.strip() for value in buttons], buttons
            amount_input = page.get_by_placeholder("默认与合同金额一致")
            await expect(amount_input).to_be_visible()

            async def measure_save(amount):
                await amount_input.fill(amount)
                before = state["margin_calls"]
                await page.evaluate("""() => {
                    window.marginFrames = [];
                    window.recordMargin = true;
                    const sample = () => {
                        if (!window.recordMargin) return;
                        const panel = document.querySelector('.margin-panel');
                        window.marginFrames.push({
                            height: panel.getBoundingClientRect().height,
                            values: !!panel.querySelector('.margin-values'),
                            skeleton: !!panel.querySelector('.el-skeleton')
                        });
                        requestAnimationFrame(sample);
                    };
                    sample();
                }""")
                await page.get_by_role("button", name="保存基本信息与产品", exact=True).click()
                message = "模拟产品保存冲突" if state["fail_items"] else "已保存"
                await expect(page.get_by_text(message, exact=True)).to_be_visible()
                await expect(panel.locator(".margin-values")).to_contain_text(f"{float(amount):,.2f}")
                await expect(panel).to_have_attribute("aria-busy", "false")
                await page.wait_for_load_state("networkidle")
                frames = await page.evaluate("() => { window.recordMargin = false; return window.marginFrames; }")
                result = {
                    "margin_requests": state["margin_calls"] - before,
                    "total_write_requests": len(state["writes"]),
                    "height_delta": round(max(frame["height"] for frame in frames) - min(frame["height"] for frame in frames), 2),
                    "hidden_value_frames": sum(not frame["values"] for frame in frames),
                    "skeleton_frames": sum(frame["skeleton"] for frame in frames),
                }
                print(json.dumps(result), flush=True)
                return result

            first = await measure_save("1200")
            if baseline:
                assert first["margin_requests"] > 1 and first["hidden_value_frames"] > 0, first
                print("Baseline flicker reproduced", flush=True)
                return
            assert first["margin_requests"] == 1, first
            assert first["hidden_value_frames"] == 0 and first["skeleton_frames"] == 0, first
            assert first["height_delta"] < 1, first
            assert len(state["writes"]) == 4, state["writes"]

            second = await measure_save("1300")
            assert second["margin_requests"] == 1 and second["hidden_value_frames"] == 0, second
            assert second["height_delta"] < 1, second

            # A multi-step save may fail after the amount was persisted: refresh to server truth.
            state["fail_items"] = True
            partial = await measure_save("1400")
            assert partial["margin_requests"] == 1 and partial["hidden_value_frames"] == 0, partial
            await expect(page.get_by_text("模拟产品保存冲突", exact=True)).to_be_visible()

            # Background refresh failures remain visible, and explicit retry recovers.
            state["fail_margin"] = True
            await panel.get_by_role("button", name="重新核算").click()
            await expect(panel.get_by_role("alert")).to_contain_text("模拟毛利读取失败", timeout=10000)
            await expect(panel.locator(".margin-values")).to_have_count(0)
            state["fail_margin"] = False
            await panel.get_by_role("button", name="重新核算").click()
            await expect(panel.locator(".margin-values")).to_contain_text("1,400.00")
            assert not errors, errors
            assert not unexpected, unexpected
            print("PASS: repeated saves, stable layout, updated figures, partial-save failure, refresh error and retry", flush=True)
        except Exception:
            print(json.dumps({"unexpected_requests": unexpected, "page_errors": errors,
                              "page_text": (await page.locator("body").inner_text())[:300]}, ensure_ascii=True), flush=True)
            raise
        finally:
            await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:5174")
    parser.add_argument("--baseline", action="store_true")
    args = parser.parse_args()
    asyncio.run(run(args.base_url, args.baseline))
