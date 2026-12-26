// Runs the setup script against a stand-in for Supabase's management API.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = new URL('../', import.meta.url).pathname;
async function run({ schemas = 'public, graphql_public', known = true, anthropic = '', times = 1 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-')), calls = [], applied = [];
  for (const p of ['site/config.js', 'supabase']) cpSync(repo + p, join(dir, p), { recursive: true });
  // Start as a new copy would, whatever setup has since recorded in the real file.
  const file = join(dir, 'site/config.js');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/vapidPublicKey: '[^']*'/, "vapidPublicKey: ''").replace('guidance: true', 'guidance: false'));
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    body = body && JSON.parse(body); const path = req.url.split('/').slice(4).join('/'); calls.push({ method: req.method, path, body });
    let out = [];
    if (path === 'postgrest') { if (req.method === 'PATCH') schemas = body.db_schema; out = { db_schema: schemas }; }
    else if (/from auth\.users/.test(body.query)) out = known ? [{ id: '00000000-0000-0000-0000-000000000001' }] : [];
    else if (/^select name from/.test(body.query)) out = applied.map((name) => ({ name }));
    else if (/^begin;/.test(body.query)) applied.push(body.query.match(/values \('([^']+\.sql)'\);\ncommit/)[1]);
    res.end(JSON.stringify(out));
  });
  await new Promise((r) => server.listen(0, r));
  let code, output = '';
  for (let i = 0; i < times; i++) code = await new Promise((done) => {
    const p = spawn(process.execPath, [join(dir, 'supabase/setup/setup.mjs')], { env: { SUPABASE_API_URL: `http://localhost:${server.address().port}`, SUPABASE_ACCESS_TOKEN: 't', HUB_LOGIN_EMAIL: "o'x@example.com", ANTHROPIC_API_KEY: anthropic, HUB_URL: 'https://someone.github.io/life-hub/' } });
    p.stdout.on('data', (d) => output += d); p.stderr.on('data', (d) => output += d); p.on('close', done);
  });
  server.close(); const config = readFileSync(join(dir, 'site/config.js'), 'utf8'); rmSync(dir, { recursive: true });
  return { code, output, calls, config, schemas };
}
const secretsOf = (c) => Object.fromEntries(c.body.map((s) => [s.name, s.value]));

test('an unknown login changes nothing', async () => {
  const r = await run({ known: false });
  assert.equal(r.code, 1); assert.equal(r.calls.length, 1); assert.doesNotMatch(r.output, /example\.com/);
});
test('keeps the schemas other apps use', async () => {
  const r = await run(); assert.equal(r.code, 0, r.output); assert.equal(r.schemas, 'public, graphql_public, life_hub');
});
test('running twice applies each migration once and keeps the notification key', async () => {
  const r = await run({ times: 2 }); assert.equal(r.code, 0, r.output);
  assert.equal(r.calls.filter((c) => /^begin;/.test(c.body?.query)).length, 1);
  assert.equal(r.calls.filter((c) => c.method === 'PATCH').length, 1);
  const [a, b] = r.calls.filter((c) => c.path === 'secrets').map(secretsOf);
  assert.equal(Buffer.from(a.VAPID_PRIVATE_KEY, 'base64url').length, 32); assert.equal(Buffer.from(a.VAPID_PUBLIC_KEY, 'base64url').length, 65);
  assert.equal(b.VAPID_PRIVATE_KEY, undefined); assert.ok(r.config.includes(`vapidPublicKey: '${a.VAPID_PUBLIC_KEY}'`));
  assert.ok(!r.config.includes(a.VAPID_PRIVATE_KEY) && !r.output.includes(a.VAPID_PRIVATE_KEY) && !r.output.includes(a.HUB_CRON_SECRET));
});
test('guidance is on only with a key', async () => {
  assert.match((await run()).config, /guidance: false/); assert.match((await run({ anthropic: 'k' })).config, /guidance: true/);
});
