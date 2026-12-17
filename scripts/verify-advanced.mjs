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
const failures = [];
const assert = (condition, message) => {
  if (!condition) failures.push(message);
};

// Desktop flow
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`desktop: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`desktop: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.locator('#hint-close').click().catch(() => {});
  await page.locator('[data-speed="8"]').click();
  await page.waitForTimeout(3200);
  const panelOpen = await page.locator('#stats-panel').evaluate((el) => el.classList.contains('open'));
  if (!panelOpen) await page.locator('#stats-toggle').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'advanced-stats.png') });

  // Chart tabs and hover tooltip.
  await page.locator('[data-chart-mode="plants"]').click();
  await page.waitForTimeout(300);
  const legend = await page.locator('#chart-legend').innerText();
  assert(legend.includes('Grass') && legend.includes('Bushes'), 'Plant chart legend did not switch');
  await page.locator('[data-chart-mode="animals"]').click();
  const chartBox = await page.locator('#history-chart').boundingBox();
  if (chartBox) {
    await page.mouse.move(chartBox.x + chartBox.width * 0.7, chartBox.y + chartBox.height * 0.5);
    await page.waitForTimeout(250);
  }
  const tooltipVisible = await page.locator('#chart-tooltip').isVisible();
  assert(tooltipVisible, 'Chart tooltip did not appear on hover');
  await page.screenshot({ path: path.join(outDir, 'advanced-chart.png') });

  // Scroll panel to the lower sections.
  await page.locator('.panel-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, 'advanced-stats-bottom.png') });
  const events = await page.locator('.event-item').count();
  assert(events > 0, 'Field notes did not populate after simulated time');
  const vitalText = await page.locator('#vital-grid').innerText();
  assert(/\d/.test(vitalText), 'Vital statistics are empty');

  // Menu and guide.
  await page.locator('#menu-btn').click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, 'advanced-menu.png') });
  assert(await page.locator('#modal-backdrop').isVisible(), 'Menu modal did not open');
  await page.locator('[data-menu-action="help"]').click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, 'advanced-help.png') });
  const focusInModal = await page.evaluate(() => Boolean(document.querySelector('#modal')?.contains(document.activeElement)));
  assert(focusInModal, 'Focus was not trapped inside the modal');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  assert(await page.locator('#modal-backdrop').isHidden(), 'Escape did not close the modal');

  // Weather modal.
  await page.locator('#weather-chip').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, 'advanced-weather.png') });
  await page.locator('[data-weather-choice="rain"]').click();
  await page.waitForTimeout(700);
  const weatherText = await page.locator('#weather-chip-label').innerText();
  assert(weatherText === 'Rain', 'Weather control did not switch to rain');
  await page.screenshot({ path: path.join(outDir, 'advanced-rain.png') });

  // Wait for an autosave tick, then inspect local storage.
  await page.waitForTimeout(9000);
  const saveInfo = await page.evaluate(() => {
    const raw =
      localStorage.getItem('ecochain.save.v2.auto') ?? localStorage.getItem('ecochain.save.v1');
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      return { savedAt: data.savedAt, weather: data.weather, plants: data.plants.length, animals: data.animals.length, time: data.time };
    } catch {
      return null;
    }
  });
  assert(Boolean(saveInfo), 'No autosave appeared in localStorage');
  assert(saveInfo?.weather === 'rain', 'Autosave did not persist the selected weather');
  console.log('DESKTOP AUTOSAVE', JSON.stringify(saveInfo));

  await context.close();
}

// Mobile touch flow
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`mobile: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`mobile: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await page.locator('#hint-close').click().catch(() => {});
  await page.locator('#play-btn').click();
  await page.waitForTimeout(250);
  const rabbitBefore = Number(await page.locator('[data-species="rabbit"] .pop-meta strong').innerText());

  await page.locator('[data-tool="rabbit"]').click();
  const canvasBox = await page.locator('#game-canvas').boundingBox();
  if (canvasBox) await page.touchscreen.tap(canvasBox.width * 0.5, canvasBox.height * 0.48);
  await page.waitForTimeout(300);
  const rabbitAfter = Number(await page.locator('[data-species="rabbit"] .pop-meta strong').innerText());
  assert(rabbitAfter === rabbitBefore + 1, `Mobile tap placement failed (${rabbitBefore} -> ${rabbitAfter})`);

  // Pinch gesture should move the camera without throwing and without placing another organism.
  const client = await context.newCDPSession(page);
  const cx = 195;
  const cy = 400;
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: cx - 40, y: cy, id: 1 },
      { x: cx + 40, y: cy, id: 2 },
    ],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: cx - 90, y: cy, id: 1 },
      { x: cx + 90, y: cy, id: 2 },
    ],
  });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  const rabbitAfterPinch = Number(await page.locator('[data-species="rabbit"] .pop-meta strong').innerText());
  assert(rabbitAfterPinch === rabbitAfter, 'Pinch gesture placed an unintended organism');

  // Open the ecosystem sheet, scroll, and close.
  await page.locator('#stats-toggle').click();
  await page.waitForTimeout(450);
  const sheetBox = await page.locator('#stats-panel').boundingBox();
  assert(Boolean(sheetBox && sheetBox.y < 844 && sheetBox.y + sheetBox.height <= 844), 'Mobile stats sheet overflows viewport');
  await page.locator('.panel-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, 'advanced-mobile-sheet.png') });
  await page.locator('#stats-close').click();
  await page.waitForTimeout(250);

  // Weather from the mobile dock.
  await page.locator('[data-weather="fog"]').click();
  await page.waitForTimeout(700);
  const fogActive = await page.locator('[data-weather="fog"]').evaluate((el) => el.classList.contains('active'));
  assert(fogActive, 'Mobile fog weather did not become active');
  await page.screenshot({ path: path.join(outDir, 'advanced-mobile-fog.png') });

  // Open the disaster dialog and ensure it fits.
  await page.locator('#disaster-btn').click();
  await page.waitForTimeout(350);
  const modalBox = await page.locator('#modal').boundingBox();
  assert(Boolean(modalBox && modalBox.y >= 0 && modalBox.y + modalBox.height <= 844), 'Mobile modal overflows viewport');
  await page.screenshot({ path: path.join(outDir, 'advanced-mobile-disaster.png') });
  await page.keyboard.press('Escape');

  await context.close();
}

// Landscape control-scope check.
{
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const info = await page.evaluate(() => {
    const tools = Array.from(document.querySelectorAll('[data-tool]')).map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
    });
    const world = document.querySelector('#world-dock').getBoundingClientRect();
    const tool = document.querySelector('#tool-dock').getBoundingClientRect();
    const overlap = !(tool.right <= world.left || tool.left >= world.right || tool.bottom <= world.top || tool.top >= world.bottom);
    return { tools, overlap, allToolsVisible: tools.every((t) => t.x >= 0 && t.y >= 0 && t.right <= innerWidth && t.bottom <= innerHeight) };
  });
  assert(info.allToolsVisible, 'Landscape tool buttons extend outside the viewport');
  assert(!info.overlap, 'Landscape tool dock overlaps the world dock');
  await page.screenshot({ path: path.join(outDir, 'advanced-landscape.png') });
  await context.close();
}

console.log('FAILURES', JSON.stringify(failures, null, 2));
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
if (failures.length || errors.length) process.exitCode = 1;
