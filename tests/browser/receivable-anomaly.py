"""Real Vue with synthetic API facts: no remote business data or writes."""
import asyncio
import os
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright, expect


async def run():
    state = dict(amount=True, buyer=True, reads=[])
    errors = []
    output = os.environ.get('ANOMALY_ARTIFACT_DIR', 'output/anomaly-ui')
    os.makedirs(output, exist_ok=True)

    async def api(route):
        parsed = urlparse(route.request.url)
        if parsed.path.endswith('/auth/me'):
            data = dict(id=77, username='synthetic', displayName='界面核验', isAdmin=False,
                        isActive=True, mustChangePassword=False,
                        permissions=[dict(module='payment', canView=True, canEdit=False, canArchive=False)],
                        contractFieldPermissions=dict(canViewAmount=state['amount'], canViewActualAmount=False,
                                                      canViewBuyer=state['buyer'], canViewPaymentStatus=True))
        elif parsed.path.endswith('/receivables/summary'):
            data = dict(asOf='2026-10-30', contractCount=1, paidContractCount=0, partialContractCount=1,
                        outstandingContractCount=1, contractTotalCents=100000, receivedTotalCents=30000,
                        outstandingTotalCents=70000, months=[], collectionPeriods=[])
        elif parsed.path.endswith('/contracts/receivables'):
            params = parse_qs(parsed.query)
            state['reads'].append(params)
            clues = dict(overdueInstallments=[dict(seqNo=1, name='首款', dueDate='2026-08-01', outstandingCents=70000, overdueDays=90)],
                         overdueCents=70000, overdueDays=90, receiptDate='2026-07-01', deliveredUnpaidDays=121,
                         planOverdue=int(params.get('planOverdueDays', ['1'])[0]) <= 90, deliveredUnpaid=True)
            data = dict(items=[dict(id=1, contractNo='RD261001001', title='=测试,合同', buyerName='演示买方', amountCents=100000,
                                    actualAmountCents=100000, outstandingCents=70000, receivedTotalCents=30000,
                                    signDate='2026-07-01', clues=clues if state['amount'] else None)],
                        buyerExposure=[dict(buyerId=1, buyerName='演示买方', outstandingCents=70000)] if state['amount'] and state['buyer'] else [],
                        total=1, page=1, pageSize=20)
        elif parsed.path.endswith('/system/releases/pending'):
            data = dict(items=[],total=0,page=1,pageSize=20)
        elif '/list-columns/' in parsed.path:
            data = None
        elif parsed.path.endswith('/notifications/unread-count'):
            data = dict(count=0)
        else:
            raise AssertionError(f'Unexpected API {parsed.path}')
        await route.fulfill(json=dict(data=data, requestId='synthetic-ui'))

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport=dict(width=1440, height=1000))
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.route('**/api/v1/**', api)
        await page.goto('http://127.0.0.1:5189/payments')
        await page.wait_for_load_state('networkidle')
        await expect(page.get_by_role('heading', name='应收货款', exact=True)).to_be_visible()
        await expect(page.get_by_text('按付款计划逾期 90 天', exact=True)).to_be_visible()
        await expect(page.get_by_text('交付后未收 121 天', exact=True)).to_be_visible()
        await page.screenshot(path=os.path.join(output, 'receivables-desktop.png'), full_page=True)
        await page.get_by_role('button', name='线索设置', exact=True).click()
        dialog = page.get_by_role('dialog', name='应收线索设置')
        await dialog.get_by_role('spinbutton').first.fill('91')
        await dialog.get_by_role('button', name='保存', exact=True).click()
        await expect(page.get_by_text('按付款计划逾期 90 天', exact=True)).to_have_count(0)
        await page.reload()
        await page.wait_for_load_state('networkidle')
        assert state['reads'][-1]['planOverdueDays'] == ['91']
        async with page.expect_download() as info:
            await page.get_by_role('button', name='导出本页', exact=True).click()
        download = await info.value
        path = await download.path()
        with open(path, encoding='utf-8-sig') as f:
            csv = f.read()
        assert '逾期期次与到期日' in csv and '700.00' in csv and "'=测试,合同" in csv
        state['amount'] = False
        state['buyer'] = False
        await page.reload()
        await page.wait_for_load_state('networkidle')
        await expect(page.get_by_role('button', name='线索设置', exact=True)).to_have_count(0)
        await expect(page.get_by_role('heading', name='买方垫资敞口 Top 5')).to_have_count(0)
        assert errors == [], errors
        await browser.close()
    print('PASS: receivable clues, thresholds/reload, CSV and permission UI')


asyncio.run(run())
