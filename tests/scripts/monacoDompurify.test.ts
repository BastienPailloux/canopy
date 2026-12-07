import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build, type AliasOptions, type Rollup } from 'vite'
import { monacoDompurifyAlias } from '../../scripts/build/monacoDompurify.ts'

const installed = (JSON.parse(readFileSync(resolve('node_modules/dompurify/package.json'), 'utf8')) as { version: string }).version

async function bundledDompurifyVersions(alias: AliasOptions) {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias },
    build: {
      write: false,
      minify: false,
      lib: { entry: resolve('node_modules/monaco-editor/esm/vs/base/browser/domSanitize.js'), formats: ['es'], fileName: 'sanitize' }
    }
  })
  const code = (Array.isArray(out) ? out : [out as Rollup.RollupOutput])
    .flatMap((o) => o.output)
    .map((chunk) => (chunk.type === 'chunk' ? chunk.code : ''))
    .join('\n')
  return [...new Set([...code.matchAll(/DOMPurify (\d+\.\d+\.\d+)/g)].map((m) => m[1]))]
}

describe('monacoDompurifyAlias', () => {
  it('bundles the npm dompurify into Monaco instead of its vendored copy', async () => {
    expect(await bundledDompurifyVersions([monacoDompurifyAlias])).toEqual([installed])
  })

  it('replaces a copy that differs from the installed package', async () => {
    // Guards the test above: without the alias Monaco ships its own, older copy.
    const vendored = await bundledDompurifyVersions([])
    expect(vendored).toHaveLength(1)
    expect(vendored[0]).not.toBe(installed)
  })
})
