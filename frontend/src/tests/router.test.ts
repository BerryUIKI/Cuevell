// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  HOME_ROUTE, go, getLocationSnapshot, normalizeInitialHash, parse, resetRouteForTests,
} from '../router/router';
import {
  PRIMARY_RAIL, ROUTE_IDS, ROUTE_META, hashForRoute, isPrimaryRoute, routeFromHash,
} from '../router/routes';

describe('Cuevell hash routes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    resetRouteForTests('');
  });

  it('maps every route to a unique canonical path and back', () => {
    const paths = new Set<string>();
    for (const id of ROUTE_IDS) {
      const path = ROUTE_META[id].path;
      expect(paths.has(path)).toBe(false);
      paths.add(path);
      expect(routeFromHash(hashForRoute(id))).toBe(id);
      expect(routeFromHash(`#/${id}`)).toBe(id);
    }
    expect(paths.size).toBe(ROUTE_IDS.length);
  });

  it('returns null for unknown or empty hashes', () => {
    expect(routeFromHash('')).toBeNull();
    expect(routeFromHash('#/')).toBeNull();
    expect(routeFromHash('#/not-a-route')).toBeNull();
  });

  it('parses route and query parameters, falling back to Home for unknown paths', () => {
    const location = parse('#/chat?tab=42&ref=abc');
    expect(location.id).toBe('chat');
    expect(location.query.get('tab')).toBe('42');
    expect(location.query.get('ref')).toBe('abc');
    expect(parse('#/unknown').id).toBe(HOME_ROUTE);
    expect(parse('').id).toBe(HOME_ROUTE);
  });

  it('lists primary destinations in study rail order, with divider before the library', () => {
    expect(PRIMARY_RAIL).toEqual([
      'home', 'chat', 'native', 'canvas', 'work', 'divider', 'media', 'assets', 'templates', 'project',
    ]);
    expect(isPrimaryRoute('home')).toBe(true);
    expect(isPrimaryRoute('settings')).toBe(false);
    expect(isPrimaryRoute('launcher')).toBe(false);
  });

  it('keeps legacy engine routes reachable', () => {
    expect(ROUTE_META.launcher.path).toBe('engines');
    expect(ROUTE_META.models.path).toBe('models');
    expect(routeFromHash('#/engines')).toBe('launcher');
    expect(routeFromHash('#/comfyui')).toBe('comfyui');
    expect(routeFromHash('#/webui')).toBe('webui');
  });

  it('normalizes an empty or unknown initial hash to Home without adding history', () => {
    window.history.replaceState(null, '', '/');
    normalizeInitialHash();
    expect(window.location.hash).toBe('#/home');
    expect(getLocationSnapshot().id).toBe('home');

    window.history.replaceState(null, '', '/#/missing');
    resetRouteForTests('#/missing');
    normalizeInitialHash();
    expect(window.location.hash).toBe('#/home');
    expect(window.location.hash.length).toBeLessThanOrEqual(7);

    window.history.replaceState(null, '', '/#/native');
    resetRouteForTests('#/native');
    normalizeInitialHash();
    expect(window.location.hash).toBe('#/native');
  });

  it('navigates by writing the hash and supports replace and query', () => {
    go('canvas');
    expect(window.location.hash).toBe('#/canvas');
    expect(getLocationSnapshot().id).toBe('canvas');

    go('chat', { query: { tab: '7' }, replace: true });
    expect(window.location.hash).toBe('#/chat?tab=7');
    expect(getLocationSnapshot().id).toBe('chat');
    expect(getLocationSnapshot().query.get('tab')).toBe('7');

    go('home', { replace: true });
    expect(getLocationSnapshot().id).toBe('home');
    expect(getLocationSnapshot().query.toString()).toBe('');
  });
});
