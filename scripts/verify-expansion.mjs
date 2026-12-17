/**
 * EcoChain — Expansion Update 1 browser verification.
 *
 * Runs against `npm run preview` (or ECOCHAIN_URL) and exercises the expansion
 * DOM: grouped species tools, all eight manual disasters, food web, timeline,
 * save slots, trails, inspect/pin and placement, on desktop and a 390x844 phone.
 *
 * Run:  npm run build && npm run preview   (in another terminal)
 *       node scripts/verify-expansion.mjs
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { findChromiumExecutable } from './browser.mjs';

const baseUrl = process.env.ECOCHAIN_URL ?? 'http://127.0.0.1:4173/';
const outDir = path.resolve('screenshots');
mkdirSync(outDir, { recursive: true });

const failures = [];
const consoleErrors = [];
const warnings = [];
const selectorNotes = [];

const pass = (condition, message) => {
  if (!condition) failures.push(message);
  return Boolean(condition);
};

const note = (message) => selectorNotes.push(message);
const screenshot = async (page, name) => {
  try {
    await page.screenshot({ path: path.join(outDir, name), fullPage: false });
  } catch (error) {
    failures.push(`screenshot ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};

function watch(page, label) {
  page.on('pageerror', (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`${label} console: ${message.text()}`);
    if (message.type() === 'warning') warnings.push(`${label} warn: ${message.text()}`);
  });
}

async function openPage(context, label) {
  const page = await context.newPage();
  watch(page, label);
  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.waitForTimeout(1600);
  await page.locator('#hint-close').click({ timeout: 800 }).catch(() => {});
  return page;
}

async function newCleanContext(browser, options) {
  const context = await browser.newContext(options);
  await context.addInitScript(() => {
    try {
      window.localStorage.clear();
    } catch {
      // Storage can be blocked; the page still boots with a fresh island.
    }
  });
  return context;
}

/** Waits for a selector and records a clear failure instead of throwing. */
async function see(page, selector, label, timeout = 5000) {
  try {
    const locator = page.locator(selector).first();
    await locator.waitFor({ state: 'visible', timeout });
    return locator;
  } catch {
    note(`missing selector: ${selector}`);
    failures.push(`${label}: no visible match for ${selector} within ${timeout}ms`);
    return null;
  }
}

async function waitForToast(page, pattern, timeout = 6000) {
  try {
    await page.waitForFunction(
      (source) => {
        const regex = new RegExp(source, 'i');
        return Array.from(document.querySelectorAll('#toast-stack .toast')).some((el) =>
          regex.test(el.textContent ?? ''),
        );
      },
      pattern.source,
      { timeout },
    );
    return true;
  } catch {
    const toasts = await page
      .locator('#toast-stack .toast')
      .allInnerTexts()
      .catch(() => []);
    note(`toast /${pattern.source}/ absent; saw ${JSON.stringify(toasts)}`);
    return false;
  }
}

async function ensureStatsOpen(page) {
  const open = await page.evaluate(() =>
    Boolean(document.querySelector('#stats-panel')?.classList.contains('open')),
  );
  if (!open) {
    await page.locator('#stats-toggle').click().catch(() => {});
    await page
      .waitForFunction(
        () => Boolean(document.querySelector('#stats-panel')?.classList.contains('open')),
        null,
        { timeout: 3000 },
      )
      .catch(() => {});
  }
  return page.evaluate(() => Boolean(document.querySelector('#stats-panel')?.classList.contains('open')));
}

async function closeModal(page) {
  const closer = page.locator('#modal [data-modal-close]').first();
  if (await closer.count()) {
    await closer.click({ timeout: 2000 }).catch(() => {});
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
  await page.locator('#modal-backdrop').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

const SPECIES_TOOLS = [
  ['tree', /Tall tree/i],
  ['mushroom', /Mushroom/i],
  ['elephant', /Elephant/i],
  ['tiger', /Tiger/i],
  ['bear', /Bear/i],
  ['snake', /Snake/i],
  ['crocodile', /Crocodile/i],
  ['seedbird', /Seedbird/i],
  ['hawk', /Hawk/i],
];

async function verifySpeciesTools(page, label) {
  const toolCount = await page.locator('#life-tools [data-tool]').count();
  pass(toolCount === 14, `${label}: expected 14 grouped species tools, found ${toolCount}`);

  for (const [id, namePattern] of SPECIES_TOOLS) {
    let button = page.locator(`#life-tools [data-tool="${id}"]`);
    if ((await button.count()) === 0) {
      button = page.locator('#life-tools').getByRole('button', { name: namePattern });
      if ((await button.count()) > 0) note(`${label}: ${id} found by accessible name, not data-tool`);
    }
    pass((await button.count()) > 0, `${label}: species tool "${id}" is absent from the DOM`);
  }

  const groupCount = await page.locator('#life-tools .tool-group-block').count();
  const groupLabels = await page
    .locator('#life-tools .tool-group-label')
    .allInnerTexts()
    .catch(() => []);
  const joined = groupLabels.join(' | ');
  pass(groupCount >= 5, `${label}: expected grouped tool blocks (Flora/Fungi/Herbivores/Predators/Birds), found ${groupCount}`);
  for (const group of ['Flora', 'Fungi', 'Herbivore', 'Predator', 'Bird']) {
    pass(new RegExp(group, 'i').test(joined), `${label}: missing "${group}" tool group label (saw: ${joined || 'none'})`);
  }
  return { toolCount, groupCount, groupLabels };
}

// ── Desktop ──────────────────────────────────────────────────────────

const browser = await chromium.launch({
  executablePath: findChromiumExecutable(),
  headless: true,
  args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'],
});

const desktopContext = await newCleanContext(browser, {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const desktop = await openPage(desktopContext, 'desktop');
const desktopInfo = await desktop.evaluate(() => ({
  title: document.title,
  bootGone: !document.querySelector('#boot-screen'),
  canvas: (() => {
    const canvas = document.querySelector('#game-canvas');
    return canvas ? { width: canvas.width, height: canvas.height } : null;
  })(),
  statsOpen: Boolean(document.querySelector('#stats-panel')?.classList.contains('open')),
  disasterHidden: Boolean(document.querySelector('#active-disaster')?.hidden),
  date: document.querySelector('#date-label')?.textContent ?? null,
  speciesRows: document.querySelectorAll('.pop-item[data-species]').length,
}));
console.log('DESKTOP INFO', JSON.stringify(desktopInfo, null, 2));
pass(Boolean(desktopInfo.bootGone), 'desktop: boot screen never left the page');
pass(desktopInfo.speciesRows === 14, `desktop: expected 14 population rows, found ${desktopInfo.speciesRows}`);
await screenshot(desktop, 'expansion-desktop-initial.png');

const desktopTools = await verifySpeciesTools(desktop, 'desktop');
console.log('DESKTOP TOOLS', JSON.stringify(desktopTools, null, 2));
await screenshot(desktop, 'expansion-desktop-tools.png');

// Pause time so placed animals stay under the pointer for the inspect test.
const playLabel = await desktop.locator('#play-btn').getAttribute('aria-label');
if (playLabel && /pause/i.test(playLabel)) {
  await desktop.locator('#play-btn').click();
  await desktop.waitForTimeout(200);
}
const pausedLabel = await desktop.locator('#play-btn').getAttribute('aria-label');
pass(Boolean(pausedLabel && /resume|paused/i.test(pausedLabel)), `desktop: play button did not switch to paused (aria-label: ${pausedLabel})`);

// Place a new species through the dock and confirm the population count rises.
const canvasBox = await desktop.locator('#game-canvas').boundingBox();
if (!canvasBox) {
  failures.push('desktop: game canvas has no bounding box');
} else {
  const cx = canvasBox.x + canvasBox.width * 0.5;
  const cy = canvasBox.y + canvasBox.height * 0.56;

  const elephantBefore = Number(
    await desktop.locator('.pop-item[data-species="elephant"] .pop-meta strong').innerText(),
  );
  await desktop.locator('#life-tools [data-tool="elephant"]').click();
  await desktop.mouse.click(cx, cy);
  await desktop.waitForTimeout(400);
  const elephantAfter = Number(
    await desktop.locator('.pop-item[data-species="elephant"] .pop-meta strong').innerText(),
  );
  pass(elephantAfter === elephantBefore + 1, `desktop: placing an elephant did not change the count (${elephantBefore} -> ${elephantAfter})`);

  const rabbitBefore = Number(
    await desktop.locator('.pop-item[data-species="rabbit"] .pop-meta strong').innerText(),
  );
  await desktop.locator('#life-tools [data-tool="rabbit"]').click();
  const rabbitX = cx + 35;
  const rabbitY = cy + 25;
  await desktop.mouse.click(rabbitX, rabbitY);
  await desktop.waitForTimeout(400);
  const rabbitAfter = Number(
    await desktop.locator('.pop-item[data-species="rabbit"] .pop-meta strong').innerText(),
  );
  pass(rabbitAfter === rabbitBefore + 1, `desktop: placing a rabbit did not change the count (${rabbitBefore} -> ${rabbitAfter})`);
  await screenshot(desktop, 'expansion-desktop-placed.png');

  // Pin the placed rabbit with the inspect tool. Placement may snap a short way,
  // so probe a small grid around the click point until the detail sheet opens.
  await desktop.locator('#utility-tools [data-tool="inspect"]').click();
  let pinned = false;
  for (const offset of [0, 14, -14, 28, -28, 42, -42, 56, -56]) {
    const offsets = [
      [offset, 0],
      [0, offset],
      [offset, offset],
      [offset, -offset],
    ];
    for (const [dx, dy] of offsets) {
      await desktop.mouse.click(rabbitX + dx, rabbitY + dy);
      await desktop.waitForTimeout(90);
      const open = await desktop.evaluate(
        () => Boolean(document.querySelector('#inspect-detail') && !document.querySelector('#inspect-detail').hidden),
      );
      if (open) {
        pinned = true;
        break;
      }
    }
    if (pinned) break;
  }
  pass(pinned, 'desktop: clicking with the inspect tool never opened the pinned detail panel');
  if (pinned) {
    const detail = await desktop.evaluate(() => ({
      title: document.querySelector('#detail-title')?.textContent ?? null,
      sub: document.querySelector('#detail-sub')?.textContent ?? null,
      rows: document.querySelectorAll('#detail-grid dt').length,
      energy: document.querySelector('[data-meter="energy"] .meter-value')?.textContent ?? null,
      traits: document.querySelectorAll('#detail-traits .chip').length,
    }));
    console.log('DESKTOP INSPECT', JSON.stringify(detail, null, 2));
    pass(/Rabbit/i.test(detail.title ?? ''), `desktop: pinned detail title is not the rabbit (${detail.title})`);
    pass(detail.rows >= 8, `desktop: pinned detail has too few rows (${detail.rows})`);
    pass(/%/.test(detail.energy ?? ''), `desktop: pinned energy meter is empty (${detail.energy})`);
    pass(detail.traits > 0, 'desktop: pinned detail has no traits');
    await screenshot(desktop, 'expansion-desktop-inspect.png');
    await desktop.locator('#detail-close').click().catch(() => {});
  }
}

// Food web modal.
const statsOpen = await ensureStatsOpen(desktop);
pass(statsOpen, 'desktop: ecosystem panel could not be opened for panel tools');
const foodWebButton = await see(desktop, '#panel-foodweb', 'desktop food web button');
if (foodWebButton) {
  await foodWebButton.click();
  const fwRoot = await see(desktop, '#foodweb-root', 'desktop food web root');
  if (fwRoot) {
    try {
      await desktop.waitForFunction(
        () => document.querySelectorAll('#foodweb-root .fw-node[data-species]').length === 14,
        null,
        { timeout: 5000 },
      );
    } catch {
      note('food web did not reach 14 nodes');
    }
    const nodeCount = await desktop.locator('#foodweb-root .fw-node[data-species]').count();
    const linkCount = await desktop.locator('#foodweb-root .fw-link').count();
    console.log('FOOD WEB', JSON.stringify({ nodeCount, linkCount }));
    pass(nodeCount === 14, `desktop: food web rendered ${nodeCount} nodes, expected 14`);
    pass(linkCount > 0, 'desktop: food web rendered no links');

    const wolfNode = desktop.locator('#foodweb-root .fw-node[data-species="wolf"]');
    if ((await wolfNode.count()) > 0) {
      await wolfNode.hover();
      await desktop.waitForTimeout(250);
      const tooltipVisible = await desktop.locator('#foodweb-root .fw-tooltip').isVisible().catch(() => false);
      pass(tooltipVisible, 'desktop: hovering a food-web node did not show the tooltip');
      await wolfNode.click();
      await desktop.waitForTimeout(250);
      const detailText = await desktop.locator('#foodweb-root .fw-detail').innerText().catch(() => '');
      pass(/Wolf/i.test(detailText), `desktop: clicking the wolf node did not pin its detail (${detailText.slice(0, 80)})`);
      pass(/Links/i.test(detailText), 'desktop: food-web detail does not list links');
    } else {
      failures.push('desktop: food web is missing the wolf node');
    }
    await screenshot(desktop, 'expansion-desktop-foodweb.png');
  }
  await closeModal(desktop);
}

// Timeline modal.
const timelineButton = await see(desktop, '#panel-timeline', 'desktop timeline button');
if (timelineButton) {
  await timelineButton.click();
  const timelineRoot = await see(desktop, '#timeline-root', 'desktop timeline root');
  if (timelineRoot) {
    await desktop.waitForTimeout(350);
    const items = await desktop.locator('#timeline-root .timeline-item').count();
    const chips = await desktop.locator('#timeline-root .timeline-chip').count();
    console.log('TIMELINE', JSON.stringify({ items, chips }));
    pass(items > 0, 'desktop: timeline modal has no field-note entries');
    pass(chips >= 5, `desktop: timeline shows ${chips} filter chips, expected several`);
    const natureChip = desktop.locator('#timeline-root .timeline-chip[data-filter="nature"]');
    if ((await natureChip.count()) > 0) {
      await natureChip.click();
      const pressed = await natureChip.getAttribute('aria-pressed');
      pass(pressed === 'true', 'desktop: timeline filter chip did not activate');
    }
    await screenshot(desktop, 'expansion-desktop-timeline.png');
  }
  await closeModal(desktop);
}

// Save slots: save slot1 and load it again.
await desktop.locator('#menu-btn').click();
const saveMenuItem = await see(desktop, '#modal [data-menu-action="save"]', 'desktop Save & load menu entry');
if (saveMenuItem) {
  await saveMenuItem.click();
  const saveRoot = await see(desktop, '#save-root', 'desktop save slots root');
  if (saveRoot) {
    await desktop.waitForTimeout(350);
    const slotCount = await desktop.locator('#save-root .save-slot').count();
    pass(slotCount === 4, `desktop: expected 4 save slots (auto + 3), found ${slotCount}`);
    const slot1 = desktop.locator('#save-root .save-slot[data-slot="slot1"]');
    pass((await slot1.count()) > 0, 'desktop: manual slot1 is missing');
    if ((await slot1.count()) > 0) {
      await slot1.locator('[data-action="save"]').click();
      const saved = await waitForToast(desktop, /saved to slot 1/i);
      pass(saved, 'desktop: saving slot1 did not confirm with a toast');
      await desktop.waitForTimeout(300);
      const hasSave = await desktop.evaluate(() =>
        Boolean(document.querySelector('#save-root .save-slot[data-slot="slot1"]')?.classList.contains('has-save')),
      );
      pass(hasSave, 'desktop: slot1 does not show as occupied after saving');
      await screenshot(desktop, 'expansion-desktop-saves.png');

      const loadButton = slot1.locator('[data-action="load"]');
      const disabled = await loadButton.isDisabled().catch(() => true);
      pass(!disabled, 'desktop: slot1 Load button stayed disabled after saving');
      if (!disabled) {
        await loadButton.click();
        pass(await waitForToast(desktop, /save loaded/i), 'desktop: loading slot1 did not confirm with a toast');
      }
    }
  }
  await closeModal(desktop);
}

// Trails toggle from the ecosystem panel.
if (await ensureStatsOpen(desktop)) {
  const trails = desktop.locator('#panel-trails');
  const initial = await trails.getAttribute('aria-pressed');
  await trails.click();
  await desktop.waitForTimeout(350);
  const on = await trails.getAttribute('aria-pressed');
  pass(on === 'true' && initial !== 'true', `desktop: trails toggle did not turn on (${initial} -> ${on})`);
  pass(await waitForToast(desktop, /trails are on/i), 'desktop: no toast for turning trails on');
  await trails.click();
  await desktop.waitForTimeout(350);
  const off = await trails.getAttribute('aria-pressed');
  pass(off === 'false', `desktop: trails toggle did not turn off (${off})`);
  pass(await waitForToast(desktop, /trails are off/i), 'desktop: no toast for turning trails off');
}
await screenshot(desktop, 'expansion-desktop-trails.png');
await desktopContext.close();

// ── All eight disasters, each on a clean island ──────────────────────

const DISASTERS = [
  ['fire', 'Wildfire', /wildfire/i],
  ['drought', 'Drought', /drought/i],
  ['flood', 'Flood', /flood|waters rise/i],
  ['disease', 'Disease', /sickness|disease/i],
  ['heat', 'Heatwave', /heat/i],
  ['cold', 'Cold snap', /cold/i],
  ['landslide', 'Landslide', /landslide/i],
  ['earthquake', 'Earthquake', /earthquake/i],
];

for (const [type, friendlyName, toastPattern] of DISASTERS) {
  const context = await newCleanContext(browser, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await openPage(context, `disaster-${type}`);
  const disasterHiddenBefore = await page.evaluate(
    () => Boolean(document.querySelector('#active-disaster')?.hidden),
  );
  pass(disasterHiddenBefore, `${type}: a disaster banner was already active on a fresh island`);

  const opened = await page
    .locator('#disaster-btn')
    .click({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  pass(opened, `${type}: could not open the disaster dialog`);
  const modal = await see(page, '#modal-backdrop', `${type} disaster modal`, 4000);
  if (opened && modal) {
    let card = page.locator(`#modal [data-disaster-type="${type}"]`);
    if ((await card.count()) === 0) {
      card = page.locator('#modal').getByRole('button', { name: new RegExp(friendlyName, 'i') });
      if ((await card.count()) > 0) note(`${type}: disaster card found by accessible name, not data-disaster-type`);
    }
    pass((await card.count()) > 0, `${type}: disaster card is missing from the dialog`);
    if ((await card.count()) > 0) {
      await card.first().click();
      const banner = await see(page, '#active-disaster', `${type} disaster banner`, 5000);
      let bannerText = '';
      if (banner) {
        await page
          .waitForFunction(
            () => Boolean(document.querySelector('#active-disaster') && !document.querySelector('#active-disaster').hidden),
            null,
            { timeout: 5000 },
          )
          .catch(() => {});
        bannerText = (await page.locator('#active-disaster').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        pass(
          new RegExp(friendlyName.replace(' ', '\\s*'), 'i').test(bannerText),
          `${type}: banner text does not name the disaster (${bannerText})`,
        );
      }
      const toastOk = await waitForToast(page, toastPattern);
      pass(toastOk, `${type}: no disaster toast appeared`);
      console.log(`DISASTER ${type}`, JSON.stringify({ banner: bannerText, toast: toastOk }));
      await page.waitForTimeout(400);
      await screenshot(page, `expansion-desktop-disaster-${type}.png`);
    }
  }
  await context.close();
}

// ── Mobile 390×844 ──────────────────────────────────────────────────

const mobileContext = await newCleanContext(browser, {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
});
const mobile = await openPage(mobileContext, 'mobile');
const mobileInfo = await mobile.evaluate(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  return {
    viewport: { w: innerWidth, h: innerHeight },
    toolCount: document.querySelectorAll('#life-tools [data-tool]').length,
    toolDock: rect('#tool-dock'),
    worldDock: rect('#world-dock'),
    bodyScroll: { w: document.body.scrollWidth, h: document.body.scrollHeight },
  };
});
console.log('MOBILE INFO', JSON.stringify(mobileInfo, null, 2));
pass(!mobileInfo.toolDock || mobileInfo.toolDock.h <= 844, 'mobile: tool dock is taller than the viewport');
await screenshot(mobile, 'expansion-mobile-initial.png');
const mobileTools = await verifySpeciesTools(mobile, 'mobile');
console.log('MOBILE TOOLS', JSON.stringify(mobileTools, null, 2));
await screenshot(mobile, 'expansion-mobile-tools.png');

// Food web through the ecosystem sheet.
await mobile.locator('#stats-toggle').click();
await mobile.waitForTimeout(500);
pass(
  await mobile.evaluate(() => Boolean(document.querySelector('#stats-panel')?.classList.contains('open'))),
  'mobile: ecosystem sheet did not open',
);
await screenshot(mobile, 'expansion-mobile-panel.png');
const mobileFoodWeb = mobile.locator('#panel-foodweb');
if ((await mobileFoodWeb.count()) > 0) {
  await mobileFoodWeb.click();
  await mobile.locator('#foodweb-root').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  await mobile.waitForTimeout(600);
  const mobileNodes = await mobile.locator('#foodweb-root .fw-node[data-species]').count();
  const mobileLinks = await mobile.locator('#foodweb-root .fw-link').count();
  console.log('MOBILE FOOD WEB', JSON.stringify({ mobileNodes, mobileLinks }));
  pass(mobileNodes === 14, `mobile: food web rendered ${mobileNodes} nodes, expected 14`);
  pass(mobileLinks > 0, 'mobile: food web rendered no links');
  await screenshot(mobile, 'expansion-mobile-foodweb.png');
  await closeModal(mobile);
} else {
  failures.push('mobile: food web panel button is missing');
}
await mobile.locator('#stats-close').click().catch(() => {});
await mobile.waitForTimeout(300);

// A disaster on the phone as well.
const mobileDisasterOpened = await mobile
  .locator('#disaster-btn')
  .scrollIntoViewIfNeeded()
  .then(() => mobile.locator('#disaster-btn').click({ timeout: 3000 }))
  .then(() => true)
  .catch(() => false);
pass(mobileDisasterOpened, 'mobile: could not open the disaster dialog');
if (mobileDisasterOpened) {
  await mobile.locator('#modal-backdrop').waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
  const drought = mobile.locator('#modal [data-disaster-type="drought"]');
  if ((await drought.count()) > 0) {
    await drought.click();
    await mobile.locator('#active-disaster').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    const mobileBanner = await mobile.locator('#active-disaster').innerText().catch(() => '');
    pass(/drought/i.test(mobileBanner), `mobile: drought banner did not appear (${mobileBanner})`);
    await screenshot(mobile, 'expansion-mobile-disaster.png');
  } else {
    failures.push('mobile: drought disaster card is missing');
  }
}
await mobileContext.close();

// ── Report ──────────────────────────────────────────────────────────

await browser.close();
console.log('SELECTOR NOTES', JSON.stringify(selectorNotes, null, 2));
console.log('WARNINGS', JSON.stringify(warnings.slice(0, 10), null, 2));
console.log('FAILURES', JSON.stringify(failures, null, 2));
console.log('ERRORS', JSON.stringify(consoleErrors, null, 2));
if (failures.length > 0 || consoleErrors.length > 0) process.exitCode = 1;
else console.log('EXPANSION UI VERIFY: PASS');
