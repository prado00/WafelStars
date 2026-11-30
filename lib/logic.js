'use strict';
// Pure helper functions (no Telegram / Express dependencies, easy to test).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ESC[c]);
const num = n => Number(n).toLocaleString('ru-RU');

// "150", "1 500", "150.7" -> integer, otherwise null
function parsePositiveInt(text, max = 10000000) {
  const s = String(text || '').trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.floor(Number(s));
  return n >= 1 && n <= max ? n : null;
}

function priceWithMarkup(base, percent) {
  const p = Number(percent) || 0;
  return Math.ceil(base * (1 + p / 100));
}

function parseAdminIds(str) {
  return new Set(String(str || '').split(/[,\s]+/).filter(x => /^\d+$/.test(x)));
}

function shortName(u) {
  return String((u && (u.first_name || u.username)) || 'Аноним').slice(0, 20);
}

// Real numbers taken from the transaction log (nothing is invented)
function counters(db) {
  let stars = 0, gifts = 0, premiums = 0;
  for (const t of db.tx || []) {
    if (t.type === 'topup' && !t.refunded) stars += t.stars;
    if (t.type === 'gift') gifts += 1;
    if (t.type === 'premium') premiums += 1;
  }
  return { stars, gifts, premiums };
}

function topClients(db, n = 10) {
  return Object.values(db.users || {})
    .filter(u => (u.spent || 0) > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, n);
}

const MEDALS = ['🥇', '🥈', '🥉'];
const medal = i => MEDALS[i] || `${i + 1}.`;

module.exports = { esc, num, parsePositiveInt, priceWithMarkup, parseAdminIds, shortName, counters, topClients, medal };
