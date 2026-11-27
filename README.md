# Mini TDM — co-op 3D Team Deathmatch (LAN, phones + PC)

## Run
    npm install      # first time only
    npm start        # or: PORT=4001 node server.js

The console prints the addresses. The host opens `http://localhost:PORT`; friends on the same
Wi-Fi / LAN open `http://<host-computer-ip>:PORT` (PC browser or phone).

## How it plays
* **Lobby:** up to **8 players** (4 per team). New players fill Blue first, then Red (whichever side has a free slot). The first player in is the
  **leader** (crown): they can move any player between Blue and Red with the ← / → buttons (so friends can play
  against each other) and press START MATCH. If the leader leaves, the next player becomes leader.
* **Match:** each team is topped up to 4 with bots (so with no human on Red, it's you vs 4 bots). First to 30 kills or the higher
  score after 5:00 wins, then everyone returns to the lobby. Joining a running match drops you
  straight in as a teammate.
* **Grenades:** every life starts with 2. Press **G** (or the 💣 button on phones) to throw along your aim. 2.4 s fuse, bounces off walls, radius ~7.5 m, walls block the blast, no team damage but you can hurt yourself. Bots throw them too.
* **Aim:** right click / AIM zooms in through the rifle's **red-dot sight** (red dot replaces the crosshair).
* **Peek / lean:** hold **Q** (left) or **E** (right) to lean around corners; phones have ◀ PEEK / PEEK ▶ buttons. Your shots and hitbox lean with you, and you can't lean into a wall.
* **PC:** WASD, mouse, left click fire, right click aim, Shift sprint, C crouch, Space jump, R reload, Q/E lean, G grenade, **V third-person view** (aiming switches back to first person), Tab scoreboard.
* **Phone (landscape):** left thumb = move (push fully forward to sprint), right side = look,
  FIRE / AIM / JUMP / CROUCH / RELOAD buttons. Dragging on the FIRE button also aims.

If others cannot connect: allow `node` through the macOS firewall and make sure everyone is on the
same network (guest Wi-Fi often isolates devices).

## Files
* `server.js` – HTTP + WebSocket server, lobby/leader, bots, lag-compensated hit validation, match flow
* `shared.js` – map, collision, raycasts, pathfinding (used by both server and browser)
* `client.js`, `index.html` – the game in the browser (3D lobby, HUD, touch controls)
* `visuals.js` – procedural art: sky shader, terrain + hills, textures with bump maps, grass, trees, props, window details
* `vendor/` – three.js r128, GLTFLoader, SkeletonUtils and `Soldier.glb` (Mixamo "Vanguard" soldier from the three.js examples)
