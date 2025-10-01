const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

// DATA_DIR: path where db.sqlite will be stored (useful for Render persistent disk)
// Default: ./data
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// set DB_PATH so db.js can use it if needed via env
process.env.DB_PATH = path.join(DATA_DIR, 'db.sqlite');

const db = require('./db');
const app = express();
app.use(cors());
app.use(bodyParser.json());

// Serve static frontend
app.use(express.static(path.join(__dirname, 'public')));

const port = process.env.PORT || 3000;

// ---------- Teams ----------
app.get('/api/teams', (req, res) => {
  db.all('SELECT id, name, grp FROM teams ORDER BY name', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/teams', (req, res) => {
  const { name, grp } = req.body;
  if (!name) return res.status(400).json({ error: 'Nombre requerido' });
  db.run('INSERT INTO teams (name, grp) VALUES (?, ?)', [name, grp || null], function(err) {
    if (err) return res.status(400).json({ error: err.message });
    res.json({ id: this.lastID, name, grp: grp || null });
  });
});

app.put('/api/teams/:id', (req, res) => {
  const id = req.params.id;
  const { name, grp } = req.body;
  if (!name) return res.status(400).json({ error: 'Nombre requerido' });
  db.run('UPDATE teams SET name = ?, grp = ? WHERE id = ?', [name, grp || null, id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'Equipo no encontrado' });
    res.json({ id: parseInt(id), name, grp: grp || null });
  });
});

app.delete('/api/teams/:id', (req, res) => {
  const id = req.params.id;
  db.run('DELETE FROM matches WHERE home_team_id = ? OR away_team_id = ?', [id, id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    db.run('DELETE FROM teams WHERE id = ?', [id], function(err2) {
      if (err2) return res.status(500).json({ error: err2.message });
      if (this.changes === 0) return res.status(404).json({ error: 'Equipo no encontrado' });
      res.json({ deleted: true });
    });
  });
});

// ---------- Matches ----------
app.get('/api/matches', (req, res) => {
  const scope = req.query.scope || 'all'; // 'group' or 'final' or 'all'
  let sql = `
    SELECT m.id, m.date, m.home_team_id, m.away_team_id, m.home_goals, m.away_goals, m.played, m.is_final,
      th.name AS home_name, ta.name AS away_name
    FROM matches m
    JOIN teams th ON th.id = m.home_team_id
    JOIN teams ta ON ta.id = m.away_team_id
  `;
  if (scope === 'group') sql += " WHERE m.is_final = 0";
  else if (scope === 'final') sql += " WHERE m.is_final = 1";
  sql += " ORDER BY date ASC, m.id ASC";
  db.all(sql, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/matches', (req, res) => {
  const { date, home_team_id, away_team_id, is_final } = req.body;
  if (!home_team_id || !away_team_id) return res.status(400).json({ error: 'Equipos requeridos' });
  db.run('INSERT INTO matches (date, home_team_id, away_team_id, played, is_final) VALUES (?, ?, ?, 0, ?)', [date || null, home_team_id, away_team_id, is_final ? 1 : 0], function(err) {
    if (err) return res.status(400).json({ error: err.message });
    res.json({ id: this.lastID, date, home_team_id, away_team_id, is_final: is_final ? 1 : 0 });
  });
});

app.put('/api/matches/:id', (req, res) => {
  const id = req.params.id;
  const { home_goals, away_goals, played, date } = req.body;
  db.run('UPDATE matches SET home_goals = ?, away_goals = ?, played = ?, date = ? WHERE id = ?', [home_goals ?? 0, away_goals ?? 0, played ? 1 : 0, date || null, id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'Partido no encontrado' });
    res.json({ id: parseInt(id), home_goals, away_goals, played, date });
  });
});

app.delete('/api/matches/:id', (req, res) => {
  const id = req.params.id;
  db.run('DELETE FROM matches WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'Partido no encontrado' });
    res.json({ deleted: true });
  });
});

// ---------- Standings (group filter supported) ----------
app.get('/api/standings', (req, res) => {
  const group = req.query.group; // 'A' or 'B' or undefined
  const teamsSql = group ? 'SELECT id, name FROM teams WHERE grp = ?' : 'SELECT id, name FROM teams';
  const params = group ? [group] : [];
  db.all(teamsSql, params, (err, teams) => {
    if (err) return res.status(500).json({ error: err.message });
    const table = {};
    teams.forEach(t => {
      table[t.id] = { team_id: t.id, name: t.name, played:0, wins:0, draws:0, losses:0, goals_for:0, goals_against:0, goal_diff:0, points:0 };
    });
    db.all('SELECT * FROM matches WHERE played = 1 AND is_final = 0', [], (err2, matches) => {
      if (err2) return res.status(500).json({ error: err2.message });
      matches.forEach(m => {
        const home = table[m.home_team_id];
        const away = table[m.away_team_id];
        if (!home || !away) return;
        home.played += 1; away.played += 1;
        home.goals_for += m.home_goals; home.goals_against += m.away_goals;
        away.goals_for += m.away_goals; away.goals_against += m.home_goals;
        if (m.home_goals > m.away_goals) { home.wins +=1; home.points +=3; away.losses +=1; }
        else if (m.home_goals < m.away_goals) { away.wins +=1; away.points +=3; home.losses +=1; }
        else { home.draws +=1; away.draws +=1; home.points +=1; away.points +=1; }
      });
      Object.values(table).forEach(r => r.goal_diff = r.goals_for - r.goals_against);
      const sorted = Object.values(table).sort((a,b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.goal_diff !== a.goal_diff) return b.goal_diff - a.goal_diff;
        if (b.goals_for !== a.goals_for) return b.goals_for - a.goals_for;
        return a.name.localeCompare(b.name);
      });
      sorted.forEach((r,i) => r.position = i+1);
      res.json(sorted);
    });
  });
});

// ---------- Generate groups (round-robin) ----------
app.post('/api/generate_groups', (req, res) => {
  db.all('SELECT id, name, grp FROM teams ORDER BY id', [], (err, teams) => {
    if (err) return res.status(500).json({ error: err.message });
    if (teams.length < 2) return res.status(400).json({ error: 'No hay suficientes equipos' });
    const groupA = []; const groupB = [];
    let toggle = 0;
    teams.forEach(t => {
      if (t.grp === 'A') groupA.push(t.id);
      else if (t.grp === 'B') groupB.push(t.id);
      else { if (toggle===0) { groupA.push(t.id); toggle=1; } else { groupB.push(t.id); toggle=0; } }
    });
    while (groupA.length === 0 && groupB.length > 1) { groupA.push(groupB.pop()); }
    while (groupB.length === 0 && groupA.length > 1) { groupB.push(groupA.pop()); }
    const updateGrp = (id, g, cb) => db.run('UPDATE teams SET grp = ? WHERE id = ?', [g, id], cb);
    const tasks = [];
    groupA.forEach(id => tasks.push(cb => updateGrp(id, 'A', cb)));
    groupB.forEach(id => tasks.push(cb => updateGrp(id, 'B', cb)));
    const runTasks = (i) => { if (i>=tasks.length) return createMatches(); tasks[i](err=>{ if (err) console.error(err); runTasks(i+1); }); };
    const createMatches = () => {
      const createRR = (arr) => { const pairs = []; for (let i=0;i<arr.length;i++){ for (let j=i+1;j<arr.length;j++){ pairs.push([arr[i], arr[j]]); } } return pairs; };
      const allPairs = createRR(groupA).concat(createRR(groupB));
      const insertPair = (pair, cb) => {
        const [h,a] = pair;
        db.get('SELECT id FROM matches WHERE ((home_team_id=? AND away_team_id=?) OR (home_team_id=? AND away_team_id=?)) AND is_final=0', [h,a,h,a], (err, row) => {
          if (err) return cb(err);
          if (row) return cb(null);
          db.run('INSERT INTO matches (date, home_team_id, away_team_id, played, is_final) VALUES (?, ?, ?, 0, 0)', [null, h, a], (err2) => cb(err2));
        });
      };
      let k=0;
      const next = () => { if (k>=allPairs.length) return res.json({ ok: true, created: allPairs.length }); insertPair(allPairs[k], (err)=>{ if (err) console.error(err); k++; next(); }); };
      next();
    };
    runTasks(0);
  });
});

// ---------- Generate final (top A vs top B) ----------
app.post('/api/generate_final', (req, res) => {
  db.all('SELECT id, name FROM teams WHERE grp = "A"', [], (errA, teamsA) => {
    if (errA) return res.status(500).json({ error: errA.message });
    db.all('SELECT id, name FROM teams WHERE grp = "B"', [], (errB, teamsB) => {
      if (errB) return res.status(500).json({ error: errB.message });
      if (!teamsA.length || !teamsB.length) return res.status(400).json({ error: 'Ambos grupos deben tener equipos' });
      const computeTop = (groupTeams, cb) => {
        const table = {}; groupTeams.forEach(t=>table[t.id]={id:t.id,name:t.name,played:0,wins:0,draws:0,losses:0,goals_for:0,goals_against:0,points:0});
        db.all('SELECT * FROM matches WHERE played = 1 AND is_final = 0', [], (errM, matches) => {
          if (errM) return cb(errM);
          matches.forEach(m => {
            const home = table[m.home_team_id]; const away = table[m.away_team_id];
            if (!home || !away) return;
            home.played++; away.played++;
            home.goals_for += m.home_goals; home.goals_against += m.away_goals;
            away.goals_for += m.away_goals; away.goals_against += m.home_goals;
            if (m.home_goals > m.away_goals) { home.wins++; home.points+=3; away.losses++; }
            else if (m.home_goals < m.away_goals) { away.wins++; away.points+=3; home.losses++; }
            else { home.draws++; away.draws++; home.points++; away.points++; }
          });
          const sorted = Object.values(table).sort((a,b)=>{ if (b.points!==a.points) return b.points-a.points; const gdB=(b.goals_for-b.goals_against), gdA=(a.goals_for-a.goals_against); if (gdB!==gdA) return gdB-gdA; if (b.goals_for!==a.goals_for) return b.goals_for-a.goals_for; return a.name.localeCompare(b.name); });
          cb(null, sorted[0]);
        });
      };
      computeTop(teamsA, (err, topA) => {
        if (err) return res.status(500).json({ error: err.message });
        computeTop(teamsB, (err2, topB) => {
          if (err2) return res.status(500).json({ error: err2.message });
          if (!topA || !topB) return res.status(400).json({ error: 'No se pudo determinar los primeros lugares. Asegúrate de que se jugaron partidos.' });
          db.get('SELECT id FROM matches WHERE is_final=1 AND ((home_team_id=? AND away_team_id=?) OR (home_team_id=? AND away_team_id=?))', [topA.id, topB.id, topB.id, topA.id], (errF, row) => {
            if (errF) return res.status(500).json({ error: errF.message });
            if (row) return res.json({ ok:true, final_id: row.id, message: 'Final ya existe' });
            db.run('INSERT INTO matches (date, home_team_id, away_team_id, played, is_final) VALUES (?, ?, ?, 0, 1)', [null, topA.id, topB.id], function(errI) {
              if (errI) return res.status(500).json({ error: errI.message });
              res.json({ ok:true, final_id: this.lastID, home: topA, away: topB });
            });
          });
        });
      });
    });
  });
});

// ---------- Reset (delete everything: matches + teams) ----------
app.delete('/api/reset', (req, res) => {
  db.serialize(() => {
    db.run('DELETE FROM matches');
    db.run('DELETE FROM teams', [], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    });
  });
});

// Fallback for SPA
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).end();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, '0.0.0.0', () => console.log(`Servidor escuchando en http://0.0.0.0:${port}`));
