type RequestActivityListener = () => void;

const listeners = new Set<RequestActivityListener>();
let activeRequests = 0;

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // Observers must not change request or error semantics.
    }
  }
}

export function beginRequest(): () => void {
  activeRequests += 1;
  notify();
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    activeRequests = Math.max(0, activeRequests - 1);
    notify();
  };
}

export function hasActiveRequests(): boolean {
  return activeRequests > 0;
}

export function subscribeRequestActivity(listener: RequestActivityListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
