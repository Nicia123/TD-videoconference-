/**
 * routes/session.js – API REST : gestion des sessions
 */
const express = require('express');
const router  = express.Router();
const { v4: uuidv4 } = require('uuid');
const fs   = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '../data/sessions.json');

function readSessions() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}
function writeSessions(sessions) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(sessions, null, 2), 'utf8');
}

// POST /api/sessions – créer une salle
router.post('/', (req, res) => {
  const { name, createdBy } = req.body;
  if (!name || !createdBy) {
    return res.status(400).json({ error: 'Nom et créateur requis.' });
  }

  const sessions = readSessions();
  if (Object.keys(sessions).length >= 50) {
    return res.status(429).json({ error: 'Trop de sessions actives.' });
  }

  const id = uuidv4();
  sessions[id] = {
    id, name, createdBy,
    createdAt: new Date().toISOString(),
    participants: [],
    photos: [],
  };
  writeSessions(sessions);
  res.status(201).json({ session: sessions[id] });
});

// GET /api/sessions – lister les salles
router.get('/', (req, res) => {
  const sessions = readSessions();
  const list = Object.values(sessions).map(s => ({
    id:           s.id,
    name:         s.name,
    createdBy:    s.createdBy,
    createdAt:    s.createdAt,
    participants: s.participants.length,
    capacity:     20,
    full:         s.participants.length >= 20,
  }));
  res.json({ sessions: list });
});

// GET /api/sessions/:id – détails d'une salle
router.get('/:id', (req, res) => {
  const sessions = readSessions();
  const session  = sessions[req.params.id];
  if (!session) return res.status(404).json({ error: 'Session introuvable.' });
  res.json({ session });
});

// DELETE /api/sessions/:id – supprimer une salle
router.delete('/:id', (req, res) => {
  const sessions = readSessions();
  if (!sessions[req.params.id]) {
    return res.status(404).json({ error: 'Session introuvable.' });
  }
  delete sessions[req.params.id];
  writeSessions(sessions);
  res.json({ success: true });
});

module.exports = router;
