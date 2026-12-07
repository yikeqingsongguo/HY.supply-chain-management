/* GitHub Worker 模式回归：
 * 1) 配置 Worker 后 initMapping 走 GitHub，不调用 WorkBuddy 云
 * 2) /all 返回的云表行正确转成映射 + 报价
 * 3) 保存时 /commit 收到整表快照，主价归属按 priceSupplier
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, 'console/index.html'), 'utf8');

let pass = 0, fail = 0;
const A = (ok, m) => { if (ok) { pass++; console.log('PASS:', m); } else { fail++; console.log('FAIL:', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const mapRows = [
  { id: '1', sku: 'VYWB4230LKP1M', supplier: '广州市拿可箱包有限公司', buyer: '梁成杰', short_name: '拿可', note: '', updated_at: '2026-12-03 10:00:00' },
  { id: '2', sku: 'VYWB5436LKP1M', supplier: '广州思哲箱包有限公司', buyer: '梁成杰', short_name: '思哲', note: '', updated_at: '2026-12-03 10:00:00' }
];
const quoteRows = [
  { id: '1', sku: 'VYWB4230LKP1M', supplier: '广州市拿可箱包有限公司', buyer: '梁成杰', short_name: '拿可', price: '23.5', currency: '', valid_from: '', valid_to: '' },
  { id: '2', sku: 'VYWB4230LKP1M', supplier: '广州思哲箱包有限公司', buyer: '梁成杰', short_name: '思哲', price: '22.1', currency: '', valid_from: '', valid_to: '' }
];
let commits = [];

const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true,
  url: 'https://yikeqingsongguo.github.io/HY.supply-chain-management/console/index.html?sharecode=TXN5CQCX35',
  beforeParse(w) {
    w.localStorage.setItem('wb_purch_gh_worker', 'https://worker.example.test');
    w.localStorage.setItem('wb_purch_gh_key', 'test-key');
    w.fetch = (u, init) => {
      const url = String(u);
      if (url.indexOf('/all') >= 0) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, map: mapRows, quote: quoteRows, quoteCount: quoteRows.length }), { status: 200 }));
      }
      if (url.indexOf('/commit') >= 0) {
        commits.push(JSON.parse(init.body));
        return Promise.resolve(new Response(JSON.stringify({ ok: true, sha: 'abc', mapCount: commits[0].map.length, quoteCount: commits[0].quote.length }), { status: 200 }));
      }
      return Promise.reject(new Error('unexpected fetch ' + url));
    };
    w.Headers = globalThis.Headers;
    w.AbortController = globalThis.AbortController;
    w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  }
});
const w = dom.window;

(async () => {
  for (let i = 0; i < 80 && !(w.__test && w.__test.state().githubOK); i++) await sleep(100);
  const t = w.__test, st = t && t.state();
  A(!!t, '__test 已就绪');
  A(t && t.ghMode() === true, '识别为 GitHub Worker 模式');
  A(st && st.githubOK === true, 'GitHub 初始化成功');
  A(st && st.mapping.length === 2, '映射加载 2 条（实际 ' + (st ? st.mapping.length : 0) + '）');
  A(st && st.mapping[0].price === '23.5' && st.mapping[0].priceSupplier === '广州市拿可箱包有限公司', '主价按 priceSupplier 归属');
  A(st && (st.mapping[0].alts || []).length === 1 && st.mapping[0].alts[0].supplier === '广州思哲箱包有限公司', '异家报价进备选');
  const syncTxt = w.document.getElementById('syncTxt').textContent;
  A(/GitHub/.test(syncTxt), '状态条显示 GitHub：' + syncTxt);

  st.mapping[0].shortName = '拿可-test';
  st.mapping[0]._dirty = true;
  await t.saveMapping(false);
  await sleep(300);
  A(commits.length === 1, '/commit 调用一次（整表提交，不是逐行）');
  if (commits.length) {
    const c = commits[0];
    A(c.map.length === 2 && c.map[0].sku === 'VYWB4230LKP1M', '提交映射快照 2 条');
    A(c.quote.length === 2 && c.quote[0].supplier === '广州市拿可箱包有限公司', '提交报价快照 2 条');
    A(c.map[0].short_name === '拿可-test', '编辑后的简称进入快照');
  }
  const toastTxt = w.document.getElementById('toast').textContent;
  A(/GitHub/.test(toastTxt), '保存提示含 GitHub：' + toastTxt);

  console.log('\n==== ' + (fail === 0 ? 'ALL PASS' : 'FAILED') + ' ==== ' + pass + ' 通过 / ' + fail + ' 失败');
  w.close();
  process.exit(fail === 0 ? 0 : 1);
})();
