import { tr, locale } from '../i18n';
import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasLanguageAccum,
  AtlasLanguageStat,
  AtlasLineCountResult,
  AtlasRepoModel,
  AtlasSizeMetric,
  CachedGitTree,
  GitTreeApiEntry,
} from '../types/github';

/** Maximum concurrent API requests for blob line counting (matching userscript) */
export const MAX_CONCURRENT_BLOBS = 6;

/** Files larger than 1 MiB are skipped for line counting (matching userscript) */
export const MAX_TEXT_BYTES = 1024 * 1024;

/** Binary extensions skipped from text line counting (still classified semantically by type!) */
export const BINARY_EXT = new Set(
  (
    'png jpg jpeg jfif gif webp avif bmp ico icns tif tiff psd ai heic heif jxl raw cr2 nef dng ' +
    'hdr exr dds ktx ktx2 tga pvr astc basis ' +
    'glb fbx blend blend1 3ds max mb c4d skp usdz usdc abc vrm b3d lwo 3dm ztl zpr spp sbsar drc dwg ' +
    'uasset umap ubulk uexp uptnl pak ucas utoc upk udk umod ' +
    'unitypackage unity3d assetbundle cubemap ' +
    'pck ' +
    'mp3 wav ogg flac m4a aac aiff opus wma mid midi ' +
    'mp4 mov avi mkv webm flv wmv m4v ' +
    'woff woff2 ttf otf eot ' +
    'zip gz tgz bz2 xz 7z rar tar jar war apk ipa dmg iso ' +
    'pdf doc docx xls xlsx ppt pptx odt rtf epub ' +
    'exe dll so dylib bin o a lib class pyc wasm parquet olean ilean ' +
    'sqlite db lockb'
  ).split(' ')
);

/** Raster image extensions renderable directly in an HTML <img> element */
export const RASTER_IMAGE_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'jfif',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
]);

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

export const GLTF_MODEL_EXT = new Set(['glb', 'gltf']);
export const HDRI_EXT = new Set(['hdr']);
export const PLAYABLE_AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'flac']);
export const PLAYABLE_VIDEO_EXT = new Set(['mp4', 'webm', 'mov', 'm4v']);

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  hdr: 'image/vnd.radiance',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/opus',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
};

export function getFileExtension(path: string): string {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1) : '';
}

export function isRasterImagePath(path: string): boolean {
  return RASTER_IMAGE_EXT.has(getFileExtension(path));
}

export function isSvgPath(path: string): boolean {
  return getFileExtension(path) === 'svg';
}

export function isPreviewableImagePath(path: string): boolean {
  const ext = getFileExtension(path);
  return ext === 'svg' || RASTER_IMAGE_EXT.has(ext);
}

export function isGltfModelPath(path: string): boolean {
  return GLTF_MODEL_EXT.has(getFileExtension(path));
}

export function isHdriPath(path: string): boolean {
  return HDRI_EXT.has(getFileExtension(path));
}

export function isPlayableAudioPath(path: string): boolean {
  return PLAYABLE_AUDIO_EXT.has(getFileExtension(path));
}

export function isPlayableVideoPath(path: string): boolean {
  return PLAYABLE_VIDEO_EXT.has(getFileExtension(path));
}

export function getImageMimeType(path: string): string {
  return IMAGE_MIME_BY_EXT[getFileExtension(path)] ?? 'application/octet-stream';
}

export function getMediaMimeType(path: string): string {
  const ext = getFileExtension(path);
  return MEDIA_MIME_BY_EXT[ext] ?? IMAGE_MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** Distinct semantic palette for folder/repo spheres by depth level */
export const DEPTH_LEVEL_PALETTE = [
  { depth: 0, get label() { return tr('Nivel 0 · Repo'); }, short: 'Repo', color: '#818cf8', glow: '#6366f1' },
  { depth: 1, get label() { return tr('Nivel 1 · Carpeta raíz'); }, get short() { return tr('N1'); }, color: '#38bdf8', glow: '#0ea5e9' },
  { depth: 2, get label() { return tr('Nivel 2 · Subcarpeta'); }, get short() { return tr('N2'); }, color: '#10b981', glow: '#059669' },
  { depth: 3, get label() { return tr('Nivel 3'); }, get short() { return tr('N3'); }, color: '#f59e0b', glow: '#d97706' },
  { depth: 4, get label() { return tr('Nivel 4'); }, get short() { return tr('N4'); }, color: '#f43f5e', glow: '#e11d48' },
  { depth: 5, get label() { return tr('Nivel 5'); }, get short() { return tr('N5'); }, color: '#c084fc', glow: '#9333ea' },
  { depth: 6, get label() { return tr('Nivel 6+'); }, get short() { return tr('N6+'); }, color: '#2dd4bf', glow: '#0d9488' },
] as const;

export function getDepthPalette(depth: number) {
  const safe = Math.max(0, Math.floor(depth));
  return DEPTH_LEVEL_PALETTE[Math.min(safe, DEPTH_LEVEL_PALETTE.length - 1)];
}

export interface LanguageDefinition {
  name: string;
  color: string;
}

const LANG_BY_EXT: Record<string, LanguageDefinition> = {
  ts: { name: 'TypeScript', color: '#3178c6' },
  tsx: { name: 'TypeScript', color: '#3178c6' },
  mts: { name: 'TypeScript', color: '#3178c6' },
  cts: { name: 'TypeScript', color: '#3178c6' },
  js: { name: 'JavaScript', color: '#f1e05a' },
  jsx: { name: 'JavaScript', color: '#f1e05a' },
  mjs: { name: 'JavaScript', color: '#f1e05a' },
  cjs: { name: 'JavaScript', color: '#f1e05a' },
  py: { name: 'Python', color: '#3572a5' },
  pyi: { name: 'Python', color: '#3572a5' },
  rs: { name: 'Rust', color: '#dea584' },
  cpp: { name: 'C++', color: '#f34b7d' },
  cc: { name: 'C++', color: '#f34b7d' },
  cxx: { name: 'C++', color: '#f34b7d' },
  hpp: { name: 'C++', color: '#f34b7d' },
  hh: { name: 'C++', color: '#f34b7d' },
  inl: { name: 'C++', color: '#f34b7d' },
  ipp: { name: 'C++', color: '#f34b7d' },
  ixx: { name: 'C++', color: '#f34b7d' },
  cu: { name: 'CUDA', color: '#76b900' },
  cuh: { name: 'CUDA', color: '#76b900' },
  c: { name: 'C', color: '#78909c' },
  h: { name: 'C / C++', color: '#78909c' },
  go: { name: 'Go', color: '#00add8' },
  java: { name: 'Java', color: '#b07219' },
  kt: { name: 'Kotlin', color: '#a97bff' },
  kts: { name: 'Kotlin', color: '#a97bff' },
  cs: { name: 'C#', color: '#178600' },
  swift: { name: 'Swift', color: '#f05138' },
  m: { name: 'Objective-C', color: '#438eff' },
  mm: { name: 'Objective-C++', color: '#6866fb' },
  php: { name: 'PHP', color: '#4f5d95' },
  rb: { name: 'Ruby', color: '#cc342d' },
  dart: { name: 'Dart', color: '#00b4ab' },
  zig: { name: 'Zig', color: '#ec915c' },
  lua: { name: 'Lua', color: '#00a2ff' },
  hs: { name: 'Haskell', color: '#5e5086' },
  lean: { name: 'Lean', color: '#5c7cfa' },
  hlean: { name: 'Lean', color: '#5c7cfa' },
  olean: { name: 'Lean', color: '#5c7cfa' },
  ilean: { name: 'Lean', color: '#5c7cfa' },
  ex: { name: 'Elixir', color: '#6e4a7e' },
  exs: { name: 'Elixir', color: '#6e4a7e' },
  scala: { name: 'Scala', color: '#c22d40' },
  r: { name: 'R', color: '#198ce7' },
  vue: { name: 'Vue', color: '#41b883' },
  svelte: { name: 'Svelte', color: '#ff3e00' },
  astro: { name: 'Astro', color: '#ff5a03' },
  html: { name: 'HTML', color: '#e34c26' },
  htm: { name: 'HTML', color: '#e34c26' },
  svg: { name: 'SVG', color: '#ffb13b' },
  css: { name: 'CSS', color: '#a855f7' },
  scss: { name: 'SCSS', color: '#c6538c' },
  sass: { name: 'SCSS', color: '#c6538c' },
  less: { name: 'CSS', color: '#a855f7' },
  glsl: { name: 'GLSL / Shader', color: '#5686a5' },
  wgsl: { name: 'WGSL / Shader', color: '#22d3ee' },
  vert: { name: 'GLSL / Shader', color: '#5686a5' },
  frag: { name: 'GLSL / Shader', color: '#5686a5' },
  geom: { name: 'GLSL / Shader', color: '#5686a5' },
  tesc: { name: 'GLSL / Shader', color: '#5686a5' },
  tese: { name: 'GLSL / Shader', color: '#5686a5' },
  comp: { name: 'GLSL / Shader', color: '#5686a5' },
  hlsl: { name: 'HLSL / Shader', color: '#5686a5' },
  fx: { name: 'HLSL / Shader', color: '#5686a5' },
  fxh: { name: 'HLSL / Shader', color: '#5686a5' },
  metal: { name: 'Metal / Shader', color: '#8f9ba8' },
  slang: { name: 'Shader', color: '#5686a5' },
  // Unreal Engine (projects, plugins, shaders & binary cooked/content assets)
  uproject: { name: 'Unreal Engine', color: '#3b82f6' },
  uplugin: { name: 'Unreal Engine', color: '#3b82f6' },
  upluginmanifest: { name: 'Unreal Engine', color: '#3b82f6' },
  uhtmanifest: { name: 'Unreal Engine', color: '#3b82f6' },
  usf: { name: 'Unreal Engine', color: '#3b82f6' },
  ush: { name: 'Unreal Engine', color: '#3b82f6' },
  uasset: { name: 'Unreal Engine', color: '#3b82f6' },
  umap: { name: 'Unreal Engine', color: '#3b82f6' },
  ubulk: { name: 'Unreal Engine', color: '#3b82f6' },
  uexp: { name: 'Unreal Engine', color: '#3b82f6' },
  uptnl: { name: 'Unreal Engine', color: '#3b82f6' },
  pak: { name: 'Unreal Engine', color: '#3b82f6' },
  ucas: { name: 'Unreal Engine', color: '#3b82f6' },
  utoc: { name: 'Unreal Engine', color: '#3b82f6' },
  upk: { name: 'Unreal Engine', color: '#3b82f6' },
  udk: { name: 'Unreal Engine', color: '#3b82f6' },
  umod: { name: 'Unreal Engine', color: '#3b82f6' },
  // Unity (scenes, prefabs, materials, shaders, assets & packages)
  unity: { name: 'Unity', color: '#cbd5e1' },
  prefab: { name: 'Unity', color: '#cbd5e1' },
  mat: { name: 'Unity', color: '#cbd5e1' },
  asset: { name: 'Unity', color: '#cbd5e1' },
  meta: { name: 'Unity', color: '#cbd5e1' },
  anim: { name: 'Unity', color: '#cbd5e1' },
  controller: { name: 'Unity', color: '#cbd5e1' },
  overridecontroller: { name: 'Unity', color: '#cbd5e1' },
  mask: { name: 'Unity', color: '#cbd5e1' },
  physicmaterial: { name: 'Unity', color: '#cbd5e1' },
  physicsmaterial2d: { name: 'Unity', color: '#cbd5e1' },
  rendertexture: { name: 'Unity', color: '#cbd5e1' },
  guiskin: { name: 'Unity', color: '#cbd5e1' },
  fontsettings: { name: 'Unity', color: '#cbd5e1' },
  lighting: { name: 'Unity', color: '#cbd5e1' },
  mixer: { name: 'Unity', color: '#cbd5e1' },
  playable: { name: 'Unity', color: '#cbd5e1' },
  signal: { name: 'Unity', color: '#cbd5e1' },
  terrainlayer: { name: 'Unity', color: '#cbd5e1' },
  spriteatlas: { name: 'Unity', color: '#cbd5e1' },
  spriteatlasv2: { name: 'Unity', color: '#cbd5e1' },
  brush: { name: 'Unity', color: '#cbd5e1' },
  shadergraph: { name: 'Unity', color: '#cbd5e1' },
  shadersubgraph: { name: 'Unity', color: '#cbd5e1' },
  vfx: { name: 'Unity', color: '#cbd5e1' },
  vfxoperator: { name: 'Unity', color: '#cbd5e1' },
  vfxblock: { name: 'Unity', color: '#cbd5e1' },
  asmdef: { name: 'Unity', color: '#cbd5e1' },
  asmref: { name: 'Unity', color: '#cbd5e1' },
  shader: { name: 'Unity', color: '#cbd5e1' },
  cginc: { name: 'Unity', color: '#cbd5e1' },
  cg: { name: 'Unity', color: '#cbd5e1' },
  compute: { name: 'Unity', color: '#cbd5e1' },
  hlslinc: { name: 'Unity', color: '#cbd5e1' },
  uxml: { name: 'Unity', color: '#cbd5e1' },
  uss: { name: 'Unity', color: '#cbd5e1' },
  unitypackage: { name: 'Unity', color: '#cbd5e1' },
  unity3d: { name: 'Unity', color: '#cbd5e1' },
  assetbundle: { name: 'Unity', color: '#cbd5e1' },
  cubemap: { name: 'Unity', color: '#cbd5e1' },
  // Godot Engine
  gd: { name: 'Godot', color: '#60a5fa' },
  tscn: { name: 'Godot', color: '#60a5fa' },
  tres: { name: 'Godot', color: '#60a5fa' },
  godot: { name: 'Godot', color: '#60a5fa' },
  gdshader: { name: 'Godot', color: '#60a5fa' },
  gdshaderinc: { name: 'Godot', color: '#60a5fa' },
  gdextension: { name: 'Godot', color: '#60a5fa' },
  escn: { name: 'Godot', color: '#60a5fa' },
  pck: { name: 'Godot', color: '#60a5fa' },
  // 3D Models, Scenes & CAD
  glb: { name: 'Modelos 3D', color: '#f472b6' },
  gltf: { name: 'Modelos 3D', color: '#f472b6' },
  fbx: { name: 'Modelos 3D', color: '#f472b6' },
  obj: { name: 'Modelos 3D', color: '#f472b6' },
  mtl: { name: 'Modelos 3D', color: '#f472b6' },
  blend: { name: 'Modelos 3D', color: '#f472b6' },
  blend1: { name: 'Modelos 3D', color: '#f472b6' },
  stl: { name: 'Modelos 3D', color: '#f472b6' },
  dae: { name: 'Modelos 3D', color: '#f472b6' },
  '3ds': { name: 'Modelos 3D', color: '#f472b6' },
  ply: { name: 'Modelos 3D', color: '#f472b6' },
  usd: { name: 'Modelos 3D', color: '#f472b6' },
  usda: { name: 'Modelos 3D', color: '#f472b6' },
  usdc: { name: 'Modelos 3D', color: '#f472b6' },
  usdz: { name: 'Modelos 3D', color: '#f472b6' },
  abc: { name: 'Modelos 3D', color: '#f472b6' },
  skp: { name: 'Modelos 3D', color: '#f472b6' },
  max: { name: 'Modelos 3D', color: '#f472b6' },
  ma: { name: 'Modelos 3D', color: '#f472b6' },
  mb: { name: 'Modelos 3D', color: '#f472b6' },
  c4d: { name: 'Modelos 3D', color: '#f472b6' },
  vrm: { name: 'Modelos 3D', color: '#f472b6' },
  b3d: { name: 'Modelos 3D', color: '#f472b6' },
  x3d: { name: 'Modelos 3D', color: '#f472b6' },
  x3dv: { name: 'Modelos 3D', color: '#f472b6' },
  wrl: { name: 'Modelos 3D', color: '#f472b6' },
  vrml: { name: 'Modelos 3D', color: '#f472b6' },
  lwo: { name: 'Modelos 3D', color: '#f472b6' },
  '3dm': { name: 'Modelos 3D', color: '#f472b6' },
  ztl: { name: 'Modelos 3D', color: '#f472b6' },
  zpr: { name: 'Modelos 3D', color: '#f472b6' },
  spp: { name: 'Modelos 3D', color: '#f472b6' },
  sbs: { name: 'Modelos 3D', color: '#f472b6' },
  sbsar: { name: 'Modelos 3D', color: '#f472b6' },
  drc: { name: 'Modelos 3D', color: '#f472b6' },
  off: { name: 'Modelos 3D', color: '#f472b6' },
  step: { name: 'Modelos 3D', color: '#f472b6' },
  stp: { name: 'Modelos 3D', color: '#f472b6' },
  iges: { name: 'Modelos 3D', color: '#f472b6' },
  igs: { name: 'Modelos 3D', color: '#f472b6' },
  dxf: { name: 'Modelos 3D', color: '#f472b6' },
  dwg: { name: 'Modelos 3D', color: '#f472b6' },
  scad: { name: 'Modelos 3D', color: '#f472b6' },
  // HDRI, Environment Maps, GPU Textures & Photometric Lighting
  hdr: { name: 'HDRI / Texturas', color: '#fb923c' },
  exr: { name: 'HDRI / Texturas', color: '#fb923c' },
  dds: { name: 'HDRI / Texturas', color: '#fb923c' },
  ktx: { name: 'HDRI / Texturas', color: '#fb923c' },
  ktx2: { name: 'HDRI / Texturas', color: '#fb923c' },
  tga: { name: 'HDRI / Texturas', color: '#fb923c' },
  pvr: { name: 'HDRI / Texturas', color: '#fb923c' },
  astc: { name: 'HDRI / Texturas', color: '#fb923c' },
  basis: { name: 'HDRI / Texturas', color: '#fb923c' },
  ies: { name: 'HDRI / Texturas', color: '#fb923c' },
  cube: { name: 'HDRI / Texturas', color: '#fb923c' },
  '3dl': { name: 'HDRI / Texturas', color: '#fb923c' },
  // Raster Images & Design Sources
  jpg: { name: 'Imágenes', color: '#2dd4bf' },
  jpeg: { name: 'Imágenes', color: '#2dd4bf' },
  jfif: { name: 'Imágenes', color: '#2dd4bf' },
  png: { name: 'Imágenes', color: '#2dd4bf' },
  webp: { name: 'Imágenes', color: '#2dd4bf' },
  gif: { name: 'Imágenes', color: '#2dd4bf' },
  avif: { name: 'Imágenes', color: '#2dd4bf' },
  bmp: { name: 'Imágenes', color: '#2dd4bf' },
  ico: { name: 'Imágenes', color: '#2dd4bf' },
  icns: { name: 'Imágenes', color: '#2dd4bf' },
  tif: { name: 'Imágenes', color: '#2dd4bf' },
  tiff: { name: 'Imágenes', color: '#2dd4bf' },
  heic: { name: 'Imágenes', color: '#2dd4bf' },
  heif: { name: 'Imágenes', color: '#2dd4bf' },
  jxl: { name: 'Imágenes', color: '#2dd4bf' },
  psd: { name: 'Imágenes', color: '#2dd4bf' },
  ai: { name: 'Imágenes', color: '#2dd4bf' },
  raw: { name: 'Imágenes', color: '#2dd4bf' },
  cr2: { name: 'Imágenes', color: '#2dd4bf' },
  nef: { name: 'Imágenes', color: '#2dd4bf' },
  dng: { name: 'Imágenes', color: '#2dd4bf' },
  // Audio, Video, Fonts, Documents, Data & Archives
  mp3: { name: 'Audio', color: '#a78bfa' },
  wav: { name: 'Audio', color: '#a78bfa' },
  ogg: { name: 'Audio', color: '#a78bfa' },
  flac: { name: 'Audio', color: '#a78bfa' },
  m4a: { name: 'Audio', color: '#a78bfa' },
  aac: { name: 'Audio', color: '#a78bfa' },
  aiff: { name: 'Audio', color: '#a78bfa' },
  opus: { name: 'Audio', color: '#a78bfa' },
  wma: { name: 'Audio', color: '#a78bfa' },
  mid: { name: 'Audio', color: '#a78bfa' },
  midi: { name: 'Audio', color: '#a78bfa' },
  mp4: { name: 'Video', color: '#ef4444' },
  mov: { name: 'Video', color: '#ef4444' },
  webm: { name: 'Video', color: '#ef4444' },
  mkv: { name: 'Video', color: '#ef4444' },
  avi: { name: 'Video', color: '#ef4444' },
  flv: { name: 'Video', color: '#ef4444' },
  wmv: { name: 'Video', color: '#ef4444' },
  m4v: { name: 'Video', color: '#ef4444' },
  woff: { name: 'Tipografías', color: '#d97706' },
  woff2: { name: 'Tipografías', color: '#d97706' },
  ttf: { name: 'Tipografías', color: '#d97706' },
  otf: { name: 'Tipografías', color: '#d97706' },
  eot: { name: 'Tipografías', color: '#d97706' },
  pdf: { name: 'PDF / Documentos', color: '#f87171' },
  doc: { name: 'PDF / Documentos', color: '#f87171' },
  docx: { name: 'PDF / Documentos', color: '#f87171' },
  xls: { name: 'PDF / Documentos', color: '#f87171' },
  xlsx: { name: 'PDF / Documentos', color: '#f87171' },
  ppt: { name: 'PDF / Documentos', color: '#f87171' },
  pptx: { name: 'PDF / Documentos', color: '#f87171' },
  odt: { name: 'PDF / Documentos', color: '#f87171' },
  rtf: { name: 'PDF / Documentos', color: '#f87171' },
  epub: { name: 'PDF / Documentos', color: '#f87171' },
  csv: { name: 'CSV / Datos', color: '#84cc16' },
  tsv: { name: 'CSV / Datos', color: '#84cc16' },
  ndjson: { name: 'CSV / Datos', color: '#84cc16' },
  jsonl: { name: 'CSV / Datos', color: '#84cc16' },
  parquet: { name: 'CSV / Datos', color: '#84cc16' },
  zip: { name: 'Comprimidos', color: '#78716c' },
  gz: { name: 'Comprimidos', color: '#78716c' },
  tgz: { name: 'Comprimidos', color: '#78716c' },
  bz2: { name: 'Comprimidos', color: '#78716c' },
  xz: { name: 'Comprimidos', color: '#78716c' },
  '7z': { name: 'Comprimidos', color: '#78716c' },
  rar: { name: 'Comprimidos', color: '#78716c' },
  tar: { name: 'Comprimidos', color: '#78716c' },
  wasm: { name: 'WebAssembly', color: '#654ff0' },
  wat: { name: 'WebAssembly', color: '#654ff0' },
  sql: { name: 'SQL', color: '#e38c00' },
  sqlite: { name: 'SQL', color: '#e38c00' },
  db: { name: 'SQL', color: '#e38c00' },
  graphql: { name: 'GraphQL', color: '#e10098' },
  gql: { name: 'GraphQL', color: '#e10098' },
  proto: { name: 'Protobuf', color: '#64b5f6' },
  sh: { name: 'Shell', color: '#89e051' },
  bash: { name: 'Shell', color: '#89e051' },
  zsh: { name: 'Shell', color: '#89e051' },
  fish: { name: 'Shell', color: '#89e051' },
  bat: { name: 'Shell', color: '#89e051' },
  cmd: { name: 'Shell', color: '#89e051' },
  ps1: { name: 'PowerShell', color: '#0178d4' },
  json: { name: 'JSON', color: '#fbbf24' },
  jsonc: { name: 'JSON', color: '#fbbf24' },
  yaml: { name: 'YAML', color: '#cb171e' },
  yml: { name: 'YAML', color: '#cb171e' },
  toml: { name: 'TOML', color: '#9c4221' },
  xml: { name: 'XML', color: '#0060ac' },
  md: { name: 'Markdown', color: '#38bdf8' },
  mdx: { name: 'Markdown', color: '#38bdf8' },
  txt: { name: 'Texto', color: '#94a3b8' },
  ini: { name: 'Config', color: '#9ca3af' },
  cfg: { name: 'Config', color: '#9ca3af' },
  conf: { name: 'Config', color: '#9ca3af' },
  properties: { name: 'Config', color: '#9ca3af' },
  env: { name: 'Config', color: '#9ca3af' },
  lock: { name: 'Config', color: '#9ca3af' },
  cmake: { name: 'CMake', color: '#da3434' },
  nix: { name: 'Nix', color: '#7e7eff' },
  tf: { name: 'Terraform', color: '#844fba' },
};

const LANG_BY_BASENAME: Record<string, LanguageDefinition> = {
  dockerfile: { name: 'Docker', color: '#384d54' },
  makefile: { name: 'Makefile', color: '#427819' },
  cmakelists: { name: 'CMake', color: '#da3434' },
  'cmakelists.txt': { name: 'CMake', color: '#da3434' },
  gemfile: { name: 'Ruby', color: '#cc342d' },
  rakefile: { name: 'Ruby', color: '#cc342d' },
  justfile: { name: 'Makefile', color: '#427819' },
  'lean-toolchain': { name: 'Lean', color: '#5c7cfa' },
  license: { name: 'Texto', color: '#94a3b8' },
  '.gitignore': { name: 'Config', color: '#9ca3af' },
  '.gitattributes': { name: 'Config', color: '#9ca3af' },
  '.dockerignore': { name: 'Config', color: '#9ca3af' },
  '.editorconfig': { name: 'Config', color: '#9ca3af' },
  '.npmrc': { name: 'Config', color: '#9ca3af' },
  '.prettierrc': { name: 'Config', color: '#9ca3af' },
  '.eslintrc': { name: 'Config', color: '#9ca3af' },
  '.browserslistrc': { name: 'Config', color: '#9ca3af' },
  '.env': { name: 'Config', color: '#9ca3af' },
  '.env.example': { name: 'Config', color: '#9ca3af' },
  '.env.local': { name: 'Config', color: '#9ca3af' },
};

export const BINARY_LANGUAGE: LanguageDefinition = {
  name: 'Binario',
  color: '#52525b',
};

export const SYMLINK_LANGUAGE: LanguageDefinition = {
  name: 'Enlace',
  color: '#71717a',
};

export const OTHER_TEXT_LANGUAGE: LanguageDefinition = {
  name: 'Otro texto',
  color: '#a1a1aa',
};

/**
 * Detects programming language, game-engine asset, 3D model, HDRI, image or media format
 * from a repository path. Known extensions ALWAYS keep their semantic type even when binary
 * or > 1 MiB (so `.jpg`, `.glb`, `.hdr`, `.uasset`, or large `.html` never collapse into "Binario").
 */
export function detectLanguage(
  path: string,
  options: { isBinary?: boolean; isSymlink?: boolean } = {}
): LanguageDefinition {
  if (options.isSymlink) return SYMLINK_LANGUAGE;

  const base = (path.split('/').pop() ?? '').toLowerCase();
  if (LANG_BY_BASENAME[base]) return LANG_BY_BASENAME[base];
  if (base.startsWith('dockerfile.')) return LANG_BY_BASENAME.dockerfile;
  if (base.startsWith('.env.')) return { name: 'Config', color: '#9ca3af' };

  const dot = base.lastIndexOf('.');
  if (dot > 0) {
    const ext = base.slice(dot + 1);
    if (LANG_BY_EXT[ext]) return LANG_BY_EXT[ext];
    if (BINARY_EXT.has(ext)) return BINARY_LANGUAGE;
  }
  if (options.isBinary) return BINARY_LANGUAGE;
  return OTHER_TEXT_LANGUAGE;
}

/**
 * Normalizes a single excluded folder pattern (trims whitespace, converts backslashes,
 * strips leading `./` and leading/trailing `/`). Preserves original casing unless `lowercase` is true.
 */
export function normalizeExcludedDir(raw: string, lowercase = true): string {
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+|\/+$/g, '');
  return lowercase ? cleaned.toLowerCase() : cleaned;
}

/**
 * Parses comma-, semicolon-, or newline-separated folder exclusions entered by the user
 * (e.g. `"lean, vendor/third_party"` or recursive glob prefixes).
 */
export function parseExcludedDirsInput(raw: string): string[] {
  if (!raw.trim()) return [];
  return normalizeExcludedDirsList(raw.split(/[,;\n]+/));
}

/** Deduplicates and cleans a list of excluded folder paths while preserving readable casing. */
export function normalizeExcludedDirsList(list: readonly string[] | undefined): string[] {
  if (!list || list.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const display = normalizeExcludedDir(item, false);
    if (!display) continue;
    const key = display.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(display);
  }
  return out;
}

/**
 * Checks whether a repository file or folder `path` falls inside any excluded directory pattern.
 * - Root-relative paths (e.g. `"lean"` or `"lean/OAI/Analysis"`) match that folder and all descendants.
 * - Patterns starting with a double-star glob prefix match that folder name at any depth.
 */
export function isPathExcluded(
  path: string,
  excludedDirs: readonly string[] | undefined
): boolean {
  if (!excludedDirs || excludedDirs.length === 0 || !path) return false;
  const p = path.toLowerCase();
  for (const raw of excludedDirs) {
    const pat = normalizeExcludedDir(raw, true);
    if (!pat) continue;
    if (pat.startsWith('**/')) {
      const seg = pat.slice(3);
      if (!seg) continue;
      if (p === seg || p.startsWith(`${seg}/`) || p.includes(`/${seg}/`) || p.endsWith(`/${seg}`)) {
        return true;
      }
    } else if (p === pat || p.startsWith(`${pat}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns a filtered copy of `CachedGitTree` with every entry & pending unexpanded subtree
 * matching `excludedDirs` removed. Updates `truncated` accurately (e.g. if all pending
 * subtrees belonged to an excluded folder like `lean/`, `truncated` cleanly becomes `false`).
 */
export function filterCachedGitTree(
  tree: CachedGitTree,
  excludedDirs: readonly string[]
): CachedGitTree {
  const normalized = normalizeExcludedDirsList(excludedDirs);
  if (normalized.length === 0) {
    return {
      ...tree,
      excludedDirs: undefined,
    };
  }

  const entries = tree.entries.filter((e) => !isPathExcluded(e.path, normalized));

  let unexpandedTrees: Record<string, string> | undefined;
  const hadExplicitUnexpanded = Boolean(
    tree.unexpandedTrees && Object.keys(tree.unexpandedTrees).length > 0
  );
  if (tree.unexpandedTrees) {
    const nextUnexpanded: Record<string, string> = {};
    for (const [dirPath, sha] of Object.entries(tree.unexpandedTrees)) {
      if (!isPathExcluded(dirPath, normalized)) {
        nextUnexpanded[dirPath] = sha;
      }
    }
    if (Object.keys(nextUnexpanded).length > 0) {
      unexpandedTrees = nextUnexpanded;
    }
  }

  // If truncation was solely caused by pending subtrees that are now excluded, the filtered tree is complete!
  const truncated = hadExplicitUnexpanded
    ? Boolean(unexpandedTrees && Object.keys(unexpandedTrees).length > 0)
    : tree.truncated;

  return {
    ...tree,
    entries,
    unexpandedTrees,
    truncated,
    excludedDirs: normalized,
  };
}

/**
 * Reconstructs a `CachedGitTree` snapshot from an in-memory `AtlasRepoModel`
 * (used as fallback when excluding folders on offline demo models).
 */
export function snapshotTreeFromRepoModel(repo: AtlasRepoModel): CachedGitTree {
  const entries: GitTreeApiEntry[] = [];
  for (const dir of repo.dirs.values()) {
    if (!dir.path) continue;
    entries.push({
      path: dir.path,
      mode: '040000',
      type: 'tree',
      sha: `dir-${dir.path}`,
    });
  }
  for (const file of repo.files.values()) {
    entries.push({
      path: file.path,
      mode: file.symlink ? '120000' : '100644',
      type: 'blob',
      sha: file.sha,
      size: file.size,
    });
  }
  return {
    fullName: repo.fullName,
    owner: repo.owner,
    name: repo.name,
    ref: repo.ref,
    commitSha: repo.commitSha,
    isPrivate: repo.isPrivate,
    fetchedAt: repo.fetchedAt,
    truncated: repo.truncated,
    unexpandedTrees: repo.unexpandedTrees ? { ...repo.unexpandedTrees } : undefined,
    excludedDirs: repo.excludedDirs ? [...repo.excludedDirs] : undefined,
    entries,
  };
}

/**
 * Exact port of userscript `ancestors(path)`:
 * Returns `['', 'src', 'src/components']` for `'src/components/App.tsx'`.
 */
export function ancestors(path: string): string[] {
  const out = [''];
  if (!path) return out;
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

/**
 * Exact port of userscript `isTextCandidate(path, size)`:
 * Skips files > 1 MiB and known binary extensions.
 */
export function isTextCandidate(path: string, size: number): boolean {
  if (size > MAX_TEXT_BYTES) return false;
  const name = (path.split('/').pop() ?? '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  return !BINARY_EXT.has(ext);
}

/**
 * Exact port of userscript `countLines(text)`:
 * - Detects binary payloads containing NUL (`\u0000`) -> returns `null`.
 * - Empty text -> `{ lines: 0, nonBlank: 0 }`.
 * - Splits by CRLF / CR / LF, trims final empty slot after trailing newline,
 *   and counts both total `lines` and `nonBlank` (`l.trim()`).
 */
export function countLines(text: string): AtlasLineCountResult {
  if (text.includes('\u0000')) return null;
  if (!text.length) return { lines: 0, nonBlank: 0 };
  const arr = text.split(/\r\n|\r|\n/);
  if (arr[arr.length - 1] === '') arr.pop();
  let nonBlank = 0;
  for (const line of arr) {
    if (line.trim()) nonBlank += 1;
  }
  return { lines: arr.length, nonBlank };
}

function createDirAgg(path: string, rootName: string): AtlasDirAgg {
  const parts = path ? path.split('/') : [];
  const depth = parts.length;
  const name = depth === 0 ? rootName : parts[parts.length - 1];
  const parentPath = depth === 0 ? null : depth === 1 ? '' : parts.slice(0, -1).join('/');
  return {
    path,
    name,
    parentPath,
    depth,
    size: 0,
    files: 0,
    lines: 0,
    nonBlank: 0,
    pending: 0,
    textFiles: 0,
    binaryFiles: 0,
    childDirs: [],
    childFiles: [],
    languages: {},
  };
}

function addLanguageRecord(
  map: Record<string, AtlasLanguageAccum>,
  language: string,
  color: string,
  delta: { lines?: number; nonBlank?: number; bytes?: number; files?: number; countedFiles?: number }
): void {
  let entry = map[language];
  if (!entry) {
    entry = {
      language,
      color,
      lines: 0,
      nonBlank: 0,
      bytes: 0,
      files: 0,
      countedFiles: 0,
    };
    map[language] = entry;
  }
  entry.lines += delta.lines ?? 0;
  entry.nonBlank += delta.nonBlank ?? 0;
  entry.bytes += delta.bytes ?? 0;
  entry.files += delta.files ?? 0;
  entry.countedFiles += delta.countedFiles ?? 0;
}

/**
 * Applies a completed blob line count (or `null` for binary) to a specific file path
 * and propagates exact deltas up through all `ancestors(path)` (matching userscript `applyLines`).
 */
export function applyLinesToFile(
  repo: AtlasRepoModel,
  path: string,
  res: AtlasLineCountResult
): boolean {
  const f = repo.files.get(path);
  if (!f || f.done) return false;
  f.done = true;

  const prevLang = f.language;
  const prevColor = f.languageColor;

  if (res) {
    f.lines = res.lines;
    f.nonBlank = res.nonBlank;
    f.binary = false;
  } else {
    f.binary = !f.symlink;
    f.lines = 0;
    f.nonBlank = 0;
    // Preserve semantic asset categories (Imágenes, Modelos 3D, HDRI, Unreal, Unity, HTML >1MB...)
    // Only demote unclassified "Otro texto" files to generic "Binario" when NUL bytes are detected.
    if (!f.symlink && prevLang === OTHER_TEXT_LANGUAGE.name) {
      f.language = BINARY_LANGUAGE.name;
      f.languageColor = BINARY_LANGUAGE.color;
    }
  }

  for (const dirPath of ancestors(path)) {
    const agg = repo.dirs.get(dirPath);
    if (!agg) continue;
    agg.pending = Math.max(0, agg.pending - 1);

    if (res) {
      agg.lines += res.lines;
      agg.nonBlank += res.nonBlank;
      agg.textFiles += 1;
      addLanguageRecord(agg.languages, f.language, f.languageColor, {
        lines: res.lines,
        nonBlank: res.nonBlank,
        countedFiles: 1,
      });
    } else {
      agg.binaryFiles += 1;
      // If a file initially classified as text turned out to contain NUL bytes, move its bytes/file count to Binario
      if (!f.symlink && prevLang !== f.language) {
        const prevAcc = agg.languages[prevLang];
        if (prevAcc) {
          prevAcc.bytes = Math.max(0, prevAcc.bytes - f.size);
          prevAcc.files = Math.max(0, prevAcc.files - 1);
          if (prevAcc.files === 0 && prevAcc.lines === 0) {
            delete agg.languages[prevLang];
          }
        }
        addLanguageRecord(agg.languages, f.language, f.languageColor, {
          bytes: f.size,
          files: 1,
          countedFiles: 1,
        });
      } else {
        addLanguageRecord(agg.languages, prevLang, prevColor, { countedFiles: 1 });
      }
    }
  }

  return true;
}

/**
 * Applies a blob result across EVERY path sharing the same SHA (deduplication across copies).
 */
export function applyBlobLinesToRepo(
  repo: AtlasRepoModel,
  sha: string,
  res: AtlasLineCountResult
): boolean {
  const paths = repo.bySha.get(sha);
  if (!paths || paths.length === 0) return false;
  let changed = false;
  for (const p of paths) {
    if (applyLinesToFile(repo, p, res)) {
      changed = true;
    }
  }
  if (changed) {
    repo.revision += 1;
  }
  return changed;
}

/**
 * Builds an `AtlasRepoModel` directly from a recursive GitHub tree response,
 * applying any SHA counts already present in the persistent cache immediately.
 */
export function buildAtlasRepoModel(
  tree: CachedGitTree,
  lookupCachedLines: (sha: string) => AtlasLineCountResult | undefined,
  isDemo = false
): AtlasRepoModel {
  const repo: AtlasRepoModel = {
    fullName: tree.fullName,
    owner: tree.owner,
    name: tree.name,
    ref: tree.ref,
    commitSha: tree.commitSha,
    isPrivate: tree.isPrivate,
    fetchedAt: tree.fetchedAt,
    truncated: tree.truncated,
    unexpandedTrees:
      tree.unexpandedTrees && Object.keys(tree.unexpandedTrees).length > 0
        ? { ...tree.unexpandedTrees }
        : undefined,
    excludedDirs:
      tree.excludedDirs && tree.excludedDirs.length > 0
        ? normalizeExcludedDirsList(tree.excludedDirs)
        : undefined,
    isDemo,
    files: new Map(),
    dirs: new Map([['', createDirAgg('', tree.name)]]),
    bySha: new Map(),
    revision: 1,
  };

  const childDirsSet = new Map<string, Set<string>>([['', new Set()]]);

  const ensureDir = (dirPath: string): AtlasDirAgg => {
    let existing = repo.dirs.get(dirPath);
    if (existing) return existing;

    // Ensure all ancestors exist so parent -> childDirs links stay intact
    const chain = ancestors(dirPath);
    for (let i = 1; i < chain.length; i += 1) {
      ensureDir(chain[i]);
    }
    existing = createDirAgg(dirPath, tree.name);
    repo.dirs.set(dirPath, existing);
    childDirsSet.set(dirPath, new Set());
    if (existing.parentPath !== null) {
      let parentChildren = childDirsSet.get(existing.parentPath);
      if (!parentChildren) {
        parentChildren = new Set();
        childDirsSet.set(existing.parentPath, parentChildren);
      }
      parentChildren.add(dirPath);
    }
    return existing;
  };

  // Register explicit tree directories first
  for (const entry of tree.entries) {
    if (entry.type === 'tree') {
      ensureDir(entry.path);
    }
  }

  // Register every blob file and propagate base bytes/files/pending/language up to root
  for (const entry of tree.entries) {
    if (entry.type !== 'blob') continue;
    const size = Math.max(0, entry.size ?? 0);
    const symlink = entry.mode === '120000';
    const text = !symlink && isTextCandidate(entry.path, size);
    const lang = detectLanguage(entry.path, { isBinary: !text && !symlink, isSymlink: symlink });

    const parts = entry.path.split('/');
    const name = parts[parts.length - 1];
    const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const depth = parts.length;

    const file: AtlasFileEntry = {
      path: entry.path,
      name,
      dir,
      depth,
      size,
      sha: entry.sha,
      text,
      symlink,
      binary: !text && !symlink,
      done: false,
      lines: 0,
      nonBlank: 0,
      language: lang.name,
      languageColor: lang.color,
    };

    repo.files.set(entry.path, file);

    const shaList = repo.bySha.get(entry.sha);
    if (shaList) shaList.push(entry.path);
    else repo.bySha.set(entry.sha, [entry.path]);

    const parentAgg = ensureDir(dir);
    parentAgg.childFiles.push(entry.path);

    for (const d of ancestors(entry.path)) {
      const agg = ensureDir(d);
      agg.size += size;
      agg.files += 1;
      agg.pending += 1;
      addLanguageRecord(agg.languages, lang.name, lang.color, {
        bytes: size,
        files: 1,
      });
    }
  }

  // Hydrate childDirs arrays cleanly
  for (const [dirPath, set] of childDirsSet.entries()) {
    const agg = repo.dirs.get(dirPath);
    if (agg) {
      agg.childDirs = Array.from(set);
    }
  }

  // Apply non-text files & cached SHAs right away (matching userscript)
  for (const [path, file] of repo.files) {
    if (!file.text) {
      applyLinesToFile(repo, path, null);
      continue;
    }
    const cached = lookupCachedLines(file.sha);
    if (cached !== undefined) {
      applyLinesToFile(repo, path, cached);
    }
  }

  return repo;
}

/**
 * Merges on-demand fetched subtree entries into an existing `AtlasRepoModel` in place,
 * deduplicating any directories or files already present so existing line counts & metrics
 * are never double-counted or lost.
 */
export function mergeSubtreeIntoAtlasRepo(
  repo: AtlasRepoModel,
  hydratedDirPath: string,
  entries: GitTreeApiEntry[],
  childUnexpandedTrees: Record<string, string>,
  lookupCachedLines: (sha: string) => AtlasLineCountResult | undefined,
  stillTruncated = false
): { addedFiles: number; addedDirs: number } {
  let addedDirs = 0;
  let addedFiles = 0;
  const newlyAddedFiles: AtlasFileEntry[] = [];

  const ensureDir = (dirPath: string): AtlasDirAgg => {
    let existing = repo.dirs.get(dirPath);
    if (existing) return existing;

    const chain = ancestors(dirPath);
    for (let i = 1; i < chain.length; i += 1) {
      ensureDir(chain[i]);
    }
    existing = createDirAgg(dirPath, repo.name);
    repo.dirs.set(dirPath, existing);
    addedDirs += 1;
    if (existing.parentPath !== null) {
      const parentAgg = repo.dirs.get(existing.parentPath);
      if (parentAgg && !parentAgg.childDirs.includes(dirPath)) {
        parentAgg.childDirs.push(dirPath);
      }
    }
    return existing;
  };

  for (const entry of entries) {
    if (entry.type === 'tree') {
      ensureDir(entry.path);
    }
  }

  for (const entry of entries) {
    if (entry.type !== 'blob') continue;
    if (repo.files.has(entry.path)) continue;

    const size = Math.max(0, entry.size ?? 0);
    const symlink = entry.mode === '120000';
    const text = !symlink && isTextCandidate(entry.path, size);
    const lang = detectLanguage(entry.path, { isBinary: !text && !symlink, isSymlink: symlink });

    const parts = entry.path.split('/');
    const name = parts[parts.length - 1];
    const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    const depth = parts.length;

    const file: AtlasFileEntry = {
      path: entry.path,
      name,
      dir,
      depth,
      size,
      sha: entry.sha,
      text,
      symlink,
      binary: !text && !symlink,
      done: false,
      lines: 0,
      nonBlank: 0,
      language: lang.name,
      languageColor: lang.color,
    };

    repo.files.set(entry.path, file);
    newlyAddedFiles.push(file);
    addedFiles += 1;

    const shaList = repo.bySha.get(entry.sha);
    if (shaList) shaList.push(entry.path);
    else repo.bySha.set(entry.sha, [entry.path]);

    const parentAgg = ensureDir(dir);
    parentAgg.childFiles.push(entry.path);

    for (const d of ancestors(entry.path)) {
      const agg = ensureDir(d);
      agg.size += size;
      agg.files += 1;
      agg.pending += 1;
      addLanguageRecord(agg.languages, lang.name, lang.color, {
        bytes: size,
        files: 1,
      });
    }
  }

  for (const file of newlyAddedFiles) {
    if (!file.text) {
      applyLinesToFile(repo, file.path, null);
      continue;
    }
    const cached = lookupCachedLines(file.sha);
    if (cached !== undefined) {
      applyLinesToFile(repo, file.path, cached);
    }
  }

  // Update remaining unexpanded subtrees cleanly
  const nextUnexpanded: Record<string, string> = { ...(repo.unexpandedTrees ?? {}) };
  delete nextUnexpanded[hydratedDirPath];
  for (const [subPath, subSha] of Object.entries(childUnexpandedTrees)) {
    nextUnexpanded[subPath] = subSha;
  }

  const remainingKeys = Object.keys(nextUnexpanded);
  repo.unexpandedTrees = remainingKeys.length > 0 ? nextUnexpanded : undefined;
  repo.truncated = stillTruncated || remainingKeys.length > 0;
  repo.revision += 1;

  return { addedFiles, addedDirs };
}

/**
 * Returns the primary numeric metric value for a directory aggregate:
 * - `'lines'`: exact counted lines (falls back to bytes ONLY when `lines === 0 && pending > 0` for visual radius)
 * - `'nonBlank'`: exact non-blank lines
 * - `'bytes'`: exact Git byte size
 * - `'files'`: exact total number of files (includes images, 3D models, HDRI, code, etc.)
 */
export function getDirMetricValue(
  agg: AtlasDirAgg,
  metric: AtlasSizeMetric,
  allowVisualByteFallback = false
): number {
  if (metric === 'bytes') return agg.size;
  if (metric === 'files') return agg.files;
  const val = metric === 'nonBlank' ? agg.nonBlank : agg.lines;
  if (val > 0 || !allowVisualByteFallback) return val;
  // Temporary sizing placeholder ONLY while pending > 0 and 0 lines have arrived yet (never shown as exact LOC!)
  if (agg.pending > 0 && agg.size > 0) {
    return Math.max(1, Math.round(agg.size / 36));
  }
  return 0;
}

export function getFileMetricValue(
  file: AtlasFileEntry,
  metric: AtlasSizeMetric,
  allowVisualByteFallback = false
): number {
  if (metric === 'bytes') return file.size;
  if (metric === 'files') return 1;
  const val = metric === 'nonBlank' ? file.nonBlank : file.lines;
  if (file.done || !allowVisualByteFallback) return val;
  if (file.text && file.size > 0) {
    return Math.max(1, Math.round(file.size / 36));
  }
  return 0;
}

export type AtlasBreakdownBasis =
  | 'lines'
  | 'nonBlank'
  | 'bytes'
  | 'files'
  | 'bytes_while_counting'
  | 'bytes_no_text';

/**
 * Computes sorted language & asset type percentage breakdown for a directory/repo aggregate.
 * Strict precision rule:
 * - Always computes `filePercentage` (exact share of total files in the folder/repo) for every entry.
 * - For `'files'`: ranks & weights all types strictly by file count (`basis: 'files'`).
 * - For `'bytes'`: always uses 100% exact Git byte sizes (`basis: 'bytes'`).
 * - For `'lines'` / `'nonBlank'`: uses exact counted lines when available (`totalCounted > 0`).
 *   If no text blobs have finished yet (`total === 0 && pending > 0`), uses bytes (`'bytes_while_counting'`).
 *   If the folder has only non-text assets (`total === 0 && pending === 0`), uses bytes (`'bytes_no_text'`)
 *   so image/3D/Unreal folders still render rich colored rings instead of empty 0% breakdowns.
 */
export function getLanguageBreakdown(
  agg: AtlasDirAgg,
  metric: AtlasSizeMetric
): {
  stats: AtlasLanguageStat[];
  basis: AtlasBreakdownBasis;
} {
  const entries = Object.values(agg.languages).filter((l) => l.files > 0);
  if (entries.length === 0) {
    return { stats: [], basis: metric };
  }

  const totalFiles = entries.reduce((sum, e) => sum + e.files, 0);
  let effectiveBasis: AtlasBreakdownBasis = metric;
  let total = 0;

  if (metric === 'files') {
    total = totalFiles;
  } else if (metric === 'bytes') {
    total = entries.reduce((sum, e) => sum + e.bytes, 0);
  } else {
    const field = metric === 'nonBlank' ? 'nonBlank' : 'lines';
    const textEntries = entries.filter(
      (e) => e.language !== BINARY_LANGUAGE.name && e.language !== SYMLINK_LANGUAGE.name
    );
    total = textEntries.reduce((sum, e) => sum + e[field], 0);
    if (total === 0 && agg.pending > 0) {
      effectiveBasis = 'bytes_while_counting';
      total = entries.reduce((sum, e) => sum + e.bytes, 0);
    } else if (total === 0) {
      const byteSum = entries.reduce((sum, e) => sum + e.bytes, 0);
      if (byteSum > 0) {
        effectiveBasis = 'bytes_no_text';
        total = byteSum;
      }
    }
  }

  const stats: AtlasLanguageStat[] = entries
    .map((e) => {
      const value =
        effectiveBasis === 'files'
          ? e.files
          : effectiveBasis === 'bytes' ||
              effectiveBasis === 'bytes_while_counting' ||
              effectiveBasis === 'bytes_no_text'
            ? e.bytes
            : effectiveBasis === 'nonBlank'
              ? e.nonBlank
              : e.lines;
      const pct = total > 0 ? Math.round((value / total) * 1000) / 10 : 0;
      const filePercentage = totalFiles > 0 ? Math.round((e.files / totalFiles) * 1000) / 10 : 0;
      return {
        ...e,
        percentage: pct,
        filePercentage,
      };
    })
    .filter((s) => s.percentage > 0 || s.files > 0)
    .sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (b.files !== a.files) return b.files - a.files;
      return b.bytes - a.bytes;
    });

  return { stats, basis: effectiveBasis };
}

/**
 * Merges language breakdowns across multiple visible repos for global legend & portfolio comparison.
 */
export function mergeRepoLanguages(
  repos: AtlasRepoModel[],
  metric: AtlasSizeMetric
): {
  stats: AtlasLanguageStat[];
  totalLines: number;
  totalNonBlank: number;
  totalBytes: number;
  totalFiles: number;
  totalPending: number;
} {
  const combined: Record<string, AtlasLanguageAccum> = {};
  let totalLines = 0;
  let totalNonBlank = 0;
  let totalBytes = 0;
  let totalFiles = 0;
  let totalPending = 0;

  for (const repo of repos) {
    const root = repo.dirs.get('');
    if (!root) continue;
    totalLines += root.lines;
    totalNonBlank += root.nonBlank;
    totalBytes += root.size;
    totalFiles += root.files;
    totalPending += root.pending;

    for (const lang of Object.values(root.languages)) {
      addLanguageRecord(combined, lang.language, lang.color, {
        lines: lang.lines,
        nonBlank: lang.nonBlank,
        bytes: lang.bytes,
        files: lang.files,
        countedFiles: lang.countedFiles,
      });
    }
  }

  const fakeRoot: AtlasDirAgg = {
    ...createDirAgg('', 'all'),
    size: totalBytes,
    files: totalFiles,
    lines: totalLines,
    nonBlank: totalNonBlank,
    pending: totalPending,
    languages: combined,
  };
  const { stats } = getLanguageBreakdown(fakeRoot, metric);
  return { stats, totalLines, totalNonBlank, totalBytes, totalFiles, totalPending };
}

/**
 * Computes consistent visual radius across all loaded repos on a shared global scale.
 * Uses square-root scaling so area is visually proportional to LOC without collapsing small items.
 */
export function computeSphereRadius(
  value: number,
  globalMax: number,
  depth: number
): number {
  const safeMax = Math.max(1, globalMax);
  const ratio = Math.sqrt(Math.max(0, value) / safeMax);
  if (depth === 0) {
    return Math.round(24 + ratio * 42); // 24..66px for repo spheres
  }
  const minR = depth === 1 ? 13 : 10;
  const maxR = depth === 1 ? 42 : depth === 2 ? 32 : 25;
  return Math.round(minR + ratio * (maxR - minR));
}

export function computeFileSquareSize(value: number, globalMaxFile: number): number {
  const safeMax = Math.max(1, globalMaxFile);
  const ratio = Math.sqrt(Math.max(0, value) / safeMax);
  return Math.round(8 + ratio * 18); // 8..26px square / cube edge
}

export function formatExactInt(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'en-US' ? ',' : '.');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatDirLinesLabel(agg: AtlasDirAgg, metric: AtlasSizeMetric): string {
  if (metric === 'bytes') return formatBytes(agg.size);
  if (metric === 'files') {
    return `${formatExactInt(agg.files)} ${agg.files === 1 ? tr('archivo') : tr('archivos')}`;
  }
  const value = metric === 'nonBlank' ? agg.nonBlank : agg.lines;
  const suffix = metric === 'nonBlank' ? tr(' sin vacías') : tr(' líneas');
  if (agg.pending > 0) {
    return `${formatExactInt(value)}+${suffix}…`;
  }
  return `${formatExactInt(value)}${value === 1 && metric === 'lines' ? tr(' línea') : suffix}`;
}

export function formatFileLinesLabel(file: AtlasFileEntry, metric: AtlasSizeMetric): string {
  if (metric === 'bytes') return formatBytes(file.size);
  if (metric === 'files') return formatBytes(file.size);
  if (file.symlink) return tr('enlace');
  if (file.binary || !file.text) {
    if (file.size > MAX_TEXT_BYTES && !BINARY_EXT.has(getFileExtension(file.path))) {
      return `>1 MB · ${formatBytes(file.size)}`;
    }
    return file.language !== BINARY_LANGUAGE.name ? formatBytes(file.size) : tr('binario');
  }
  if (!file.done) return tr('… contando');
  const value = metric === 'nonBlank' ? file.nonBlank : file.lines;
  if (metric === 'nonBlank') return tr('{0} sin vacías', formatExactInt(value));
  return `${formatExactInt(value)} ${value === 1 ? tr('línea') : tr('líneas')}`;
}

export function makeNodeKey(repoFullName: string, kind: 'dir' | 'file' | 'cluster', path: string): string {
  return `${repoFullName.toLowerCase()}::${kind}::${path}`;
}
