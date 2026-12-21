// Phone alerts through ntfy (topic in data/alerts.json, no secret needed), plus optional Discord webhook
// and Resend email (each needs its own GitHub Actions secret).
import { readFileSync } from 'node:fs';

const ALERTS = (() => { try { return JSON.parse(readFileSync(new URL('../../data/alerts.json', import.meta.url), 'utf8')); } catch { return {}; } })();
const DASH = 'https://bradenw77.github.io/Desktop/';

// One push to the phone. Only public listing info or counts go here: the topic is readable by anyone who knows it.
export async function sendNtfy({ title, message, click, tags = [], priority = 3 }, env = process.env) {
  const topic = env.NTFY_TOPIC || ALERTS.ntfyTopic;
  if (!topic || env.NTFY_OFF === '1') return false;
  const r = await fetch(ALERTS.ntfyServer || 'https://ntfy.sh', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, title: title.slice(0, 200), message: message.slice(0, 3800), click: click || DASH, tags, priority }),
  });
  if (!r.ok) throw new Error(`ntfy HTTP ${r.status}`);
  return true;
}

// "12 new landowners" style alert for a tab, with a link that opens that tab.
export async function notifyCounts(label, n, tab, env = process.env, log = console.log) {
  if (!n) return;
  try { if (await sendNtfy({ title: `Lease Scout: ${n} new ${label.toLowerCase()}`, message: `Open the ${label} tab to see them.`, click: `${DASH}#tab=${tab}`, tags: ['deer'] }, env)) log('Phone alert sent'); }
  catch (e) { log(`Phone alert failed: ${e.message}`); }
}

// New items from a public list (leases, land for sale, bulletin ads): titles and links only.
export async function notifyList(label, items, tab, line = (x) => x.title, env = process.env, log = console.log) {
  if (!items.length) return;
  const body = items.slice(0, 8).map((x) => `• ${line(x)}`).join('\n') + (items.length > 8 ? `\n…and ${items.length - 8} more` : '');
  try { if (await sendNtfy({ title: `Lease Scout: ${items.length} new ${label.toLowerCase()}`, message: body, click: items.length === 1 && items[0].url ? items[0].url : `${DASH}#tab=${tab}`, tags: ['deer'] }, env)) log('Phone alert sent'); }
  catch (e) { log(`Phone alert failed: ${e.message}`); }
}

const money = (n) => (n == null ? '?' : `$${Math.round(n).toLocaleString('en-US')}`);

export function describe(l) {
  const s = l.score;
  const pp = s.perPersonEffective != null
    ? `${money(s.perPersonEffective)}/person${s.perPersonEstimated ? ' (est. 1 per 100 ac)' : l.priceBasis === 'total÷members' ? ' (total ÷ members)' : l.priceBasis === 'club dues' ? ' (dues as posted)' : ''}`
    : 'price unknown';
  const bits = [
    `${l.state}${l.county ? ` · ${l.county} Co.` : ''}`,
    l.acres ? `${Math.round(l.acres).toLocaleString('en-US')} ac` : null,
    pp,
    l.total != null ? `tract ${money(l.total)}` : null,
    `score ${s.score}`,
  ].filter(Boolean);
  return { title: l.title, line: bits.join(' · '), tags: s.tags.join(', '), url: l.url, strong: s.budget === 'strong' };
}

export async function sendDiscord(webhook, matches, changes, dashboardUrl) {
  const embeds = matches.slice(0, 20).map((l) => {
    const d = describe(l);
    return {
      title: `${d.strong ? '⭐ ' : ''}${d.title}`.slice(0, 250),
      url: d.url,
      description: `${d.line}${d.tags ? `\n${d.tags}` : ''}`.slice(0, 1000),
      color: d.strong ? 0x2e7d32 : 0x8d6e63,
    };
  });
  for (const c of changes.slice(0, 5)) {
    embeds.push({ title: `👀 Page changed: ${c.name}`.slice(0, 250), url: c.url, description: c.excerpt.slice(0, 300), color: 0x607d8b });
  }
  const header = `**Lease Scout:** ${matches.length} new match${matches.length === 1 ? '' : 'es'} ≤ $3,000/person`
    + (changes.length ? `, ${changes.length} watched page${changes.length === 1 ? '' : 's'} changed` : '')
    + (dashboardUrl ? `\n${dashboardUrl}` : '');
  for (let i = 0; i < Math.max(1, embeds.length); i += 10) {
    const body = { username: 'Lease Scout', content: i === 0 ? header : undefined, embeds: embeds.slice(i, i + 10) };
    const r = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`Discord HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function sendResend({ apiKey, to, from }, matches, changes, dashboardUrl) {
  const rows = matches.map((l) => {
    const d = describe(l);
    return `<li style="margin-bottom:10px"><a href="${esc(d.url)}"><b>${d.strong ? '⭐ ' : ''}${esc(d.title)}</b></a><br>${esc(d.line)}${d.tags ? `<br><i>${esc(d.tags)}</i>` : ''}</li>`;
  }).join('');
  const ch = changes.map((c) => `<li><a href="${esc(c.url)}">${esc(c.name)}</a> changed</li>`).join('');
  const html = `<h2>Lease Scout</h2><p>${matches.length} new match(es) at or under $3,000/person.</p><ul>${rows}</ul>`
    + (ch ? `<h3>Watched pages that changed</h3><ul>${ch}</ul>` : '')
    + (dashboardUrl ? `<p><a href="${esc(dashboardUrl)}">Open the dashboard</a></p>` : '');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: to.split(',').map((x) => x.trim()),
      subject: `Lease Scout: ${matches.length} new lease match${matches.length === 1 ? '' : 'es'}`,
      html,
    }),
  });
  if (!r.ok) throw new Error(`Resend HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export async function notify(matches, changes, env = process.env, log = console.log) {
  if (!matches.length && !changes.length) return;
  const dash = env.DASHBOARD_URL || '';
  if (matches.length) await notifyList('lease matches', matches, 'matches', (l) => { const d = describe(l); return `${d.strong ? '⭐ ' : ''}${d.title} (${d.line})`; }, env, log);
  if (changes.length) await notifyList('watched page changes', changes.map((c) => ({ title: c.name, url: c.url })), 'sources', (c) => c.title, env, log);
  if (env.DISCORD_WEBHOOK_URL) {
    try { await sendDiscord(env.DISCORD_WEBHOOK_URL, matches, changes, dash); log('Discord alert sent'); }
    catch (e) { log(`Discord alert failed: ${e.message}`); }
  }
  if (env.RESEND_API_KEY && env.ALERT_EMAIL_TO && matches.length) {
    try {
      await sendResend({ apiKey: env.RESEND_API_KEY, to: env.ALERT_EMAIL_TO, from: env.ALERT_EMAIL_FROM || 'Lease Scout <onboarding@resend.dev>' }, matches, changes, dash);
      log('Resend email sent');
    } catch (e) { log(`Resend email failed: ${e.message}`); }
  }
}
