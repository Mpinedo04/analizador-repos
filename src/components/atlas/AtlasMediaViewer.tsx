import { tr } from '../../i18n';
import { AlertTriangle, Box, Compass, Grid3X3, Loader2, RotateCcw, RotateCw, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import {
  buildDemoSculptureGroup,
  createDemoHdriEquirectTexture,
  disposeThreeSubtree,
  normalizeGltfToExtent,
} from './walkThreeMedia';
import { formatExactInt } from '../../utils/codeAtlas';

interface AtlasMediaViewerProps {
  kind: 'gltf' | 'hdr';
  url: string;
  fallbackUrl?: string;
  isDemo: boolean;
  fileName: string;
  accentColor: string;
}

export default function AtlasMediaViewer({
  kind,
  url,
  fallbackUrl,
  isDemo,
  fileName,
  accentColor,
}: AtlasMediaViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const modelRootRef = useRef<THREE.Object3D | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const envBgRef = useRef<THREE.Texture | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [hdrViewMode, setHdrViewMode] = useState<'dome' | 'spheres'>('dome');
  const [exposure, setExposure] = useState(1.15);
  const [stats, setStats] = useState<{ meshes: number; triangles: number } | null>(null);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) {
      renderer.toneMappingExposure = exposure;
    }
  }, [exposure]);

  useEffect(() => {
    const root = modelRootRef.current;
    if (!root || kind !== 'gltf') return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if ('wireframe' in m) {
          (m as THREE.MeshStandardMaterial).wireframe = wireframe;
        }
      }
    });
  }, [wireframe, kind]);

  useEffect(() => {
    const scene = sceneRef.current;
    const envBg = envBgRef.current;
    if (!scene || kind !== 'hdr') return;
    scene.background = hdrViewMode === 'dome' && envBg ? envBg : new THREE.Color('#090a12');
  }, [hdrViewMode, kind]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    setLoading(true);
    setError(null);
    setStats(null);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setLoading(false);
      setError(tr('Tu navegador no pudo inicializar WebGL para este visor 3D.'));
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 640, container.clientHeight || 420);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090a12');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      kind === 'hdr' ? 58 : 44,
      (container.clientWidth || 640) / Math.max(1, container.clientHeight || 420),
      0.05,
      100
    );
    camera.position.set(0, kind === 'hdr' ? 0.35 : 1.05, kind === 'hdr' ? 3.2 : 3.35);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.8;
    controls.maxDistance = 12;
    controls.autoRotate = autoRotateRef.current;
    controls.autoRotateSpeed = kind === 'hdr' ? 0.65 : 1.35;
    controlsRef.current = controls;

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);
    modelRootRef.current = contentGroup;

    let pmrem: THREE.PMREMGenerator | null = null;
    let extraEnvTex: THREE.Texture | null = null;
    let rawHdrTex: THREE.Texture | null = null;

    if (kind === 'gltf') {
      // Crisp 3-point studio lighting + glowing floor pedestal ring
      scene.add(new THREE.HemisphereLight('#f8fafc', '#181828', 1.35));
      const key = new THREE.DirectionalLight('#ffffff', 1.9);
      key.position.set(4, 6, 5);
      const fill = new THREE.DirectionalLight('#93c5fd', 0.9);
      fill.position.set(-5, 2, -3);
      const rim = new THREE.DirectionalLight(accentColor, 0.85);
      rim.position.set(0, 3, -5);
      scene.add(key, fill, rim);

      const grid = new THREE.GridHelper(6, 16, '#3f3f52', '#1e1e2c');
      grid.position.y = -0.95;
      scene.add(grid);

      const loadGltf = (targetUrl: string, allowFallback: boolean) => {
        const loader = new GLTFLoader();
        loader.setCrossOrigin('anonymous');
        loader.load(
          targetUrl,
          (gltf) => {
            if (disposed) {
              disposeThreeSubtree(gltf.scene);
              return;
            }
            const { group, meshCount, triangleCount } = normalizeGltfToExtent(gltf.scene, 1.85);
            contentGroup.add(group);
            setStats({ meshes: meshCount, triangles: triangleCount });
            setLoading(false);
          },
          undefined,
          () => {
            if (disposed) return;
            if (allowFallback && fallbackUrl) {
              loadGltf(fallbackUrl, false);
              return;
            }
            setLoading(false);
            setError(
              tr('No se pudo decodificar el modelo 3D (puede requerir texturas externas, compresión Draco o ser un puntero Git LFS privado).')
            );
          }
        );
      };

      if (isDemo) {
        const demo = buildDemoSculptureGroup(accentColor, 1.85);
        contentGroup.add(demo.group);
        setStats({ meshes: demo.meshCount, triangles: demo.triangleCount });
        setLoading(false);
      } else {
        loadGltf(url, true);
      }
    } else {
      // HDRI 360° dome + mirror-chrome & matte reference spheres
      pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();

      const chromeSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 48, 36),
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          metalness: 1.0,
          roughness: 0.03,
        })
      );
      chromeSphere.position.set(-0.76, 0, 0);

      const matteSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 48, 36),
        new THREE.MeshStandardMaterial({
          color: '#e5e7eb',
          metalness: 0.08,
          roughness: 0.45,
        })
      );
      matteSphere.position.set(0.76, 0, 0);
      contentGroup.add(chromeSphere, matteSphere);

      const applyHdrTexture = (tex: THREE.Texture) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        tex.mapping = THREE.EquirectangularReflectionMapping;
        rawHdrTex = tex;
        const envRT = pmrem!.fromEquirectangular(tex);
        extraEnvTex = envRT.texture;
        scene.environment = envRT.texture;
        envBgRef.current = tex;
        scene.background = hdrViewMode === 'dome' ? tex : new THREE.Color('#090a12');
        setLoading(false);
      };

      const loadHdr = (targetUrl: string, allowFallback: boolean) => {
        const loader = new HDRLoader();
        loader.setCrossOrigin('anonymous');
        loader.load(
          targetUrl,
          (tex) => applyHdrTexture(tex),
          undefined,
          () => {
            if (disposed) return;
            if (allowFallback && fallbackUrl) {
              loadHdr(fallbackUrl, false);
              return;
            }
            setLoading(false);
            setError(
              tr('No se pudo decodificar el archivo HDRI (puede ser un puntero Git LFS privado o un formato no RGBE).')
            );
          }
        );
      };

      if (isDemo) {
        applyHdrTexture(createDemoHdriEquirectTexture());
      } else {
        loadHdr(url, true);
      }
    }

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 420;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.autoRotate = autoRotateRef.current;
      controls.update();
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeThreeSubtree(scene);
      rawHdrTex?.dispose();
      extraEnvTex?.dispose();
      pmrem?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      controlsRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      modelRootRef.current = null;
      sceneRef.current = null;
      envBgRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, url, fallbackUrl, isDemo, accentColor]);

  const handleResetCamera = () => {
    if (!cameraRef.current || !controlsRef.current) return;
    cameraRef.current.position.set(0, kind === 'hdr' ? 0.35 : 1.05, kind === 'hdr' ? 3.2 : 3.35);
    controlsRef.current.target.set(0, 0, 0);
    controlsRef.current.update();
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#090a12]">
      {/* Studio Controls Sub-bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-[#0f0f17] px-4 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {kind === 'hdr' ? (
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setHdrViewMode('dome')}
                aria-pressed={hdrViewMode === 'dome'}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  hdrViewMode === 'dome'
                    ? 'bg-orange-500/25 text-orange-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                {tr('Cúpula 360°')}
              </button>
              <button
                type="button"
                onClick={() => setHdrViewMode('spheres')}
                aria-pressed={hdrViewMode === 'spheres'}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  hdrViewMode === 'spheres'
                    ? 'bg-orange-500/25 text-orange-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                {tr('Esferas cromadas')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setWireframe((w) => !w)}
              aria-pressed={wireframe}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                wireframe
                  ? 'border-pink-400/50 bg-pink-500/20 text-pink-100'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              {tr('Malla')}
            </button>
          )}

          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            aria-pressed={autoRotate}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
              autoRotate
                ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-100'
                : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white'
            }`}
          >
            <RotateCw className="h-3.5 w-3.5" />
            {tr('Auto-rotar')}
          </button>

          <button
            type="button"
            onClick={handleResetCamera}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {tr('Encuadrar')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-zinc-400">
          {kind === 'hdr' && (
            <label className="inline-flex items-center gap-2">
              <span className="text-zinc-300">{tr('Exposición')} {exposure.toFixed(2)}×</span>
              <input
                type="range"
                min="0.4"
                max="2.5"
                step="0.05"
                value={exposure}
                onChange={(e) => setExposure(Number(e.target.value))}
                className="w-24 accent-orange-400"
              />
            </label>
          )}
          {stats && (
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <Box className="h-3 w-3 text-pink-400" />
              {formatExactInt(stats.meshes)} {tr('mallas ·')} {formatExactInt(stats.triangles)} {tr('triángulos')}
            </span>
          )}
          <span className="hidden sm:inline text-zinc-500">{tr('Arrastra para rotar · Rueda para zoom')}</span>
        </div>
      </div>

      {/* Live 3D WebGL Canvas */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          className="h-full w-full"
          aria-label={kind === 'hdr' ? tr('Entorno HDRI 360° {0}', fileName) : tr('Modelo 3D {0}', fileName)}
        />

        {loading && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#090a12]/80 text-xs text-zinc-300 backdrop-blur-sm">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <span>
              {kind === 'hdr'
                ? tr('Cargando mapa HDRI 360° ({0})…', fileName)
                : tr('Cargando modelo 3D ({0})…', fileName)}
            </span>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#090a12]/90 p-6">
            <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-zinc-800 bg-[#101019] p-6 text-center">
              <AlertTriangle className="h-7 w-7 text-amber-400" />
              <p className="text-xs text-zinc-300">{error}</p>
            </div>
          </div>
        )}

        {isDemo && !loading && !error && (
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-indigo-500/35 bg-[#0c0c15]/88 px-2.5 py-1 text-[10px] text-indigo-200 backdrop-blur-sm">
            {kind === 'hdr'
              ? tr('Demo offline: cúpula HDRI de estudio procedural · En repos reales carga el archivo .hdr original')
              : tr('Demo offline: escultura 3D PBR procedural · En repos reales carga el modelo .glb/.gltf original')}
          </div>
        )}
      </div>
    </div>
  );
}
