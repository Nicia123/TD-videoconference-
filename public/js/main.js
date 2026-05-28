/**
 * public/js/main.js
 * Logique WebRTC client – architecture Mesh pour 20 participants
 * Fonctionnalités : vidéo/audio, partage d'écran, chat, réactions,
 *                   lever la main, capture photo, indicateurs de capacité
 */
'use strict';

// ── Configuration ICE ─────────────────────────────────────────────
const ICE_CONFIG = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
};

// ── Paramètres URL ────────────────────────────────────────────────
const urlParams = new URLSearchParams(window.location.search);
const ROOM_ID   = urlParams.get('room');
const USERNAME  = urlParams.get('username') || 'Anonyme';
const USER_ID   = 'usr_' + Math.random().toString(36).slice(2, 10);

if (!ROOM_ID) {
  alert('Aucune salle spécifiée.');
  window.location.href = '/';
}

// ── État local ────────────────────────────────────────────────────
let localStream      = null;
let screenStream     = null;
let audioEnabled     = true;
let videoEnabled     = true;
let handRaised       = false;
let screenSharing    = false;

const peerConnections = new Map(); // socketId → RTCPeerConnection
const participants    = new Map(); // socketId → { socketId, userId, username }

// ── DOM ───────────────────────────────────────────────────────────
const videoGrid       = document.getElementById('video-grid');
const eventLog        = document.getElementById('event-log');
const roomTitle       = document.getElementById('room-title');
const participantCount= document.getElementById('participant-count');
const capacityFill    = document.getElementById('capacity-fill');
const connDot         = document.getElementById('conn-dot');

// ═══════════════════════════════════════════════════════════════════
//  FLUX LOCAL
// ═══════════════════════════════════════════════════════════════════
async function initLocalStream() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    addVideoCard(localStream, USER_ID, USERNAME, true);
  } catch (err) {
    showToast('⚠️ Impossible d\'accéder à la caméra/micro : ' + err.message, 'warning');
    localStream = new MediaStream();
    addVideoCard(localStream, USER_ID, USERNAME, true);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  SOCKET.IO – SIGNALING
// ═══════════════════════════════════════════════════════════════════
const socket = io({ transports: ['websocket', 'polling'] });

socket.on('connect', () => {
  connDot.style.display = 'inline-block';
});

socket.on('disconnect', () => {
  connDot.style.display = 'none';
  showToast('⚠️ Connexion au serveur perdue…', 'warning');
});

socket.on('room-joined', async ({ roomId, userId, username, peers }) => {
  showToast(`✅ Bienvenue dans la salle !`, 'success');
  logEvent(`Vous avez rejoint la salle`, 'info');
  fetchRoomInfo(roomId);

  // Initier une connexion WebRTC avec chaque pair déjà présent
  for (const peer of peers) {
    participants.set(peer.socketId, peer);
    await createOffer(peer.socketId, peer.userId, peer.username);
  }
  updateParticipantList();
});

socket.on('user-joined', ({ userId, username, socketId }) => {
  participants.set(socketId, { socketId, userId, username });
  logEvent(`🟢 ${username} a rejoint`, 'join');
  showToast(`🟢 ${username} a rejoint`, 'info');
  updateParticipantList();
});

socket.on('user-left', ({ socketId, username }) => {
  closePeerConnection(socketId);
  participants.delete(socketId);
  logEvent(`🔴 ${username || 'Un participant'} a quitté`, 'leave');
  showToast(`🔴 ${username || 'Quelqu\'un'} a quitté`, 'warning');
  updateParticipantList();
  removeVideoCard(socketId);
});

socket.on('offer', async ({ offer, fromSocketId, fromUserId, fromUsername }) => {
  if (!participants.has(fromSocketId)) {
    participants.set(fromSocketId, { socketId: fromSocketId, userId: fromUserId, username: fromUsername });
  }
  await handleOffer(offer, fromSocketId);
});

socket.on('answer', async ({ answer, fromSocketId }) => {
  const pc = peerConnections.get(fromSocketId);
  if (pc && pc.signalingState !== 'stable') {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
  }
});

socket.on('ice-candidate', async ({ candidate, fromSocketId }) => {
  const pc = peerConnections.get(fromSocketId);
  if (pc && candidate) {
    try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); }
    catch (e) { console.warn('[ICE]', e.message); }
  }
});

socket.on('media-state', ({ socketId, video, audio }) => {
  updateVideoCardMediaState(socketId, video, audio);
});

socket.on('participants-count', ({ count, max }) => {
  participantCount.textContent = `${count} / ${max}`;
  const pct = (count / max) * 100;
  capacityFill.style.width = pct + '%';
  capacityFill.classList.toggle('warn', pct >= 70 && pct < 90);
  capacityFill.classList.toggle('full', pct >= 90);
  // Mettre à jour la classe de grille
  updateGridClass(count);
});

socket.on('room-full', ({ message }) => {
  showToast('⚠️ ' + message, 'error');
  setTimeout(() => window.location.href = '/', 3000);
});

socket.on('error', ({ message }) => {
  showToast('❌ ' + message, 'error');
  setTimeout(() => window.location.href = '/', 2500);
});

socket.on('reaction', ({ from, emoji }) => {
  showFloatingReaction(emoji, from);
});

socket.on('raise-hand', ({ socketId, username, raised }) => {
  const card = document.getElementById(`video-card-${socketId}`);
  if (card) {
    card.classList.toggle('hand-raised', raised);
  }
  const item = document.getElementById(`part-${socketId}`);
  if (item) {
    const badge = item.querySelector('.hand-badge-list');
    if (badge) badge.style.display = raised ? 'inline' : 'none';
  }
  if (raised) logEvent(`✋ ${username} a levé la main`, 'info');
});

socket.on('screen-share', ({ socketId, username, sharing }) => {
  logEvent(sharing ? `🖥️ ${username} partage son écran` : `🖥️ ${username} arrête le partage`, 'info');
});

socket.on('chat-message', ({ from, message, timestamp }) => {
  appendChatMessage(from, message, timestamp);
});

// ═══════════════════════════════════════════════════════════════════
//  WebRTC : CRÉER UNE OFFER
// ═══════════════════════════════════════════════════════════════════
async function createOffer(targetSocketId, targetUserId, targetUsername) {
  const pc = createPeerConnection(targetSocketId, targetUserId, targetUsername);
  try {
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    await pc.setLocalDescription(offer);
    socket.emit('offer', { offer, targetSocketId });
  } catch (err) {
    console.error('[WebRTC] createOffer:', err);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  WebRTC : TRAITER UNE OFFER
// ═══════════════════════════════════════════════════════════════════
async function handleOffer(offer, fromSocketId) {
  const peer = participants.get(fromSocketId) || {};
  const pc   = createPeerConnection(fromSocketId, peer.userId, peer.username);
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { answer, targetSocketId: fromSocketId });
  } catch (err) {
    console.error('[WebRTC] handleOffer:', err);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  WebRTC : CRÉER RTCPeerConnection
// ═══════════════════════════════════════════════════════════════════
function createPeerConnection(socketId, userId, username) {
  if (peerConnections.has(socketId)) return peerConnections.get(socketId);

  const pc = new RTCPeerConnection(ICE_CONFIG);
  peerConnections.set(socketId, pc);

  // Ajouter nos pistes locales
  if (localStream) {
    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
  }

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) socket.emit('ice-candidate', { candidate, targetSocketId: socketId });
  };

  pc.oniceconnectionstatechange = () => {
    if (['failed', 'disconnected'].includes(pc.iceConnectionState)) {
      console.warn(`[ICE] Perte connexion avec ${username} (${pc.iceConnectionState})`);
    }
  };

  // Réception des flux distants
  pc.ontrack = ({ streams }) => {
    const [stream] = streams;
    addVideoCard(stream, socketId, username || 'Pair', false);
  };

  return pc;
}

function closePeerConnection(socketId) {
  const pc = peerConnections.get(socketId);
  if (pc) { pc.close(); peerConnections.delete(socketId); }
}

// ═══════════════════════════════════════════════════════════════════
//  INTERFACE : GRILLE VIDÉO
// ═══════════════════════════════════════════════════════════════════
function addVideoCard(stream, id, username, isLocal) {
  const existing = document.getElementById(`video-card-${id}`);
  if (existing) {
    const v = existing.querySelector('video');
    if (v) v.srcObject = stream;
    return;
  }

  const card = document.createElement('div');
  card.className = `video-card${isLocal ? ' local-card' : ''}`;
  card.id = `video-card-${id}`;

  const video = document.createElement('video');
  video.autoplay = true; video.playsInline = true;
  video.muted = isLocal; video.srcObject = stream;
  video.id = `video-${id}`;

  const avatar = document.createElement('div');
  avatar.className = 'video-avatar';
  avatar.innerHTML = `<span>👤</span><p>${escapeHtml(isLocal ? username + ' (vous)' : username)}</p>`;

  const handBadge = document.createElement('div');
  handBadge.className = 'hand-badge';
  handBadge.textContent = '✋ Main levée';

  const label = document.createElement('div');
  label.className = 'video-label';
  label.id = `label-${id}`;
  label.textContent = isLocal ? `${username} (vous)` : username;

  const indicators = document.createElement('div');
  indicators.className = 'media-indicators';
  indicators.id = `indicators-${id}`;
  indicators.innerHTML = `
    <span id="ind-audio-${id}" title="Micro">🎤</span>
    <span id="ind-video-${id}" title="Caméra">📹</span>
  `;

  card.append(video, avatar, handBadge, label, indicators);
  videoGrid.appendChild(card);

  if (isLocal) {
    window._localStream  = stream;
    window._localVideoEl = video;
  }
}

function removeVideoCard(socketId) {
  document.getElementById(`video-card-${socketId}`)?.remove();
}

function updateVideoCardMediaState(socketId, video, audio) {
  const audioInd = document.getElementById(`ind-audio-${socketId}`);
  const videoInd = document.getElementById(`ind-video-${socketId}`);
  const card     = document.getElementById(`video-card-${socketId}`);

  if (audioInd) { audioInd.textContent = audio ? '🎤' : '🔇'; audioInd.classList.toggle('muted', !audio); }
  if (videoInd) { videoInd.textContent = video ? '📹' : '🚫'; videoInd.classList.toggle('muted', !video); }
  if (card)     { card.classList.toggle('cam-off', !video); }
}

function updateGridClass(count) {
  videoGrid.className = `p${Math.min(count, 20)}`;
}

// ═══════════════════════════════════════════════════════════════════
//  CONTRÔLES AUDIO / VIDÉO
// ═══════════════════════════════════════════════════════════════════
document.getElementById('btn-toggle-audio').addEventListener('click', () => {
  audioEnabled = !audioEnabled;
  localStream?.getAudioTracks().forEach(t => t.enabled = audioEnabled);
  const btn = document.getElementById('btn-toggle-audio');
  btn.textContent = audioEnabled ? '🎤' : '🔇';
  btn.classList.toggle('active', !audioEnabled);
  socket.emit('media-state', { roomId: ROOM_ID, video: videoEnabled, audio: audioEnabled });
  showToast(audioEnabled ? 'Micro activé' : 'Micro coupé', 'info');
});

document.getElementById('btn-toggle-video').addEventListener('click', () => {
  videoEnabled = !videoEnabled;
  localStream?.getVideoTracks().forEach(t => t.enabled = videoEnabled);
  const btn = document.getElementById('btn-toggle-video');
  btn.textContent = videoEnabled ? '📹' : '🚫';
  btn.classList.toggle('active', !videoEnabled);
  // Masquer la vidéo locale et afficher avatar
  document.getElementById(`video-card-${USER_ID}`)?.classList.toggle('cam-off', !videoEnabled);
  socket.emit('media-state', { roomId: ROOM_ID, video: videoEnabled, audio: audioEnabled });
  showToast(videoEnabled ? 'Caméra activée' : 'Caméra coupée', 'info');
});

// ═══════════════════════════════════════════════════════════════════
//  PARTAGE D'ÉCRAN
// ═══════════════════════════════════════════════════════════════════
document.getElementById('btn-screen-share').addEventListener('click', async () => {
  if (screenSharing) {
    stopScreenShare();
    return;
  }
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const screenTrack = screenStream.getVideoTracks()[0];

    // Remplacer la piste vidéo dans toutes les PeerConnections
    peerConnections.forEach(pc => {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(screenTrack);
    });

    // Afficher l'écran partagé localement
    const localVideo = document.getElementById(`video-${USER_ID}`);
    if (localVideo) localVideo.srcObject = screenStream;

    screenSharing = true;
    const btn = document.getElementById('btn-screen-share');
    btn.classList.add('active');
    btn.title = 'Arrêter le partage';
    socket.emit('screen-share', { roomId: ROOM_ID, sharing: true });
    showToast('🖥️ Partage d\'écran activé', 'success');

    screenTrack.onended = stopScreenShare;
  } catch (err) {
    if (err.name !== 'NotAllowedError') showToast('Impossible de partager l\'écran : ' + err.message, 'error');
  }
});

function stopScreenShare() {
  if (!screenSharing) return;
  screenStream?.getTracks().forEach(t => t.stop());

  // Restaurer la piste vidéo locale
  const localVideoTrack = localStream?.getVideoTracks()[0];
  if (localVideoTrack) {
    peerConnections.forEach(pc => {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(localVideoTrack);
    });
  }
  const localVideo = document.getElementById(`video-${USER_ID}`);
  if (localVideo) localVideo.srcObject = localStream;

  screenSharing = false;
  const btn = document.getElementById('btn-screen-share');
  btn.classList.remove('active');
  btn.title = 'Partage d\'écran';
  socket.emit('screen-share', { roomId: ROOM_ID, sharing: false });
  showToast('🖥️ Partage d\'écran arrêté', 'info');
}

// ═══════════════════════════════════════════════════════════════════
//  LEVER LA MAIN
// ═══════════════════════════════════════════════════════════════════
document.getElementById('btn-raise-hand').addEventListener('click', () => {
  handRaised = !handRaised;
  const btn = document.getElementById('btn-raise-hand');
  btn.classList.toggle('active', handRaised);
  btn.title = handRaised ? 'Baisser la main' : 'Lever la main';
  document.getElementById(`video-card-${USER_ID}`)?.classList.toggle('hand-raised', handRaised);
  socket.emit('raise-hand', { roomId: ROOM_ID, raised: handRaised });
  showToast(handRaised ? '✋ Main levée' : 'Main baissée', 'info');
});

// ═══════════════════════════════════════════════════════════════════
//  RÉACTIONS RAPIDES
// ═══════════════════════════════════════════════════════════════════
document.querySelectorAll('.reactions-picker button').forEach(btn => {
  btn.addEventListener('click', () => {
    const emoji = btn.dataset.emoji;
    socket.emit('reaction', { roomId: ROOM_ID, emoji });
    showFloatingReaction(emoji, USERNAME);
  });
});

function showFloatingReaction(emoji, from) {
  const el = document.createElement('div');
  el.className = 'reaction-float';
  el.textContent = emoji;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2000);
}

// ═══════════════════════════════════════════════════════════════════
//  QUITTER
// ═══════════════════════════════════════════════════════════════════
document.getElementById('btn-leave').addEventListener('click', leaveRoom);

function leaveRoom() {
  peerConnections.forEach((_, sid) => closePeerConnection(sid));
  localStream?.getTracks().forEach(t => t.stop());
  screenStream?.getTracks().forEach(t => t.stop());
  socket.disconnect();
  window.location.href = '/';
}

// ── Copier ID ─────────────────────────────────────────────────────
document.getElementById('btn-copy-id').addEventListener('click', () => {
  navigator.clipboard.writeText(ROOM_ID).then(() => showToast('ID copié !', 'success'));
});

// Afficher l'ID court
const shortEl = document.getElementById('room-id-short');
if (shortEl) shortEl.textContent = ROOM_ID.slice(0, 8) + '…';

// ── Fullscreen ────────────────────────────────────────────────────
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen();
  else document.exitFullscreen();
});

// ── Sidebar toggle ────────────────────────────────────────────────
document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
});

// ── Onglets sidebar ───────────────────────────────────────────────
document.querySelectorAll('.sidebar-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    document.getElementById('panel-participants').classList.add('hidden');
    document.getElementById('panel-chat').classList.add('hidden');
    document.getElementById('panel-photos').classList.add('hidden');
    document.getElementById('chat-input-area').classList.add('hidden');
    document.getElementById(`panel-${target}`).classList.remove('hidden');
    if (target === 'chat') document.getElementById('chat-input-area').classList.remove('hidden');
    if (target === 'photos') loadPhotos();
  });
});

// ═══════════════════════════════════════════════════════════════════
//  CHAT
// ═══════════════════════════════════════════════════════════════════
function appendChatMessage(from, message, timestamp) {
  const container = document.getElementById('chat-messages');
  const div = document.createElement('div');
  div.className = `chat-msg${from === USERNAME ? ' own' : ''}`;
  div.innerHTML = `
    <div class="msg-author">${escapeHtml(from)}</div>
    <div class="msg-text">${escapeHtml(message)}</div>
    <div class="msg-time">${timestamp}</div>
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

function sendChat() {
  const input = document.getElementById('chat-input');
  const msg   = input.value.trim();
  if (!msg) return;
  socket.emit('chat-message', { roomId: ROOM_ID, message: msg });
  input.value = '';
}

// ═══════════════════════════════════════════════════════════════════
//  LISTE DES PARTICIPANTS
// ═══════════════════════════════════════════════════════════════════
function updateParticipantList() {
  const list = document.getElementById('participants-list');
  const me   = { socketId: socket.id, userId: USER_ID, username: USERNAME };
  const all  = [me, ...participants.values()];

  list.innerHTML = all.map(p => `
    <div class="participant-item" id="part-${p.socketId}">
      <div class="participant-avatar">👤</div>
      <div style="flex:1;min-width:0">
        <div class="participant-name">
          ${escapeHtml(p.username)}
          ${p.socketId === socket.id ? '<span style="color:var(--accent);font-size:.7rem"> (vous)</span>' : ''}
        </div>
        <div class="participant-badges">
          <span class="hand-badge-list" style="display:none;font-size:.7rem;color:var(--warning)">✋</span>
        </div>
      </div>
    </div>
  `).join('');
}

// ═══════════════════════════════════════════════════════════════════
//  PHOTOS
// ═══════════════════════════════════════════════════════════════════
document.getElementById('btn-snapshot').addEventListener('click', () => {
  if (typeof takeSnapshot === 'function') {
    takeSnapshot(window._localVideoEl, ROOM_ID, USERNAME);
  } else {
    showToast('Module photo non chargé.', 'error');
  }
});

async function loadPhotos() {
  const grid = document.getElementById('photos-grid');
  try {
    const res  = await fetch(`/api/photos/${ROOM_ID}`);
    const data = await res.json();
    if (!data.photos.length) {
      grid.innerHTML = '<p style="color:var(--text-secondary);font-size:.85rem;grid-column:1/-1">Aucune photo.</p>';
      return;
    }
    grid.innerHTML = data.photos.map(p => `
      <div>
        <img src="${p.url}" alt="Photo de ${escapeHtml(p.username)}" loading="lazy">
        <p style="font-size:.68rem;color:var(--text-secondary);text-align:center;margin-top:4px;">
          ${escapeHtml(p.username)} · ${escapeHtml(p.filter)}
        </p>
      </div>
    `).join('');
  } catch {
    grid.innerHTML = '<p style="color:var(--danger)">Erreur chargement</p>';
  }
}

// ═══════════════════════════════════════════════════════════════════
//  INFOS SALLE
// ═══════════════════════════════════════════════════════════════════
async function fetchRoomInfo(roomId) {
  try {
    const res  = await fetch(`/api/sessions/${roomId}`);
    const data = await res.json();
    roomTitle.textContent = data.session.name || 'Salle';
    document.title = `VideoConf – ${data.session.name}`;
  } catch {
    roomTitle.textContent = 'Salle VideoConf';
  }
}

// ═══════════════════════════════════════════════════════════════════
//  UTILITAIRES
// ═══════════════════════════════════════════════════════════════════
function logEvent(message, type = 'info') {
  const div = document.createElement('div');
  div.className = `event-item ${type}`;
  div.textContent = message;
  eventLog.appendChild(div);
  setTimeout(() => div.remove(), 5000);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function showToast(message, type = 'info') {
  const c = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = message;
  c.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}
window.showToast = showToast;

// ═══════════════════════════════════════════════════════════════════
//  DÉMARRAGE
// ═══════════════════════════════════════════════════════════════════
(async () => {
  await initLocalStream();
  socket.emit('join-room', { roomId: ROOM_ID, userId: USER_ID, username: USERNAME });
  updateParticipantList();
})();
