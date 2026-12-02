'use strict';

function matchesSyntheticOrigin(value, prefix) {
  if (typeof value !== 'string') return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  return url.origin === value && url.protocol === 'https:' && !url.port && url.hostname.startsWith(prefix) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname.slice(prefix.length)) &&
    !/\.(?:localhost|vercel\.app|supabase\.co)$/.test(url.hostname);
}

const cloudflareAuthority = 'https://chs-authority.info-cornhillnurandprisch2026.workers.dev';
const cloudflareRelay = 'https://chs-relay.info-cornhillnurandprisch2026.workers.dev';

module.exports = {
  cloudflareAuthority, cloudflareRelay,
  isSyntheticExternalOrigin: value => value === cloudflareAuthority || matchesSyntheticOrigin(value, 'chs-validation.'),
  isSyntheticRelayOrigin: value => matchesSyntheticOrigin(value, 'chs-relay.'),
  matchesSyntheticRelay: (authority, relay) => authority === cloudflareAuthority || relay === cloudflareRelay
    ? authority === cloudflareAuthority && relay === cloudflareRelay
    : relay === undefined || matchesSyntheticOrigin(relay, 'chs-relay.')
};
