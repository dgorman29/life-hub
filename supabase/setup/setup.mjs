// Sets up the hub's part of the Supabase project. Run by .github/workflows/setup.yml.
// Safe to run again: it never deletes or replaces hub data, and it touches nothing
// that belongs to other apps in the project apart from adding "life_hub" to the
// list of schemas the API serves.
// Needs SUPABASE_ACCESS_TOKEN and HUB_LOGIN_EMAIL. ANTHROPIC_API_KEY is optional.
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url), configFile = new URL('site/config.js', root);
const { SUPABASE_ACCESS_TOKEN: token, HUB_LOGIN_EMAIL: email, ANTHROPIC_API_KEY: anthropic, HUB_URL: hubUrl } = process.env;
const api = process.env.SUPABASE_API_URL || 'https://api.supabase.com';
function stop(message) { console.error(`::error::${message}`); process.exit(1); }
if (!token) stop('Add a SUPABASE_ACCESS_TOKEN repository secret, then run this again.');
if (!email) stop('Add a HUB_LOGIN_EMAIL repository secret, then run this again.');
if (!hubUrl) stop('HUB_URL is not set.');

let config = readFileSync(configFile, 'utf8');
const projectUrl = config.match(/supabaseUrl: '([^']+)'/)[1];
const ref = new URL(projectUrl).hostname.split('.')[0];

async function call(method, path, body) {
  const res = await fetch(`${api}/v1/projects/${ref}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  // Say where it failed, not what was sent: requests can hold secrets.
  if (!res.ok) stop(`Supabase answered ${res.status} to ${method} ${path}${res.status === 401 ? '. Check SUPABASE_ACCESS_TOKEN.' : ''} ${path === '/secrets' ? '' : text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const sql = (query) => call('POST', '/database/query', { query });
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// 1. The login has to exist before anything is changed.
const login = await sql(`select id from auth.users where lower(email) = lower(${quote(email.trim())})`);
if (!login.length) stop('No login in this Supabase project has the address in HUB_LOGIN_EMAIL.');

// 2. Tables and access rules, once each.
await sql(`create schema if not exists life_hub_setup; create table if not exists life_hub_setup.migrations (name text primary key, applied_at timestamptz not null default now()); revoke all on schema life_hub_setup from public;`);
const applied = new Set((await sql('select name from life_hub_setup.migrations')).map((r) => r.name));
const folder = new URL('supabase/migrations/', root);
for (const name of readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()) {
  if (applied.has(name)) continue;
  await sql(`begin;\n${readFileSync(new URL(name, folder), 'utf8')}\ninsert into life_hub_setup.migrations (name) values (${quote(name)});\ncommit;`);
  console.log('Applied', name);
}
await sql(`insert into life_hub.members (user_id) values (${quote(login[0].id)}) on conflict do nothing`);
console.log('Login added to the hub.');

// 3. Let the API serve the hub's schema, keeping every schema already served.
const served = (await call('GET', '/postgrest')).db_schema.split(',').map((s) => s.trim()).filter(Boolean);
if (!served.includes('life_hub')) await call('PATCH', '/postgrest', { db_schema: [...served, 'life_hub'].join(', ') });
console.log('API serves the hub.');

// 4. Keys. The notification key pair is kept once made, or phones would need to opt in again.
const cronSecret = randomBytes(32).toString('hex');
const secrets = { HUB_CRON_SECRET: cronSecret, HUB_ORIGIN: new URL(hubUrl).origin, VAPID_SUBJECT: hubUrl };
if (/vapidPublicKey: ''/.test(config)) {
  const pair = createECDH('prime256v1'); pair.generateKeys();
  secrets.VAPID_PUBLIC_KEY = pair.getPublicKey().toString('base64url');
  // Leading zero bytes are dropped by getPrivateKey, and the key must be 32 bytes.
  secrets.VAPID_PRIVATE_KEY = Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32).toString('base64url');
  config = config.replace(/vapidPublicKey: ''/, `vapidPublicKey: '${secrets.VAPID_PUBLIC_KEY}'`);
}
if (anthropic) { secrets.ANTHROPIC_API_KEY = anthropic; config = config.replace('guidance: false', 'guidance: true'); }
await call('POST', '/secrets', Object.entries(secrets).map(([name, value]) => ({ name, value })));

// 5. Hourly check. The function itself sends only where it is 6 AM on a weekday,
// so daylight saving and travel need no changes.
const vault = (name, value) => `do $do$ declare found uuid; begin
  select id into found from vault.secrets where name = ${quote(name)};
  if found is null then perform vault.create_secret(${quote(value)}, ${quote(name)});
  else perform vault.update_secret(found, ${quote(value)}); end if; end $do$;`;
await sql(`create extension if not exists pg_cron; create extension if not exists pg_net;
${vault('life_hub_url', projectUrl)}
${vault('life_hub_cron_secret', cronSecret)}
select cron.schedule('life-hub-reminder', '38 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'life_hub_url') || '/functions/v1/hub-reminder',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-hub-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'life_hub_cron_secret')),
    body := '{}'::jsonb)
$job$);`);
console.log('Weekday reminder scheduled.');

writeFileSync(configFile, config);
console.log(anthropic ? 'Guidance is on.' : 'Guidance is off: no ANTHROPIC_API_KEY secret.');
