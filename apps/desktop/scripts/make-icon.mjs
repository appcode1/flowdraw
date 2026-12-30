// Generates the source app icon (512x512 RGBA PNG) without any image dependency.
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(here, '..', 'icons')
mkdirSync(out, { recursive: true })

const SIZE = 512
const px = new Uint8Array(SIZE * SIZE * 4)

function blend(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return
  const i = (y * SIZE + x) * 4
  const sa = a / 255
  px[i] = Math.round(px[i] * (1 - sa) + r * sa)
  px[i + 1] = Math.round(px[i + 1] * (1 - sa) + g * sa)
  px[i + 2] = Math.round(px[i + 2] * (1 - sa) + b * sa)
  px[i + 3] = Math.max(px[i + 3], Math.round(255 * sa))
}

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.max(x0 + r, Math.min(x1 - r, x))
  const cy = Math.max(y0 + r, Math.min(y1 - r, y))
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

// rounded square background, indigo gradient
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    if (inRoundRect(x, y, 24, 24, SIZE - 24, SIZE - 24, 112)) {
      const t = (x + y) / (2 * SIZE)
      const r = Math.round(98 + 34 * (1 - t))
      const g = Math.round(92 + 30 * (1 - t))
      const b = Math.round(226 - 18 * t)
      blend(x, y, r, g, b, 255)
    }
  }
}

// three "flow" nodes connected by strokes (hand-drawn feel with rounded capsules)
const stroke = (x0, y0, x1, y1, w, color) => {
  const dx = x1 - x0
  const dy = y1 - y0
  const len2 = dx * dx + dy * dy
  const minX = Math.floor(Math.min(x0, x1) - w) - 1
  const maxX = Math.ceil(Math.max(x0, x1) + w) + 1
  const minY = Math.floor(Math.min(y0, y1) - w) - 1
  const maxY = Math.ceil(Math.max(y0, y1) + w) + 1
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let t = ((x - x0) * dx + (y - y0) * dy) / len2
      t = Math.max(0, Math.min(1, t))
      const cx = x0 + t * dx
      const cy = y0 + t * dy
      const d = Math.hypot(x - cx, y - cy)
      if (d <= w) blend(x, y, color[0], color[1], color[2], Math.round(255 * Math.min(1, w + 0.5 - d)))
    }
  }
}
const white = [255, 255, 255]
const mint = [178, 242, 187]
const amber = [255, 216, 168]
stroke(150, 190, 256, 320, 20, white)
stroke(256, 320, 362, 190, 20, white)
for (const [cx, cy, r, color] of [
  [150, 190, 46, white],
  [256, 320, 52, mint],
  [362, 190, 46, amber]
]) {
  for (let y = Math.floor(cy - r - 2); y <= cy + r + 2; y++) {
    for (let x = Math.floor(cx - r - 2); x <= cx + r + 2; x++) {
      const d = Math.hypot(x - cx, y - cy)
      if (d <= r) blend(x, y, color[0], color[1], color[2], Math.round(255 * Math.min(1, r + 0.5 - d)))
    }
  }
}

// encode PNG
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0
  Buffer.from(px.buffer, y * SIZE * 4, SIZE * 4).copy(raw, y * (SIZE * 4 + 1) + 1)
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])
writeFileSync(path.join(out, 'source.png'), png)
console.log('icon source written:', path.join(out, 'source.png'), png.length, 'bytes')
