interface Point {
  readonly x: number;
  readonly y: number;
}

/** Inverts the perspective projection of the screen's four corners, clockwise from top-left. */
export function harmonyScreenPoint(
  event: { currentTarget: HTMLElement; clientX: number; clientY: number },
  intrinsicWidth: number,
  intrinsicHeight: number,
  clamp: boolean,
  corners: HTMLDivElement | null,
) {
  const element = event.currentTarget;
  if (!(intrinsicWidth > 0 && intrinsicHeight > 0)) return null;
  const width = element.clientWidth;
  const height = element.clientHeight;
  const scale = Math.min(width / intrinsicWidth, height / intrinsicHeight);
  if (!(scale > 0)) return null;
  let point;
  if (corners) {
    const [a, b, c, d] = Array.from(corners.children, (corner) => corner.getBoundingClientRect());
    if (!a || !b || !c || !d) return null;
    point = unprojectHarmonyScreen({ x: event.clientX, y: event.clientY }, [a, b, c, d]);
  } else {
    const rect = element.getBoundingClientRect();
    point = {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const contentWidth = intrinsicWidth * scale;
  const contentHeight = intrinsicHeight * scale;
  const x = (point.x * width - (width - contentWidth) / 2) / contentWidth;
  const y = (point.y * height - (height - contentHeight) / 2) / contentHeight;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
}

export function unprojectHarmonyScreen(
  point: Point,
  [a, b, c, d]: readonly [Point, Point, Point, Point],
): Point | null {
  const dx1 = b.x - c.x;
  const dy1 = b.y - c.y;
  const dx2 = d.x - c.x;
  const dy2 = d.y - c.y;
  const dx3 = a.x - b.x + c.x - d.x;
  const dy3 = a.y - b.y + c.y - d.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-6) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const ax = b.x - a.x + g * (b.x - point.x);
  const ay = b.y - a.y + g * (b.y - point.y);
  const bx = d.x - a.x + h * (d.x - point.x);
  const by = d.y - a.y + h * (d.y - point.y);
  const px = point.x - a.x;
  const py = point.y - a.y;
  const inverse = ax * by - bx * ay;
  if (Math.abs(inverse) < 1e-6) return null;
  return { x: (px * by - bx * py) / inverse, y: (ax * py - px * ay) / inverse };
}
