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

// One texture per canvas, shared by every file with the same appearance.
// At high zoom or during a highlight / fade the renderer uses the same
// vector drawing routine directly, preserving sharp edges and dynamic glow.
const SCALE = 2;
const TILE = 60;
const COLUMNS = 16;

export class AtlasFileSprites {
  private sheet = document.createElement('canvas');
  private paint: CanvasRenderingContext2D;
  private tiles = new Map<string, number>();
  private index = new WeakMap<AtlasGraphNode, number>();

  constructor() {
    this.sheet.width = this.sheet.height = TILE * COLUMNS;
    this.paint = this.sheet.getContext('2d')!;
  }

  prepare(nodes: AtlasGraphNode[]) {
    for (const node of nodes) {
      if (node.kind !== 'file' && node.kind !== 'cluster') continue;
      if ((node.touches ?? 0) >= 3 || node.radius > 13) continue;
      const style = node.color + ':' + node.radius + ':' + !!node.fileEntry?.binary;
      let id = this.tiles.get(style);
      if (id === undefined) {
        if (this.tiles.size === COLUMNS * COLUMNS) continue;
        id = this.tiles.size;
        this.tiles.set(style, id);
        const x = ((id % COLUMNS) + 0.5) * TILE;
        const y = (Math.floor(id / COLUMNS) + 0.5) * TILE;
        this.paint.setTransform(SCALE, 0, 0, SCALE, x, y);
        paintFile(this.paint, node, node.radius, false, false);
      }
      this.index.set(node, id);
    }
  }

  draw(ctx: CanvasRenderingContext2D, node: AtlasGraphNode, x: number, y: number) {
    const id = this.index.get(node);
    if (id === undefined) return false;
    const side = TILE / SCALE;
    ctx.drawImage(
      this.sheet,
      (id % COLUMNS) * TILE,
      Math.floor(id / COLUMNS) * TILE,
      TILE,
      TILE,
      x - side / 2,
      y - side / 2,
      side,
      side
    );
    return true;
  }
}
