export function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const hue = (((h % 1) + 1) % 1) * 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

export function particleColorRgb(
  value: unknown,
  fallback: { r: number; g: number; b: number },
): { r: number; g: number; b: number } {
  if (!value || typeof value !== "object") return fallback;
  const color = value as Record<string, unknown>;
  if (color.mode === "AHSV") {
    return hsvToRgb(Number(color.h ?? 0.61), Number(color.s ?? 1), Number(color.v ?? 1));
  }
  return {
    r: Math.max(0, Math.min(255, Math.round(Number(color.r ?? fallback.r / 255) * 255))),
    g: Math.max(0, Math.min(255, Math.round(Number(color.g ?? fallback.g / 255) * 255))),
    b: Math.max(0, Math.min(255, Math.round(Number(color.b ?? fallback.b / 255) * 255))),
  };
}

export function particleColorAlpha(value: unknown, fallback: number): number {
  if (!value || typeof value !== "object") return fallback;
  return Math.max(0, Math.min(1, Number((value as Record<string, unknown>).a ?? fallback)));
}

export function particleColorHex(value: unknown): string {
  const rgb = particleColorRgb(value, { r: 255, g: 255, b: 255 });
  return `#${[rgb.r, rgb.g, rgb.b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

export function particleColorCss(value: unknown, fallback: string): string {
  if (!value || typeof value !== "object") return fallback;
  const color = value as Record<string, unknown>;
  if (color.mode === "AHSV") {
    const rgb = hsvToRgb(Number(color.h ?? 0.61), Number(color.s ?? 1), Number(color.v ?? 1));
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Math.max(0, Math.min(1, Number(color.a ?? 1)))})`;
  }
  const r = Math.round(Math.max(0, Math.min(1, Number(color.r ?? 1))) * 255);
  const g = Math.round(Math.max(0, Math.min(1, Number(color.g ?? 1))) * 255);
  const b = Math.round(Math.max(0, Math.min(1, Number(color.b ?? 1))) * 255);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, Number(color.a ?? 1)))})`;
}
