import type { AtlasGraphNode } from '../../utils/codeAtlasPhysics';

export function paintFile(
  ctx: CanvasRenderingContext2D,
  node: AtlasGraphNode,
  half: number,
  isHovered: boolean,
  isSelected: boolean
) {
  const size = half * 2;
  const corner = Math.max(2.5, Math.min(6, half * 0.32));

  if (isHovered || isSelected || (node.touches ?? 0) >= 3) {
    ctx.shadowColor = node.color;
    ctx.shadowBlur = isHovered ? 18 : 12;
  }

  ctx.beginPath();
  ctx.roundRect(-half, -half, size, size, corner);
  const sqGrad = ctx.createLinearGradient(-half, -half, half, half);
  sqGrad.addColorStop(0, node.color);
  sqGrad.addColorStop(1, '#181822');
  ctx.fillStyle = sqGrad;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.lineWidth = isHovered || isSelected ? 2 : 1.1;
  ctx.strokeStyle = isHovered || isSelected ? '#ffffff' : `${node.color}dd`;
  ctx.stroke();

  // Diagonal subtle hatch on binary files so they stand apart visually
  if (node.fileEntry?.binary) {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-half, half);
    ctx.lineTo(half, -half);
    ctx.stroke();
    ctx.restore();
  }
}

// One unit-scaled texture per (color, binary) style (~20-50 styles total, never overflows!).
// At high zoom or during a highlight / fade the renderer uses the same
// vector drawing routine directly, preserving sharp edges and dynamic glow.
const FILE_TILE = 64;
const FILE_UNIT_HALF = 26;
const COLUMNS = 16;

export class AtlasFileSprites {
  private sheet = document.createElement('canvas');
  private paint: CanvasRenderingContext2D;
  private tiles = new Map<string, number>();
  private index = new WeakMap<AtlasGraphNode, number>();

  constructor() {
    this.sheet.width = this.sheet.height = FILE_TILE * COLUMNS;
    this.paint = this.sheet.getContext('2d')!;
  }

  prepare(nodes: AtlasGraphNode[]) {
    for (const node of nodes) {
      if (node.kind !== 'file' && node.kind !== 'cluster') continue;
      if ((node.touches ?? 0) >= 3 || node.radius > 13) continue;
      const style = node.color + ':' + (node.fileEntry?.binary ? '1' : '0');
      let id = this.tiles.get(style);
      if (id === undefined) {
        if (this.tiles.size === COLUMNS * COLUMNS) continue;
        id = this.tiles.size;
        this.tiles.set(style, id);
        const x = ((id % COLUMNS) + 0.5) * FILE_TILE;
        const y = (Math.floor(id / COLUMNS) + 0.5) * FILE_TILE;
        this.paint.setTransform(1, 0, 0, 1, x, y);
        paintFile(this.paint, node, FILE_UNIT_HALF, false, false);
      }
      this.index.set(node, id);
    }
  }

  draw(ctx: CanvasRenderingContext2D, node: AtlasGraphNode, x: number, y: number) {
    const id = this.index.get(node);
    if (id === undefined) return false;
    const side = (node.radius / FILE_UNIT_HALF) * FILE_TILE;
    ctx.drawImage(
      this.sheet,
      (id % COLUMNS) * FILE_TILE,
      Math.floor(id / COLUMNS) * FILE_TILE,
      FILE_TILE,
      FILE_TILE,
      x - side / 2,
      y - side / 2,
      side,
      side
    );
    return true;
  }
}

// Pre-rendered offscreen sprite atlas for glossy depth/heat spheres + outer ambient aura.
// Radial spheres are scale-invariant by color, so only ~7–14 unique styles are ever painted,
// eliminating hundreds of per-frame `createRadialGradient` allocations in 2D mode.
const SPHERE_TILE = 160;
const SPHERE_UNIT_R = 40; // Aura reaches 1.75 * 40 = 70px inside half-tile 80px (10px safety margin)
const SPHERE_COLS = 8;

export class AtlasSphereSprites {
  private sheet = document.createElement('canvas');
  private paint: CanvasRenderingContext2D;
  private tiles = new Map<string, number>();

  constructor() {
    this.sheet.width = this.sheet.height = SPHERE_TILE * SPHERE_COLS;
    this.paint = this.sheet.getContext('2d')!;
  }

  private ensureTile(color: string, glowColor: string, hot: boolean): number | undefined {
    const style = `${color}|${glowColor}|${hot ? '1' : '0'}`;
    let id = this.tiles.get(style);
    if (id !== undefined) return id;
    if (this.tiles.size >= SPHERE_COLS * SPHERE_COLS) return undefined;

    id = this.tiles.size;
    this.tiles.set(style, id);
    const cx = ((id % SPHERE_COLS) + 0.5) * SPHERE_TILE;
    const cy = (Math.floor(id / SPHERE_COLS) + 0.5) * SPHERE_TILE;
    const ctx = this.paint;
    const r = SPHERE_UNIT_R;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, cx, cy);

    // Outer ambient glow aura
    const aura = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 1.75);
    aura.addColorStop(0, `${glowColor}${hot ? '88' : '2c'}`);
    aura.addColorStop(1, `${glowColor}00`);
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.75, 0, Math.PI * 2);
    ctx.fill();

    // Glossy 3D-like radial sphere body
    const body = ctx.createRadialGradient(-r * 0.34, -r * 0.36, r * 0.08, 0, 0, r);
    body.addColorStop(0, '#ffffff');
    body.addColorStop(0.24, color);
    body.addColorStop(0.84, glowColor);
    body.addColorStop(1, '#12121c');

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = body;
    ctx.fill();

    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.stroke();

    ctx.restore();
    return id;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    color: string,
    glowColor: string,
    hot: boolean,
    x: number,
    y: number,
    radius: number
  ): boolean {
    const id = this.ensureTile(color, glowColor, hot);
    if (id === undefined) return false;
    const span = (radius / SPHERE_UNIT_R) * SPHERE_TILE;
    ctx.drawImage(
      this.sheet,
      (id % SPHERE_COLS) * SPHERE_TILE,
      Math.floor(id / SPHERE_COLS) * SPHERE_TILE,
      SPHERE_TILE,
      SPHERE_TILE,
      x - span / 2,
      y - span / 2,
      span,
      span
    );
    return true;
  }
}
