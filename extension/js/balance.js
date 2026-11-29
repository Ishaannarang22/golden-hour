// Balance mode: outside your uptime hours (or on days off), productivity features fade away.
import { settings, on } from './store.js';

export const HOURS = { '8:30-4:30': [8.5, 16.5], '9-5': [9, 17], '9:30-5:30': [9.5, 17.5] };

export function isDowntime(now = new Date()) {
  const b = settings.balance;
  if (!b.enabled) return false;
  const day = now.getDay();
  const workday = b.days === 'every' ? true : b.days === 'custom' ? b.customDays.includes(day) : day >= 1 && day <= 5;
  if (!workday) return true;
  const [start, end] = b.hours === 'custom' ? [b.customStart, b.customEnd] : HOURS[b.hours] || HOURS['9-5'];
  const h = now.getHours() + now.getMinutes() / 60;
  return h < start || h >= end;
}

function apply() {
  document.body.classList.toggle('downtime', isDowntime());
}

export function initBalance() {
  apply();
  on('settings', apply);
  setInterval(apply, 60_000);
}
