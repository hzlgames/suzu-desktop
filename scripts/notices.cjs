'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')

const root = path.resolve(__dirname, '..')
const modules = path.join(root, 'node_modules')
const output = path.join(root, 'resources', 'licenses')
const file = 'THIRD-PARTY-NOTICES.txt'
const sha = data => createHash('sha256').update(data).digest('hex')

// The builder's dependency walk covers CommonJS only. Include the renderer,
// Vite/Rolldown runtime helpers, the tray icon source and the bundled font.
const providers = [
  'electron', 'yauzl', 'pend',
  '@fontsource-variable/nunito', '@jannchie/pixi-live2d-display', '@lucide/vue', 'lucide-static',
  'vue', '@vue/runtime-dom', '@vue/runtime-core', '@vue/reactivity', '@vue/shared',
  'vite', '@vitejs/plugin-vue', 'rolldown', '@rolldown/pluginutils',
]
function collect() {
  const items = []
  function add(name, version, license, source, bytes) {
    assert(bytes.length > 0, source)
    items.push({name, version, license, source, sha256: sha(bytes), bytes})
  }
  const packages = new Set([...providers, 'pixi.js'])
  for (const name of packages) {
    const dir = path.join(modules, name)
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    assert.equal(pkg.name, name)
    if (name === 'pixi.js' || name === 'gifuct-js') {
      for (const dep of Object.keys(pkg.dependencies)) {
        if (!dep.startsWith('@types/') && dep !== '@webgpu/types') packages.add(dep)
      }
    }
    const notices = fs.readdirSync(dir).filter(f =>
      /^(?:(?:third-party-)?licen[sc]e|notice|copying|ofl)(?:\.txt|\.md)?$/i.test(f)).sort()
    assert(notices.length, 'Missing license: ' + name)
    for (const local of notices) {
      const filename = path.join(dir, local)
      assert(fs.lstatSync(filename).isFile(), local)
      add(name, pkg.version, pkg.license, local, fs.readFileSync(filename))
    }
  }

  // Keep upstream notices that a minifier may strip from the framework.
  // The two runtime scripts themselves are copied intact by electron-builder.
  const display = path.join(modules, '@jannchie/pixi-live2d-display/dist/cubism4.es.js')
  const core = path.join(root, 'runtime/live2dcubismcore.min.js')
  function header(filename, marker) {
    const blocks = fs.readFileSync(filename, 'utf8').match(/\/\*\*[\s\S]*?\*\//g) || []
    const match = blocks.find(block => block.includes(marker))
    assert(match, 'Missing upstream notice: ' + filename)
    return Buffer.from(match)
  }
  add('Live2D Cubism Framework', null, null, path.basename(display), header(display, 'live2d-open-software-license-agreement'))
  if (fs.existsSync(core)) {
    assert(fs.lstatSync(core).isFile())
    add('Live2D Cubism Core', null, null, path.basename(core), header(core, 'live2d-proprietary-software-license-agreement'))
  }

  const blocks = []
  for (const item of items) {
    const id = [item.name, item.version].filter(Boolean).join('@')
    blocks.push(Buffer.from('=== ' + id + ' / ' + item.source + ' ===\n\n'), item.bytes, Buffer.from('\n\n'))
  }
  const notices = Buffer.concat(blocks)
  const info = {file, sha256: sha(notices), entries: items.map(({bytes, ...meta}) => meta)}
  const bundle = {[file]: notices, 'index.json': Buffer.from(JSON.stringify(info, null, 2) + '\n')}
  fs.mkdirSync(output, {recursive: true})
  assert(fs.lstatSync(output).isDirectory())
  for (const [filename, bytes] of Object.entries(bundle)) {
    const dst = path.join(output, filename)
    const tmp = dst + '.' + process.pid
    fs.writeFileSync(tmp, bytes, {flag: 'wx'})
    fs.renameSync(tmp, dst)
  }
  console.log('Third-party notices:', info.entries.length, 'entries')
  return bundle
}

if (require.main === module) collect()
module.exports = {collect, file}
