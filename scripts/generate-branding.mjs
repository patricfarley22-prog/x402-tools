#!/usr/bin/env node
// Generate a crisp 512x512 dark-mode geometric logo and a PNG-in-ICO favicon.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function setPixel(rgba, size, x, y, color) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  rgba[i] = color[0];
  rgba[i + 1] = color[1];
  rgba[i + 2] = color[2];
  rgba[i + 3] = color[3];
}

function fillCircle(rgba, size, cx, cy, r, color) {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y += 1) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) setPixel(rgba, size, x, y, color);
    }
  }
}

function strokeCircle(rgba, size, cx, cy, r, thickness, color) {
  const outer = (r + thickness / 2) ** 2;
  const inner = Math.max(0, r - thickness / 2) ** 2;
  for (let y = Math.floor(cy - r - thickness); y <= Math.ceil(cy + r + thickness); y += 1) {
    for (let x = Math.floor(cx - r - thickness); x <= Math.ceil(cx + r + thickness); x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = dx * dx + dy * dy;
      if (d <= outer && d >= inner) setPixel(rgba, size, x, y, color);
    }
  }
}

function fillPolygon(rgba, size, points, color) {
  const ys = points.map((p) => p[1]);
  const minY = Math.max(0, Math.floor(Math.min(...ys)));
  const maxY = Math.min(size - 1, Math.ceil(Math.max(...ys)));
  for (let y = minY; y <= maxY; y += 1) {
    const nodes = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if ((yi < y && yj >= y) || (yj < y && yi >= y)) {
        nodes.push(xi + ((y - yi) / (yj - yi)) * (xj - xi));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let i = 0; i < nodes.length; i += 2) {
      const x0 = Math.max(0, Math.round(nodes[i]));
      const x1 = Math.min(size - 1, Math.round(nodes[i + 1]));
      for (let x = x0; x <= x1; x += 1) setPixel(rgba, size, x, y, color);
    }
  }
}

function hexagon(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i += 1) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function drawLogo(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const bg = [7, 9, 13, 255];
  const card = [18, 25, 37, 255];
  const accent = [62, 224, 176, 255];
  const accent2 = [110, 168, 255, 255];
  const line = [36, 48, 68, 255];
  for (let i = 0; i < size * size; i += 1) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = 255;
  }
  const cx = size / 2;
  const cy = size / 2;
  fillCircle(rgba, size, cx, cy, size * 0.42, card);
  strokeCircle(rgba, size, cx, cy, size * 0.42, Math.max(2, size * 0.012), line);
  fillPolygon(rgba, size, hexagon(cx, cy, size * 0.30), accent);
  fillPolygon(rgba, size, hexagon(cx, cy, size * 0.22), bg);
  fillPolygon(rgba, size, hexagon(cx, cy, size * 0.12), accent2);
  fillCircle(rgba, size, cx, cy, size * 0.045, accent);
  return encodePng(size, size, rgba);
}

function encodeIco(png32) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 32;
  entry[1] = 32;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png32.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png32]);
}

fs.mkdirSync(publicDir, { recursive: true });
const logo = drawLogo(512);
const favPng = drawLogo(32);
fs.writeFileSync(path.join(publicDir, "logo.png"), logo);
fs.writeFileSync(path.join(publicDir, "favicon.ico"), encodeIco(favPng));
console.log("Wrote public/logo.png and public/favicon.ico");
