let scrollHost: HTMLElement | null = null;

/** Registers the actual scrolling element that hosts routed pages. */
export function setScrollHost(element: HTMLElement | null): void {
  scrollHost = element;
}

export function getScrollHost(): HTMLElement | null {
  return scrollHost;
}
