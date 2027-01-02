# Plan: new menus, profile, match history, friends

Last updated: 2 January 2027. Steps 1, 2 and 3 are built and tested, but not live yet.

This plan covers the game. The plan for the whole site (leaderboard, ads, skins) is `docs/PLAN.md` in the **khelowar** repository.

## What the owner asked for

- A profile in the game, with match history. Today there is none.
- No controls list on the home screen.
- Menus laid out again, in the style of PUBG.
- A friend system.
- A design that leaves room for more game modes later.

## Where we are

- Login with Khelowar works. Guests can play without it.
- Khelowar already stores every match of a logged-in player in `match_results`: mode, time, kills of real players, kills of bots, deaths, seconds played, won, finished. The profile in step 2 shows it.
- The lobby already has 3D characters, so the new home screen can use them.
- Modes: Quick Fight (`quick`), Round Based (`rounds`), Classic battle royale (`classic`).

## The new home screen

```
┌────────────────────────────────────────────────┐
│ GamerName  Lv 7 ▓▓▓░     PLAY   PROFILE      ⚙ │
│                                                │
│                                     FRIENDS    │
│               [ your 3D             ● Online + │
│                 character ]         ● Online + │
│                                     ○ Offline  │
│  CLASSIC · Squad                               │
│  Saint Martin  (change)                        │
│  [     START     ]                Custom room  │
└────────────────────────────────────────────────┘
```

| Part | What it does |
|---|---|
| START | Puts you in a room of the chosen mode that has a free place, or makes a new one. Bots fill the rest |
| Mode | Opens a screen with one large card per mode. A new mode is one more card |
| Custom room | Today's lobby: a leader picks the map, weapons and teams |
| ⚙ Settings | Graphics, sound, sensitivity and controls. New players see key tips on the loading screen |
| Profile | Level, matches, win rate, K/D and match history |
| Friends | Add by gamer name or after a match, see who is online, invite |

The top bar has room for more tabs later, such as a leaderboard or skins. Everything also has to fit a phone held sideways.

## Steps

Each step can go live by itself.

### 1. Menus, and more match data

Branch: `new-menu`

- [x] New home screen with the 3D character, mode and START
- [x] Settings screen. Settings and controls leave the home screen
- [x] Mode screen with cards
- [x] Today's lobby becomes Custom room
- [x] One table that describes every mode (name, maps, team sizes, rules). The server and the browser both read it
- [x] START says so clearly when no new room can be made (`MAX_ROOMS`, 6 by default)
- [x] Save more per match: map, headshots, damage, and the final place in Classic

The extra match data comes early because it cannot be added to old matches afterwards. It needs a change in both projects. Deploy Khelowar first: until it knows the new fields, it drops them. They must be optional there, so that an older game server keeps working.

Still to do before this is live:

- [ ] Khelowar: merge and deploy the branch `match-details`
- [ ] Game: merge `new-menu`, deploy it and restart the server

Chosen while building, because the owner had not said otherwise:

- Quick Fight and Round Based start at once. Classic waits 20 seconds for more people.
- A match started with START ends on the home screen, not in a lobby. Voice chat is in the lobby, so for now it only works in custom rooms.
- The coloured armbands show only during a match.

### 2. Profile and match history

- [x] Khelowar: calls that give the game a player's totals and recent matches
- [x] Game: profile screen with totals and a match list
- [x] Level worked out from XP
- [x] Guests see a login button here instead

Branch: `profile` in both projects. It starts from the branches of step 1. Deploy Khelowar first and run `npm run db:setup` there, because there is a new index.

Chosen while building:

- K/D counts real players on both sides: no kills of bots, no deaths by bots, and no matches against bots only. Kills of bots are shown next to the other kills.
- A match left within the first minute is not in the profile, the same rule as for XP.
- Level 2 takes 50 XP, every next level 25 more. With at most 100 XP a day, level 10 takes about two weeks. XP comes from every game on Khelowar, so the level does too.
- Two more things are saved per match, because they cannot be added to old matches later: the score, and how many of the deaths were by bots.

### 3. Friends and party

- [x] Khelowar: friend requests and friend lists
- [x] Game: who is online, invites, adding someone after a match
- [x] Party: friends stand next to you on the home screen, and START takes everyone into the same match and team

Branch: `friends` in both projects. It starts from the branches of step 2. Deploy Khelowar first and run `npm run db:setup` there, because there is a new index.

Agreed with the owner before building:

- Friends are added by gamer name or after a match together. The other player has to accept.
- A party has at most 4 players, one team. With 3 or 4 players, Solo and Duo in Classic are off.
- Only the leader presses START, and everybody goes in. There is no "Ready" button.
- No voice chat in the party yet. Today's voice chat works only on one Wi-Fi network. Over the internet it needs a relay server (TURN), which costs money.

Chosen while building:

- The leader cannot start while somebody of the party is still in a match.
- A player who loses the connection, or reloads the page, keeps the place in the party for 20 seconds.
- An invitation is valid for one minute.
- A player who was declined is not told so.
- At most 200 friends and 50 open requests per player.
- Parties are kept in the memory of the game server. A restart ends them; friends stay.

Added later, asked for by the owner. Branch: `online-list` in both projects (in Khelowar only the privacy page and the documents).

- [x] A list of everybody who is online, not only friends, with friend requests
- [x] Parties with a free place and custom rooms, with requests to join
- [x] Limits, so that no list gets long

Chosen while building:

- Shown at once: 20 players, 10 parties, 10 rooms, 10 friend requests. "Show others" brings the next 20 players.
- A request to join goes to the party's leader. A player who is alone can be asked too, and then leads the new party.
- Custom rooms need no request, because everybody could already walk in.
- At most 3 open requests per player and 5 waiting per leader. After a "no" the same player can ask again in 5 minutes.
- Only players who are logged in are in the list. There is no setting yet to hide from it.

Also asked for by the owner. Branch: `loading-music`, only in the game.

- [x] A loading screen with an action picture when the page opens, so that the background does not change afterwards
- [x] Music on the home screen and in the lobby

Chosen while building:

- The picture shows a fight on the Saint Martin beach. First it was made with the game's own soldiers, then replaced by the owner's realistic version of the same scene.
- The music is "Prepare to Fight" by Basil, which is free to use (CC0). Its volume is in the settings.
- After 25 seconds of loading, a button lets the player go on without waiting.

### 4. 3D characters to choose from

Suggested place in the order, not confirmed by the owner.

- [ ] 3 or 4 ready-made characters that work with today's animations. No editor for faces, hair or clothes
- [ ] Blue and Red stay easy to tell apart, whatever character a player picks
- [ ] Load a character only when it is needed: each one is a download of about 1.2 MB
- [ ] The choice is saved in Khelowar. Skins for sale can use the same system later

### 5. New modes and leaderboard

- [ ] New modes, to be chosen
- [ ] Leaderboard, which is phase 6 in the Khelowar plan

## Choices behind the plan

| Choice | Why |
|---|---|
| Profile, history and friends are stored in Khelowar, not in the game | The game has no database, and other games can use the same friend list |
| The browser asks the game's server, and that server asks Khelowar | The key stays secret, and nobody can read or change another player's data from a browser |
| Guests keep playing as today. Only profile and friends need a login | A forced login loses players |
| No profile pictures for now: players have a name and a level | Owner's choice, 2 January 2027 |
| Levels now, ranks or tiers later | Players report their own movement, so speed cheats are possible. Ranks need checks on the server first |

## Waiting for the owner

The owner has not answered these one by one. Until then, the suggestion counts.

| Question | Suggestion |
|---|---|
| Does START begin at once, or look for people first? | Quick Fight at once. Classic waits 20 seconds for people |
| Do bot kills count in K/D? | No. Show them separately |
| Military look like PUBG, or the neon look of Khelowar? | Military, without copying PUBG's logo or icons |
| Which new modes are coming? | No suggestion yet. Knowing them helps with the mode screen |
