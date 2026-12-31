import { useEffect, useSyncExternalStore } from 'react';
import { hashForRoute, routeFromHash, type RouteId } from './routes';

/**
 * Minimal hash router. A route is `{ id, query }`; navigation writes
 * `window.location.hash`, and `hashchange` (back/forward included) updates
 * listeners. Hash routing keeps packaged Tauri file loads working without a
 * history-API server.
 */
export interface RouteLocation {
  id: RouteId;
  /** Query parameters of the current route (e.g. tab identity). */
  query: URLSearchParams;
  /** Full raw hash (without leading `#`). */
  raw: string;
}

export const HOME_ROUTE: RouteId = 'home';

type Listener = () => void;
const listeners = new Set<Listener>();
const initialHash = typeof window !== 'undefined' ? window.location.hash : '';
let snapshot: RouteLocation = parse(initialHash);
let memoryHash = '';

export function parse(hash: string): RouteLocation {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [path, queryString] = raw.split('?');
  const id = routeFromHash(`#/${path}`);
  return {
    // Unknown or empty hash lands on Home; the URL is normalized by `go`.
    id: id ?? HOME_ROUTE,
    query: new URLSearchParams(queryString || ''),
    raw,
  };
}

function notify() {
  snapshot = parse(window.location.hash || memoryHash);
  for (const listener of listeners) listener();
}

function handleHashChange() {
  notify();
}

export function subscribe(listener: Listener): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('hashchange', handleHashChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('hashchange', handleHashChange);
    }
  };
}

export function getLocationSnapshot(): RouteLocation {
  return snapshot;
}

/** Navigate to a route, replacing or pushing the history entry. */
export function go(route: RouteId, options: { query?: Record<string, string>; replace?: boolean } = {}): void {
  const query = new URLSearchParams(options.query || {}).toString();
  const target = `${hashForRoute(route)}${query ? `?${query}` : ''}`;
  memoryHash = target;
  if (typeof window === 'undefined') {
    snapshot = parse(target);
    for (const listener of listeners) listener();
    return;
  }
  if (window.location.hash === target) {
    // Same location: ensure the parsed snapshot matches the canonical form.
    snapshot = parse(target);
    return;
  }
  if (options.replace) {
    window.history.replaceState(null, '', target);
    notify();
  } else {
    window.location.hash = target;
    // The hashchange event is asynchronous (and may not fire in tests or
    // embedded webviews); update the snapshot synchronously so callers observe
    // the new route immediately.
    notify();
  }
}

/**
 * Normalize an empty or unknown hash to Home on first load. Existing deep
 * links keep their page; unknown values are corrected without adding a
 * history entry.
 */
export function normalizeInitialHash(): void {
  if (typeof window === 'undefined') return;
  const hash = window.location.hash;
  if (!hash) {
    window.history.replaceState(null, '', hashForRoute(HOME_ROUTE));
    snapshot = parse(window.location.hash);
    return;
  }
  if (!routeFromHash(hash)) {
    window.history.replaceState(null, '', hashForRoute(HOME_ROUTE));
    snapshot = parse(window.location.hash);
  }
}

/** Subscribe to the current location (re-renders on navigation). */
export function useRoute(): RouteLocation {
  return useSyncExternalStore(subscribe, getLocationSnapshot, getLocationSnapshot);
}

/** Test helper: reset module state between cases. */
export function resetRouteForTests(hash = ''): void {
  memoryHash = hash;
  snapshot = parse(hash);
}

// Keep the test-time hook usable after a full re-render.
export function useEffectForHash(onChange: (location: RouteLocation) => void): void {
  useEffect(() => subscribe(() => onChange(getLocationSnapshot())), [onChange]);
}
