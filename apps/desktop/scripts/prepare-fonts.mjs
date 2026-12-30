// Copies Excalidraw's fonts into the renderer's public assets, leaving out the families the build
// patches skip (Xiaolai ~12 MB of CJK shards, Liberation Sans GPL). Run before dev/build.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = path.resolve(here, '..')
const SKIPPED = new Set(['Xiaolai', 'Liberation'])

const dist = path.join(app, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts')
const target = path.join(app, 'public', 'excalidraw-assets', 'fonts')

if (!existsSync(dist)) {
  console.error(`Excalidraw fonts not found at ${dist}`)
  process.exit(1)
}
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
let count = 0
for (const family of readdirSync(dist, { withFileTypes: true })) {
  if (!family.isDirectory() || SKIPPED.has(family.name)) continue
  cpSync(path.join(dist, family.name), path.join(target, family.name), { recursive: true })
  count += 1
}
console.log(`prepare-fonts: copied ${count} font families to public/excalidraw-assets/fonts`)
