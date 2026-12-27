/**
 * Run with "node --test tests/live.webgl.cjs" on a machine with Chrome installed.
 * Synthetic rectangle and Web SDK API double only. No proprietary Core or model is shipped.
 * The Vite build, Cubism framework, GLSL renderer, texture upload, XMLHTTPRequest and hit tests
 * run for real inside a disposable Chromium process. Routes below serve in-memory local resources.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const { liveBrowser } = require('./live.browser.cjs')

function installGeometryStub() {
  const probe = window.probe = { models: [], releases: 0, updates: 0, mocs: 0, checks: 0 }
  class Moc {
    hasMocConsistency(bytes) { probe.checks++; return bytes.byteLength === 6 ? 1 : 0 }
    static fromArrayBuffer(bytes) {
      probe.mocs++
      const moc = new Moc()
      moc.offscreen = new Uint8Array(bytes)[5] === 98
      return moc
    }
    _release() { probe.mocs-- }
  }
  class Model {
    static fromMoc(moc) {
      const model = new Model()
      model.offscreens = { count: moc.offscreen ? 1 : 0 }
      if (window.noGroups) {
        model.parts = { count: 0, ids: [], opacities: [] }
        model.drawables.parentPartIndices = [-1]
      }
      return model
    }
    constructor() {
      probe.models.push(this)
      this.canvasinfo = { CanvasWidth: 200, CanvasHeight: 200, PixelsPerUnit: 100 }
      this.parameters = {
        count: 6,
        ids: ['ParamAngleX','ParamEyeBallX','ParamEyeBallY','ParamMouthForm','ParamWidth','ParamMove'],
        maximumValues: [30, 1, 1, 1, 2, 1], minimumValues: [-30, -1, -1, -1, 0.1, -1],
        defaultValues: [0, 0, 0, 0, 1, 0], values: new Float32Array([0, 0, 0, 0, 1, 0]),
      }
      this.parts = { count: 1, ids: ['PartInk'], opacities: [1] }
      this.drawables = {
        count: 1, ids: ['Mesh'], constantFlags: [0], dynamicFlags: [1], textureIndices: [0],
        renderOrders: [0], opacities: [1], maskCounts: [0], masks: [[]], indexCounts: [6],
        vertexCounts: [4], vertexPositions: [new Float32Array(8)], parentPartIndices: [0],
        vertexUvs: [new Float32Array([0,0,1,0,1,1,0,1])], indices: [new Uint16Array([0,1,2,0,2,3])],
        multiplyColors: [1,1,1,1], screenColors: [0,0,0,0], resetDynamicFlags() {},
      }
    }
    update() {
      probe.updates++
      this.last = Array.from(this.parameters.values)
      const s = this.last[4] * 0.4
      this.drawables.vertexPositions[0].set([-s,-.8,s,-.8,s,.8,-s,.8])
      this.drawables.opacities[0] = this.parts.opacities[0] ?? 1
    }
    release() { probe.releases++ }
  }
  window.Live2DCubismCore = {
    Moc, Model,
    Memory: { initializeAmountOfMemory() {} },
    Logging: { csmSetLogFunction() {}, csmGetLogFunction() {} },
    Version: { csmGetVersion: () => 0x05000000, csmGetMocVersion: () => 1, csmGetLatestMocVersion: () => 6 },
    Utils: { hasIsVisibleBit: () => true, hasIsDoubleSidedBit: () => true, hasIsInvertedMaskBit: () => false,
      hasBlendAdditiveBit: () => false, hasBlendMultiplicativeBit: () => false },
  }
}

async function testFiles() {
  const paths = new Map()
  const add = (name, type, value) => paths.set('/' + name, { contentType: type, body: value })
  const json = (name, data) => add('models/shape/' + name, 'application/json', JSON.stringify(data))
  add('', 'text/html', '<main style="width:300px;height:400px"></main><aside style="width:300px;height:400px"></aside>')
  add('runtime/live2dcubismcore.min.js', 'text/javascript', '(' + installGeometryStub + ')()')
  const file = 'models/shape/'
  const descriptor = {
    Version: 3, FileReferences: {
      Moc: 'test.moc3', Textures: ['ink.png'], DisplayInfo: 'names.cdi3.json',
      Expressions: ['wide', 'smile01', 'frown'].map(Name => ({ Name, File: Name + '.exp3.json' })),
      Motions: {
        TapHead: [{ Name: 'move', File: 'move.motion3.json' }],
        Other: [{ Name: 'back', File: 'back.motion3.json' }],
        Broken: [{ Name: 'invalid', File: 'bad.motion3.json' }],
      },
    },
  }
  json('shape.model3.json', descriptor)
  json('plain.model3.json', {FileReferences:{Moc:'test.moc3',Textures:['ink.png']}})
  for (const invalid of ['bad', 'new', 'layers']) {
    json(invalid + '.model3.json', { FileReferences: { ...descriptor.FileReferences, Moc: invalid + '.moc3' } })
  }
  add(file + 'test.moc3', 'application/octet-stream', Buffer.from('MOC3\x01a'))
  add(file + 'bad.moc3', 'application/octet-stream', Buffer.from('MOC3\x01'))
  add(file + 'new.moc3', 'application/octet-stream', Buffer.from('MOC3\xffa', 'latin1'))
  add(file + 'layers.moc3', 'application/octet-stream', Buffer.from('MOC3\x01b'))
  json('names.cdi3.json', { Parameters: [{ Id: 'ParamWidth', Name: '横向比例' }],
    Parts: [{ Id: 'PartInk', Name: '上衣' }] })
  json('wide.exp3.json', { Type: 'Live2D Expression', FadeInTime: 0, FadeOutTime: 0,
    Parameters: [{ Id: 'ParamWidth', Value: 1.3, Blend: 'Multiply' }] })
  for (const [name, value] of [['smile01', 0.74], ['frown', -0.63]]) {
    json(name + '.exp3.json', { Type: 'Live2D Expression', FadeInTime: 0, FadeOutTime: 0,
      Parameters: [{ Id: 'ParamMouthForm', Value: value, Blend: 'Overwrite' }] })
  }
  const motion = {
    Version: 3,
    Meta: { Duration: 1.2, Fps: 30, Loop: false, CurveCount: 1, TotalSegmentCount: 1, TotalPointCount: 2,
      UserDataCount: 0, TotalUserDataSize: 0, FadeInTime: 0, FadeOutTime: 0, AreBeziersRestricted: true },
    Curves: [{ Target: 'Parameter', Id: 'ParamMove', Segments: [0,0.8,0,1.2,0.8] }],
  }
  json('move.motion3.json', motion)
  json('back.motion3.json', { ...motion,
    Curves: [{ Target: 'Parameter', Id: 'ParamMove', Segments: [0,-0.8,0,1.2,-0.8] }] })
  json('bad.motion3.json', { ...motion, Meta: { ...motion.Meta, TotalSegmentCount: 0 } })
  const rgba = Buffer.alloc(64 * 64 * 4)
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4
    rgba[i + (y < 32 ? 0 : 2)] = 240
    rgba[i + 3] = Math.hypot(x - 32, y - 32) < 7 ? 0 : 255
  }
  add(file + 'ink.png', 'image/png', await sharp(rgba, { raw: { width: 64, height: 64, channels: 4 } }).png().toBuffer())
  return paths
}

test('a model with no display names or clothing labels works with and without part groups', async t => {
  const {page,consoleErrors} = await liveBrowser(t,await testFiles())
  for (const noGroups of [false,true]) {
    const id=noGroups?'@mesh/Mesh':'PartInk'
    const result=await page.evaluate(async ({id,noGroups})=>{
      const {createLive}=await import('/live.js')
      window.noGroups=noGroups
      const stage=await createLive(document.querySelector('main'),'/models/shape/plain.model3.json',3)
      const look={outfit:'',expression:'',params:{},parts:{},x:0,y:0,zoom:1}
      stage.pause(true)
      stage.apply(look)
      const original=stage.snapshot()
      const quick=stage.dyePalette(),manual=stage.partPalette()
      const picked=stage.pickParts(150,60), hole=stage.pickParts(150,200)
      stage.apply({...look,partDyes:{[id]:'#00FF00'}})
      const dyed=stage.snapshot()
      stage.apply({...look,parts:{[id]:0}})
      const hidden=stage.hit(150,60)===null
      stage.apply(look)
      const restored=stage.snapshot()===original
      stage.destroy()
      return {quick,manual,picked,hole,dyed,hidden,restored}
    },{id,noGroups})
    assert.deepEqual(result.quick,{})
    assert.deepEqual(Object.keys(result.manual),[id])
    assert.deepEqual(result.picked,[id])
    assert.deepEqual(result.hole,[])
    assert.ok(result.hidden && result.restored)
    const data=await sharp(Buffer.from(result.dyed.split(',')[1],'base64')).raw().toBuffer()
    const i=(60*300+150)*4
    assert.ok(data[i+1]>200 && data[i]<60 && data[i+2]<60)
  }
  assert.deepEqual(consoleErrors,[])
})

test('Live2D framework integration with a synthetic WebGL quad', { timeout: 60000 }, async t => {
  const paths = await testFiles()
  const { page, consoleErrors, requests } = await liveBrowser(t, paths, {deviceScaleFactor: 2})
  await page.evaluate(async () => {
    const { createLive } = await import('/live.js')
    const a = document.querySelector('main'), b = document.querySelector('aside')
    window.warnings = []
    window.look = { outfit: '', params: {}, parts: {}, expression: '', x: 0, y: 0, zoom: 1 }
    window.openStage = (host, name = 'shape') => createLive(host, '/models/shape/' + name + '.model3.json', 3, s => warnings.push(s))
    try { window.scenes = await Promise.all([openStage(a), openStage(b)]) }
    catch (err) { throw err.cause || err }
  }).catch(err => { console.error(consoleErrors, requests); throw err })
  const rig = await page.evaluate(() => scenes[0].inspect())
  assert.equal(await page.evaluate(() => scenes[0].face()), null)
  assert.equal(rig.params.find(p => p.id === 'ParamWidth').name, '横向比例')
  assert.deepEqual(rig.motions, ['TapHead · move', 'Other · back', 'Broken · invalid'])
  assert.deepEqual(rig.expressions, ['wide', 'smile01', 'frown'])
  assert.deepEqual(await page.evaluate(() => scenes.map(s => [
    s.hit(150,60), s.hit(150,200), s.hit(150,320), s.hit(5,30), s.hit(-1,-1),
  ])), [['head',null,'body',null,null], ['head',null,'body',null,null]])
  const trial = await page.evaluate(() => {
    const [a,b] = scenes
    const palette = a.dyePalette()
    const key = Object.keys(palette).find(k => palette[k] === '#F00000')
    const before = a.snapshot(), other = b.snapshot()
    a.apply({...look, dyes: {[key]: '#00FF00'}})
    const dyed = a.snapshot()
    a.apply(look)
    return {palette,dyed,restored:before===a.snapshot(),isolated:other===b.snapshot()}
  })
  assert.deepEqual(Object.values(trial.palette).sort(), ['#0000F0','#F00000'])
  assert.ok(trial.restored && trial.isolated)
  const pixels = await sharp(Buffer.from(trial.dyed.split(',')[1], 'base64')).raw().toBuffer()
  const sample = y => [...pixels.subarray((y*600+300)*4,(y*600+301)*4)]
  assert.deepEqual(sample(120), [0,255,0,255])
  assert.deepEqual(sample(400), [0,0,0,0])
  assert.deepEqual(sample(680), [0,0,240,255])
  await page.evaluate(() => {
    scenes[0].gaze(1, 1)
    scenes[0].apply({ ...look, expression: 'wide',
      motionMap: { pat: 'Other · back' }, expressionMap: { happy: 'frown' } })
    scenes[0].react('happy', 'pat', 2400)
    scenes[1].apply({ ...look, params: {ParamWidth: -100}, parts: {PartInk: -5} })
  })
  await page.waitForFunction(() => probe.models.some(m => m.last[0] > 3 && m.last[1] > 0.2 &&
      m.last[2] < -0.2 && m.last[3] < -0.6 && m.last[4] > 1.2 && m.last[5] < -0.5))
  // Stale mappings from a different outfit must fall back to TapHead and smile01.
  await page.evaluate(() => {
    scenes[0].apply({ ...look, expression: 'wide',
      motionMap: { pat: 'Retired' }, expressionMap: { happy: 'Missing' } })
    scenes[0].react('happy', 'pat', 2400)
  })
  await page.waitForFunction(() => {
    const p = scenes[0].inspect().params.map(item => item.value)
    return p[3] > 0.7 && p[4] > 1.2 && p[5] > 0.5
  })
  await page.evaluate(() => scenes[0].play('Broken · invalid'))
  await page.waitForFunction(() => warnings.length > 0)
  assert.match(await page.evaluate(() => warnings.shift()), /Broken/)
  assert.deepEqual(await page.evaluate(() => [scenes[1].hit(150,60), scenes[1].inspect().params[4].value]), [null, 0.1])
  await page.evaluate(() => {
    scenes[0].apply(look)
    scenes[1].apply({ ...look, x: 0.2, zoom: 0.5 })
  })
  assert.deepEqual(await page.evaluate(() => [scenes[1].hit(210,140), scenes[1].hit(150,140)]), ['head',null])
  await page.evaluate(() => {
    scenes[0].destroy()
    scenes[0].destroy()
    scenes[1].apply(look)
    document.querySelector('aside').style.width = '450px'
  })
  await page.waitForFunction(() => document.querySelector('aside canvas').width === 900)
  assert.equal(await page.evaluate(() => scenes[1].hit(225,60)), 'head')
  await page.evaluate(() => {
    scenes[1].pause(true)
    window.countBefore = probe.updates
  })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.equal(await page.evaluate(() => probe.updates - countBefore), 0)
  // A persistent expression can finish loading while the preview is paused.
  await page.evaluate(() => scenes[1].apply({ ...look, expression: 'wide' }))
  await page.waitForFunction(() => scenes[1].inspect().params[4].value > 1.2)
  const png = await page.evaluate(() => scenes[1].snapshot())
  assert.match(png, /^data:image\/png;base64,/)
  const { data, info } = await sharp(Buffer.from(png.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height, info.channels], [900, 800, 4])
  const alpha = (x, y) => data[(info.width * y + x) * 4 + 3]
  assert.deepEqual([alpha(2, 2), alpha(450, 120), alpha(450, 400)], [0, 255, 0])
  // Step a deterministic 60 Hz display through active, recently active, idle.
  const rates = await page.evaluate(() => {
    const raf = window.requestAnimationFrame, cancel = window.cancelAnimationFrame
    let tick
    window.requestAnimationFrame = cb => { tick = cb; return 1 }
    window.cancelAnimationFrame = () => { tick = undefined }
    const stage = scenes[1]
    try {
      return [true, false].map(eco => {
        stage.setEco(eco)
        stage.react('neutral', 'idle', 3000)
        stage.pause(false)
        const base = performance.now()
        const counts = [200, 4500, 14500].map(offset => {
          tick(base + offset)
          const before = probe.updates
          for (let i = 1; i <= 60; i++) tick(base + offset + i * 1000 / 60)
          return probe.updates - before
        })
        stage.pause(true)
        return counts
      })
    } finally {
      window.requestAnimationFrame = raf
      window.cancelAnimationFrame = cancel
    }
  })
  assert.deepEqual(rates, [[26,18,10], [60,30,15]])
  await page.evaluate(() => {
    scenes[1].setEco(true)
    scenes[1].apply(look)
    scenes[1].pause(false)
    window.oldCanvas = document.querySelector('aside canvas')
    oldCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
  })
  await page.waitForFunction(() => document.querySelector('aside canvas') !== oldCanvas)
  assert.equal(await page.evaluate(() => scenes[1].hit(225,60)), 'head')
  const failures = await page.evaluate(async () => {
    scenes[1].destroy()
    return Promise.all(['bad','new','layers'].map(name => openStage(document.body, name).then(() => 'unexpected', err => err.message)))
  })
  assert.match(failures[0], /校验/)
  assert.match(failures[1], /更新/)
  assert.match(failures[2], /离屏/)
  assert.deepEqual(await page.evaluate(() => [warnings, probe.checks, probe.releases, probe.mocs, document.querySelectorAll('canvas').length]),
    [[], 5, 4, 0, 0])
  assert.equal(requests.filter(path => path === '/runtime/live2dcubismcore.min.js').length, 1)
  assert.deepEqual(consoleErrors, [])
})
