/**
 * server.js – Serveur VideoConf avec HTTPS (certificat auto-signé)
 * ─────────────────────────────────────────────────────────────────
 * HTTPS est OBLIGATOIRE pour WebRTC (getUserMedia) sur des adresses
 * autres que localhost. Sans HTTPS, le navigateur bloque la caméra.
 *
 * Ce fichier génère automatiquement un certificat auto-signé si
 * aucun certificat existant n'est trouvé dans ssl/.
 */

require('dotenv').config();
const express      = require('express');
const https        = require('https');
const http         = require('http');
const { Server }   = require('socket.io');
const cors         = require('cors');
const path         = require('path');
const fs           = require('fs');
const { execSync } = require('child_process');
const os           = require('os');

const sessionRoutes = require('./routes/session');
const photoRoutes   = require('./routes/photos');

const PORT            = process.env.PORT      || 3000;
const PORT_HTTP       = process.env.PORT_HTTP || 3001;
const SSL_DIR         = path.join(__dirname, 'ssl');
const CERT_FILE       = path.join(SSL_DIR, 'cert.pem');
const KEY_FILE        = path.join(SSL_DIR, 'key.pem');
const MAX_PARTICIPANTS = 2;

// ─────────────────────────────────────────────────────────────────
//  Récupère l'IP LAN locale (ex : 192.168.x.x)
// ─────────────────────────────────────────────────────────────────
function getLocalIP() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

// ─────────────────────────────────────────────────────────────────
//  Génère le certificat auto-signé si absent
// ─────────────────────────────────────────────────────────────────
function ensureSSLCert() {
  if (fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE)) {
    console.log('  🔒 Certificat SSL existant trouvé.');
    return;
  }
  console.log('  🔐 Génération du certificat SSL auto-signé…');
  if (!fs.existsSync(SSL_DIR)) fs.mkdirSync(SSL_DIR, { recursive: true });
  const ip  = getLocalIP();
  const san = `IP:127.0.0.1,IP:${ip},DNS:localhost`;
  try {
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout "${KEY_FILE}" -out "${CERT_FILE}" ` +
      `-days 825 -nodes -subj "/C=FR/ST=Local/L=VideoConf/O=VideoConf/CN=${ip}" ` +
      `-addext "subjectAltName=${san}"`,
      { stdio: 'pipe' }
    );
    console.log(`  ✅ Certificat généré (IP : ${ip})`);
  } catch (err) {
    console.error('  ❌ Erreur génération certificat :', err.message);
    console.error('  → sudo apt install openssl');
    process.exit(1);
  }
}

// ─────────────────────────────────────────────────────────────────
//  Express app
// ─────────────────────────────────────────────────────────────────
const app = express();
app.use(cors());
// Bypass ngrok browser warning interstitial (needed for Socket.IO + API calls via tunnel)
app.use((req, res, next) => { res.setHeader('ngrok-skip-browser-warning', '1'); next(); });
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api/sessions', sessionRoutes);
app.use('/api/photos',   photoRoutes);

// Redirecteur HTTP → HTTPS
const httpApp = express();
httpApp.use((req, res) => {
  const host = (req.headers.host || `localhost:${PORT_HTTP}`).replace(`:${PORT_HTTP}`, `:${PORT}`);
  res.redirect(301, `https://${host}${req.url}`);
});

// ─────────────────────────────────────────────────────────────────
//  Rooms (mémoire)
// ─────────────────────────────────────────────────────────────────
const rooms = {};
const DATA_FILE = path.join(__dirname, 'data/sessions.json');
function readSessions()          { try { return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); } catch { return {}; } }
function writeSessions(sessions) { fs.writeFileSync(DATA_FILE, JSON.stringify(sessions,null,2),'utf8'); }
function syncParticipants(roomId) {
  const s = readSessions();
  if (s[roomId]) {
    s[roomId].participants = rooms[roomId]
      ? [...rooms[roomId].values()].map(p => ({ id: p.id, username: p.username })) : [];
    writeSessions(s);
  }
}

// ─────────────────────────────────────────────────────────────────
//  HTTPS server + Socket.io
// ─────────────────────────────────────────────────────────────────
ensureSSLCert();

const server = https.createServer({
  key:  fs.readFileSync(KEY_FILE),
  cert: fs.readFileSync(CERT_FILE),
}, app);

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout:       30000,
  pingInterval:      10000,
  maxHttpBufferSize: 25e6,
});

// ─────────────────────────────────────────────────────────────────
//  Signaling WebRTC
// ─────────────────────────────────────────────────────────────────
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

// ─────────────────────────────────────────────────────────────────
//  Lancement
// ─────────────────────────────────────────────────────────────────
const localIP = getLocalIP();

server.listen(PORT, () => {
  console.log('');
  console.log('═══════════════════════════════════════════════════════');
  console.log('  🎥  VideoConf HTTPS');
  console.log(`  👉  Local  → https://localhost:${PORT}`);
  console.log(`  👉  Réseau → https://${localIP}:${PORT}`);
  console.log(`  👥  Capacité : ${MAX_PARTICIPANTS} participants / salle`);
  console.log('');
  console.log('  ⚠️  Certificat auto-signé :');
  console.log('      Chrome  : "Paramètres avancés" → "Continuer"');
  console.log('      Firefox : "Risques" → "Accepter le risque"');
  console.log('═══════════════════════════════════════════════════════');
});

http.createServer(httpApp).listen(PORT_HTTP, () => {
  console.log(`  🔀  HTTP :${PORT_HTTP} redirige vers HTTPS :${PORT}`);
});
