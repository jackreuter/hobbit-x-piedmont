window.audit = () => {
  const W = innerWidth, H = innerHeight, out = [];
  const sel = 'button, .card:not(.back), .fan-item, .pv-item, .player-badge, .prompt, .menu, .modal > *, .zone-window, .lib-overlay > *, .toast, .banner, .staging-card, select, input';
  const label = (e) => (e.innerText || e.alt || e.querySelector?.('img')?.alt || e.className || e.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 40);
  const scroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)) return p; } return null; };
  for (const e of document.querySelectorAll(sel)) {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const sc = scroller(e);
    const box = sc ? sc.getBoundingClientRect() : { left: 0, top: 0, right: W, bottom: H };
    if (!sc && (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1)) out.push(`OFFSCREEN ${label(e)} [${r.left|0},${r.top|0} ${r.width|0}x${r.height|0}]`);
    // is its centre (clipped to its scroll box) clickable?
    const cx = Math.min(Math.max(r.left + r.width / 2, box.left + 2), box.right - 2), cy = Math.min(Math.max(r.top + Math.min(r.height / 2, 12), box.top + 2), box.bottom - 2);
    if (cx < 0 || cy < 0 || cx > W || cy > H) continue;
    if (e.matches('button, .fan-item, .pv-item, select, input')) {
      const hit = document.elementFromPoint(cx, cy);
      if (hit && !e.contains(hit) && !hit.contains(e)) out.push(`COVERED ${e.tagName.toLowerCase()} "${label(e)}" by ${hit.className || hit.tagName} "${label(hit)}"`);
    }
  }
  if (document.documentElement.scrollWidth > W + 1) out.push(`PAGE scrolls sideways: ${document.documentElement.scrollWidth}`);
  return out.length ? out : 'ok';
};
