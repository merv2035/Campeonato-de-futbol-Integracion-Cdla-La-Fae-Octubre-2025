const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'db.sqlite');
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new sqlite3.Database(DB_PATH);

const initSql = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  grp TEXT
);

CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  home_team_id INTEGER NOT NULL,
  away_team_id INTEGER NOT NULL,
  home_goals INTEGER DEFAULT 0,
  away_goals INTEGER DEFAULT 0,
  date TEXT,
  played INTEGER DEFAULT 0,
  is_final INTEGER DEFAULT 0,
  FOREIGN KEY(home_team_id) REFERENCES teams(id),
  FOREIGN KEY(away_team_id) REFERENCES teams(id)
);
`;

db.serialize(() => {
  db.exec(initSql, (err) => {
    if (err) console.error('Error al inicializar la DB:', err);
    else console.log('DB inicializada en', DB_PATH);
  });
});

module.exports = db;
