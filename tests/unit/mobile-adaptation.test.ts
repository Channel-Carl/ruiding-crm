import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import type { ColumnMetaDef } from '@ruiding/shared';

// Polyfill window & document for node test environment
const eventListeners = new Map<string, Array<(...args: any[]) => void>>();

const windowMock = {
  innerWidth: 1200,
  addEventListener: (type: string, cb: any) => {
    if (!eventListeners.has(type)) eventListeners.set(type, []);
    eventListeners.get(type)!.push(cb);
  },
  removeEventListener: (type: string, cb: any) => {
    const list = eventListeners.get(type);
    if (list) {
      const idx = list.indexOf(cb);
      if (idx !== -1) list.splice(idx, 1);
    }
  },
  dispatchEvent: (event: any) => {
    const list = eventListeners.get(event.type);
    if (list) {
      list.forEach((cb) => cb(event));
    }
    return true;
  },
};

const documentMock = {
  fullscreenEnabled: false,
  fullscreenElement: null,
  documentElement: {
    requestFullscreen: vi.fn(),
  },
  exitFullscreen: vi.fn(),
  addEventListener: (type: string, cb: any) => windowMock.addEventListener(type, cb),
  removeEventListener: (type: string, cb: any) => windowMock.removeEventListener(type, cb),
};

if (typeof globalThis.window === 'undefined') {
  (globalThis as any).window = windowMock;
}
if (typeof globalThis.document === 'undefined') {
  (globalThis as any).document = documentMock;
}
if (typeof globalThis.Event === 'undefined') {
  (globalThis as any).Event = class {
    constructor(public type: string) {}
  };
}

// Polyfill localStorage
const storage = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, String(value)),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear(),
};
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
  configurable: true,
});

vi.mock('../../web/src/api/system', () => ({
  fetchSystemListColumnSetting: vi.fn().mockResolvedValue(null),
  saveSystemListColumnSetting: vi.fn().mockResolvedValue(undefined),
}));

import { useResponsive } from '../../web/src/composables/useResponsive';
import { useFullscreenToggle } from '../../web/src/composables/useFullscreenToggle';
import { useListColumns } from '../../web/src/composables/useListColumns';

describe('Mobile Adaptation & Fullscreen Suite', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  describe('useResponsive', () => {
    it('accurately identifies mobile (< 768px) and tablet (< 1024px)', () => {
      // Mock innerWidth to mobile
      (globalThis.window as any).innerWidth = 390;
      globalThis.window.dispatchEvent(new Event('resize'));

      const { isMobile, isTablet, screenWidth } = useResponsive();
      expect(screenWidth.value).toBe(390);
      expect(isMobile.value).toBe(true);
      expect(isTablet.value).toBe(true);

      // Change to desktop
      (globalThis.window as any).innerWidth = 1440;
      globalThis.window.dispatchEvent(new Event('resize'));
      expect(screenWidth.value).toBe(1440);
      expect(isMobile.value).toBe(false);
      expect(isTablet.value).toBe(false);
    });
  });

  describe('useFullscreenToggle', () => {
    it('falls back to in-page maximization when native fullscreen is not supported', async () => {
      (globalThis.document as any).fullscreenEnabled = false;
      (globalThis.document as any).fullscreenElement = null;

      const { isFullscreen, isPageMaximized, isSupported, tooltipText, toggle } = useFullscreenToggle();
      expect(isSupported.value).toBe(false);
      expect(isFullscreen.value).toBe(false);
      expect(isPageMaximized.value).toBe(false);
      expect(tooltipText.value).toBe('最大化页面');

      // Toggle should activate page maximization
      await toggle();
      expect(isPageMaximized.value).toBe(true);
      expect(tooltipText.value).toBe('退出最大化');

      // Toggle again should exit page maximization
      await toggle();
      expect(isPageMaximized.value).toBe(false);
      expect(tooltipText.value).toBe('最大化页面');
    });

    it('requests native fullscreen when supported', async () => {
      (globalThis.document as any).fullscreenEnabled = true;
      const requestMock = vi.fn().mockResolvedValue(undefined);
      (globalThis.document.documentElement as any).requestFullscreen = requestMock;

      const { isSupported, toggle } = useFullscreenToggle();
      expect(isSupported.value).toBe(true);

      await toggle();
      expect(requestMock).toHaveBeenCalled();
    });
  });

  describe('useListColumns on mobile', () => {
    it('disables fixed column on mobile to prevent horizontal scroll obstruction', () => {
      const defaultCols: ColumnMetaDef[] = [
        { key: 'col1', label: 'Column 1', defaultVisible: true, fixed: 'left' },
        { key: 'col2', label: 'Column 2', defaultVisible: true },
        { key: 'col3', label: 'Actions', defaultVisible: true, fixed: 'right' },
      ];

      // On Desktop (1200px)
      (globalThis.window as any).innerWidth = 1200;
      globalThis.window.dispatchEvent(new Event('resize'));
      const desktopHook = useListColumns('test-list-desktop', defaultCols);
      expect(desktopHook.displayColumns.value.find((c) => c.key === 'col1')?.fixed).toBe('left');
      expect(desktopHook.displayColumns.value.find((c) => c.key === 'col3')?.fixed).toBe('right');

      // On Mobile (390px)
      (globalThis.window as any).innerWidth = 390;
      globalThis.window.dispatchEvent(new Event('resize'));
      const mobileHook = useListColumns('test-list-mobile', defaultCols);
      expect(mobileHook.displayColumns.value.find((c) => c.key === 'col1')?.fixed).toBeUndefined();
      expect(mobileHook.displayColumns.value.find((c) => c.key === 'col3')?.fixed).toBeUndefined();
    });
  });
});
