"""Desktop real-Vue checks with synthetic API responses; no business data is accessed."""
import asyncio
import json
import os
from datetime import date, timedelta
from urllib.parse import parse_qs, urlparse
from playwright.async_api import async_playwright, expect

LABELS = {
    '111': '近期 · 高额 · 高频', '110': '近期 · 低额 · 高频',
    '101': '近期 · 高额 · 低频', '100': '近期 · 低额 · 低频',
    '011': '长期 · 高额 · 高频', '010': '长期 · 低额 · 高频',
    '001': '长期 · 高额 · 低频', '000': '长期 · 低额 · 低频',
    'no_period_orders': '观察期无成交'
}


async def run():
    state = dict(error=False, empty=False, delay=False, buyer=True, amount=True, denied=False, reads=[])
    errors = []
    output = os.environ.get('RFM_ARTIFACT_DIR', r'D:\RD业务\CRM系统\.context\anomaly-rfm')
    os.makedirs(output, exist_ok=True)

    async def api(route):
        parsed = urlparse(route.request.url)
        params = {key: values[0] for key, values in parse_qs(parsed.query).items()}
        if parsed.path == '/api/v1/auth/me':
            data = dict(id=77, username='rfm-demo', displayName='演示核验账号', isAdmin=False,
                        isActive=True, mustChangePassword=False,
                        permissions=[] if state['denied'] else [dict(module='contract', canView=True, canEdit=False, canArchive=False)],
                        contractFieldPermissions=dict(canViewAmount=state['amount'], canViewActualAmount=False,
                                                      canViewBuyer=state['buyer'], canViewPaymentStatus=False))
        elif parsed.path == '/api/v1/contracts':
            data = dict(items=[], total=0, page=1, pageSize=20)
        elif parsed.path == '/api/v1/system/releases/pending':
            data = dict(items=[], total=0, page=1, pageSize=20)
        elif parsed.path == '/api/v1/notifications/unread-count':
            data = dict(count=0)
        elif parsed.path == '/api/v1/customer-rfm/details':
            data = dict(items=[dict(id=990001, contractNo='RD261022001', signDate=params['endDate'], amountCents=10000000, status='performing')], total=1, page=1, pageSize=20)
        elif parsed.path == '/api/v1/customer-rfm':
            state['reads'].append(params)
            if state['delay']:
                await asyncio.sleep(0.7)
            if state['error']:
                await route.fulfill(status=503, json=dict(error=dict(code='TEMPORARY', message='演示读取失败，请重试'), requestId='rfm-test'))
                return
            recent = int(params['recentDays'])
            frequent = int(params['frequentCount'])
            high = int(params['highAmountCents'])
            points = []
            for index in range(26):
                r, f, m = 10 + index * 8, 1 + index % 4, (26 - index) * 1000000
                key = f'{int(r <= recent)}{int(f >= frequent)}{int(m >= high)}'
                name = f'演示·采购商{index + 1}' if params['partyRole'] == 'buyer' else f'演示·实验室{index + 1}'
                points.append(dict(customerId=index + 1, name=name, organizationPath=f'演示·大学 / {name}',
                                   lastSignDate=(date.fromisoformat(params['endDate']) - timedelta(days=r)).isoformat(),
                                   recencyDays=r, frequency=f, monetaryCents=m, segment=key,
                                   lifetimeMonetaryCents=m,
                                   clues=["高价值客户静默"] if index == 0 else [], annualDeclinePercent=None))
            if state['empty']:
                points = []
            searched = [point for point in points if params.get('q', '') in point['organizationPath']]
            segments = [dict(key=key, label=label, count=sum(point['segment'] == key for point in searched)) for key, label in LABELS.items()]
            selected = [point for point in searched if params.get('segment', 'all') in ('all', point['segment'])]
            page = int(params['page'])
            data = dict(partyRole=params['partyRole'], startDate=params['startDate'], endDate=params['endDate'],
                        thresholds=dict(recentDays=recent, frequentCount=frequent, highAmountCents=high),
                        concentration=dict(topCustomerCount=6, salesSharePercent=40.2),
                        clueCoverage=dict(annualComparisonReady=False, annualStart="2025-10-01", annualEnd="2026-09-30"),
                        summary=dict(customerCount=len(selected), recentCustomerCount=sum(point['recencyDays'] <= recent for point in selected),
                                     contractCount=sum(point['frequency'] for point in selected), monetaryCents=sum(point['monetaryCents'] for point in selected)),
                        coverage=dict(firstSignDate='2025-05-28', historicalContractCount=68, missingRoleContractCount=1,
                                      ambiguousRoleContractCount=1, excludedPeriodAmountCents=200000),
                        segments=segments, allPoints=searched, points=selected, items=selected[(page-1)*20:page*20], total=len(selected), page=page, pageSize=20)
        else:
            raise AssertionError(f'未预期 API: {parsed.path}')
        await route.fulfill(json=dict(data=data, requestId='rfm-test'))

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        page = await browser.new_page(viewport=dict(width=1440, height=1050))
        page.set_default_timeout(8000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.route('**/api/v1/**', api)
        await page.goto('http://127.0.0.1:5189/customer-rfm')
        await page.wait_for_load_state('networkidle')
        await expect(page.get_by_role('heading', name='RFM 客户分析')).to_be_visible()
        await expect(page.locator('.rfm-bubble-svg circle.bubble-dot')).to_have_count(26)
        await expect(page.locator('.rfm-table .el-table__body-wrapper tbody tr')).to_have_count(20)
        await expect(page.get_by_text('高价值客户静默', exact=True)).to_be_visible()
        await expect(page.get_by_role('columnheader', name='ABC', exact=True)).to_have_count(0)
        await expect(page.get_by_text('Top 20% 客户', exact=False)).to_contain_text('40.2%')
        async with page.expect_download() as download_info:
            await page.get_by_role('button', name='导出 CSV', exact=True).click()
        download = await download_info.value
        exported = await download.path()
        from pathlib import Path
        csv_text = Path(exported).read_text(encoding='utf-8-sig')
        assert '"ABC"' not in csv_text and '"RFM分层"' in csv_text and '高价值客户静默' in csv_text
        assert len(csv_text.splitlines()) == 27
        await page.screenshot(path=os.path.join(output, 'rfm-desktop.png'), full_page=True)
        await page.locator('label.el-radio-button').filter(has_text='买方').click()
        await expect(page.get_by_role('button', name='演示·采购商1', exact=True)).to_be_visible()
        assert state['reads'][-1]['partyRole'] == 'buyer'
        await page.get_by_role('button', name='阈值设置', exact=True).click()
        settings = page.get_by_role('dialog', name='RFM 阈值设置')
        await expect(settings).to_be_visible()
        await settings.get_by_role('spinbutton', name='静默天数').fill('320')
        await settings.get_by_role('spinbutton', name='采购金额下降比例').fill('60')
        await settings.get_by_role('spinbutton', name='近期成交天数').fill('30')
        await settings.get_by_role('spinbutton', name='高频成交合同数').fill('3')
        await settings.get_by_role('spinbutton', name='高额成交金额').fill('200000')
        await settings.screenshot(path=os.path.join(output, 'rfm-threshold-settings.png'), animations='disabled')
        await settings.get_by_role('button', name='应用并保存').click()
        await expect(page.locator('.threshold-caption-box')).to_contain_text('30 天')
        assert state['reads'][-1]['silentDays'] == '320'
        assert state['reads'][-1]['declinePercent'] == '60'
        assert state['reads'][-1]['frequentCount'] == '3'
        assert state['reads'][-1]['highAmountCents'] == '20000000'
        await page.reload()
        await page.wait_for_load_state('networkidle')
        await expect(page.locator('.threshold-caption-box')).to_contain_text('30 天')
        await page.get_by_role('button', name='阈值设置', exact=True).click()
        await settings.get_by_role('button', name='清除个人覆盖，跟随平台').click()
        await settings.get_by_role('button', name='应用并保存').click()
        await expect(page.locator('.threshold-caption-box')).to_contain_text('180 天')
        await page.locator('.el-pager .number').filter(has_text='2').click()
        await expect(page.locator('.rfm-table .el-table__body-wrapper tbody tr')).to_have_count(6)
        assert state['reads'][-1]['page'] == '2'
        await page.locator('.cust-link-btn').first.click()
        await expect(page.get_by_role('link', name='RD261022001')).to_be_visible()
        await page.locator('.el-drawer:visible .el-drawer__close-btn').click()
        await page.get_by_role('textbox', name='搜索客户', exact=True).fill('实验室1')
        await page.get_by_role('textbox', name='搜索客户', exact=True).press('Enter')
        await expect(page.locator('.rfm-bubble-svg circle.bubble-dot')).to_have_count(11)
        state['error'] = True
        await page.get_by_role('button', name='刷新', exact=True).click()
        await expect(page.get_by_text('演示读取失败，请重试', exact=True)).to_be_visible()
        state['error'] = False
        state['empty'] = True
        await page.get_by_role('button', name='重新加载').click()
        await expect(page.get_by_text('当前条件下没有已登记成交的客户')).to_be_visible()
        state['empty'] = False
        state['delay'] = True
        await page.locator('label.el-radio-button').filter(has_text='买方').click()
        await expect(page.locator('.btn-refresh.is-loading')).to_be_visible()
        await expect(page.get_by_role('button', name='导出 CSV', exact=True)).to_be_disabled()
        await page.wait_for_load_state('networkidle')
        state['delay'] = False
        state['buyer'] = False
        await page.reload()
        await page.wait_for_load_state('networkidle')
        await expect(page.get_by_role('radio', name='买方', exact=True)).to_be_disabled()
        state['amount'] = False
        await page.reload()
        await page.wait_for_load_state('networkidle')
        await expect(page.get_by_text('查看 RFM 需要合同查看及合同金额查看权限', exact=True)).to_be_visible()
        assert not errors, errors
        print(json.dumps(dict(result='PASS', checks=['abc-clues', 'concentration', 'full-csv-export', 'role-switch', 'threshold-save', 'reload-persistence', 'reset-defaults', 'pagination', 'contract-details', 'search', 'error-retry', 'empty', 'loading', 'buyer-permission', 'amount-permission'], apiReads=len(state['reads'])), ensure_ascii=False))
        await browser.close()


asyncio.run(run())
