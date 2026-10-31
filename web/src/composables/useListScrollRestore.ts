import { nextTick, onMounted, onUnmounted, watch, type Ref } from 'vue';
import { onBeforeRouteLeave, useRoute } from 'vue-router';
import { getScrollHost } from '../lib/scroll-host';
import {
  buildListScrollKey,
  getListScrollPosition,
  saveListScrollPosition,
  type ListScrollPosition,
} from '../lib/list-scroll-store';
import { useAuthStore } from '../stores/auth';

export {
  buildListScrollKey,
  getListScrollPosition,
  MAX_LIST_SCROLL_ENTRIES,
  normalizeListScrollPath,
  normalizeListScrollQuery,
  resetListScrollRestore,
  saveListScrollPosition,
  type ListScrollPosition,
} from '../lib/list-scroll-store';

export type TableInstanceLike = {
  setScrollTop?: (top?: number) => void;
  setScrollLeft?: (left?: number) => void;
};

export type ListScrollRestoreOptions = {
  /** True once the list data for the current URL key is renderable. */
  ready: () => boolean;
  table?: Ref<TableInstanceLike | null>;
};

export function useListScrollRestore(options: ListScrollRestoreOptions) {
  const route = useRoute();
  const auth = useAuthStore();
  const pagePath = route.path;
  const sessionAccountId = auth.account?.id;

  let activeKey = buildListScrollKey(auth.account?.id, route.path, route.query);
  let host: HTMLElement | null = null;
  let mounted = false;
  let restoreAttempted = false;
  let userScrolled = false;
  let routeLeaveSaved = false;
  let applyingHost = false;
  let applyingTable = false;
  let hostFrame: number | null = null;
  let tableFrame: number | null = null;
  let restoreFrame: number | null = null;

  let knownHostTop = 0;
  let knownHostLeft = 0;
  let knownTableTop = 0;
  let knownTableLeft = 0;

  function ensureHost(): HTMLElement | null {
    if (host) return host;
    host = getScrollHost();
    if (host) {
      knownHostTop = host.scrollTop;
      knownHostLeft = host.scrollLeft;
      host.addEventListener('scroll', handleHostScroll, { passive: true });
    }
    return host;
  }

  function handleHostScroll() {
    if (!host) return;
    const top = host.scrollTop;
    const left = host.scrollLeft;
    const changed = top !== knownHostTop || left !== knownHostLeft;
    knownHostTop = top;
    knownHostLeft = left;
    if (changed && !applyingHost) {
      userScrolled = true;
    }
  }

  function onTableScroll(event: { scrollLeft: number; scrollTop: number }) {
    const changed =
      event.scrollTop !== knownTableTop || event.scrollLeft !== knownTableLeft;
    knownTableTop = event.scrollTop;
    knownTableLeft = event.scrollLeft;
    if (changed && !applyingTable) {
      userScrolled = true;
    }
  }

  function applyPosition(position: ListScrollPosition) {
    const targetHost = getScrollHost() ?? host;
    if (targetHost) {
      applyingHost = true;
      knownHostTop = position.hostScrollTop;
      knownHostLeft = position.hostScrollLeft;
      targetHost.scrollTop = position.hostScrollTop;
      targetHost.scrollLeft = position.hostScrollLeft;
      if (hostFrame !== null) cancelAnimationFrame(hostFrame);
      hostFrame = requestAnimationFrame(() => {
        hostFrame = null;
        applyingHost = false;
      });
    }

    const table = options.table?.value;
    if (table) {
      applyingTable = true;
      knownTableTop = position.tableScrollTop;
      knownTableLeft = position.tableScrollLeft;
      table.setScrollTop?.(position.tableScrollTop);
      table.setScrollLeft?.(position.tableScrollLeft);
      if (tableFrame !== null) cancelAnimationFrame(tableFrame);
      tableFrame = requestAnimationFrame(() => {
        tableFrame = null;
        applyingTable = false;
      });
    }
  }

  function resetToTop() {
    const targetHost = getScrollHost() ?? host;
    if (!targetHost) return;
    applyPosition({
      hostScrollTop: 0,
      hostScrollLeft: 0,
      tableScrollTop: 0,
      tableScrollLeft: 0,
    });
  }

  async function attemptRestore() {
    if (restoreAttempted || !mounted || !options.ready()) return;
    ensureHost();
    const saved = getListScrollPosition(activeKey);
    restoreAttempted = true;
    await nextTick();
    if (!mounted) return;
    if (restoreFrame !== null) cancelAnimationFrame(restoreFrame);
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = null;
      if (!mounted || userScrolled) return;
      if (saved) applyPosition(saved);
      else resetToTop();
    });
  }

  function savePosition(key: string) {
    const targetHost = ensureHost();
    if (targetHost) {
      knownHostTop = targetHost.scrollTop;
      knownHostLeft = targetHost.scrollLeft;
    }
    saveListScrollPosition(key, {
      hostScrollTop: knownHostTop,
      hostScrollLeft: knownHostLeft,
      tableScrollTop: knownTableTop,
      tableScrollLeft: knownTableLeft,
    });
  }

  watch(
    () => route.fullPath,
    () => {
      if (route.path !== pagePath) return;
      const nextKey = buildListScrollKey(auth.account?.id, route.path, route.query);
      if (nextKey === activeKey) return;
      savePosition(activeKey);
      activeKey = nextKey;
      restoreAttempted = false;
      userScrolled = false;
      void attemptRestore();
    },
  );

  watch(
    () => options.ready(),
    (ready) => {
      if (ready) void attemptRestore();
    },
  );

  onBeforeRouteLeave((_to, from) => {
    const key = buildListScrollKey(auth.account?.id, from.path, from.query);
    activeKey = key;
    savePosition(key);
    routeLeaveSaved = true;
  });

  onMounted(async () => {
    mounted = true;
    ensureHost();

    if (!getListScrollPosition(activeKey)) {
      await nextTick();
      if (!mounted || userScrolled) return;
      const targetHost = getScrollHost() ?? host;
      if (!targetHost) return;
      applyingHost = true;
      knownHostTop = 0;
      knownHostLeft = 0;
      targetHost.scrollTop = 0;
      targetHost.scrollLeft = 0;
      hostFrame = requestAnimationFrame(() => {
        hostFrame = null;
        applyingHost = false;
      });
      return;
    }

    await attemptRestore();
  });

  onUnmounted(() => {
    mounted = false;
    if (host) {
      host.removeEventListener('scroll', handleHostScroll);
    }
    if (hostFrame !== null) cancelAnimationFrame(hostFrame);
    if (tableFrame !== null) cancelAnimationFrame(tableFrame);
    if (restoreFrame !== null) cancelAnimationFrame(restoreFrame);
    hostFrame = null;
    tableFrame = null;
    restoreFrame = null;
    if (!routeLeaveSaved && auth.account?.id === sessionAccountId) savePosition(activeKey);
  });

  return { onTableScroll };
}
