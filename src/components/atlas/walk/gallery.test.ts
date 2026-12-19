import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDemoAtlasFamily } from '../../../data/demoAtlasData';
import CodeAtlasWalkCanvas from '../CodeAtlasWalkCanvas';
import type { WalkStateResult } from './useWalkState';
import type { WalkNavigationResult } from './useWalkNavigation';
import { bindWalkInput } from './walkInput';
import { startWalkAnimation } from './walkAnimation';

afterEach(() => vi.unstubAllGlobals());

describe('Walk gallery', () => {
  it('renders a lobby door for each demo repository offline', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const repos = buildDemoAtlasFamily();
    const html = renderToStaticMarkup(
      createElement(CodeAtlasWalkCanvas, {
        visibleRepos: repos,
        reposByFullName: new Map(repos.map(repo => [repo.fullName, repo])),
        location: { kind: 'lobby' },
        metric: 'lines',
        languageFilter: null,
        searchQuery: '',
        isFullscreen: false,
        inspectorOpen: false,
        onNavigateLocation: vi.fn(),
        onOpenFile: vi.fn(),
        onToggleInspector: vi.fn(),
        onEnterFpsFullscreen: vi.fn(),
        onToggleFullscreen: vi.fn(),
        onFallbackTo2D: vi.fn(),
      })
    );
    expect(html).toContain('Lobby');
    expect(html).toContain('0 obj · 5 doors');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores hidden keyboard input and removes window, document and canvas listeners', () => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', new EventTarget());
    const canvas = new EventTarget();
    const toggleLightMode = vi.fn();
    const setPointerLocked = vi.fn();
    const setWebglError = vi.fn();
    const panelVisibleRef = { current: false };
    const state = {
      panelVisibleRef, overlaysOpenRef: { current: false },
      toggleLightMode, setPointerLocked, setWebglError,
    } as unknown as WalkStateResult;
    const unbind = bindWalkInput(state, {} as WalkNavigationResult,
      { domElement: canvas } as WebGLRenderer, () => null);
    const pressL = () => window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyL' }));
    const events = () => {
      pressL();
      document.dispatchEvent(new Event('pointerlockchange'));
      canvas.dispatchEvent(new Event('webglcontextlost'));
    };
    pressL();
    expect(toggleLightMode).not.toHaveBeenCalled();
    panelVisibleRef.current = true;
    events();
    unbind();
    events();
    for (const handler of [toggleLightMode, setPointerLocked, setWebglError]) {
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('skips rendering when hidden and cancels the last scheduled frame on teardown', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    const cancel = vi.fn();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const render = vi.fn();
    const stop = startWalkAnimation(
      { panelVisibleRef: { current: false } } as WalkStateResult,
      {} as WalkNavigationResult, { render } as unknown as WebGLRenderer,
      new Scene(), new PerspectiveCamera(), () => null,
    );
    frames[0](performance.now());
    expect(render).not.toHaveBeenCalled();
    stop();
    expect(frames).toHaveLength(2);
    expect(cancel).toHaveBeenCalledWith(2);
  });
});
