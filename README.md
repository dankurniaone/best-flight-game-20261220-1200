# Ember Canyon Post

[![make.fun](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/dankurniaone/best-flight-game-20261220-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/dankurniaone/best-flight-game-20261220-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)

Thread the rings. Graze the balloons. Drop the mail. Land before dark.

A flight game for the [make.fun best flight game bounty](https://make.fun/bounty/best-flight-game-20261220-1200). You fly a twin-boom mail plane down a red-rock canyon with a river at the bottom, an adobe town on a bench above the water, and a dirt strip on the mesa top where every sortie ends. Striped festival balloons drift over the course on every sortie, lantern-lit after dark. Pass close past one without touching it and the combo pays out. Clip the envelope and the hull bends and the combo dies. A dotted gold ribbon runs from your nose to the next objective, so the route is never in doubt. The first ten seconds say the one job in plain words and the plane trims itself level while you read it.

![The opening seconds: plane, gold ribbon, next ring and festival balloons at golden hour](screenshots/1-cover.jpg)

## The four sorties

1. **Canyon Rings** — eight gold rings down the canyon at golden hour, then land on the mesa strip.
2. **River Mail** — drop parcels on painted circles: the ferry landing, the adobe town, three river camps. Press B to let one go; a small parachute opens on the way down.
3. **Dust Devil Slalom** — midday thermals spin up dust devils in the canyon. The rings alternate side to side, gusts push you around, and the thermals give free lift if you find them.
4. **Night Lantern Run** — lit rings after dark, a searchlight on the L key, town windows glowing, and a landing guided by PAPI lights and the approach row.

A rival pace plane flies the same course on the par clock. Beat it home for a bonus. Score comes from rings (dead centre pays more), parcel accuracy, balloon grazes, time under par, fuel left in the tank, and how gently you put the wheels down. Every scored beat raises the combo chain, twelve quiet seconds let it die, and grazes pay 250 points times the chain, so the paying line runs close past the balloons instead of down the middle of the canyon. Dust devils, clipped balloons and over-G turns bend the hull, and a bent hull caps the engine, so pushing for one more graze can cost you the flight home.

![Cockpit view with lit instruments](screenshots/2-cockpit.jpg)

## Flying

- Arrow keys pitch and roll, W/S throttle, A/D rudder, mouse steers
- B drop parcel, G landing gear, L searchlight, C cockpit/chase view
- Space air brake, P pause, M mute, R restart, H help
- Slow flight stalls: the nose drops and the horn sounds until you add power
- The HUD shows altitude, speed, heading, vertical speed, fuel, G, a compass strip, a canyon map and an arrow to the next objective

![A parcel under its parachute over the adobe town](screenshots/3-mail.jpg)

## How it is built

Plain JavaScript and a 2D canvas. No libraries, no images, no network requests; it plays offline from its own files. The canyon is a heightfield with strata bands, the town, cacti, water tower and windmills are flat-shaded polygons sorted back to front, and the engine, wind and chimes are synthesised with WebAudio. One seed builds the whole world, so `?seed=7` is always the same canyon.

`game/src/world.js` holds the terrain and sorties, `flight.js` the flight model and the autopilot that play-tests each sortie, `balloons.js` the festival balloons and their graze window, `render.js` the software 3D renderer, `hud.js` the instruments and menus, `audio.js` the sound, and `main.js` the game flow and combo scoring.

![Night final approach to the mesa strip, gear down](screenshots/4-landing.jpg)

## Running it

Open `game/index.html` in a desktop browser, or serve it:

```
node serve.ts        # http://localhost:8080
```

Headless check that every sortie can be flown to a landing:

```
# open http://localhost:8080/?test=all and read the page title
```

Entry program, which copies the game and screenshots out and writes the dossier:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed. Built for make.fun.
