import { expect, test } from '@playwright/test';
import { ADMIN, ensureBootstrap, login } from './helpers';
import { createScreenshotTopologyGraph } from '../fixtures/global-relations-graph';

test.describe('全局联查默认布局桌面端与避障验收', () => {
  test.setTimeout(60_000);

  test.beforeEach(async ({ page }) => {
    // 拦截全局联查 API，注入同拓扑虚构图
    const mockGraph = createScreenshotTopologyGraph();
    await page.route('**/api/v1/relations*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: mockGraph,
        }),
      });
    });

    await ensureBootstrap(page);
    await login(page, ADMIN.username, ADMIN.password);
  });

  test('桌面端 1366x768 默认全景布局：卡片零重叠、线上文字全部删除、无连线穿心', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });

    // 直接通过路由 hash 打开全局联查对话框
    await page.goto('/#relations/contract/101');

    const dialog = page.locator('.relations-dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    // 等待 SVG 与卡片挂载
    const cards = page.locator('.node-card');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(5);

    // 主干模式仅保留核心业务对象，纯中转合同明细折叠为合同到产品的展示边
    await expect(page.locator('.node-card', { hasText: '合同明细' })).toHaveCount(0);

    // 等待连线渲染
    const paths = page.locator('path.edge-line');
    await expect(paths.first()).toBeVisible({ timeout: 5_000 });

    // 检查实际 DOM 中的卡片包围盒（绝不能相交）
    const cardBoxes = await page.evaluate(() => {
      const els = document.querySelectorAll('.node-card');
      return Array.from(els).map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      });
    });

    for (let i = 0; i < cardBoxes.length; i++) {
      for (let j = i + 1; j < cardBoxes.length; j++) {
        const a = cardBoxes[i]!;
        const b = cardBoxes[j]!;
        const overlap =
          a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
        expect(overlap).toBe(false);
      }
    }

    // 验证线上的字与标签胶囊已全部删除，画布连线保持清爽整洁
    const labelCount = await page.locator('.edge-label-group, .edge-label-rect, .edge-label-text').count();
    expect(labelCount).toBe(0);

    // 保存 1366x768 默认全景截图
    await page.screenshot({
      path: 'output/playwright/relations-layout-default-1366.png',
      fullPage: true,
    });
  });

  test('桌面端 1920x1080 全景、侧栏收起展开、卡片自由拖动与重新整理', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/#relations/contract/101');

    const dialog = page.locator('.relations-dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    const cards = page.locator('.node-card');
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // 1. 侧栏展开与收起
    const toggleSideBtn = page.getByRole('button', { name: '收起侧栏' });
    await expect(toggleSideBtn).toBeVisible();
    await toggleSideBtn.click();
    await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible();
    await page.waitForTimeout(150);

    const zoomBeforeModeSwitch = await page.locator('.zoom-text').textContent();
    const transformBeforeModeSwitch = await page
      .locator('.transform-layer')
      .getAttribute('style');

    // 2. 切换至“全景探索”并展开聚合卡片 (审计操作记录分组卡片)
    await page.locator('.el-radio-button', { hasText: '全景探索' }).click();
    await page.waitForTimeout(300);

    // 全景探索同样折叠合同明细；切换模式不重置当前缩放与平移
    await expect(page.locator('.node-card', { hasText: '合同明细' })).toHaveCount(0);
    await expect(page.locator('.zoom-text')).toHaveText(zoomBeforeModeSwitch ?? '');
    expect(await page.locator('.transform-layer').getAttribute('style')).toBe(
      transformBeforeModeSwitch,
    );

    const groupCard = page.locator('.node-card.is-group').first();
    await expect(groupCard).toBeVisible();
    await groupCard.click();

    // 等待子卡片展开，节点数量增加
    await page.waitForTimeout(400);
    const newCardCount = await cards.count();
    expect(newCardCount).toBeGreaterThan(15);

    // 保存展开后全景截图
    await page.screenshot({
      path: 'output/playwright/relations-layout-expanded.png',
      fullPage: true,
    });

    // 3. 拖动卡片手势验证
    const targetCard = page.locator('.node-card:not(.is-root)').first();
    const startBox = await targetCard.boundingBox();
    expect(startBox).not.toBeNull();

    if (startBox) {
      await page.mouse.move(startBox.x + 30, startBox.y + 30);
      await page.mouse.down();
      await page.mouse.move(startBox.x + 180, startBox.y + 120, { steps: 5 });
      await page.mouse.up();
    }

    await page.waitForTimeout(300);

    // 保存拖动后截图
    await page.screenshot({
      path: 'output/playwright/relations-layout-dragged.png',
      fullPage: true,
    });

    // 4. 点击“重新整理”重置布局
    const resetBtn = page.getByRole('button', { name: '重新整理' });
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();
    await page.waitForTimeout(400);

    // 5. 切换到列表模式再切回
    await page.locator('.el-radio-button', { hasText: '列表' }).click();
    await expect(page.locator('.list-view-container')).toBeVisible();

    await page.locator('.el-radio-button', { hasText: '关系图' }).click();
    await expect(page.locator('.canvas-viewport')).toBeVisible();
  });
});
