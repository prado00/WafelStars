'use strict';
// Simple JSON-file storage shared by the web server and the bot.
// NOTE: on Render's free plan the disk is wiped on every deploy/restart.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const empty = () => ({ users: {}, listings: [], favorites: {}, orders: [], reviews: [], giveaways: [], tx: [] });

function init() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, JSON.stringify(empty(), null, 2));
  } catch (e) {
    console.error('Cannot prepare database file:', e.message);
  }
}

function readDB() {
  let raw;
  try { raw = fs.readFileSync(DB_PATH, 'utf8'); } catch { return empty(); }
  try {
    return { ...empty(), ...JSON.parse(raw) };
  } catch (e) {
    // Never silently overwrite a damaged file: keep a copy first
    try { fs.writeFileSync(`${DB_PATH}.corrupt-${Date.now()}`, raw); } catch {}
    console.error('db.json is damaged, a backup copy was saved:', e.message);
    return empty();
  }
}

function writeDB(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

module.exports = { DATA_DIR, DB_PATH, init, readDB, writeDB };
