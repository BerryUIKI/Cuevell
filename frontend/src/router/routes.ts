import type { LucideIcon } from 'lucide-react';
import {
  Box,
  Folder,
  House,
  Images,
  Layers,
  LayoutTemplate,
  MessageCircle,
  Package,
  PanelsTopLeft,
  Puzzle,
  Settings,
  SlidersHorizontal,
  Image as ImageIcon,
} from 'lucide-react';

/**
 * Desktop destinations. The first ten follow the approved Desktop studies;
 * the last four keep the existing AI Studio views (engine hub, model hub and
 * native engine panels) reachable inside the new shell.
 */
export type RouteId =
  | 'home'
  | 'chat'
  | 'native'
  | 'canvas'
  | 'work'
  | 'media'
  | 'templates'
  | 'assets'
  | 'project'
  | 'settings'
  | 'launcher'
  | 'models'
  | 'comfyui'
  | 'webui';

export const ROUTE_IDS: RouteId[] = [
  'home', 'chat', 'native', 'canvas', 'work',
  'media', 'templates', 'assets', 'project',
  'settings', 'launcher', 'models', 'comfyui', 'webui',
];

/** Primary navigation, in rail order (matches the Home study). */
export const PRIMARY_RAIL: Array<RouteId | 'divider'> = [
  'home', 'chat', 'native', 'canvas', 'work',
  'divider',
  'media', 'assets', 'templates', 'project',
];

export interface RouteMeta {
  /** Locale catalog key (`src/i18n/uiMessages.ts`). */
  labelKey: string;
  icon: LucideIcon;
  /** Path segment in the hash route. */
  path: string;
}

export const ROUTE_META: Record<RouteId, RouteMeta> = {
  home: { labelKey: 'ui_route_home', icon: House, path: 'home' },
  chat: { labelKey: 'ui_route_chat', icon: MessageCircle, path: 'chat' },
  native: { labelKey: 'ui_route_native', icon: SlidersHorizontal, path: 'native' },
  canvas: { labelKey: 'ui_route_canvas', icon: PanelsTopLeft, path: 'canvas' },
  work: { labelKey: 'ui_route_work', icon: Layers, path: 'work' },
  media: { labelKey: 'ui_route_media', icon: Images, path: 'media' },
  templates: { labelKey: 'ui_route_templates', icon: LayoutTemplate, path: 'templates' },
  assets: { labelKey: 'ui_route_assets', icon: Box, path: 'assets' },
  project: { labelKey: 'ui_route_project', icon: Folder, path: 'project' },
  settings: { labelKey: 'ui_route_settings', icon: Settings, path: 'settings' },
  launcher: { labelKey: 'ui_route_engines', icon: Puzzle, path: 'engines' },
  models: { labelKey: 'ui_route_models', icon: Package, path: 'models' },
  comfyui: { labelKey: 'ui_route_comfyui', icon: Puzzle, path: 'comfyui' },
  webui: { labelKey: 'ui_route_webui', icon: ImageIcon, path: 'webui' },
};

const pathToRoute = new Map<string, RouteId>(ROUTE_IDS.map((id) => [ROUTE_META[id].path, id]));

/** Parse `#/<path>` (and legacy `#/<id>`) into a route; null when unknown. */
export function routeFromHash(hash: string): RouteId | null {
  const raw = (hash || '').replace(/^#\/?/, '').split(/[?&]/)[0].toLowerCase();
  if (!raw) return null;
  if (pathToRoute.has(raw)) return pathToRoute.get(raw)!;
  if ((ROUTE_IDS as string[]).includes(raw)) return raw as RouteId;
  return null;
}

/** Canonical location hash for a route. */
export function hashForRoute(route: RouteId): string {
  return `#/${ROUTE_META[route].path}`;
}

export function isRouteId(value: string): value is RouteId {
  return (ROUTE_IDS as string[]).includes(value);
}

/** Whether a route is a primary destination reachable from the rail. */
export function isPrimaryRoute(route: RouteId): boolean {
  return ['home', 'chat', 'native', 'canvas', 'work', 'media', 'templates', 'assets', 'project'].includes(route);
}
