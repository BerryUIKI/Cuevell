import { fetchWithSession } from './session';

export interface Pin { id: string; revision: number }
export interface Note extends Pin {
  body: string;
  enabled: boolean;
  project_id: string | null;
  shared_with: string | null;
}
export type Tool = 'prompt' | 'shot_list' | 'checklist';
export type Planner = 'offline' | 'llama' | 'brief';
export interface Brief {
  planner?: Planner;
  corrections?: number;
  background?: boolean;
  project_id: string | null;
  goal: string;
  model: string | null;
  images: number;
  ratio: string;
  notes: Pin[];
}
export interface Plan extends Pin {
  brief: Brief;
  calls?: Array<{ tool: Tool; items: string[] }>;
  attempts?: number;
  pending?: 'attention' | 'refining' | null;
  rounds?: Array<{ revision: number; findings: string[]; result: 'passed' | 'corrected' | 'attention' | 'accepted' }>;
  status: 'refining' | 'attention' | 'review' | 'running' | 'manual' | 'paused' | 'completed' | 'blocked' | 'stopped';
  cursor: number;
  updated_at: string;
  created_at: string;
  outputs: Array<{ step: Tool | 'brief' | 'image' | 'manual'; revision: number; status: string; text: string | null;
    inspection?: { readable: boolean; findings: string[] } | null;
    asset_id: string | null; run_id: string | null }>;
}

export async function request<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetchWithSession('/api/v1/' + path, {
    method, cache: 'no-store',
    headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === 'string' ? error.detail : 'HTTP ' + response.status);
  }
  return response.json();
}

export const workspace = 'agent/workspace/';
export function scope(project: string | null) {
  return project ? '?project_id=' + encodeURIComponent(project) : '';
}

export function resolveNotes(pins: Pin[], notes: Note[]): string[] | null {
  const bodies: string[] = [];
  for (const pin of pins) {
    const found = notes.find((note) => note.id === pin.id && note.revision === pin.revision && note.enabled);
    if (!found) return null;
    bodies.push(found.body);
  }
  return bodies;
}
