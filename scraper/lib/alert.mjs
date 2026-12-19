// Discord webhook and/or Resend email. Both are optional; each needs its own GitHub Actions secret.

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
  if (!env.DISCORD_WEBHOOK_URL && !(env.RESEND_API_KEY && env.ALERT_EMAIL_TO)) log('No alert channel configured (set DISCORD_WEBHOOK_URL or RESEND_API_KEY + ALERT_EMAIL_TO).');
}
