import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { findChromiumExecutable } from './browser.mjs';

const browser = await chromium.launch({
  executablePath: findChromiumExecutable(),
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const url = process.env.ECOCHAIN_URL ?? 'http://127.0.0.1:4173/';
const outDir = path.resolve('screenshots');
mkdirSync(outDir, { recursive: true });
const errors = [];

const devices = [
  { name: 'tablet', width: 1024, height: 768, dpr: 1 },
  { name: 'phone-small', width: 320, height: 568, dpr: 2, mobile: true },
  { name: 'phone-landscape', width: 844, height: 390, dpr: 2, mobile: true },
  { name: 'desktop-wide', width: 1920, height: 1080, dpr: 1 },
];

for (const device of devices) {
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.dpr,
    isMobile: Boolean(device.mobile),
    hasTouch: Boolean(device.mobile),
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${device.name}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${device.name}: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, `responsive-${device.name}.png`), fullPage: false });
  const info = await page.evaluate(() => {
    const selectors = ['#topbar', '#tool-dock', '#world-dock', '#left-bottom', '#hint-card', '.stats-panel'];
    const boxes = Object.fromEntries(
      selectors.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return [selector, null];
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return [selector, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: style.display, visible: style.visibility !== 'hidden' && style.opacity !== '0' }];
      }),
    );
    const buttons = Array.from(document.querySelectorAll('button')).filter((button) => {
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const smallTargets = buttons
      .map((button) => {
        const rect = button.getBoundingClientRect();
        return { label: button.getAttribute('aria-label') || button.textContent?.trim().slice(0, 22), w: Math.round(rect.width), h: Math.round(rect.height) };
      })
      .filter((item) => item.w < 30 || item.h < 30);
    return {
      viewport: { w: innerWidth, h: innerHeight },
      boxes,
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      verticalOverflow: document.documentElement.scrollHeight > innerHeight,
      smallTargets,
      date: document.querySelector('#date-label')?.textContent,
    };
  });
  console.log(device.name, JSON.stringify(info, null, 2));
  // Open sheet on small layouts to catch overflow.
  if (device.width <= 1024) {
    await page.locator('#stats-toggle').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, `responsive-${device.name}-panel.png`), fullPage: false });
    await page.locator('#stats-close').click();
  }
  await context.close();
}

console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
if (errors.length) process.exitCode = 1;
