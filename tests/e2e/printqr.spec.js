// print-qr.html: the search uses the store page's rule (every word, any order, any field), and the
// plant filter lists MIR / RFG only, with parts used by both plants (incl. old COMMON rows) under each.
const { test, expect } = require('@playwright/test');
const h = require('./helpers');

test('print QR: word search and multi-plant filter', async ({ page, context }) => {
  const errors = h.watchErrors(page);
  await h.mockBackend(context, { role: 'staff', rows: [
    { id: 't1', 'Part ID': 'SPFL-C-0789', Brand: 'TEND', Model: 'TZ-93CPG-02', Description: 'Safety Switch', Position: 'Z1-01-01', Plant: 'RFG', VENDOR: 'TKK' },
    { id: 't2', 'Part ID': 'SPFL-C-0801', Brand: 'KEYENCE', Model: 'FR-S01', Description: 'Level sensor', Position: 'Z1-01-02', Plant: 'COMMON' },
    { id: 't3', 'Part ID': 'SPFL-C-0001', Brand: 'OMRON', Model: 'LY4N', Description: 'Relay', Position: 'Z1-01-03', Plant: 'RFG' },
  ] });
  await page.goto('/print-qr.html');
  await page.click('#sizeChooser [data-size=small]');
  await expect(page.locator('.label-card')).toHaveCount(3, { timeout: 15000 });
  await page.fill('#searchInput', 'tend safety');
  await expect(page.locator('.label-card')).toHaveCount(1);
  await page.fill('#searchInput', 'tkk');
  await expect(page.locator('.label-card')).toHaveCount(1);
  await page.fill('#searchInput', '');
  expect(await page.locator('#plantFilter option').evaluateAll((o) => o.map((x) => x.value))).toEqual(['', 'MIR', 'RFG']);
  await page.selectOption('#plantFilter', 'MIR');
  await expect(page.locator('.label-card')).toHaveCount(1);
  await page.selectOption('#plantFilter', 'RFG');
  await expect(page.locator('.label-card')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('print QR: small / large (80 x 45 mm) label size', async ({ page, context }) => {
  const errors = h.watchErrors(page);
  const longModel = 'NLMP, FMP, XLMP ข้อต่อถัง Emergency coupling DN50 stainless';
  const rows = Array.from({ length: 13 }, (_, n) => ({
    id: `t${n}`, 'Part ID': `SPFL-C-05${String(n).padStart(2, '0')}`, Model: longModel, Location: 'STORE RFG', Position: `A-1-${n}`, Plant: 'RFG',
  }));
  await h.mockBackend(context, { role: 'staff', rows });
  await page.goto('/print-qr.html');
  const cards = page.locator('.label-card');

  // the size is asked first: nothing is generated and no other control shows until it is picked
  await expect(page.locator('#loadingOverlay')).toBeHidden({ timeout: 15000 });
  await expect(page.locator('#sizeChooser')).toBeVisible();
  await expect(page.locator('.print-control-panel')).toBeHidden();
  await expect(cards).toHaveCount(0);
  await page.click('#sizeChooser [data-size=small]');
  await expect(page.locator('#sizeChooser')).toBeHidden();
  await expect(cards).toHaveCount(13);
  await cards.first().click();

  // small still cuts the name at 30 characters
  await expect(page.locator('#labelsGrid')).toHaveClass('labels-grid cols-3');
  await expect(page.locator('.label-line-2').first()).toHaveText(/\.\.\.$/);

  // the preview never runs off the side of the screen
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);

  await page.click('#sizeControl >> text=Large');
  expect(await overflow()).toBeLessThanOrEqual(0);
  await expect(page.locator('#colsControl')).toBeHidden();
  await expect(page.locator('.label-line-2').first()).toHaveText(longModel);
  await expect(cards.first()).toHaveClass(/selected/);   // the selection survives the switch
  await page.click('text=เลือกทั้งหมด');

  const mm = 96 / 25.4;
  await page.setViewportSize({ width: Math.floor(190 * mm), height: 1000 });   // A4 minus the 10mm margins
  await page.emulateMedia({ media: 'print' });
  const boxes = await cards.evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }));
  for (const b of boxes) { expect(b[2] / mm).toBeCloseTo(80, 1); expect(b[3] / mm).toBeCloseTo(45, 1); }
  expect(new Set(boxes.map((b) => Math.round(b[0]))).size).toBe(2);
  const pdf = (await page.pdf({ preferCSSPageSize: true, path: process.env.QR_PDF })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g).length).toBe(2);   // 12 labels on the first page, 1 on the second
  await page.emulateMedia({ media: null });

  await page.click('#sizeControl >> text=Small');
  await expect(page.locator('#colsControl')).toBeVisible();
  await page.click('#colsControl >> text=5 Col');
  await expect(page.locator('#labelsGrid')).toHaveClass('labels-grid cols-5');
  await expect(page.locator('#sizeControl .active')).toHaveText('Small');
  expect(errors).toEqual([]);
});
