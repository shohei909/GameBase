import type { PartKind } from "./model";

export function partIconSvg(kind: PartKind | "text" | "binary" | "image" | null): string {
  const icons: Record<PartKind, string> = {
    "particle-guide-line": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17 C8 5 16 19 21 7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="3" cy="17" r="1.5" fill="currentColor"/><circle cx="21" cy="7" r="1.5" fill="currentColor"/></svg>',
    "particle-easing": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20 C8 20 8 4 21 4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="3" cy="20" r="1.5" fill="currentColor"/><circle cx="21" cy="4" r="1.5" fill="currentColor"/></svg>',
    "particle": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="currentColor"/><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".7"/><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width=".8" opacity=".35"/></svg>',
    "particle-emission-rule": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 12 L19 5 M12 12 L20 12 M12 12 L18 19 M12 12 L5 19 M12 12 L4 12 M12 12 L5 5" stroke="currentColor" stroke-width="1.5"/></svg>',
    "particle-line": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12 C7 5 10 19 14 12 S19 5 21 12" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    "particle-scenario": '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4 V20 M16 4 V20 M3 9 H21" stroke="currentColor" stroke-width="1.2"/></svg>',
  };
  if (!kind) return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5 H20 V19 H4 Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  if (kind in icons) return icons[kind as PartKind];
  if (kind === "image") return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="9" r="1.5" fill="currentColor"/><path d="m5 18 5-5 3 3 3-4 3 6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  if (kind === "binary") return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 12h4M10 16h4" stroke="currentColor" stroke-width="1.5"/></svg>';
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 10h7M9 14h7M9 18h5" stroke="currentColor" stroke-width="1.2"/></svg>';
}

export function fileDisplayName(filePath: string | null): string {
  if (!filePath) return "ホーム";
  return filePath.split(/[\\\\/]/).pop() ?? filePath;
}

export function kindByFilePath(filePath: string): PartKind | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".gbguide")) return "particle-guide-line";
  if (lower.endsWith(".gbease")) return "particle-easing";
  if (lower.endsWith(".gbparticle")) return "particle";
  if (lower.endsWith(".gbemit")) return "particle-emission-rule";
  if (lower.endsWith(".gbline")) return "particle-line";
  if (lower.endsWith(".gbscenario")) return "particle-scenario";
  return null;
}
