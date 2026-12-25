// pr.html import: purchasing's "PR Listing report" workbook (.xlsx) goes in as it is, and our own CSV export still works.
const { test, expect } = require('@playwright/test');
const zlib = require('zlib');
const h = require('./helpers');

// smallest .xlsx the page can read: sheets = [[name, rows]], numbers are number cells, everything else shared strings
function xlsx(sheets) {
  const strings = [];
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (n) => (n >= 26 ? String.fromCharCode(64 + Math.floor(n / 26)) : '') + String.fromCharCode(65 + (n % 26));
  const cell = (v, r, c) => {
    if (v === '') return '';   // Excel leaves blank cells out
    if (typeof v === 'number') return `<c r="${col(c)}${r + 1}"><v>${v}</v></c>`;
    strings.push(v);
    return `<c r="${col(c)}${r + 1}" t="s"><v>${strings.length - 1}</v></c>`;
  };
  const files = { 'xl/workbook.xml': `<workbook xmlns="m" xmlns:r="rel"><sheets>${sheets.map(([n], i) => `<sheet name="${n}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="p">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` };
  sheets.forEach(([, rows], i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="m"><sheetData>${rows.map((r, y) => `<row>${r.map((v, x) => cell(v, y, x)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  files['xl/sharedStrings.xml'] = `<sst xmlns="m">${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`;
  const parts = []; const dir = []; let at = 0;
  Object.entries(files).forEach(([name, text]) => {
    const data = zlib.deflateRawSync(text);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt16LE(name.length, 28); d.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data); dir.push(d, Buffer.from(name));
    at += 30 + name.length + data.length;
  });
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}

const HEAD = [' Number', 'Document Type', 'Purchase Requisition Number', 'Document Description', 'Document Status', 'Delivery Completed Status', 'Section',
  'Short Text', 'Requisition Amount Total', 'Currency Key', 'Requisition Class', 'Requisitioner', 'Entered by', 'Ship to Address', 'Desired Vendor Name',
  'Posting Date in the Document', 'Work Breakdown Structure Element (WBS Element)', 'Common Category Group', 'Material Hierarchy Name', 'Comment after Acceptance',
  'Attached File Number', 'Purchasing Document Number', 'Purchaser', 'Vendor Name', 'Common Category Group', 'Material Hierarchy Name', 'Material Number',
  'Short Text', 'Requirement Tracking Number', 'Ordered Amount Total', 'Company Code', 'Currency Key', 'Budget control points', '', 'Works objective'];
const ORDERED = [1, 'Z021', 3001, 'UT-PUMP <A&B>', 'Ordered', 'Undelivered', '', 'PR TEXT', 1234.5, 'THB', 'P', 'Som Chai', 'Entry One', 'HQ', 'PR VENDOR', 46304,
  'A01', 650100100, 'Work / Class', '', 1, 4501, 'Buyer', 'PO VENDOR', '5X2', 'Other', '', 'PO TEXT', 'QT-1', 1200, '', '', '', '', ''];
const WAITING = [2, 'Z021', 3002, 'CT-FAN', 'Requisition approved', '', 'Cutting', 'FAN', 50, 'THB', 'P', 'Som Chai', 'Entry One', 'HQ', 'PR VENDOR', 46366,
  'A02', '5X1', 'Work / Class', '', 1, '', '', '', '', '', '', '', '', 0, '', 'THB', 'Repairing', 'Out of list', 'Repair A'];
const TOTAL = ['', '', '', 'Total', '', '', '', '', 1284.5];

const SAVED = [
  { id: 'p1', 'PR No.': '3001', 'PR Title': 'UT-PUMP', Section: 'Power', 'Request Type': 'Investment', 'Post Date': '10-9-2026', 'PR Amount': 1234.5, Status: 'Requisition approved' },
  { id: 'p2', 'PR No.': '2999', 'PR Title': 'OLD', 'Post Date': '12-16-2025', 'PR Amount': 1, Status: 'Ordered' },   // tells the page dates are mm-dd-yyyy
];

async function openImport(page, context) {
  await h.mockBackend(context, { role: 'admin', prs: SAVED });
  const writes = [];
  page.on('request', (r) => { if (r.url().includes('/rest/v1/pr_records') && r.method() !== 'GET') writes.push({ url: r.url(), method: r.method(), rows: r.postDataJSON() }); });
  await page.goto('/pr.html');
  await expect(page.locator('#quickFilterChips')).toContainText('All2', { timeout: 15000 });
  await page.evaluate(() => openImportModal());
  return writes;
}
const pick = (page, name, buffer) => page.setInputFiles('#csvInput', { name, mimeType: '', buffer });

test('PR import: PR Listing report .xlsx is mapped by column name and merged', async ({ page, context }) => {
  const errors = h.watchErrors(page);
  const writes = await openImport(page, context);
  await pick(page, 'report.xlsx', xlsx([['Summary', [['Budget', 1]]], ['Sheet2', [HEAD, ORDERED]], ['PR Listing 2026', [HEAD, ORDERED, WAITING, TOTAL]]]));
  await expect(page.locator('#importPreview')).toContainText('2 rows found in sheet "PR Listing 2026" (1 new, 1 already here)');
  await page.click('#importConfirmBtn');
  await expect(page.locator('#txOverlay')).toContainText('Import complete');
  expect(writes).toHaveLength(1);
  // the real API reads an unquoted name only up to the dot and fails with: column "PR No" does not exist
  expect(new URL(writes[0].url).searchParams.get('on_conflict')).toBe('"PR No."');
  const [a, b] = writes[0].rows;
  expect(a).toMatchObject({ 'PR No.': '3001', 'PO No.': '4501', 'PR Title': 'UT-PUMP <A&B>', Creator: 'Som Chai', 'PR_Vendor': 'PR VENDOR', 'PO_Vendor': 'PO VENDOR',
    Status: 'Ordered', 'Deliv. Status': 'Undelivered', 'PR Amount': 1234.5, 'PO Amount': 1200, 'Currency Key': 'THB', 'Budget code': 'A01', 'Post Date': '10-9-2026',
    Category: '650100100', 'Work Class': 'Work / Class', Purchaser: 'Buyer', 'Entry by': 'Entry One', 'Item Desc': 'PR TEXT', 'Quotation No': 'QT-1',
    Section: 'Power', 'Request Type': 'Investment' });   // blank in the report: what was saved stays
  expect(b).toMatchObject({ 'PR No.': '3002', 'PO No.': '', 'PO Amount': null, Section: 'Cutting', 'Request Type': 'Repairing', 'Plan Type': 'Out of list', 'Post Date': '12-10-2026' });
  expect(errors).toEqual([]);
});

test('PR import: our CSV export still works, wrong files are refused', async ({ page, context }) => {
  const writes = await openImport(page, context);
  await pick(page, 'export.csv', Buffer.from('\uFEFFPR No.,PR Title,PR Amount,Post Date\r\n3003,"A, ""B""","1,000",10-9-2026\r\n'));
  await expect(page.locator('#importPreview')).toContainText('1 rows found (1 new, 0 already here)');
  // a bad file after a good one must not leave the good one ready to import
  await pick(page, 'store.xlsx', xlsx([['Store', [['Part ID', 'Brand'], ['SPFL-C-0001', 'X']]]]));
  await expect(page.locator('#toastContainer')).toContainText('not a PR file');
  await expect(page.locator('#importConfirmBtn')).toBeDisabled();
  await pick(page, 'locked.xlsx', Buffer.from('d0cf11e0a1b11ae1'.padEnd(64, '0'), 'hex'));
  await expect(page.locator('#toastContainer')).toContainText('password-protected');
  await pick(page, 'export.csv', Buffer.from('PR No.,PR Title,PR Amount,Post Date\r\n3003,"A, ""B""","1,000",10-9-2026\r\n'));
  await page.click('#importConfirmBtn');
  await expect(page.locator('#txOverlay')).toContainText('Import complete');
  expect(writes[0].rows[0]).toMatchObject({ 'PR No.': '3003', 'PR Title': 'A, "B"', 'PR Amount': 1000, 'Post Date': '10-9-2026' });
});

test('PR import: the 2025 report names some columns differently; missing ones are listed', async ({ page, context }) => {
  const writes = await openImport(page, context);
  const head = HEAD.map((x, i) => (i === 7 ? 'Materiaql Description' : i === 27 ? 'Item Text' : i === 32 ? 'Month' : x));
  await pick(page, '2025.xlsx', xlsx([['PR Listing 2025', [head, WAITING]]]));
  await expect(page.locator('#importPreview')).toContainText('Columns not in this file: Request Type');
  await page.click('#importConfirmBtn');
  await expect(page.locator('#txOverlay')).toContainText('Import complete');
  expect(writes[0].rows[0]).toMatchObject({ 'PR No.': '3002', 'Item Desc': 'FAN' });
  expect(writes[0].rows[0]).not.toHaveProperty('Request Type');   // not in the file: the saved value is left alone
});

test('PR dashboard: "All time" shows every month when the data spans more than 3 years', async ({ page, context }) => {
  await h.mockBackend(context, { role: 'admin', prs: [
    { id: 'd1', 'PR No.': '1', 'Post Date': '12-20-2023', 'PR Amount': 100, Status: 'Ordered', Section: 'RFG' },
    { id: 'd2', 'PR No.': '2', 'Post Date': '12-21-2026', 'PR Amount': 50, Status: 'Ordered', Section: 'RFG' },
  ] });
  await page.goto('/pr.html');
  await expect(page.locator('#quickFilterChips')).toContainText('All2', { timeout: 15000 });
  await page.evaluate(() => { switchTab('dash'); setDash('period', 'all'); });
  await expect(page.locator('.trend-col')).toHaveCount(37);
  expect(await page.locator('.trend-col').evaluateAll((c) => c.reduce((n, x) => n + Number(x.dataset.sum), 0))).toBe(150);
});

test('PR data typed by hand: section spellings, a bad currency and Turndown are cleaned on load and on import', async ({ page, context }) => {
  const row = (id, title, section, extra) => ({ id, 'PR No.': id, 'PR Title': title, Section: section, 'Post Date': '12-20-2025', 'PR Amount': 100, Status: 'Ordered', 'Currency Key': 'THB', ...extra });
  await h.mockBackend(context, { role: 'admin', prs: [
    row('1', 'X', 'mech'), row('2', 'X', 'MeCH'), row('3', 'RM-BELT', 'RAw Material'), row('4', 'X', 'RawMat'),
    row('5', 'MR-SERVICE', 'TH1-813-451-002'), row('6', 'PM YEARLY CHECK', 'TH1-802-501-902'), row('7', 'X', ''),
    row('8', 'X', 'MECH', { 'Currency Key': 'w' }), row('9', 'X', 'MECH', { Status: 'Turndown', 'PR Amount': 5000 }),
  ] });
  const writes = [];
  page.on('request', (r) => { if (r.url().includes('/rest/v1/pr_records') && r.method() === 'POST') writes.push(...r.postDataJSON()); });
  await page.goto('/pr.html');
  await expect(page.locator('#quickFilterChips')).toContainText('Rejected1', { timeout: 15000 });
  await page.evaluate(() => { switchTab('dash'); setDash('period', 'all'); });
  expect(await page.locator('#dSection option').evaluateAll((o) => o.map((x) => x.value))).toEqual(['', '—', 'MECH', 'Mirror', 'RawMat', 'TH1-802-501-902']);
  await expect(page.locator('#dashKpis')).toContainText('800');   // 8 PRs: "w" counted as THB, Turndown left out
  await expect(page.locator('#dashNote')).not.toContainText('left out');
  await page.evaluate(() => openImportModal());
  await pick(page, 'x.csv', Buffer.from('PR No.,PR Title,Section,Currency Key\n10,CT-FAN,CUTting,w\n'));
  await page.click('#importConfirmBtn');
  await expect(page.locator('#txOverlay')).toContainText('Import complete');
  expect(writes[0]).toMatchObject({ Section: 'Cutting', 'Currency Key': 'THB' });
});

test('PR import: drop a file on the dialog', async ({ page, context }) => {
  const errors = h.watchErrors(page);
  await openImport(page, context);
  const drop = (selector, names) => page.evaluate(([sel, list]) => {
    const dt = new DataTransfer();
    list.forEach((n) => dt.items.add(new File(['PR No.,PR Title\n3003,FAN\n'], n)));
    const el = document.querySelector(sel);
    const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
    el.dispatchEvent(over);
    const marked = document.getElementById('importZone').classList.contains('dragging');
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { marked, taken: over.defaultPrevented };
  }, [selector, names]);
  await drop('#importZone', ['a.csv', 'b.csv']);
  await expect(page.locator('#toastContainer')).toContainText('one file at a time');
  await expect(page.locator('#importConfirmBtn')).toBeDisabled();
  // beside the box counts too
  expect(await drop('#importTitle', ['a.csv'])).toEqual({ marked: true, taken: true });
  await expect(page.locator('#importPreview')).toContainText('1 rows found (1 new');
  await expect(page.locator('#importZone')).not.toHaveClass(/dragging/);
  await expect(page.locator('#importConfirmBtn')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('PR dashboard: one requester typed in several ways is one person', async ({ page, context }) => {
  const names = ['Songrit    Chuenjai', 'SONGRIT CHUENJAI', 'Songrit Chuenjai/AFT/Power <s@x.com>', 'Worapol Boonkuat', 'Worapol Boonkua', 'Preecha Sangwarawijit', 'Nichapa Sangwaravijit', 'สมชาย ใจดี'];
  await h.mockBackend(context, { role: 'admin', prs: names.map((n, i) => ({ id: `n${i}`, 'PR No.': String(i + 1), Creator: n, 'Post Date': '12-20-2025', 'PR Amount': 1, Status: 'Ordered' })) });
  await page.goto('/pr.html');
  await expect(page.locator('#quickFilterChips')).toContainText('All8', { timeout: 15000 });
  await page.evaluate(() => { switchTab('dash'); setDash('period', 'all'); });
  const listed = await page.locator('#dPerson option').evaluateAll((o) => o.map((x) => x.value).filter(Boolean));
  expect(listed.sort()).toEqual(['Nichapa Sangwaravijit', 'Preecha Sangwarawijit', 'Songrit Chuenjai', 'Worapol Boonkua', 'สมชาย ใจดี'].sort());
  await page.evaluate(() => pickPerson('Songrit Chuenjai'));
  await expect(page.locator('#dashNote')).toContainText('3 PRs in view');
});
