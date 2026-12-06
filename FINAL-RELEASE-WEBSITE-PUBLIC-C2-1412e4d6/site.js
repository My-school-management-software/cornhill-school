'use strict';
(() => {
  const ua = navigator.userAgent || '';
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const id = /Android/i.test(ua) ? 'android' : /Windows|Win32|Win64/i.test(`${ua} ${platform}`) ? 'windows' : null;
  if (id) {
    document.getElementById(id)?.classList.add('preferred');
    document.getElementById('device').textContent = `Browser appears to be on ${id === 'windows' ? 'Windows' : 'Android'}.`;
  }
  // Local file previews keep the safe static fallback. Hosted previews can read status.
  if (location.protocol !== 'https:' && location.protocol !== 'http:') return;
  fetch('artifacts.json', {cache:'no-store', redirect:'error', credentials:'omit'})
    .then(r => { if (!r.ok) throw new Error('catalog unavailable'); return r.json(); })
    .then(c => {
      if (c.schemaVersion !== 1 || c.channel !== 'public' || c.status !== 'awaiting-release-approval' || !Array.isArray(c.platforms)) return;
      for (const item of c.platforms) {
        if (!['windows','android'].includes(item.id) || item.status !== 'pending' ||
            item.downloadUrl !== null || item.sha256 !== null || item.version !== null) continue;
        document.getElementById(`${item.id}-version`).textContent = 'Not released';
      }
    }).catch(() => {});
})();
