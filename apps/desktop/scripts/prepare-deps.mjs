// Applies the worker-probe patch to the bundled image resizer (pica / image-blob-reduce) on disk,
// because Vite's CommonJS handling sits between `load` and `transform` for those packages. The
// replacement is identical to the Orca plugin's build-time patch: a data: URL worker becomes a
// blob: URL worker so the app CSP (`worker-src 'self' blob:`) allows the feature test. Idempotent.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = path.resolve(here, '..')
const root = path.resolve(app, '..', '..')
const pnpmDir = path.join(root, 'node_modules', '.pnpm')

const FROM = 'new Worker("data:text/javascript;base64,".concat(code))'
const TO = 'new Worker(URL.createObjectURL(new Blob([atob(code)],{type:"text/javascript"})))'

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(js|mjs|cjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

const patched = []
let already = 0
if (statSync(pnpmDir, { throwIfNoEntry: false })) {
  for (const pkg of readdirSync(pnpmDir)) {
    if (!/^(pica|image-blob-reduce)@/.test(pkg)) continue
    const pkgDir = path.join(pnpmDir, pkg, 'node_modules')
    for (const file of walk(pkgDir, [])) {
      if (!/[\\/]dist[\\/]/.test(file)) continue
      const code = readFileSync(file, 'utf8')
      if (code.includes(FROM)) {
        writeFileSync(file, code.replaceAll(FROM, TO))
        patched.push(path.relative(root, file))
      } else if (code.includes(TO)) {
        already += 1
      }
    }
  }
}
if (patched.length === 0 && already === 0) {
  console.error('prepare-deps: worker probe pattern not found in pica / image-blob-reduce; the patch no longer applies')
  process.exit(1)
}
console.log(`prepare-deps: patched ${patched.length} resizer file(s)${already ? `, ${already} already patched` : ''}`)
