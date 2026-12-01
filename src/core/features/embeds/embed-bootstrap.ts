/**
 * Self-contained async embed bootstrap. Prefills are supplied in the script src query:
 * name (160 chars), email (320), answer.<questionKey> (repeat for multiple choice,
 * up to 25 keys / 50 values per key / 4000 chars per value), and utm_source,
 * utm_medium, utm_campaign, utm_term, utm_content or source (500 chars each).
 * Only these bounded fields are copied to the iframe; data attributes retain their
 * existing handle, event slug and inline, floating widget, popup link and modal meanings. Values never verify identity.
 * A routing integration can supply its returned route token in data-dial-routing-handoff.
 */
export const embedBootstrap = String.raw`(() => {
  const current = document.currentScript;
  const boot = () => {
    const scripts = current ? [current] : Array.from(document.querySelectorAll('script[data-dial-embed][src*="/embed/dial.js"]'));
    scripts.forEach(script => {
      if (script.dataset.dialMounted) return;
      const handle = script.dataset.dialHandle, slug = script.dataset.dialEmbed, mode = script.dataset.dialMode || 'inline';
      if (!handle || !slug || !['inline', 'modal', 'floating', 'text'].includes(mode)) return;
      script.dataset.dialMounted = 'true';
      const scriptUrl = new URL(script.src, window.location.href), source = scriptUrl.origin;
      const query = new URLSearchParams(), answerKeys = new Map();
      const routing = script.dataset.dialRoutingHandoff;
      if (routing && /^[A-Za-z0-9_-]{43}$/.test(routing)) query.set('routing', routing);
      const limits = { name: 160, email: 320, utm_source: 500, utm_medium: 500, utm_campaign: 500, utm_term: 500, utm_content: 500, source: 500 };
      for (const [key, value] of scriptUrl.searchParams) {
        if (Object.hasOwn(limits, key) && value.length <= limits[key] && !query.has(key)) query.set(key, value);
        if (!/^answer\.[A-Za-z0-9_-]{1,100}$/.test(key) || value.length > 4000) continue;
        if (!answerKeys.has(key) && answerKeys.size >= 25) continue;
        const values = answerKeys.get(key) || new Set();
        if (values.size < 50 && !values.has(value)) { values.add(value); query.append(key, value); }
        answerKeys.set(key, values);
      }
      const delivered = new Set();
      let activeFrame, lastDate;
      window.addEventListener('message', message => {
        if (message.origin !== source || !activeFrame?.contentWindow || activeFrame.contentWindow !== message.source) return;
        const data = message.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'dial:date-selected') {
          if (typeof data.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || data.date === lastDate) return;
          lastDate = data.date;
          window.dispatchEvent(new CustomEvent(data.type, { detail: { date: data.date } }));
          return;
        }
        if (!['dial:booked', 'dial:rescheduled', 'dial:canceled'].includes(data.type) || typeof data.bookingReference !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(data.bookingReference)) return;
        const rescheduled = data.type === 'dial:rescheduled';
        if (rescheduled && (!Number.isSafeInteger(data.sequence) || data.sequence < 1)) return;
        const key = data.type + ':' + data.bookingReference + (rescheduled ? ':' + data.sequence : '');
        if (delivered.has(key)) return;
        delivered.add(key);
        if (data.type === 'dial:booked') lastDate = undefined;
        window.dispatchEvent(new CustomEvent(data.type, { detail: { bookingReference: data.bookingReference } }));
        if (data.type === 'dial:booked' && typeof data.redirectUrl === 'string') {
          try { const url = new URL(data.redirectUrl); if (url.protocol === 'https:' && !url.username && !url.password) window.location.assign(url.href); } catch { /* Invalid redirects never navigate. */ }
        }
      });
      const frame = () => {
        const f = document.createElement('iframe'), parent = window.location.origin;
        const url = new URL('/embed/' + encodeURIComponent(handle) + '/' + encodeURIComponent(slug), source);
        url.search = query.toString(); url.searchParams.set('parent', parent); url.hash = 'dial-parent=' + encodeURIComponent(parent);
        f.src = url.href; f.referrerPolicy = 'no-referrer'; f.title = 'Book ' + slug; f.loading = mode === 'inline' ? 'lazy' : 'eager';
        f.style.cssText = 'display:block;width:100%;border:0;background:transparent;' + (mode === 'inline' ? 'min-height:680px' : 'height:min(680px,calc(100dvh - 48px))');
        lastDate = undefined;
        activeFrame = f;
        return f;
      };
      if (mode === 'inline') { script.insertAdjacentElement('afterend', frame()); return; }
      const bind = trigger => {
        trigger.setAttribute('aria-haspopup', 'dialog');
        const open = event => {
          if (trigger instanceof HTMLAnchorElement && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
          event.preventDefault();
          if (activeFrame) return;
          const shell = document.createElement('div'), card = document.createElement('div'), close = document.createElement('button'), f = frame();
          let dismiss;
          const keydown = e => {
            if (e.key === 'Escape') { e.preventDefault(); dismiss(); return; }
            if (e.key === 'Tab') {
              const items = Array.from(shell.querySelectorAll('button,[href],iframe')).filter(item => !item.hasAttribute('disabled'));
              if (!items.length) return;
              const first = items[0], last = items[items.length - 1];
              if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
              else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
          };
          dismiss = () => { document.removeEventListener('keydown', keydown); activeFrame = undefined; shell.remove(); trigger.focus(); };
          shell.setAttribute('role', 'dialog'); shell.setAttribute('aria-modal', 'true'); shell.setAttribute('aria-label', 'Schedule a time');
          shell.style.cssText = 'position:fixed;z-index:2147483647;inset:0;padding:24px;display:grid;place-items:center;background:rgba(8,36,31,.48)';
          card.style.cssText = 'position:relative;width:min(760px,100%);max-height:100%;overflow:auto;background:#fffefa;border-radius:18px';
          close.type = 'button'; close.textContent = 'Close'; close.setAttribute('aria-label', 'Close scheduling window');
          close.style.cssText = 'position:absolute;right:10px;top:10px;z-index:1;min-height:44px;padding:0 12px;border:0;border-radius:8px;background:#fff;color:#1d1c1a;font:600 14px system-ui';
          close.addEventListener('click', dismiss); shell.addEventListener('click', e => { if (e.target === shell) dismiss(); }); document.addEventListener('keydown', keydown);
          card.append(close, f); shell.append(card); document.body.append(shell); close.focus();
        };
        trigger.addEventListener('click', open);
        if (!(trigger instanceof HTMLButtonElement || trigger instanceof HTMLAnchorElement)) {
          trigger.setAttribute('role', 'button'); trigger.tabIndex = 0;
          trigger.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); trigger.click(); } });
        }
      };
      if (mode === 'floating') {
        const trigger = document.createElement('button');
        trigger.type = 'button'; trigger.textContent = 'Book a time';
        trigger.style.cssText = 'position:fixed;z-index:2147483646;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));min-height:44px;padding:0 18px;border:0;border-radius:999px;background:#153d34;color:#fff;font:600 16px system-ui;cursor:pointer';
        bind(trigger);
        document.body.append(trigger);
        return;
      }
      if (mode === 'text') {
        const link = script.previousElementSibling;
        if (link instanceof HTMLAnchorElement && link.dataset.dialText === handle + '/' + slug && link.origin === source) bind(link);
        return;
      }
      document.querySelectorAll('[data-dial-embed]:not(script)').forEach(trigger => {
        if (trigger.getAttribute('data-dial-embed') === slug) bind(trigger);
      });
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();`;
