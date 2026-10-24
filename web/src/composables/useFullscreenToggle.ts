import { computed, getCurrentInstance, onMounted, onUnmounted, ref } from 'vue';
import { ElMessage } from 'element-plus';

const isFullscreen = ref(false);
const isPageMaximized = ref(false);

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  return (
    document.fullscreenElement ??
    (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement ??
    null
  );
}

function checkSupported(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.fullscreenEnabled ??
      (document as unknown as { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled,
  );
}

export function useFullscreenToggle() {
  const isSupported = ref(checkSupported());

  function syncState() {
    isFullscreen.value = Boolean(getFullscreenElement());
    if (isFullscreen.value) {
      isPageMaximized.value = false;
    }
  }

  function onFullscreenError() {
    isFullscreen.value = false;
    ElMessage.info('全屏请求受限，已切换为最大化页面模式');
    isPageMaximized.value = true;
  }

  async function toggle() {
    if (typeof document === 'undefined') return;

    if (isFullscreen.value) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if ((document as unknown as { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen) {
          await (document as unknown as { webkitExitFullscreen: () => Promise<void> }).webkitExitFullscreen();
        }
      } catch (err) {
        console.warn('[useFullscreenToggle] Exit fullscreen failed:', err);
      }
      return;
    }

    if (isPageMaximized.value) {
      isPageMaximized.value = false;
      return;
    }

    if (isSupported.value && document.documentElement) {
      try {
        const docEl = document.documentElement;
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen();
        } else if ((docEl as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen) {
          await (docEl as unknown as { webkitRequestFullscreen: () => Promise<void> }).webkitRequestFullscreen();
        } else {
          isPageMaximized.value = true;
          ElMessage.info('已开启最大化页面模式');
        }
      } catch (err) {
        console.warn('[useFullscreenToggle] Request fullscreen failed:', err);
        isPageMaximized.value = true;
        ElMessage.info('全屏请求受限，已切换为最大化页面模式');
      }
    } else {
      isPageMaximized.value = true;
      ElMessage.info('已开启最大化页面模式');
    }
  }

  const tooltipText = computed(() => {
    if (isFullscreen.value) return '退出全屏';
    if (isPageMaximized.value) return '退出最大化';
    return isSupported.value ? '全屏' : '最大化页面';
  });

  const isActive = computed(() => isFullscreen.value || isPageMaximized.value);

  if (getCurrentInstance()) {
    onMounted(() => {
      isSupported.value = checkSupported();
      syncState();
      document.addEventListener('fullscreenchange', syncState);
      document.addEventListener('webkitfullscreenchange', syncState);
      document.addEventListener('fullscreenerror', onFullscreenError);
    });

    onUnmounted(() => {
      document.removeEventListener('fullscreenchange', syncState);
      document.removeEventListener('webkitfullscreenchange', syncState);
      document.removeEventListener('fullscreenerror', onFullscreenError);
    });
  } else if (typeof document !== 'undefined') {
    isSupported.value = checkSupported();
    syncState();
  }

  return {
    isFullscreen,
    isPageMaximized,
    isSupported,
    isActive,
    tooltipText,
    toggle,
  };
}
