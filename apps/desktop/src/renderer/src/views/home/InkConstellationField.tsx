import { tokens } from "@tranquility/design-system";
import { useEffect, useRef } from "react";
import { useAppTheme } from "../../components/ThemeProvider.js";
import { prepareCanvasSurface, readRootRemPx, remTokenToPx } from "../../lib/canvas-surface.js";

const HOME_LAYOUT = tokens.layout.home;
const MAX_EDGE_DEGREE = 2;
const INTRA_CELL_EDGE_PROBABILITY = 0.44;
const CROSS_CELL_EDGE_PROBABILITY = 0.24;
const NEIGHBOR_OFFSETS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [-1, 1],
] as const;

interface PointerPosition {
  x: number;
  y: number;
}

interface ConstellationStar {
  id: number;
  x: number;
  y: number;
  radiusScale: number;
}

interface ConstellationEdge {
  a: number;
  b: number;
}

interface ConstellationGeometry {
  stars: ConstellationStar[];
  edges: ConstellationEdge[];
}

function hashCell(x: number, y: number, salt: number): number {
  let hash =
    Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(salt | 0, 1442695041);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

function cellKey(cx: number, cy: number): string {
  return `${cx}:${cy}`;
}

function distanceBetween(a: ConstellationStar, b: ConstellationStar): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function buildAnchorGeometry(
  nextId: { value: number },
  stars: ConstellationStar[],
  edges: ConstellationEdge[],
  cellWidthRem: number,
): void {
  const offsetX = Number.parseFloat(HOME_LAYOUT["ink-anchor-offset-x"]) || 2.25;
  const offsetY = Number.parseFloat(HOME_LAYOUT["ink-anchor-offset-y"]) || 2;
  const width = Number.parseFloat(HOME_LAYOUT["ink-anchor-width"]) || 3.75;
  const height = Number.parseFloat(HOME_LAYOUT["ink-anchor-height"]) || 3.1;
  const extensionX = Math.min(1.3, Math.max(0.65, cellWidthRem * 0.16));
  const extensionY = Math.min(1.25, Math.max(0.7, cellWidthRem * 0.15));

  const anchorPoints = [
    { x: offsetX, y: offsetY + height },
    { x: offsetX + width, y: offsetY + height },
    { x: offsetX + width / 2, y: offsetY },
    { x: offsetX - extensionX, y: offsetY + height + extensionY },
    { x: offsetX + width + extensionX * 1.1, y: offsetY + height + extensionY * 0.8 },
  ];
  const ids = anchorPoints.map(() => {
    const id = nextId.value;
    nextId.value += 1;
    return id;
  });
  anchorPoints.forEach((point, index) => {
    stars.push({
      id: ids[index] ?? 0,
      x: point.x,
      y: point.y,
      radiusScale: 1.18,
    });
  });

  const triangleEdges: readonly (readonly [number, number])[] = [
    [0, 1],
    [1, 2],
    [2, 0],
  ];
  for (const [from, to] of triangleEdges) {
    const a = ids[from];
    const b = ids[to];
    if (a !== undefined && b !== undefined) {
      edges.push({ a, b });
    }
  }
  const extensionEdges: readonly (readonly [number, number])[] = [
    [0, 3],
    [1, 4],
  ];
  for (const [from, to] of extensionEdges) {
    const a = ids[from];
    const b = ids[to];
    if (a !== undefined && b !== undefined) {
      edges.push({ a, b });
    }
  }
}

function buildConstellationGeometry(
  worldWidthRem: number,
  worldHeightRem: number,
  cellSizeRem: number,
): ConstellationGeometry {
  const maxCellX = Math.max(0, Math.ceil(worldWidthRem / cellSizeRem));
  const maxCellY = Math.max(0, Math.ceil(worldHeightRem / cellSizeRem));
  const nextId = { value: 0 };
  const stars: ConstellationStar[] = [];
  const edges: ConstellationEdge[] = [];
  const cells = new Map<string, ConstellationStar[]>();
  const degrees = new Map<number, number>();

  buildAnchorGeometry(nextId, stars, edges, cellSizeRem);
  for (const edge of edges) {
    degrees.set(edge.a, (degrees.get(edge.a) ?? 0) + 1);
    degrees.set(edge.b, (degrees.get(edge.b) ?? 0) + 1);
  }

  for (let cy = 0; cy <= maxCellY; cy += 1) {
    for (let cx = 0; cx <= maxCellX; cx += 1) {
      if (cx === 0 && cy === 0) {
        cells.set(cellKey(cx, cy), []);
        continue;
      }
      const count = hashCell(cx, cy, 1) < 0.32 ? 1 : 2;
      const cellStars: ConstellationStar[] = [];
      for (let index = 0; index < count; index += 1) {
        const id = nextId.value;
        nextId.value += 1;
        const star: ConstellationStar = {
          id,
          x: (cx + 0.16 + hashCell(cx, cy, 11 + index * 7) * 0.68) * cellSizeRem,
          y: (cy + 0.16 + hashCell(cx, cy, 29 + index * 13) * 0.68) * cellSizeRem,
          radiusScale: 0.72 + hashCell(cx, cy, 47 + index * 5) * 0.52,
        };
        cellStars.push(star);
        stars.push(star);
      }
      cells.set(cellKey(cx, cy), cellStars);
    }
  }

  const tryAddEdge = (a: ConstellationStar, b: ConstellationStar): void => {
    const aDegree = degrees.get(a.id) ?? 0;
    const bDegree = degrees.get(b.id) ?? 0;
    if (aDegree >= MAX_EDGE_DEGREE || bDegree >= MAX_EDGE_DEGREE) {
      return;
    }
    const duplicate = edges.some(
      (edge) => (edge.a === a.id && edge.b === b.id) || (edge.a === b.id && edge.b === a.id),
    );
    if (duplicate) {
      return;
    }
    edges.push({ a: a.id, b: b.id });
    degrees.set(a.id, aDegree + 1);
    degrees.set(b.id, bDegree + 1);
  };

  for (let cy = 0; cy <= maxCellY; cy += 1) {
    for (let cx = 0; cx <= maxCellX; cx += 1) {
      const cellStars = cells.get(cellKey(cx, cy)) ?? [];
      if (cellStars.length === 2) {
        const first = cellStars[0];
        const second = cellStars[1];
        if (
          first &&
          second &&
          hashCell(cx, cy, 71) < INTRA_CELL_EDGE_PROBABILITY &&
          distanceBetween(first, second) <= cellSizeRem * 0.78
        ) {
          tryAddEdge(first, second);
        }
      }

      cellStars.forEach((star, starIndex) => {
        NEIGHBOR_OFFSETS.forEach(([offsetX, offsetY], neighborIndex) => {
          if (
            hashCell(cx, cy, 101 + starIndex * 17 + neighborIndex * 31) >=
            CROSS_CELL_EDGE_PROBABILITY
          ) {
            return;
          }
          const neighborStars = cells.get(cellKey(cx + offsetX, cy + offsetY));
          if (!neighborStars || neighborStars.length === 0) {
            return;
          }
          let nearest: ConstellationStar | null = null;
          let nearestDistance = Number.POSITIVE_INFINITY;
          for (const candidate of neighborStars) {
            const distance = distanceBetween(star, candidate);
            if (distance < nearestDistance) {
              nearest = candidate;
              nearestDistance = distance;
            }
          }
          if (
            nearest &&
            nearestDistance <= cellSizeRem * 0.8 &&
            nearestDistance >= cellSizeRem * 0.32
          ) {
            tryAddEdge(star, nearest);
          }
        });
      });
    }
  }

  return { stars, edges };
}

function pointToSegmentDistance(
  pointer: PointerPosition,
  a: PointerPosition,
  b: PointerPosition,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 0.0001) {
    return Math.hypot(pointer.x - a.x, pointer.y - a.y);
  }
  const projection = Math.min(
    1,
    Math.max(0, ((pointer.x - a.x) * dx + (pointer.y - a.y) * dy) / lengthSquared),
  );
  const closestX = a.x + projection * dx;
  const closestY = a.y + projection * dy;
  return Math.hypot(pointer.x - closestX, pointer.y - closestY);
}

function smoothstep(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function drawConstellation(
  context: CanvasRenderingContext2D,
  height: number,
  geometry: ConstellationGeometry,
  pointer: PointerPosition | null,
  palette: { ink: string; edge: string; scheme: "light" | "dark" },
): void {
  const rootRem = readRootRemPx();
  const dotRadius = remTokenToPx(HOME_LAYOUT["ink-dot-radius"], rootRem);
  const activeDotRadius = remTokenToPx(HOME_LAYOUT["ink-dot-active-radius"], rootRem);
  const edgeWidth = remTokenToPx(HOME_LAYOUT["ink-edge-width"], rootRem);
  const activeEdgeWidth = remTokenToPx(HOME_LAYOUT["ink-edge-active-width"], rootRem);
  const hoverRadius = remTokenToPx(HOME_LAYOUT["ink-hover-radius"], rootRem);
  const baseEdgeAlpha = palette.scheme === "dark" ? 0.3 : 0.24;
  const baseDotAlpha = palette.scheme === "dark" ? 0.78 : 0.68;

  const screenPositions = new Map<number, PointerPosition>();
  for (const star of geometry.stars) {
    screenPositions.set(star.id, {
      x: star.x * rootRem,
      y: height - star.y * rootRem,
    });
  }

  context.lineJoin = "round";
  context.lineCap = "round";

  context.strokeStyle = palette.edge;
  context.lineWidth = edgeWidth;
  context.globalAlpha = baseEdgeAlpha;
  context.beginPath();
  for (const edge of geometry.edges) {
    const from = screenPositions.get(edge.a);
    const to = screenPositions.get(edge.b);
    if (!from || !to) {
      continue;
    }
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
  }
  context.stroke();

  context.fillStyle = palette.ink;
  context.globalAlpha = baseDotAlpha;
  context.beginPath();
  for (const star of geometry.stars) {
    const position = screenPositions.get(star.id);
    if (!position) {
      continue;
    }
    const radius = dotRadius * star.radiusScale;
    context.moveTo(position.x + radius, position.y);
    context.arc(position.x, position.y, radius, 0, Math.PI * 2);
  }
  context.fill();

  if (!pointer) {
    context.globalAlpha = 1;
    return;
  }

  const hoveredEdgeStrength = new Map<number, number>();
  geometry.edges.forEach((edge, index) => {
    const from = screenPositions.get(edge.a);
    const to = screenPositions.get(edge.b);
    if (!from || !to) {
      return;
    }
    const distance = pointToSegmentDistance(pointer, from, to);
    if (distance >= hoverRadius) {
      return;
    }
    const strength = smoothstep(1 - distance / hoverRadius);
    if (strength > 0.01) {
      hoveredEdgeStrength.set(index, strength);
    }
  });

  context.strokeStyle = palette.ink;
  hoveredEdgeStrength.forEach((strength, index) => {
    const edge = geometry.edges[index];
    const from = edge ? screenPositions.get(edge.a) : undefined;
    const to = edge ? screenPositions.get(edge.b) : undefined;
    if (!from || !to) {
      return;
    }
    context.globalAlpha = Math.min(0.95, strength * 0.78);
    context.lineWidth = edgeWidth + strength * (activeEdgeWidth - edgeWidth);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  });

  context.fillStyle = palette.ink;
  for (const star of geometry.stars) {
    const position = screenPositions.get(star.id);
    if (!position) {
      continue;
    }
    const distance = Math.hypot(pointer.x - position.x, pointer.y - position.y);
    const influence = hoverRadius * 0.6;
    if (distance >= influence) {
      continue;
    }
    const strength = smoothstep(1 - distance / influence);
    context.globalAlpha = Math.min(1, baseDotAlpha + strength * 0.28);
    context.beginPath();
    context.arc(
      position.x,
      position.y,
      dotRadius * star.radiusScale + strength * (activeDotRadius - dotRadius) * star.radiusScale,
      0,
      Math.PI * 2,
    );
    context.fill();
  }

  context.globalAlpha = 1;
}

/**
 * Interactive deterministic ink-dot constellation field. Stars are placed by stable world-grid
 * cells at a consistent rem-based area density, anchored to the bottom-left of the canvas so
 * narrowing the viewport reveals a section instead of reflowing or compressing the composition.
 */
export function InkConstellationField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedAppTheme } = useAppTheme();
  const inkColor = resolvedAppTheme.colors.primaryText;
  const edgeColor = resolvedAppTheme.colors.mutedText;
  const scheme = resolvedAppTheme.scheme;
  const paletteRef = useRef({ ink: inkColor, edge: edgeColor, scheme });
  paletteRef.current = { ink: inkColor, edge: edgeColor, scheme };

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }

    let disposed = false;
    let rafId = 0;
    let pointer: PointerPosition | null = null;
    let geometry: ConstellationGeometry | null = null;
    let geometryWidthRem = 0;
    let geometryHeightRem = 0;
    let geometryRootRem = 0;
    let geometryCellRem = 0;

    const draw = () => {
      const surface = prepareCanvasSurface(canvas, context);
      if (!surface) {
        return;
      }
      const rootRem = readRootRemPx();
      const cellSizeRem = Number.parseFloat(HOME_LAYOUT["ink-cell-size"]) || 8;
      const viewportWidthRem = surface.width / rootRem;
      const viewportHeightRem = surface.height / rootRem;
      if (
        geometry === null ||
        rootRem !== geometryRootRem ||
        cellSizeRem !== geometryCellRem ||
        viewportWidthRem > geometryWidthRem ||
        viewportHeightRem > geometryHeightRem
      ) {
        geometry = buildConstellationGeometry(viewportWidthRem, viewportHeightRem, cellSizeRem);
        geometryWidthRem = viewportWidthRem;
        geometryHeightRem = viewportHeightRem;
        geometryRootRem = rootRem;
        geometryCellRem = cellSizeRem;
      }
      drawConstellation(context, surface.height, geometry, pointer, paletteRef.current);
    };

    const requestDraw = () => {
      if (disposed || rafId !== 0) {
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        draw();
      });
    };

    const handlePointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      requestDraw();
    };

    const handlePointerLeave = () => {
      pointer = null;
      requestDraw();
    };

    draw();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        draw();
      });
      resizeObserver.observe(canvas);
    }
    window.addEventListener("resize", draw);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", handlePointerLeave);

    return () => {
      disposed = true;
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener("resize", draw);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
    };
  }, [inkColor, edgeColor, scheme]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="ink-constellation-field"
      aria-hidden="true"
      className="block h-full w-full"
    />
  );
}
