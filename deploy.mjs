// 一键部署到 GitHub Pages：建仓库 → 一次提交推送全部文件 → 开启 Pages → 返回访问地址
//
// 用法（Node 18+）：
//   node deploy.mjs                       # 交互式：粘贴 token，仓库名默认 christmas-tree-v17.6
//   node deploy.mjs --repo my-tree        # 自定义仓库名
//   node deploy.mjs --private             # 私有仓库（私有仓库开 Pages 需要 GitHub Pro）
//   GITHUB_TOKEN=ghp_xxx node deploy.mjs  # 直接读环境变量，适合 CI
//   node deploy.mjs --dry-run             # 只列出将要上传的文件，不联网
//
// Token 权限：classic PAT 勾选 repo（要开 Pages 必须）；fine-grained 令牌需
//   Repository permissions: Contents=Read and write, Pages=Read and write, Administration=Read and write（新建仓库用）。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const API = 'https://api.github.com';
const DEFAULT_REPO = 'christmas-tree-v17.6';
const BRANCH = 'main';

const SKIP_DIRS = new Set(['.git', '.tmp', 'node_modules', '.github']);
const SKIP_FILES = /^(shot-.*\.png|screen-.*\.png)$/;

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const REPO = argOf('repo', DEFAULT_REPO);
const OWNER = argOf('user', null);
const PRIVATE = has('private');
const DRY = has('dry-run');
const TOKEN_MIN = argOf('token', null) || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

// ---------- 工具 ----------
const log = (...a) => console.log(...a);
const step = (n, s) => console.log(`\n[${n}] ${s}`);

async function api(method, url, body, token) {
  const res = await fetch(url.startsWith('http') ? url : API + url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'christmas-tree-deploy',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`${method} ${url} -> ${res.status} ${(data && (data.message || data.raw)) || ''}`);
    err.status = res.status;
    err.data = data;
    err.headers = res.headers;
    throw err;
  }
  return data;
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.nojekyll') continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), out);
    } else {
      if (entry.name === '.nojekyll' || !SKIP_FILES.test(entry.name)) out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

async function ask(question, { mask = false } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    if (!mask) return rl.question(question, (a) => { rl.close(); resolve(a.trim()); });
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode?.(true);
    stdin.resume();
    let buf = '';
    const onData = (chunk) => {
      for (const ch of chunk.toString()) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode?.(wasRaw || false);
          stdin.removeListener('data', onData);
          stdin.pause();
          rl.close();
          process.stdout.write('\n');
          return resolve(buf.trim());
        } else if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        else if (ch === '\u007f' || ch === '\b') { buf = buf.slice(0, -1); }
        else buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// ---------- 主流程 ----------
const main = async () => {
  const files = walk(ROOT);
  const totalBytes = files.reduce((s, f) => s + fs.statSync(f).size, 0);

  step(0, '待上传文件');
  for (const f of files) log(`   • ${path.relative(ROOT, f).replace(/\\/g, '/')}  (${(fs.statSync(f).size / 1024).toFixed(1)} KB)`);
  log(`   共 ${files.length} 个文件 / ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);

  if (DRY) { log('\n--dry-run：未联网，未做任何修改。'); return; }

  let token = TOKEN_MIN;
  if (!token) {
    log('\n需要一个 GitHub Personal Access Token（classic，勾选 repo 即可）：');
    log('  https://github.com/settings/tokens/new?scopes=repo&description=christmas-tree-deploy');
    token = await ask('粘贴 token（输入不回显，回车确认）：', { mask: true });
    if (!token) throw new Error('没有拿到 token，已取消。');
  }

  step(1, '校验 token');
  const me = await api('GET', '/user', null, token);
  const owner = OWNER || me.login;
  log(`   ✔ 已登录：${me.login}${OWNER ? `（将部署到 ${OWNER}）` : ''}`);

  step(2, `准备仓库 ${owner}/${REPO}`);
  let repoInfo = null;
  try {
    repoInfo = await api('GET', `/repos/${owner}/${REPO}`, null, token);
    log(`   • 仓库已存在，将更新内容：${repoInfo.html_url}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    const body = { name: REPO, description: '圣诞树 v17.6 — 手势控制 3D 粒子圣诞树（单页 HTML）', private: PRIVATE, auto_init: false, has_issues: true, has_wiki: false };
    repoInfo = await api('POST', owner === me.login ? '/user/repos' : `/orgs/${owner}/repos`, body, token);
    log(`   ✔ 已创建：${repoInfo.html_url}`);
  }

  const branch = repoInfo.default_branch || BRANCH;

  // 刚建的空仓库没有任何提交，Git Data API 会直接返回 409「Git Repository is empty」。
  // 先用 Contents API 建一个占位 README 完成首个提交，稍后会被正式 README 覆盖。
  try {
    await api('GET', `/repos/${owner}/${REPO}/commits?per_page=1`, null, token);
  } catch (e) {
    if (e.status !== 409 && e.status !== 404) throw e;
    await api('PUT', `/repos/${owner}/${REPO}/contents/README.md`, {
      message: 'init repo',
      content: Buffer.from('# christmas-tree-v17.6\n').toString('base64'),
    }, token);
    log('   • 空仓库：已用占位 README 完成首个提交');
  }

  step(3, '上传文件（Git Data API，单次提交）');
  const blobs = [];
  for (const f of files) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    const content = fs.readFileSync(f).toString('base64');
    const blob = await api('POST', `/repos/${owner}/${REPO}/git/blobs`, { content, encoding: 'base64' }, token);
    blobs.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
    log(`   • ${rel}`);
  }

  step(4, '生成提交');
  let baseTree = null;
  let parents = [];
  try {
    const ref = await api('GET', `/repos/${owner}/${REPO}/git/ref/heads/${branch}`, null, token);
    const commit = await api('GET', `/repos/${owner}/${REPO}/git/commits/${ref.object.sha}`, null, token);
    baseTree = commit.tree.sha;
    parents = [ref.object.sha];
    log(`   • 在已有提交 ${ref.object.sha.slice(0, 7)} 之上追加`);
  } catch (e) {
    if (e.status !== 404 && e.status !== 409) throw e;
    log('   • 空仓库，创建首个提交');
  }

  const tree = await api('POST', `/repos/${owner}/${REPO}/git/trees`, { ...(baseTree ? { base_tree: baseTree } : {}), tree: blobs }, token);
  const commit = await api('POST', `/repos/${owner}/${REPO}/git/commits`, {
    message: `deploy: christmas-tree-v17.6 @ ${new Date().toISOString().slice(0, 19)}Z`,
    tree: tree.sha,
    parents,
  }, token);
  log(`   ✔ commit ${commit.sha.slice(0, 7)}`);

  if (parents.length) {
    await api('PATCH', `/repos/${owner}/${REPO}/git/refs/heads/${branch}`, { sha: commit.sha, force: false }, token);
  } else {
    await api('POST', `/repos/${owner}/${REPO}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha }, token);
  }
  log(`   ✔ 已推送 ${branch}`);

  step(5, '开启 GitHub Pages');
  try {
    const cur = await api('GET', `/repos/${owner}/${REPO}/pages`, null, token);
    log(`   • 已开启（source: ${cur.source?.branch || '?'}${cur.source?.path || ''}），触发重新构建`);
    await api('POST', `/repos/${owner}/${REPO}/pages/builds`, {}, token);
  } catch (e) {
    if (e.status !== 404) throw e;
    await api('POST', `/repos/${owner}/${REPO}/pages`, { source: { branch, path: '/' } }, token);
    log('   ✔ 已开启 Pages（main / 根目录）');
  }

  const url = `https://${owner}.github.io/${REPO}/`;
  step(6, '等待首次构建');
  let html = null;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 6000));
    try {
      const p = await api('GET', `/repos/${owner}/${REPO}/pages`, null, token);
      log(`   • ${p.status}${p.html_url ? ' — ' + p.html_url : ''}`);
      if (p.status === 'built') { html = p.html_url; break; }
    } catch (e) { log('   • 查询构建状态失败：' + e.message); }
  }

  console.log('\n========================================');
  console.log('🎄 部署完成');
  console.log('   仓库：' + repoInfo.html_url);
  console.log('   网址：' + (html || url));
  console.log('   首次构建一般 1–2 分钟；打不开先等一会儿再刷新。');
  console.log('========================================');
};

main().catch((e) => {
  console.error('\n✘ 部署失败：' + e.message);
  if (e.status === 401) console.error('  token 无效或已过期，请重新生成（classic PAT 勾选 repo）。');
  if (e.status === 403) console.error('  权限不足：classic PAT 需要 repo 权限；组织仓库还需 SSO 授权。');
  if (e.status === 404) console.error('  找不到资源：检查用户名/仓库名，或 token 对该仓库无权限。');
  if (e.status === 422) console.error('  请求被拒绝：常见于仓库已存在 Pages 配置冲突，或名字被占用。');
  process.exit(1);
});
