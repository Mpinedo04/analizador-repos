import { tr } from '../i18n';
import { BarChart3, Bot, Orbit, Radar, UserSearch } from 'lucide-react';

// Keep the guide in the same order and language as the main navigation.
export const getSections = () => [
  ['radiography', tr('Radiografía'), Radar],
  ['profile', tr('Usuario / Org'), UserSearch],
  ['comparator', tr('Comparador'), BarChart3],
  ['bot', tr('Monitor Bot'), Bot],
  ['atlas', tr('Tamaño repos'), Orbit],
] as const;
