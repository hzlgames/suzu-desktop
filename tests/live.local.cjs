'use strict'

// Optional end-to-end check for locally supplied SDKs and Rana model folders.
// No network or test assets. Set SUZU_LIVE_PREVIEWS to a local directory to
// inspect the rendered PNGs. Otherwise results stay in memory.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const sharp = require('sharp')
const {createLibrary} = require('../electron/library.cjs')
const {liveBrowser} = require('./live.browser.cjs')

const workspace = path.resolve(__dirname, '..')
const preview = process.env.SUZU_LIVE_PREVIEWS
const allActions = process.env.SUZU_LIVE_ALL === '1'
const legacy = '038_casual-2023'
const modern = 'adv_live2d_rana_003_casual_spring_01'
const guitar = 'live2d_rana_003_live_01'
const cores = {2: 'live2d.min.js', 3: 'live2dcubismcore.min.js'}
const pngBytes = url => Buffer.from(url.split(',')[1], 'base64')
async function exists(file) {
  try { await fs.access(file); return true } catch (err) {
    if (err.code !== 'ENOENT') throw err
    return false
  }
}

async function checkEyes(name, png) {
  // The fourth packed clipping-mask channel used to wash out both irises.
  const pixels = await sharp(png).raw().toBuffer()
  const midX = name === guitar ? 132 : 201, midY = name === legacy ? 109 : 79
  let gold = 0, blue = 0
  for (let y = midY - 9; y < midY + 9; y++) for (let x = midX - 32; x < midX + 32; x++) {
    const i = (y * 400 + x) * 4
    const [r, g, b] = pixels.subarray(i, i + 3)
    if (x < midX && r - b > 35 && g - b > 15 && g > 80 && r > 140 && r < 250) gold++
    if (x > midX && b - r > 35 && b - g > 12 && b > 100) blue++
  }
  assert.ok(gold > 8 && blue > 8, name + ' missing iris color ' + [gold, blue])
}

async function checkDyes(page, name, fullBody) {
  const regions = ['main', 'secondary', 'accent', 'head']
  if (fullBody) regions.push('socks', 'shoes')
  const samples = await page.evaluate(() => {
    const canvas = document.querySelector('main canvas')
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
    const {width, height} = canvas
    const pixels = new Uint8Array(width * height * 4)
    function green(dyes) {
      stage.apply({...look, dyes})
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let count = 0, top = 1, bottom = 0
      for (let p = 0; p < pixels.length; p += 4) {
        if (pixels[p + 1] <= Math.max(pixels[p], pixels[p + 2]) + 55) continue
        const y = 1 - Math.floor(p / (4 * width)) / height
        count++
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
      return {count, top, bottom}
    }
    const result = {}
    for (const key of Object.keys(stage.dyePalette())) result[key] = green({[key]: '#00FF00'})
    return {result, restored: green({}).count}
  })
  assert.deepEqual(Object.keys(samples.result).sort(), regions.sort(), name)
  for (const [key, area] of Object.entries(samples.result)) {
    assert.ok(area.count > 30, name + ' empty dye region ' + key)
    if (key === 'head') assert.ok(area.bottom < .28, name + ' head dye escaped onto clothing')
    else if (key === 'shoes') assert.ok(area.top > .82, name + ' shoe dye escaped onto legs')
    else if (key === 'socks') assert.ok(area.top > .48 && area.bottom < .95, name + ' sock coverage')
    else assert.ok(area.top > .15, name + ' clothing dye escaped onto face or hair')
  }
  assert.equal(samples.restored, 0)
}

test('renders local Cubism 2.1 and modern costumes repeatedly in one JS realm',
  {timeout: 240000}, async t => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-render-'))
  t.after(() => fs.rm(cache, {recursive: true, force: true}))
  const library = createLibrary(cache)
  const paths = new Map([['/', {contentType: 'text/html', body:
    '<main style="width:400px;height:600px"></main><aside></aside>'}]])
  const sets = []
  for (const [folder, version, sample] of [['gbp-rana', 2, legacy], ['ournotes-rana', 3, modern]]) {
    const source = path.join(workspace, 'models', folder)
    const sdk = path.join(workspace, 'runtime', cores[version])
    if (!(await exists(source)) || !(await exists(sdk))) continue
    const {models, warnings} = await library.importPath(source)
    assert.deepEqual(warnings, [])
    assert.ok(models.length > 0)
    assert.ok(models.every(m => m.version === version))
    paths.set('/runtime/' + cores[version], {contentType: 'text/javascript', body: await fs.readFile(sdk)})
    sets.push(models.sort((a,b) => Number(b.name === sample) - Number(a.name === sample)))
  }
  if (!sets.length) return t.skip('local model folders or licensed SDK files are absent')
  if (preview) await fs.mkdir(preview, {recursive: true})
  const {page, requests, consoleErrors} = await liveBrowser(t, paths, {library})
  await page.evaluate(async () => {
    const {createLive} = await import('/live.js')
    window.warnings = []
    window.anchors = []
    window.look = { outfit: '', params: {}, parts: {}, expression: '', x: 0, y: 0, zoom: 1 }
    window.openModel = async (host, m) => {
      const scene = await createLive(host, '/models/' + m.id + '/' + m.entry, m.version,
        msg => warnings.push(m.name + ' ' + msg))
      scene.pause(true)
      scene.apply(look)
      return scene
    }
    window.params = () => Object.fromEntries(stage.inspect().params.map(p =>
      [p.id.toLowerCase().replaceAll('_', ''), p.value]))
  })
  // Hold an independently drawn preview of each generation through all changes.
  // Interleaving draw/snapshot catches cross-context shader and texture reuse.
  for (const set of sets) {
    await page.evaluate(async model => {
      const host = document.createElement('div')
      Object.assign(host.style, {width: '200px', height: '300px'})
      document.querySelector('aside').append(host)
      anchors.push(await openModel(host, model))
    }, set[0])
  }
  const order = []
  for (let i = 0; sets.some(s => s[i]); i++) for (const set of sets) if (set[i]) order.push(set[i])
  for (const set of sets) order.push(set[0])
  const seen = new Set()
  let motionCount = 0, expressionCount = 0
  for (const model of order) {
    const {name, version} = model
    const first = !seen.has(name)
    seen.add(name)
    const {rig, png, hits, intact, face, zoomed} = await page.evaluate(async ({model, guitar}) => {
      window.stage = await openModel(document.querySelector('main'), model)
      const x = model.name === guitar ? 132 : 200
      const hits = [stage.hit(5, 5), stage.hit(x, 85), stage.hit(x, model.version === 2 ? 195 : 145)]
      if (model.name === guitar) hits.push(stage.hit(335, 112))
      const intact = anchors.every(a => a.snapshot().length > 2000 && a.hit(100, 45) === 'head')
      const face = stage.face()
      const png = stage.snapshot()
      stage.apply({...look, zoom: 1.25, x: 0.11, y: 0.18})
      const zoomed = stage.face()
      stage.apply(look)
      return {rig: stage.inspect(), png, hits, intact, face, zoomed}
    }, {model, guitar})
    assert.ok(intact, name + ' invalidated a simultaneous preview')
    assert.deepEqual(hits, [null, 'head', 'body', ...(name === guitar ? ['body'] : [])], name)
    assert.ok(face && zoomed, name + ' missing eye location')
    assert.ok(Math.abs(zoomed.x - (244 + (face.x - 200) * 1.25)) < 1, name + ' x projection')
    assert.ok(Math.abs(zoomed.y - (408 + (face.y - 300) * 1.25)) < 1, name + ' y projection')
    if ([legacy, modern, guitar].includes(name)) {
      assert.ok(Math.abs(face.x - (name === guitar ? 132 : 200)) < 7 &&
        Math.abs(face.y - (name === legacy ? 109 : 79)) < 7, name + ' gaze origin ' + JSON.stringify(face))
    }
    assert.ok(rig.params.length >= (version === 2 ? 60 : 130), name)
    assert.ok(rig.parts.length >= (version === 2 ? 15 : 40), name)
    const movement = rig.motions.find(m => /^smile · smile01$|^Nod · mtn_nod01_C$|^Play · /.test(m))
    assert.ok(movement, name + ' has no test motion')
    if (name !== guitar) assert.ok(rig.expressions.includes('smile01'), name)
    for (const entry of [...rig.params, ...rig.parts]) {
      assert.ok([entry.min, entry.max, entry.value, entry.default].every(Number.isFinite), name + ' ' + entry.id)
    }
    assert.match(png, /^data:image\/png;base64,/)
    if ([modern, legacy, guitar].includes(name)) await checkEyes(name, pngBytes(png))
    if (name === '038_live_event_287_ssr') await checkDyes(page, name, false)
    if (name === 'adv_live2d_rana_003_halloween_01') await checkDyes(page, name, true)
    if (preview && first) {
      const file = path.join(preview, name.replace(/[^a-z0-9._-]/gi, '_'))
      await fs.writeFile(file + '.png', pngBytes(png))
      await fs.writeFile(file + '.json', JSON.stringify(rig, null, 2))
    }
    await page.evaluate(() => { stage.setEco(true); stage.pause(false) })
    if (first && [legacy, modern].includes(name)) {
      const positions = []
      for (const direction of [-1, 1]) {
        await page.evaluate(d => stage.gaze(d, d), direction)
        await page.waitForFunction(d => {
          const p = params()
          return p.parameyeballx * d > 0.3 && p.parameyebally * d < -0.3 &&
            p.paramanglex * d > 8 && p.paramangley * d < -4
        }, direction)
        positions.push(await page.evaluate(() => stage.face()))
      }
      assert.ok(positions[0].x < positions[1].x, name + ' face should follow animated head turn')
      await page.evaluate(() => { stage.gaze(0, 0); stage.react('neutral', 'talk', 2000) })
      await page.waitForFunction(() => params().parammouthopeny > 0.12)
      await page.evaluate(() => stage.mouth(.85))
      await page.waitForFunction(() => params().parammouthopeny > .7)
      await page.evaluate(() => stage.mouth(0))
      await page.waitForFunction(() => params().parammouthopeny < .015)
      await page.evaluate(() => stage.mouth(null))
    }
    const from = requests.length
    await page.evaluate(({movement, withExpression}) => {
      stage.apply({...look, motionMap: {pat: movement},
        expressionMap: withExpression ? {happy: 'smile01'} : {}})
      stage.react('happy', 'pat', 1600)
    }, {movement, withExpression: name !== guitar})
    await page.waitForFunction(() => params().parameyelopen < 0.45)
    const manifest = JSON.parse(await fs.readFile(library.resolve(model.id, model.entry), 'utf8'))
    const refs = manifest.FileReferences || manifest
    const [group, action] = movement.split(' · ')
    const expected = [(refs.Motions || refs.motions)[group].find(m => (m.Name || m.name) === action)]
    if (name !== guitar) expected.push((refs.Expressions || refs.expressions).find(e => (e.Name || e.name) === 'smile01'))
    for (const item of expected) {
      const file = path.posix.join('/models', model.id, path.posix.dirname(model.entry), item.File || item.file)
      assert.ok(requests.slice(from).includes(file), name + ' did not request ' + file)
    }
    if (first && allActions) {
      await page.evaluate(async () => {
        const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        stage.setEco(false)
        stage.apply(look)
        stage.react('neutral', 'idle', 1)
        const {motions, expressions} = stage.inspect()
        for (const label of motions) { stage.play(label); await tick() }
        for (const expression of expressions) { stage.apply({...look, expression}); await tick() }
        await tick()
      })
      const motions = Object.values(refs.Motions || refs.motions).flat()
      const expressions = refs.Expressions || refs.expressions || []
      motionCount += motions.length
      expressionCount += expressions.length
      for (const item of [...motions, ...expressions]) {
        const file = path.posix.join('/models', model.id, path.posix.dirname(model.entry), item.File || item.file)
        assert.ok(requests.includes(file), name + ' missing action ' + file)
      }
    }
    const result = await page.evaluate(() => {
      stage.destroy()
      stage.destroy()
      return [warnings, document.querySelectorAll('main canvas').length, stage.face()]
    })
    assert.deepEqual(result, [[], 0, null], name)
    assert.deepEqual(consoleErrors, [], name)
  }
  assert.equal(await page.evaluate(() => {
    for (const anchor of anchors) anchor.destroy()
    return document.querySelectorAll('canvas').length
  }), 0)
  for (const set of sets) {
    assert.equal(requests.filter(p => p === '/runtime/' + cores[set[0].version]).length, 1)
  }
  assert.deepEqual(consoleErrors, [])
  t.diagnostic(seen.size + ' costumes, ' + order.length + ' mounts with ' + sets.length + ' simultaneous previews')
  if (allActions) t.diagnostic(motionCount + ' motion and ' + expressionCount + ' expression entries loaded')
})
