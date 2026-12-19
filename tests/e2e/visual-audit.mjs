import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const EXTENSION_PATH = resolve(process.cwd(), '.output/chrome-mv3');
const SCREENSHOT_DIR = '/tmp/glossa-visual';
const CHROMIUM_EXEC =
  process.env.CHROMIUM_PATH ||
  '/home/hyphon/.cache/ms-playwright/chromium-1229/chrome-linux64/chrome';

assert(existsSync(EXTENSION_PATH), `Missing build at ${EXTENSION_PATH}. Run npm run build first.`);
assert(existsSync(CHROMIUM_EXEC), `Missing Chromium binary at ${CHROMIUM_EXEC}`);
mkdirSync(SCREENSHOT_DIR, { recursive: true });

function startTestServer() {
  const html = `<!doctype html>
<html lang="en" style="font-size: 10px;">
<head>
  <meta charset="utf-8" />
  <title>Glossa Visual Stress Test Page</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 48px; min-height: 2400px; background: #141923; color: #e2e8f0; font-size: 18px; line-height: 1.8; }
    p { max-width: 720px; margin-bottom: 24px; }
  </style>
</head>
<body>
  <p id="en-para">The word <span id="w-ephemeral">ephemeral</span> describes something lasting a very short time, while <span id="w-pragmatic">pragmatic</span> means dealing with things sensibly.</p>
  <p id="zh-para">在<span id="w-zh">学习</span>中文和自然语言处理时，词典非常有用。</p>
  <p id="ja-para">毎日日本語を<span id="w-ja">勉強</span>しています。</p>
</body>
</html>`;

  return new Promise((resolveServer) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({ server, url: `http://127.0.0.1:${addr.port}/test.html` });
    });
  });
}

function rectsOverlap(a, b, tolerance = 0.5) {
  return (
    a.left < b.right - tolerance &&
    a.right > b.left + tolerance &&
    a.top < b.bottom - tolerance &&
    a.bottom > b.top + tolerance
  );
}

async function main() {
  const { server, url: testPageUrl } = await startTestServer();
  const userDataDir = `/tmp/glossa-chrome-profile-${Date.now()}`;
  const failures = [];
  const check = (name, cond, detail = '') => {
    if (cond) {
      console.log(`  ✔ ${name}${detail ? ` (${detail})` : ''}`);
    } else {
      console.error(`  ✖ ${name}${detail ? ` — ${detail}` : ''}`);
      failures.push(`${name}: ${detail}`);
    }
  };

  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROMIUM_EXEC,
    headless: false,
    viewport: { width: 1280, height: 860 },
    args: [
      '--headless=new',
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-gpu',
    ],
  });

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    }
    const extId = new URL(sw.url()).hostname;
    console.log(`Loaded Glossa MV3 extension: chrome-extension://${extId}`);

    await new Promise((r) => setTimeout(r, 1200));

    // =========================================================================
    // 1. SETTINGS PAGE AUDIT (All 4 tabs width uniformity + dropdown geometry)
    // =========================================================================
    console.log('\n[1/4] Auditing Settings Page (settings.html)…');
    const settingsPage = await context.newPage();
    await settingsPage.goto(`chrome-extension://${extId}/settings.html`, { waitUntil: 'networkidle' });
    await settingsPage.waitForSelector('nav button');

    await settingsPage.getByRole('button', { name: 'Dark', exact: true }).click();
    await settingsPage.waitForTimeout(250);

    const settingsCarets = await settingsPage.evaluate(() => {
      const bodyCaret = getComputedStyle(document.body).caretColor;
      const inp = document.querySelector('input[type="text"]');
      const inputCaret = inp ? getComputedStyle(inp).caretColor : 'none';
      return { bodyCaret, inputCaret };
    });
    check(
      'Settings caret hygiene',
      settingsCarets.bodyCaret === 'rgba(0, 0, 0, 0)' && settingsCarets.inputCaret !== 'rgba(0, 0, 0, 0)',
      `body=${settingsCarets.bodyCaret}, input=${settingsCarets.inputCaret}`,
    );

    const tabNames = ['General', 'Providers', 'Offline Dictionaries', 'Sync'];
    const cardBoxes = {};
    for (const tabName of tabNames) {
      await settingsPage.locator('nav button', { hasText: tabName }).click();
      await settingsPage.waitForTimeout(200);
      const box = await settingsPage.evaluate(() => {
        const card = document.querySelector('aside + div');
        const inner = card?.firstElementChild;
        const cRect = card?.getBoundingClientRect();
        const iRect = inner?.getBoundingClientRect();
        return {
          cardLeft: cRect?.left ?? 0,
          cardWidth: cRect?.width ?? 0,
          innerWidth: iRect?.width ?? 0,
        };
      });
      cardBoxes[tabName] = box;
      const slug = tabName.toLowerCase().replace(/\s+/g, '-');
      await settingsPage.screenshot({ path: `${SCREENSHOT_DIR}/settings-${slug}-dark.png` });
    }

    const widths = Object.values(cardBoxes).map((b) => b.cardWidth);
    const innerWidths = Object.values(cardBoxes).map((b) => b.innerWidth);
    const lefts = Object.values(cardBoxes).map((b) => b.cardLeft);
    check(
      'Settings Card width identical across all 4 tabs',
      Math.max(...widths) - Math.min(...widths) <= 1,
      JSON.stringify(cardBoxes),
    );
    check(
      'Settings inner content width identical across all 4 tabs',
      Math.max(...innerWidths) - Math.min(...innerWidths) <= 1,
      `innerWidths=${innerWidths.join(',')}`,
    );
    check(
      'Settings horizontal position stable (no scrollbar jump)',
      Math.max(...lefts) - Math.min(...lefts) <= 1,
      `lefts=${lefts.join(',')}`,
    );

    await settingsPage.locator('nav button', { hasText: 'General' }).click();
    await settingsPage.waitForTimeout(150);
    const langTrigger = settingsPage.getByRole('combobox', { name: 'Default target language' });
    const trigBox = await langTrigger.boundingBox();
    await langTrigger.click();
    await settingsPage.waitForTimeout(200);
    const popupBox = await settingsPage.locator('[role="listbox"]').boundingBox();
    await settingsPage.screenshot({ path: `${SCREENSHOT_DIR}/settings-dropdown-dark.png` });
    await settingsPage.keyboard.press('Escape');

    check(
      'Settings dropdown opens literally BELOW trigger (not overlaying)',
      Boolean(trigBox && popupBox && popupBox.y >= trigBox.y + trigBox.height - 1),
      `triggerBottom=${(trigBox?.y ?? 0) + (trigBox?.height ?? 0)}, popupTop=${popupBox?.y}`,
    );
    check(
      'Settings dropdown flush left-aligned with trigger',
      Boolean(trigBox && popupBox && Math.abs(popupBox.x - trigBox.x) <= 2),
      `triggerX=${trigBox?.x}, popupX=${popupBox?.x}`,
    );
    check(
      'Settings dropdown exact same width as trigger',
      Boolean(trigBox && popupBox && Math.abs(popupBox.width - trigBox.width) <= 2),
      `triggerW=${trigBox?.width}, popupW=${popupBox?.width}`,
    );

    await settingsPage.getByRole('button', { name: 'Light', exact: true }).click();
    await settingsPage.waitForTimeout(200);
    await settingsPage.screenshot({ path: `${SCREENSHOT_DIR}/settings-general-light.png` });
    await settingsPage.getByRole('button', { name: 'Dark', exact: true }).click();
    await settingsPage.waitForTimeout(150);

    // =========================================================================
    // 2. POPUP PAGE AUDIT (popup.html)
    // =========================================================================
    console.log('\n[2/4] Auditing Popup Page (popup.html)…');
    const popupPage = await context.newPage();
    await popupPage.setViewportSize({ width: 400, height: 560 });
    await popupPage.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'networkidle' });
    await popupPage.fill('input[type="text"]', 'ephemeral');
    await popupPage.getByRole('button', { name: 'Look up' }).click();
    await popupPage.waitForSelector('h3:has-text("ephemeral")', { timeout: 6000 });
    await popupPage.waitForTimeout(250);

    await popupPage.getByRole('button', { name: /Save/i }).click();
    await popupPage.waitForTimeout(250);
    await popupPage.screenshot({ path: `${SCREENSHOT_DIR}/popup-dict-dark.png` });

    const popupFooterText = await popupPage.locator('main').innerText();
    check(
      'No duplicate "(Offline)" or "(On-Device)" in provider indicator',
      !popupFooterText.includes('(Offline)') && !popupFooterText.includes('(On-Device)'),
      'clean locality badge',
    );

    // =========================================================================
    // 3. VOCABULARY PAGE AUDIT (vocabulary.html)
    // =========================================================================
    console.log('\n[3/4] Auditing Vocabulary Page (vocabulary.html)…');
    const vocabPage = await context.newPage();
    await vocabPage.goto(`chrome-extension://${extId}/vocabulary.html`, { waitUntil: 'networkidle' });
    await vocabPage.waitForSelector('text=ephemeral', { timeout: 5000 });
    await vocabPage.waitForTimeout(200);
    await vocabPage.screenshot({ path: `${SCREENSHOT_DIR}/vocabulary-dark.png` });

    const vocabFilterTrigger = vocabPage.getByRole('combobox', { name: 'Filter by language' });
    const vfTrig = await vocabFilterTrigger.boundingBox();
    await vocabFilterTrigger.click();
    await vocabPage.waitForTimeout(150);
    const vfPop = await vocabPage.locator('[role="listbox"]').boundingBox();
    check(
      'Vocabulary dropdown matches trigger width & opens below',
      Boolean(
        vfTrig &&
          vfPop &&
          vfPop.y >= vfTrig.y + vfTrig.height - 1 &&
          Math.abs(vfPop.width - vfTrig.width) <= 2,
      ),
      `trigW=${vfTrig?.width}, popW=${vfPop?.width}`,
    );
    await vocabPage.keyboard.press('Escape');

    // =========================================================================
    // 4. IN-PAGE SHADOW DOM HOVER POPOVER AUDIT (Hostile 10px root rem stress!)
    // =========================================================================
    console.log('\n[4/4] Auditing Shadow DOM Hover Popover on hostile 10px-root page…');
    const webPage = await context.newPage();
    await webPage.goto(testPageUrl, { waitUntil: 'networkidle' });
    await webPage.waitForTimeout(400);

    await webPage.evaluate(() => {
      const el = document.getElementById('w-ephemeral');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    });
    await webPage.waitForTimeout(250);

    await webPage.evaluate(() => {
      const host = document.querySelector('glossa-popover');
      const btn = host?.shadowRoot?.querySelector('button[aria-label*="Look up"]');
      btn?.click();
    });
    await webPage.waitForTimeout(600);

    const inspectHoverHeader = async () =>
      webPage.evaluate(() => {
        const host = document.querySelector('glossa-popover');
        const sr = host?.shadowRoot;
        const dialog = sr?.querySelector('[role="dialog"]');
        const card = dialog?.firstElementChild;
        const header = card?.firstElementChild;
        if (!dialog || !card || !header) return null;

        const cardRect = card.getBoundingClientRect();
        const headerRect = header.getBoundingClientRect();
        const leftGroup = header.children[0];
        const rightGroup = header.children[1];
        const leftRect = leftGroup.getBoundingClientRect();
        const rightRect = rightGroup.getBoundingClientRect();

        const langSwitch = leftGroup.children[1];
        const modeSwitch = leftGroup.children[2];
        const srcCombo = sr.querySelector('[aria-label="Temporary source language"]');
        const srcVal = srcCombo?.querySelector('span');
        const resetBtn = sr.querySelector('[aria-label="Reset temporary language override"]');

        const controls = Array.from(header.querySelectorAll('button, [role="combobox"]')).map(
          (el) => {
            const r = el.getBoundingClientRect();
            return {
              label: el.getAttribute('aria-label') || el.textContent?.trim() || 'btn',
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
            };
          },
        );

        const rootEl = sr.querySelector('.glossa-root');
        return {
          cardWidth: cardRect.width,
          cardRight: cardRect.right,
          headerHeight: headerRect.height,
          leftGroupRight: leftRect.right,
          rightGroupLeft: rightRect.left,
          langSwitchWidth: langSwitch.getBoundingClientRect().width,
          modeSwitchHeight: modeSwitch.getBoundingClientRect().height,
          modeSwitchWidth: modeSwitch.getBoundingClientRect().width,
          srcComboText: srcCombo?.textContent?.trim(),
          srcTruncated: srcVal ? srcVal.scrollWidth > srcVal.clientWidth + 1 : false,
          srcScrollW: srcVal?.scrollWidth ?? 0,
          srcClientW: srcVal?.clientWidth ?? 0,
          hasReset: Boolean(resetBtn),
          caretColor: rootEl ? getComputedStyle(rootEl).caretColor : '',
          controls,
        };
      });

    const stateDefault = await inspectHoverHeader();
    assert(stateDefault, 'Hover popover did not render');
    await webPage.screenshot({ path: `${SCREENSHOT_DIR}/hover-en-default-dark.png` });

    check(
      'Hover Shadow DOM caret-color is transparent',
      stateDefault.caretColor === 'rgba(0, 0, 0, 0)',
      `caretColor=${stateDefault.caretColor}`,
    );
    check(
      'Hover card width unaffected by hostile 10px html font-size',
      Math.abs(stateDefault.cardWidth - 520) <= 2,
      `cardWidth=${stateDefault.cardWidth}px`,
    );

    const scrollStateBefore = await webPage.evaluate(() => ({
      htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      scrollbarWidth: window.innerWidth - document.documentElement.clientWidth,
      locked: document.documentElement.hasAttribute('data-base-ui-scroll-locked'),
    }));

    // Open Source dropdown inside Shadow DOM
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      sr?.querySelector('[aria-label="Temporary source language"]')?.click();
    });
    await webPage.waitForTimeout(200);
    await webPage.screenshot({ path: `${SCREENSHOT_DIR}/hover-dropdown-dark.png` });

    const scrollStateOpen = await webPage.evaluate(() => ({
      htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      scrollbarWidth: window.innerWidth - document.documentElement.clientWidth,
      locked: document.documentElement.hasAttribute('data-base-ui-scroll-locked'),
    }));
    check(
      'Hover dropdown does NOT lock host website scroll or hide its scrollbar',
      scrollStateOpen.htmlOverflowY === scrollStateBefore.htmlOverflowY &&
        scrollStateOpen.bodyOverflowY === scrollStateBefore.bodyOverflowY &&
        scrollStateOpen.scrollbarWidth === scrollStateBefore.scrollbarWidth &&
        !scrollStateOpen.locked,
      `before=${JSON.stringify(scrollStateBefore)}, open=${JSON.stringify(scrollStateOpen)}`,
    );

    const hoverDropdownGeo = await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      const trig = sr?.querySelector('[aria-label="Temporary source language"]')?.getBoundingClientRect();
      const pop = sr?.querySelector('[role="listbox"]')?.getBoundingClientRect();
      return { trig, pop };
    });
    check(
      'Hover compact dropdown opens literally BELOW trigger inside Shadow DOM',
      Boolean(
        hoverDropdownGeo.trig &&
          hoverDropdownGeo.pop &&
          hoverDropdownGeo.pop.top >= hoverDropdownGeo.trig.bottom - 1,
      ),
      `trigBottom=${hoverDropdownGeo.trig?.bottom?.toFixed(1)}, popTop=${hoverDropdownGeo.pop?.top?.toFixed(1)}`,
    );

    // Select 日本語
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      const opts = Array.from(sr?.querySelectorAll('[role="option"]') ?? []);
      opts.find((o) => o.textContent?.includes('日本語'))?.click();
    });
    await webPage.waitForTimeout(500);
    const stateJaOverride = await inspectHoverHeader();
    await webPage.screenshot({ path: `${SCREENSHOT_DIR}/hover-ja-override-dark.png` });

    check(
      'Japanese "日本語" is NOT truncated in hover language switch',
      !stateJaOverride.srcTruncated && stateJaOverride.srcComboText === '日本語',
      `text="${stateJaOverride.srcComboText}", scrollW=${stateJaOverride.srcScrollW}, clientW=${stateJaOverride.srcClientW}`,
    );
    check(
      'Hover language switch width stays CONSTANT between EN and 日本語',
      Math.abs(stateJaOverride.langSwitchWidth - stateDefault.langSwitchWidth) <= 0.5,
      `enW=${stateDefault.langSwitchWidth}, jaW=${stateJaOverride.langSwitchWidth}`,
    );
    check(
      'Reset button does NOT overlap right-side icon buttons',
      stateJaOverride.hasReset && stateJaOverride.leftGroupRight + 4 <= stateJaOverride.rightGroupLeft,
      `leftGroupRight=${stateJaOverride.leftGroupRight.toFixed(1)}, rightGroupLeft=${stateJaOverride.rightGroupLeft.toFixed(1)}`,
    );

    let overlapPair = null;
    for (let i = 0; i < stateJaOverride.controls.length; i++) {
      for (let j = i + 1; j < stateJaOverride.controls.length; j++) {
        const a = stateJaOverride.controls[i];
        const b = stateJaOverride.controls[j];
        if (rectsOverlap(a, b)) {
          overlapPair = `${a.label} overlaps ${b.label}`;
        }
      }
    }
    check('Zero pairwise overlaps among ALL hover header controls', !overlapPair, overlapPair ?? 'all clear');

    // Switch Target to 日本語 too -> same-language Dict-only mode
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      sr?.querySelector('[aria-label="Temporary target language"]')?.click();
    });
    await webPage.waitForTimeout(150);
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      const opts = Array.from(sr?.querySelectorAll('[role="option"]') ?? []);
      opts.find((o) => o.textContent?.includes('日本語'))?.click();
    });
    await webPage.waitForTimeout(500);
    const stateDictOnly = await inspectHoverHeader();
    await webPage.screenshot({ path: `${SCREENSHOT_DIR}/hover-dict-only-dark.png` });

    check(
      'Mode switch height IDENTICAL between Dict|Trans and Dict-only mode',
      Math.abs(stateDictOnly.modeSwitchHeight - stateDefault.modeSwitchHeight) <= 0.5,
      `dictTransH=${stateDefault.modeSwitchHeight}, dictOnlyH=${stateDictOnly.modeSwitchHeight}`,
    );
    check(
      'Header height IDENTICAL across all states (zero loading-bar height shift)',
      Math.abs(stateDictOnly.headerHeight - stateDefault.headerHeight) <= 0.5 &&
        Math.abs(stateJaOverride.headerHeight - stateDefault.headerHeight) <= 0.5,
      `default=${stateDefault.headerHeight}, jaOverride=${stateJaOverride.headerHeight}, dictOnly=${stateDictOnly.headerHeight}`,
    );

    // Test Kanji-only selection ("学习") to inspect 中|日 toggle
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      sr?.querySelector('button[aria-label="Close"]')?.click();
    });
    await webPage.waitForTimeout(150);
    await webPage.evaluate(() => {
      const el = document.getElementById('w-zh');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    });
    await webPage.waitForTimeout(250);
    await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      sr?.querySelector('button[aria-label*="Look up"]')?.click();
    });
    await webPage.waitForTimeout(800);
    await webPage.screenshot({ path: `${SCREENSHOT_DIR}/hover-kanji-zh-dark.png` });

    const kanjiText = await webPage.evaluate(() => {
      const sr = document.querySelector('glossa-popover')?.shadowRoot;
      return sr?.textContent ?? '';
    });
    check(
      'Kanji hover has no redundant sub-bar (Bilingual/Monolingual or 中/日)',
      !kanjiText.includes('Kanji script detected') && !kanjiText.includes('Monolingual'),
      'source/target selectors are single source of truth',
    );

    console.log(`\nScreenshots saved to ${SCREENSHOT_DIR}`);
    if (failures.length > 0) {
      console.error(`\nVisual Audit FAILED (${failures.length} issue(s)):`);
      for (const f of failures) console.error(' -', f);
      process.exitCode = 1;
    } else {
      console.log('\nALL VISUAL & GEOMETRIC CHECKS PASSED!');
    }
  } finally {
    await context.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
