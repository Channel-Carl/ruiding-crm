import { ref, onMounted, onUnmounted } from 'vue';

const isMobile = ref(false);
const isTablet = ref(false);
const screenWidth = ref(1200);

let initialized = false;

function updateMatches() {
  if (typeof window === 'undefined') return;
  screenWidth.value = window.innerWidth;
  isMobile.value = window.innerWidth <= 768;
  isTablet.value = window.innerWidth <= 1024;
}

export function useResponsive() {
  if (!initialized && typeof window !== 'undefined') {
    initialized = true;
    updateMatches();
    window.addEventListener('resize', updateMatches, { passive: true });
  }

  return {
    isMobile,
    isTablet,
    screenWidth,
  };
}
