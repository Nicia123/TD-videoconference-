/**
 * server.js – Serveur VideoConf
 * ─────────────────────────────────────────
 * Déployé sur Render : Render gère HTTPS automatiquement,
 * le serveur doit écouter en HTTP simple sur le PORT fourni.
 * Pas besoin de certificat SSL ni de ngrok.
 */

require('dotenv').config();
const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const path       = require('path');
const fs         = require('fs');

const sessionRoutes = require('./routes/session');
const photoRoutes   = require('./routes/photos');

const PORT             = process.env.PORT || 3000;
const MAX_PARTICIPANTS = 2;

// ─────────────────────────────────────────
//  Express app
// ─────────────────────────────────────────
const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api/sessions', sessionRoutes);
app.use('/api/photos',   photoRoutes);

// ─────────────────────────────────────────
//  Rooms (mémoire)
// ─────────────────────────────────────────
const rooms    = {};
const DATA_FILE = path.join(__dirname, 'data/sessions.json');

function readSessions() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}
function writeSessions(sessions) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(sessions, null, 2), 'utf8');
}
function syncParticipants(roomId) {
  const s = readSessions();
  if (s[roomId]) {
    s[roomId].participants = rooms[roomId]
      ? [...rooms[roomId].values()].map(p => ({ id: p.id, username: p.username })) : [];
    writeSessions(s);
  }
}

// ─────────────────────────────────────────
//  HTTP server + Socket.io
// ─────────────────────────────────────────
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout:       30000,
  pingInterval:      10000,
  maxHttpBufferSize: 25e6,
});

// ─────────────────────────────────────────
//  Signaling WebRTC
// ─────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[+] ${socket.id} connecté`);

  socket.on('join-room', ({ roomId, userId, username }) => {
    const sessions = readSessions();
    if (!sessions[roomId]) { socket.emit('error', { message: 'Salle introuvable.' }); return; }
    if (!rooms[roomId]) rooms[roomId] = new Map();
    if (rooms[roomId].size >= MAX_PARTICIPANTS) {
      socket.emit('room-full', { message: `Salle pleine (${MAX_PARTICIPANTS} max).` }); return;
    }

    socket.join(roomId);
    rooms[roomId].set(socket.id, { id: userId, username, socketId: socket.id });
    socket.currentRoom   = roomId;
    socket.currentUserId = userId;
    socket.username      = username;

    const existingPeers = [...rooms[roomId].values()]
      .filter(p => p.socketId !== socket.id)
      .map(p => ({ userId: p.id, username: p.username, socketId: p.socketId }));

    socket.emit('room-joined', { roomId, userId, username, peers: existingPeers });
    socket.to(roomId).emit('user-joined', { userId, username, socketId: socket.id });
    syncParticipants(roomId);
    io.to(roomId).emit('participants-count', { count: rooms[roomId].size, max: MAX_PARTICIPANTS });
    console.log(`[Room ${roomId}] ${username} (${rooms[roomId].size}/${MAX_PARTICIPANTS})`);
  });

  socket.on('offer',         ({ offer,     targetSocketId }) => socket.to(targetSocketId).emit('offer',         { offer,     fromSocketId: socket.id, fromUserId: socket.currentUserId, fromUsername: socket.username }));
  socket.on('answer',        ({ answer,    targetSocketId }) => socket.to(targetSocketId).emit('answer',        { answer,    fromSocketId: socket.id }));
  socket.on('ice-candidate', ({ candidate, targetSocketId }) => socket.to(targetSocketId).emit('ice-candidate', { candidate, fromSocketId: socket.id }));

  socket.on('media-state',  ({ roomId, video, audio })  => socket.to(roomId).emit('media-state',  { socketId: socket.id, username: socket.username, video, audio }));
  socket.on('screen-share', ({ roomId, sharing })        => socket.to(roomId).emit('screen-share', { socketId: socket.id, username: socket.username, sharing }));
  socket.on('raise-hand',   ({ roomId, raised })         => io.to(roomId).emit('raise-hand',       { socketId: socket.id, username: socket.username, raised }));
  socket.on('reaction',     ({ roomId, emoji })          => io.to(roomId).emit('reaction',          { from: socket.username, socketId: socket.id, emoji }));

  socket.on('chat-message', ({ roomId, message }) => {
    io.to(roomId).emit('chat-message', { from: socket.username, message, timestamp: new Date().toLocaleTimeString('fr-FR') });
  });

  socket.on('disconnect', () => {
    const roomId = socket.currentRoom;
    if (roomId && rooms[roomId]) {
      rooms[roomId].delete(socket.id);
      socket.to(roomId).emit('user-left', { socketId: socket.id, username: socket.username });
      io.to(roomId).emit('participants-count', { count: rooms[roomId].size, max: MAX_PARTICIPANTS });
      if (rooms[roomId].size === 0) { delete rooms[roomId]; }
      syncParticipants(roomId);
      console.log(`[-] ${socket.username || socket.id} quitté ${roomId}`);
    }
  });
});

// ─────────────────────────────────────────
//  Lancement
// ─────────────────────────────────────────
server.listen(PORT, () => {
  console.log('');
  console.log('═══════════════════════════════════════════════════════');
  console.log('  🎥  VideoConf HTTPS');
  console.log(`  👉  Écoute sur le port ${PORT}`);
  console.log(`  👥  Capacité : ${MAX_PARTICIPANTS} participants / salle`);
  console.log('  🌐  HTTPS géré par Render automatiquement');
  console.log('═══════════════════════════════════════════════════════');
});
