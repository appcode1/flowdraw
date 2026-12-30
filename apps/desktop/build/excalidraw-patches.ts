// Build-time changes to @excalidraw/excalidraw's prebuilt dist and the image resizer it bundles,
// ported from the Orca Excalidraw plugin's build/excalidraw-patches.mjs (MIT). Every patch is
// required: the build fails when its pattern is gone, so an Excalidraw update cannot silently bring
// back what a patch removed.
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// Why: the CJK font alone is 12 MB in ~200 shards; those characters fall back to a system font.
// Liberation Sans is the GPL-licensed fallback of the deprecated Helvetica family.
export const SKIPPED_FONT_FAMILIES = new Set(['Xiaolai', 'Liberation'])

export const PATTERN = {
  fontUrl: /"\.\/fonts\/([A-Za-z]+)\/([\w.-]+\.woff2)"/g,
  // Why: after the local copy, Excalidraw lists a CDN copy of every font, which the CSP refuses.
  fontCdnFallback: /(\w+)\.push\(new URL\(\w+,\w+\.ASSETS_FALLBACK_URL\)\),\1/,
  // Why: Obsidian uses eight alphanumeric characters for element IDs in Text Elements and links.
  randomId: /(\(\)=>\w+\(\)\?`id\$\{\w+\+\+\}`:)(\w+)\(\)/,
  // Why: pica (also bundled inside image-blob-reduce) feature-tests workers with a data: URL, which
  // worker-src refuses; the CSP allows blob: workers instead.
  dataUrlWorker: 'new Worker("data:text/javascript;base64,".concat(code))',
  blobUrlWorker: 'new Worker(URL.createObjectURL(new Blob([atob(code)],{type:"text/javascript"})))'
} as const

// Why: the CSP has no 'unsafe-eval', and the font subsetter's Emscripten glue builds wrappers from
// source with Function: a named function, a dynCall invoker and embind's invoker for every bound
// C++ function. Each becomes a closure doing the same.
export const EVAL_FREE_REWRITES: Array<[RegExp, string | ((...groups: string[]) => string)]> = [
  [
    /new Function\("body",`return function \$\{\w+\}\(\) \{\s*"use strict";\s*return body\.apply\(this, arguments\);\s*\};\s*`\)\((\w+)\)/,
    'function(){return $1.apply(this,arguments)}'
  ],
  [
    /function (\w+)\((\w+)\)\{let \w+=\[\];for\(let \w+=1;[^;]*;\+\+\w+\)\w+\.push\(`a\$\{\w+\}`\);let (\w+)=`return function \$\{`dynCall_[^]*?new Function\("dynCall","rawFunction",\3\)\(\2,(\w+)\)\}/,
    'function $1($2){return function(...args){return $2($4,...args)}}'
  ],
  [
    /function (\w+)\((\w+),(\w+),(\w+),(\w+),(\w+)\)\{let \w+=\3\.length;\w+<2&&(\w+)\("argTypes array size mismatch[^]*?\["throwBindingError","invoker","fn","runDestructors","retType","classParam"\],\w+=\[\w+,\w+,\w+,(\w+),[^]*?\w+\(Function,\w+\)\.apply\(null,\w+\)\}/,
    (...groups) => {
      const [, name, humanName, argTypes, classType, invoker, fn, throwBindingError, runDestructors] = groups
      return (
        `function ${name}(${humanName},${argTypes},${classType},${invoker},${fn}){` +
        `const count=${argTypes}.length;count<2&&${throwBindingError}("argTypes array size mismatch! Must at least get return value and 'this' types!");` +
        `const isClass=${argTypes}[1]!==null&&${classType}!==null,expected=count-2,returns=${argTypes}[0].name!=="void";` +
        `const needsStack=${argTypes}.some((type,index)=>index>0&&type!==null&&type.destructorFunction===void 0);` +
        `return function(...args){` +
        `args.length!==expected&&${throwBindingError}(\`function \${${humanName}} called with \${args.length} arguments, expected \${expected} args!\`);` +
        `const destructors=needsStack?[]:null,wired=[];` +
        `isClass&&wired.push(${argTypes}[1].toWireType(destructors,this));` +
        `for(let index=0;index<expected;++index)wired.push(${argTypes}[index+2].toWireType(destructors,args[index]));` +
        `const rv=${invoker}(${fn},...wired);` +
        `if(needsStack)${runDestructors}(destructors);` +
        `else for(let index=isClass?1:2;index<count;++index)${argTypes}[index].destructorFunction!==null&&${argTypes}[index].destructorFunction(wired[index-(isClass?1:2)]);` +
        `if(returns)return ${argTypes}[0].fromWireType(rv)}}`
      )
    }
  ]
]

export function rewriteEvalFree(code: string): { code: string; applied: Set<number> } {
  const applied = new Set<number>()
  for (const [index, [pattern, replacement]] of EVAL_FREE_REWRITES.entries()) {
    if (pattern.test(code)) {
      code = code.replace(pattern, replacement as any)
      applied.add(index)
    }
  }
  return { code, applied }
}

// Lodash's global lookup ends in Function("return this")(), which never runs where `self` exists.
const UNREACHABLE_EVAL = /\|\|Function\("return this"\)\(\)/g
const EVAL = /\bFunction\(|\beval\(|\(Function,|\bFunction\.(apply|call)\(/

/** Whether bundled code may evaluate a string as JavaScript, which the CSP refuses. */
export const evaluatesStrings = (code: string) => EVAL.test(code.replace(UNREACHABLE_EVAL, ''))

// The pica / image-blob-reduce worker probes are patched on disk by scripts/prepare-deps.mjs
// (Vite's CommonJS pipeline sits between load and transform for those packages).
export const REQUIRED_PATCHES = ['font CDN fallback', 'Obsidian element IDs'] as const

const DIST_RE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/].*\.js$/

export function excalidrawPatches(): Plugin {
  const applied = new Set<string>()
  const evalFree = new Set<number>()
  let patchedExcalidrawFiles = 0
  const check = () => {
    const missing: string[] = REQUIRED_PATCHES.filter((name) => !applied.has(name))
    if (evalFree.size !== EVAL_FREE_REWRITES.length) {
      missing.push('eval-free font subsetter glue (the Emscripten glue changed; recheck it for Function)')
    }
    if (patchedExcalidrawFiles === 0) {
      missing.push('excalidraw dist not seen by the patch plugin')
    }
    if (missing.length > 0) {
      throw new Error(`Excalidraw changed; these patches no longer apply: ${missing.join(', ')}`)
    }
  }
  return {
    name: 'flowdraw-excalidraw-patches',
    enforce: 'pre',
    load(id) {
      const clean = id.split('?')[0].replace(/^\0/, '')
      if (DIST_RE.test(clean)) {
        patchedExcalidrawFiles += 1
        let code = readFileSync(clean, 'utf8').replace(PATTERN.fontUrl, (match, family) =>
          // Why `local:`: Excalidraw resolves that prefix to no URL, so it never fetches the font.
          SKIPPED_FONT_FAMILIES.has(family) ? JSON.stringify(`local:${family}`) : match
        )
        if (PATTERN.fontCdnFallback.test(code)) {
          code = code.replace(PATTERN.fontCdnFallback, '$1')
          applied.add('font CDN fallback')
        }
        if (PATTERN.randomId.test(code)) {
          const injected =
            'import{customAlphabet as fdAlphabet}from"nanoid";' +
            'const fdObsidianId=fdAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",8);'
          code = injected + code.replace(PATTERN.randomId, '$1document.documentElement.dataset.document==="markdown"?fdObsidianId():$2()')
          applied.add('Obsidian element IDs')
        }
        const rewritten = rewriteEvalFree(code)
        code = rewritten.code
        rewritten.applied.forEach((index) => evalFree.add(index))
        return { code, map: null }
      }
      return undefined
    },
    buildEnd() {
      if (process.env.NODE_ENV !== 'development' && !process.env.VITEST) {
        check()
      }
    },
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'chunk' && evaluatesStrings(output.code)) {
          this.error(`${fileName} evaluates strings as code (eval or Function), which the app CSP refuses`)
        }
      }
    }
  }
}
