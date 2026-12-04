import { ref } from 'vue';

const isMobile = ref(false);
const isTablet = ref(false);
const screenWidth = ref(1200);

let initialized = false;

export function useResponsive() {
  if (!initialized && typeof window !== 'undefined') {
    initialized = true;

    if (typeof window.matchMedia === 'function') {
      const mobileQuery = window.matchMedia('(max-width: 768px)');
      const tabletQuery = window.matchMedia('(max-width: 1024px)');

      isMobile.value = mobileQuery.matches;
      isTablet.value = tabletQuery.matches;
      screenWidth.value = window.innerWidth;

      const onMobileChange = (e: MediaQueryListEvent | { matches: boolean }) => {
        isMobile.value = e.matches;
        screenWidth.value = window.innerWidth;
      };

      const onTabletChange = (e: MediaQueryListEvent | { matches: boolean }) => {
        isTablet.value = e.matches;
        screenWidth.value = window.innerWidth;
      };

      if (mobileQuery.addEventListener) {
        mobileQuery.addEventListener('change', onMobileChange);
      } else if ('addListener' in mobileQuery) {
        (mobileQuery as any).addListener(onMobileChange);
      }

      if (tabletQuery.addEventListener) {
        tabletQuery.addEventListener('change', onTabletChange);
      } else if ('addListener' in tabletQuery) {
        (tabletQuery as any).addListener(onTabletChange);
      }
    } else {
      // Fallback for test / headless environments without matchMedia
      const updateMatches = () => {
        screenWidth.value = window.innerWidth;
        isMobile.value = window.innerWidth <= 768;
        isTablet.value = window.innerWidth <= 1024;
      };
      updateMatches();
      window.addEventListener('resize', updateMatches, { passive: true });
    }
  }

  return {
    isMobile,
    isTablet,
    screenWidth,
  };
}
