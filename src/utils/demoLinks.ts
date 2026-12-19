import type { AppMode } from '../types/github';

// Public links only select built-in examples. Never turn URL values into bot queries.
export function demoMode(search: string): AppMode | null {
  switch (new URLSearchParams(search).get('demo')) {
    case 'health': return 'radiography';
    case 'profile': return 'profile';
    case 'compare': return 'comparator';
    case 'bot': return 'bot';
    case 'atlas': return 'atlas';
    default: return null;
  }
}
