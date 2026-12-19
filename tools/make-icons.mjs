#!/usr/bin/env node
/** Renders public/icon.svg to the PNG sizes the web manifest and iOS need. */
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage()
const render = async (size, file, { maskable = false, radius = true } = {}) => {
  const inner = maskable ? Math.round(size * 0.8) : size
  const svgSized = svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `).replace(radius ? '' : 'rx="112"', '')
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<html><body style="margin:0;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:${maskable ? '#0f766e' : 'transparent'}">${svgSized}</body></html>`
  )
  await page.screenshot({ path: new URL(`../public/${file}`, import.meta.url).pathname, omitBackground: !maskable })
}
await render(192, 'icon-192.png')
await render(512, 'icon-512.png')
await render(512, 'icon-maskable-512.png', { maskable: true, radius: false })
await render(180, 'apple-touch-icon.png', { maskable: true, radius: false })
await browser.close()
console.log('icons written to public/')
