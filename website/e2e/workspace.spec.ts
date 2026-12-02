import { readFileSync } from 'node:fs'
import type { HTTPRequest, Page } from 'puppeteer-core'
import { expect } from 'vitest'
import { browserTest, click, clickInFrame, expectCss, poll, role, sourceFrame, visible } from './chrome'

const TOKEN = 'private-test-token-0123456789abcdef'
const ASSET_CAPABILITY = 'a'.repeat(48)

declare global {
  interface Window {
    __playedUrls: string[]
  }
}

interface LookupEntryFixture {
  sourceId: string
  revision: string
  entryId: string
  html: string
  text: string
}

const sources = [
  {
    source_id: 'src_oald',
    revision: 'rev_oald_real_shape_001',
    title: 'OALD 10',
    enabled: true,
    order: 0,
    available: true,
  },
  {
    source_id: 'src_grid',
    revision: 'rev_grid_fixture_001',
    title: 'Lexicon Grid',
    enabled: true,
    order: 1,
    available: true,
  },
  {
    source_id: 'src_delayed',
    revision: 'rev_delayed_fixture_001',
    title: 'Delayed source',
    enabled: true,
    order: 2,
    available: false,
    unavailable_reason: 'Index unavailable',
  },
]

function envelope<T>(requestId: string, data: T) {
  return { api_version: '2.0', request_id: requestId, data }
}

function entry(fixture: LookupEntryFixture) {
  const citation = {
    uri: `mdict://${fixture.sourceId}/${fixture.entryId}`,
    token: `citation-${fixture.entryId}`,
  }
  return {
    source_id: fixture.sourceId,
    revision: fixture.revision,
    entry_id: fixture.entryId,
    headword: fixture.entryId === 'entry_wrong' ? 'wrong' : 'right',
    record_ordinal: 0,
    citation,
    html: fixture.html,
    text_blocks: [
      {
        block_id: `${fixture.entryId}-definition`,
        order: 0,
        text: fixture.text,
        citation: { ...citation, uri: `${citation.uri}#definition` },
      },
    ],
  }
}

const rightEntries = [
  entry({
    sourceId: 'src_oald',
    revision: 'rev_oald_real_shape_001',
    entryId: 'entry_right',
    text: 'True or correct as a fact.',
    html: `<style>
      html { background: #fff; }
      body { color: #7f1d1d; background: #fff; font: 17px/1.5 Georgia, serif; }
      .entry { display: block; border-top: 3px solid #ef4444; }
      .sense { margin: 14px 0; }
      table { border-collapse: collapse; width: 100%; }
      td { border: 1px solid #e5b8b8; padding: 8px; }
    </style>
    <article class="entry">
      <h1>right</h1>
      <p class="sense"><strong>true/correct</strong> · 真实；正确</p>
      <p>True or correct as a fact.</p>
      <table><tbody><tr><td>grammar</td><td>adjective · adverb · noun · verb</td></tr></tbody></table>
      <a href="#" data-mdict-action="sound" data-mdict-resource="/assets/v2/${ASSET_CAPABILITY}">Play pronunciation</a>
    </article>`,
  }),
  entry({
    sourceId: 'src_grid',
    revision: 'rev_grid_fixture_001',
    entryId: 'entry_grid_right',
    text: 'Suitable for a particular purpose.',
    html: `<style>
      html { background: #fff; }
      body { color: #1d4ed8; background: #fff; font: 15px/1.55 system-ui; }
      .entry { display: grid; grid-template-columns: 8rem 1fr; gap: 12px; }
      a { color: #0f766e; }
    </style>
    <article class="entry">
      <strong>right</strong><span>Suitable for a particular purpose.</span>
      <strong>opposite</strong><a href="#" data-mdict-action="entry" data-mdict-entry="wrong">wrong</a>
    </article>`,
  }),
]

function fulfillJson(request: HTTPRequest, body: unknown, status = 200) {
  return request.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

async function installApi(page: Page, base: URL, defaultEntries = rightEntries) {
  await page.evaluateOnNewDocument((token) => {
    if (window.top !== window) return
    sessionStorage.setItem('mdictLiveV2Token', token)
    Object.defineProperty(window, '__playedUrls', { value: [], writable: true })
    class TestAudio {
      constructor(url: string) {
        window.__playedUrls.push(url)
      }
      play() { return Promise.resolve() }
    }
    Object.defineProperty(window, 'Audio', { value: TestAudio, configurable: true })
  }, TOKEN)

  await page.setRequestInterception(true)
  page.on('request', async (request) => {
    const url = new URL(request.url())
    if (url.origin !== base.origin) return request.continue()
    const path = url.pathname
    if (path.startsWith('/assets/v2/')) {
      return request.respond({ status: 200, contentType: 'audio/mpeg', body: '' })
    }
    if (!path.startsWith('/api/')) return request.continue()

    if (path === '/api/v2/sources') {
      return fulfillJson(request, envelope('req_sources', { sources }))
    }
    if (path === '/api/v2/suggestions') {
      return fulfillJson(request, envelope('req_suggestions', {
        suggestions: [{ headword: 'right' }, { headword: 'rigid' }],
      }))
    }
    if (path === '/api/v2/metadata') {
      const query = url.searchParams.get('q') ?? ''
      return fulfillJson(request, envelope('req_metadata', {
        available: query !== 'absent',
        query,
        records: query === 'absent' ? [] : [{
          dataset: { id: 'ecdict', title: 'ECDICT lexical metadata', version: 'fixture-1' },
          phonetic: query === 'right' ? 'raɪt' : undefined,
          definition: query === 'wrong' ? 'Not correct.' : 'Correct, suitable, or morally good.',
          translation: query === 'right' ? '正确的；合适的；右边的' : undefined,
          tags: ['fixture'],
        }],
      }))
    }
    if (path === '/api/v2/lookup') {
      const payload = JSON.parse((await request.fetchPostData()) ?? '{}') as { query: string }
      const query = payload.query.trim()
      if (query === 'failure') {
        return fulfillJson(request, {
          api_version: '2.0',
          request_id: 'req_failure',
          error: { code: 'lookup_unavailable', message: 'No selected source completed.' },
        }, 503)
      }
      const entries = query === 'absent'
        ? []
        : query === 'wrong'
          ? [entry({
              sourceId: 'src_grid',
              revision: 'rev_grid_fixture_001',
              entryId: 'entry_wrong',
              text: 'Not correct.',
              html: '<style>html,body{background:#fff;color:#1d4ed8}</style><article><h1>wrong</h1><p>Not correct.</p></article>',
            })]
          : defaultEntries
      const partial = query === 'partial'
      return fulfillJson(request, envelope(`req_lookup_${query}`, {
        query,
        normalized_query: query,
        entries: partial ? entries.slice(0, 1) : entries,
        partial,
        truncated: false,
        truncation: null,
        history_recorded: true,
        progress: {
          completed_source_ids: partial ? ['src_oald'] : ['src_oald', 'src_grid'],
          failed_sources: partial
            ? [{ source_id: 'src_grid', code: 'timeout', message: 'Source timed out.' }]
            : [],
          omitted_source_ids: partial ? ['src_grid'] : [],
        },
      }))
    }
    if (['/api/history', '/api/wordbooks/entries', '/api/wordbooks'].includes(path)) {
      return fulfillJson(request, [])
    }
    return fulfillJson(request, { ok: true })
  })
}

async function search(page: Page, query: string) {
  await page.locator(role('combobox')).fill(query)
  await page.keyboard.press('Enter')
}

const quickSense = '[aria-label="Quick sense"]'
const navigation = '[aria-label="Dictionary workspace navigation"]'
const rightFrame = 'iframe[title="OALD 10: right"]'
const heading = (level: number, name: string) => `h${level}::-p-text(${JSON.stringify(name)})`
const text = (name: string) => `::-p-text(${JSON.stringify(name)})`
const button = (name: string) => role('button', name)

function hasFocus(page: Page, selector: string) {
  return poll(() => page.$eval(selector, (element) => element === document.activeElement)).toBe(true)
}

browserTest('desktop workspace isolates source CSS and accepts only typed native actions', async (page, url) => {
  const consoleErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))
  await installApi(page, url)
  await page.goto(url.href)
  await search(page, 'right')

  await visible(page, heading(1, 'right'))
  await poll(() => page.$eval(quickSense, (element) => element.textContent)).toContain('A quick sense')
  await poll(() => page.$eval(quickSense, (element) => element.textContent)).toContain('True or correct as a fact.')
  await visible(page, heading(2, 'OALD 10'))
  await visible(page, heading(2, 'Lexicon Grid'))

  const oaldFrame = await sourceFrame(page, 'OALD 10: right')
  const gridFrame = await sourceFrame(page, 'Lexicon Grid: right')
  await expectCss(oaldFrame, 'body', 'color', 'rgb(127, 29, 29)')
  await expectCss(gridFrame, 'body', 'color', 'rgb(29, 78, 216)')
  await expectCss(oaldFrame, '.entry', 'display', 'block')
  await expectCss(gridFrame, '.entry', 'display', 'grid')

  const frameHeight = () => page.$eval(rightFrame, (node) => Number.parseInt((node as HTMLIFrameElement).style.height, 10))
  const heightBefore = await frameHeight()
  await oaldFrame.$eval('body', (body) => {
    const delayed = document.createElement('div')
    delayed.style.height = '720px'
    delayed.textContent = 'Delayed content'
    body.append(delayed)
  })
  await poll(frameHeight).toBeGreaterThan(heightBefore)

  await clickInFrame(oaldFrame, role('link', 'Play pronunciation'))
  await poll(() => page.evaluate(() => window.__playedUrls)).toContain(`/assets/v2/${ASSET_CAPABILITY}`)

  await page.evaluate(async () => {
    window.postMessage({
      channel: 'mdict-native-v1',
      capability: 'f'.repeat(32),
      type: 'entry',
      payload: { word: 'forged' },
    }, '*')
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  expect(await page.$eval(role('combobox'), (input) => (input as HTMLInputElement).value)).toBe('right')

  await clickInFrame(gridFrame, role('link', 'wrong'))
  await visible(page, heading(1, 'wrong'))

  await click(page, button('Use dark workspace'))
  await visible(page, 'html.dark')
  await expectCss(await sourceFrame(page, 'Lexicon Grid: wrong'), 'body', 'background-color', 'rgb(255, 255, 255)')
  expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
    .filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.right > document.documentElement.clientWidth + 1
    })
    .map((element) => ({
      tag: element.tagName,
      className: element.className,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
    })))).toEqual([])
  expect(consoleErrors).toEqual([])
})

browserTest('lookup states distinguish partial evidence, no match, and total failure', async (page, url) => {
  await installApi(page, url)
  await page.goto(url.href)

  await search(page, 'partial')
  await visible(page, text('Partial evidence'))
  await visible(page, text('Lexicon Grid: timeout'))
  await visible(page, heading(2, 'OALD 10'))

  await search(page, 'absent')
  await visible(page, text('No dictionary match'))
  await visible(page, text('returned no entry'))

  await search(page, 'failure')
  await visible(page, text('Lookup unavailable'))
  await visible(page, text('No selected source completed.'))
})

browserTest('phone navigation is off-canvas, inert when hidden, and returns focus', async (page, url) => {
  await page.setViewport({ width: 390, height: 844 })
  await installApi(page, url)
  await page.goto(url.href)
  await search(page, 'right')

  const inert = () => page.$eval(navigation, (node) => node.getAttribute('inert'))
  await poll(inert).toBe('')
  const menuButton = button('Open source navigation')
  await page.locator(menuButton).click()
  await poll(inert).toBe(null)
  await visible(page, '.source-item[title="Go to OALD 10"] .source-copy::-p-text("Result available")')
  await page.locator(button('Close navigation')).click()
  await hasFocus(page, menuButton)
  await poll(inert).toBe('')

  const contextButton = button('Open context')
  await page.locator(contextButton).click()
  await visible(page, role('dialog', 'Context and agent guidance'))
  await page.locator(button('Close context panel')).click()
  await hasFocus(page, contextButton)

  await page.keyboard.down('Control')
  await page.keyboard.press('KeyK')
  await page.keyboard.up('Control')
  await hasFocus(page, role('combobox'))
  expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *'))
    .filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.right > document.documentElement.clientWidth + 1
    })
    .map((element) => ({
      tag: element.tagName,
      className: element.className,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
    })))).toEqual([])
  expect(await page.evaluate(() => ({
    scrollX: window.scrollX,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))).toEqual({ scrollX: 0, scrollWidth: 390, clientWidth: 390 })
  const frameWidth = await page.$eval(rightFrame, (node) => node.getBoundingClientRect().width)
  expect(frameWidth).toBeLessThanOrEqual(390)
})

function complexEntryHtml() {
  const realEntryPath = process.env.MDICT_REAL_ENTRY_HTML
  if (realEntryPath) {
    return readFileSync(realEntryPath, 'utf8')
      .replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i, '')
      .replace(/<script\s+nonce="mdict-fixture-bridge">[\s\S]*?<\/script>/i, '')
      .replace(/data-entry-word="([^"]*)"/g, 'data-mdict-action="entry" data-mdict-entry="$1"')
      .replace(/data-sound-url="[^"]*"/g, `data-mdict-action="sound" data-mdict-resource="/assets/v2/${ASSET_CAPABILITY}"`)
  }
  // Keep the large-entry checks runnable in CI without redistributing a dictionary.
  const senses = Array.from({ length: 260 }, (_, index) => `
    <section id="sense-${index}" class="sense-${index % 90}">
      <b>Section ${index + 1}</b>
      <p>${'<span>Definition and example.</span>'.repeat(13)}</p>
      <a href="#" data-mdict-action="entry" data-mdict-entry="wrong">See also</a>
      <a href="#" data-mdict-action="sound" data-mdict-resource="/assets/v2/${ASSET_CAPABILITY}">Pronunciation</a>
    </section>`).join('')
  return `<style>html, body { background-color: white } .headword { color: red }</style>
    <article><h1 class="headword">right</h1>${senses}
    <table><tbody><tr><th>Form</th><td>adjective</td></tr></tbody></table></article>`
}

browserTest('complex corpus fixture preserves native complexity and the safe boundary', async (page, url) => {
  const complexEntry = entry({
    sourceId: 'src_oald',
    revision: 'rev_oald_real_extract_001',
    entryId: 'entry_right_real',
    text: 'True or correct as a fact.',
    html: complexEntryHtml(),
  })
  const consoleErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))
  await page.setViewport({ width: 1440, height: 1000 })
  await installApi(page, url, [complexEntry])
  await page.goto(url.href)
  await search(page, 'right')

  await poll(() => page.$eval(quickSense, (element) => element.textContent)).toContain('First source sense · OALD 10')
  const frame = await sourceFrame(page, 'OALD 10: right')
  await expectCss(frame, 'h1.headword', 'color', 'rgb(255, 0, 0)')
  const shape = await frame.$eval('body', (body) => ({
    tags: body.querySelectorAll('*').length,
    ids: body.querySelectorAll('[id]').length,
    classes: new Set(Array.from(body.querySelectorAll('[class]')).flatMap((element) => Array.from(element.classList))).size,
    tables: body.querySelectorAll('table').length,
    entryLinks: body.querySelectorAll('[data-mdict-action="entry"]').length,
    soundLinks: body.querySelectorAll('[data-mdict-action="sound"]').length,
    sourceScripts: Array.from(body.querySelectorAll('script')).filter((script) => !script.textContent?.includes('mdict-native-v1')).length,
    inlineHandlers: Array.from(body.querySelectorAll('*')).reduce((count, element) =>
      count + Array.from(element.attributes).filter((attribute) => attribute.name.startsWith('on')).length, 0),
  }))
  expect(shape).toMatchObject({ tables: 1, sourceScripts: 0, inlineHandlers: 0 })
  expect(shape.tags).toBeGreaterThan(4_000)
  expect(shape.ids).toBeGreaterThan(250)
  expect(shape.classes).toBeGreaterThan(80)
  expect(shape.entryLinks).toBeGreaterThan(150)
  expect(shape.soundLinks).toBeGreaterThan(200)

  const fullSource = button('Full source view')
  await visible(page, fullSource)
  await click(page, fullSource)
  await visible(page, role('dialog', 'OALD 10 full source'))
  await click(page, button('Return to results'))
  await hasFocus(page, fullSource)

  await clickInFrame(frame, '[data-mdict-action="sound"]')
  await poll(() => page.evaluate(() => window.__playedUrls.length)).toBeGreaterThan(0)
  await click(page, button('Use dark workspace'))
  await expectCss(frame, 'html', 'background-color', 'rgb(255, 255, 255)')

  await page.setViewport({ width: 390, height: 844 })
  await visible(page, rightFrame)
  expect(await page.evaluate(() => ({
    scrollX: window.scrollX,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))).toEqual({ scrollX: 0, scrollWidth: 390, clientWidth: 390 })
  expect(consoleErrors).toEqual([])
})
