// pr.html with thousands of PRs: only part of the list is drawn, but search, sort and totals cover all of it.
const { test, expect } = require('@playwright/test');
const h = require('./helpers');

const N = 2500;   // more than two API pages of 1000
const PRS = Array.from({ length: N }, (_, i) => ({
  id: `p${String(i).padStart(5, '0')}`, 'PR No.': String(3000000 + i), 'PR Title': `MT-JOB ${i}`, Section: 'Melting', Creator: 'Som Chai',
  'PR Amount': 10, 'Currency Key': 'THB', Status: 'Ordered', 'Post Date': `12-${1 + (i % 28)}-2026`,
}));

async function openPr(page, context) {
  const state = { rows: PRS };
  await h.mockBackend(context, { role: 'staff' });
  await context.route('**/rest/v1/pr_records*', (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const q = new URL(r.request().url()).searchParams;
    const from = Number(q.get('offset') || 0);
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(state.rows.slice(from, from + Number(q.get('limit')))) });
  });
  await page.goto('/pr.html');
  await expect(page.locator('#searchResultMeta')).toContainText('Showing 2,500 / 2,500 PRs', { timeout: 15000 });
  return state;
}

test('PR list: draws a part, adds rows on scroll, and searches every PR', async ({ page, context }, info) => {
  const errors = h.watchErrors(page);
  await openPr(page, context);
  const phone = info.project.name === 'phone';
  const rows = page.locator(phone ? '#prCardList > .inv-card' : '#prTbody > tr');
  const box = page.locator(phone ? '#prCardList' : '#prTableWrap');
  await expect(rows).toHaveCount(100);
  await expect(page.locator(phone ? '#prTbody > tr' : '#prCardList > .inv-card')).toHaveCount(0);   // the hidden layout is not drawn
  await expect(page.locator('#searchResultMeta')).toContainText('25,000 THB');

  await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(rows).toHaveCount(200);
  await page.evaluate(() => window.sortBy('PR No.'));   // a new order starts at the top again
  await expect(rows).toHaveCount(100);
  expect(await box.evaluate((e) => e.scrollTop)).toBe(0);

  await page.fill('#searchInput', 'job 2499');   // far below the drawn part
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('MT-JOB 2499');
  await page.fill('#searchInput', 'nothing like this');
  await expect(page.locator(phone ? '#prCardList' : '#listEmpty')).toContainText('No PR matches these filters');
  expect(errors).toEqual([]);
});

test('PR list: turning the phone to a wide screen draws the other layout', async ({ page, context }) => {
  await openPr(page, context);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.locator('#prTbody > tr')).toHaveCount(100);
  await expect(page.locator('#prCardList > *')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('#prCardList > .inv-card')).toHaveCount(100);
  await expect(page.locator('#prTbody > *')).toHaveCount(0);
});
