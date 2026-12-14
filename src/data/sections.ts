import { BarChart3, Bot, Radar, UserSearch } from 'lucide-react';

// Keep the guide in the same order and language as the main navigation.
export const sections = [
  ['radiography', 'Radiografía', Radar],
  ['profile', 'Usuario / Org', UserSearch],
  ['comparator', 'Comparador', BarChart3],
  ['bot', 'Monitor Bot', Bot],
] as const;
