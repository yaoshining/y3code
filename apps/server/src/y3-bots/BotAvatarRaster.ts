import * as NodeModule from "node:module";
import * as NodeZlib from "node:zlib";
import {
  BOT_AVATAR_MAX_UPLOAD_BYTES,
  type BotAvatarCreativeInput,
} from "@t3tools/contracts/y3Bots";
import type { ProjectIconColor } from "@t3tools/contracts/project";

const requireSharp = NodeModule.createRequire(import.meta.url);

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_SIDE = 1024;
const corrupt = () => new Error("Invalid or unsupported avatar image");

function pngChunk(type: string, contents: Buffer) {
  const output = Buffer.alloc(12 + contents.length);
  output.writeUInt32BE(contents.length, 0);
  output.write(type, 4, 4, "ascii");
  contents.copy(output, 8);
  output.writeUInt32BE(NodeZlib.crc32(output.subarray(4, -4)), output.length - 4);
  return output;
}

const encodePng = (header: Buffer, pixels: Buffer) =>
  Buffer.concat([
    pngSignature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", NodeZlib.deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

const imageMimeTypes = { png: "image/png", webp: "image/webp", jpeg: "image/jpeg" } as const;
type ImageMime = (typeof imageMimeTypes)[keyof typeof imageMimeTypes];

const imageFormat = (bytes: Buffer) =>
  bytes.subarray(0, 8).equals(pngSignature)
    ? "png"
    : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
      ? "webp"
      : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        ? "jpeg"
        : null;

export async function sanitizeAvatarImage(bytes: Buffer, expectedMime?: ImageMime) {
  if (!bytes.length || bytes.length > BOT_AVATAR_MAX_UPLOAD_BYTES) throw corrupt();
  const format = imageFormat(bytes);
  if (format === null || (expectedMime !== undefined && imageMimeTypes[format] !== expectedMime)) {
    throw corrupt();
  }
  const sharp: typeof import("sharp").default = requireSharp("sharp");
  const input = sharp(bytes, { failOn: "warning", limitInputPixels: MAX_SIDE ** 2 });
  const metadata = await input.metadata();
  if (
    metadata.format !== format ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_SIDE ||
    metadata.height > MAX_SIDE ||
    (metadata.pages ?? 1) !== 1
  )
    throw corrupt();
  const raster = input.autoOrient().toColourspace("srgb");
  const fullSize = await raster.clone().png().toBuffer();
  // Incompressible pixels can expand when converting JPEG/WebP to clean PNG.
  const clean =
    fullSize.length <= BOT_AVATAR_MAX_UPLOAD_BYTES
      ? fullSize
      : await raster
          .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
          .png()
          .toBuffer();
  return { bytes: clean, mimeType: "image/png" } as const;
}

export const MAX_GENERATED_AVATAR_BYTES = 4 * 1024 * 1024;
const MAX_GENERATED_SIDE = 2048;

function isSingleJpeg(bytes: Buffer) {
  let offset = 2; // SOI was checked by imageFormat.
  let scan = false;
  let sawScan = false;
  while (offset < bytes.length) {
    if (scan) {
      offset = bytes.indexOf(0xff, offset);
      if (offset === -1) return false;
    }
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined) return false;
    if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) return sawScan && offset === bytes.length;
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8) || offset + 2 > bytes.length)
      return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    offset += length;
    scan = marker === 0xda;
    sawScan ||= scan;
  }
  return false;
}

export async function sanitizeGeneratedAvatarImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_GENERATED_AVATAR_BYTES) throw corrupt();
  const format = imageFormat(bytes);
  if (format === null) throw corrupt();
  if (format === "png") {
    // libvips may only expose the first APNG frame.
    let ended = false;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      const chunkLength = bytes.readUInt32BE(offset);
      if (type === "acTL" || type === "fcTL" || type === "fdAT") throw corrupt();
      offset += 12 + chunkLength;
      if (offset > bytes.length) throw corrupt();
      if (type === "IEND") {
        if (offset !== bytes.length || chunkLength !== 0) throw corrupt();
        ended = true;
      }
    }
    if (!ended) throw corrupt();
  } else if (
    format === "webp" &&
    (bytes.length < 20 || bytes.readUInt32LE(4) + 8 !== bytes.length)
  ) {
    throw corrupt();
  } else if (format === "jpeg" && !isSingleJpeg(bytes)) {
    throw corrupt();
  }
  const sharp: typeof import("sharp").default = requireSharp("sharp");
  const input = sharp(bytes, {
    failOn: "warning",
    limitInputPixels: MAX_GENERATED_SIDE ** 2,
  });
  const metadata = await input.metadata();
  if (
    metadata.format !== format ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_GENERATED_SIDE ||
    metadata.height > MAX_GENERATED_SIDE ||
    (metadata.pages ?? 1) !== 1 ||
    metadata.delay !== undefined
  )
    throw corrupt();
  const clean = await input
    .autoOrient()
    .toColourspace("srgb")
    .resize(512, 512, { fit: "cover", withoutEnlargement: true })
    .png()
    .toBuffer();
  return { bytes: clean, mimeType: "image/png" } as const;
}

export function decodeAvatarBase64(value: string, maxBytes = BOT_AVATAR_MAX_UPLOAD_BYTES) {
  if (
    value.length > Math.ceil(maxBytes / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value) ||
    value.length % 4 === 1
  )
    throw corrupt();
  const bytes = Buffer.from(value, "base64");
  if (
    bytes.length > maxBytes ||
    bytes.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")
  )
    throw corrupt();
  return bytes;
}

const paletteHue: Record<ProjectIconColor, number> = {
  gray: 225,
  red: 355,
  orange: 22,
  amber: 38,
  yellow: 50,
  lime: 79,
  green: 133,
  emerald: 155,
  teal: 177,
  cyan: 190,
  sky: 204,
  blue: 225,
  indigo: 248,
  violet: 264,
  purple: 280,
  fuchsia: 305,
  pink: 326,
  rose: 343,
};
function hsl(hue: number, saturation: number, lightness: number) {
  const a = saturation * Math.min(lightness, 1 - lightness);
  return [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  }) as [number, number, number];
}

export function renderLocalAvatar(input: BotAvatarCreativeInput, variant: number) {
  let seed = 2166136261;
  for (let index = 0; index < input.prompt.length; index++) {
    seed = Math.imul(seed ^ input.prompt.charCodeAt(index), 16777619) >>> 0;
  }
  const size = 256;
  const stride = 1 + size * 3;
  const hue =
    ((input.palette === undefined ? (seed & 0xffff) % 360 : paletteHue[input.palette]) +
      variant * 32) %
    360;
  const motif =
    input.motif ??
    (["geometric", "robot", "mascot", "emblem"] as const)[(((seed >>> 16) & 0xff) + variant) % 4];
  const edge = hsl(hue, 0.62, 0.51);
  const body = hsl(hue, 0.73, 0.74);
  const face = hsl(hue, 0.71, 0.92);
  const ink = hsl(hue, 0.48, 0.15);
  const accent = hsl((hue + 102 + ((seed >>> 24) % 65)) % 360, 0.63, 0.57);
  const background = Array.from({ length: size }, (_, y) =>
    hsl((hue + 349) % 360, 0.47, 0.13 + (1 - y / size) * 0.19),
  );
  const pixels = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x - 127.5) / 128;
      const v = (y - 127.5) / 128;
      const r = Math.hypot(u, v);
      const s = Math.abs(u);
      let color = background[y]!;
      if (r > 0.81 && r < 0.83) color = edge;
      if (r < 0.81 && x % 17 === 0 && y % 17 === 0) color = edge;
      if (motif === "robot" || motif === "mascot") {
        const silhouette =
          motif === "robot"
            ? Math.hypot(Math.max(0, s - 0.31), Math.max(0, Math.abs(v) - 0.24)) < 0.21
            : r < 0.57;
        const ears =
          motif === "robot"
            ? Math.abs(s - 0.53) < 0.07 && Math.abs(v) < 0.18
            : s > 0.25 && s < 0.51 && v < -0.34 && v > -0.79 + s * 0.55;
        if (ears) color = accent;
        if (silhouette) color = v > 0.25 ? edge : body;
        if (silhouette && Math.hypot(s * 0.85, v * 1.3 + 0.07) < 0.4) color = face;
        if (
          Math.hypot(s - 0.17, v + 0.065) < 0.047 ||
          (s < 0.105 && Math.abs(v - 0.135 - 0.4 * u * u) < 0.019)
        )
          color = ink;
        if (Math.hypot(s - 0.27, v - 0.105) < 0.043) color = accent;
      } else {
        const a = Math.atan2(v, u) + (variant * Math.PI) / 8;
        const facets = motif === "emblem" ? 5 : 4;
        const edgeDistance =
          r * Math.cos(((((a + Math.PI * 2) * facets) % (2 * Math.PI)) - Math.PI) / facets);
        if (edgeDistance < 0.54) color = edge;
        if (edgeDistance < 0.48) color = v + u * 0.3 > 0 ? body : face;
        if (edgeDistance < 0.27) color = ink;
        if (edgeDistance < 0.196) color = u * v >= 0 ? accent : edge;
      }
      const i = y * stride + 1 + x * 3;
      pixels[i] = color[0];
      pixels[i + 1] = color[1];
      pixels[i + 2] = color[2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return { mimeType: "image/png", bytes: encodePng(header, pixels) } as const;
}
