'use strict'

const path = require('node:path')
const {chromium} = require('playwright')

// All resources are fulfilled locally, even when the real Core is used.
async function liveBrowser(t, paths, { deviceScaleFactor = 1, library } = {}) {
  const { build } = await import('vite')
  const built = await build({
    logLevel: 'error', configFile: false, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false, target: 'chrome120',
      lib: { entry: path.resolve(__dirname, '../src/live/index.ts'), formats: ['es'], fileName: () => 'live.js' },
    },
  })
  for (const bundle of [built].flat()) {
    for (const file of bundle.output) {
      if (file.type === 'chunk') paths.set('/' + file.fileName, {contentType: 'text/javascript', body: file.code})
    }
  }
  paths.get('/').headers = {
    'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' data:; img-src 'self' data: blob:",
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ deviceScaleFactor })
  page.setDefaultTimeout(5000)
  const consoleErrors = [], requests = []
  page.on('pageerror', err => consoleErrors.push(err.message))
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.text().includes('INVALID_')) consoleErrors.push(msg.text())
  })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    requests.push(url.pathname)
    if (url.origin === 'https://suzu.test') {
      const resource = paths.get(url.pathname)
      if (resource) return route.fulfill({ status: 200, ...resource })
      if (library && url.pathname.startsWith('/models/')) {
        const [, , id, ...parts] = url.pathname.split('/')
        const file = library.resolve(id, decodeURIComponent(parts.join('/')))
        if (file) return route.fulfill({ path: file })
      }
    }
    consoleErrors.push('Unexpected request ' + url.href)
    await route.abort()
  })
  await page.goto('https://suzu.test/')
  return { page, requests, consoleErrors }
}

module.exports = { liveBrowser }
