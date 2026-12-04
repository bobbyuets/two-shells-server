# Two Shells – multiplayer server

This folder is the whole online game: `server.js` runs the lobbies, and it also serves `index.html`.
Put it on a host and you get one link that people open to play single player or multiplayer.
It doesn't need any npm packages.

## Try it on your own computer
1. Install Node.js 18 or newer from nodejs.org.
2. In this folder run: `node server.js`
3. Open http://localhost:8080 in two browser windows, pick MULTIPLAYER in both, create a lobby in one and join it from the other.
   Friends on the same Wi-Fi can join with http://YOUR-PC-IP:8080.

## Put it online (free tier works) – Render
1. Push this folder to a GitHub repo.
2. On render.com: New → Web Service → pick the repo.
3. Build command: (leave empty). Start command: `node server.js`.
4. Deploy. Your game is at `https://your-name.onrender.com`. Share that link.
   (Render's free tier goes to sleep when idle, so the first visit takes ~30 s to wake it up.)

Railway and Fly.io also work: point them at this folder and use start command `node server.js`. The host sets PORT automatically.

## itch.io / Steam (desktop) builds
Those copies of the game aren't served by your server, so they need to be told where it is.
In `index.html`, find this line:

    const MP_SERVER='';

and put your server in it:

    const MP_SERVER='wss://your-name.onrender.com/ws';

Then rebuild the itch zip / desktop app with that file.

## Voice chat
- Voice chat turns on automatically in multiplayer. Each browser asks for the microphone once.
- In the lobby everyone hears everyone.
- In a round you only hear players who are near you: they're quieter far away, muffled through walls, and silent across the maze. Dead players can't talk to the living.
- Press M (or tap the mic in the bottom-left) to mute. The bar next to the mic fills up as you talk.
- Browsers only allow the mic on https:// pages or on localhost. On Render it just works. If you test over your Wi-Fi with http://YOUR-PC-IP:8080, other people can still hear you, but their mic won't be allowed.
- The sound goes straight between players. On a few strict networks (some school or work Wi-Fi) it can't get through. If that's a problem, a TURN relay server can be added later.

## How it plays
- SINGLE PLAYER: the normal game against 2 bot hunters and 2 decoys.
- MULTIPLAYER: create a lobby (2–10 players, public or private) or join one.
  - Public lobbies show up in everyone's list.
  - Private lobbies only show a 5-letter code, which you send to your friends.
  - The host presses START when there are enough people (at least 2).
- Everyone gets the same maze, spread far apart, with 2 shells each. The decoys are still in there (more decoys with more players), and so is the Growth.
- A first hit drags you away, and a second hit kills you. The last one alive wins, and then everyone goes back to the lobby for another round.
- If the host leaves, someone else becomes host. A player who leaves mid-round counts as dead.

Note: this is a trust-the-client setup, which is fine for playing with friends. If it becomes a big public game, cheating protection would be the next step.
