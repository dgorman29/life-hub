// Sends the weekday morning reminder to each device that turned it on.
// Called hourly by pg_cron (supabase/setup/schedule.sql).
// Secrets: HUB_CRON_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import webpush from "npm:web-push@3.6.7";
import { buildMessage, localTime } from "./message.js";

type Device = { endpoint: string; owner: string; p256dh: string; auth: string; timezone: string };

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`${k} is not set`);
  return v;
};

Deno.serve(async (req) => {
  if (req.headers.get("x-hub-secret") !== env("HUB_CRON_SECRET")) return new Response("Forbidden", { status: 403 });
  webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { db: { schema: "life_hub" }, auth: { persistSession: false } });

  const subs = await db.from("push_subscriptions").select("*");
  if (subs.error) throw subs.error;
  const now = new Date();
  const byOwner = Map.groupBy(subs.data as Device[], (s) => s.owner);
  let sent = 0, failed = 0;

  for (const [owner, devices] of byOwner) {
    // Each device is reminded at 6 AM where it was set up; a person gets one round a day.
    const ready = devices.filter((d) => { const t = localTime(now, d.timezone); return t.hour === 6 && !t.weekend; });
    if (!ready.length) continue;
    const { today } = localTime(now, ready[0].timezone);
    const claim = await db.from("reminder_log").insert({ owner, sent_on: today });
    if (claim.error) { if (claim.error.code !== "23505") throw claim.error; continue; }

    const docs = [];
    for (let from = 0;; from += 500) {
      const page = await db.from("docs").select("collection,id,data").eq("owner", owner).order("collection").order("id").range(from, from + 499);
      if (page.error) { await db.from("reminder_log").delete().eq("owner", owner).eq("sent_on", today); throw page.error; }
      docs.push(...page.data);
      if (page.data.length < 500) break;
    }
    const payload = JSON.stringify(buildMessage(docs, today));
    for (const d of ready) {
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 6 * 3600 });
        sent++;
      } catch (e) {
        failed++;
        const status = (e as { statusCode?: number }).statusCode;
        console.error("Push failed", status);
        if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("endpoint", d.endpoint);
      }
    }
  }
  return Response.json({ sent, failed });
});
