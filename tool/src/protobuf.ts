function buildEffectPayload(kind: string, part: unknown): unknown {
  if (!part || typeof part !== "object") return part;
  const document = part as Record<string, unknown>;
  const data = document.data && typeof document.data === "object"
    ? document.data as Record<string, unknown>
    : {};
  if (kind !== "particle") return document;

  const shape = data.shape === "triangle"
    ? { triangle: true }
    : data.shape === "image"
      ? { image_path: data.imagePath ?? "" }
      : { circle: true };

  const glowColor = buildColorOneof("glow", data.glowColor, data.glowColorMode);
  const coreColor = buildColorOneof("core", data.coreColor, data.coreColorMode);

  return {
    format_version: document.formatVersion,
    uuid: document.uuid,
    orientation: data.orientation,
    rotation: data.rotation,
    glow: data.glow,
    size: data.size,
    afterglow: data.afterglow,
    position_offset: data.positionOffset,
    shape,
    glow_color: glowColor,
    core_color: coreColor,
  };
}

function buildColorOneof(prefix: "glow" | "core", value: unknown, modeValue: unknown): Record<string, unknown> {
  const color = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  const mode = modeValue === "AHSV" || color.mode === "AHSV" ? "AHSV" : "ARGB";
  if (mode === "AHSV") {
    return { [`${prefix}_ahsv`]: { alpha: color.a, h: color.h, s: color.s, v: color.v } };
  }
  return { [`${prefix}_argb`]: { alpha: color.a, r: color.r, g: color.g, b: color.b } };
}

function encodeStringField(fieldNumber: number, value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  const key = fieldNumber * 8 + 2;
  const keyBytes: number[] = [];
  let remainingKey = key;
  while (remainingKey >= 128) {
    keyBytes.push((remainingKey & 127) | 128);
    remainingKey >>= 7;
  }
  keyBytes.push(remainingKey);
  const lengthBytes: number[] = [];
  let remainingLength = bytes.length;
  while (remainingLength >= 128) {
    lengthBytes.push((remainingLength & 127) | 128);
    remainingLength >>= 7;
  }
  lengthBytes.push(remainingLength);
  return new Uint8Array([...keyBytes, ...lengthBytes, ...bytes]);
}

export function encodeProtobufAsset(payload: {
  formatVersion: string;
  kind: string;
  part: unknown;
}): Uint8Array {
  const effectPayload = buildEffectPayload(payload.kind, payload.part);
  const fields = [
    encodeStringField(1, payload.formatVersion),
    encodeStringField(2, payload.kind),
    encodeStringField(3, JSON.stringify(effectPayload)),
  ];
  const result = new Uint8Array(fields.reduce((sum, field) => sum + field.length, 0));
  let offset = 0;
  for (const field of fields) {
    result.set(field, offset);
    offset += field.length;
  }
  return result;
}
