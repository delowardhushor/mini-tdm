# Mini TDM — co-op 3D Team Deathmatch (LAN, phones + PC)

## Run
    npm install      # first time only
    npm start        # or: PORT=4001 node server.js

The console prints the addresses. The host opens `http://localhost:PORT`; friends on the same
Wi-Fi / LAN open `http://<host-computer-ip>:PORT` (PC browser or phone).

## How it plays
* **Lobbies:** after you enter your name you see the list of **live lobbies** (and whether a match is running in them, with the time left). Join one that has a free slot,
  or **create your own** — whoever creates a lobby is its **leader** (👑). Up to 8 players per lobby (4 per team), several lobbies run side by side (`MAX_ROOMS=6` by default, set the env var to change it).
  The leader moves players between Blue and Red with ← / →, chooses the weapons, presses START MATCH and can **hand the crown to someone else** (the 👑 button next to a player).
  If the leader leaves, the longest-staying player takes over. New players fill Blue first, then Red.
* **Leaving:** you can leave a running match at any time (Esc → LEAVE MATCH, or ✕ on phones) and sit in the lobby, where you see who is still **IN GAME**. **JOIN MATCH** puts you back with your old kills/deaths.
  **LEAVE LOBBY** takes you back to the list. If you reload or your connection drops you come back as a **new player** (stats are not restored). When the last player leaves a match it ends; the lobby stays until everyone has left.
* **Maps:** the lobby leader picks the map in the lobby (cards with a live top-down preview; everybody sees the choice, the room list shows it too).
  **Depot** is the flat warehouse yard (120×120 m). **Snow Valley** is a much bigger (180×180 m) walled-in valley with *real terrain*: hills up to ~6 m you walk, run and shoot over (a ridge hides you, bullets and grenades hit the ground, bots path across it), a big frozen lake with an ice-fishing hut and ice blocks,
  a **3-floor ski lodge** and a **2-floor barracks** (real stairs inside, window openings, walkable roofs with a parapet), two **3-floor lookout towers**, log cabins, four 3 m watchtowers (climb the 1 m steps by jumping), cargo containers dug into a slope, snow walls and boulders for cover, ~80 snow-laden spruces, rock cliffs around the edge, snowfall, overcast sky and haze.
  The layout is point-symmetric (turn it 180°) so both teams get the same map. Footsteps are softer and lower on snow, impacts and explosions throw snow powder.
  How it works: `shared.js` builds every map once (deterministic, so server and browser agree) and `setMap(id)` swaps it into the live `boxes` / nav grid / height grid; the server calls it for whichever room it is handling. A map is a builder function + optional height function in `shared.js` (`MAPS`, `MAP_INFO`), a look (sky / light / fog) in `V.themes` in `visuals.js`.
  Debug shortcut: `http://localhost:3000/?auto&map=snow&start` joins as "Tester", creates a lobby, picks the map and starts the match (add `&mode=classic` for Classic).
* **Game modes:** the lobby leader picks **QUICK FIGHT** or **CLASSIC** (the mode chips under the map cards in the lobby). Both modes work on both maps.
* **Quick Fight (team deathmatch):** each team is topped up to 4 with bots (so with no human on Red, it's you vs 4 bots). First to 30 kills or the higher
  score after 5:00 wins, then everyone returns to the lobby. Joining a lobby whose match is running drops you
  straight in as a teammate. You respawn, every life starts with the leader's weapons, 2 grenades and 1 smoke.
* **Classic (rounds):** one life per round, **first team to win 3 rounds** wins the match. A round is lost when nobody of a team is standing (or, after 4:30, by the team with fewer players / less health).
  * **Start:** every round starts with the leader's weapons (pick with 1-7 like Quick Fight, reloads are unlimited), 2 grenades and 1 smoke grenade. There is **no health regeneration**.
  * **Medkits** lie on the ground, inside the buildings (every floor) and on roofs you can climb: look at one and press **F** to pick it up (you carry up to 4). **H** uses one: 6 s, heals to 100. You walk slowly while healing; shooting stops it. When someone dies their medkits fall on the ground.
  * **Knock & revive:** at 0 HP you are **knocked down** instead of dying, as long as a teammate is still standing: you crawl, can't shoot, and slowly bleed out (faster every time you go down). Enemies can finish you. A teammate stands next to you and **holds F for 6 s** to revive you (back with 30 HP). When the last standing player of a team goes down the whole team is out.
  * **Seeing a knocked teammate:** a pulsing red **✚** stays above them (also through walls, and on the screen edge when they are behind you) with their name, the distance and a bar showing how long they can still bleed; it turns green while someone revives them. The minimap shows a red cross, an alert sound plays and a message tells you who went down.
  * When you are out you watch a teammate (click = next teammate). Players joining a running Classic match play from the next round. Bots pick up medkits, heal, revive their teammates and crawl to them when knocked.
  * Switched off for now in `server.js`: `CLASSIC_GUN_LOOT` (PUBG style: start with fists, guns / ammo / armour / bandages / grenades on the ground, ammo is counted) and `CLASSIC_ZONE` (a shrinking blue zone that hurts whoever is outside it). Set them to `true` to bring them back.
* **Enemy markers / sound map:** the lobby leader can switch **ENEMY MARKERS** on/off (the diamond + name above enemies; teammates always keep theirs). With them off you have to rely on your ears: enemy footsteps, gunshots, melee and explosions you can hear leave a fading ping on the minimap (edge of the minimap = further than it shows).
* **Soldier animations:** besides the glTF Idle/Walk/Run the soldier plays Mixamo clips (crouch idle/walk/strafe/back, prone idle/crawl, walking backwards, jump, death, and the hands-and-knees crawl of a knocked player in Classic) from `vendor/anims.json`, which `tools/convert-anims.mjs` builds from the FBX files in `vendor/soilder/`. Without that file the old Idle/Walk/Run behaviour is used.
* **Sounds & size:** shots, reload, footsteps, bullet whizzes, explosion and the low-health heartbeat are cut from real recordings (`vendor/sound/*.mp3`, only the source material) and packed by `tools/build-sfx.mjs` into one 125 KB `vendor/sound/sfx.mp3`. Below 45 HP the world's sounds get blurred (low-pass) and a heartbeat comes in (faster/louder the lower you are); it fades back as health regenerates.
  The server gzip-compresses scripts/JSON/glb and answers repeat visits with `304` (ETag), so a first load is ~1.4 MB and a reload almost nothing. `tools/optimize-glb.mjs` shrank the soldier's textures; `tools/convert-anims.mjs` thins the animation keyframes.
* **Playing over a slow / far-away connection:** your own movement never waits for the network. Other players are drawn a little in the past from a buffer that sizes itself to how shaky your link is (70 ms on a good line, up to 350 ms when packets keep stalling), on a clock that speeds up / slows down gently instead of jumping. When updates stall, everyone keeps moving on their last velocity (on your screen and on the server), and the jump when data comes back is smoothed out, so players glide instead of teleporting. Hits are checked against where you saw the target (rewind limited by your measured ping), and a server skips snapshots to a client that can't keep up instead of queueing lag (or sends it only every other one for a while). The two messages that go 30 times a second are binary (`packSnap` / `packSt` in `shared.js`): a snapshot is ~24 bytes a player instead of ~55 as JSON, so a full 8-player match needs ~6 KB/s down instead of ~13. Your ping shows under the score bar; **F3** adds jitter, buffer size, KB/s and stall count.
* **Smoke grenades:** **hold T** and click to throw (release T = put it back). It pops ~2 s after landing into a thick cloud (about 5 m wide) that lasts ~28 s. You can't see through it, bots can't see you through it, and enemy name tags behind it are hidden.
* **Grenades (PUBG style):** every life (Classic: every round) starts with 2. **Hold G**: the grenade replaces your weapon, a **5 s** timer appears next to the crosshair and a dotted arc shows where it will blow up.
  **Release G** = put it back and your weapon returns. **Left click** (while holding G) throws it; it explodes when the fuse that is left runs out (throw with 1 s left and it blows 1 s later, mid-air if it is still flying).
  Hold it for the full 5 s and it **goes off in your hand**; die while cooking and it drops at your feet. Bounces off walls, radius ~7.5 m, walls block the blast, no team damage but you can hurt yourself. Bots throw them too (simple 2.4 s throw).
* **Weapons:** Assault Rifle, AK-47, UZI, Shotgun (8 pellets, falls off with distance), Sniper (scope, one-shot body kill), Knife and Frying Pan (melee).
  In the lobby the **leader turns weapons on/off** (at least one) for the match. In game pick from the bar at the top with **1-7**, the mouse wheel or a tap
  (also while dead). You respawn with the weapon you died with; a new match starts with the first enabled weapon.
* **Aim:** right click / AIM zooms in through the gun's **red-dot sight** (red dot replaces the crosshair). Rifle, AK-47, UZI and shotgun have one; the sniper has a scope; knife and pan cannot aim.
* **Scope (sniper):** aiming zooms the whole screen and shows a thin scope circle with a reticle; the area outside the circle stays visible (only slightly dimmed).
* **Bots toggle:** the lobby leader can turn **BOTS ON / OFF**. Off = empty slots and the enemy team stay empty (only real players).
* **Graphics:** the menu has a **Graphics** setting. **High** (default on PC) adds post-processing: bloom (glow on the sun, muzzle flashes, explosions), 4x anti-aliasing, a light vignette and colour grade. **Low** is the plain renderer. Phones always use Low; if the GPU can't do High it falls back automatically.
* **3D sound:** every sound has a place in the world. Other players' shots, melee, explosions and **footsteps** come from where they happen (left/right, front/back, above/below), get quieter and duller with distance, have a little echo when far away, and are **muffled when a wall is in between**. A bullet passing close to your head whizzes. The menu has **Volume** and **Sound: Headphones (3D) / Speakers (stereo)** (use Headphones for the real 3D effect).
* **Voice chat:** in the lobby press **🎤 JOIN VOICE CHAT** (✕ leaves). In the lobby everybody who joined hears each other; during a match you hear only your teammates who are in the match (people waiting in the lobby are a separate group). **M** mutes/unmutes, a green glow / 🔊 shows who is talking, the menu has a voice volume slider. Audio goes peer-to-peer (WebRTC) so it works on the same Wi-Fi / LAN, not over the internet. **The browser only allows the microphone on a secure page:** `http://localhost:3000` works on the host computer; on other devices open the **https** address the server prints (e.g. `https://192.168.1.5:3443`) and accept the certificate warning once (Advanced → Proceed). The server makes that self-signed certificate itself with `openssl` (stored in `certs/`, not committed); `NO_HTTPS=1` turns https off. Wear headphones to avoid echo.
* **Sun:** looking at the sun shows a glow and light shafts (desktop).
* **Hit feedback:** enemies flash white when you hit them and fall away from the shooter when killed.
* **Prone:** press **Z** to lie flat (PUBG style): you are a much smaller target (about 0.6 m tall, the hit zones lie along your body), the camera drops to the ground, you crawl at 1.1 m/s, can't sprint or lean, and **you can still shoot**. **Space**, **C** or **Ctrl** stand you back up (Space only stands you up, press it again to jump). Other players see you lying down. Phones have a **PRONE** button. Bots can't go prone but they do aim at the lower target.
* **Peek / lean:** hold **Q** (left) or **E** (right) to lean around corners; phones have ◀ PEEK / PEEK ▶ buttons. Your shots and hitbox lean with you, and you can't lean into a wall.
* **PC:** WASD, mouse, left click fire, right click aim, Shift sprint, C crouch, **Z prone**, Space jump, R reload, Q/E lean, G grenade, **T smoke**, **V third-person view** (aiming switches back to first person), Tab scoreboard.
  Classic: **F** pick up a medkit / hold to revive, **H** use a medkit. All keys can be changed in the menu.
* **Phone (landscape):** left thumb = move (push fully forward to sprint), right side = look,
  FIRE / AIM / JUMP / CROUCH / RELOAD / SMOKE buttons. Dragging on the FIRE button also aims. Classic adds **USE** (pick up / hold to revive) and **HEAL** (use a medkit).

If others cannot connect: allow `node` through the macOS firewall and make sure everyone is on the
same network (guest Wi-Fi often isolates devices).

## Files
* `server.js` – HTTP + WebSocket server, lobby/leader, bots, lag-compensated hit validation, match flow, Classic mode (rounds, medkits, knock/revive; optional gun loot and zone)
* `shared.js` – maps (Depot, Snow Valley) + terrain height grid, collision, raycasts, pathfinding (used by both server and browser)
* `client.js`, `index.html` – the game in the browser (3D lobby, HUD, touch controls)
* `visuals.js` – procedural art: sky shader, terrain + hills, textures with bump maps, grass, trees, props, window details
* `fx.js` – combat effects: GPU particles (dust/smoke/sparks/fire/blood), bullet-hole + scorch decals, shell casings, star muzzle flashes, grenade explosion
* `post.js` – the High-graphics post-processing pipeline (bloom + grade); uses the three.js example passes in `vendor/post/`
* `audio.js` – the 3D audio engine (panners, distance, muffling, echo); `voice.js` – the WebRTC voice chat (the server only relays the set-up messages)
* `vendor/` – three.js r128, GLTFLoader, SkeletonUtils and `Soldier.glb` (Mixamo "Vanguard" soldier from the three.js examples)
