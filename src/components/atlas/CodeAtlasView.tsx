import { tr } from '../../i18n';
import { Import, Loader2 } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { makeNodeKey } from '../../utils/codeAtlas';
import { DemoSpotlight } from '../DemoSpotlight';
import { QueryPanel } from '../QueryPanel';
import { RateLimitBanner } from '../RateLimitBanner';
import { AtlasHistoryBar } from './AtlasHistoryBar';
import { AtlasCodeModal } from './AtlasCodeModal';
import { CodeAtlas2DCanvas } from './CodeAtlas2DCanvas';
import { useAtlasStudio } from './studio/useAtlasStudio';
import type { CodeAtlasViewProps } from './studio/studioTypes';
import { AtlasRepoPicker } from './studio/AtlasRepoPicker';
import { AtlasRepoBar } from './studio/AtlasRepoBar';
import { AtlasToolbar } from './studio/AtlasToolbar';
import { AtlasBranchControls } from './studio/AtlasBranchControls';
import { AtlasLegend } from './studio/AtlasLegend';
import { AtlasInspectorDock } from './studio/AtlasInspectorDock';

// Lazy-load Three.js WebGL canvases into an async chunk so initial page load stays fast
const CodeAtlas2DWebGLCanvas = lazy(() => import('./CodeAtlas2DWebGLCanvas'));
const CodeAtlas3DCanvas = lazy(() => import('./CodeAtlas3DCanvas'));
const CodeAtlasWalkCanvas = lazy(() => import('./CodeAtlasWalkCanvas'));

export type { AtlasSearchableItem, AtlasCommandBridge } from './studio/studioTypes';

export function CodeAtlasView(props: CodeAtlasViewProps) {
  const studio = useAtlasStudio(props);
  const {
    importableRepoNames, onOpenTokenModal, selectedKey, setSelectedKey, dimension, setDimension,
    walkLocation, layoutMode, gravityEnabled, codeViewerTarget, webgl2DFailed, setWebgl2DFailed,
    showLabels, autoRotate3D, languageFilter, depthFilter, clustersOnlyFilter, xrayMode,
    searchQuery, focusRequest, fitSignal, unpinSignal, setPinnedCount, walkTourTrigger,
    atlasStageRef, isFullscreen, inspectorOpen, setInspectorOpen, addPanelOpen,
    toggleFullscreen, enterWalkFpsFullscreen, loadingRepo, loadingLabel, apiError,
    walkImmersive,
  } = studio.state;
  const { history, metric, visibleRepos, reposByFullName, drawing } = studio.model;
  const { loadRepositories, handleLoadDemoFamily } = studio.loading;
  const { handleNodeClick, handleNavigateWalkLocation } = studio.navigation;
  const { hasRepos } = studio.legend;
  const { stopTour } = studio.tour;
  const {
    walkResumeFpsRef, handleOpenFileCode, handleCloseCodeViewer, handleFileDoubleClick,
  } = studio.commands;

  // Empty Landing State: centered balanced view matching the rest of RepoPulse
  if (!hasRepos) {
    return (
      <div className="mx-auto max-w-[1160px] space-y-5 py-2.5">
        <QueryPanel
          mode="atlas"
          demoLabel={tr('Probar demo (5 repos storytold)')}
          onDemo={handleLoadDemoFamily}
          result={null}
          title={tr('Tamaño de repositorios')}
          editLabel={tr('Añadir o cambiar repos')}
          actions={
            importableRepoNames.length > 0 ? (
              <button
                type="button"
                onClick={() => void loadRepositories(importableRepoNames, { replace: false })}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
              >
                <Import className="h-3.5 w-3.5" />
                {tr('Traer')} {importableRepoNames.length}{' '}
                {importableRepoNames.length === 1 ? tr('repo abierto') : tr('repos abiertos')}
              </button>
            ) : undefined
          }
        >
          <AtlasRepoPicker studio={studio} />
        </QueryPanel>

        {loadingRepo && loadingLabel && (
          <div className="flex items-center gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
            <span>{loadingLabel}</span>
          </div>
        )}

        {apiError && (
          <RateLimitBanner
            message={apiError.message}
            isRateLimit={apiError.isRateLimit}
            resetAt={apiError.resetAt}
            onOpenTokenModal={onOpenTokenModal}
            onLoadDemo={handleLoadDemoFamily}
          />
        )}

        {!loadingRepo && <DemoSpotlight mode="atlas" onOpen={handleLoadDemoFamily} />}
      </div>
    );
  }
  // Active Edge-to-Edge Studio Cockpit (uses nearly 100% of screen width & height + real Fullscreen!)
  return (
    <div
      ref={atlasStageRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden bg-[#08080d]'
          : 'flex h-[calc(100dvh-100px)] max-sm:h-[calc(100dvh-148px)] min-h-[620px] w-full flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#0b0b10] shadow-2xl'
      }
    >
      {/* Unified Compact Top Studio Header (hidden completely in immersive Walk fullscreen) */}
      {!walkImmersive && (
      <div className="max-h-[55%] shrink-0 overflow-y-auto border-b border-zinc-800/80 bg-[#101016]">
        <AtlasRepoBar studio={studio} />
        <AtlasToolbar studio={studio} />
        <AtlasHistoryBar state={history} />
        <AtlasBranchControls studio={studio} />
        {/* Collapsible inline Multi-Repo Add / Org Picker drawer */}
        {addPanelOpen && (
          <div className="max-h-[48vh] overflow-y-auto"><AtlasRepoPicker studio={studio} /></div>
        )}
      </div>
      )}

      {/* Main Edge-to-Edge Split Stage: Full-Height 2D/3D Canvas + Collapsible Docked Inspector */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Interactive 2D/3D Canvas Pane (takes 100% height & remaining/full width) */}
        <div className={`relative h-full min-w-0 flex-1 [container-type:inline-size] ${
          layoutMode === 'grid' && dimension !== 'walk' ? 'grid grid-rows-[minmax(0,1fr)_auto]' : ''
        }`}>
          {dimension === '2d' ? (
            webgl2DFailed ? (
              <CodeAtlas2DCanvas
                graph={drawing}
                reposByFullName={reposByFullName}
                metric={metric}
                selectedKey={selectedKey}
                languageFilter={languageFilter}
                depthFilter={history.heat ? null : depthFilter}
                clustersOnlyFilter={clustersOnlyFilter}
                searchQuery={searchQuery}
                showLabels={showLabels}
                focusRequest={focusRequest}
                fitSignal={fitSignal}
                unpinSignal={unpinSignal}
                isFullscreen={isFullscreen}
                layoutMode={layoutMode}
                gravityEnabled={gravityEnabled}
                xrayActive={xrayMode}
                onUserInteract={stopTour}
                onToggleFullscreen={toggleFullscreen}
                onPinnedCountChange={setPinnedCount}
                onNodeClick={handleNodeClick}
                onFileDoubleClick={handleFileDoubleClick}
              />
            ) : (
              <Suspense
                fallback={
                  <CodeAtlas2DCanvas
                    graph={drawing}
                    reposByFullName={reposByFullName}
                    metric={metric}
                    selectedKey={selectedKey}
                    languageFilter={languageFilter}
                    depthFilter={history.heat ? null : depthFilter}
                    clustersOnlyFilter={clustersOnlyFilter}
                    searchQuery={searchQuery}
                    showLabels={showLabels}
                    focusRequest={focusRequest}
                    fitSignal={fitSignal}
                    unpinSignal={unpinSignal}
                    isFullscreen={isFullscreen}
                    layoutMode={layoutMode}
                    gravityEnabled={gravityEnabled}
                    xrayActive={xrayMode}
                    onUserInteract={stopTour}
                    onToggleFullscreen={toggleFullscreen}
                    onPinnedCountChange={setPinnedCount}
                    onNodeClick={handleNodeClick}
                    onFileDoubleClick={handleFileDoubleClick}
                  />
                }
              >
                <CodeAtlas2DWebGLCanvas
                  graph={drawing}
                  reposByFullName={reposByFullName}
                  metric={metric}
                  selectedKey={selectedKey}
                  languageFilter={languageFilter}
                  depthFilter={history.heat ? null : depthFilter}
                  clustersOnlyFilter={clustersOnlyFilter}
                  searchQuery={searchQuery}
                  showLabels={showLabels}
                  focusRequest={focusRequest}
                  fitSignal={fitSignal}
                  unpinSignal={unpinSignal}
                  isFullscreen={isFullscreen}
                  layoutMode={layoutMode}
                  gravityEnabled={gravityEnabled}
                  xrayActive={xrayMode}
                  onUserInteract={stopTour}
                  onToggleFullscreen={toggleFullscreen}
                  onPinnedCountChange={setPinnedCount}
                  onNodeClick={handleNodeClick}
                  onFileDoubleClick={handleFileDoubleClick}
                  onFallbackToCanvas={() => setWebgl2DFailed(true)}
                />
              </Suspense>
            )
          ) : dimension === 'walk' ? (
            <Suspense
              fallback={
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#08080e] text-xs text-indigo-300">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span>{tr('Cargando galería 3D en primera persona…')}</span>
                </div>
              }
            >
              <CodeAtlasWalkCanvas
                visibleRepos={visibleRepos}
                reposByFullName={reposByFullName}
                location={walkLocation}
                metric={metric}
                languageFilter={languageFilter}
                searchQuery={searchQuery}
                heat={history.heat}
                heatActive={history.lens === 'heat'}
                heatLoading={Boolean(history.progress)}
                onToggleHeat={() => history.open(history.lens === 'heat' ? 'size' : 'heat')}
                tourTriggerSignal={walkTourTrigger}
                isFullscreen={isFullscreen}
                inspectorOpen={inspectorOpen}
                onNavigateLocation={handleNavigateWalkLocation}
                onSelectFile={(repoFullName, file) =>
                  setSelectedKey(makeNodeKey(repoFullName, 'file', file.path))
                }
                onOpenFile={handleOpenFileCode}
                resumeFpsRef={walkResumeFpsRef}
                onToggleInspector={() => setInspectorOpen((v) => !v)}
                onEnterFpsFullscreen={enterWalkFpsFullscreen}
                onToggleFullscreen={toggleFullscreen}
                onFallbackTo2D={() => setDimension('2d')}
              />
            </Suspense>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#08080e] text-xs text-indigo-300">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span>{tr('Cargando motor 3D WebGL (Three.js)…')}</span>
                </div>
              }
            >
              <CodeAtlas3DCanvas
                graph={drawing}
                reposByFullName={reposByFullName}
                metric={metric}
                selectedKey={selectedKey}
                languageFilter={languageFilter}
                depthFilter={history.heat ? null : depthFilter}
                clustersOnlyFilter={clustersOnlyFilter}
                searchQuery={searchQuery}
                showLabels={showLabels}
                autoRotate={autoRotate3D}
                focusRequest={focusRequest}
                fitSignal={fitSignal}
                unpinSignal={unpinSignal}
                isFullscreen={isFullscreen}
                layoutMode={layoutMode}
                gravityEnabled={gravityEnabled}
                xrayActive={xrayMode}
                onUserInteract={stopTour}
                onToggleFullscreen={toggleFullscreen}
                onPinnedCountChange={setPinnedCount}
                onNodeClick={handleNodeClick}
                onFileDoubleClick={handleFileDoubleClick}
                onFallbackTo2D={() => setDimension('2d')}
              />
            </Suspense>
          )}

          <AtlasLegend studio={studio} />
        </div>
        <AtlasInspectorDock studio={studio} />
      </div>

      {codeViewerTarget && (
        <AtlasCodeModal
          repo={codeViewerTarget.repo}
          file={codeViewerTarget.file}
          closeOnKeyE={dimension === 'walk'}
          onClose={handleCloseCodeViewer}
        />
      )}
    </div>
  );
}
