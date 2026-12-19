import { tr } from '../../../i18n';
import { X } from 'lucide-react';
import { makeNodeKey } from '../../../utils/codeAtlas';
import { HeatRanking } from '../AtlasHistoryBar';
import { AtlasInspectorPanel } from '../AtlasInspectorPanel';
import type { AtlasStudio } from './useAtlasStudio';

export function AtlasInspectorDock({ studio }: { studio: AtlasStudio }) {
  const {
    onOpenRadiography, expandedKeys, setExpandedClusterKeys, setRevisionTick, languageFilter,
    setLanguageFilter, setClustersOnlyFilter, setFocusRequest, inspectorOpen, setInspectorOpen,
    walkImmersive,
  } = studio.state;
  const {
    loaderRef, history, metric, visibleRepos, reposByFullName, graph, selectedNode,
  } = studio.model;
  const { hydrateSubtreeOnDemand } = studio.loading;
  const {
    handleSelectAndFocus, handleExpandBranchOneLevel, handleExpandBranchAll,
    handleCollapseBranch,
  } = studio.navigation;
  const { handleExcludeFolder, handleRestoreExcludedFolder } = studio.actions;
  const { portfolioMerged } = studio.legend;
  const { handleOpenFileCode } = studio.commands;

  return (
    <>
      {/* Collapsible Right Docked Inspector Rail (scrollable flush within viewport height) */}
      {inspectorOpen && (
        <aside
          aria-label={tr('Inspector de repositorios y carpetas')}
          className="absolute inset-y-0 right-0 z-30 flex w-[min(350px,92vw)] shrink-0 flex-col border-l border-zinc-800/90 bg-[#0f0f15]/98 shadow-2xl backdrop-blur-md lg:static lg:z-auto lg:w-[330px] lg:shadow-none xl:w-[360px]"
        >
          <div
            className={`flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-3.5 py-2 ${
              walkImmersive ? '' : 'lg:hidden'
            }`}
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-200">
              Inspector
              {walkImmersive && (
                <kbd className="rounded border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-normal text-zinc-400">
                  I
                </kbd>
              )}
            </span>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              aria-label={tr('Ocultar inspector')}
              title={tr('Ocultar inspector (tecla I)')}
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {history.heat && <HeatRanking repos={visibleRepos} heat={history.heat} focus={(repo, path) => {
              const folder = repo.files.get(path)?.dir ?? '';
              const cluster = makeNodeKey(repo.fullName, 'cluster', folder);
              setExpandedClusterKeys((prev) => new Set(prev).add(cluster));
              handleSelectAndFocus(makeNodeKey(repo.fullName, 'file', path), repo.fullName, 'file', path);
              if (window.innerWidth < 1024) setInspectorOpen(false);
            }} />}
            <AtlasInspectorPanel
              visibleRepos={visibleRepos}
              portfolioMerged={portfolioMerged}
              selectedNode={selectedNode ?? graph.nodes[0] ?? null}
              reposByFullName={reposByFullName}
              expandedKeys={expandedKeys}
              metric={metric}
              languageFilter={languageFilter}
              onSelectLanguageFilter={(lang) => {
                if (lang) setClustersOnlyFilter(false);
                setLanguageFilter(lang);
              }}
              onExpandBranchOneLevel={handleExpandBranchOneLevel}
              onExpandBranchAll={handleExpandBranchAll}
              onCollapseBranch={handleCollapseBranch}
              onSelectAndFocus={handleSelectAndFocus}
              onFocusCurrent={(key) =>
                setFocusRequest((prev) => ({ key, seq: (prev?.seq ?? 0) + 1 }))
              }
              onCountFolderNow={(repoFullName, dirPath) => {
                const model = reposByFullName.get(repoFullName.toLowerCase());
                if (model && model.snapshotAt == null) {
                  loaderRef.current?.setPaused(false);
                  loaderRef.current?.enqueue(model, dirPath, true);
                  setRevisionTick((n) => n + 1);
                }
              }}
              onOpenRadiography={onOpenRadiography}
              onHydrateSubtree={(repoFullName, dirPath) => {
                void hydrateSubtreeOnDemand(repoFullName, dirPath);
              }}
              onExcludeFolder={handleExcludeFolder}
              onRestoreExcludedFolder={handleRestoreExcludedFolder}
              onOpenFileCode={handleOpenFileCode}
            />
          </div>
        </aside>
      )}
    </>
  );
}
