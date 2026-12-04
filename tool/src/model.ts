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
      { key: "controlPoints", label: "ベジェ制御点", type: "json" },
    ],
    initial: { controlPoints: [{ x: 0, y: 0 }, { x: 0.25, y: 0.1 }, { x: 0.25, y: 1 }, { x: 1, y: 1 }] },
  },
  particle: {
    kind: "particle",
    label: "粒子",
    icon: "✦",
    description: "移動ルールを持たない粒子の見た目と、時間変化・ばらつきを定義します。",
    fields: [
      { key: "shape", label: "形状", type: "select", options: ["circle", "square", "star", "ring"] },
      { key: "color", label: "色 (RGB)", type: "color" },
      { key: "alpha", label: "アルファ", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "glow", label: "発光強度", type: "number", min: 0, max: 10, step: 0.1 },
      { key: "size", label: "サイズ", type: "number", min: 0, max: 100, step: 0.1 },
      { key: "sizeOverLife", label: "寿命によるサイズ変化", type: "number", min: 0, max: 10, step: 0.05 },
      { key: "alphaOverLife", label: "寿命によるアルファ変化", type: "number", min: 0, max: 2, step: 0.05 },
      { key: "bloom", label: "ブルーム強度", type: "number", min: 0, max: 10, step: 0.1 },
      { key: "softness", label: "ソフトパーティクル度", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "blendMode", label: "ブレンドモード", type: "select", options: ["additive", "alpha", "multiply"] },
      { key: "colorGradient", label: "カラーグラデーション", type: "json" },
      { key: "noise", label: "ノイズ・揺らぎ", type: "json" },
      { key: "trail", label: "軌跡設定", type: "json" },
      { key: "positionOffset", label: "位置オフセット", type: "json" },
      { key: "randomOffsets", label: "ランダムオフセット", type: "json" },
      { key: "oscillations", label: "揺らぎ (複数合成可)", type: "json" },
    ],
    initial: {
      shape: "circle", color: "#77d9ff", alpha: 1, glow: 1.5, size: 12,
      sizeOverLife: 1, alphaOverLife: 1, bloom: 2.5, softness: 0.65,
      blendMode: "additive",
      colorGradient: { start: "#77d9ff", middle: "#ffffff", end: "#7a4cff" },
      noise: { scale: 1.2, speed: 0.8, strength: 0.15 },
      trail: { enabled: true, length: 0.25, fade: 0.8 },
      positionOffset: { x: 0, y: 0, z: 0 },
      randomOffsets: { size: { range: 0.2, distributionEasing: null }, alpha: { range: 0.1, distributionEasing: null } },
      oscillations: [{ property: "size", range: 0.15, periodSeconds: 1.2, easing: "QuadOut" }],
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
    description: "タイムライン上にパーティクルラインを配置し、再生区間・変形・フェード・エコーを設定します。MessagePack形式で出力します。",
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
      outputPath: "build/particle-effect.msgpack",
    },
  },
} as const;

export type PartKind = (typeof PARTS)[keyof typeof PARTS]["kind"];
export type FieldType = "json" | "number" | "text" | "select" | "color" | "points";
export type PartDocument = {
  formatVersion: string;
  kind: PartKind;
  uuid: string;
  title: string;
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
    title: `新しい${definition.label}`,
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
    typeof document.title === "string" &&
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
  return `.gamebase.${kind}`;
}
