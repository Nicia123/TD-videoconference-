# 🎥 VideoConf – Vidéoconférence WebRTC (2 participants)

Prototype WebRTC avec support de **2 participants simultanés** par salle.

---

## 📁 Structure du projet

```
videoconf/
├── server.js                   ← Serveur Express + Socket.io (signaling)
├── package.json
├── .env.example                ← Variables d'environnement
├── config/
│   └── turn.js                 ← Configuration STUN / TURN
├── data/
│   └── sessions.json           ← Persistance JSON des sessions
├── routes/
│   ├── session.js              ← API REST : salles
│   └── photos.js               ← API REST : photos
└── public/
    ├── index.html              ← Page d'accueil
    ├── room.html               ← Salle de conférence
    ├── css/style.css           ← Styles (grille adaptive 1→20 participants)
    ├── js/
    │   ├── main.js             ← WebRTC client (offer/answer/ICE)
    │   └── photo.js            ← Capture canvas + filtres
    └── uploads/                ← Photos sauvegardées
```

---

## 🚀 Installation

```bash
# 1. Installer les dépendances
npm install

# 2. Configurer l'environnement (optionnel)
cp .env.example .env

# 3. Lancer le serveur
npm start
# ou en mode dev :
node --watch server.js
```

Ouvrir : **http://localhost:3000**

---

## 🧪 Test local

1. Ouvrir `http://localhost:3000` dans **deux onglets** ou plus
2. **Créer** une session (onglet 1)
3. Copier l'ID et **rejoindre** (onglet 2)
4. Autoriser caméra et micro dans chaque onglet
5. Les flux vidéo s'affichent automatiquement

---

## 🔧 Fonctionnalités

| Fonctionnalité | Détail |
|---|---|
| Jusqu'à **20 participants** | Contrôle serveur + grille CSS adaptive |
| Grille vidéo adaptive | 1→5 colonnes selon le nombre de participants |
| Audio / Vidéo on/off | Désactive les MediaStreamTrack |
| **Partage d'écran** | getDisplayMedia + replaceTrack sur toutes les PC |
| **Lever la main** | Indicateur visuel sur la carte vidéo |
| **Réactions emoji** | Flottantes, synchronisées entre participants |
| Chat temps réel | Socket.io events |
| Capture photo | Canvas drawImage + filtres pixel-par-pixel |
| Filtre niveaux de gris | L = 0.299·R + 0.587·G + 0.114·B |
| Filtre négatif | R'=255−R, G'=255−G, B'=255−B |
| Sauvegarde photo | POST /api/photos → PNG sur disque |
| Barre capacité | Indicateur visuel dans la topbar |
| Persistance sessions | data/sessions.json |

---

## 📡 Architecture

```
Navigateur A  ←──WebSocket (signaling)──→  Serveur Node.js  ←──WebSocket──→  Navigateur B
      ↕                                                                              ↕
      └──────────────── Flux P2P WebRTC (audio/vidéo direct) ─────────────────────┘
```

**Architecture Mesh** : chaque participant est connecté à tous les autres.  
Pour 20 participants → 190 connexions simultanées.

---

## 🌐 Serveurs STUN/TURN

Par défaut : serveurs STUN gratuits de Google.

Pour un réseau avec NAT strict, décommentez et configurez le bloc TURN dans `config/turn.js` :

```bash
sudo apt install coturn
```

---

## 🛠️ Commandes utiles

```bash
npm start                              # Démarrer
node --watch server.js                # Dev (rechargement auto)
curl http://localhost:3000/api/sessions  # Lister les sessions
ip a | grep "inet "                   # Votre IP locale (LAN)
```
