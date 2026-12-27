// Read-only Discord Guild ACL & AI channel scope audit (B153).
// Never mutates channels, roles, or messages; never logs user IDs, secrets, or private message content.
import { pathToFileURL } from 'node:url';

const GUILD = '1487728359482851348';
const VIEW_CHANNEL = 1024n; // 1n << 10n

export async function auditGuildAcl(token, fetcher = fetch) {
  if (typeof token !== 'string' || !token.trim()) {
    return { ok: false, reason: 'NOT_CONFIGURED' };
  }
  const headers = {
    authorization: 'Bot ' + token.trim(),
    accept: 'application/json',
    'user-agent': 'DiscordBot (https://nexoraid-v4.nexoraid.workers.dev, 4.0)',
  };
  const res = await fetcher(`https://discord.com/api/v10/guilds/${GUILD}/channels`, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return { ok: false, reason: 'DISCORD_HTTP_' + res.status };
  const channels = await res.json();
  if (!Array.isArray(channels)) return { ok: false, reason: 'INVALID_CHANNELS_RESPONSE' };

  const categories = channels.filter(c => c.type === 4);
  const textChannels = channels.filter(c => c.type === 0);
  const voiceChannels = channels.filter(c => c.type === 2);
  const ticketChannels = textChannels.filter(c => /^(?:ticket|order)-/i.test(c.name || ''));
  let ticketPrivateOk = 0;
  let ticketEveryoneExposed = 0;
  for (const ch of ticketChannels) {
    const ov = (ch.permission_overwrites || []).find(o => o.id === GUILD);
    const deniesView = ov ? (BigInt(ov.deny || '0') & VIEW_CHANNEL) === VIEW_CHANNEL : false;
    if (deniesView) ticketPrivateOk++;
    else ticketEveryoneExposed++;
  }
  const aiNamedChannels = textChannels.filter(c => /\b(?:ai|hypebot|assistant|tanya)\b/i.test(c.name || ''));
  return {
    ok: ticketEveryoneExposed === 0,
    checked_at: new Date().toISOString(),
    guild_id: GUILD,
    counts: {
      total_channels: channels.length,
      categories: categories.length,
      text_channels: textChannels.length,
      voice_channels: voiceChannels.length,
      ticket_channels: ticketChannels.length,
      ticket_private_verified: ticketPrivateOk,
      ticket_everyone_exposed: ticketEveryoneExposed,
      ai_scoped_channels: aiNamedChannels.length,
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await auditGuildAcl(process.env.DISCORD_MEMBERSHIP_BOT_TOKEN);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
