export const PARTS = {
  guideLine: {
    kind: "particle-guide-line",
    label: "ガイド線",
    icon: "⌁",
    description: "粒子の放出位置が沿って動く、3D空間の曲線です。各制御点はX/Y/Zそれぞれ-1〜1で指定します。",
    fields: [
      { key: "points", label: "制御点 (X, Y, Z)", type: "points" },
    ],
    initial: { points: [{ x: -0.8, y: 0, z: 0 }, { x: -0.25, y: 0.45, z: 0 }, { x: 0.3, y: -0.3, z: 0 }, { x: 0.8, y: 0, z: 0 }] },
  },
  easing: {
    kind: "particle-easing",
    label: "カスタムイージング",
    icon: "∿",
    description: "時間や値の変化をベジェ曲線で定義するプリセットです。",
    fields: [
      { key: "controlPoints", label: "ベジェ制御点", type: "bezier" },
    ],
    initial: { controlPoints: [{ x: 0, y: 0 }, { x: 0.25, y: 0.1 }, { x: 0.25, y: 1 }, { x: 1, y: 1 }] },
  },
  particle: {
    kind: "particle",
    label: "粒子",
    icon: "✦",
    description: "移動ルールを持たない粒子の見た目と、時間変化・ばらつきを定義します。",
    fields: [
      { key: "shape", label: "形状", type: "select", options: ["circle", "triangle", "image"] },
      { key: "imagePath", label: "画像パス", type: "text" },
      { key: "orientation", label: "向き：カメラ方向 0 — ランダム方向 1", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "rotation", label: "回転（正面から見た回転）", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "glowColor", label: "光の色", type: "particle-color" },
      { key: "coreColor", label: "中心の色", type: "particle-color" },
      { key: "glow", label: "発光強度", type: "number", min: 0, max: 10, step: 0.1 },
      { key: "size", label: "サイズ", type: "number", min: 0, max: 100, step: 0.1 },
      { key: "afterglow", label: "残光", type: "number", min: 0, max: 100, step: 0.1 },
      { key: "positionOffset", label: "位置オフセット", type: "json" },
    ],
    initial: {
      shape: "circle", imagePath: "", orientation: 0, rotation: 0,
      glowColorMode: "ARGB",
      glowColor: { mode: "ARGB", a: 1, r: 119 / 255, g: 217 / 255, b: 1 },
      coreColorMode: "ARGB",
      coreColor: { mode: "ARGB", a: 1, r: 1, g: 1, b: 1 },
      glow: 1.5, size: 12,
      afterglow: 20,
      positionOffset: { x: 0, y: 0, z: 0 },
    },
  },
  emissionRule: {
    kind: "particle-emission-rule",
    label: "放出ルール",
    icon: "✺",
    description: "粒子の放出時間・量・初速・加速度と、各種ランダム値を定義します。",
    fields: [
      { key: "startTime", label: "放出開始時間 (0〜1)", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "endTime", label: "放出終了時間 (0〜1)", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "startRate", label: "開始時の放出量", type: "number", min: 0, step: 0.1 },
      { key: "endRate", label: "終了時の放出量", type: "number", min: 0, step: 0.1 },
      { key: "rateEasing", label: "放出量イージング", type: "select", options: ["Linear", "QuadIn", "QuadOut", "QuadInOut", "CubicIn", "CubicOut", "Custom"] },
      { key: "initialOffset", label: "初期位置オフセット", type: "json" },
      { key: "velocity", label: "初期速度・基準方向", type: "json" },
      { key: "airResistance", label: "空気抵抗", type: "number", min: 0, step: 0.01 },
      { key: "acceleration", label: "加速度・基準方向", type: "json" },
      { key: "lineFollow", label: "ライン追随度 (0〜1)", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "randomOffsets", label: "ランダムオフセット", type: "json" },
    ],
    initial: {
      startTime: 0, endTime: 1, startRate: 20, endRate: 0, rateEasing: "Linear",
      initialOffset: { x: 0, y: 0, z: 0 },
      velocity: { magnitude: 1, directions: [{ direction: "lineForward", weight: 1 }] },
      airResistance: 0.1,
      acceleration: { magnitude: 0, directions: [{ direction: "ground", weight: 1 }] },
      lineFollow: 0,
      randomOffsets: { velocity: { range: 0.2, distributionEasing: "QuadOut" } },
    },
  },
  particleLine: {
    kind: "particle-line",
    label: "パーティクルライン",
    icon: "〰",
    description: "ガイド線に沿った放出ルール・粒子・移動・フェードの組み合わせです。",
    fields: [
      { key: "guideLine", label: "ガイド線参照", type: "json" },
      { key: "emissions", label: "放出タプル (ルール・粒子・移動・フェード)", type: "json" },
    ],
    initial: {
      guideLine: { path: "", uuid: "" },
      emissions: [{
        emissionRule: { path: "", uuid: "" },
        startPointEasing: "Linear",
        particle: { path: "", uuid: "" },
        fade: { in: 0.15, out: 0.25, easing: "QuadOut" },
      }],
    },
  },
  particleScenario: {
    kind: "particle-scenario",
    label: "パーティクルシナリオ",
    icon: "▤",
    description: "タイムライン上にパーティクルラインを配置し、再生区間・変形・フェード・エコーを設定します。Protobuf形式で出力します。",
    fields: [
      { key: "timeline", label: "タイムライン配置", type: "json" },
      { key: "outputPath", label: "出力先 (ワークスペース相対)", type: "text" },
    ],
    initial: {
      timeline: [{
        line: { path: "", uuid: "" },
        startTime: 0, endTime: 3,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        fadeIn: 0.2, fadeOut: 0.4,
        echo: { count: 1, interval: 0.2, positionDelta: { x: 0, y: 0, z: 0 }, rotationDelta: { x: 0, y: 0, z: 0 }, scaleDelta: { x: 0, y: 0, z: 0 } },
      }],
      outputPath: "build/particle-effect.pb",
    },
  },
} as const;

export type PartKind = (typeof PARTS)[keyof typeof PARTS]["kind"];
export type FieldType = "json" | "number" | "text" | "select" | "color" | "points" | "bezier" | "particle-color";
export type PartDocument = {
  formatVersion: string;
  kind: PartKind;
  uuid: string;
  description: string;
  ai: {
    initiallyAiGenerated: boolean;
    humanEdited: boolean;
    aiEdited: boolean;
    initialGeneration: { model: string; prompt: string };
    latestGeneration: { model: string; prompt: string };
  };
  data: Record<string, unknown>;
};

export type FieldDefinition = {
  key: string;
  label: string;
  type: FieldType;
  min?: number;
  max?: number;
  step?: number;
  options?: readonly string[];
};

export function newDocument(kind: PartKind): PartDocument {
  const definition = Object.values(PARTS).find((part) => part.kind === kind);
  if (!definition) throw new Error(`Unknown part kind: ${kind}`);
  return {
    formatVersion: "0.0",
    kind,
    uuid: crypto.randomUUID(),
    description: "",
    ai: {
      initiallyAiGenerated: false,
      humanEdited: false,
      aiEdited: false,
      initialGeneration: { model: "", prompt: "" },
      latestGeneration: { model: "", prompt: "" },
    },
    data: structuredClone(definition.initial),
  };
}

export function isPartDocument(value: unknown): value is PartDocument {
  if (!value || typeof value !== "object") return false;
  const document = value as Partial<PartDocument>;
  return (
    document.formatVersion === "0.0" &&
    typeof document.kind === "string" &&
    Object.values(PARTS).some((part) => part.kind === document.kind) &&
    typeof document.uuid === "string" &&
    typeof document.data === "object" &&
    document.data !== null
  );
}

export function partDefinition(kind: PartKind) {
  const definition = Object.values(PARTS).find((part) => part.kind === kind);
  if (!definition) throw new Error(`Unknown part kind: ${kind}`);
  return definition;
}

export function extensionForKind(kind: PartKind): string {
  const extensions: Record<PartKind, string> = {
    "particle-guide-line": ".gbguide",
    "particle-easing": ".gbease",
    "particle": ".gbparticle",
    "particle-emission-rule": ".gbemit",
    "particle-line": ".gbline",
    "particle-scenario": ".gbscenario",
  };
  return extensions[kind];
}
