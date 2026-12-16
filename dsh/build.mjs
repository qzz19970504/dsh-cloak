import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as compile } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const read = name => readFile(join(here, name), 'utf8')
const pkg = JSON.parse(await read('package.json'))
export const defaultBundle = join(root, 'output', `dsh-bundle-${pkg.version}`)

export async function build(out = defaultBundle) {
  const client = (await read('client.js')).replace(/^export function /gm, 'function ')
  const panel = (await read('panel.js')).replace(/^export function /gm, 'function ')
  await mkdir(join(out, 'dist'), { recursive: true })
  for (const item of ['package.json', 'cordis.patch.yml', 'locale']) {
    await cp(join(here, item), join(out, item), { recursive: true })
  }
  for (const file of ['host.js', 'bridge.js']) await cp(join(here, file), join(out, 'dsh', file))
  // Compile only the shared runtime into this package. Never touch an installed MCP build.
  const { outputFiles } = await compile({
    absWorkingDir: root, entryPoints: ['src/cloak.ts', 'src/files.ts', 'src/runner.ts', 'src/output.ts'],
    outdir: join(out, 'dist'), platform: 'node', target: 'node22.14', format: 'esm', write: false,
  })
  for (const file of outputFiles) {
    const js = file.text.replace('from "zod/v4"', 'from "../vendor/zod/v4/index.js"')
    if (basename(file.path) === 'cloak.js' && js === file.text) throw Error('Unexpected runtime import')
    await writeFile(file.path, js)
  }

  // Bundle only the JS needed by the credential runtime. React belongs to DSH.
  const zod = join(root, 'node_modules', 'zod')
  const vendor = join(out, 'vendor', 'zod')
  await cp(join(zod, 'LICENSE'), join(vendor, 'LICENSE'))
  // The v4 public entry re-exports classic, core and every locale. It never imports mini.
  await cp(join(zod, 'v4'), join(vendor, 'v4'), {
    recursive: true, filter: file => ['v4', 'classic', 'core', 'locales'].includes(basename(file)) || file.endsWith('.js'),
  })
  await writeFile(join(out, 'client.js'), `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    const React = require('react')
    ${client}
    ${panel}
    return createCloakClient(React, createCloakPanel(React))
  },
})\n`)
  await writeFile(join(out, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 19 19" width="36" height="36" shape-rendering="crispEdges">
  <path fill="#29c3ab" d="M7 1h6v1h2v2h1v3h1v5h1v3h1v2h-4v1h-4v-2H8v1H4v1H0v-2h2v-2h1v-3h1V6h1V4h1V2h1z"/>
  <path fill="#0f6d72" d="M12 2h2v2h1v3h1v5h1v3h1v1h-4v1h-2v-2h-2v-3h2V7h1V4h-1zM5 11h2v2H6v2H4v1H2v-1h2v-2h1z"/>
  <path fill="#091c30" d="M8 5h5v1h1v1h1v3h-2v1H7v-1H6V7h1V6h1zM8 12h3v2h1v2H9v-1H7v-2h1z"/>
  <path fill="#ddfff8" d="M7 3h4v1H8v1H7zM9 8h1v2H9zm4 0h1v2h-1z"/>
  <path fill="#ffca76" d="M8 11h3v2H8z"/>
</svg>\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build()
