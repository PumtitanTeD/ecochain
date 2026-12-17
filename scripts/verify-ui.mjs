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
const consoleLogs = [];

async function preparePage(context, label) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${label} console: ${message.text()}`);
    if (message.type() === 'warning') consoleLogs.push(`${label} warn: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2200);
  return page;
}

const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const desktop = await preparePage(desktopContext, 'desktop');
await desktop.screenshot({ path: path.join(outDir, 'desktop-initial.png'), fullPage: false });

const desktopInfo = await desktop.evaluate(() => {
  const stats = document.querySelector('#stats-panel');
  const canvas = document.querySelector('#game-canvas');
  const toolCount = document.querySelectorAll('[data-tool]').length;
  return {
    title: document.title,
    bootGone: !document.querySelector('#boot-screen'),
    canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
    statsOpen: stats?.classList.contains('open') ?? false,
    toolCount,
    eventItems: document.querySelectorAll('.event-item').length,
    popRows: document.querySelectorAll('.pop-item').length,
    bodyScroll: { w: document.body.scrollWidth, h: document.body.scrollHeight },
    viewport: { w: innerWidth, h: innerHeight },
    date: document.querySelector('#date-label')?.textContent,
    clock: document.querySelector('#clock-label')?.textContent,
  };
});
console.log('DESKTOP INFO', JSON.stringify(desktopInfo, null, 2));

// Choose grass and make a couple of placements on the island.
await desktop.locator('[data-tool="grass"]').click();
const box = await desktop.locator('#game-canvas').boundingBox();
if (box) {
  await desktop.mouse.click(box.width * 0.46, box.height * 0.53);
  await desktop.waitForTimeout(250);
  await desktop.mouse.click(box.width * 0.52, box.height * 0.48);
}
await desktop.waitForTimeout(500);
await desktop.screenshot({ path: path.join(outDir, 'desktop-placed.png'), fullPage: false });

// Open the disaster dialog and trigger a drought.
await desktop.locator('#disaster-btn').click();
await desktop.waitForTimeout(450);
const modalVisible = await desktop.locator('#modal-backdrop').isVisible();
await desktop.screenshot({ path: path.join(outDir, 'desktop-disaster-modal.png'), fullPage: false });
if (modalVisible) {
  await desktop.locator('[data-disaster-type="drought"]').click();
  await desktop.waitForTimeout(900);
}
await desktop.screenshot({ path: path.join(outDir, 'desktop-drought.png'), fullPage: false });

// Exercise speed/pause and panel toggles.
await desktop.locator('#stats-toggle').click();
await desktop.waitForTimeout(400);
await desktop.screenshot({ path: path.join(outDir, 'desktop-panel-closed.png'), fullPage: false });
await desktop.locator('#stats-toggle').click();
await desktop.locator('#play-btn').click();
await desktop.waitForTimeout(300);
const pausedInfo = await desktop.evaluate(() => ({
  pausedLabel: document.querySelector('#play-btn')?.getAttribute('aria-label'),
  speedCycle: document.querySelector('#speed-cycle-label')?.textContent,
  modalHidden: document.querySelector('#modal-backdrop')?.hasAttribute('hidden'),
}));
console.log('INTERACTION INFO', JSON.stringify(pausedInfo, null, 2));

// Reload to verify autosave and local restore.
await desktop.waitForTimeout(1200);
await desktop.reload({ waitUntil: 'networkidle' });
await desktop.waitForTimeout(2200);
const restoredInfo = await desktop.evaluate(() => {
  const raw =
    localStorage.getItem('ecochain.save.v2.auto') ?? localStorage.getItem('ecochain.save.v1');
  return {
    date: document.querySelector('#date-label')?.textContent,
    weather: document.querySelector('#weather-chip-label')?.textContent,
    toast: Array.from(document.querySelectorAll('.toast')).map((toast) => toast.textContent?.trim()),
    savable: Boolean(raw),
    saveBytes: (raw ?? '').length,
  };
});
console.log('RESTORE INFO', JSON.stringify(restoredInfo, null, 2));
await desktop.screenshot({ path: path.join(outDir, 'desktop-restored.png'), fullPage: false });
await desktopContext.close();

const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
});
const mobile = await preparePage(mobileContext, 'mobile');
await mobile.screenshot({ path: path.join(outDir, 'mobile-initial.png'), fullPage: false });
const mobileInfo = await mobile.evaluate(() => {
  const canvas = document.querySelector('#game-canvas');
  const topbar = document.querySelector('#topbar');
  const toolDock = document.querySelector('#tool-dock');
  const worldDock = document.querySelector('#world-dock');
  const cameraPad = document.querySelector('.camera-pad');
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) };
  };
  return {
    viewport: { w: innerWidth, h: innerHeight },
    canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
    topbar: rect(topbar),
    toolDock: rect(toolDock),
    worldDock: rect(worldDock),
    cameraPad: rect(cameraPad),
    statsOpen: document.querySelector('#stats-panel')?.classList.contains('open'),
    weatherButtonVisible: getComputedStyle(document.querySelector('#weather-chip')).display,
    toolCount: document.querySelectorAll('[data-tool]').length,
    bodyScroll: { w: document.body.scrollWidth, h: document.body.scrollHeight },
  };
});
console.log('MOBILE INFO', JSON.stringify(mobileInfo, null, 2));

// Open ecosystem sheet, then weather sheet.
await mobile.locator('#stats-toggle').click();
await mobile.waitForTimeout(500);
await mobile.screenshot({ path: path.join(outDir, 'mobile-panel.png'), fullPage: false });
await mobile.locator('#stats-close').click();
await mobile.waitForTimeout(250);
await mobile.locator('[data-weather="rain"]').click();
await mobile.waitForTimeout(800);
await mobile.screenshot({ path: path.join(outDir, 'mobile-rain.png'), fullPage: false });

// Tap a creature tool and the island with touch.
await mobile.locator('[data-tool="rabbit"]').click();
const mbox = await mobile.locator('#game-canvas').boundingBox();
if (mbox) {
  await mobile.touchscreen.tap(mbox.width * 0.5, mbox.height * 0.48);
}
await mobile.waitForTimeout(500);
await mobile.screenshot({ path: path.join(outDir, 'mobile-tap.png'), fullPage: false });

console.log('ERRORS', JSON.stringify(errors, null, 2));
console.log('WARNINGS', JSON.stringify(consoleLogs.slice(0, 10), null, 2));
await browser.close();
if (errors.length > 0) process.exitCode = 1;
