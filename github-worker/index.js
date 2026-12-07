/* Cloudflare Worker: GitHub 仓库作为供应链看板的数据后端
 *
 * 设计目标：不依赖 WorkBuddy 云服务资源点；token 只存在 Worker Secrets。
 * 端点：
 *   GET  /all     -> { map:[云表同构行], quote:[云表同构行], quoteCount }
 *   POST /commit  -> { map:[行], quote:[行] } 原子提交两个文件
 *   OPTIONS       -> CORS 预检
 *
 * 需要 Secrets：GITHUB_TOKEN（repo 或 contents:write 权限）、WRITE_KEY（可选，前端共用写口令）
 * 需要 Vars：REPO、BRANCH、MAP_PATH、QUOTE_PATH、ALLOWED_ORIGINS、COMMIT_PREFIX
 */

function cfg(env, key, fallback) {
  return env[key] || fallback;
}

function cors(env, req) {
  var allow = String(cfg(env, 'ALLOWED_ORIGINS', '*'))
    .split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  var origin = req.headers.get('Origin') || '';
  var ao = allow.indexOf('*') >= 0 ? '*' : (origin && allow.indexOf(origin) >= 0 ? origin : (allow[0] || '*'));
  return {
    'Access-Control-Allow-Origin': ao,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type,x-write-key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(body, env, req, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(env, req))
  });
}

function fail(msg, env, req, status) {
  return json({ ok: false, error: String(msg || 'unknown') }, env, req, status || 400);
}

async function gh(env, path, opts) {
  opts = opts || {};
  var headers = {
    'Accept': 'application/vnd.github+json',
    'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
    'User-Agent': 'supply-console-github-worker',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (opts.body) headers['Content-Type'] = 'application/json';
  var res = await fetch('https://api.github.com' + path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  var txt = await res.text();
  var data;
  try { data = JSON.parse(txt); } catch (e) { data = txt; }
  if (!res.ok) throw new Error((res.status || '') + ' ' + (data && data.message ? data.message : txt));
  return data;
}

function toB64(str) {
  var bytes = new TextEncoder().encode(str);
  var bin = '';
  for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromB64(b64str) {
  var bin = atob(String(b64str || '').replace(/\s/g, ''));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function norm(s) {
  return String(s == null ? '' : s).trim().toUpperCase().replace(/\s+/g, '');
}

function rowsFromMap(text) {
  var arr = JSON.parse(text || '[]');
  if (!Array.isArray(arr)) return [];
  return arr.map(function (r, i) {
    if (Array.isArray(r)) {
      return { id: String(i + 1), sku: String(r[0] || ''), supplier: String(r[1] || ''),
        buyer: String(r[2] || ''), short_name: String(r[3] || ''), note: String(r[4] || ''), updated_at: '' };
    }
    return { id: String(i + 1), sku: String(r.sku || ''), supplier: String(r.supplier || ''),
      buyer: String(r.buyer || ''), short_name: String(r.shortName || r.short_name || ''),
      note: String(r.note || ''), updated_at: String(r.updated || r.updated_at || '') };
  }).filter(function (r) { return r.sku || r.supplier; });
}

function rowsFromQuote(text, mapRows) {
  var obj = JSON.parse(text || '{}');
  var shortBySup = {};
  (mapRows || []).forEach(function (r) {
    if (r.supplier && r.short_name && !shortBySup[norm(r.supplier)]) shortBySup[norm(r.supplier)] = r.short_name;
  });
  var out = [], id = 1;
  Object.keys(obj || {}).forEach(function (sku) {
    var entry = obj[sku] || {};
    Object.keys(entry).forEach(function (sup) {
      var q = entry[sup] || {};
      out.push({
        id: String(id++), sku: sku, supplier: sup,
        buyer: '', short_name: shortBySup[norm(sup)] || '',
        price: String(q.price == null ? '' : q.price),
        currency: String(q.currency || ''),
        valid_from: String(q.validFrom || q.valid_from || ''),
        valid_to: String(q.validTo || q.valid_to || ''),
        updated_at: ''
      });
    });
  });
  return out;
}

function mapFileFromRows(rows) {
  return JSON.stringify((rows || []).map(function (r) {
    return [String(r.sku || ''), String(r.supplier || ''), String(r.buyer || ''), String(r.short_name || '')];
  }), null, 0);
}

function quoteFileFromRows(rows) {
  var out = {};
  (rows || []).forEach(function (r) {
    var sku = String(r.sku || ''), sup = String(r.supplier || '');
    var price = String(r.price == null ? '' : r.price);
    if (!sku || !sup || !price) return;
    if (!out[sku]) out[sku] = {};
    out[sku][sup] = {
      price: price,
      currency: String(r.currency || ''),
      validFrom: String(r.valid_from || ''),
      validTo: String(r.valid_to || '')
    };
  });
  return JSON.stringify(out, null, 0);
}

async function readJsonFile(env, path) {
  var data = await gh(env, '/repos/' + env.REPO + '/contents/' + encodeURIComponent(path)
    .replace(/%2F/g, '/') + '?ref=' + encodeURIComponent(env.BRANCH));
  return fromB64(data.content);
}

async function commitFiles(env, files, message) {
  var ref = await gh(env, '/repos/' + env.REPO + '/git/ref/heads/' + env.BRANCH);
  var base = ref.object.sha;
  var baseCommit = await gh(env, '/repos/' + env.REPO + '/git/commits/' + base);
  var tree = [];
  for (var i = 0; i < files.length; i++) {
    var blob = await gh(env, '/repos/' + env.REPO + '/git/blobs', {
      method: 'POST',
      body: { content: toB64(files[i].content), encoding: 'base64' }
    });
    tree.push({ path: files[i].path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  var newTree = await gh(env, '/repos/' + env.REPO + '/git/trees', {
    method: 'POST', body: { base_tree: baseCommit.tree.sha, tree: tree }
  });
  var commit = await gh(env, '/repos/' + env.REPO + '/git/commits', {
    method: 'POST',
    body: { message: message, tree: newTree.sha, parents: [base] }
  });
  await gh(env, '/repos/' + env.REPO + '/git/refs/heads/' + env.BRANCH, {
    method: 'PATCH', body: { sha: commit.sha, force: false }
  });
  return commit.sha;
}

function writeKeyOK(env, req) {
  var key = cfg(env, 'WRITE_KEY', '');
  if (!key) return true;
  return req.headers.get('X-Write-Key') === key;
}

export default {
  async fetch(req, env) {
    var url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, req) });
    if (!env.GITHUB_TOKEN || !env.REPO) return fail('Worker 未配置 GITHUB_TOKEN / REPO', env, req, 500);

    var repo = cfg(env, 'REPO', '');
    env.REPO = repo;
    env.BRANCH = cfg(env, 'BRANCH', 'main');
    env.MAP_PATH = cfg(env, 'MAP_PATH', 'console/map.json');
    env.QUOTE_PATH = cfg(env, 'QUOTE_PATH', 'console/price.json');
    env.COMMIT_PREFIX = cfg(env, 'COMMIT_PREFIX', 'chore: console data sync');

    try {
      if (req.method === 'GET' && url.pathname === '/all') {
        var mapText = await readJsonFile(env, env.MAP_PATH);
        var quoteText = await readJsonFile(env, env.QUOTE_PATH);
        var mapRows = rowsFromMap(mapText);
        var quoteRows = rowsFromQuote(quoteText, mapRows);
        return json({ ok: true, map: mapRows, quote: quoteRows, quoteCount: quoteRows.length }, env, req);
      }
      if (req.method === 'POST' && url.pathname === '/commit') {
        if (!writeKeyOK(env, req)) return fail('写口令错误', env, req, 403);
        var body = await req.json();
        if (!body || !Array.isArray(body.map) || !Array.isArray(body.quote)) {
          return fail('map / quote 必须是数组', env, req);
        }
        var stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
        var sha = await commitFiles(env, [
          { path: env.MAP_PATH, content: mapFileFromRows(body.map) },
          { path: env.QUOTE_PATH, content: quoteFileFromRows(body.quote) }
        ], env.COMMIT_PREFIX + ' ' + stamp + ' UTC');
        return json({ ok: true, sha: sha, mapCount: body.map.length, quoteCount: body.quote.length }, env, req);
      }
      return fail('未知端点', env, req, 404);
    } catch (e) {
      return fail((e && e.message) || e, env, req, 500);
    }
  }
};
