// Both values are public by design: they ship in the page, and the database rules
// (supabase/migrations) decide who can read what. Never put a secret key here.
window.HUB_CONFIG = {
  supabaseUrl: 'https://gcnkkdowaywisfbpipjd.supabase.co', // shared with the GTD dashboard
  supabaseKey: 'sb_publishable_NpZnNVO98V8vmHbBRZTLTg_uee8hVMa',
  vapidPublicKey: '',    // enables phone reminders; see README
  guidance: false        // true once the hub-ask function is deployed
};
