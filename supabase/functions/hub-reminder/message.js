// Works out what a morning reminder says. No network and no clock, so it is easy to test.
const DAY = 864e5;
const at = (iso) => Date.parse(iso + 'T00:00:00Z');
const plus = (iso, n) => new Date(at(iso) + n * DAY).toISOString().slice(0, 10);

export function localTime(now, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { today: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekend: p.weekday === 'Sat' || p.weekday === 'Sun' };
}

const list = (items, max = 3) => items.slice(0, max).map((t) => t.title).join('; ') + (items.length > max ? `; and ${items.length - max} more` : '');

export function buildMessage(docs, today) {
  const of = (c) => docs.filter((d) => d.collection === c).map((d) => ({ id: d.id, ...d.data }));
  // Quiet to-dos are ones the person asked not to be reminded of.
  const tasks = of('tasks').filter((t) => !t.done && !t.quiet);
  const lines = [], soon = plus(today, 3);
  const due = tasks.filter((t) => t.due && t.due <= soon).sort((a, b) => a.due.localeCompare(b.due));
  const add = (label, items) => { if (items.length) lines.push(`${label}: ${list(items)}`); };
  add('Overdue', due.filter((t) => t.due < today));
  add('Due today', due.filter((t) => t.due === today));
  add('Due soon', due.filter((t) => t.due > today));
  add('To decide', of('decisions').filter((d) => !d.decision && d.by && d.by <= plus(today, 7)));
  add('To look back on', of('decisions').filter((d) => d.decision && d.lookback && !d.looked && d.lookback <= today));
  const dom = +today.slice(8), dow = new Date(at(today)).getUTCDay();
  const firstWeekday = dow > 0 && dow < 6 && (dom === 1 || (dow === 1 && dom <= 3));
  add('Coming up', of('dates').filter((d) => d.approx ? firstWeekday && d.date.slice(0, 7) === today.slice(0, 7) : d.date >= today && d.date <= plus(today, 14)));
  if (dow === 1) {
    const last = of('checkins').find((c) => c.id === plus(today, -7));
    if (!last) lines.push('No check-in for last week yet.');
    else if (last.focus) lines.push(`This week's focus: ${last.focus}`);
  }
  if (!due.length) {
    const open = tasks.filter((t) => !t.due && t.priority != null);
    const best = open.map((t) => t.priority).sort()[0];
    const top = open.filter((t) => t.priority === best).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    if (top.length) {
      const start = (Math.floor(at(today) / DAY) * 3) % top.length; // different ones each day
      const pick = [...top.slice(start), ...top.slice(0, start)].slice(0, 3);
      lines.push('Nothing due. Options for today: ' + pick.map((t) => t.title + (t.size ? ` (${t.size})` : '')).join('; '));
    } else lines.push('Nothing is due.');
  }
  return { title: 'Today in your hub', body: lines.join('\n').slice(0, 1200) };
}
