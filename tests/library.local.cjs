'use strict'

// Optional integration check. Run "node --test tests/library.local.cjs"
// against locally supplied folders. No test asset is copied to the repository.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {createLibrary} = require('../electron/library.cjs')

const json = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''))

for (const [folder, version] of [['gbp-rana', 2], ['ournotes-rana', 3]]) {
  test('round trips the user-provided ' + folder + ' assets', async t => {
    const root = path.resolve(__dirname, '../models', folder)
    const dirs = await fs.readdir(root, {withFileTypes: true}).catch(e => {
      if (e.code !== 'ENOENT') throw e
    })
    if (!dirs) return t.skip('optional local model folder is absent')
    const manifests = []
    for (const dir of dirs.filter(d => d.isDirectory())) {
      for (const file of await fs.readdir(path.join(root, dir.name))) {
        if (/\.model3?\.json$/i.test(file)) manifests.push(dir.name + '/' + file)
      }
    }
    assert.ok(manifests.length)
    const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-local-'))
    t.after(() => fs.rm(cache, {recursive: true, force: true}))
    const lib = createLibrary(cache)
    const {models, warnings} = await lib.importPath(root)
    assert.deepEqual(warnings, [])
    assert.deepEqual(models.map(m => m.entry).sort(), manifests.sort())
    const fresh = createLibrary(cache)
    assert.deepEqual((await fresh.list()).map(m => m.id).sort(), models.map(m => m.id).sort())
    const counts = {models: models.length, atlases: 0, expressions: 0, motions: 0}
    for (const model of models) {
      assert.equal(model.version, version)
      assert.deepEqual(model.warnings, [])
      const entry = model.entry
      const original = await json(path.join(root, entry))
      const cached = await json(fresh.resolve(model.id, entry))
      const source = original.FileReferences || original
      const dest = cached.FileReferences || cached
      const paired = async (src, target) => {
        const file = path.join(path.dirname(entry), src)
        const input = path.join(root, file)
        assert.ok(!path.relative(root, input).startsWith('..'))
        const out = fresh.resolve(model.id, path.posix.join(path.posix.dirname(entry), target))
        assert.ok(out, file)
        if (/\.json$/i.test(src)) {
          const data = await json(input)
          if (data.type === 'Live2D Expression' && data.params == null) data.params = []
          assert.deepEqual(await json(out), data, file)
        } else {
          assert.ok((await fs.readFile(out)).equals(await fs.readFile(input)), file)
        }
      }
      for (const key of ['Moc', 'model', 'Physics', 'physics', 'Pose', 'pose', 'DisplayInfo', 'UserData']) {
        if (source[key]) await paired(source[key], dest[key])
      }
      const textures = source.Textures || source.textures
      assert.equal(model.textures, textures.length)
      for (const [index, file] of textures.entries()) {
        await paired(file, (dest.Textures || dest.textures)[index])
        counts.atlases++
      }
      const expressions = source.Expressions || source.expressions || []
      assert.equal(model.expressions.length, expressions.length)
      for (const [i, exp] of expressions.entries()) {
        const row = (dest.Expressions || dest.expressions)[i]
        assert.equal(exp.Name || exp.name, row.Name || row.name)
        await paired(exp.File || exp.file, row.File || row.file)
        counts.expressions++
      }
      const motions = source.Motions || source.motions || {}
      assert.equal(model.motions.length, Object.values(motions).flat().length)
      for (const [group, rows] of Object.entries(motions)) {
        for (const [i, src] of rows.entries()) {
          const row = (dest.Motions || dest.motions)[group][i]
          assert.equal(row.FadeInTime, src.FadeInTime)
          assert.equal(row.FadeOutTime, src.FadeOutTime)
          await paired(src.File || src.file, row.File || row.file)
          counts.motions++
        }
      }
    }
    const replay = await fresh.importPath(root)
    assert.deepEqual(replay.models, models)
    const sample = models[0]
    const raw = await json(path.join(root, sample.entry))
    for (const target of [sample.entry, path.join(path.dirname(sample.entry), raw.model || raw.FileReferences.Moc)]) {
      const direct = await fresh.importPath(path.join(root, target))
      assert.deepEqual(direct.models, [sample])
      assert.deepEqual(direct.warnings, [])
    }
    assert.equal((await fresh.list()).length, models.length)
    t.diagnostic(JSON.stringify(counts))
  })
}
