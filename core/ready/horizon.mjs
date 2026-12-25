export default {
  id: 'horizon',
  description: "The day as the sun's way across the sky, with a few events on it and golden hour glowing at both ends. Made for a wide, clear panel (surface clear) straight on the photo.",
  shape: { sunrise: 'date-time or HH:MM', sunset: 'date-time or HH:MM', events: "[{ id, title: 'a word or two', at: 'date-time or HH:MM' }]", say: 'optional line under it; left out, it says what is next' },
  sample: {
    sunrise: '06:40',
    sunset: '19:20',
    events: [{ id: 'run', title: 'Run', at: '08:00' }, { id: 'sam', title: 'Lunch with Sam', at: '12:30' }, { id: 'demo', title: 'Demo', at: '16:00' }],
  },
  html: `<style>
  .hz { position: relative; }
  .gh-fill .hz { height: 100%; display: flex; flex-direction: column; justify-content: center; }
  svg { display: block; width: 100%; overflow: visible; }
  .ground { stroke: var(--gh-ink); stroke-opacity: 0.35; }
  .path { fill: none; stroke: var(--gh-ink); stroke-opacity: 0.55; stroke-width: 1.8; stroke-dasharray: 1 6; stroke-linecap: round; }
  .day { fill: none; stroke: url(#sky); stroke-width: 2.5; stroke-linecap: round; }
  .sun { fill: #ffd9a0; }
  .halo { fill: url(#halo); }
  .night .sun { fill: none; stroke: var(--gh-ink); stroke-opacity: 0.7; stroke-width: 1.5; } .night .halo { display: none; }
  .ev circle { fill: var(--gh-ink); }
  .ev.past { opacity: 0.45; }
  .ev line { stroke: var(--gh-ink); stroke-opacity: 0.3; }
  text { fill: var(--gh-ink); font: 500 13px var(--gh-sans); }
  text.t { font-size: 12px; font-weight: 400; fill-opacity: 0.75; }
  .say { margin: 8px 0 0; text-align: center; font: 600 clamp(18px, 3vw, 26px)/1.25 var(--gh-display); text-wrap: balance; }
  .gh-clear .say, .gh-clear text { text-shadow: 0 1px 10px rgba(0, 0, 0, 0.45); }
</style>
<script>
// The day as the sun's way across the sky: what is planned hangs on it, and the first and last hour of light glow.
const HOUR = 3_600_000;
const at = (v, otherwise) => {
  if (!v) return new Date(new Date().setHours(otherwise, 0, 0, 0)).getTime();
  if (/^\\d\\d?:\\d\\d$/.test(v)) { const [h, m] = v.split(':'); return new Date().setHours(h, m, 0, 0); }
  return +gh.date(v);
};
const short = (s, n) => (s.length > n ? \`\${s.slice(0, n - 1).trim()}…\` : s);

gh.render((d) => {
  const W = Math.max(260, gh.size.width);
  const wide = W > 520;
  const H = wide ? 140 : 116;
  const up = at(d.sunrise, 7);
  const down = at(d.sunset, 19);
  const now = Date.now();
  const edge = wide ? 46 : 26;
  const ground = H - 26;
  const x = (t) => edge + ((t - up) / (down - up)) * (W - 2 * edge);
  const y = (t) => ground - Math.sin(Math.max(0, Math.min(1, (t - up) / (down - up))) * Math.PI) * (ground - 34);
  const arc = (from, to) => Array.from({ length: 49 }, (_, i) => from + ((to - from) * i) / 48).map((t, i) => \`\${i ? 'L' : 'M'}\${x(t).toFixed(1)} \${y(t).toFixed(1)}\`).join('');
  const light = now > up && now < down;
  const events = (d.events || []).filter((e) => e.at).map((e) => ({ ...e, t: at(e.at) })).filter((e) => e.t >= up && e.t <= down).sort((a, b) => a.t - b.t);
  let edgeOfLast = -Infinity;
  const next = events.find((e) => e.t > now);
  const say = d.say || (next ? html\`\${next.title} \${now > next.t - 45_000 ? 'now' : html\`in \${gh.until(next.t)}\`}\` : light ? html\`Golden hour in \${gh.until(down - HOUR)}\` : now >= down ? 'The day is done' : html\`Sunrise in \${gh.until(up)}\`);
  return html\`<div class="hz \${light ? '' : 'night'}"><svg viewBox="0 0 \${W} \${H}" height="\${H}" role="img" aria-label="The day from sunrise to sunset">
    <defs>
      <linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="\${edge}" x2="\${W - edge}" y1="0" y2="0"><stop offset="0" stop-color="#f3a86b"/><stop offset="0.14" stop-color="#ffe2b0"/><stop offset="0.5" stop-color="#ffffff"/><stop offset="0.86" stop-color="#ffdf9f"/><stop offset="1" stop-color="#f08f5c"/></linearGradient>
      <radialGradient id="halo"><stop offset="0" stop-color="#ffd9a0" stop-opacity="0.9"/><stop offset="0.35" stop-color="#ffc983" stop-opacity="0.35"/><stop offset="1" stop-color="#ffc983" stop-opacity="0"/></radialGradient>
    </defs>
    <line class="ground" x1="0" x2="\${W}" y1="\${ground}" y2="\${ground}"/>
    <path class="path" d="\${arc(up, down)}"/>
    \${now > up && html\`<path class="day" d="\${arc(up, Math.min(now, down))}"/>\`}
    \${events.map((e, i) => {
      const label = short(e.title, W > 420 ? 22 : 12);
      const w = label.length * 6.6;
      const left = Math.max(2, Math.min(W - w - 2, x(e.t) - w / 2));
      const room = left > edgeOfLast + 12 && Math.abs(x(e.t) - x(now)) > (light ? 30 : 0);
      if (room) edgeOfLast = left + w;
      return html\`<g class="ev \${e.t < now ? 'past' : ''}" data-key="e\${e.id ?? i}"><title>\${e.title}</title><circle cx="\${x(e.t)}" cy="\${y(e.t)}" r="4"/>\${room && html\`<text x="\${left}" y="\${y(e.t) - 14}">\${label}</text>\`}</g>\`;
    })}
    <circle class="halo" cx="\${light ? x(now) : W / 2}" cy="\${light ? y(now) : ground}" r="46"/>
    <circle class="sun" cx="\${light ? x(now) : now >= down ? W - edge : edge}" cy="\${light ? y(now) : ground}" r="\${light ? 11 : 7}"/>
    <text class="t" x="\${edge}" y="\${H - 6}" text-anchor="middle">\${gh.time(up).text}</text>
    <text class="t" x="\${W - edge}" y="\${H - 6}" text-anchor="middle">\${gh.time(down).text}</text>
  </svg><p class="say">\${say}</p></div>\`;
});
gh.on('size', gh.draw);
gh.every(60_000, gh.draw);
</script>`,
};
