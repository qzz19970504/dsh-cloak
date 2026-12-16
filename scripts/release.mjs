// Build portable archives from a fresh, private staging tree, never from the workspace root.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as bundle } from 'esbuild'
import { build as buildDsh } from '../dsh/build.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const native = JSON.parse(await readFile(join(root, 'dsh/package.json'), 'utf8'))

async function buildMcp(dest) {
  const { name, version, type, description, bin, engines } = manifest
  await mkdir(join(dest, 'dist'), { recursive: true })
  await writeFile(join(dest, 'package.json'), JSON.stringify({ name, version, type, description, private: true, bin, engines }, null, 2) + '\n')
  const result = await bundle({
    absWorkingDir: root, entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'node',
    target: 'node22.14', write: false, metafile: true, legalComments: 'inline',
    banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
  })
  const output = result.metafile.outputs['index.js']
  if (output.imports.some(item => !item.path.startsWith('node:'))) throw Error('Standalone MCP has external dependencies')
  await writeFile(join(dest, bin['cloak-mcp']), result.outputFiles[0].contents)
  const packages = new Set()
  for (const file of Object.keys(output.inputs)) {
    if (file.startsWith('src/')) continue
    const pkg = /^(node_modules\/(?:@[\w.-]+\/)?[\w.-]+)\//.exec(file)?.[1]
    if (!pkg || file.includes('/node_modules/')) throw Error(`Unexpected runtime module: ${file}`)
    packages.add(pkg)
  }
  const metadata = []
  for (const pkg of [...packages].sort()) {
    const { name, version, license } = JSON.parse(await readFile(join(root, pkg, 'package.json'), 'utf8'))
    if (pkg !== `node_modules/${name}`) throw Error(`Unexpected package: ${pkg}`)
    const folder = join(dest, 'licenses', name)
    await mkdir(folder, { recursive: true })
    await copyFile(join(root, pkg, 'LICENSE'), join(folder, 'LICENSE'))
    metadata.push(`${name}@${version} (${license})`)
  }
  await writeFile(join(dest, 'licenses', 'THIRD-PARTY.txt'), metadata.join('\n') + '\n')
}

export async function release(out, { nativeOnly = false } = {}) {
  // Keep the previous release and its checksums intact, even when rebuilding the unchanged MCP.
  const releases = join(root, 'output', 'release')
  out ??= nativeOnly ? releases : join(releases, `dsh-${native.version}_mcp-${manifest.version}`)
  const targets = nativeOnly ? [[native, buildDsh]] : [[manifest, buildMcp], [native, buildDsh]]
  const dir = await mkdtemp(join(tmpdir(), 'cloak-pack-'))
  const identity = await lstat(dir, { bigint: true })
  const sums = []
  try {
    await mkdir(out, { recursive: true })
    for (const [{ name, version }, build] of targets) {
      const filename = `${name}-${version}`
      const dest = join(dir, filename)
      await build(dest)
      const pkg = JSON.parse(await readFile(join(dest, 'package.json'), 'utf8'))
      if (pkg.name !== name || pkg.version !== version) throw Error('Mismatched release versions')
      for (const doc of ['README.md', 'CHANGELOG.md']) await copyFile(join(root, doc), join(dest, doc))
      const archive = `${filename}.zip`
      const data = execFileSync('python', [join(root, 'scripts', 'archive.py'), dest], { maxBuffer: 16 * 1024 * 1024 })
      await writeFile(join(out, archive), data)
      sums.push(`${createHash('sha256').update(data).digest('hex')}  ${archive}\n`)
    }
    const checksum = nativeOnly ? `${native.name}-${native.version}.zip.sha256` : 'SHA256SUMS'
    await writeFile(join(out, checksum), sums.join(''))
    return sums.join('')
  } finally {
    const current = await lstat(dir, { bigint: true })
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) throw Error('Unexpected staging directory')
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== '--dsh')) throw Error('Usage: node scripts/release.mjs [--dsh]')
  process.stdout.write(await release(undefined, { nativeOnly: process.argv[2] === '--dsh' }))
}
