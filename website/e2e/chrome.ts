import { mkdir } from 'node:fs/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createServer } from 'vite'
import puppeteer, { type Browser, type Frame, type Page } from 'puppeteer-core'

let server: Awaited<ReturnType<typeof createServer>>
let browser: Browser
let baseUrl: URL

beforeAll(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  const address = server.httpServer?.address()
  if (!address || typeof address === 'string') throw new Error('Vite did not bind a TCP port')
  baseUrl = new URL(`http://127.0.0.1:${address.port}/app/`)
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome'),
    headless: true,
    pipe: true,
    defaultViewport: { width: 1280, height: 720 },
  })
})

afterAll(async () => {
  try {
    await browser?.close()
  } finally {
    await server?.close()
  }
})

export function browserTest(name: string, run: (page: Page, url: URL) => Promise<void>) {
  test(name, async () => {
    const context = await browser.createBrowserContext()
    try {
      const page = await context.newPage()
      page.setDefaultTimeout(6000)
      try {
        await run(page, baseUrl)
      } catch (error) {
        await mkdir('test-results', { recursive: true })
        await page.screenshot({ path: `test-results/${name.replaceAll(/[^a-z0-9]+/g, '-')}.png` })
          .catch((screenshotError: unknown) => console.warn('Failure screenshot unavailable:', screenshotError))
        throw error
      }
    } finally {
      await context.close()
    }
  })
}

export function role(roleName: string, name?: string) {
  return `::-p-aria([role=${JSON.stringify(roleName)}]${name ? `[name=${JSON.stringify(name)}]` : ''})`
}

export async function visible(scope: Page | Frame, selector: string) {
  const element = await scope.waitForSelector(selector, { visible: true })
  await element?.dispose()
}

export async function clickInFrame(frame: Frame, selector: string) {
  // An off-screen cross-origin frame can be throttled. Scroll its owner in
  // the parent first so the frame can run the selector's visibility check.
  const owner = await frame.frameElement()
  try {
    await owner?.scrollIntoView()
  } finally {
    await owner?.dispose()
  }
  await click(frame, selector)
}

export async function click(scope: Page | Frame, selector: string) {
  const element = await scope.waitForSelector(selector, { visible: true })
  if (!element) throw new Error(`Missing click target: ${selector}`)
  try {
    await element.scrollIntoView()
    await element.click()
  } finally {
    await element.dispose()
  }
}

export async function sourceFrame(page: Page, title: string) {
  const frame = await page.waitForSelector(`iframe[title=${JSON.stringify(title)}]`, { visible: true })
  if (!frame) throw new Error(`Missing iframe: ${title}`)
  const content = await frame.contentFrame()
  await frame.dispose()
  return content
}

export function poll<T>(check: () => T | Promise<T>) {
  return expect.poll(check, { timeout: 6000 })
}

export function expectCss(frame: Frame, selector: string, property: string, expected: string) {
  return poll(() => frame.$eval(selector, (element, property) =>
    getComputedStyle(element).getPropertyValue(property), property)).toBe(expected)
}
