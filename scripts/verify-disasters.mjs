import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { findChromiumExecutable } from './browser.mjs';

const chromePath = findChromiumExecutable();
const url = process.env.ECOCHAIN_URL ?? 'http://127.0.0.1:4173/';
const outDir = path.resolve('screenshots');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [];

for (const type of ['fire', 'flood', 'disease', 'drought']) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${type}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${type}: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await page.locator('#hint-close').click().catch(() => {});
  await page.locator('#stats-close').click().catch(() => {});
  await page.locator('[data-speed="8"]').click();
  await page.locator('#disaster-btn').click();
  await page.waitForTimeout(300);
  await page.locator(`[data-disaster-type="${type}"]`).click();
  const wait = type === 'fire' ? 4200 : type === 'flood' ? 5200 : type === 'drought' ? 3300 : 2800;
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(outDir, `disaster-${type}.png`), fullPage: false });
  const info = await page.evaluate(() => ({
    banner: document.querySelector('#active-disaster:not([hidden])')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    counts: Array.from(document.querySelectorAll('.pop-item')).map((row) => ({
      name: row.querySelector('.pop-name')?.textContent,
      count: row.querySelector('.pop-meta strong')?.textContent,
    })),
    date: document.querySelector('#date-label')?.textContent,
    events: Array.from(document.querySelectorAll('.event-item p')).slice(0, 4).map((el) => el.textContent),
  }));
  console.log(type.toUpperCase(), JSON.stringify(info));
  await context.close();
}

console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
if (errors.length) process.exitCode = 1;
