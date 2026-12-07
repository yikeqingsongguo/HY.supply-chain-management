/* 回归：映射表补完之后，未填写补录必须立即消失，且补录行能回填已有值 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const DIR = path.join(__dirname, 'console');
const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');

const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true,
  url: 'http://localhost/console/index.html',
  beforeParse(w) {
    w.fetch = function (u) {
      const name = String(u).split('/').pop().split('?')[0];
      const p = path.join(DIR, name);
      if (!fs.existsSync(p)) return Promise.resolve({ ok: false, status: 404 });
      return Promise.resolve(new Response(fs.readFileSync(p), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    };
    w.DataTransfer = function () { this.items = { add() {} }; this.files = []; };
    w.DragEvent = class extends w.Event { constructor(t, o) { super(t, o); this.dataTransfer = (o && o.dataTransfer) || null; } };
    w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  }
});
const w = dom.window;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const A = (ok, m) => { if (ok) { pass++; console.log('PASS:', m); } else { fail++; console.log('FAIL:', m); } };

(async () => {
  for (let i = 0; i < 80 && !w.__wkPendingSkus; i++) await sleep(100);
  A(!!w.__wkPendingSkus, 'weekly pending_skus 已加载');
  const pending = (w.__wkPendingSkus || [])[0];
  A(!!pending && !!pending.sku, '取到一个待填写 SKU：' + (pending && pending.sku));
  const sku = pending.sku;

  const before = w.__test.allUnmatchKeys();
  A(before.indexOf(sku) >= 0, '补录前该 SKU 在未填写列表：' + sku);

  w.__test.state().mapping.push({
    rid: sku, sku: sku, supplier: '测试供应商有限公司', buyer: '测试采购员',
    shortName: '测试简称', note: '测试备注', updated: '2026-12-07 10:00:00',
    price: '', priceSupplier: '', alts: [], _new: false, _dirty: false, _deleted: false, _sel: false
  });

  const after = w.__test.allUnmatchKeys();
  A(after.indexOf(sku) < 0, '映射填完后该 SKU 从未填写列表消失');

  const tab = w.document.querySelector('.sb-item[data-tab="unmatch"]');
  if (tab) { tab.click(); await sleep(300); }
  const rows = Array.from(w.document.querySelectorAll('#unmatchTable tbody tr'));
  const hitRow = rows.find(tr => {
    const td = tr.querySelector('td.sku-big');
    return td && td.textContent.trim() === sku;
  });
  A(!hitRow, '补录表里不再出现该 SKU 行');

  /* 再测回填：找一个仍在补录里的 SKU，给它补简称但故意不补供应商，行应保留并显示简称 */
  const rest = w.__test.allUnmatchKeys();
  if (rest.length) {
    const k2 = rest[0];
    w.__test.state().mapping.push({
      rid: k2, sku: k2, supplier: '', buyer: '回填采购员', shortName: '回填简称',
      note: '', updated: '', price: '', priceSupplier: '', alts: [],
      _new: false, _dirty: false, _deleted: false, _sel: false
    });
    if (tab) { tab.click(); await sleep(200); }
    const r2 = Array.from(w.document.querySelectorAll('#unmatchTable tbody tr')).find(tr => {
      const td = tr.querySelector('td.sku-big');
      return td && td.textContent.trim() === k2;
    });
    const shortInp = r2 && r2.querySelector('input[data-f="short"]');
    A(!!shortInp && shortInp.value === '回填简称', '补录行回填映射表简称');

    /* 静默保存（onblur 路径）后，已补齐供应商的行要立刻从 DOM 消失，不能等整表刷新 */
    const supInp2 = r2 && r2.querySelector('input[data-f="supplier"]');
    const buyInp2 = r2 && r2.querySelector('input[data-f="buyer"]');
    if (supInp2) supInp2.value = '测试供应商有限公司';
    if (buyInp2) buyInp2.value = '测试采购员';
    const beforeN = Number((w.document.getElementById('unmatchCount') || {}).textContent || 0);
    w.__test.saveUnmatchRowByKey(k2, { quiet: true });
    await sleep(200);
    const stillRow = Array.from(w.document.querySelectorAll('#unmatchTable tbody tr')).some(tr => {
      const td = tr.querySelector('td.sku-big');
      return td && td.textContent.trim() === k2;
    });
    const afterN = Number((w.document.getElementById('unmatchCount') || {}).textContent || 0);
    A(!stillRow, '静默保存后已映射行立即从 DOM 移除');
    A(afterN < beforeN, '未匹配计数同步下降（' + beforeN + ' → ' + afterN + '，含同款号联动）');
  }

  console.log('\n==== ' + (fail === 0 ? 'ALL PASS' : 'FAILED') + ' ==== ' + pass + ' 通过 / ' + fail + ' 失败');
  w.close();
  process.exit(fail === 0 ? 0 : 1);
})();
