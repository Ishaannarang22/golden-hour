// The front page shows the visitor's own time, as the new tab does.
const clock = document.getElementById('clock');
const hello = document.getElementById('hello');
function tick() {
  const now = new Date();
  const h = now.getHours();
  clock.textContent = `${h % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}`;
  hello.textContent = h >= 5 && h < 12 ? 'Good morning.' : h >= 12 && h < 17 ? 'Good afternoon.' : 'Good evening.';
  setTimeout(tick, 60_000 - (now % 60_000) + 20);
}
tick();
