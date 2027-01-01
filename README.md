# Voxel Co-op Shooter — prototype

3D shooter in the browser (Three.js + TypeScript + Vite), seen from behind the character or from above, with destructible
voxel targets, walls and ground, and a small WebSocket server for co-op.

## Run

```
npm install
npm run dev
```

Open http://localhost:5173. For co-op, open a second tab or have a friend on your
network open `http://<your-LAN-IP>:5173`. The game also works solo if the server is down.

### Demo for testers

```
npm run demo
```

makes `demo/Voxel Suburb.html`: the whole demo in one file of 1.6 MB, which needs no internet and no installation. Testers save it and open it with a double-click in Chrome or Edge.
It holds one level of 150 × 150 m, a quarter of an American town, with a sunny day, a sandstorm and a dark night (buttons at the top left, or M) and its own graphics settings (O).
The demo tells which graphics card it runs on. Browsers on Windows laptops often take the weak chip in the processor: then it says how to switch to the real card (`src/card.ts`).
There is no co-op and no editor in it. The first start takes 10 seconds or more, as the graphics card has to translate the shaders; later ones are quicker.
In the normal game the level is called "Suburb" and is in the level gallery (L). To see the demo while working on it, open `http://localhost:5173/?demo`.

## Controls

| Input | Action |
|---|---|
| WASD / arrows | Walk (2.5 m/s). Characters have weight: 0.6 s to running speed, 1.5 s from standing to a full sprint, 0.3 s to stop from running. Uphill they are slower, the steeper the more |
| WASD + Shift (hold) | Run (6 m/s), ahead and to the side. Backwards, away from where he looks, he only walks |
| Shift once more while running (let go, and press again within half a second) | Sprint for 2 s (×1.75 running speed), then 3 s until the next one. The configurator changes all speeds and times for each role |
| Mouse | Look around and aim (the small dot; the thin line to it fades with the distance). Click into the game first: then the mouse belongs to it until Esc |
| V | Camera behind the character or above the level, until the next level starts |
| Space | Jump (1.55 m, the configurator changes it for each role: you can land on cover and on targets; from a hole shot into the ground, up to its rim) |
| Space right in front of an obstacle | Climb it. Up to about 1.3 m (half as high as the character) he climbs over it with one hand, or onto it if it is wider than 1.3 m. Up to about 2 m (as high as he is) he slings the weapon and pulls himself up. Higher ones can't be climbed. |
| E in front of a ladder, moving or looking towards it | Get on it, also from its top, looking out over the edge. Who only walks over the edge falls. Nobody walks through a ladder, but there is room under one that leans, where it is higher than he is. W climbs up and S climbs down, from whatever side one looks; only the keys that brought him onto it go on as they began, until they are let go. At its ends he steps off by himself. E or Space lets go. The weapon is on his back meanwhile. |
| E at a rope, moving or looking towards it | The same as with a ladder, and from any side: W is up, S is down. He also gets hold of one that ends up to 1.8 m above him. One can walk through ropes. Climbing up a rope tires: after 14 m (sooner with Shift) he is down to a third of his speed. Hanging still brings the strength back in 10 s, standing on the ground in 4 s. The rope swings with him, more the longer it is. |
| E anywhere else, then hold the left mouse button and let go | E takes a rope in the hands (once more puts it away; the mouse wheel reaches it too, after the last weapon). Holding the left button shows where it would fly, like a grenade, up to 12 m away; the right button cancels that. Let go, its stake is pegged right where the character stands, anywhere on the ground, rocks and buildings, and the coil flies there with the rope behind it. It is up to 20 m long, falls, piles up, bends over edges and follows the slope. Each player has two; pegging a third one brings back the oldest. With a rope in the hands, the right button takes one back at its stake. It is climbed like any other rope. Who climbs down to the ground lets go there by himself and stands; at the lower end of a rope that is too short he stays on until he lets go. Explosions tear it, and without ground under its stake it falls down. The configurator has its length, throwing range and number under *Inventory → Rope* |
| Space within 3 m of water, moving or looking towards it | Jump into it: head first if it is at least 1 m deep, else feet first |
| In water too deep to stand in | He swims, with the weapon on his back: WASD to swim, Shift for faster, Left Ctrl to dive (a tap for a short dive, hold it to go deeper), Space to come up. Space at the bank climbs out; there is no jumping in deep water |
| Left Ctrl (hold) | Crouch: slower and lower, to hide behind low cover and to pass under low ceilings (1.05 m). Play in full screen with the button at the top left: elsewhere Ctrl+W closes the browser tab (it asks first) |
| X | Lie down and crawl, X or Space to get up: slowest, but fits under 0.55 m |
| Left mouse (hold) | Fire the current gun; with the bow: draw the string, let go to shoot; with a grenade or a Molotov cocktail in the hand: aim, let go to throw; with a bat or a metal tube: swing from above; with a knife: stab; with a machete: chop. Held, it goes on |
| Middle mouse button | With the bow: change between standard and explosive arrows |
| 1 – 9, 0, -, =, mouse wheel, or click the slot | Switch weapon: assault rifle / pistol / flamethrower / PKM / AK-74M / AR-15 / AUG A4 / bow / SPAS-12 / grenade / Molotov cocktail / incendiary grenade |
| R | Reload (how long depends on the weapon; automatic when empty) |
| Hold right mouse | Aim down the sights: the weapon comes up to the eye, the camera zooms in by 30%, and accuracy is 80%. With Left Ctrl held as well (crouching), or lying down, it is 100%. A weapon that is more accurate by itself stays so |
| Hold G | Show the grenade's dashed arc and its three damage ranges as rings; release to throw (40 s cooldown, 18 m max range). For a Molotov cocktail or an incendiary grenade the ring is the splash zone |
| F | Combat knife, wooden bat, metal tube (1 m), machete: the one used last, then the next one. The wheel reaches them too |
| Right mouse with one of these | Bat and tube: swing from below. Knife and machete: cut from the side |
| H | What G throws: grenade, Molotov cocktail or incendiary grenade. Each has its own cooldown. G throws it with any weapon in the hand |
| Q | Flashlight on or off, with any weapon except the bat and the tube: they need both hands, so it is put away and comes back with the next weapon. It shines where the barrel points: up in a sprint, when the rifle is raised. With a knife or machete it is in the left hand and shines to the mouse |
| C, or click the role | Next role: Assault, Heavy, Scout |
| Enter | Reset the level (for everyone in co-op); with rules, players go back to their spawns |
| F2 | Level editor / playtest |

## Weapons

Every shot throws out a cartridge case, and a reload drops the used magazine. Both lie where they fell for 3 s.

Bullets drill holes into hills, and the ground above stays up. In the view from above, with the mouse on a steep hillside or on such a hole, the gun shoots level, so the
hole goes straight in; crouch to drill lower. A grenade makes the ground cave in.

Explosions send a wave of light over the ground, trees and walls around them that fades behind its front.

Each shot throws the weapon and the camera back, only for the eye: the aim stays where it is.

These are the defaults; the configurator changes them.

| | Damage | Fire rate | Range | Accuracy | Magazine | Reload |
|---|---|---|---|---|---|---|
| Assault rifle | 10 | 1000 rpm | 60 m | 60% (4° spread) | 30 | 1 s |
| Pistol | 20 | 200 rpm | 40 m | 100% | 8 | 1 s |
| PKM machine gun | 18 | 650 rpm | 90 m | 50%, on its bipod 95% | 100 | 4 s |
| AK-74M | 13 | 650 rpm | 65 m | 65% | 30 | 1.4 s |
| AR-15 | 20 | 400 rpm | 80 m | 92% | 30 | 1.3 s |
| AUG A4 | 11 | 720 rpm | 70 m | 80% | 30 | 1.6 s |
| SPAS-12 shotgun | 9 pellets of 14 | 80 rpm | 28 m | 70% (3° spread) | 8 shells | 0.5 s for each shell |
| Grenade | 400 up to 1 m from the middle, 200 up to 2 m, 100 up to 3 m | every 40 s | thrown 18 m, crater 2.6 m | – | – | – |

The PKM stands on its bipod when its owner lies down (X). Lying still, it is accurate and kicks half as much. In a sprint and on the back the legs are folded. The flash suppressor of the AUG leaves a fifth of the flash at the muzzle.

Grenades, Molotov cocktails and incendiary grenades smash through glass and fly on, so they land behind a window. The line for aiming goes through it too. Only glass of a model that is set to never break stops them.

A Molotov cocktail breaks where it hits, and its burning petrol splashes: over floors in the direction of the throw, up and down walls to their foot, over edges, and off ceilings in drops. If it only grazes something or is too slow (3 m/s), it bounces off, rolls, and catches fire where it comes to lie. An incendiary grenade bounces and rolls until its fuse has burned down (2 s); its fire is smaller and hotter. Both fires hurt objects and characters, also the one who threw them, and burn wood. Water puts them out, and so does an explosion. If what burns breaks, the flames on it fall down.

The SPAS-12 (9) is a pump-action shotgun: the pump throws out the case after each shot. Its shells are loaded one by one, and a click shoots with those that are in already. Aiming down the sights brings the pellets a third closer together.

The bow (8) is a modern compound bow. The longer the string is drawn (up to 0.7 s), the faster the arrow and the more damage it does. Arrows fly in an arc; while the string is drawn, a line shows the flight. Standard arrows (12) do 100 HP and stick in what they hit for 20 s. Explosive arrows (4) do 300 HP in the middle of an explosion that reaches 2.5 m, which a red ring shows.

The flamethrower (3) burns as long as the left mouse button is held: 150 HP per second, 9 m far, fuel for 6 s, reload 2.5 s. What it hits burns on for 3 s (20 HP per second). It burns away leaves, trunks and
wooden walls, but not stone, metal or the ground, and it doesn't work in water. Players take no damage from it, as from other weapons. The longer it burns, the more its upper pipe glows orange.

## Enemies

Men with yellow and black tape around them. They stand guard or patrol, notice players in front of them (later if the player is far away, crouches or lies), hear shots and explosions, and call others nearby.
In a fight they keep a distance that suits their weapon, step aside, crouch, reload, and go to look where they saw someone last. They find their way around walls and houses, but don't open doors. Bullets,
arrows, blows, explosions, flames and falls hurt them; hits on the head count double. Their shots break things as those of players do, with smaller holes. They don't hurt each other with bullets, and don't throw grenades.
A level with enemies is completed when all targets and all enemies are gone. The editor places them (*Enemy*, up to 40 in a level): weapon, direction, and how far they patrol.

## Falling bodies

Who is thrown by an explosion, falls more than 4 m, or has no health left falls by the laws of physics: the body tumbles, hits walls and steps, slides and comes to rest, never twice the same way. The living then get up; into deep water
they fall without tumbling. The dead let go of their weapon. Defeated enemies lie there for 60 s, and explosions, bullets, arrows and blows move them all that time. They float in water.

## Configurator

*Menu → Configurator* in the level editor, or `http://localhost:5173/?config`. It sets:

- **Weapons**: for the *Combat knife*, *Wooden bat*, *Metal tube* and *Machete* the damage of both swings, reach, time of a swing and size of holes; for the *Molotov cocktail* and the *Incendiary grenade* splash zone, damage range, duration, damage to objects and to characters, burning wood, throwing range, cooldown, bounce, from which speed the bottle breaks or how long the fuse is, and the look of the fire (gradient, brightness, size, density, light, smoke, sparks); for the shotgun also the number of pellets, and the time to load one shell; for the bow damage, time to draw, arrow speed, drop, accuracy, holes, number of arrows, how long they stay, its colour, and damage, reach, blast radius and fuse of the explosive ones; for the guns damage, fire rate, range, accuracy, recoil strength (0–100%), magazine and reload time, for the PKM also its accuracy on the bipod; for grenades damage and reach of each of the three ranges, blast radius (the crater), throwing range and cooldown. *Flamethrower*: the flame's gradient (four colours from the nozzle to the tip, and where the two in the middle are, with a preview), its brightness, length, width, density, speed, light, smoke and sparks, how fast the pipe heats up and cools down, damage, burning on, fuel and reload. *Aiming down the sights*: zoom (30%), accuracy (80%), and accuracy while crouching or lying (100%).
- **Inventory**: length, throwing range and number of the *Rope* (0 = nobody has any); brightness, range, beam width and colour of the flashlight, and *Grass shadows*: how much of the grass in its beam casts a shadow.
  At 0 none does, for weak computers. In co-op this one stays everybody's own.
- **Objects**: health. An object explodes when it is gone. Walls, doors, rocks and drawn walls break bit by bit; theirs is per m³. So do bridges, with rocks that stick out over the ground: more health, smaller holes.
- **Characters**: name, health, armor, walking and running speed of the three roles, and how fast their sprint is, how long it lasts and how long it takes to reload. *Idle countdown*: after standing still this long (5 s) a character looks around, takes aim and
  checks the magazine, over and over, until the player moves, shoots, reloads or switches weapons. Moving the mouse doesn't count. *Climbing*: with Space, or never; *Speed, climbing over* and *climbing up*, 25–300% (Heavy is slower, Scout faster). *Slower uphill*: how much speed a slope of 45° takes, 0–90% (50%); gentler ones take less, steeper ones more, and downhill none. *Jump height*: how high Space jumps, 0–10 m (1.55 m); 0 turns it off, except out of holes shot into the ground. From 3 m on, landing hurts unless *Falls hurt from* is raised too. *Jump into water from*: how close water has to be, 3 m; 0 turns it off. *Camera sway*: how much the camera moves with the steps, 0–100%, for walking (50%), running (55%) and sprinting (65%). Armor is only shown for now.
- **Enemies**: their health (100 HP), walking speed (1.6 m/s) and running speed (4.5 m/s), how much a hit on the head counts (×2), how far they see (25 m) and hear shots (30 m), how soon they notice someone (0.6 s), accuracy (60%), damage of their shots (50% of a player's), holes from them (60%), and after how long a defeated one comes back (0: never).
- **Damage to players**: *Falling*: from which height it hurts (3 m), how much there (15 HP) and for each further metre (12 HP); water at least 1 m deep softens it completely. *Fire*: damage in the fires of a level (20 HP a second), how long he burns on after
  leaving one (3 s) and how much that hurts (8 HP a second); water puts him out. Without health he falls down, and is back at the spawn after 3 s.
- **Effects → Falling bodies**: from which height characters lose their footing (4 m, 0: never), how long defeated enemies lie there (60 s, 0: until the level is reset), and how hard explosions, shots and blows throw the dead (100%).
- **Effects**: the wave of light of explosions: brightness, colour, reach, speed, duration, edge softness and afterglow. Brightness 0 turns it off.
  *Shockwave push*: explosions within 10 m push characters away as the wave reaches them, up to 1.2 m, and throw the upper body back. Strength, reach and body
  reaction can be set. Closer than 3 m an explosion knocks characters down: they are thrown some 5 m, lie there for 0.7 s and get up. All three can be set; at a distance of 0 nobody is knocked down. *Plants and explosions*: grass and trees bend away as the wave reaches them, swing back and calm down, and leaves are shaken off: strength (0 turns it off), reach (14 m), how long they swing (2.2 s) and
  how many leaves fall.
- **Picture**: *Picture quality*: *Low*, *Medium*, *High*, *Ultra* (for strong graphics cards; Auto never picks it) or *Auto*, also with the button at the top right of the game. Lower means rougher shadows and
  edges, coarser mist and mirror images, and on Low 75% of the sharpness. Auto aims at *Frames per second* (90): if there are fewer it goes down within a second or two, and
  after 15 s with time to spare it tries to go up again. It never gets less sharp than *Lowest sharpness* (60%).
  *Motion blur*: what rushes past while one moves or looks around is smeared a little; one's own character and the crosshair stay sharp, and shots and explosions blur nothing. *Strength* (30%; 100% is as in a movie) and *Longest trail* (3% of the height of the picture).
  *Film look*: softens the hard edges of voxels (40%) and adds moving grain (30%), of a size to choose, so the picture looks more like a movie. The editor shows the picture without these two. In co-op all these settings stay everybody's own.
- **Sound**: the volume of all sounds, and how loud footsteps are compared with the others. The button at the top right of the game turns the sound off. In co-op these settings stay everybody's own.

The settings are the same for all levels and are saved in the browser, not in the level. *Export* and *Import* take them to another one. In
co-op everyone gets those of the player who brought the level or came first, until they open the editor.

## Level editor

Press **F2** in the game (or open `http://localhost:5173/?edit`). F2 again plays the
level, and once more returns to the editor with the level undamaged.

| Input | Action |
|---|---|
| Bar at the bottom or 1–9, 0 | Pick an object; click to place it, Esc to stop. The wheel scrolls the bar, *Objects* and *Effects* filter it |
| Click a title in a side panel | Fold or unfold that group |
| G / L, then drag on the ground | Select ground with a rectangle / lasso |
| Drag selected ground up or down | Raise or dig it (its white handle moves it sideways) |
| B / N / M / V, then hold the mouse on the ground | Sculpt: raise / lower / smooth / flat |
| H, then drag into a hillside | Bore a hole or tunnel |
| C, then drag from one hill to another | Bridge |
| O, then drag away from the edge of a hill | Protruding rock |
| Z / Y, then drag on the ground | Trigger zone: rectangle / lasso |
| Drag the orange dot of a zone or target to an object | Make a rule: what it starts |
| Click a hole, Shift+click for more, then Del | Select and remove holes |
| Click, Shift+click, drag a box | Select |
| Drag | Move (hold Alt to ignore the grid) |
| Handles on a selected wall | Resize; the blue one changes the height |
| R / Ctrl+D / Del | Rotate 90° / duplicate / delete |
| Ctrl+Alt+C / Ctrl+Alt+V | Copy the properties of the selected object / apply them to all that are selected |
| Arrows | Move the selection one grid step (*Grid lines* at the top draws the grid on the ground) |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Right-drag, middle-drag or WASD, wheel | Orbit, pan, zoom |
| T / F | Top view / focus on the selection |
| K | Place a soft box (light) |
| J | Place a lantern (light) |
| I | Place a fire |
| U | Place a water block |
| X | Open tunnels: look into them and put objects inside |
| P | Play from the mouse position |

**Copying settings.** *Copy properties* remembers the settings of the selected object. Select one or more others and press
*Apply properties*. It works between things of the same kind: walls, trees, houses, vehicles, lights, fires, water blocks,
zones, ground areas, bridges, and drawn paths, roads, walls, poles, grass and rocks. Each keeps its place, direction and outline; walls and water
blocks also keep their width and depth. Between walls, targets and ground areas the texture alone can be copied.

**Ground.** Each raised or dug area stays editable: click it to select it again. Overlapping
areas add up. A lasso area is soft: it rises or falls gradually from its edge to its
middle. *Softness* sets how gradually (0 = a cliff; rectangles start there), and *Smoothing*
how much detail a lasso outline keeps. Players walk up steps of the ground and painted rocks
of 55 cm or less, and of 25 cm for walls and targets. With Space they climb over higher ones or onto them, up to about 2 m.

**Sculpting.** The brush is a sphere with two settings: *Size* (its width, 1–20 m) and *Softness*
(100 = fades from the middle, 0 = full strength up to the edge). A click changes one layer of
voxels; holding the mouse keeps going. Smooth evens out bumps and cliffs, including those
of ground areas, and rounds off the edges of tunnels. Flat brings the ground back to the base level (0), hills down and pits up, and never beyond it, either with a soft sphere or with a flat circle,
which presses like a plate and leaves a level terrace where you let go;
with softness it leaves a slope at the edge of the stroke. Sculpting is a separate layer on top of the areas: it stays where it is when an
area is moved, and *Remove all sculpting* clears it.

**Holes.** Press on a hillside and drag into it: the hole follows the mouse, also inside the hill,
and drag out the other side for a tunnel. Its floor starts level with the ground in front.
*Size* is its width (3–12 m) and *Slope* how steeply it goes up or down while you drag. On flat
ground, set the slope below 0. While the tool is selected, all holes show through the ground
and a click selects one even inside a hill; without the tool, click its opening.
Ground that holes cut off completely disappears. *Edge softness* widens a hole like a trumpet where it comes out of the hill;
it can also be changed later, for the selected holes.

**Heights.** The ground goes from 10 m below to 36 m above the baseline (a single raised area up to 30 m), walls up to 24 m, water up to 24 m, zones up to 60 m; lights hang up to 45 m
above the ground. In play, a hill or wall that hides the player opens around them, as tunnels and bridges do (`updateCut` in `src/main.ts`). The limits are `GROUND_MAX` in `src/sculpt.ts` and `LIMITS` in `src/leveldata.ts`.

**Bridges and rocks.** A bridge joins the two points it is dragged between, at their heights. A rock sticks out from where the drag
starts and gets thinner towards its tip. *Width*, *Thickness*, *Arch* (bridges; above 0 the middle rises, below 0 it hangs down) or *Slope* (rocks), *Softness* (how much the ends widen
into the hill) and *Roughness* apply to the next one, and to those selected: click one to select it, Del removes it. *New shape* rolls the
unevenness again. The *Smooth* tool works on them too. Players can walk over and under them, water runs through below, and shots
break them: what is cut off falls. The other sculpting tools change the ground below, not the bridge.

Selected, one shows arrows at both ends that move them along X (red), Y (green) and Z (blue); the ball between them moves an end over the
ground. If it touches no ground any more it would fall: its outline turns red and stays, so an end can be moved back.

**Paths.** Hold the mouse and draw: the line becomes a smooth curve. *Width*, *Depth* (below 0 it is dug in, above 0 raised), *Edge
softness* and a texture. Drag a dot to move a point, a small dot to add one, and Shift+click a dot to remove it. Across, a path is level; along
the way it follows the ground without its bumps. It runs on the ground below a bridge, or over the bridge once that is baked.

Bridges and rocks can have a *Texture* of their own (see *Textures* below, without *Displacement*); the ground under them keeps its colours. Baking turns it into
a painted area, which also colours the ground below.

**Baking.** *Bake into the ground* makes selected paths, bridges or rocks part of the sculpted ground. The opening under a bridge stays. *Raise*,
*Lower*, *Smooth* and *Flat* then shape its top and *Hole* cuts through it, but the brushes don't reach what is under it. Only Undo turns it back.

**Bushes.** The *Bushes* filter of the bottom bar has *Silvergrass* (a fountain of long blades), an *Evergreen bush* (a low dome of shoots with needles) and an *Umbrella bush* (many stems from one foot under a wide crown). They have the same settings as trees, in their own words, count as trees in a level, and sway, lose leaves, break and fall like them. Players walk through silvergrass; of the other two only the trunk in the middle stops them.

**Trees.** The *Trees* filter of the bottom bar has an oak, a pine, a birch, a sakura and a palm. Each has its own height, crown width, trunk, bare trunk, *Branches* (how many), *Cascades* (how often they fork again), *Branch direction* (hanging to upright), leaves (0 is a dead tree), bend, sway in the wind,
direction, voxel size and colours, and *New shape* grows another one with the same settings. Several selected trees can be set at once. A level holds up to 150.
Only the trunk stops players. Leaves and branches break bit by bit. A trunk takes several hits in one place (10 rifle bullets if it is 40 cm thick, or one grenade); then it breaks there, and the
tree falls the way the wind blows (away from the shot if there is no wind) and shatters where it touches the ground, a wall or an object. The stump stays. How much a trunk takes (*Trunk strength*), how tough the rest is, and how strongly all of them react to the wind, is set in the configurator (*Objects*, *Trees*).
Leaves between the camera and the player open up.
*Falling leaves* lets leaves come off a tree, with their *Leaf size* (3 to 40 cm) and *Frequency* (per second). They sail with the wind, lie on the ground, walls and water for 8 s, and stop when the tree is shot bare.
A new sakura has them on (`src/leaves.ts`; at most 4,000 at a time, so with very many trees each one loses fewer).

**Fallen and bare trees.** Every tree has two switches: *Tree* (*Standing* or *Fallen*) and *With leaves*. A fallen tree lies with its roots torn out and its crown pressed to the ground, along the slope it lies on. *Direction* or **R** turns it. Shots and blasts break it bit by bit. Fallen and bare trees don't lose leaves by themselves.

**Houses.** The *Houses* filter has a bungalow, a Spanish house, a homestead and a prefab house. The panel sets width, depth (5 to 20 m) and height of the rooms (2.6 to 6 m), 1 to 8 *Rooms*,
how much damage a wall takes before it breaks, voxel size and three colours; *New layout* divides the rooms differently. Handles on a selected house change its size, too.
Players walk in through the front door. Every room has only what tells it apart: a sofa, a bed, a stove, a bath. On uneven ground a house stands on a base with steps. The roof opens
around players who are inside. Houses break bit by bit, and what has nothing under it falls. The roof comes down when two outer walls next to each other are cut through along 90% of their length, at whatever height (`CUT` in `src/placed.ts`; a doorway doesn't count); what is left of these walls above the cuts falls too. Up to ten big pieces of the roof drop into the rooms and stay there as a part of the house: one can stand on them, hide behind them and shoot them to bits (`src/rubble.ts`, sizes in `RUBBLE`). A level holds up to 24.

**Abandoned houses.** *Abandoned* makes a house partly broken: holes in roof and walls with rubble under them, smashed or boarded-up windows, damaged furniture, peeling paint, moss and ivy. *Broken* (10 to 100%) sets how much. Each layout breaks in other places. The door always stays free.

**Vehicles.** The *Vehicles* filter has a sedan, a limousine, a coupe, a pickup, an SUV, a motorcycle and a tractor, with colours for paint, seats and trim, and the damage they take.
Shots dent a vehicle. When it has taken too much, it explodes or, with *Burns out*, only becomes a wreck. Nobody can drive them. A level holds up to 60.

**Abandoned vehicles.** *Abandoned* gives a vehicle flat tyres, rust, dirt, moss and broken windows; cars can also lack a wheel, doors or the bonnet. *Broken* sets how much, and *Other damage* picks other parts.

**Models of your own.** *New model* in the *Models* filter (or *Model editor* in the menu) opens the model editor. A model is a list of simple shapes: box, sphere, cylinder, cone, capsule, ring and wedge (1–7).
Each one does something with those above it in the list: *Join*, *Cut* out of them, keep only the *Overlap*, or *Paint* them; *Softness* melts it into them. It has a size, a *Rounding*, a *Hollow* with a wall thickness, a colour,
two mirrors and rows along X, Y and Z. *Move* (E), *Turn* (R) and *Size* (T) work with handles or numbers, *Snap* keeps to the voxels (Alt does the opposite), *Pivot* sets what stays in place, and *Align* lines several parts up with the one selected last.
*In a circle* repeats a part around its place, with a radius, an arc and an axis.
*Extrude* (8), *Lathe* (9) and *Sweep* (0) are drawn: click points, then click the first one again or press Enter. Extrude makes an outline thick, Lathe spins half a profile around the middle, and Sweep runs a round or square pipe along a line, which can change direction on the way when the view is changed to *Front*, *Side* or *Top*. Later the orange dots of the selected part move its points, a small dot adds one and Shift+click removes one; *Smooth* makes curves.
A part can be *Plain*, *Glass* (see-through, connected glass breaks all at once) or *Glows*, with a brightness and, with *Lights up*, a real light that goes out when the glowing voxels are shot away.
*Brush* (B) adds, removes or recolours single voxels on top of the shapes, 1 to 24 voxels wide, also mirrored; Ctrl switches between adding and removing, Alt+click takes a colour. Up to 30,000 voxels can be changed by hand. They stay in place when shapes change, and are converted when the voxel size does.
*Bend and bumps* bends, twists and tapers a part along one of its axes, and *Bumps* makes its surface uneven, for rocks and the like. The orange dots of a drawn part show it before it is bent.
*Movement* makes parts move by themselves: they *spin*, *swing* there and back or *slide*, around or along an axis that a blue line shows, with a time, a rest at the ends and a different start. Parts with the same movement stay together, and one movement can carry another. A model has up to 8. In the game such parts carry players who stand on them and push those in their way; *Play* (P) shows them in the editor. *Cut*, *Overlap* and *Paint* only act on parts with the same movement.
*Health* gives a part, and each of its copies, health of its own: when that is used up, only this part falls off or explodes.
*From file* adds a `.vox` file from MagicaVoxel to the model, and *Import* opens one as a new model. Each object becomes a part with its name and colours; glass and glowing materials stay what they are. *One voxel for each* fits its size to the voxels of the model. Very large files with many colours have to be split.
Parts can be switched off or dragged to another place in the list. The figure shows how large it all is.
Under *Model* are the voxel size (2 to 16.7 cm), what happens when it is shot (it breaks bit by bit, falls apart, explodes or never breaks), its strength or health, and whether players go through it. The line at the bottom counts the voxels and warns of too many, and of some that hang in the air.
*Place in level* takes it to the level, where it can be turned and lifted, stands on the floor of a house, and falls when what it was put on breaks. Editing a model changes all of its copies in the level.
Models are saved in the browser (up to 60) and travel along with a level in its file and in co-op; *Export* and *Import* handle one as a file. A level holds up to 200.

**Scatter brush.** *Rocks* and *Grass* are painted, with a brush size, density, size, variation and two colours; Shift or *Erase* takes them away. Grass has 2 to 80 tufts per m² and a *Thickness* of its blades. Each patch has a *Kind*: *Meadow*, or one that grows in clumps: *Bluestem* (tall stalks that fork into dark spikes), *Reed grass* (golden plumes over green blades) or *Feather grass* (fine pale hair that the wind combs to one side), each with a third colour for its heads. Another kind starts with its own height, density, thickness and colours. Every kind comes in each *Look*: *Straight blades*, *Jointed blades*, which bend over by their own weight, or *Cubes*, small stacks of them with a *Cube size*. A selected patch has a line around it with orange dots on it: drag one to move the edge, a small one adds a dot, Shift+click removes one. Painting on and erasing change the edge too, and erasing can leave holes or several pieces. While painting, *Move dots* shows the dots.
Painting on adds to the selected patch, *New patch* starts one with settings of its own. Players hide behind rocks and can shoot them to pieces;
grass is only for the eye. It bends and sways in the wind of the weather (without weather, in a light breeze), and characters push it aside; it swings back
behind them. Under *Movement* each patch sets *Wind* (how much it moves in it), *Wind map* (hot and cold spots, as on a map of temperatures, wander over the grass, and in each the wind blows another way and is stronger or weaker; 0 turns it off), *Spot size* and *Spot speed*, *Bending* (how far characters push it), *Reach* (from how far away),
*Wiggling* (how long it swings afterwards) and *Wiggle speed*. While grass is being set up, the mouse goes through it like a character. *Walls* are drawn like paths. The bar at the bottom shows three designs, and the pencil on each opens its settings:
pattern, height, thickness, colours, wear. A change shows on all walls of that design. Limits: 800 rocks, 80,000 tufts, 1500 m of wall.
*Road* and *Wire poles* are drawn like paths as well, and changed by their dots. A road has 1 to 6 traffic lanes of 2 to 5 m, a depth (how thick the tarmac is), and pavements if wanted, plain with thin lines across them (every 3 m, or none). *Voxels*: 12.5, 8.3, 6.3 or 4.2 cm, for all roads of the level together. It evens the ground out, and roads that cross each other join.
Grenades tear holes into it. Poles have a distance (3 to 40 m), height, thickness, up to 4 wires and optional lamps with a brightness, reach and colour. A pole that has taken enough damage falls over, and its lamp and wires go with it. If only its top is shot away, what hung there comes off too: a wire swings down from the other pole and falls (`src/wires.ts`), and a lamp goes out.
In play the lamps go on one after another at dusk and off again at dawn (`LAMPS_ON`, `LAMPS_OFF` in `src/day.ts`). They always burn in the editor, and where *Day length* is 0.

**Ladders.** There are two under *Objects*. *Ladder* stands upright and snaps to the line where a wall, a house or a cliff meets the ground: an orange line shows it, and the ladder takes its direction and height. Drag it to move it along. *Leaning ladder* has a square at its top and one at its foot; drag either, and the other end stays where it is. Its top snaps to edges. Alt keeps both from snapping. The panel has height, width, direction, metal or wood, and colour. Bullets go through ladders, explosions break them, and one falls when what holds it is gone. The checks know that ladders lead up (`src/ladders.ts`, `src/editor/walls.ts`).

**Ropes.** *Rope*, also under *Objects*, hangs from a high place. Point at a roof, a wall, a bridge or a cliff: it goes over the nearest edge (an orange line shows it), is tied to a stake behind it, and reaches the ground. From trees, and with Alt, it hangs straight down from where one points. The square at its top hangs it somewhere else, the one at its end makes it longer or shorter, up to 40 m. Bullets go through it; explosions break it, and it falls when what it is tied to is gone. In a level it is a ladder whose `look` is `rope`.

**Out of reach.** The brush of that name, next to *Grass*, paints zones that players can't enter: not on foot, by jumping, climbing or swimming, and not when an explosion throws them. A zone counts at every height, also in a tunnel below it. In the editor it is pink; in the game nobody sees it, and bullets and grenades go through. It is painted, erased and changed by its dots like grass; without a tool, a click selects it. The checks don't complain about places that only such a zone keeps players from, but they do when a spawn is in one or a spawn or trigger zone is cut off (`src/keepout.ts`).

**Erase.** Rubs out grass, rocks, walls, roads, poles, out of reach zones or everything, with a size of its own. A wall that is erased in the middle becomes two separate walls, drawn ones and those from the bottom bar. Doors stay.

**Objects in tunnels.** *Open tunnels* (X) shows the level with the ground above the tunnels cut
away; objects placed or dragged there stand on the tunnel floor. Objects on the ground that is cut
away are hidden meanwhile. If its hole is deleted, an object stands on top of the ground again.

**Outer walls.** The level starts flat and without walls. *Outer walls* in the Level panel puts walls around the arena;
without them the floor goes on, but players still stay inside the orange line. *Levels* has the arena
with walls (`src/levels/demo.json`).

**Player camera.** *View* in the Player camera panel sets whether play starts with the camera *Above* or *Behind* the character; V switches in play. From behind (`src/follow.ts`, sizes in `FOLLOW`) it is the same in all levels: 4 m back over the right shoulder, closer where
walls or ground are in the way. For the view from above the panel also sets the *Horizontal angle* (−180 to 180°: at 0 one looks straight at the walls, at 45 at their corners), *Vertical angle* (20–85°: low is towards the horizon, high from above),
*Field of view* (20–70°) and *Distance* (8–40 m) of the camera in play. WASD goes with the picture. The editor shows its view for a moment while they are being set. They are saved with the level.

**Glowing walls.** The panel of a wall can hide its *Orange strip*. It also has *Glow*: lit windows, or the whole wall, with a colour, a
brightness and a window size. They light what is in front of them, less as the glowing parts are shot
away. This light casts no shadows and goes through other walls; the 48 nearest lights without shadows are drawn.

**Ground material.** With nothing selected, *Material* in the Level group sets what all of the ground is made of: soil, sand, rocks, Mars soil,
Moon soil, swamp, or the metal floor. Each is a texture (see below) plus *Dunes*, *Stones*, *Craters* and *Pools*, which shape the ground for
real: players walk over them, hide behind big stones and shoot them away. All of it can be changed. With a *Stone depth* the stones are buried that far below the baseline instead, seen only where someone digs; soil has them 50 cm deep. *Fill pools with water* turns on murky water.
Soil has grass on top: *Grass depth* (30 cm; also the lowest it goes under the baseline), *Grass up to* (1.5 m) and *Grass fade*, over which it thins out towards that height. Dig, and the soil shows. Other materials can have it too; it has two colours.
Ground areas, sculpting and holes work on top of it. From 1.5 m below the baseline (`ROCK_DEPTH` in `src/terrain.ts`) all ground is rock, whatever the
material: the floor and sides of pits, and tunnels. Only an area with a texture of its own keeps it. In play, nothing from there down can be shot
away, which also saves weak computers work. In the editor the ground can still be dug as deep as before, with pits and tunnels.

**Trigger zones and rules.** A zone (Z, or Y for the lasso) is a box that players don't see. Everything in the box counts, also a tunnel that
runs through it. The *Rules* panel says what happens in play. Each rule has *When* (a player enters or leaves, all players are inside, a target
is destroyed, the level starts, time has passed, a signal arrives), *If* (conditions that must all be true: players in a zone, targets destroyed,
an object is gone, a switch, a counter) and *Do*, actions one after the other: turn lights, fires and water blocks on or off, blow up or remove
walls and targets, show a message, change the weather or the light, move the players to a spawn, wait, set switches and counters, send a signal
to other rules, finish the level. It runs once or every time, with a *Pause* in between.

Dragging the orange dot of a selected zone or target to an object makes a rule, or adds an action to it. Arrows show what starts what; click one to open its rule. The
⌖ button picks an object in the level. *At start: Off* lets a light, fire or water block wait for a rule. With nothing selected all rules are
listed, else those of the selected object. For models that move see *Moving models* below. In a playtest the zones are shown, light up when they start something, and a list tells which
rules ran and how switches and counters stand; Z hides that.

**Doors.** The *Door* in the bottom bar is a wall that slides: down into the ground, up, or to a side, shown by a blue outline. *Slides* in its
panel sets that, and makes a door of any other wall too. *Takes* is how long it needs, and *At start: Open* lets it begin open. Rules open and close
doors, and can start when one has opened or closed, or ask whether it is; dragging the orange dot of a zone to a door makes it open. A door waits for players in its
way and carries those on top of it. *Shots: Do nothing* keeps bullets, grenades and explosions from breaking a door or wall; new doors have it on. Checks count doors
as open, and tell about a door that nothing opens.

**Moving models.** Rules also control the movements of models, such as a lift or a gate. *It moves: By a rule* in the panel of a placed model lets it wait where it was
built. The action *Move a model* takes it to its other end, back to its start, to whichever of these it isn't at, or once there and back; it can also keep it moving or
stop it anywhere. It turns round in the middle of its way too, without a jump. If a model has several movements, choose one by its name or all of them. For a spinning
part the other end is half a turn. *A model has arrived* starts a rule when it stands at an end after such an action, and the condition *A moving model* asks for that.
Dragging the orange dot of a zone or target to a moving model makes such a rule, and lets the model wait for it. Checks tell about models that wait for nothing.

**Playing a level online.** *Play co-op* at the top sends the level to the co-op server and starts it for everyone who is online, instead of what
they play. Who joins later gets it too, as it is by then, with all damage and what the rules did. F2 takes you back to the editor while the others go on.
The server forgets the level a minute after the last player has left; then it is the usual arena again.

**Water.** With nothing selected, the Level panel can turn on water. It fills everything in the arena
that is lower than its level, tunnels too. Wading slows players down. Water deeper than 1.1 m (`DEEP` in
`src/level.ts`) blocks them, or they swim and dive in it, as *Deep water* says. Things don't float in it.
Water is made of voxels. The level's water and every water block have their own *Water voxels* (size), *Waves*, *Foam* along the edges with
its *Foam width* and *Foam colour*, and *Sprinkles*, drops that jump up along the edges and in waterfalls, with their *Sprinkle height*.

**Weather.** With nothing selected, the Level panel offers clear and overcast weather, rain, snow, a sandstorm and a thunderstorm. The time of day under
*Light* decides what light there is, and the weather how much of it gets through, so any weather goes with any time. *Clear*
makes the sun brighter, shadows sharper and the air clearer (*Sunshine*, *Sun tint*); at night it only clears the air. The others keep part of the
sunlight away, as *Dims the sun* tells: the sun gets weaker, shadows softer and colours paler. At 0 the light stays as set, which is how levels from before
start. Changes draw in slowly, also those that a rule makes; there *Sunlight: stays as it is* leaves the light alone. All have
values that suit them, to tune with *Amount*, *Size*, speed, *Wind*, *Wind direction*, *Colour*, *In the air* (mist) and *Wet ground* or
*Cover*. *Lightning* (flashes per minute) works with every kind. One sees no bolts, only sudden light in the sky and on the ground; once a minute a very powerful one comes on top, longer, brighter and with its own thunder. Rain and snow stay out of tunnels and off what is
under a roof. Weather is only for the eye: lightning does no damage.

**Sky.** The sky box follows the light and the weather by itself: blue by day, warm around a low sun, dark with stars and a moon when the sun's colour
is blue, grey in rain and snow, brown in a sandstorm. You see it with the camera behind the character, in the editor when you tilt the view, and
mirrored in water. Its clouds are made of voxels. *Sky* in the Level panel sets how much they cover, their size, height, thickness, voxels, colour,
speed (100 is as fast as the wind) and how dark their shadows on the ground are; *New pattern* arranges them anew. Rain, snow and storms bring more and
darker clouds, overcast weather a closed cover, clear weather fewer. Without the sky box the *Background* colour is all around. Levels from before get a sky too.

**Fire.** Its panel sets width, height, intensity, light and colour, and the height and amount of *Smoke* and *Particles* (0 = none).
Fires light what is around them, sway in the wind and go out when water reaches them or a grenade explodes closer to the flames than its *Blast radius* (2.6 m). A rule can light them again. They don't hurt or spread.
They count as lanterns for shadows (the 4 nearest cast them). A level holds up to 16.

Water blocks have a *Mirror* setting of their own, like the lake. Glass of models and the windows of houses and vehicles mirror by themselves.

**Water block.** A cube of 1 m by default, which never runs dry. Water flows from it over the ground up to its *Flow reach*, and
starts anew wherever it runs down a step, so it can go on downhill. Down a slope or over an edge it runs as a stream about as wide as its
block, and spreads only where the ground gets level. It flows around walls and targets, and finds a new way
when they or the ground are shot away. It slows players down and carries them along; blocks deeper than 1.1 m lift them up.
*Flow reach* goes from -15 to 45 m. The higher, the farther it spreads and the wider its streams. In the editor a light outline shows every water block. Below 0 it only runs downhill and never
spreads, and the lower, the thinner the stream. A low block gives shallow water, but it still gets over bumps of up to about half a metre. 0 keeps it a still block, *Above ground* makes a waterfall. A level holds up to 16.

**Paint.** *Sculpt ground → Paint* colours the voxels of the ground with a sphere: hills, cliffs, tunnel walls and bridges, but not objects, grass blades or
water. Paint with a plain colour or a texture. *Size* is 0.5–20 m, *Softness* sets how far the paint fades into what was there, and *Strength* how much one stroke
covers. *Erase* or Shift brings the ground's own look back. Only the look changes, not the shape. Paint keeps its place when the ground is shaped afterwards, so shape first. It
is stored in voxels of 25 cm, about 2–4 m deep. A level can have 63 different paints.

**Textures.** Walls, targets and selected ground (rectangle or lasso) have a *Texture*: noise per voxel in 2 to 4 colours. Start from
a ready one, or set the colours, *Patch size*, *Grain* (how much single voxels differ), *Colour blur*, *Blend* (how much of what is
below shows through; not for the material of all the ground, which covers fully) and *Displacement*, which shapes the surface by whole voxels: up and down on the ground, into
the surface on objects. *New pattern* arranges the same anew. With several things selected it applies to all of them.
On the ground a texture fades out where the area does (*Softness*).

**Light.** With nothing selected, the Level panel sets the sun, the ambient light, how soft the sun's
shadows are, ambient occlusion (how dark corners get, and how far that reaches) and glow (how much
bright things shine into their surroundings). Occlusion and glow at 0 are off. The sun also has a
colour, direction and height, the ambient light a colour. *Picture* sets exposure, contrast,
saturation, vignette (dark edges) and the background colour, which distant things fade into.
*Glow size* sets how far the glow spreads. Below 30 the halo that haze and mist give lamps shrinks too, down to almost nothing at 0.
*Bounced light* lets lit surfaces throw light in their colour on what is around them. It is off (0) unless
turned on, as it costs speed, and moods don't change it. Only what is on the screen gives bounced light.
*Distance blur* (under *Picture*, off at 0) blurs what is further than the *Sharp area* from the player and from the
line to the crosshair. The editor shows it only while it is being set. Moods don't change it either.
*Fog* sets the mist over the ground (how thick, how high, how patchy, which colour; lights tint it) and
the haze, which makes the air shine around lights. Both are off at 0, and walls don't stop either.
*Time* sets all of this at once: Morning, Day (the default), Evening, Early dusk, Moonlit night, Dark night, and
the other moods Sunset, Night, Lanterns (*Overcast* is weather by now; levels that had it as light keep it). Each can be tuned: whatever is set under *Light*, *Fog* and *Picture*
belongs to the one that is chosen, and the level keeps it when another is chosen. Changed ones have a `*`, and
*Reset* brings back how they were. Rules that change the light use the tuned ones.
In play the time goes on by itself: a whole day and night last 30 real minutes (*Day length*, 0 to 120; at 0 time stands still). It begins at the
chosen *Time* and passes through the others, with their tuned light; the sun crosses the sky, then the moon. All players see the same, and a reset
brings back the first moment. A rule that changes the light sets the clock to that time, and it goes on from there. In the editor and the demo time stands still. A *soft box* (K) is a
glowing box that lights what its front faces: bigger ones give softer light and shadows, not more
light. Its panel sets height, size, brightness, reach, shadow softness, tilt, direction and colour. A level holds up to
32 lights; the 6 soft boxes nearest to the view cast shadows, the others shine through walls. Lights
can't be shot. In play, a light between the camera and the player turns see-through.

A *lantern* (J) is a small floating light that shines all round. It sways and flickers, as much as
its panel says. The 4 lanterns nearest to the view cast shadows.

**Voxel size.** With nothing selected, the Level panel sets the voxel size of the ground
(12.5–100 cm) and of the objects (4.2–25 cm). Smaller voxels cost more performance.

**Levels** (the button at the top, or L in the game) shows all your levels with a picture, to switch between them: *Play*, *Edit*, *Copy*, *Delete* (*Undo* brings the last one back), a click on
the name renames one, and *Import* adds several files at once. If the level in the editor has changes, it asks before it opens another one. *Play* from the editor is a
playtest; from the game everyone in co-op gets the level. **Save** (Ctrl+S) puts the level there as it is, and *Menu → Back to saved* brings that version back; a dot on the button tells that there are changes since.
The levels are kept in this browser only. Apart from that, a draft is kept in the browser after every edit; **Export** and **Import** in the *Menu* use
`.level.json` files. The Checks panel lists overlaps, blocked spawns, floor that can't be
reached, pits players can't leave and missing targets. Co-op is off while editing and playtesting. Without
*Play co-op* everyone plays the built-in level, `src/levels/default.json`; replace that file with an
exported level to change it.

## How it works

- **Levels**: `src/leveldata.ts` defines and validates the file format, `src/level.ts`
  builds a level from it, and `src/editor/` is the editor.
- **Rules**: `src/rules.ts` lists all triggers, conditions and actions with their settings; the file format, the cards and the titles come from that list.
  `RuleRunner` there runs them, `src/ruleplay.ts` does to the game what they say. `src/zones.ts` draws zones and tells who is in one.
- **Characters**: `src/body.ts` describes a man with round shapes, cuts him into 2.2 cm voxels once and hangs them on bones. `src/character.ts` moves the
  bones: how it steps follows from how the character really moves, so feet don't slip, and knees and elbows are worked out from where feet and hands have
  to be. Every player's computer does this by itself. The weapon turns at the shoulder so that its barrel lies on the line of fire, up, down and aside, and the
  upper body and head follow (`AIM` and `point`). While it can't, as in a reload, the line fades. In a sprint the right forearm is raised with the weapon upright in line with it, and the
  left arm swings (`CARRY` and `PUMP`); it comes down within a tenth of a second to shoot. Someone standing sways a little; `IDLE` and `CHECK` time the idle animations, which every computer
  plays by itself too. The camera sways with the steps (`SWAY` in `src/main.ts`). `RELOAD` and `BEAT` in `src/character.ts` set the way and the timing of the hand in a reload; how fast characters
  speed up and stop is in `MOVE` in `src/motor.ts`. Ctrl+W closes a tab. Only in full screen can the game take that shortcut over, in Chrome and Edge, at localhost or an https address;
  elsewhere the browser asks first.
- **Terrain**: `src/terrain.ts` adds up the areas of a level and its sculpted heights
  (`src/sculpt.ts`, stored every 25 cm whatever the voxel size) into a grid of column heights,
  used for the mesh, collisions, shots and particles. Fire and blasts dig craters down to the
  rock, 1.5 m below the baseline (`ROCK_DEPTH`), which doesn't break. A jump out of such a hole goes as high as its rim (`holeDepth`). Bullets cut
  gaps into the columns (`dig` with `drill`; `levelAim` in `src/main.ts` keeps them level). Columns above a blast sink instead, except within 3 m of a tunnel
  of the level or deep inside a hill, where it cuts out a pocket. After a hit only the 32-cell pieces of the mesh around it are built again, and only
  the ground around it is checked for parts that hang in the air. The ground under a target holds until it is destroyed.
- **Bridges and rocks**: `src/bridges.ts` gives the bottom and top of one at any place; the ground adds them before the holes are cut. The view
  opens where one would hide the player (`updateCut` in `src/main.ts`).
- **Paths and baking**: `src/curve.ts` turns drawn lines into Bézier curves, `src/paths.ts` forms the ground along them. `src/bake.ts` writes paths and
  bridges into the sculpting, with the gaps under bridges (`terrain.air`) and where the bumps of the material are left out (`terrain.calm`).
- **Scattered things**: a level stores the edges of patches (`src/outline.ts` makes them from brush strokes), curves and designs; `src/scatter.ts` makes the same rocks, grass and walls from them for
  every player, and `src/scenery.ts` draws and breaks them. Rocks share their meshes until they are hit.
- **Trees**: `src/growth.ts` grows the same voxel tree from the same settings for every player; equal trees share a mesh until they are hit. They sway in the shader. Bushes are kinds of trees (`BUSH_TYPES` in `src/tree.ts`); silvergrass has no trunk, so blades that lose the ground fall (`loosen` in `src/scenery.ts`). Those in front of the player open in a circle with a soft edge (`TREE_CUT` in `src/main.ts`, `treeCut` in `src/cutaway.ts`), and the mouse aims through it.
  `strike` of `TreePiece` in `src/scenery.ts` adds up the hits on a trunk and takes out the part that falls; `src/felling.ts` tips it over, only for the eye, in blocks that shatter one by one (`FALL`).
- **Houses, vehicles, roads and poles**: `src/houses.ts`, `src/vehicles.ts`, `src/roads.ts` and `src/poles.ts` build the same voxels from the same settings for every player (`src/model.ts` holds the shared
  tools); equal ones share a mesh until they are hit. `src/placed.ts` puts them on the ground and says how they break. `floorAt` in `src/level.ts` is the height to stand on: ground, road or floor.
- **Abandoned and fallen**: `src/ruin.ts` breaks and weathers finished house voxels and colours vehicles (`ruined` in `src/vehicles.ts`). `treeShape` in `src/growth.ts` lays the growing tree down; `lay` in `src/scenery.ts` finds the slope below it. All of it follows from the settings, so it is the same for every player.
- **Models of your own**: `src/craft.ts` works out for every voxel how far it is from the shapes, so every player gets the same model from the list of parts that the level carries (`models`, and `crafts` for where they stand). Drawn parts keep their points as fractions of their size. Voxels changed by hand come after the parts and are stored as runs of text (`dots`). Glass and glow are marks on a voxel (`src/model.ts`) with materials of their own (`src/craftmat.ts`).
  `src/warp.ts` bends a place back to where it was in the straight part. `src/moves.ts` tells where moving parts are at a moment of the clock that all players share (`clock` in the relay); `Drive` keeps what rules did to the movements of a model and when, and works out from that where they are. Hits carry their moment (`w`), and so do these actions, so that everybody makes the same hole in a moving part. `src/vox.ts` reads `.vox` files and keeps their voxels as text in the part.
  `src/editor/modeler.ts` is the model editor, `src/editor/library.ts` keeps the models in the browser; one in a level that differs from the one kept gets a name with “(2)”.
- **Level gallery**: `src/gallery.ts` is the page, `src/shelf.ts` keeps the levels in the browser's database (IndexedDB). A draft knows from its start which level of the gallery it is
  (`id` in `src/editor/editor.ts`), also through undo. The pictures are taken when one saves.
- **Demo**: `src/demo.ts` (moods, settings, loading page), `src/suburb.ts` (its level) and `vite.demo.mjs` (puts everything into one file). `src/warm.ts` plays through a small sample of the level first, so that
  the shaders are translated all at once in the background. Play begins only once frames come evenly.
- **Moving grass**: `src/grass.ts`. The shader bends all of it in the wind, whose direction and strength a drifting map changes from place to place (`src/windmap.ts`); tufts that characters push are springs, worked out only while they move.
  Every blade stands on the ground right below it; those over an edge or a hole that was shot are left out (`root` and `uproot` in `src/scenery.ts`).
  Grass casts shadows only in the beam of the flashlight nearest to the middle of the view, up to 13 m away, with flat blades instead of the real ones.
  The kinds in clumps are in `src/species.ts`, as lists of strands that each look makes of something else.
  The looks are in `src/tufts.ts`: each has its geometry, simpler forms of it for the distance, and the part of the shader that bends it. Grass of different looks is in separate meshes.
  The beam follows the ground under the mouse and leaves it only a little (`LIFT`, `aimTorch` in `src/main.ts`) for leaves or walls in front, so it doesn't jump at their edges; if the rifle stays up there, it follows all the way within half a second.
  `BEAM` in `src/character.ts` sets how quickly it follows. When the rifle is raised, lowered or on the back, `follow` turns the beam with the barrel.
- **Burning grass**: `src/wildfire.ts`. Where the flamethrower or burning liquid touches grass, it burns down in a circle (20 m across) with an uneven, soft edge. When it starts, the way of the fire through the grass is worked out from a seed, and every tuft gets the time when it burns; the shader in `src/grass.ts` does the rest. It doesn't get over gaps wider than 1.5 m, such as roads, and explosions put it out around them. Configurator: Effects → Burning grass.
- **Plants in explosions**: `src/jolt.ts`, worked out in the shaders of grass and trees from the place and age of up to 4 explosions, so it costs nothing without one.
- **Tunnels**: `src/caves.ts` turns the holes of a level into gaps in the ground columns. While a
  player is in one, `src/cutaway.ts` hides the ground between the camera and the player: a round window that grows from 2.4 m at the mouth
  to 6 m inside (`TUNNEL_CUT`). The inside of what is cut open is dark, so nothing behind it shows. A wall over a tunnel keeps the
  ground under it from breaking.
- **Light**: `src/light.ts` adds area lights and soft shadows to three.js's Lambert materials by
  replacing parts of its shaders (check it when updating three.js). `src/post.ts` draws occlusion, glow,
  mist and haze and grades the picture. The moods are `MOODS` in `src/leveldata.ts`.
  `src/day.ts` goes from one to the next as time passes: `KEYS` says which light there is at what hour, `SUN` and `MOON` where they stand. They move 4 times a second (`TICK`), as each move draws the sun's
  shadows anew. The relay tells when the level started (`at`), so everybody has the same hour.
- **Visible things first**: `src/depthfirst.ts` draws ground, houses, walls, trees and other massive things once without colour before the scene, so the graphics card
  works out light only for what one sees. No lamp is ever left out, and what is behind the camera still lights and casts shadows. The other half is in `src/cutaway.ts`: the shader
  that cuts holes for tunnels, roofs and trees keeps the card from skipping hidden pixels, so things only have it while something is cut open (`HOLES`). `Holes` makes these
  shaders in the background after a level starts. In a village at night this halves the work of the graphics card.
- **Blasts without a stop**: when something breaks, its voxels are gone at once, for bullets, players and everybody else. What is drawn follows: the meshes of walls and
  ground one frame later, those of houses, trees, cars and roads within `MESH_TIME` milliseconds per frame (`src/scenery.ts`), and a tree or pole starts to fall in the
  frames after that, one per frame. `Sheet` in `src/voxel.ts` collects the faces of all voxel things in arrays that are used again. `Level.rehearse` breaks one thing of
  each kind when a level starts and puts it back, so that the browser has made that code fast before the first grenade.
- **All processor cores**: the game itself and all drawing run on one core, as browsers want it. `src/pool.ts` starts helpers on the others, one for each thread of the processor but one
  (`src/worker.ts`). They build trees, houses, vehicles and poles before a level starts (`src/ahead.ts`: the demo, and *Play* in the level gallery), and simpler versions of them at any time. `src/jobs.ts` lists what
  they can do; nothing there may need the page. If a browser doesn't allow helpers, the same work is done on the first core. Levels that open in the editor or come from another player are built on the first core too.
- **Fewer and smaller shapes**: `src/voxel.ts` joins neighbouring sides with the same colour and shade, and all shapes share one list of corners. Its small functions are
  small on purpose: browsers were ten times slower with one long one. While one plays, `src/joined.ts` draws roads, fences and poles that are close together as one shape; a piece leaves it when it is hit.
  `src/hidden.ts` finds the sides in a house that nobody can see from outside, and `src/indoors.ts` leaves them out while the house is whole and more than 9 m away.
- **Only what is near**: `src/areas.ts` sorts the level into areas of 32 m. Those beyond the view are skipped, and after 20 s the graphics card lets go of them. The whole level still is in memory.
- **Moved by the graphics card**: debris (`src/debris.ts`) and leaves (`src/leaves.ts`), through `src/swarm.ts`. The processor only says when something changes its way. Falling trees are cut into blocks
  on another core (`src/chunks.ts`).
- **Mirror image on water**: things more than 14 m away are drawn in their simpler version there, and grass only up to 22 m (`MIRROR` in `src/scenery.ts`).
- **Simpler far away**: `src/detail.ts` draws trees, houses and vehicles with voxels twice, then four times as large once their own ones look smaller than
  `far` pixels (`src/quality.ts`, so it depends on the quality). Colours and shades of the large ones are the mean of the sides they stand for. `src/simpler.ts` makes them on
  other processor cores, before a level starts or while one plays; what was hit is drawn in full until its simpler versions show the damage too. One version fades into the other. Distant grass has blades with three sides, and
  where blades get too narrow to be told apart, more and more of them sink into the ground while the others get wider (`THIN` in `src/grass.ts`). The shader decides that for each blade
  by its distance, so nothing pops; the tufts of a mesh are mixed up, so what isn't needed is left out by drawing only the first ones.
  Jointed blades get 5, then 3, then 2 pieces. Cubes get twice, then four times as large, in fewer stacks; of each cube only the top and the two sides towards the eye are drawn.
  Only the picture gets simpler: bullets and players always meet the real voxels. The level editor does the same with its trees, houses and vehicles
  (`simplify` in `src/editor/editor.ts`); what is being moved or changed there is drawn in full until it has been left alone for a moment.
- **All lamps**: `src/lampmap.ts` divides the ground into 64 x 64 squares, each with a list of the lamps that reach it. A pixel only works out those of its square, so there is no limit
  to how many lamps a level shows, near or far. The nearest 6 soft boxes and 4 lanterns cast shadows, the others light what they reach without them. From ten times its size on, a lamp is
  worked out as a point. Its glow in the haze is drawn only over the part of the picture it reaches (`halos` in `src/post.ts`).
- **Still shadows**: `src/stillshadow.ts` keeps the shadow maps of what stands still, copies them and draws only what moves on top. It sees by itself
  what moved, changed or broke (matrix, geometry), so new objects need nothing for it; one whose own shader moves its shadow needs a
  `customDepthMaterial`. Trees move 30 times a second in it. `game.stillShadows.on = false` in the console draws all anew, to compare.
- **Distance blur**: `src/blur.ts` works on the picture after occlusion and mist, before glow and grading.
- **Motion blur**: `src/motion.ts` works out from the depth how far everything moved over the screen since the last frame, and smears it along that way, before glow and grading. Characters count as cylinders that move by themselves. Marks like the crosshair are drawn with `SHARP_MARK` and stay sharp. Other moving things, like grenades or parts of models, are only blurred by the camera.
- **Film look**: `src/film.ts` softens the finished picture and adds grain, as the last step. Both go by the height of the picture, so they look the same on every display.
- **Bounced light**: `src/bounce.ts` sends rays through the finished picture and averages them over many frames; the
  Lambert materials add the result in the next frame, more than natural on dark surfaces (`src/light.ts`).
- **Glowing walls**: `src/glow.ts` works out the windows per voxel, in the shader and again for the light they give.
- **Ground materials**: `src/ground.ts` gives every column of the ground a height and a colour. The presets are `GROUNDS`.
- **Foam and sprinkles**: `src/foam.ts`, for both kinds of water. `Banks` keeps how far it is to the edge of the level's water.
- **Mirror images on glass and water blocks**: `src/mirror.ts`. Each pixel follows its ray through the picture of the frame before; what isn't on the screen can't show up there. Rays that find nothing show the sky, drawn whole into one picture every third frame, or a dim blur where something is in the way. Panes are marked by an alpha of 0 in the colour of their corners (`src/voxel.ts`, `src/simpler.ts`).
- **Water**: `src/water.ts` follows each line of sight through columns of voxels and draws them over the finished scene, with the scene drawn once more as its
  mirror image. See-through things that don't write depth are drawn after it.
- **Weather**: `src/weather.ts` works out what the weather lets through of the light (`lightOf`), and moves the drops in the shader, in a block of air around the view. `src/skyline.ts` keeps the height of the
  topmost surface every 25 cm, for where they land and what gets covered.
- **Sky**: `src/sky.ts`, a box drawn where nothing else is. Its shader follows each line of sight through a pattern of cloud columns that repeats every 256
  voxels. `cloudShade` in `src/light.ts` works out the same noise for the shadows; keep both alike.
- **Smooth shooting**: a hit only redoes what it touched. Large pieces such as trees are remade in blocks of 16³ voxels (`patch` in `src/scenery.ts`), and
  the edge of the water and the skyline only around the hit. `src/main.ts` keeps one of each surface that fights need in the scene, so that no shader
  has to be prepared in the middle of one.
- **Fire**: `src/fire.ts`, cubes that the shader moves.
- **PKM, AK-74M, AR-15, AUG A4**: their models are in `src/arms.ts`, how they are held, reloaded and carried in the tables at the top of `src/character.ts` (`HOLD`, `SIGHTS`, `RELOAD`, `SLUNG`, `LAMP`, `PORT`), in the order of `GUNS` in `src/weapons.ts`. Their shots are the sound of the assault rifle, deeper or higher (`size`).
- **Knife, bat, tube, machete**: `src/melee.ts` has their models and swings. A swing is a list of stances (`stance`: right hand, direction, edge, upper body) at shares of its time; `src/character.ts` keeps both hands on the handle. At half of the time (`HIT`) `blow` in `src/main.ts` casts a fan of 7 rays and sends an ordinary impact (kind `b`) with the slot in `y`; the start of a swing is a `shot` message.
- **Through glass**: `pastGlass` in `src/level.ts` lets a ray go on behind glass and tells where that was; flight and aiming line both use it. Whoever threw it sends an impact of kind `p`, and `smash` takes the pane away for everyone.
- **Molotov cocktail, incendiary grenade**: `src/firebomb.ts`. In the hand they and the grenade are weapon slots with `throws` (`src/weapons.ts`); the arm is moved by `TOSS` in `src/character.ts`. A throw moves in steps of 1/60 s, with rays for what is in its way; `strike` finds which way a surface faces. The liquid is up to 170 drops, each of which flies, or runs along a surface (`move`), and burns where it stays. Chance comes from a seed in the impact (kind `m`), so all players see the same; damage is worked out by the one who threw it, twice a second, and sent as impacts of kind `f`. Each player's computer works out what the fire does to its own character (`suffer` in `src/main.ts`).
- **SPAS-12**: the model, its fore-end and a shell are in `src/spas.ts`; pellets in `shoot` in `src/main.ts` (one message for a shot, one impact for each pellet), loading in `Gun` in `src/weapons.ts`, pump and hands in `src/character.ts` (`RACK`).
- **Bow**: models in `src/bow.ts`, flight, sticking and explosions in `src/arrows.ts`, drawing and shooting in `shootBow` in `src/main.ts`, the hands in `pose` in `src/character.ts` (`ARCHER`). In co-op a shot carries the speed and kind of the arrow; the explosion comes from the one who shot it.
- **Flamethrower**: `src/flame.ts` moves the cubes of the flame and of the small fires it leaves; `flamePuff` in `src/main.ts` does the damage ten times a second. The model is `flamer` in `src/body.ts`. In co-op the state of a player says what the flame aims at (`j`), and every hit is an impact of kind `f`.
- **Flowing water**: `src/flow.ts`, a grid of 25 cm cells. Each step, a cell takes its height from its highest neighbour, a bit lower.
  `course()` finds the way down from every block, and only the cells along it take water until it spreads at the end.
  It is drawn as boxes that the shader moves.
- **Painted ground**: `src/coat.ts`. Blocks of 8³ voxels, each voxel a mixture of up to three paints, in one array that is also the texture the shader reads.
  Its noise is the one of `src/paint.ts`; keep them alike.
- **Textures**: `src/paint.ts`, the same noise in the shader (whole walls) and in code (everything else). Keep both alike.
- **Walls**: `src/wall.ts`. A wall is a plain box until it is hit; then only the damaged
  16×16×16 chunks become voxels (same size as the targets'). Parts cut off from the wall's
  foundation fall. The outer walls can't be destroyed.
- **Voxels**: each target is a small grid (by default voxel = 1/12 m ≈ 8.3 cm,
  ~3,200–5,500 voxels each) with its own mesh. Only visible faces are meshed, with
  per-vertex ambient occlusion; the largest target re-meshes in about 1 ms. Shapes are
  drawn in fixed real-world units, so the voxel size can change without resizing them.
  `src/voxel.ts`, `src/shapes.ts`
- **Damage**: bullets and grenades carve a jagged sphere where they hit, out of everything
  in reach. A target has health: each hit takes some, and as large a part of its voxels. Who
  shoots tells the others what was hurt (`h` in `ImpactMsg`). Without health it explodes: the remaining voxels become debris
  and the blast (2.2 m) damages nearby targets, so explosions can chain.
- **Effects**: debris, sparks, muzzle flashes and dust are cubes drawn with instanced meshes; the scorch mark is a
  blocky pixel decal. `src/effects.ts`
- **Weapon smoke**: `src/gunsmoke.ts`. Each shot blows a few see-through cubes out of the barrel, moved by the shader. When the assault rifle stops, thin smoke rises from its
  muzzle: a veil between two strands that wind around each other, and a strand by itself. Every computer draws it for all players by itself. `Effects.fireball` is the fire of the pistol: cubes, and sparks drawn as streaks. The settings of both are in the configurator (Effects → Weapon smoke and fire).
- **Dragon's breath**: `src/breath.ts`, the cloud of glowing bits of the shotgun. All of it moves in the shader from the age of the shot alone; 9 rays tell where something is in its way.
  One of the lights of the explosions flies along. Every computer draws it for all players by itself, and it does no damage.
- **Quality**: `src/quality.ts`. `LOOKS` says what the levels do; nothing in it needs new shaders, so Auto can switch while one plays. Auto only sees the time between frames. It picks the
  step whose cost (`COST`, measured) fits, goes back if that didn't help (then it is the processor, or all the display shows), and waits longer each time a better step was too slow.
- **Shockwave push**: `updateRams` in `src/main.ts`, `shove` in `src/motor.ts`, `stagger` in `src/character.ts`. Every computer moves its own player.
- **Light of explosions**: `src/shockwave.ts`, a part of the light of all Lambert materials (`src/light.ts`). Its settings are in the configurator.
- **Explosions**: `src/blast.ts`. A fireball that rises and turns to smoke, burning pieces with trails and a ring of dust: up to
  12,000 cubes in one draw call, moved by the shader from the age of the blast alone. When it starts, the processor only works out where the
  28 burning pieces land, and the ground and walls around it. Many blasts at once, or less than 50 frames per second, mean fewer cubes each.
- **Settings**: `src/config.ts` lists all fields with their limits and defaults; the page (`src/configurator.ts`), the saved file and its checks come from that list.
- **Doors**: `src/door.ts`. A door is a wall whose voxel grid moves, so bullets, players and water need nothing extra. What is built or worked out per
  voxel uses the place where it was made (`moved` in `src/wall.ts`, `uGlowMove` in the shader).
- **Movement**: `src/motor.ts`. Collision knows the player's height, so walls taller
  than a step block you unless you jump over them, and you fall when the voxels you
  stand on are shot away.
- **Swimming**: in `src/motor.ts` (`float`), with its postures in `src/stunts.ts`: front crawl at the surface, breaststroke below it, treading water in one place.
- **Health**: `src/harm.ts`. Everyone's own computer works out what falls and fire do to its player.
- **Splashes**: `Projectiles.dips` (`src/weapons.ts`) finds where a bullet goes through the surface, on every computer by itself. `waterHit` and `waterBlast` in `src/effects.ts` throw up the drops and the rings of foam; an explosion in water shows less fire.
- **Sound**: the night (crickets and owls, unless it rains, snows or storms), clear weather by day, rain, heavy rain (more than 3 m/s of wind, or a thunderstorm) and a sandstorm have a recording in the background (`src/sounds`; they repeat without a gap, swell and fade with the weather, and are duller and quieter indoors), and lightning has two recordings of thunder, and a third for the very powerful one. With the head under water one hears a recording of the depths instead, and hardly anything of the weather. Steps on snow are cut from a recording too: on ground painted as snow, and in snowfall on everything it covers. So are steps on sand, on roads and their pavements, on hard ground (inside a building they come from another recording), and those in water, which are louder and lower the deeper it is. Fires crackle (another recording) for players less than 5 m away from the flames: louder the closer they are, from the side where the fire is, and dull behind a wall. The string of the bow while it is drawn, shots of the pistol, the shotgun and the PKM, exploding grenades (another one under water), buildings that collapse (when more than 2 m³ of one lose their last support at once), the flamethrower as it burns and goes out, the full tank that clicks into it, reloading the PKM, the trunk of a tree that breaks and the tree that hits the ground, brass cases, empty magazines, shotgun shells and gas cylinders of the flamethrower that land on hard ground, cases and gas cylinders that fall into water, ropes while someone climbs up or down them and the click of the flashlight are recordings as well. There are no other recordings: `src/synth.ts` works out every other sound once at the start, on another processor core: shots of the other guns, reloading, other explosions, steps on grass and soil, rock, swimming and diving, bullets that go into water, brass cases that land on soft ground, magazines, shotgun shells and gas cylinders that land on soft ground, bullets that hit wood, metal or glass, twigs, and branches of a falling tree that hit the ground. There are 3 to 8 of each, so that they don't repeat exactly.
  `src/sound.ts` plays them: from further away they come later, softer and duller. `src/acoustics.ts` looks for a roof and walls around the place where something sounds (13 rays), and for walls in between. The reload of each weapon is five sounds, each played at its moment of the animation (`RATTLE` in `src/main.ts`), so they fit any reload time. Outdoors the echo comes back from afar, in a house at once, and in a tunnel it lasts long. A step sounds like what is under the boot (`Level.footing`); for painted ground its colour decides. What a bullet hits is worked out in `src/stuff.ts`: from what the voxel belongs to, and for houses and models of one's own from its colour (brown is wood, plain grey is metal).
- **Ladders**: `src/ladders.ts` draws them and has the way of the body; `src/motor.ts` gets on, climbs and steps off, and `src/character.ts` puts hands and feet on the rungs. The others get the number of the ladder (`a: 8` in `PlayerState`). `src/editor/walls.ts` finds the lines that they snap to.
- **Ropes of players**: `src/rope.ts`. A rope is a chain of points 15 cm apart (`PeggedRope.fall`) that fall and slide along whatever they touch; at rest it costs nothing. Above someone who climbs it is tight and goes around edges (`Rider.bends`), and `carry` lets him swing below the last of them and lean on walls and slopes. `Motor.hangs` has the keys. Each computer moves the ropes by itself; the message `rope` only says where one was pegged, how it was thrown (`lob` and `flight` work out its arc) or that it was taken away, and the state of a player how far down he is.
- **Ropes** are ladders with another look (`rope` in `Ladder`), so that getting on, climbing and the network are the same; `ropeAt` in `src/editor/walls.ts` finds the edge that one hangs from. `Swing` in `src/ladders.ts` is how they swing (only ropes that move cost time), and `MOVE.rope` in `src/motor.ts` has how one tires. The others see the rope where its climber is, so nothing more is sent.
- **Climbing**: `src/climb.ts` finds out if there is something to climb (its height, and room above and behind it), and has the way of the body and its poses.
  `src/motor.ts` starts it and moves the player along; `src/character.ts` puts hands and feet there. The others get start, end and progress (`v` in `PlayerState`). What is moving isn't climbed.
- **Knocked down, and into water**: `src/stunts.ts` has the poses, `src/plunge.ts` finds water to jump into, `src/motor.ts` moves the player. Each player's computer
  throws its own character; the others get how far it is (`v` in `PlayerState`).
- **Range**: bullets stop at the X. If the X is on a target, they can carry on
  through that target only.
- **Rules in co-op**: one player's game, the lead, runs them. What they do goes through the server to everyone, the lead too, so all see it in the same
  order. The lead also sends where the rules are; when it leaves or stands still (a hidden tab), the server picks another player, who goes on from there.
  Shots tell where the doors near them were, so moving doors break alike for all.
- **Falling bodies**: `src/ragdoll.ts`, 16 joints and the weapon, 120 steps a second; a body that lies still costs next to nothing. While someone falls, he is where his body is (`Motor.lies`). In co-op every computer works out the fall by itself and draws the body to where its owner's computer (for enemies, the lead's) has it.
- **Enemies**: `src/enemies.ts`, and `src/ways.ts` for the way around things (A* on a grid of half a metre, about 1 ms per frame for all of them). They are the characters of the players (`Character`, `Motor`, `Harm`, `Gun`). In co-op the lead moves them and tells the others ten times a second; every computer finds out by itself if a bullet hits its own player, and tells the lead when its player hits an enemy.
- **Co-op**: `server/server.mjs` relays player state, shots and grenades, and keeps
  a log of impacts (bullets, grenades) so late joiners see the same
  damaged level. A crater depends only on (position, radius, seed), so every client
  ends up with identical targets, walls and ground whatever order messages arrive in. Target explosions
  are derived locally and never sent.

Tuning values are at the top of `src/weapons.ts` (`RIFLE`, `PISTOL`, `GRENADE`),
`src/motor.ts` (`MOVE`) and `src/voxel.ts` (`EXPLODE_LOSS`). In the browser
console, `game` exposes the level, player, camera and renderer for debugging.
