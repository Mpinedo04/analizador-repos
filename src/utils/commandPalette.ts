import type { AppMode, AtlasViewDimension } from '../types/github';
import type { AtlasSearchableItem } from '../components/atlas/CodeAtlasView';

export type CommandCategory = 'Modos' | 'Acciones' | 'Repositorios' | 'Archivos del Atlas';

export interface PaletteCommand {
  id: string;
  category: CommandCategory;
  label: string;
  subtitle?: string;
  keywords: string;
  shortcut?: string;
  run: () => void;
}

export interface BuildCommandPaletteParams {
  activeMode: AppMode;
  recentRepos: string[];
  openRepos: string[];
  atlasHasRepos: boolean;
  atlasDimension?: AtlasViewDimension;
  atlasLayoutMode?: 'graph' | 'grid';
  atlasGravityEnabled?: boolean;
  atlasItems?: AtlasSearchableItem[];
  canExportShareCard: boolean;
  onNavigate: (mode: AppMode) => void;
  onOpenRepo: (fullName: string) => void;
  onOpenToken: () => void;
  onToggleGuide: () => void;
  onOpenShareCard: () => void;
  onLoadDemoRadiography: () => void;
  onLoadDemoAtlas: () => void;
  onToggleAtlasDimension?: () => void;
  onOpenAtlasWalk?: () => void;
  onToggleAtlasLayout?: () => void;
  onToggleAtlasGravity?: () => void;
  onOpenAtlasLens?: (lens: 'size' | 'heat' | 'history') => void;
  onStartAtlasTour?: () => void;
  onFocusAtlasItem?: (item: AtlasSearchableItem) => void;
}

export function buildCommandItems(params: BuildCommandPaletteParams): PaletteCommand[] {
  const items: PaletteCommand[] = [
    {
      id: 'mode-radiography',
      category: 'Modos',
      label: 'Ir a Radiografía',
      subtitle: 'Salud 0–100, ECG real, 5 pilares y simulador What-If',
      keywords: 'radiografia salud repo analizar ecg pilares what-if',
      run: () => params.onNavigate('radiography'),
    },
    {
      id: 'mode-profile',
      category: 'Modos',
      label: 'Ir a Usuario / Org',
      subtitle: 'Radar de atención del equipo y desarrolladores compartidos',
      keywords: 'usuario organizacion perfil radar atencion equipo',
      run: () => params.onNavigate('profile'),
    },
    {
      id: 'mode-comparator',
      category: 'Modos',
      label: 'Ir a Comparador',
      subtitle: 'Comparativa multi-repo, rankings y listas de seguimiento',
      keywords: 'comparador comparar tabla listas watchlist',
      run: () => params.onNavigate('comparator'),
    },
    {
      id: 'mode-bot',
      category: 'Modos',
      label: 'Ir a Monitor Bot',
      subtitle: 'Saneamiento del backlog, mapa de cometas y registro',
      keywords: 'bot monitor autocraft saneamiento ruta cometas backlog',
      run: () => params.onNavigate('bot'),
    },
    {
      id: 'mode-atlas',
      category: 'Modos',
      label: 'Ir a Tamaño repos',
      subtitle: 'Mapa interactivo 2D/3D WebGL, Calor 30d, Evolución y Tour',
      keywords: 'tamano tamaño repos atlas 2d 3d webgl lineas codigo',
      run: () => params.onNavigate('atlas'),
    },
  ];

  // Quick actions
  if (params.canExportShareCard) {
    items.push({
      id: 'action-share-card',
      category: 'Acciones',
      label: 'Exportar Tarjeta PNG (vista actual)',
      subtitle: 'Previsualización 3D holográfica lista para descargar o copiar',
      keywords: 'exportar tarjeta png imagen compartir poster card',
      run: params.onOpenShareCard,
    });
  }

  if (params.atlasHasRepos && params.onToggleAtlasDimension) {
    const nextDim = params.atlasDimension === '3d' ? '2D WebGL' : '3D WebGL';
    items.push({
      id: 'action-atlas-dim',
      category: 'Acciones',
      label: `Cambiar Tamaño repos a ${nextDim}`,
      subtitle: 'Alterna entre vista plana ortográfica y universo 3D',
      keywords: '2d 3d webgl dimension cambiar alternar atlas',
      run: () => {
        params.onNavigate('atlas');
        params.onToggleAtlasDimension?.();
      },
    });
  }

  if (params.atlasHasRepos && params.onOpenAtlasWalk && params.atlasDimension !== 'walk') {
    items.push({
      id: 'action-atlas-walk',
      category: 'Acciones',
      label: 'Recorrer repositorio en 3D (primera persona)',
      subtitle: 'Camina por habitaciones, cuadros de imágenes y monolitos de código',
      keywords: 'recorrer pasear caminar galeria habitaciones 3d primera persona fps atlas',
      run: () => {
        params.onNavigate('atlas');
        params.onOpenAtlasWalk?.();
      },
    });
  }

  if (params.atlasHasRepos && params.onToggleAtlasLayout) {
    const isGrid = params.atlasLayoutMode === 'grid';
    items.push({
      id: 'action-atlas-layout',
      category: 'Acciones',
      label: isGrid
        ? 'Volver a vista grafo en Tamaño repos'
        : 'Ordenar por tamaño (Cuadrícula) en Tamaño repos',
      subtitle: isGrid
        ? 'Restaura la constelación flotante interactiva con físicas'
        : 'Agrupa carpetas (bolas) y archivos (cuadrados) de mayor a menor',
      keywords: 'ordenar tamaño cuadricula grid grafo constelacion mayor menor atlas',
      run: () => {
        params.onNavigate('atlas');
        params.onToggleAtlasLayout?.();
      },
    });
  }

  if (params.atlasHasRepos && params.onToggleAtlasGravity) {
    const on = params.atlasGravityEnabled ?? true;
    items.push({
      id: 'action-atlas-gravity',
      category: 'Acciones',
      label: on
        ? 'Desactivar gravedad central en Tamaño repos'
        : 'Activar gravedad central en Tamaño repos',
      subtitle: on
        ? 'Deja flotar las bolas libremente sin atraerlas al centro'
        : 'Atrae suavemente la constelación hacia el origen (0,0)',
      keywords: 'gravedad centro origen flotar fisicas atlas 2d 3d',
      run: () => {
        params.onNavigate('atlas');
        params.onToggleAtlasGravity?.();
      },
    });
  }

  if (params.atlasHasRepos && params.onOpenAtlasLens) {
    items.push(
      {
        id: 'action-atlas-heat',
        category: 'Acciones',
        label: 'Abrir Calor · 30 días en Tamaño repos',
        subtitle: 'Colorea archivos por commits recientes con latido térmico',
        keywords: 'calor 30d actividad commits mapa termico atlas',
        run: () => {
          params.onNavigate('atlas');
          params.onOpenAtlasLens?.('heat');
        },
      },
      {
        id: 'action-atlas-history',
        category: 'Acciones',
        label: 'Abrir Evolución en Tamaño repos',
        subtitle: 'Reproduce versiones históricas en línea temporal',
        keywords: 'evolucion historia timeline versiones atlas',
        run: () => {
          params.onNavigate('atlas');
          params.onOpenAtlasLens?.('history');
        },
      }
    );
  }

  if (params.atlasHasRepos && params.onStartAtlasTour) {
    items.push({
      id: 'action-atlas-tour',
      category: 'Acciones',
      label: 'Iniciar Tour cinematográfico en Tamaño repos',
      subtitle: 'Vuelo guiado automático por los módulos o archivos clave',
      keywords: 'tour guiado camara vuelo foco rayos x atlas',
      run: () => {
        params.onNavigate('atlas');
        params.onStartAtlasTour?.();
      },
    });
  }

  items.push(
    {
      id: 'action-demo-atlas',
      category: 'Acciones',
      label: 'Cargar Demo 5 repos (storytold) en Tamaño repos',
      subtitle: 'Mapa completo sin conexión ni consumo de API',
      keywords: 'demo storytold offline atlas 5 repos ejemplo',
      run: () => {
        params.onNavigate('atlas');
        params.onLoadDemoAtlas();
      },
    },
    {
      id: 'action-demo-radio',
      category: 'Acciones',
      label: 'Cargar Radiografía Demo (storytold)',
      subtitle: 'Ejemplo completo sin conexión',
      keywords: 'demo radiografia storytold offline ejemplo',
      run: () => {
        params.onNavigate('radiography');
        params.onLoadDemoRadiography();
      },
    },
    {
      id: 'action-token',
      category: 'Acciones',
      label: 'Configurar GitHub Token',
      subtitle: 'Amplía la cuota a 5.000 req/h y activa GraphQL',
      keywords: 'token pat github cuota api autenticar',
      run: params.onOpenToken,
    },
    {
      id: 'action-guide',
      category: 'Acciones',
      label: 'Mostrar / ocultar Guía rápida',
      subtitle: 'Paso a paso y fórmulas de puntuación',
      keywords: 'guia ayuda formulas puntuacion sidebar',
      run: params.onToggleGuide,
    }
  );

  // Unique repos (open + recent)
  const seenRepos = new Set<string>();
  for (const fullName of [...params.openRepos, ...params.recentRepos]) {
    const key = fullName.toLowerCase();
    if (seenRepos.has(key)) continue;
    seenRepos.add(key);
    items.push({
      id: `repo-${key}`,
      category: 'Repositorios',
      label: fullName,
      subtitle: 'Abrir Radiografía completa',
      keywords: `${fullName} repo abrir radiografia`,
      run: () => params.onOpenRepo(fullName),
    });
  }

  // Loaded Atlas files & modules (searchable directly from anywhere!)
  if (params.atlasItems && params.atlasItems.length > 0 && params.onFocusAtlasItem) {
    for (const item of params.atlasItems) {
      items.push({
        id: `atlas-${item.nodeKey}`,
        category: 'Archivos del Atlas',
        label: item.name,
        subtitle: item.detail,
        keywords: `${item.name} ${item.path} ${item.repoFullName} ${item.detail}`,
        run: () => {
          params.onNavigate('atlas');
          params.onFocusAtlasItem?.(item);
        },
      });
    }
  }

  return items;
}

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Scores and filters palette items cleanly:
 * - Empty query: shows Modes, Actions and Repos (omitting thousands of raw Atlas files until typed).
 * - Non-empty query: matches multi-word tokens across label/subtitle/keywords and caps Atlas file
 *   hits to 12 so the palette stays crisp and instantaneous even on 5,000-file repos.
 */
export function filterCommandItems(
  items: readonly PaletteCommand[],
  query: string
): PaletteCommand[] {
  const q = normalize(query.trim());
  if (!q) {
    return items.filter((item) => item.category !== 'Archivos del Atlas').slice(0, 18);
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: PaletteCommand; score: number }> = [];

  for (const item of items) {
    const labelN = normalize(item.label);
    const hay = `${labelN} ${normalize(item.subtitle ?? '')} ${normalize(item.keywords)}`;
    let matchedAll = true;
    for (const t of tokens) {
      if (!hay.includes(t)) {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;

    let score = 10;
    if (labelN === q) score += 100;
    else if (labelN.startsWith(q)) score += 60;
    else if (labelN.includes(q)) score += 35;
    if (item.category === 'Acciones') score += 8;
    if (item.category === 'Modos') score += 6;
    if (item.category === 'Repositorios') score += 5;
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);

  const out: PaletteCommand[] = [];
  let atlasCount = 0;
  for (const { item } of scored) {
    if (item.category === 'Archivos del Atlas') {
      if (atlasCount >= 12) continue;
      atlasCount += 1;
    }
    out.push(item);
    if (out.length >= 26) break;
  }
  return out;
}
