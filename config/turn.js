/**
 * config/turn.js
 * Configuration des serveurs ICE (STUN / TURN) pour WebRTC
 */
const ICE_SERVERS = {
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
      ],
    },
    // Décommentez pour activer TURN (coturn) :
    // {
    //   urls: [
    //     'turn:votre-ip:3478',
    //     'turn:votre-ip:3478?transport=tcp',
    //   ],
    //   username: process.env.TURN_USERNAME || 'etudiant',
    //   credential: process.env.TURN_PASSWORD || 'motdepasse',
    // },
  ],
  iceCandidatePoolSize: 10,
};

module.exports = ICE_SERVERS;
