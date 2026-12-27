# Life operations hub

A private planner that installs on a phone: today's to-dos and dates, plans, decisions, a weekly check-in, written values and a parenting section.

The code holds no personal information. Everything entered in the hub is stored in Supabase behind a sign-in, and only logins listed in `life_hub.members` can read or write it.

## Set up

1. In **Settings > Secrets and variables > Actions**, add these repository secrets:
   - `SUPABASE_ACCESS_TOKEN`: from the Supabase dashboard, Account > Access Tokens.
   - `HUB_LOGIN_EMAIL`: the address you already use to sign in to an app in this Supabase project.
   - `ANTHROPIC_API_KEY` (optional): turns on "Ask for guidance". Use is billed to that key.
2. In **Settings > Pages**, set the source to **GitHub Actions**. On GitHub's free plan the repository must be public.
3. In **Actions**, run **Set up Supabase**. It then deploys the site.
4. Open the site, sign in, and choose **Account > Bring in a backup** to load a file saved with **Download a backup**.
5. On an iPhone, tap Share > Add to Home Screen, open the hub from there, then **Account > Turn on reminders**.

Setup can be run again at any time, for example after adding a secret. It does not delete or replace hub data.

## Parts

| Path | What it is |
| --- | --- |
| `site/` | The page, with no build step. `backend.js` connects it to Supabase; `sw.js` handles offline use and notifications |
| `site/parenting.js` | The weekly parenting questions and starting topics |
| `supabase/migrations/` | Tables and access rules, all in the `life_hub` schema |
| `supabase/functions/hub-reminder` | Weekday reminder, sent at about 6:38 AM in each device's time zone |
| `supabase/functions/hub-ask` | Passes guidance questions to Claude |
| `supabase/setup/setup.mjs` | What the setup workflow runs |

To-dos marked quiet stay in Plan. They are left out of Today and reminders, and Claude is told not to bring them up.

## Tests

`npm test` checks the reminder's wording and the setup script. `tests/run-database.sh` checks the access rules on a throwaway Postgres (run it as a non-root user).

## Remove

This deletes all hub data. Download a backup first.

```sql
select cron.unschedule('life-hub-reminder');
delete from vault.secrets where name in ('life_hub_url', 'life_hub_cron_secret');
drop schema life_hub cascade;
drop schema life_hub_setup cascade;
```

Then remove `life_hub` from the exposed schemas in Supabase's API settings, and delete the two functions.
