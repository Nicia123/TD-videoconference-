/**
 * routes/photos.js – API REST : sauvegarde et récupération des photos
 */
const express = require('express');
const router  = express.Router();
const path    = require('path');
const fs      = require('fs');

const UPLOADS_DIR = path.join(__dirname, '../public/uploads');
const DATA_FILE   = path.join(__dirname, '../data/sessions.json');

// Créer le dossier uploads s'il n'existe pas
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function readSessions()          { try { return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); } catch { return {}; } }
function writeSessions(sessions) { fs.writeFileSync(DATA_FILE, JSON.stringify(sessions,null,2),'utf8'); }

// POST /api/photos – sauvegarder une photo base64
router.post('/', (req, res) => {
  const { roomId, username, imageData, filter } = req.body;
  if (!roomId || !username || !imageData) {
    return res.status(400).json({ error: 'roomId, username et imageData requis.' });
  }

  // Décoder base64 → fichier PNG
  const base64 = imageData.replace(/^data:image\/\w+;base64,/, '');
  const filename = `${roomId}_${username}_${Date.now()}.png`;
  const filepath  = path.join(UPLOADS_DIR, filename);

  try {
    fs.writeFileSync(filepath, Buffer.from(base64, 'base64'));
  } catch (err) {
    return res.status(500).json({ error: 'Impossible d\'écrire le fichier.' });
  }

  // Enregistrer dans sessions.json
  const sessions = readSessions();
  if (sessions[roomId]) {
    sessions[roomId].photos.push({
      filename, username, filter: filter || 'original',
      url: `/uploads/${filename}`,
      createdAt: new Date().toISOString(),
    });
    writeSessions(sessions);
  }

  res.status(201).json({ success: true, url: `/uploads/${filename}` });
});

// GET /api/photos/:roomId – lister les photos d'une salle
router.get('/:roomId', (req, res) => {
  const sessions = readSessions();
  const session  = sessions[req.params.roomId];
  if (!session) return res.status(404).json({ error: 'Session introuvable.' });
  res.json({ photos: session.photos || [] });
});

module.exports = router;
