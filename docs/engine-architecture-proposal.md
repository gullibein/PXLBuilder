# PXLBuilder engine architecture: systems, profiles and roadmap

Status: proposal, revision 3 (replaces the "speed platformer" proposal, and the platformer-only revision 2). Nothing here is implemented yet.

**The goal:** an open game engine that can make all sorts of games. Each game is a combination of separate, extensible systems:

- view
- time
- movement
- geometry
- camera
- objects
- level and world generation
- progression
- rules and interface

A game profile chooses a module for each. Adding the next kind of game should mean adding a module or two and a profile, not redesigning the engine.

**Platformers come first, as the first family of design references and test cases** (not as a list of supported modes):

- Super Mario
- Puzzle platformers
- Lode Runner
- Donkey Kong
- Sonic
- Mega Man
- Super Meat Boy
- Celeste
- Hollow Knight

The engine already makes games beyond platformers: top-down adventures, RPGs with turn-based encounters, roguelikes, tactics, isometric games and shooters. These are the second family of references. They must keep working, and they should end up as profiles over the same systems, not as special cases. Section 4b says how.

---

## 1. Can the current proposal and architecture support this?

**The previous proposal:** no. It grouped the references into six "kinds", each a fixed bundle of movement, pieces, camera and builder. That is the special-mode design you warned against, in another form:

- Celeste and Super Meat Boy would share a "precision" bundle, though their movement and level design differ.
- Lode Runner and Donkey Kong had no real place.
- Each new game would need a new hardcoded bundle.

**The current engine:** partly. Some of it is already built to be extended:

| Already modular | How |
|---|---|
| Components | A registry: any object is a set of components with fields (Character Controller, Health, Shooter, MovingPlatform, DoubleJump, LedgeGrab…) |
| Behaviour | Scripts, in a language the AI and the user both write; ready-made scripts (Spring, Walker, Pressure plate…) |
| Engine parts | Jumping, climbing, patrolling, picking up and more can be handed to a script (`takesOver`) that does what the engine did and can then be changed |
| Connections | Relationships: controls, requires, teleports_to, damages |
| Starters | Separate starter object sets for platformer, top-down, RPG, roguelike and isometric games |
| Levels and links | Several levels, go_to_level (branches, secret exits), visit_level (a level visited and returned from) |
| Level building | A pattern registry and genre weightings (classic, puzzle); roles found by what objects are; a route solver with keys, switches, crates and plates in its state |
| Camera | Smoothing, a fixed look-ahead, a dead zone, bounds, shake, zoom, focus |

Other parts are single implementations with platformer assumptions built in. These are what block the variety:

| Built as one piece | The assumption | What it blocks |
|---|---|---|
| Movement (`Runtime.control`) | Two hardcoded branches: `platformer` (accelerate to a fixed speed, jump, ladders) and `topdown` | Momentum, grid-locked movement, a committed jump with no air control, wall jumps, dashes, rolling |
| Physics (`physics.ts` + ramps in `runtime.ts`) | Boxes that don't turn, plus 45° ramps | Curves, loops, shallow girders, any surface at an angle |
| Terrain | Every tile is an object, and solid ground stays solid | Digging that refills (Lode Runner); collapsing or crumbling ground |
| Camera | One follow behaviour for the whole level | Locked rooms and room transitions (Mega Man, Celeste, Hollow Knight), a look-ahead that grows with speed (Sonic), forced scrolling |
| Reach (`limits.ts`, `jumpTable`) | The player's reach is a jump arc from a table | Judging levels for dashes, wall jumps, digging, momentum |
| Route solver | The moves are walk, fall, jump, climb, swim, spring, teleport, push | The same |
| Level generator layout | Floors of sections, left to right, 1–4 floors | Single-screen arcade stages, grid stages, challenge rooms, a world of rooms |
| Roles (`roles.ts` FITS) | A fixed list of 27 parts | A new kind of piece (a rope, a dash crystal, a breakable wall) needs a code change |
| Profile | Genre (classic, puzzle) + theme | It can't say which movement, camera, generator or progression a game uses |
| Progression | Levels in order, or by script | A connected world, ability-gated areas, persistent world state, bosses as a structure |
| AI guidance | Fixed guide text that assumes a Mario-style platformer | A game whose systems differ |

**Verdict:** components, scripts, engine-part takeover, relationships, starter sets and the pattern registry are the right foundation. The movement code, physics, camera, reach, generator layout, roles and profile have to become extension points before the references can be built properly.

---

## 2. Which systems need to become modular, and how

Each system gets a **registry of modules** of the same shape: an id, a version, settings (ordinary fields, so editable by hand and by prompt), what it needs, and a short description for the AI. A module is a plain object registered in one place, as patterns are today. Nothing else needs to know about it.

### 2.0 View and time (the frame every other system sits in)

- **View:** how the world is seen.
  - `side`: platformers, side-on shooters.
  - `top`: adventures, roguelikes, top-down shooters.
  - `iso`: isometric.

  Today the view comes from the game type and gravity, and the isometric starter. It becomes a module of its own that the others declare against. Side view has gravity and "up" means jumping; top view has neither; iso adds height.
- **Time:**
  - `realtime`: most games.
  - `turns`: roguelikes, RPG battles, tactics. The turn kit (`TurnKit`) already exists; it becomes this module.
  - `steps`: grid puzzles that move only when the player moves (Sokoban-like).

  Movement, AI and validation all ask the time module whether things move now or on a turn.

### 2.1 Movement and physics

A character moves under **one locomotion model**, plus any number of **abilities**.

**Locomotion models** say how the character moves through the world:

| Model | What it is | Design references |
|---|---|---|
| `arcade` | Today's platformer movement: accelerate to a top speed, gravity, air control | Mario, Mega Man, Meat Boy, Celeste, Hollow Knight (each tuned differently) |
| `committed` | Arcade, but a jump's arc is fixed once it starts (no air control) | Donkey Kong |
| `grid` | Moves cell to cell, lined up on the grid, falls a cell at a time | Lode Runner |
| `surface` | Follows the ground at any angle, round curves, up walls and over ceilings, with momentum, slope forces and rolling | Sonic |
| `topdown` | Today's, kept | Top-down games |

**Abilities** are added on top: components that each add one thing to whatever model the character has.

- Already exist: DoubleJump, LedgeGrab.
- To add: WallSlide/WallJump, Dash (with directions, charges and refill), Roll, SpinDash, Climb (walls, with stamina), HangRope, Dig, Crouch, Pogo, MeleeAttack.

Each ability declares which models it works with, and can be taken over by a script as engine parts are today.

**Tuning numbers** stay fields:

| Field | Meaning |
|---|---|
| speed | Top speed |
| acceleration | How fast it speeds up |
| deceleration | How fast it brakes |
| friction | How fast speed falls off with no key held |
| gravity scale | How strongly it is pulled down |
| fall cap | Its fastest fall |
| air control | Control while in the air |
| coyote time | How long after leaving a ledge a jump still works |
| jump buffer | How long before landing a press of Jump still counts |
| variable jump height | Letting go of Jump early makes a shorter jump |

Meat Boy and Celeste are both `arcade`, with different numbers and different abilities:

- **Meat Boy:** very fast acceleration, momentum kept in the air, wall jump.
- **Celeste:** a precise top speed, dash, climbing with stamina, and assists.

In the code, `Runtime.control` becomes a lookup: `locomotion[e.model].step(e, input, world, dt)`, then each ability's `step`. Today's two branches become the `arcade` and `topdown` models, unchanged.

### 2.2 World geometry

The world is a set of **collision shapes** behind one query interface: sweep a box, find the ground under a point and its angle, ask what a cell holds. The shape kinds are modules:

| Shape kind | What it is | Status |
|---|---|---|
| Box | Square tiles and solid objects | Exists |
| One-way | Jump-through platforms | Exists |
| Ramp | 45° slopes | Exists |
| Height-profile tiles | A height for each pixel column, and an angle: shallow slopes, girders, hills, quarter-pipes | New |
| Loop | A loop object, with the pass-through that lets the way in and the way out cross | New |
| Stateful cells | Tiles with states and timers: dug out, refilling, crumbling, broken | New. Bricks and ? blocks are a scripted version today |
| Moving solids | Moving platforms | Exist |

Each locomotion model declares the shape kinds it understands. Others fall back sensibly: an `arcade` character treats a height-profile tile as solid ground along its profile, and a `grid` character treats it as a full cell.

### 2.3 Camera

The camera becomes a short pipeline of **behaviours**:

| Behaviour | What it does |
|---|---|
| follow | Exists |
| velocity look-ahead | Looks further ahead the faster the player moves |
| dead zone | Exists |
| vertical lag | The view follows up and down only when needed |
| room lock | The view is held inside a room |
| room transition | Slides or cuts to the next room |
| auto-scroll | The view moves by itself |
| arena lock | The view is held on a boss arena |
| focus / shake | Exist |

**Camera zones** are rectangles in a level with their own behaviours. A single zone is the general tool for:

- Mega Man rooms and boss arenas,
- Celeste screens,
- Hollow Knight rooms,
- a Donkey Kong single screen.

### 2.4 Gameplay objects and mechanics

**Object kits** replace the one starter set per game type. A kit is a named set of objects with their components and scripts, and a game is made from one or more:

| Kit | What it has |
|---|---|
| core platformer | Player, ground, enemy, coin, goal |
| blocks | ? block, brick, pipe |
| puzzle | Lever, plate, door, key, crate, teleporter |
| speed | Dash pad, rings, directional springs, checkpoint |
| arcade | Barrel spawner, oil drum, hammer |
| dig | Diggable brick, rope bar, gold, chaser |
| precision | Saw blade, dash crystal, crumbling block, spring |
| combat | Shooter weapons, melee hit, boss, health bar |
| world | Bench/checkpoint, ability pickup, breakable wall, map |

**Roles** come from the kits, not from a fixed list. Each object in a kit declares the level-builder role it plays (`role: 'ropeBar'`). Recognising roles by components stays as the fallback for objects drawn by the user or the AI.

### 2.5 Level generation

A **generator** is a module with the same outer shape as today's:

- a blueprint in (its own schema),
- a level or a world out (operations),
- validation before anything is applied.

Generators share the infrastructure:

- grid, roles, random, patterns, fingerprints and uniqueness,
- the validation pipeline,
- the editor's New level / Regenerate / Variation,
- `generate_level` for the AI.

| Generator | Structure | Design references |
|---|---|---|
| `sections` | Today's: floors of sections, left to right | Mario, puzzle |
| `track` | Long, wide levels with high and low roads, curves, loops and launches | Sonic |
| `arcade_stage` | One screen, built upward: girders, ladders, hazards coming down | Donkey Kong |
| `grid_stage` | One screen of cells: ladders, bars, diggable bricks, gold, chasers | Lode Runner |
| `challenge_rooms` | A chain of short rooms, each one precise challenge | Meat Boy, Celeste |
| `room_stage` | A stage of rooms (corridors, ladders, a boss room at the end) | Mega Man |
| `world` | A graph of rooms joined at their edges, gated by abilities, with backtracking | Hollow Knight |

**Patterns** belong to generators (a loop is a `track` pattern) but can be shared when they fit more than one.

### 2.6 Progression and world structure

A **progression model** says how the game's levels hang together:

| Model | How levels hang together | Status |
|---|---|---|
| `stages` | Levels in order | Today |
| `branching` | Exits to different levels | go_to_level exists |
| `stage_select` | Pick from a set, any order, with rewards | Mega Man |
| `world` | Rooms joined at edges and doors; world state that persists (opened, broken, collected); abilities that open new ways; save points; a map | Hollow Knight |

Under them, some pieces are shared by every model:

- checkpoints and respawn,
- abilities (gained, kept, and checked by doors and generators),
- bosses (an arena, a camera lock, a health bar, phases as a script),
- lives or instant retry,
- what persists between levels (game variables exist).

### 2.7 Validation

Validation becomes pluggable in two ways.

**A reach model, published by each movement setup.** A locomotion model and its abilities together publish:

- **Moves for the cell solver,** each with its conditions and cost:
  - jump arcs (from a table, as now),
  - wall jump,
  - dash vectors,
  - digging a cell (with its refill time),
  - hanging along a bar,
  - a committed jump.

  The solver already searches states (where the player is, keys, switches, crates). Adding moves is adding cases; a module supplies them.
- **A simulator:** a route bot for that model, which plays the route on the real runtime. Some physics can't be judged cell by cell: momentum, curves and loops, timings. For those, the bot is the check: what it finishes is what counts.

**A progression solver.** For worlds: rooms as nodes, gates as edges that need an ability or a key. It checks that every ability can be got before the gate that needs it. This generalises today's key-before-door check from one level to a whole world.

---

## 3. How the systems interact, and how a profile configures them

### 3.1 The contracts between systems

```
            ┌──────────────── game profile (data) ────────────────┐
            │ movement  geometry  camera  kits  generator  progression │
            └───┬─────────┬────────┬──────┬───────┬────────────┬──┘
                │         │        │      │       │            │
  locomotion+abilities ──►│ queries│      │       │            │
                │◄── shapes (sweep, ground+angle, cell state)  │
                │         │        │      │       │            │
     reach model ─────────┼────────┼──────┼──► generator ◄── roles from kits
     (moves + simulator)  │        │      │       │  ▲          │
                │         │        │      │       │  └── gates, rooms ── progression
                │         │   camera zones ◄──────┤  (generator places zones)
                └── validation: cell solver with the reach model's moves,
                    simulator (route bot), progression solver
```

| Between | The contract |
|---|---|
| Movement ↔ geometry | Locomotion models move only through the geometry query interface. They declare the shape kinds they understand; others fall back to the shape's box or profile |
| Movement → generation | The reach model is the one thing generators know about movement. Patterns are sized from it, as they are from `Limits` today. A pattern can need a move ("needs dash") just as it needs a role today |
| Movement → validation | The reach model's moves drive the cell solver; its simulator plays routes on the real runtime |
| Kits → generation | Generators place roles; kits say which objects play them. A pattern whose roles or moves the game lacks is left out (as now) |
| Generation → camera | Generators place camera zones (a room, a boss arena), so the camera matches the layout |
| Generation ↔ progression | A world generator outputs a room graph with gates; the progression solver checks it. Stage generators make one level of a progression model |
| Everything → AI | Every module describes itself in a line or two. The AI is told the modules the profile selects (as `builderInfo` does for patterns today), never every module there is |

### 3.2 The game profile

The profile replaces `levelProfile`, migrated: a stored classic profile becomes the Mario-inspired preset with the same theme. It selects a module for each system, each with its settings:

```jsonc
// A Sonic-inspired game
{
  "preset": "speed",
  "movement": { "model": "surface", "abilities": ["roll", "spin_dash"], "tuning": { "speed": 600, "acceleration": 170, "friction": 46 } },
  "geometry": ["box", "one_way", "height_profile", "loop"],
  "camera": [{ "behavior": "follow" }, { "behavior": "velocity_look_ahead", "max": 160 }, { "behavior": "vertical_lag" }],
  "kits": ["core", "speed"],
  "generator": { "id": "track", "settings": { "roads": 2 } },
  "progression": { "model": "stages", "checkpoints": true, "health": "rings" },
  "theme": "checkered_hills"
}

// A Lode Runner-inspired game
{
  "preset": "dig",
  "movement": { "model": "grid", "abilities": ["dig", "hang_rope"] },
  "geometry": ["box", "stateful_cells"],
  "camera": [{ "behavior": "room_lock" }],
  "kits": ["core", "dig"],
  "generator": { "id": "grid_stage" },
  "progression": { "model": "stages", "health": "lives" },
  "theme": "cave"
}
```

**Presets** are named profiles stored as data (a file of JSON), not code. A preset fills in the profile when a game is made. After that, every part can be changed on its own, by hand or by prompt, and combined freely:

- Sonic movement in a `world` (a speed metroidvania).
- Lode Runner digging in a puzzle stage.
- Celeste dashes in Mega Man rooms.

A combination that doesn't make sense is caught by declarations. For example, `grid` locomotion with height-profile geometry falls back to cells, and that is said.

**What the profile drives:**
- **New game:** the kits it lists, the player's movement, the camera on each new level.
- **Builders:** the generator for New level / Regenerate / Variation and "more levels".
- **The AI:** what it is told: the modules, their settings, their patterns.
- **Validation:** which validators run.

---

## 4. Which references need fundamentally new engine capabilities

Some of the references are new configurations of what exists. Others need things the engine can't do at all.

| Reference | Configuration of what exists, or a small module | Fundamentally new engine capability |
|---|---|---|
| Super Mario | All of it (today's engine) | — |
| Puzzle platformer | All of it (Stage 8) | — |
| Super Meat Boy | Arcade tuning (fast, momentum kept in the air); instant retry; saw blades on paths (a mover that hurts) | **Wall slide and wall jump** (a new ability). **Challenge-room generation**, with validation by simulation, because precise jumps are beyond a cell table |
| Celeste | Arcade tuning; coyote time and jump buffer (exist); springs | **Dash** (8 directions, refills), **wall climb with stamina**, and **room-by-room camera with transitions**; **challenge rooms** (as Meat Boy) |
| Mega Man | Shooter (exists); ladders; enemies | **Room-locked camera with transitions** (shared with Celeste); **weapons that switch**; **bosses** as a structure (arena, locked doors, health bar, phases); **stage select** |
| Donkey Kong | Ladders; hazards; spawning by script | **Committed jump** (a small locomotion variant). **Shallow slopes** for girders (height-profile tiles, shared with Sonic). **Things that roll down slopes and sometimes take ladders** (a behaviour). An **arcade-stage generator** |
| Lode Runner | Ladders, gold, enemies, chasing | **Grid locomotion** (moving cell to cell, lined up). **Stateful, diggable terrain** that refills on a timer, trapping enemies. **Hanging along bars.** **Enemies that path-find over ladders and bars and climb out of holes.** A **grid-stage generator**, and a solver move for digging |
| Sonic | Springs; rings as collectibles | **Surface-following physics:** angles, curves, walls, ceilings, loops with pass-through, momentum along slopes. The biggest single physics change. **Velocity look-ahead camera.** A **track generator** validated by simulation |
| Hollow Knight | Levels, doors, go_to_level, game variables | **A connected world:** rooms joined at their edges, persistent world state, a map. **Abilities that gate the way**, with a progression solver. **Melee combat** (attack hitboxes, knockback, pogo). **Bosses.** A **world generator** (a room graph with lock-and-key gating and backtracking) |

**Shared new capabilities** (built once, used by several references):

| Capability | Used by |
|---|---|
| Room camera and transitions | Mega Man, Celeste, Hollow Knight, Donkey Kong (one screen) |
| Height-profile terrain | Sonic, Donkey Kong |
| Validation by simulation | Sonic, Meat Boy, Celeste |
| Bosses | Mega Man, Hollow Knight |
| Abilities kept across levels | Hollow Knight, Mega Man |

---

## 4b. Beyond platformers: the same systems for other games

| Kind of game (references) | View · time | Movement | Geometry | Camera | Generator | Progression | Today |
|---|---|---|---|---|---|---|---|
| Top-down adventure (Zelda-like) | top · realtime | `topdown` + abilities (sword, push, dash) | boxes, stateful cells (bombable walls) | room lock + transitions | `world` (dungeon of rooms, keys) | `world` | Top-down starter; rooms and dungeons as levels |
| Roguelike | top · turns | grid steps | cells | follow | `dungeon` (exists in model/dungeon.ts) | `stages` (floors), permadeath | Roguelike starter, turn kit |
| RPG | top · realtime + turn-based battles | `topdown` | boxes | follow | towns, routes | `world` + party, inventory, shops | RPG starter (encounters, shops) |
| Tactics | iso or top · turns | grid steps by unit | cells with height | free / fixed | battle maps | `stage_select` | Tactics scripts |
| Shooter (shmup) | top or side · realtime | free 8-way, stays on screen | none or boxes | auto-scroll | waves | `stages` | Shooter, StayOnScreen |
| Sokoban-like puzzle | top · steps | grid steps, pushing | cells | fixed | grid puzzles (a solver checks every level) | `stages` | Pushable with step 32 |
| Racing / vehicles (later) | top or side · realtime | vehicle (momentum, steering) | track | chase | tracks | laps | — (shares `surface`'s momentum ideas) |

Most of the rows already exist in pieces. The work is to:
- register them as modules (views, time models, kits, generators),
- make their starters presets,
- let the AI choose and combine them through the profile.

The new capabilities for games outside platformers are of the same sort:

| Capability | Used by |
|---|---|
| Room cameras | Zelda-like |
| Grid steps with a step solver | Sokoban, roguelike |
| Wave generation | Shooters |
| Vehicles | Racing (later) |

So the platformer foundation (F1–F6) is the general foundation; nothing in it is platformer-only.

---

## 5. Implementation roadmap

Foundation first, then vertical slices. Each slice is one design reference built end to end, adding only the modules it is missing. Each slice is also an acceptance test of the architecture: if it needs a change outside its modules, the foundation was wrong, and that is fixed there.

### Foundation (no change to what games do)

**F1 starts the modularization; it doesn't finish it.** F1 registers today's implementations as modules that describe and point to the existing code. F2–F6 then **move** that code behind the interfaces:
- **F2:** `Runtime.control` becomes the `arcade` and `topdown` locomotion models.
- **F3:** the runtime's box lists become `GeometryQuery`.
- **F4:** `Limits` and the solver's hardcoded moves become reach descriptions and move rules.
- **F5:** the camera becomes a behaviour pipeline.
- **F6:** `generate.ts` and its layouts become the `sections` generator.

**When each is done:** the old path is gone (not kept beside the new one), and behaviour is identical (golden tests). A registry entry that only points to old hardcoded code is temporary: each one is marked as such in the code and in this document's checklist until its stage moves it.


| Stage | What | Done when |
|---|---|---|
| F1 | **Game profile and module registries.** Profile v2 with migration from `levelProfile` and the game type. Registries for views, time models, locomotion, abilities, geometry kinds, camera behaviours, kits, generators and progression models. Today's code registered as the first modules: the views, `realtime` and `turns` (the turn kit), `arcade` and `topdown`, box/one-way/ramp, follow, every existing starter set as kits, `sections` with classic and puzzle, `dungeon`, `stages`. Every starter (platformer, top-down, RPG, roguelike, isometric) becomes a preset stored as data. The AI is told the selected modules | Every existing test unchanged; old games of every type load as their preset; a profile survives save and load |
| F2 | **Movement as models and abilities.** `Runtime.control` split into the `arcade` and `topdown` models behind the interface. DoubleJump and LedgeGrab as abilities. First new abilities: **WallSlide/WallJump** and **Dash**, small and used by four references, to prove the interface | Physics tests for every existing movement unchanged; wall jump and dash tested in play; scripts can take them over |
| F3 | **Geometry behind a query interface.** Physics asks shapes, not the box list. **Height-profile tiles** (shallow slopes) and **stateful cells** (dig / crumble / refill) as the first new kinds | Existing physics tests unchanged; walking up a 22.5° slope; a dug cell refills and traps a walker |
| F4 | **Reach model and pluggable validation.** `Limits` becomes the reach model the movement setup publishes; solver moves come from it; the route bot takes moves from it; wall jump and dash as solver moves | Classic and puzzle sweeps unchanged; a level needing a wall jump is solvable only with WallJump |
| F5 | **Camera pipeline and zones.** Behaviours as modules; camera zones (rooms) with lock and transition; velocity look-ahead | Camera tests: a room locks; walking out slides to the next; existing camera tests unchanged |
| F6 | **Generator and progression interfaces.** `sections` behind the generator interface; generator chosen by the profile; checkpoints and abilities as shared progression pieces | Classic and puzzle unchanged through the interface; New level uses the profile's generator |

### Vertical slices (each a design reference; any order once F1–F6 are done)

| Slice | Builds | Reuses |
|---|---|---|
| V1 Celeste / Meat Boy-inspired | Tuning presets, climbing with stamina, dash crystals, crumbling blocks, the `challenge_rooms` generator, validation by simulation | F2 abilities, F5 rooms, F3 crumbling cells |
| V2 Lode Runner-inspired | `grid` locomotion, hanging along bars, digging with refill, chasers that path-find and climb out, the `grid_stage` generator, a dig solver move | F3 stateful cells, F4 moves |
| V3 Sonic-inspired | `surface` locomotion, loops, rolling and spin dash, speed pieces, the `track` generator validated by simulation | F3 height profiles, F5 look-ahead, V1 simulation |
| V4 Donkey Kong-inspired | The `committed` model, rolling barrels that take ladders, a spawner, the `arcade_stage` generator | F3 height profiles (girders), F5 a one-screen zone |
| V5 Mega Man-inspired | Switching weapons, bosses (arena, doors, health bar, phases), `room_stage`, `stage_select` | F5 rooms, F2 abilities |
| V6 Hollow Knight-inspired | The `world` generator and progression (room graph, edge transitions, persistent state, map), ability gates with the progression solver, melee and pogo | F5, V5 bosses, F2 abilities |

**Suggested order:** V1 → V2 → V3 → V4 → V5 → V6. Slices for the second family (a Zelda-like dungeon world, a Sokoban-like with a step solver, a shooter with waves) fit in anywhere after the foundation, since they reuse F5 rooms, F3 cells and F6 generators.
- **V1 first:** it exercises abilities, rooms, a new generator and simulation, with little physics risk.
- **V2:** proves a locomotion model that isn't arcade.
- **V3:** builds the hardest physics on a proven foundation.

If you'd rather see Sonic sooner, V3 can come right after F1–F4 (it needs F5's look-ahead only at the end).

**Each slice ends with its reference test:** a preset makes a new game whose levels its generator builds, its validators pass, and its route bot plays. The AI is tested with the stub model to pick that preset from a request.

### What stays true throughout

- **Old games:** they keep working (migrations; today's code becomes the first modules, unchanged).
- **Editable:** everything stays editable by hand and by prompt (modules are fields, kits are ordinary objects with scripts, levels are ordinary levels).
- **AI cost:** the AI is told only what the game's profile selects, so a richer engine doesn't make every request bigger.
- **Original work:** design references are about how games play. Heroes and art are the game's own, never copies of a company's characters.

---

# Part II: interfaces, validation, test cases, hybrids, and the scope of F1

## 7. The interfaces between systems

**Principle:** systems share **data**, not each other's code. Each system publishes a small snapshot or query interface that the others read; nothing reaches into another module's internals. Interfaces are deliberately *rich* in what they expose (surface normals, curvature, velocity, motion states) so that new modules can use them, and *narrow* in what they let others change.

### 7.1 Geometry → movement, enemies, camera, generators

Movement asks the world questions; it never walks the entity list or the tile map itself.

```ts
interface Surface {
  point: Vec2;                       // where the probe met it
  normal: Vec2;                      // unit normal: (0,-1) flat floor, (1,0) a wall facing right
  angle: number;                     // radians from flat, from the normal
  curvature: number;                 // 1/radius (0 on flat ground and straight slopes; a loop's tiles: 1/r)
  kind: 'solid' | 'oneWay' | 'loopPath';
  friction: number;
  owner: Id;                         // the object or tile it belongs to (for scripts: "landed on")
  layer?: number;                    // loops: which of the crossing paths it belongs to
}

interface CellInfo { solid: boolean; role: Role | null; state: string | null; until: number | null }

interface GeometryQuery {
  /** Moves a box by delta against what blocks it (today's moveAndCollide, behind the interface). */
  sweep(box: Box, delta: Vec2, opts?: { oneWays?: boolean; layer?: number }): { box: Box; hit: Surface | null };
  /** A ray from a point: the first surface along it (sensors for running along curves, ledge checks, enemies). */
  probe(from: Vec2, dir: Vec2, maxDist: number, opts?: { layer?: number }): Surface | null;
  /** Things overlapping a box (triggers, hazards, liquids). */
  overlaps(box: Box): Id[];
  /** Cell view, for grid models, digging, generators and solvers. */
  cell(col: number, row: number): CellInfo;
  setCell(col: number, row: number, state: string | null, until?: number): void; // dig, crumble, refill
  /** Changes whenever geometry changes (caches, the camera's bounds, path-finding). */
  readonly version: number;
}
```

- **A momentum (`surface`) model:** uses `probe` with two sensors under its feet (normal and curvature from them) and `sweep` along the surface tangent.
- **`arcade` (today):** uses `sweep` and `probe` only for ramps and ledges.
- **`grid`:** uses `cell`.
- **Digging:** an ability calls `setCell(.., 'dug', now + refill)`.
- **Enemies:** path-finding reads `cell`, or `probe` for edges.
- **Each geometry kind implements its part of these:**
  - boxes: `sweep`, `overlaps` and `cell`;
  - height-profile tiles: `probe` with a real normal and curvature;
  - loops: `layer`.

### 7.2 Movement → camera, animation, scripts, enemies, validation

Every locomotion model publishes the same **motion snapshot** each step, whatever its internals:

```ts
interface MotionSnapshot {
  position: Vec2;
  velocity: Vec2;                    // world velocity
  groundSpeed: number | null;        // along the ground (momentum models), else null
  facing: 1 | -1 | Vec2;             // side view: ±1; top view: a direction
  ground: Surface | null;            // what it stands or runs on (angle: on a wall, upside down in a loop)
  states: ReadonlySet<string>;       // 'grounded' | 'airborne' | 'rolling' | 'dashing' | 'onWall' | 'climbing' |
                                     // 'swimming' | 'hanging' | 'digging' | … (models and abilities add their own)
  intent: { moveX: number; moveY: number; jump: boolean };  // what the input asked (camera look-ahead, bots)
}
```

- **The camera** reads `velocity` and `facing` (look-ahead grows with speed) and `ground` (vertical lag only when airborne).
- **Animation** reads `states`, which pick `SpriteStates` looks. A new state (`rolling`) needs only a look named for it.
- **Scripts** read `self.speed`, `self.state("dashing")`, `self.ground_angle`: new expressions over the snapshot. A spin attack is a Hurts/Stomp script condition on `rolling`, not engine code.
- **Validation's simulator** reads the snapshot to see what happened.

The model interface itself:

```ts
interface LocomotionModel extends Module {
  views: View[];                                  // where it makes sense ('side', 'top', 'iso')
  understands: GeometryKind[];                    // the rest falls back (§7.6)
  settings: FieldSchema;                          // its tuning, shown as component fields
  step(ctx: { body: Body; intent: Intent; geo: GeometryQuery; abilities: AbilityState[]; dt: number; time: TimeModel }): void;
  snapshot(body: Body): MotionSnapshot;
  reach(settings: Settings, abilities: AbilityRef[], world: WorldParams): ReachDescription;   // §8
  simulator?: SimPolicyFactory;                   // how a bot drives it (§8.3)
}

interface Ability extends Module {
  worksWith: string[];                            // locomotion ids
  phase: 'beforeMove' | 'afterMove';              // when it runs in the step
  step(ctx): void;                                // may set states, change velocity, take over (dash)
  takeOverScript?(): BehaviorScript;              // the "engine parts" mechanism, as today
  reachMoves?(settings): MoveRule[];              // its moves for solvers (§8)
}
```

### 7.3 Camera ← movement, zones

```ts
interface CameraBehavior extends Module {
  apply(cam: CameraState, ctx: { target: MotionSnapshot | null; zone: Zone | null; bounds: Rect | null; view: Size; dt: number }): CameraState;
}
interface Zone { rect: Rect; camera: CameraBehaviorRef[]; transition?: 'slide' | 'cut' | 'none'; lockDoors?: boolean }
```

The pipeline is the profile's list of behaviours, applied in order. A zone the target is in replaces or extends the list while it's inside (a boss arena, a Celeste screen). Generators place zones (§7.5); the editor shows them as rectangles to drag, like moving-platform paths.

### 7.4 Objects and kits → everything

```ts
interface Kit extends Module {
  objects: KitObject[];              // ordinary definitions (components + scripts), as starters are today
}
interface KitObject { definition: DefinitionTemplate; role?: Role; provides?: string[] }   // provides: 'moves:spring', 'state:key'
```

- **Roles:** kits declare them. For objects drawn by the user or the AI, recognising roles by components (today's `FITS`) stays as the fallback.
- **Objects contribute moves and state to solvers.** A spring adds a launch move, a teleporter a jump across, a crate a push, a key or plate state bits. This is how today's solver already works: it only becomes declared instead of hardcoded (§8.2).

### 7.5 Generators ← reach, kits, progression → validators, camera

```ts
interface Generator extends Module {
  blueprint: ZodSchema;                           // its own (sections, track, rooms…)
  needs: { views: View[]; roles?: Role[]; reach?: ReachRepresentation[] };   // §8.1
  generate(req: { project: Project; target: SceneRef | WorldRef; blueprint: unknown; seed: number;
                  reach: ReachDescription; roles: RoleMap; progression: ProgressionContext }): Draft;
  describeForAI(project: Project): Record<string, unknown>;                  // as builderInfo is today
}

interface Draft {
  ops: Operation[];                               // what makes it (applied only after validation)
  grids: LevelGrid[];                             // the cell view of each level or room
  intent: {
    routes: { from: Point; to: Point; via: Point[]; needs: string[] }[];     // the routes it meant
    mechanics: string[];                          // what it used: 'gap', 'loop', 'dash', 'dig', 'key'…
    zones: Zone[];
    gates: { at: Point; needs: string }[];        // doors, ability gates
  };
  madeBy: LevelMadeBy;
}
```

The **draft's intent** is what validators check against (§8): the routes the generator meant, and the mechanics it used. A generator says "this needs a dash here", and validation proves it.

### 7.6 Progression ← generators, abilities

```ts
interface ProgressionModel extends Module {
  structure(project: Project): ProgressGraph;     // nodes: levels or rooms; edges: exits, doors, edges of rooms
  persists: string[];                             // what is kept between nodes: 'abilities', 'opened', 'collected'…
}
interface ProgressGraph { nodes: { id: Id; scene: Id }[]; edges: { from: Id; to: Id; needs: string[] }[] }
```

A world generator writes the graph, and the progression solver (§8.2) checks it. `stages` is the trivial graph, levels in a line, which is what games have today.

### 7.7 What a module declares (the same for every system)

```ts
interface Module {
  kind: 'view' | 'time' | 'locomotion' | 'ability' | 'geometry' | 'camera' | 'kit' | 'generator' | 'progression' | 'validator';
  id: string; version: number;
  describe: string;                               // one line for the AI and the profile panel
  requires: string[];                             // capability tags: 'view:side', 'geometry:cells', 'reach:moves'…
  provides: string[];                             // 'moves:dash', 'camera:rooms', 'reach:simulator'…
  fallback?: Record<string, string>;              // 'geometry:height_profile' → 'as boxes'
}
```

One `Registry<Module>` helper serves every kind: register, list by kind, look up by id. There is no class hierarchy and no framework. Tags are plain strings, so a new capability is a new tag, not a code change elsewhere.

---

## 8. Extensible validation

**The rule:** the profile's modules and the draft's mechanics decide *how* a level is validated. No validator is assumed. A level is **validated** when every required check passes, **uncertain** when something couldn't be judged (said, never passed off as validated), and **invalid** when a check fails. These are today's three states, kept.

### 8.1 Reach descriptions: what movement offers to validation

A movement setup (its locomotion model, abilities and the objects in the game) publishes a **reach description**. It holds one or more *representations*, each optional:

```ts
interface ReachDescription {
  /** Analytical: closed-form numbers (today's jump table: rises, gaps, spring rows). Cheap; for sizing and static checks. */
  table?: ReachTable;
  /** Mechanics-specific: move rules for a graph search over cells and states. */
  moves?: MoveRule[];
  /** Simulation: drives the real runtime (a bot policy, or an input search). Slow; covers anything the runtime does. */
  simulator?: SimPolicyFactory;
  /** Which mechanics each representation covers soundly (§8.4). */
  covers: { table: string[]; moves: string[]; simulator: string[] };
}

interface MoveRule {
  id: string;                                     // 'jump', 'wall_jump', 'dash', 'dig', 'push', 'spring', 'teleport'
  stateSlots?: StateSlot[];                       // extra search state it needs: dashes left, stamina, dug cells+time
  successors(s: SearchState, world: CellWorld): { to: SearchState; cost: number }[];
}
```

**What each setup can offer:**

| Setup | Table | Moves | Simulator |
|---|---|---|---|
| `arcade` (Mario, puzzle) | yes (today's `jumpTable`) | walk, fall, jump (from the table) | route bot (today's) |
| + WallJump | (no closed form) | wall_slide, wall_jump | route bot + wall policy |
| + Dash | — | dash in 8 directions, with a "dashes left" slot refilled on landing or by crystals | input search |
| `grid` + Dig | — | step, climb, hang, fall, dig (a "dug cells with refill time" slot) | grid bot |
| `surface` (momentum) | — (momentum has no table) | — | track bot (hold the run, jump at marks), input search |
| `committed` (Donkey Kong) | a fixed arc table | jump (fixed arcs), climb | route bot |
| Objects | — | spring, teleport, push crate, key/switch/plate state | (simulated by the runtime) |

### 8.2 Validators: a registry like the rest

```ts
interface Validator extends Module {
  strategy: 'static' | 'analytical' | 'solver' | 'simulation' | 'progression';
  cost: 'cheap' | 'moderate' | 'expensive';
  needs: ('table' | 'moves' | 'simulator')[];     // what of the reach description it uses
  validate(draft: Draft, ctx: { reach: ReachDescription; project: Project; budgetMs: number }): Verdict;
}
interface Verdict {
  state: 'pass' | 'fail' | 'unknown';
  covered: string[];                              // the mechanics it judged
  problems: string[];                             // where and why, mapped back to sections or rooms
  evidence?: { route?: Point[]; replay?: InputLog };   // a route or a replay the editor can show
}
```

The first validators are today's checks, registered as they are:

| Validator | Strategy | What it is today |
|---|---|---|
| `layout` | static | winProblems, layoutProblems, startConflicts |
| `checker` | analytical | levelReachability (jump arcs, ladders, springs, ceilings). Also judges hand-drawn and AI-drawn levels |
| `cell_solver` | solver | `solveLevel`, its moves and state slots now taken from the reach description and the objects |
| `puzzle_needed` | solver | `unneededPuzzles` (each puzzle piece removed in turn) |
| `route_bot` | simulation | `playRoute`, today a test only, becomes a validator |

Later validators are added the same way:
- `input_search`: a bounded search over input sequences on the deterministic runtime, for precision rooms.
- `track_bot`: momentum.
- `grid_bot`: digging.
- `progression`: a graph search over abilities and keys across rooms; it generalises today's key-before-door check.

### 8.3 Reproducible simulation (practical, not a big prerequisite)

What is required: **the same initial state, inputs and seeds give the same result.** A simulation test records:
- the level (its project state),
- the input log,
- the seeds it used.

Replaying them must reproduce the verdict.

This is not a "fully deterministic engine" project that blocks other work:
- The runtime already steps at a fixed `dt`.
- Randomness the runtime uses is seeded per run as it is met; the camera shake already has a hook.
- Each part that can't yet guarantee reproduction is **listed as a known limitation** (in this document and in the validator's notes) rather than fixed up front. Examples: wall-clock time read by a script, or physics that depends on frame rate.
- A validator whose replay doesn't reproduce says so, and its verdict counts as **uncertain**.

A simulator policy is per locomotion model:
- **Route following:** today's bot for `arcade`.
- **Mark following:** for tracks, the generator's `intent.routes` say where to jump.
- **Input search:** a beam search over a few inputs per frame window, for precision rooms where the route is a puzzle in itself.

### 8.4 Choosing the validators for a draft

1. Collect the draft's mechanics (`intent.mechanics`, from the patterns, kits and abilities it used).
2. **Static** validators always run (`layout`).
3. For each mechanic, use the **cheapest** representation whose `covers` includes it: table, then moves, then simulator.
4. A mechanic no representation covers makes the level **uncertain**, with a note ("momentum on curves isn't checked: no simulator for this movement").
5. Run the chosen validators, cheapest first; stop at the first **fail**. A generator then repairs the failing section, or rebuilds it, as today.
6. **Combinations, not only single mechanics.** Coverage is checked for the *set* of mechanics that meet in a level, and where they meet. A representation covers a combination only if it declares so: `covers` lists combinations too, such as `['spring', 'mover']` or `['momentum', 'curve', 'spring']`. A combination nobody declares goes to the next stronger method, even when each part alone is covered. Interactions are found where they occur: the draft's intent records the mechanics of each section, and two mechanics within reach of each other (a spring launching onto a moving platform, momentum carried off a curve into a spring) count as a combination. By default, an undeclared combination of two or more physical mechanics means simulation. With no simulator, the level is **uncertain**, and the note names the combination.
7. Simulation costs time, so it has a budget per level: the profile's `validation.budgetMs`, by default about 2 s in the editor. Within the budget its verdict counts; past it, the level is **uncertain**.

**What this gives for each reference:**

| Reference | What validates its levels |
|---|---|
| Mario | `layout` + `checker` + `cell_solver` (today) |
| Puzzle | + `puzzle_needed` (today) |
| Celeste | `cell_solver` with dash and wall-jump moves where the moves cover the room, otherwise `input_search` |
| Lode Runner | `cell_solver` with dig moves and refill timing (enemy timing makes some levels uncertain), plus `grid_bot` |
| Sonic | `layout` + `track_bot` (no table or moves for momentum) |
| Hollow Knight | `progression` across rooms + each room by its own movement's validators |

---

## 9. The design references as architectural test cases

**The rule:** no module, file or setting is named after a game. Each reference is a **preset** (data) plus **acceptance tests**, and every capability it needed is a reusable module that other presets can select. A slice that needs a change outside its own new modules has found a flaw in the foundation, and the flaw is fixed there.

| Reference | Demonstrates (reusable modules) | Its acceptance test |
|---|---|---|
| Mario | `arcade` locomotion; boxes, one-ways and ramps; follow camera; core + blocks kits; `sections` generator; `stages` progression; `checker` + `cell_solver` validation | Today's classic sweep, run through the interfaces, gives identical levels (golden hashes) |
| Puzzle | Object-contributed moves and state (crates, plates, keys); `puzzle_needed` | Today's puzzle sweep, identical, through the interfaces |
| Celeste | Dash and WallJump/Climb abilities; room zones with transitions; `challenge_rooms`; `input_search` | Generated rooms solvable only with the dash (removing it fails validation); the bot clears them |
| Super Meat Boy | Arcade tuning (momentum in the air); instant retry; hazards on paths; the same `challenge_rooms` with other settings | The same generator with Meat Boy's preset gives different rooms (different reach), all validated |
| Lode Runner | `grid` locomotion; Dig + HangRope; stateful cells; path-finding chasers; `grid_stage`; dig moves | Stages winnable only by digging; chasers trapped in holes in play |
| Sonic | `surface` locomotion; height-profile geometry and loops; velocity look-ahead; `track`; `track_bot` | A loop is gone round at speed and falls off when slow; tracks validated by the bot on both roads |
| Donkey Kong | `committed` locomotion; girders as height profiles; a rolling hazard that takes ladders; a spawner; `arcade_stage` | Stages validated with fixed arcs; barrels roll down the girders in play |
| Mega Man | Room zones (reused from Celeste); weapons; bosses (an arena zone, locked doors, phases); `room_stage`; `stage_select` | A stage of rooms ends in a boss arena that locks; a weapon from a boss carries to the next stage |
| Hollow Knight | `world` generator and progression; persistent state; ability gates; melee and pogo abilities; a map | Every generated world passes the progression solver; the world can't be finished without each gating ability |

**Hybrid acceptance tests (architectural criteria, not F1):** at least these, with genuinely different systems working together, each built from modules the references introduced, with no code for the combination itself:

| Hybrid | Movement | Camera | Generator | Progression |
|---|---|---|---|---|
| Momentum Metroidvania | `surface` | look-ahead + room zones | `world` | ability gates |
| Precision movement in rooms with bosses | `arcade` + Dash + WallJump | room zones | `room_stage` | `stage_select` + bosses |
| Digging puzzles | `grid` + Dig | room lock | `grid_stage` with puzzle objects | `stages` |

Each must pass `checkProfile`, generate validated content (with the combination-aware validation of §8.4), and be played through by its simulator. These are added to the roadmap after the slices they depend on, and the architecture isn't considered done without them.

**Second family** (the engine's other starters, kept working through the same interfaces): top-down adventure, RPG, roguelike, tactics, isometric, shooter. Their acceptance tests are the existing tests, unchanged, with each starter becoming a preset.

---

## 10. Hybrids and compatibility

**Presets are starting points.** After a game is made, its profile is its own: each system's module and settings can be changed on its own (by hand in a profile panel, or by prompt with a `set_game_profile` operation).

**Compatibility is checked from the declarations** (`requires`, `provides`, `fallback`), not from a list of allowed combinations:

```ts
type Compatibility = { state: 'ok' } | { state: 'degraded'; notes: string[] } | { state: 'incompatible'; reasons: string[] };
function checkProfile(p: GameProfile): Compatibility;
```

1. Every `requires` tag of every selected module must be `provided` by another selected module, or by the engine core.
2. An unmet tag that has a `fallback` is **degraded**: it works, and the fallback is said ("height-profile ground will be treated as square cells by grid movement").
3. An unmet tag with no fallback is **incompatible**: the change is refused, with the reason and what would fix it.

**Examples:**

| Hybrid | Result |
|---|---|
| Sonic movement in a Metroidvania world: `surface` + `world` + room camera | **ok, at a cost**: `world` needs each room validated, and `surface` provides only `reach:simulator`, so rooms are validated by the track bot. Slower generation, but sound |
| Celeste movement in Mega Man rooms: `arcade` + Dash + WallJump + `room_stage` + room zones | **ok** |
| Lode Runner digging in a puzzle stage: `grid` + Dig + puzzle kit + `grid_stage` | **ok**: crates and plates contribute their moves to the dig solver |
| Grid movement over curved ground: `grid` + height-profile geometry | **degraded**: curves count as full cells |
| Momentum movement with turn-based time: `surface` + `turns` | **incompatible**: `surface` requires `time:realtime` |
| A top-view game with the `track` generator | **incompatible**: `track` requires `view:side` |

---

## 11. Mario and puzzle through the interfaces: verified, and the work they need

They work today, but not through interfaces. I checked the code paths they use:

| Today | Where | Through which interface | Stage |
|---|---|---|---|
| Starter chosen by `settings.gameType`, only `platformer` or `topdown`. RPG, roguelike and isometric games are saved as `topdown`, with no record of which starter they came from | `factory.ts`, `rpgStarter.ts`, `roguelikeStarter.ts`, `isometricStarter.ts`, `persistence.ts` | Kits + presets; migration infers the preset from the starter objects' `metadata.starter` names | F1 |
| Genre and theme in `levelProfile`; builder by genre | `levelGen/profile.ts`, `build.ts` | Profile → generator `sections` with its genre setting | F1 |
| Generator internals: floors, sections, `GENRE_BUILDS` | `generate.ts`, `genres.ts` | `Generator` interface (F1 registers it; F6 moves the rest behind it) | F1 / F6 |
| Movement: `Runtime.control` with `platformer` and `topdown` branches; ramps, ladders, ledges, swimming, climbing inside it | `runtime.ts` | `arcade` and `topdown` locomotion; DoubleJump and LedgeGrab as abilities | F2 |
| Collision: box lists built inside the runtime (`staticSolids`, `slopes`, `oneWays`, `ladderTops`); `moveAndCollide` | `runtime.ts`, `physics.ts` | `GeometryQuery` over box, one-way and ramp kinds | F3 |
| Reach: `jumpTable` → `Limits` | `reachability.ts`, `limits.ts` | `ReachDescription.table` from the `arcade` model | F4 |
| Solver moves hardcoded (walk/fall/jump/climb/swim/spring/teleport/push), state as fixed bit fields | `solver.ts` | `MoveRule`s from the locomotion model and from objects (springs, teleporters, crates, keys, plates) | F4 |
| Roles: a fixed `FITS` list | `roles.ts` | Kit role declarations; `FITS` stays as the fallback | F1 (declarations) |
| Camera: one follow with fixed look-ahead and dead zone, per level | `camera.ts`, `model/camera.ts` | The `follow` behaviour in the pipeline | F5 |
| AI: fixed guide text; `set_level_profile` | `guideSections.ts`, `operations.ts` | Module descriptions from the profile; `set_game_profile` (with `set_level_profile` kept as a shorthand) | F1 |

**Each move is proven by identical behaviour:**
- golden hashes of generated levels and new projects, recorded before the change;
- every existing unit and browser test unchanged.

That is the "no new features, real work" part of the foundation: Mario and puzzle are the first users of every interface.

---

## 12. F1, precisely, and its tests

**F1 does:**
1. **`GameProfile`** in `settings.profile` (schema, format version 15, migration), with a section for each system: view, time, movement, geometry, camera, kits, generator, progression, validation, theme. `levelProfile` and `gameType` are migrated into it; `gameType` stays readable for old code until F2 and F3 move it.
2. **`Registry<Module>` and `Module`** (§7.7). The existing implementations are registered as modules that *describe and point to* today's code, without moving it yet:
   - views: side, top, iso;
   - time: realtime, turns;
   - locomotion: arcade, topdown;
   - geometry: box, one_way, ramp;
   - camera: follow;
   - kits: one per existing starter set, with role declarations;
   - generators: `sections` (genre setting classic/puzzle), `dungeon`;
   - progression: `stages`;
   - validators: layout, checker, cell_solver, puzzle_needed.
3. **Presets as data:** platformer-classic, platformer-puzzle, top-down, RPG, roguelike, isometric.
4. **New game from a preset:** the starter chooser makes games through presets (kits → objects, locomotion → the player's controller settings), so starters, and with them the presets, are the way games are made.
5. **Dispatch through the profile:** New level / Regenerate / Variation, "more levels" and `generate_level` find the generator via the profile; the level ideas read the profile.
6. **`checkProfile`** compatibility (§10).
7. **Editing:** `set_game_profile` (AI and command), undoable; a small profile panel in the Game card (each system: its module, with compatible choices only).

**F1 doesn't:** move movement, physics, camera or solver code (F2–F5), or add new gameplay. Its value is that every later stage plugs in instead of special-casing, and that the profile shows and edits what a game is made of.

**Tests, one or more for each of your points:**

| Requirement | Test |
|---|---|
| Existing games can use the profile system | Saved projects of every starter (fixtures written by today's code, before the change) load with the right preset inferred (classic, puzzle, top-down, RPG, roguelike, isometric); their levels play as before (runtime test on the fixtures) |
| Starter sets and generation unchanged | Golden snapshots: a new game from each preset has exactly the definitions, components and scripts of today's `createProject` / `createRpgProject` / …; the classic and puzzle sweeps through the profile give byte-identical operations to today's direct calls (hashes recorded before the change) |
| Different profiles select different implementations | Classic vs puzzle profile → different generators (`madeBy.generator`); a test-only generator module registered and selected by a profile is the one New level uses; the locomotion section selects `arcade` vs `topdown` and the new game's player gets that controller |
| Profiles can be saved, loaded and edited | Round trip through save/load (schema); `set_game_profile` changes one system, keeps the rest, undoes in one step; an incompatible edit is refused with its reason; the AI's operation goes through the same check |
| Backward compatibility | All existing migration tests; a game from every format version up to 14 loads; a game without a profile gets one inferred and nothing written until changed (as `levelProfile` today); every existing unit and browser test passes unchanged |
| Combining compatible modules | `checkProfile` table tests (§10: ok / degraded / incompatible); a hybrid preset (side view + `arcade` + platformer and puzzle kits + RPG kit) makes a game with all three kits' objects, no duplicate roles, and builds validated levels |

**Size:** about one stage of the size of the level-builder stages. It ends with the profile panel visible in the editor, so the foundation is something you can see and use, not only code.

---

## 13. Progress

### F1 — done (awaiting review before F2)

**What exists now:**

| Piece | Where | What it does |
|---|---|---|
| Profile | `engine/profileSchema.ts`, `settings.profile` (format 15) | View, time, movement (model + abilities), geometry, camera, kits, generator (+ settings), progression, theme; module ids are plain strings, so a game naming an unknown module still loads |
| Module registry | `engine/module.ts` | One `Module` shape for every system (requires / provides / fallback tags, `pointsTo` while the code hasn't moved) and one `ModuleRegistry` |
| Today's modules | `engine/modules.ts` | Views `side` / `top` / `iso`; time `realtime` / `turns`; locomotion `arcade` / `topdown`; abilities `double_jump` / `ledge_grab`; geometry `box` / `one_way` / `ramp`; camera `follow`; kits `platformer` / `topdown` / `rpg` / `roguelike` / `isometric`; generators `sections` / `dungeon`; progression `stages`; validators `layout` / `checker` / `cell_solver` / `puzzle_needed` / `route_bot` |
| Presets (data) | `engine/presets.ts` | `platformer`, `classic-platformer`, `puzzle-platformer`, `topdown`, `rpg`, `roguelike`, `isometric` |
| Profile logic | `engine/profile.ts` | Profile inferred for games without one (from their objects, never written); compatibility check; new game from a profile or preset (kits merged without repeating a part); `setGameProfile` (checked; applies movement, gravity for a view, kits added) |
| Kit recognition | `engine/infer.ts` | Which kit (preset) a game was made from, by its objects' names: data only, so loading a game (and the exported player) doesn't need the starter sets; a test checks it against every kit |
| Kit roles | `engine/kitRoles.ts` | The level-builder part each kit object plays, declared; `findRoles` counts a declaration as well as what the object is |

**What goes through the profile now:**
- New games (the starter chooser and the AI's switch_starter make games from presets).
- The level builder (New level / Regenerate / Variation, "more levels", generate_level find the generator from the profile).
- `set_level_profile` (it writes the profile).
- The AI's context (`game.profile`; with whole-game requests, also the choices and presets).
- The new `set_game_profile` operation.
- The **Game profile** dialog (project menu).

**Still pointing to old code**, to be moved by the stages named (this is the checklist §5 asks for; the test "modules that only point to old code…" fails if one loses its stage):

| Module | Old code | Moves in |
|---|---|---|
| locomotion `arcade`, `topdown`; abilities `double_jump`, `ledge_grab`; time `turns` | `Runtime.control`, `walkTopDown`, ledge code; `TurnKit` | F2 |
| geometry `box`, `one_way`, `ramp` | `physics.ts`, the runtime's box lists | F3 |
| validators `layout`, `checker`, `cell_solver`, `puzzle_needed`, `route_bot` | `reachability.ts`, `solver.ts`, `generate.ts`, `routeBot.ts` | F4 |
| camera `follow` | `runtime/camera.ts` | F5 |
| generators `sections`, `dungeon`; progression `stages` | `generate.ts` and its layouts, `dungeon.ts`, next_level / go_to_level | F6 |

**Known limitations of F1:**
- **Not every system acts yet.** View, movement, kits and generator act on the game. Time, geometry, camera and progression are recorded and checked, but their code doesn't yet read the profile: camera settings stay per level, and the turn kit runs by scripts, as before. That is F2–F6.
- **The generator's genre without a look:** a profile can now name a genre with no theme chosen (presets do). It counts as chosen, while the theme is still worked out from the game, as before.
- **`gameType` stays** in settings, read where the old code reads it, until F2/F3 move that code.
- **Kits added to an existing game:** objects that repeat a name or a part already in the game are left out. A kit taken away doesn't remove objects.
- **Size:** the editor page grows by about 27 KB (3.571 → 3.598 MB). The exported player is unchanged in what it carries. A first build pulled every starter set into the player through the migration; recognising kits by name fixed it.
- **AI cost:** the profile line adds about 230 characters to each request's context. The instructions sent with every request stay under their 120,000-character budget: the new operation's description was paid for by trimming wordy examples elsewhere.

---

# Part III: a general-purpose engine — principles, the cross-genre regression suite, and F2

## 14. Principle: a general-purpose engine, with no regression in any genre

Platformers are a test family, not the shape of the engine. These principles apply to **every** later stage:

1. **No genre gets worse.** Games PXLBuilder already makes keep working as before:
   - platformers;
   - top-down adventures, RPGs, roguelikes, isometric games;
   - space shooters;
   - falling-block puzzles (Tetris, Columns, Dr. Mario);
   - mining games (Motherload-like);
   - grid physics puzzles (Boulder Dash-like).
2. **No abstraction assumes a platformer.** Nothing may assume there is a player, that it walks on platforms, that there is gravity, or that levels are made of floors. Each system must allow "nothing of this kind here":
   - **Movement:** many games have no engine-moved player at all. A Tetris board moves *groups* of blocks; a Boulder Dash hero steps a square at a time by script.
   - **Time:** realtime, turns, or fixed ticks (`every 0.1 s` handlers).
   - **Geometry:** boxes, or cells on a board.
   - **Camera:** following, or still.
   - **Level generation:** none (the AI or the user makes the board), or a random dungeon, or sections.
3. **Fundamentally different games get their own implementations** where they need them, rather than being forced into shared shapes for uniformity. A falling-block game's movement *is* its script statements (`spawn … tag`, `fits`, `move_group`, `turn_group`, `count_in`). The profile names that model; it doesn't pretend the board is a character.
4. **Refactoring a shared system means regression tests for every genre that depends on it.** In particular, the cross-genre regression suite (§15) runs unchanged before and after.
5. **Representative games of every genre are in the golden and acceptance tests,** not only platformers.
6. **The categories are kept under review.** Each stage asks whether the systems and interfaces still describe every game PXLBuilder makes.

**How the games outside platformers are actually made today** (and so what the architecture must keep supporting):

| Game | Made from | What "moves" it |
|---|---|---|
| Space shooter | Top-down starter; the ship's Shooter (key) and StayOnScreen; enemies with Health, Shooter (auto) and the ready-made Swooper script; moving stars | The top-down controls (the ship); scripts (enemy flights) |
| Tetris / Columns / Dr. Mario | Top-down starter (no gravity); a Board object whose script spawns groups of blocks, checks `fits`, `move_group`, `turn_group`, locks them, clears full rows (`count_in`) | Script statements on groups; ticks (`every`) |
| Boulder Dash | Top-down starter; the player's grid-move script (`key`, `glide_to`, `thing_at`; Character Controller speed 0); dirt dug by script; boulders that fall by script | Scripts, one square at a time |
| Motherload-like mining | A side view with gravity; the player's own digging script (`thing_at` below and beside, `remove`), fuel and cargo as script variables | The platformer controls plus a digging script |
| RPG, roguelike, tactics | Their starters; turn scripts (`start_turns`, `end_turn`); RPG battles in a level of their own | Turn scripts; the top-down controls between turns |

**Review of the system categories against these:**
- **Scripts and rules are a system in their own right.** For most non-platformer games, the gameplay *is* the scripts. The profile gets a `scripted` locomotion model: the engine doesn't move the player, its scripts do. The engine's ready-made scripts are part of the object kits.
- **"Board" games:** falling blocks, matching, Boulder Dash. They need a cell-based geometry kind (`cells`: a board of squares that scripts read and change), separate from platformer tiles. It is planned with F3's stateful cells, and serves Lode Runner too.
- **Time also has `ticks`:** fixed-rate updates driven by scripts. Today these games are realtime with `every` handlers, and that stays valid.
- **A rules / HUD system** (score, lives, game over) is shared by nearly every genre. Today it is scripts and the built-in display. It's noted here as a possible later module; there's no change in F2.

## 15. The cross-genre regression suite

A permanent set of representative games (`src/regression/`), run with every unit-test run and every stage. Each game is:
- built the way PXLBuilder builds it: the starter or preset, the guide's way of making it, the level builder where there is one;
- then **played**: inputs over time on the real runtime.

Each game checks its *defining mechanics*, not just that it loads. Each also records a **trace**: the positions of what moves, and the game's key variables, over the play. The trace's fingerprint is golden: a refactor must leave it identical, or the change must be explained and approved.

| Family | Game | Built as | Defining mechanics checked | Status |
|---|---|---|---|---|
| Traditional platformer | Mario-style | The platformer preset; a level from the classic level builder | Running, jumping a gap, stomping an enemy, ? block coin, reaching the goal (route bot) | Playable now |
| Momentum platformer | Sonic-inspired | (needs `surface` movement, V3) | Speed builds downhill, loop at speed | **Pending**: marked to-do, with the checks written out |
| Precision platformer | Celeste-inspired | The platformer preset + WallJump + Dash (F2) | A gap only a dash crosses; a shaft only wall jumps climb; the dash refills on landing | Playable after F2 |
| Grid puzzle | Tetris | Top-down starter; the falling-block Board script (guide recipe) | A piece moves as one, stops at walls, locks, a full row clears and what is above drops | Playable now |
| Matching puzzle | Dr. Mario | Top-down starter; a Board script: viruses, a two-colour pill, four in a line clears | The pill falls and is steered; four of a colour in a column clears (viruses too); the rest stays | Playable now |
| Shooter | Space shooter | Top-down starter as the shooters guide builds it | Holding fire keeps firing; a shot destroys a saucer; saucers fire back; the ship stays on screen | Playable now |
| Mining | Motherload-inspired | Platformer preset; a digging script; fuel and cargo variables | Digging down through dirt; rock can't be dug; ore collected adds cargo; fuel runs down | Playable now |
| Physics puzzle | Boulder Dash | Top-down starter; the grid-move script; boulders that fall by script; diamonds | Digging dirt; a boulder falls when the dirt under it goes; diamonds collected; walls stop the player | Playable now |
| (Existing starters) | Top-down, RPG, roguelike, isometric | Their presets (F1 fixtures) | Load, run, move; the RPG's and roguelike's own tests (battles, turns) | Covered by F1 fixtures and the existing runtime tests |

**Growing the suite:**
- The hybrid acceptance games (§9) join it as their slices land.
- Each reference game (Lode Runner, Donkey Kong, Mega Man, Hollow Knight) joins as soon as it is playable.
- A pending entry stays visible as a to-do test, never silently absent.

## 16. F2: movement models and abilities — design

**Goal:** the engine's movement code becomes **locomotion models** behind one interface, with **abilities** composed on top. The architecture must take later models without being rewritten:
- `surface` (momentum, ground-following),
- `committed` (fixed jump arcs),
- `grid` (cell-to-cell),
- `scripted` (scripts move it),
- models nobody has thought of yet.

### 16.1 The interfaces (as code)

```ts
/** What a model may ask of the world and the runtime: nothing else. (F3 replaces the collision questions with GeometryQuery.) */
interface MovementHost {
  ladderAt(e): Ladder | null;  isOnFloorBelowLadder(e): boolean;  standOn(e, ladder): void;
  onJumpThrough(e): boolean;
  tryGrabLedge(e, dir): void;  hang(e, input, dir): boolean;
  wallBeside(e, dir): boolean;                 // solid right beside it (wall slide / wall jump)
  isoView(): boolean;                          // keys follow the screen in an isometric view
  ownsPart(e, part): boolean;                  // a script took this part over (engine parts)
}

interface MovementContext { e: RuntimeEntity; input: InputView; dt: number; host: MovementHost }

interface LocomotionModel {
  id: string;                                  // the Character Controller's `movement` value it answers to
  step(ctx: MovementContext, abilities: AbilityHooks): void;
}

/** Abilities hook into a model at named points; a model calls the points it has. */
interface Ability {
  id: string;
  component: string;                           // the component that gives it (DoubleJump, LedgeGrab, WallJump, Dash)
  worksWith: string[];                         // locomotion ids
  /** Before the model's own movement: may take over this step entirely (a dash in progress). */
  override?(ctx): boolean;
  /** Jump pressed with no ground jump possible: may do its own (double jump, wall jump). */
  airJump?(ctx): boolean;
  /** After the step's movement and jumping (ledge grab, wall slide). */
  after?(ctx): void;
  /** On the ground: refill (dashes, air jumps). */
  grounded?(ctx): void;
  /** The states it adds to the motion snapshot ('dashing', 'wallSliding'…). */
  states?(e): string[];
}

/** What every model publishes, whatever its insides: for the camera, animation, scripts, enemies, validation. */
interface MotionSnapshot {
  velocity: Vec2; facing: 1 | -1; heading: Vec2 | null;
  states: string[];   // grounded | airborne | climbing | hanging | swimming | wallSliding | dashing | …
  intent: { x: number; y: number; jump: boolean };
}
```

- **The model registry:** the runtime looks the model up by the Character Controller's `movement` value (`platformer` → `arcade`, `topdown` → `topdown`). A new model is a registered object plus a new value for that field. Nothing in the runtime changes.
- **Abilities** are the existing components (DoubleJump, LedgeGrab) and new ones (WallJump, Dash). An object has an ability by having its component, the same way it is edited today. The profile's `movement.abilities` lists the game's abilities. Adding one in the profile gives the player its component; removing it takes the component away.
- **Script take-over** (`takesOver`: running, jumping, climbing, ledge_grab) works exactly as now: the models ask `host.ownsPart`.
- **The motion snapshot** is published by the runtime for every moving entity (`runtime.motion(e)`). F2 doesn't change how the camera or animation read it (F5 and later); it tests what it says.

### 16.2 New abilities in F2

- **WallJump** (arcade): sliding down a wall while pressing toward it, slower (`slideSpeed`); Jump pushes off the wall, up and away (`jumpX`, `jumpY`), with a short lock-out of steering back toward the wall (`lockTime`).
- **Dash** (arcade): press Dash (the `fire` action, or a key of its own via Controls) to shoot in the held direction (`directions`: 8, 4 or horizontal) at `speed` for `duration` seconds, gravity off meanwhile. It has `charges` in the air and refills on landing (`refillOnGround`). States: `dashing`.

Each declares in the module registry what it requires: `locomotion:arcade`. The profile's compatibility check therefore refuses a top-down game with WallJump, with the reason.

### 16.3 F2 tests (requirements for "done")

1. **Movement unchanged:** golden traces recorded **before** the refactor, for:
   - running and stopping;
   - jumps (full and short);
   - coyote time and jump buffer;
   - double jump;
   - ledge grab and climbing up;
   - ladders up, down and off the top;
   - swimming strokes and leaving the water;
   - drop-through platforms;
   - ramps up and down;
   - springs;
   - walking top-down, including isometric keys;
   - scripts that took over running or jumping.

   Each is replayed after the refactor and must match frame for frame.
2. **The cross-genre regression suite (§15):** every playable game's trace is identical before and after.
3. **All existing tests unchanged** (unit and browser).
4. **New abilities through the architecture:**
   - wall slide, wall jump and dash tested in play, including the dash refill and a script reading their states;
   - the Celeste-inspired regression game playable;
   - compatibility: WallJump with top-down movement is refused;
   - profile edits add and remove the ability's component.
5. **Extensibility:** a test-only locomotion model is registered and selected by an object's `movement` value, and a test-only ability hooks in. Neither needs a change to the runtime.
6. **The motion snapshot:** states and velocity are correct across models and abilities.

## 17. Progress

### F2 — done (awaiting review before F3)

**What moved, and what is new:**

| Piece | Where | What it is |
|---|---|---|
| Movement interfaces | `runtime/movement/types.ts` | `MovementHost`, `MovementContext`, `LocomotionModel` (`step`, `states`, `floats`, the `movement` values it answers to), `Ability` (hooks `override`, `grounded`, `steer`, `airJump`, `after`, `states`, `gravity`), `MotionSnapshot` |
| `arcade` model | `runtime/movement/arcade.ts` | The engine's platformer movement, moved out of `Runtime.control`: running, jumps (coyote time, buffer, short hops), ladders, swimming, drop-through, hanging; abilities called at its hook points |
| `topdown` model | `runtime/movement/topdown.ts` | Top-down and isometric walking, moved out of `Runtime.walkTopDown` |
| Abilities | `runtime/movement/abilities.ts` | **Double jump** and **ledge grab** (moved out of the movement code); **wall jump** (with wall slide) and **dash** (new components WallJump, Dash) |
| Registries | `runtime/movement/index.ts` | `registerLocomotion`, `registerAbility`; a model is chosen by the Character Controller's `movement` value, abilities by the components a character has |
| Runtime | `runtime.ts` | `control()` is now a lookup (model and abilities); the movement host; `motion(e)` (the snapshot); gravity and "floats" asked of the model and abilities, not of `movement === 'topdown'` |
| Scripts | `scripts.ts`, `language.ts` | `self.dashing`, `self.wall_sliding` (read from the motion states) |
| Profile | `engine/modules.ts`, `engine/profile.ts`, `engine/infer.ts` | Ability modules `double_jump`, `ledge_grab`, `wall_jump`, `dash`, each requiring `locomotion:arcade`; adding or removing one in the profile adds or removes the player's component; a game's worked-out profile lists the abilities its player has |
| Editor and AI | Game profile dialog; topic `precision_moves` | Abilities as checkboxes; the AI is told about WallJump and Dash when a request is about them (the instructions sent with every request carry only a pointer) |

**Decisions to review:**
1. **Ladders, swimming, drop-through and hanging stay part of `arcade`,** not separate abilities. They are what that model has always done, and they read the model's own state. They could become abilities later, when another model needs them (a `grid` model climbing ladders, for example).
2. **Abilities are components, as before.** DoubleJump and LedgeGrab already were; WallJump and Dash follow. The profile's ability list and the components are kept in step by `setGameProfile`. A component added by hand outside the profile shows in the worked-out profile only while the profile isn't stored.
3. **Time `turns` moved to F6** (it was listed for F2). The turn kit is time and progression, not movement.
4. **The Dash key defaults to X (`fire`),** the same key a player's Shooter uses. A game with both should set the dash to E (`key: "interact"`) or change its Controls. Nothing resolves the clash automatically yet.
5. **The new abilities can't yet be taken over by a script** (the engine-part mechanism has no ready-made "Wall jump" or "Dash" script). Scripts can read their states and change their settings.

**What still depends on old code** (for the coming stages):
- **F3:** the movement host still answers through the runtime's own collision code: `ladderAt`, `hang`, `tryGrabLedge`, `standOn`, `onJumpThrough`, `wallBeside`, the box lists. F3 puts these behind `GeometryQuery`.
- **F4:** the route solver and the route bot know nothing of wall jumps or dashes. Generated levels never use them yet, and the Celeste-inspired room is played by its own snapshot-reading bot.
- **F5:** the camera doesn't read the motion snapshot yet.
- **Animation:** `SpriteStates` situations don't yet include `dash` or `wallSlide` looks.
- **Profile systems:** time, geometry, camera and progression are still recorded but not yet acted on (as after F1).

### F3 — done (awaiting review before F4)

**What moved, and what is new:**

| Piece | Where | What it is |
|---|---|---|
| Geometry interface | `runtime/geometry/types.ts` | `GeometryQuery` (`solidAt`, `probe`, `wallBeside`, `cell`, `version`), `Surface` (point, normal, angle, curvature, kind, friction), `Slope` (a ramp of any rise: `lo`→`hi` of its square), `Ladder`, `CellInfo` |
| Collision world | `runtime/geometry/world.ts` | `CollisionWorld`: the shape lists (walls and floors, jump-through tops, slopes, ladders and their tops) moved out of the runtime with every question asked of them: the rebuild, `besideRamps`, `rampUnder` (was `onRamp`), `ladderAt`, `floorIn`, `onJumpThrough`, `wallBeside`, `solids`, `sweep` (`moveAndCollide` behind the interface). New: `probe`, cells |
| Runtime | `runtime.ts` | `this.world`; the runtime's collision methods are now one-line calls into it; the movement host answers through it |
| Ramp shapes | `core/model/ramps.ts` | `rampOf(shape)`: each ramp shape's direction and rise, read by the runtime, renderer, level map, level solver, roles and level ideas (no more `shape === 'slopeRight'` checks there) |
| Gentle slopes | Collider shapes `slopeRightLow`, `slopeRightHigh`, `slopeLeftLow`, `slopeLeftHigh` | Half a square up per square (26.6°); a Low and a High side by side make a slope two squares long. The solver walks ramps that carry on from each other as one slope |
| Cells | `world.cell(col, row)`, `world.hasIn` | A grid square: solid or not, dug or not (until when), and the tags of what is in it. Boards (falling blocks, matching) can ask a square instead of searching every object |
| Digging | `Runtime.dig`, statement `dig`, functions `dug_at`, `in_cell` (topics `digging`, `falling_blocks`) | A tile tagged `diggable` is dug out for some seconds (not solid, not drawn), then fills in; whatever is inside dies (a character comes back at its start) |
| Profile | `engine/modules.ts`, `engine/presets.ts` | Geometry modules `box`, `one_way`, `ramp` (v2: gentle slopes too) no longer point to old code; new module `cells` (any view), in every preset |
| Regression | `regression/games/digging.ts` | **Lode Runner-inspired**: the player digs as a guard walks at it, the guard falls in and dies when the brick fills in, the player walks over it to the goal (golden `49e7d607b8436a97`) |

**Unchanged:** every F1 and F2 golden (8 games, 17 movements, 5 starters, 3 levels), every existing unit and browser test.

**Decisions to review:**
1. **Gentle slopes are new ramp shapes, not a new Collider field.** Every Collider stores every field, so a new field would change every saved game and every starter. New enum values change nothing that exists. All ramp checks now go through `rampOf`, so adding a shape (a third of a square, say) is one table entry.
2. **The collision world keeps boxes and straight slopes.** Curved ground (loops, quarter pipes) is the height-profile geometry of slice V3 (Sonic). It goes behind the same `probe`, whose `Surface.curvature` is 0 until then.
3. **`probe` marches the ray in half-pixel steps.** That is exact enough for sensors (the hit point is put back on the face), simple, and fine for a few probes a frame. A real raycast replaces it if profiling ever asks.
4. **Digging lives in cells, not in the tile objects.** A dug tile is taken out of play (as a switch does) and the world remembers which square is dug and until when. A switch or rule that brings the same tile back early is not prevented.
5. **A hole that fills in kills what it traps through the ordinary `die`** ("died" event, death look, respawn delay), so games react as to any death.
6. **`cells` is in every preset's geometry.** It costs nothing until asked. The profile's geometry list is still a declaration: the world answers every shape whatever the list says (as after F1 and F2 for systems not yet driven by the profile).

**What still depends on old code** (for the coming stages):
- **F4:** the route solver and the route bot know nothing of digging, wall jumps or dashes. The level solver (`reachability.ts`) still reads the level's objects itself, not the collision world. Its ramp chains are new, but it doesn't use `probe`.
- **The level generator** places only 45° ramps. Gentle slopes are made by hand or by the AI.
- **Ramp looks:** the ground-matching ramp drawing (`rampBand`) is for 45° ramps only. A gentle ramp is drawn by its own sprite.
- **Scripts' own searches** (`fits`, `count_in`, `thing_at`) keep their spatial index. Boards may use `in_cell`; the regression boards still use the old functions, so their goldens stay identical.
- **Isometric heights** (`isoGround`) and the top-down crawler (`crawl.ts`) still compute their own squares rather than asking `world.cell`.

---

# Part IV: geometry for every kind of game, and F4

## 18. Geometry after F3 review

### 18.1 Registered, selected, supported, active

A game's geometry is decided in four steps. One small table answers all four (`core/engine/geometry.ts`, data only, so the runtime and the exported player read it too):

| Step | Meaning | Where |
|---|---|---|
| **Registered** | A geometry module exists | `GEOMETRY`, registered as modules in `engine/modules.ts` |
| **Selected** | The game's profile lists it | `profile.geometry` |
| **Supported** | Selected, and what it requires is given by the profile's other modules (ramps and jump-through platforms need a side view) | `geometryStatus(profile)` |
| **Active** | What the runtime and the level checker actually do: exactly the supported ones | `activeGeometry`, `gameGeometry(project)` |

**The rule:** no game silently uses geometry its profile doesn't make active.

**What a shape does when its geometry isn't active:** it works in its module's stated lesser way (`without`), in play and in the level checker alike.

| Geometry | When not active |
|---|---|
| `ramp` | A ramp is a box that blocks like a wall |
| `one_way` | A jump-through platform blocks like a wall, from below too |
| `cells` | `dig`, `dug_at` and `in_cell` are refused with a script error |
| `box` | Can't be left out: a profile without it is refused |

**The compatibility report says the same thing.** `checkGame(project)` is the profile check plus `geometryNotes`, which lists what the game's objects use that isn't active and what happens instead. It is shown in the Game profile dialog and given to the AI (`context.game.works`). Tests check that the runtime, the level checker and the report agree, for ramps, jump-through platforms and cells.

**Two answers that must match:**
- The light answer uses the convention that a module provides `kind:id`.
- The registry's answer uses the tags each module really provides.

A test compares the two for every preset and several variants.

**Old games:**
- Format v16 adds `cells` to profiles stored before cells existed.
- Games with no stored profile get it from their preset.
- So no existing game changes how it plays.

**One deliberate behaviour change:** before this, a ramp or jump-through platform in a top-down game blocked nothing. It now blocks like a wall, which is what the compatibility check had always said.

**Still a declaration only:** geometry is now enforced. The other systems are still only declared and checked: time, camera and progression, until F5 and F6.

### 18.2 Boards and other grid games

Falling-block and matching games (Tetris, Dr. Mario, Columns), Boulder Dash, Sokoban-like and tactics boards need from geometry:

- **The grid:** squares of 32 px on the level's grid, addressed by column and row.
- **What is in a square:** by tag (`cell(col, row).things`, `in_cell(x, y, tag)`), without searching every object.
- **What is solid in a square:** walls of the well (`cell().solid`).
- **Square states:** dug, until when (later: crumbling, filled, claimed).
- **No movement or physics assumed:** a board's pieces have no Collider or PhysicsBody and move by script, a square at a time. Nothing in the cell interface needs a side view, gravity, a locomotion model or a reach description.
  - `cells` requires nothing.
  - Presets for boards are top-down and select `box` and `cells`.
  - A board game's validation is the layout check only. Reach validators are never chosen for it (§19.4).

**How it relates to the scripts' own searches:**
- `fits`, `fits_turned` and `count_in` keep their own spatial index for now.
- They ask the same thing a board asks of cells: is a square free, and how many of a tag are in a row.
- **Planned:** answer them through `world.cell` (with the occupancy index the world already builds each step), once the regression boards' goldens can be compared before and after. This is listed under shared spatial queries below.
- The Tetris regression already checks that `in_cell` agrees with the pieces' squares.

### 18.3 Dug tiles: the refill rule

A dug tile comes back **only through its square**: its own time running out, or the level starting again.
- A switch or rule that shows or hides things never touches it (it isn't hidden by a switch).
- A `respawn` aimed at it is refused.

When the time is up, the `dig` statement's `fill` decides what happens. It is the same for every thing: the player, enemies, crates.

| `fill` | What happens |
|---|---|
| `trap` (the default, Lode Runner's rule) | Anything moving and solid with its middle inside the square dies, as a hit that ends its health does: the `died` event, the death look, a character back at its start, anything else gone. Pick-ups and things that don't block are left alone |
| `wait` | The square fills in only once nothing moving and solid is inside. No one is caught |

No other path kills something with a filling square.

### 18.4 Geometry work still open (tracked)

| Work | Where it belongs | State |
|---|---|---|
| Curved surfaces and loops (height profiles, `Surface.curvature`) | V3 (momentum) | Not started; behind `probe` |
| The level generator placing gentle slopes | F6 (generator interface) | Not started; patterns use 45° ramps only |
| Ramp rendering: ground-matching drawing for gentle ramps | Renderer, with V3 | Not started; gentle ramps use their own sprite |
| Shared spatial queries: `fits`, `count_in` and `thing_at` through `world.cell` and one index | After F4, with the board goldens | Planned (§18.2) |
| Isometric heights (`isoGround`) and the top-down crawler (`crawl.ts`) asking `world.cell` | F5–F6, or with a grid locomotion model (V2) | Not started |
| Crumbling and other stateful cells | V1 | Not started; `cells` holds the state |

## 19. F4: the reach model and pluggable validation

### 19.1 What F4 must not change

Before anything moved, `regression/validation.test.ts` pinned goldens of:
- **What validation says about every family:**
  - games: Mario-style generated, stomp and block, Tetris, Dr. Mario, space shooter, mining, Boulder Dash, Celeste-inspired (with and without abilities), Lode Runner-inspired;
  - starters: top-down, RPG, roguelike, isometric;
  - for each: the level checker's verdict, the win, layout and start checks, and the editor's reach problems.
- **The level builder's sweeps:**
  - classic: seeds 1–6 at difficulties 2 and 4;
  - puzzle: seeds 1–6 at difficulty 3;
  - for each level: what was built, whether it validated, its attempts and notes, and the route solver's full route.

These are identical after F4, with all earlier goldens. **The one deliberate change** is to the editor and AI path (§19.4), and only for players with abilities the jump checker doesn't model.

### 19.2 Reach descriptions (`core/reach/reach.ts`)

`reachOf(components, gravity)` is what a player's movement setup publishes:

| Part | `arcade` model | `+ WallJump` | `+ Dash` | `topdown` model |
|---|---|---|---|---|
| `table` | Today's `jumpTable` (double jump and ledge grab included) | Same | Same | None |
| `limits(d)` | The builder's `Limits` from the table (`playerLimits` now reads this) | Same | Same | None |
| `moves` | `ARCADE_MOVES`: walk (with ramps, springs, pushing crates), climb, swim, jump, teleport | + `wall_jump` (holding walls, sliding, kicking off) | + `dash` (a jump and a dash at its top: further across, or higher) | None |
| `simulator` | `route_bot` | `route_bot` | `route_bot` | None |
| `covers.table` | The arcade mechanics | Not `wall_jump` | Not `dash` | — |
| `approximate` | — | `wall_jump` | `dash` | — |

**Ability moves are worked out from the component's own settings,** kept under the estimate as the jump table is:
- wall jump: rise from `jumpY` (or the jump), distance from `jumpX`;
- dash: cells from `speed × duration`; up only with four or eight directions.

### 19.3 The route solver and its move rules (`levelGen/moves.ts`)

The solver (`levelGen/solver.ts`) is now only the search:
- its states: the cell, keys, levers, crates, and a **mode** (standing, or holding a wall on the left or right);
- the world those change: doors, plates.

**Moves come from rules.** Each `MoveRule` has an id, the mechanics it judges, and `successors(state, view)`.
- The arcade rules are the old loop body, moved unchanged and run in the order they always ran. That is why every route and state count is identical.
- A mode is written into a state's key only when it isn't zero, so a level without wall moves searches exactly as before.
- **New:** wall jumps and dashes may end in the goal's cell in mid-air, as touching it does in play. The arcade moves don't do this, so their results are unchanged.

**The route bot (`runtime/routeBot.ts`) plays the same move ids:**
- `BOT_MOVES` lists what it can play, and a route with any other move is skipped, said.
- New steps: `wall_slide`, `wall_jump` (press into the wall until sliding, jump, steer, press into the next wall) and `dash` (jump, dash near the top the way the target is, steer).
- When a take-off jump is held back by a ceiling's corner, the bot now lets go and presses again. This only happens when a jump fails, so the Mario-style golden is identical.

### 19.4 Validators (`core/validation/validators.ts`)

Each validator is a `Validator` with a strategy, a cost, what it needs of the reach description, and `validate(target, verdictsSoFar) → Verdict {pass | fail | unknown, covered, problems, evidence}`. They are registered as modules: requires `reach:<need>`, no `pointsTo`.

| Validator | Strategy | Needs | What it is |
|---|---|---|---|
| `layout` | static | — | winProblems, layoutProblems, startConflicts |
| `checker` | analytical | table | levelReachability. "Can't get to" with abilities the table doesn't cover is **unknown**, not fail |
| `cell_solver` | solver | moves | The route solver with the reach description's moves; gives the route as evidence |
| `puzzle_needed` | solver | moves | Each lever, key, crate and teleporter needed |
| `route_bot` | simulation | simulator | Plays the solver's route on the runtime. A bot that can't do a step proves nothing, so that is **unknown**, not fail |

**Choosing them (`chooseValidators`, §8.4):**
1. `layout` always runs, plus what the builder or the editor requires.
2. Mechanics the table doesn't cover go to `cell_solver` when the moves cover them and there is a grid.
3. Mechanics the moves only estimate also go to `route_bot`.
4. Mechanics nothing can judge here are noted.

**Running them (`runValidators`):** cheapest first.
- The static and analytical checks report together, and no search runs after a problem (exactly the old checkBuilt-then-solver order).
- A route through estimated moves that the route bot didn't confirm leaves the level **uncertain**.

**Through the validators now:**
- **The level builder:**
  - `generateLevel` runs the generator module's validators (`layout`, `checker`, `cell_solver`, and `puzzle_needed` for puzzles).
  - The solver's moves come from the player's reach description.
  - `checkBuilt` is the layout and checker validators.
- **The editor and the AI:** `levelReachProblems` (diagnose, the AI's playability check).
  - For a player with wall jumps or dashes, the checker's "can't get to" is replaced by one note: not checked, since the jump checker can't judge those.
  - Every other game's problems are exactly the old ones; a test compares them for boards, shooters, mining, Boulder Dash and the top-down starters.

**Board and grid games:**
- Their players (or no player) publish no table or moves, so no reach validator is ever chosen for them (tested).
- Their validation is the layout check and the checker's top-down walk, as before.

### 19.5 F4 tests

| Test | Where |
|---|---|
| Validation of every family, and the classic and puzzle sweeps, identical | `regression/validation.test.ts` |
| The arcade reach description equals the old jump table and moves; abilities add their moves and coverage; top-down has none | `core/validation/validation.test.ts` |
| A shaft only wall jumps climb: solvable only with WallJump; the route bot climbs it | same |
| A pit only a dash crosses: solvable only with Dash; the route bot dashes over it | same |
| The Celeste-inspired room: solvable only with both (as the regression bot found by playing); validated by solver and route bot | same |
| A route through estimated moves without the route bot: uncertain | same |
| Selection: classic levels get only their own validators; abilities with no grid are noted; boards and others get no reach validator | same |
| The editor: no false "can't get to the Goal" for a player with abilities; still said without them | same |
| Validators are modules with no `pointsTo`; the bot refuses moves it can't play; routes are reproducible | same |

### 19.6 Still on old code, and limitations

**Still on old code:**
- **The level checker (`levelReachability`)** still reads the level's objects and computes its own arcs from the same jump table. It doesn't ask the collision world or use the move rules.
- **The route bot's steps** are written in the bot, one per move id. A new move needs a bot step written beside the others. The step code itself is not plugged in from the move rule.

**Limitations:**
- **The cell solver needs a cell grid,** which exists for levels the builder makes and for maps (the tests' and the regression suite's). Hand-drawn levels have none yet, so for them, abilities beyond the table are noted as unjudged. **Planned:** a grid from any level (the level map already lists its cells by role; doors, keys and their links still need reading from the objects).
- **Wall jump and dash moves are estimates in cells:** one dash per jump, no dash from a wall, no dash crystals. The route bot confirms a route before it counts.
- **The builder still sizes sections from the table only.** It never uses wall jumps or dashes, so its levels never need them. Generating levels that need them is the generator stage (F6) with slice V1.
- **Seen from above there is no reach description.** The checker walks top-down levels its own way. A `grid` locomotion model (V2) would publish one.
- **Reproducibility:**
  - The solver is deterministic.
  - The route bot steps the runtime at a fixed 1/120 s with no randomness of its own.
  - A level whose scripts use `rand()` is reproducible only with the same seed. The bot doesn't seed it; the regression suite does.

**Modules still pointing to old code:**
- camera `follow` (F5);
- time `turns`, generators `sections` and `dungeon`, progression `stages` (F6).

---

# Part V: tracked acceptance criteria, and F5

## 20. Tracked for the remaining stages (from the F4 review)

These are acceptance criteria for the stages named. Each stage's report says where each stands.

| # | Requirement | Where it is met | State |
|---|---|---|---|
| T1 | **One place per movement ability.** A new ability must not need separate, unrelated code in several systems. Today it touches the runtime ability, its component, the engine module, the profile inference table, a solver move rule and a route-bot step. An ability should declare its move rule and its bot step beside its runtime code, found through one registration, with its capability tags and validation coverage declared there | V1, which adds several abilities at once | **Met** (V1.1, V1.2: §24.2, §24.3). Every ability is one definition, registered once; a test ability and a top-down one prove it |
| T2 | **The jump checker and the route bot consume shared interfaces.** The checker computes its own arcs; the bot has its own step per move. Unify where a concrete feature needs it, not for its own sake | V1 (bot steps with T1); the checker when hand-drawn grids arrive (T4) | Half met (V1.1): the bot's steps for abilities are their definitions'. The checker's own arcs: open, with T4 |
| T3 | **The generator uses the player's real abilities.** It sizes sections from the jump table only, so it never makes a level that needs a wall jump or a dash. It should build sections that use the abilities the player has, and those routes must be confirmed by the route bot. The bot costs real time for each level and the generator makes several attempts, so this needs a time budget; confirmation stays required only for routes through estimated moves | F6 (generator interface) with V1 (patterns) | Met (F6b: the way; V1.4: six patterns for wall jumps and dashes, two needing both, within the budgets: §24.6). Double jump and ledge grab stay in the jump table |
| T4 | **Hand-drawn levels get a cell grid.** Converting what is seen into cells is not enough: doors, keys, levers, plates, teleporters and their links must be read from the objects. A level that doesn't fit cells (off the grid, scripted objects) is reported as unjudged, never guessed | After F6 | Open |
| T5 | **Every family in every stage.** Tetris, Dr. Mario, space shooters, mining and Boulder Dash are tested beside the platformers in every stage, with validation appropriate to each. No platformer assumption goes into a system other genres use | Every stage | Standing rule; met in F5 (§21.5) |
| T6 | **No rewrite for purity.** Systems move to shared interfaces when a concrete improvement needs it; existing behaviour is preserved | Every stage | Standing rule |
| T7 | **Goldens before a refactor.** Whatever a stage moves is pinned by goldens for every family first | Every stage | Met in F5 (camera goldens) |
| T8 | **The AI's per-request prompt stays inside its budget.** New guidance goes into topics | Every stage | Met in F5 (camera guidance is in the camera topic) |

Geometry work still open is tracked in §18.4.

## 21. F5: the camera as a pipeline of behaviours

### 21.1 What F5 must not change

`regression/camera.test.ts` pinned, before any camera code moved:
- **The camera's path in a game of every family,** played with the same keys: Mario-style generated, Tetris, Dr. Mario, space shooter, mining, Boulder Dash, Celeste-inspired, Lode Runner-inspired, and the platformer, top-down, RPG, roguelike and isometric starters.
- **Every camera setting:** look-ahead with a dead zone, custom bounds, no bounds zoomed out, fit to height.
- **Every effect in turn:** shake, flash, zoom over time, a look at something, following something else, following nothing, a new screen size, a restart.

Each trace samples the camera's position and zoom, what is drawn (shake included) and the flash. All are identical after F5, with every earlier golden.

### 21.2 The pipeline (`runtime/cameraBehaviors.ts`, `runtime/camera.ts`)

A camera behaviour changes a **plan** each step:
- `goal`: where the camera wants to look;
- `limits`: what it keeps inside;
- `transition`: eased as ever, slid over a moment, or cut.

Each behaviour may implement `start` (the snap at the start), `apply` (every step) and `retarget` (a script changed what is followed). It gets a context: the level's camera settings, the camera, the screen, the target, how the target moves, and the level's zones.

The controller runs the active behaviours in the profile's order, keeps the goal inside the limits, and moves. It keeps what isn't a behaviour:
- the effects (shake, flash, zoom, a look at something);
- the fit to the screen;
- the isometric view.

| Behaviour | State | What it does |
|---|---|---|
| `follow` | **Implemented** (the old camera, moved unchanged) | Follows the object with a Camera Target: smoothing, look-ahead the way it faces, a dead zone; holds still when the target is gone |
| `velocity_look_ahead` | **Implemented** (new) | An offset the way the target moves, growing with its speed up to the level's `speedLookAhead` (default 160 px at 480 px/s), eased. Sideways always; up and down only for a target that moves freely that way, so jumps don't bob the view |
| `rooms` | **Implemented** (new) | While the target is in a camera zone, the view is held inside it (a zone smaller than the screen is centred). Going into another zone slides there in half a second, or cuts, as the zone says. Outside every zone the camera is as without rooms |
| Vertical lag, auto-scroll, arena lock with doors, zone-specific behaviour lists | **Not registered, not implemented** | Listed in §2.3; they come with the slices that need them |

Nothing is registered without being implemented: a test checks that the declared behaviours and the runtime's are the same set.

**A new behaviour** is one `registerCameraBehavior` call plus one row in `core/engine/camera.ts`. A test plugs one in without touching the controller.

### 21.3 Camera zones

A zone is an ordinary object with the **Camera Zone** component. Its area is its Sprite's size and scale, where it is placed. With an invisible Sprite it shows faintly in the editor and not in play.

So zones are placed, moved and resized by hand with the existing tools, and by prompt with the existing operations. No new editor tool, operation or level format was needed.

- **`transition`:** `slide` or `cut`.
- **Overlapping zones:** the smallest one the target is in counts.
- **The target dies:** the view stays on its room.
- **Play goes on during a slide.** Freezing play, as some games do, is left to a script.

### 21.4 The profile controls the camera

The same four steps as geometry (`core/engine/camera.ts`): registered, selected (`profile.camera`), supported (requirements met), active (what play uses, in order).

| Case | In play | In the compatibility report |
|---|---|---|
| No `follow` in the profile | The camera stays still, though something has a Camera Target | Said, naming the object |
| Zones, but no `rooms` | Zones are not used | Said, naming the zone objects |
| `rooms` seen at an angle (isometric) | Not active | Said (isometric limits don't apply) |
| `velocity_look_ahead` without `follow` | Does nothing | Said |
| An unknown behaviour | — | The profile is refused |

Tests check that play and the report agree. The Game profile dialog has a Camera row (one checkbox per behaviour). The AI changes it with `set_game_profile` and is told about behaviours and rooms in the camera topic.

**Old games:** every preset selects `follow`, and games without a stored profile get their preset's, so every existing game's camera is unchanged. Format v17 changes nothing in a game; the version goes up so an older editor refuses a newer game instead of dropping its zones.

### 21.5 Not for platformers only

- **Rooms seen from above** (a dungeon's rooms, up and down) are tested.
- **Velocity look-ahead** looks ahead up and down for a target that moves freely that way.
- **Boards and shooters:** their camera goldens (Tetris, Dr. Mario, space shooter, mining, Boulder Dash) are unchanged.
- Nothing in a behaviour reads gravity, jumping or a locomotion model. "Moves freely" comes from the movement model's own `floats`.

### 21.6 Still on old code, and limitations

**Still on old code:**
- Time `turns`, generators `sections` and `dungeon`, progression `stages` still point to old code (F6).
- The level's camera settings (`model/camera.ts`) and the editor's camera frame are as they were. The frame shows the level's camera, not a zone's.

**Limitations and deferred work:**
- **The camera doesn't read the full motion snapshot** (§7.2). It reads the target's speed and whether it floats. Vertical lag would read the grounded state.
- **Behaviours have no settings of their own in the profile.** The one setting, `speedLookAhead`, is the level's. A profile-level settings block comes when a behaviour needs one.
- **A zone can't change the behaviour list** (a boss arena with its own camera), lock doors, or set its own zoom. A zone only limits the view and chooses its transition.
- **Generators don't place zones** (§7.5): F6.
- **Seen at an angle, rooms don't work:** the isometric view has no flat limits.
- **A look at something** (`camera_focus`) uses the level's limits, not the room's, as before.

## 22. F6: the plan (three stages, each reviewed on its own)

**What F6 is:** the remaining systems that are declared but not yet real behind an interface: level generators (`sections`, `dungeon`), time (`turns`) and progression (`stages`). F6 is architecture. Gameplay content stays in the slices: a broad set of ability patterns is V1, momentum is V3, worlds and gates are V5 and V6.

**Standing rules for every stage (T5–T8):**
- Goldens for whatever moves are recorded first.
- Every family is tested: Mario-style, Celeste-inspired, Lode Runner-inspired, Tetris, Dr. Mario, space shooter, mining, Boulder Dash, and the five starters.
- The momentum platformer is a future requirement (V3). Its placeholder in the suite is a to-do, never counted as a passing test.
- Working code is moved behind an interface and gated by the profile, not rewritten.
- Anything unsupported is reported, never silently replaced.

### 22.1 F6a: generators behind one interface

**Today:**
- `sections` is called through its module (`generatorOf(...).build`), but the module still points at `generate.ts`.
- `dungeon` isn't called through its module at all. The runtime, the editor's dungeon panel and preview, and the AI context each call `model/dungeon.ts` directly, and whether a level is random is decided by `scene.generator` alone, whatever the profile says.

| | |
|---|---|
| **Moved behind interfaces** | A `Generator` interface with two kinds of build: **at edit time** (operations that make a level: `sections`) and **at play time** (a level built anew from a recipe and seed each time: `dungeon`). Each generator declares what it requires of the profile (`sections`: side view, a reach table, player/ground/goal roles; `dungeon`: a view from above, cells) and the validators its levels go through. The runtime, the dungeon panel, the viewport preview and the AI context call the profile's generator through the interface. `pointsTo` removed from both |
| **Becomes profile-controlled** | Which generator builds levels, at edit time and at play time. A level with a dungeon recipe in a game whose profile doesn't select `dungeon` isn't built at play; the compatibility report says so and names the level. The same registered / selected / supported / active steps as geometry and camera |
| **Game types affected** | Roguelike starter (dungeon at play). Classic and puzzle platformers (sections). Every other family only through "no generator selected: nothing changes" |
| **Goldens first** | Dungeon goldens, which don't exist today: for fixed seeds and floors 1–3, each style (rooms, caves, maze), with a locked door and key, and with room templates: the full entity list and room list. The roguelike starter built at play with a fixed seed. The existing classic and puzzle sweeps stay |
| **New acceptance tests** | Both generators run only through the interface (no other caller of `generateDungeon` or `generateLevel` remains outside their modules). A test-only generator registers and is selected by a profile without changes elsewhere. Report and play agree when a recipe's generator isn't active. Tetris, Dr. Mario, shooter, mining and Boulder Dash: no generator runs, goldens unchanged |
| **Deferred** | New generators (`challenge_rooms` V1, `grid_stage` V2, `track` V3, `arena`/`room_stage` V4–V5, `world` V6). Gentle slopes in `sections` patterns (§18.4) |
| **Risks and how they're tested** | (1) An old roguelike saved without a stored profile must still get `dungeon`: its inferred preset selects it; tested with a saved fixture. (2) A hand-made game that added a dungeon recipe to a non-roguelike profile would stop being random: the migration to the next format adds `dungeon` to a stored profile when any level has a recipe, so no existing game changes; tested. (3) Editor preview and play must build the same dungeon for the same seed: one golden compares them |

### 22.2 F6b: generation that asks the player's reach; generated camera zones

**Today:** `sections` sizes every pattern from the jump table's limits. It never asks what else the player can do, so it never builds anything that needs a wall jump or a dash (the F4 limitation, T3). No generator places camera zones.

| | |
|---|---|
| **Moved behind interfaces** | Patterns get the **reach description**, not only the limits. A pattern declares the mechanics it needs (`needs: ['wall_jump']`) and sizes itself from the reach's own numbers for that mechanic (the wall kick's rise and distance, the dash's cells), published by the move rules that F4 added. The generator picks patterns whose needs the reach covers. Nothing in the generator names an ability |
| **Proof it is general, not two special cases** | Two patterns, `wall_shaft` and `dash_gap`, written only against the pattern interface. Tests: (a) with a player who lacks the ability, the pattern is never chosen; (b) changing the ability's settings (a longer dash, a weaker kick) changes the section's size; (c) a **test-only third mechanic** with its own move rule and pattern is picked up with no change to the generator, the solver or the validators |
| **Validation** | A level using estimated moves goes through `cell_solver` and then `route_bot`, as §8.4 already chooses. The solver must find the route; the bot must play it. New: a **time budget** per build for the bot. Past it, the level is reported uncertain, not validated. Classic and puzzle levels use no estimated moves, so they never run the bot and stay as fast as today |
| **Becomes profile-controlled** | The profile's abilities now change what levels are built, not only whether they are judged. **Generated camera zones:** a generator that knows its rooms places Camera Zone objects when the profile's camera has `rooms` active, and none otherwise. First user: `dungeon`, one zone for each room, seen from above. `sections` places none (its levels scroll) |
| **Game types affected** | Platformers with abilities (new sections become possible). Roguelike (zones, only when `rooms` is selected; the starter doesn't select it, so it is unchanged). Others: none |
| **New acceptance tests** | The classic and puzzle sweeps identical (a player without abilities gets exactly the levels it got). A sweep with wall jump and dash: every level solved and bot-confirmed, each ability needed in at least one section (removing the ability makes the level unsolvable). Dungeon with `rooms`: one zone per room, the camera locks to the start room and slides to the next in play; without `rooms`: byte-identical to the F6a dungeon goldens |
| **Deferred** | A broad pattern set for advanced movement, climbing with stamina, dash crystals, crumbling blocks: V1. T1 (one registration per ability, bot steps included): V1. Zones from `sections`, arenas with doors: V5 |
| **Risks and how they're tested** | (1) Bot time making generation slow: the budget, plus a measured test of seconds per generated level. (2) Patterns changing existing levels by shifting the random sequence: new patterns are only eligible when their mechanic is present, and the unchanged sweeps prove it. (3) Estimated moves producing sections the bot can't play: such builds are discarded and rebuilt, as failed builds are today; the rate is measured and reported |

### 22.3 F6c: time and progression

**Today:**
- **Time.** The turn kit (`runtime/turns.ts`) is a real implementation, started by scripts (`start_turns`). The profile's `time` is one value for the whole game: the roguelike says `turns`, the RPG and tactics games say `realtime` though their battles are turn-based. So the profile is wrong about them, and nothing reads it.
- **Progression.** What level comes next, `go_to_level`, visiting a level and coming back are decided inside the play screen (`editor/play/PlayView.tsx`), in interface code that can't be tested without a browser. `nextLevel` lives in `model/dungeon.ts`.

| | |
|---|---|
| **Time, represented correctly** | Two things, not one. The **time model** says how the world runs: `realtime` (everything moves all the time) or `turns` (the world answers each of the player's steps: the roguelike). **Turn-based actions** are a capability a game selects beside either: the turn kit (teams, turns, menus, the cursor). An RPG is `realtime` with the turn capability: its map runs in real time and its battles take turns. The turn kit stays as it is, behind a `TurnSystem` interface |
| **Becomes profile-controlled** | The turn capability. In a game whose profile doesn't select it, turn statements are refused with a script error, and the report names the objects using them (as `cells` does). Progression: which model decides what follows a level |
| **Profiles corrected without breaking games** | The RPG preset gains the turn capability; so do games inferred as RPG or roguelike. The format migration adds it to any stored profile whose game has turn scripts (found the way `cells` use is found). So no existing game or script changes; tested with saved fixtures of an RPG, a tactics game and a roguelike |
| **Mixed real-time and turns, tested explicitly** | (1) RPG: on the map things move in real time; touching a monster starts a battle that takes turns; back on the map, real time again, the map as it was. (2) A real-time level in which a turn-based battle starts and ends while something else keeps moving outside the turns. (3) Roguelike: nothing moves until the player steps. (4) A platformer without the capability: `start_turns` refused, said |
| **Progression behind an interface** | A `Progression` controller in the runtime (not the play screen): what follows a completed level, `go_to_level`, `visit_level` and `return_level`, a random level's next floor. `stages` is today's behaviour moved there; the play screen and the exported player only carry out what it says. New shared piece: **checkpoints** (a Checkpoint component: touching one moves where the player comes back to; the level again resets it). `pointsTo` removed from `turns` and `stages`: with F6a, **no module points to old code any more** |
| **Game types affected** | RPG and roguelike starters, tactics games (time). Every game with more than one level (progression). Platformers (checkpoints, only when placed) |
| **Goldens first** | Progression traces, recorded through the play screen's logic before it moves: level order, a branch by `go_to_level`, an RPG visit and return with state kept, roguelike floors, a won last level. Turn traces: an RPG battle and a tactics round, frame by frame. The existing roguelike golden stays |
| **Deferred** | Connected rooms and worlds, a map, persistent state across rooms: V6. Ability gates and the progression validator: V6. Stage select, bosses: V5. Board-game progression (rounds, levels of speed) stays in scripts as today |
| **Risks and how they're tested** | (1) Moving progression out of the play screen changes what a player sees between levels: the browser tests already play through level ends, visits and floors, and the new headless goldens pin the order. (2) The exported player uses the same code: one browser test exports a two-level game and plays it through. (3) Refusing turn statements could break a game the migration missed: the finder is tested against every ready-made script that uses turns, and a refused statement says exactly what to select |

### 22.4 After F6

**Every system is then behind an interface and chosen by the profile:** view, time, movement, geometry, camera, kits, generators, progression, validators.

**Still open after F6, by slice:**

| Slice | What it brings |
|---|---|
| V1 | Ability patterns in breadth; one registration per ability (T1, T2) |
| V2 | A grid movement model, with the cell-based reach for top-down levels; a stepped time model, if grid games need one in the engine (§22.7) |
| V3 | Momentum, curved ground, and the momentum platformer's regression game (today a to-do) |
| V4 | Fixed-arc jumps, spawners |
| V5 | Bosses, arenas with doors, stage select |
| V6 | Worlds, ability gates |
| Not tied to a slice | A cell grid for hand-drawn levels (T4); the geometry work in §18.4 |

### 22.5 F6a — done (awaiting review before F6b)

**Goldens recorded first** (`regression/generators.test.ts`), identical after:
- seven dungeons from fixed seeds: rooms on floors 1, 2 and 3 (with the locked door and its key), caves, a maze, a big one with loops and wide corridors, and one with a room template;
- the roguelike starter as play builds it, on floors 1 and 4;
- the editor's example and play building the same level for the same seed.

**What moved, and what is new:**

| Piece | Where | What it is |
|---|---|---|
| Generator declarations | `core/engine/generators.ts` | One table: each generator's id, when it builds (`edit` or `play`), what it requires, and what happens without it. Data only, so the runtime reads it. `selectedGenerators`, `generatorStatus` (registered, selected, supported, active), `generatorNotes`, `gamePlayGenerators` |
| Play-time interface | `core/generation/playGenerators.ts` | `PlayGenerator`: `applies(scene)`, `build` (the level as played: floor, the scripts' changes to the recipe, the seed), `example` (what the editor shows). `playGeneratorFor(project, scene)` gives a level's generator only when it is active in the game. The dungeon generator is the first, its code as it was |
| Generator modules | `engine/modules.ts` | Built from the declarations: `sections` (edit: `build`, `label`, `validators`) and `dungeon` (play: `atPlay`). Neither points to old code |
| Callers | `runtime.ts`, `DungeonPanel.tsx`, `Viewport.tsx`, `ai/context.ts`, `mutations.ts` (keep the example) | All through `playGeneratorFor`. A test scans the source: nothing outside the generators' own files and modules calls them |
| Profile | `engine/profileSchema.ts`, `profile.ts` | `generator.also`: generators the game uses beside its level builder (optional, so every stored profile stays valid). `set_game_profile` takes `alsoGenerators`. The Game profile dialog has a Random levels row |

**Controlled by the profile now:**
- **At play:** a level with a recipe is built only by a generator active in the game. Otherwise it plays as it is placed by hand; the editor shows no example, the dungeon panel says why, the AI is told, and the compatibility report names the level. A test checks that all of these agree.
- **While editing:** a profile with no level builder builds nothing and says why. The old fallback, which used the `sections` builder whatever the profile said, is gone.

**Existing games keep their random levels:**
- **No stored profile:** the generator is worked out from the game (a level with a recipe means `dungeon`). Tested: such a roguelike builds exactly what the one with a profile builds.
- **A stored profile:** format v18 adds `dungeon` beside the level builder when the game has a random level.
- **Making a level random** (the dungeon panel, `set_generator`) selects the generator in a stored profile at the same step.

**Decisions to review:**
1. **Two kinds of generator, and a game may use both.** The profile's `generator.id` stays "the level builder"; `also` lists the rest. The alternative, turning `generator` into a list, would have changed every stored profile and everything that reads the builder's genre.
2. **`dungeon` requires nothing of the profile** (it required a view from above). Whether a level is seen from above is the level's own (its gravity), not the game's: a platformer may have one top-down random level. Refusing it by the game's view would have stopped such a game's level from being built. Its description says what it is for.
3. **A level's recipe is the dungeon's recipe** (`scene.generator`, typed as such). A second play-time generator says which levels are its own with `applies` (the test one goes by the level's name). A general "which generator, with what recipe" field on a level comes with the first real second generator (V1's challenge rooms, V2's grid stages).
4. **What a play-time generator returns** is the dungeon's description (rooms, start, way on, problems), since scripts read it (`room_x`, `room_count`). Another generator fills what it has.
5. **The level-built signal and the scripts' recipe changes** (`set_generator` in play) stay in the runtime and are passed to the generator as a patch.

**Still on old code:**
- Time `turns` and progression `stages` (F6c).
- `nextLevel` and room templates' "not played on their own" rule live in `model/dungeon.ts` (progression: F6c).
- The dungeon panel edits the dungeon's recipe directly: it is that generator's own editor, not a general one.

**Limitations:**
- The `sections` builder still sizes from the jump table only, and no generator places camera zones (both F6b).
- A play-time generator's levels are not validated ahead (a new one each play); what didn't work out is in the example's problems, as before.

### 22.6 F6b — done (awaiting review before F6c)

**Unchanged:** every earlier golden, with the classic and puzzle sweeps (a player without abilities gets exactly the levels it got) and the dungeon goldens (a game without `rooms` gets exactly the dungeon it got).

**How the builder consumes the reach description:**

| Step | Where | What happens |
|---|---|---|
| Abilities register with the reach model | `core/reach/reach.ts` `registerReachAbility` | One registration for each ability: when a character has it, the move rule it adds, whether its moves are estimates, whether the route bot plays them. `reachOf` loops over the registrations. Wall jump and dash are two of them; the two hard-coded `if` blocks are gone |
| A move rule publishes a capability | `levelGen/moves.ts` `MoveRule.capability` | An id and numbers in cells and rows: a dash's `cells` and `up`, a wall kick's `rise` and `away`, worked out from the ability's own component settings |
| The reach description lists capabilities | `ReachDescription.capabilities` | By id, from the move rules. A player without abilities has none. Seen from above there is no reach, so none |
| The reach can be measured | `core/reach/probe.ts` `reachMeasure(reach, without)` | The route solver, run on small test floors with the reach's own moves, says the highest cliff and the widest gap the player gets over, with everything or without the capabilities named |
| Patterns say what they require | `levelGen/pattern.ts` `Pattern.requires`, `patternFits` | Capability ids. The builder builds a pattern only for a player whose reach has them all, asked for by name or not; the AI is told only of patterns that fit |
| Patterns size themselves | `SectionCtx.caps`, `SectionCtx.without(ids)` | From the capability's numbers, and beyond what the player does without it |
| The level's needs are checked | `generate.ts` | For each capability a built section requires, the level is solved without that capability's moves. If there is a way, the build is rejected ("can be won without…") |
| Validators are chosen by coverage | `chooseValidators` (F4) | The level's mechanics are the capabilities its sections require. Estimated ones go to the route solver and then the route bot |

**Is it general, or two special cases?** The builder, the solver, the validators and the probe name no ability. What names one:
- its registration in `reach.ts` (how its numbers follow from its component);
- its move rule in `moves.ts`;
- its pattern in `patterns/abilities.ts`, and that pattern's weights in the classic genre;
- its bot step in `routeBot.ts` (T1: still one hand-written step for each move).

**Proof:** a test registers a third ability (a glide), its move rule and a pattern, with no change anywhere else. The reach lists it, the builder builds its pattern only for a player that has it, the solver routes through it, and, since the bot can't play a glide, the level is reported **uncertain**, never validated.

**The two patterns** (`patterns/abilities.ts`):
- `dash_gap`: a gap wider than the player crosses without its dash, as wide as the dash carries (a cell less below the top difficulty); plain, or over a spiked trench.
- `wall_shaft`: a cliff higher than the player gets up without its wall jump, with a hanging wall facing it; as wide inside as a kick carries, two cells at most.

**What "without" caught.** A player with both abilities climbs three rows with an upward dash. The first version built the shaft three rows high for everyone, so that player dashed up it and the note "needs the player's wall jump" was false. Now the shaft is four rows for that player and two for one with wall jumps alone, and the needs check rejects any build whose claim is false.

**Validation of generated routes:**
- **Solved, then played.** The route solver must find the route; the route bot must play it on the real runtime. A level whose route uses an estimated move, required by a section or just taken by the solver, is validated only when the bot wins.
- **Not confirmed means not validated.** A bot that gets stuck, isn't loaded, can't play a move or is over budget leaves the level **uncertain**, with the reason in its notes. Tested for each.
- **Settling the checker's "don't know".** The jump checker says it can't judge these abilities. That is settled when the solver covers them and the route was played; otherwise the level stays uncertain.
- **The budget is in seconds of play:** at most 8 builds played in one call, each for at most 120 s of the game's own time. A wall-clock budget would give different levels on a slow and a fast machine for the same seed. Measured: a medium level with two ability sections, built, solved and played, takes about 0.3 s here; a short one with one section, 0.05 to 0.2 s.
- **Repeatable:** the same seed gives the same level, verdict and notes (tested).
- **The bot is loaded in the app** (`main.tsx`), so levels built there are played too.
- **Bot fix:** dashing up onto a wall, it now presses into the wall only once level with the cell it aims for. Before, it went over the wall's top.

**Generated camera zones** (`core/generation/playGenerators.ts`):
- **`roomZones`** makes one Camera Zone object for each room a generator built: the room's inside and the walls round it, invisible, not solid, sliding.
- **`buildForPlay`** adds them when the game's camera has `rooms` active, and returns exactly what the generator built when not. The runtime and "keep this dungeon" both use it.
- **Nothing new in the camera:** the zones are the same objects a user places, read by the same `rooms` behaviour.
- **Corridors are in no zone:** there the camera follows as usual, and slides into the next room.
- **Caves and mazes have no rooms,** so no zones.
- **Zones placed by hand** stay as they are, beside the generated ones (tested).

**Tests** (`levelGen/reachAware.test.ts`, 15; `generation/zones.test.ts`, 6):

| What | How it is tested |
|---|---|
| Capabilities and their numbers | Per ability; they follow the component's settings; none from above |
| The probe | A plain player's measure equals its jump table; a dash adds its cells; without a capability the measure drops to what the rest does |
| Never built without the ability | 12 free levels for a plain player; asked for by name (another section takes its place); a dash-only player never gets the shaft |
| Used with the abilities | 16 free levels for a player with both: all validated; some have a dash gap and some a wall shaft, each of those played by the bot |
| Sized from the numbers | A longer dash gives a wider gap; a weaker kick gives a shaft one cell wide |
| Solved, played, needed | Each pattern (the dash gap plain and over spikes, the shaft), four seeds: the route goes through the ability's move, the bot wins on the level as built, and a player without the ability has no route |
| Abilities with geometry | One level with a wall shaft, ramps and a dash over a spiked trench: validated; each ability alone isn't enough |
| Unconfirmed is never validated | A stuck bot, no bot, a move the bot can't play |
| Zones match rooms | One for each room, the room's rectangle plus its walls |
| From above; next door; one above the other | The view is centred on the hero's room; it slides to the room next door, and to a room above or below; in a corridor it follows |
| Without `rooms` | No zones; the other objects are exactly the plain dungeon's |
| By hand | A hand-placed zone keeps its id, place and transition, and works |

**Still on old code, and limitations:**
- **T1 is open:** a new ability's bot step is still written in the bot. An ability the bot can't play is built for and solved, but its levels stay uncertain.
- **Two ability patterns only,** in the classic genre. A broad set is V1. The puzzle genre lists none.
- **The moves are estimates in cells:** one dash for each jump, no dash from a wall. The bot's play is what counts.
- **The wall shaft needs a tall floor:** four free rows above the ground for a player with both abilities. On stacked floors (climb, descent) it often doesn't fit, and another section is built.
- **`sections` places no camera zones** (its levels scroll). Arenas with doors are V5.
- **Zones are for rooms only:** a generator says where its rooms are. Caves and mazes get none.
- **The probe's floors are simple** (a cliff on open ground, a level gap): what the player gets over in other shapes is the solver's to find on the level itself, which the needs check does.
- **Time `turns` and progression `stages`** still pointed to old code (moved in F6c, §22.7).

### 22.7 F6c — done (F6 complete; awaiting review before V1)

**What changed against the plan (§22.3), and why:**
- **There is one time model, `realtime`, not two.** The plan kept `turns` as a second time model for the roguelike. Reading the code, the engine never had one: the roguelike's "nothing moves until the hero steps" is its own scripts (the hero sends the signal `world_turn`; the monsters act on it), on the real-time clock. A time module named `turns` that nothing implemented would have been a pointer to nothing, so it is gone. The roguelike's profile says `realtime`, which is what runs. A time model that steps the whole world belongs with grid movement (V2), if the engine needs one then.
- **Roguelike floors are not the session's.** The stairs restart the level, and a random level is built anew for the floor it is on when it starts. That stays in the runtime (through the play generator, §22.5); the session only keeps playing.

**Turn-taking is a capability** (`core/engine/turns.ts`, `runtime/turnSystem.ts`):
- **`profile.turns`** lists the turn systems a game has, beside its clock. `team_turns` is the engine's: teams take turns, each unit has its go (tactics, RPG battles).
- **The same four states** as geometry, camera and generators: registered, selected, supported, active.
- **The runtime makes the active one** behind the `TurnSystem` interface (start, give, done, end turn, order; whose turn, the round, over). The kit's code is the implementation, unchanged. With none active, `rt.turns` is null.
- **Refused, and said.** In a game whose profile doesn't make turn-taking active, `start_turns`, `give_turn`, `done`, `end_turn` and `turn_order` are refused with a script error, and the compatibility report names the objects using them.
- **The rest of the kit is for any game:** menus, the cursor, highlights and walking paths need no turn-taking.
- **No game breaks:**
  - The RPG preset selects `team_turns`; a profile worked out from a game selects it when its scripts take turns.
  - A stored profile gets it when a script that takes turns is set on an object or comes with a new object.
  - Format 19 migrates saved games: time `turns` becomes `realtime`, and `team_turns` is added when the game's scripts take turns.

**Real time and turns in one game** (tested, `runtime/turnCapability.test.ts`):
- An RPG: the map runs in real time (the hero walks, an enemy wanders), the battle level takes turns, with one profile.
- One level: a battle in turns starts, goes on and ends while something else keeps moving in real time; then the player walks again.
- The roguelike: nothing moves until the hero steps (its golden).
- A platformer without the capability: turn statements refused, said in the report.

**Progression is behind an interface** (`core/progression/progression.ts`, `runtime/session.ts`):
- **`ProgressionModel`** says what follows a won level: `next(project, sceneId)`. The profile's `progression.model` selects it. `stages` is the engine's: the levels in their order.
- **Which levels are stages** is asked of the generators: a level a generator uses as a part (a room template) is not played on its own (`PlayGenerator.parts`). The dungeon file no longer knows what follows a level.
- **`GameSession`** is a game being played across its levels, with no screen: the level played, the game's variables, the levels left for a visit, whether the game is finished. It asks the progression model after a won level, and carries out what scripts ask, the same for every model: `go_to_level`, `visit_level` and `return_level`, `restart_game`.
- **The play screen only follows.** It is told when a level is left or entered and does the screen's part: music, the recording, the camera, the HUD. It starts no level and reads no script request (checked by a test on its source). The exported player uses the same screen.
- **A model that isn't there:** the compatibility check says so, and a won level is followed by nothing. What scripts ask still works.
- **Another model plugs in** by registration (a test's model plays the levels backwards).
- **No module points to old code any more.** `stages` was the last (`profile.test`).

**Checkpoints** (component `Checkpoint`, statement `set_checkpoint`, event `checkpoint_reached`):
- **A place to come back to, in any kind of game.** The player who touches a Checkpoint comes back there when it dies, falls out or is respawned. Where things fall it stands on the checkpoint's ground; where nothing falls (from above, a flying thing) it is on its middle. The last one touched counts.
- **Scripts make their own:** `set_checkpoint` for any target, where it is or at a place.
- **`heal`:** reaching it gives full health.
- **What comes back and what is reset:**

  | What happens | Where the player is | The world |
  |---|---|---|
  | Dies or falls out (a respawn) | The checkpoint | As it is (coins taken stay taken) |
  | The level starts again (R, `restart_level`), `keepOnRestart` off | The level's start | As at the start |
  | The level starts again, `keepOnRestart` on | The checkpoint | As at the start |
  | A level built anew when it starts (random levels) | Its start: nothing is kept, the places are other ones | Built anew |
  | The next level, `go_to_level` | That level's start | That level's |
  | Back from a visit (`return_level`) | Where it was; its checkpoint still holds | As it was left |
  | The game begun again (`restart_game`) | The first level's start | New, with new game variables |

- **It needs nothing from the profile** and assumes no view: the same component works in a side view and from above (tested in both, with a stored and a worked-out profile).
- **By hand and by prompt:** an ordinary component (the inspector lists it; `add_component` adds it). Its guidance is in the topic `checkpoints`.

**Non-regression:**

| Suite | Result |
|---|---|
| The 9 games' goldens and the 17 movement traces | Unchanged |
| Profile fingerprints (5 definitions, 3 levels) | Unchanged |
| 14 validation snapshots, both sweeps | Unchanged |
| 18 camera goldens, 9 dungeon goldens | Unchanged |
| 6 turn goldens (tactics with a stored and a worked-out profile, RPG battle, RPG map, the RPG starter's battle, roguelike), recorded before the change | Unchanged |
| 3 session goldens (stages, a branch, an RPG visit and back) | New, see below |

**How the port of progression was verified, honestly:**
- The play screen's logic could not be played without a browser, so no headless golden of it could be recorded before it moved.
- The session is a line-by-line port (same order, same rules), and its goldens are recorded with it: they pin it from here on.
- That it plays as the screen did rests on the browser tests: a won level, the banner, the next level (as before), and new ones for a visit, the way back with the level as it was, a checkpoint, and R.
- The exported game is opened and played in the browser tests (the player runs, no errors): it is the same screen and session. A level change inside an exported game is not tested on its own.

**Tests** (`runtime/turnCapability.test.ts`, 12; `runtime/session.test.ts`, 17; `runtime/checkpoints.test.ts`, 12; `regression/turns.test.ts`, 5):

| What | How it is tested |
|---|---|
| One clock | `realtime` is the only time model; no preset says otherwise |
| Real time and turns together | The RPG map and its battle; one level with a battle beside something moving |
| Profile control of turns | Selected: works. Not selected: refused, a script error, the report names the object. An unknown system: incompatible |
| No game breaks | Tactics with a stored and a worked-out profile; the migration; a script set on an object selects the capability |
| Another turn system | A test's system plugs in and is used |
| Stages | Three levels won one after another; the last ends the game; R goes on |
| Scripts | A branch by `go_to_level`; a level that isn't there is a script error; `restart_game` |
| Visits | The RPG: into the battle, won in turns, back where the hero stood; the level left stands still while away |
| The profile's model | `stages`; room templates are no stages; a missing model; a test's model |
| Where the code is | The play screen, the dungeon file and the session, by their source |
| Checkpoints | Side view and from above; the last one counts; heal; restart both ways; a script's; other levels; a visit; a random level |

**Limitations:**
- **T1 is open** (due in V1): a new ability still needs its route-bot step written in the bot.
- **`stages` is the only progression model.** Worlds of connected rooms and ability gates are V6; stage select and bosses V5.
- **A checkpoint is for one level.** Nothing is saved between plays of the game, and no state is kept across levels beyond the game's variables.
- **A Checkpoint is touched by the player.** For anything else, a script sets it.
- **The momentum platformer** is still a to-do (V3), never counted as passing.
- **No stepped time model.** The roguelike's world turns are its scripts'.
- **The turn system's interface covers taking turns.** Menus, the cursor and paths are the kit's, for any game.

## 23. Remediation after the F6 audit (before V1)

The audit (`docs/architecture-audit-f6.md`) found that view, movement and abilities could be configured in the profile without controlling what runs, and that the two drifted apart in silence (A1); two bugs (A2); and gaps in the browser coverage of progression (A3). This section is what was changed for them. No registry was added, no file format changed, and no game whose profile and objects already agreed plays differently.

### 23.1 Declared, actual, and the report that compares them

**One owner for each fact.**

| | Declared: the profile | Actual: read from the game (`core/engine/actual.ts`) | The report (`checkGame`) |
|---|---|---|---|
| **View** | `profile.view`: what the game is meant to be | Each level's own: drawn at an angle → `iso`; else it has gravity → `side`; else `top` | Names every level seen otherwise, and says what stays as the game's view has it |
| **Movement model** | `profile.movement.model`: the model meant for the game's characters | Each player-controlled object's Character Controller | Names every character that moves otherwise, or whose model isn't there |
| **Abilities** | **Not declared.** There is no list apart | The ability components on each character | Names an ability that does nothing on its character |
| Geometry, camera, generators, turns, progression | The profile, and the runtime reads it (as before) | — | What the game uses that the profile doesn't make active (as before) |

- **The runtime plays the actual facts,** as it always did: a character moves by its own Character Controller, a level by its own gravity and projection. Nothing is taken from the profile for these, and nothing is picked from "the first player".
- **Abilities are the characters' own.** An ability exists only as a component on a character, where its settings are. `profileOf` computes the game's abilities from the players each time it is asked; whatever a stored profile holds for them is not read. Changing abilities through the profile still gives and takes the components.
- **The view and the model stay declared.** They are intent for the whole game that other choices depend on (which geometry is supported, the level builder, the kit). A game that differs from them is not "corrected" to whichever value is found: the difference is reported, by name.
- **Nothing new to register.** `gameFacts` finds models and abilities through the modules there are.

**What the report now says** (each note says what runs):

| Situation | Note |
|---|---|
| A character whose model differs from the declared one | "*Drone* moves by "topdown" (its Character Controller), not by the profile's "arcade": it plays as its own setting says" |
| A movement value no model answers to | "*Player*: there is no movement model "hover", so it ignores the movement keys (nothing else moves it in its place)" |
| An ability on a character whose model doesn't have it | "*Drone*: its Dash (dash) needs arcade movement, so on this character it does nothing" |
| A level seen otherwise than the game | ""*Space*" is seen from above (no gravity), not as the game's view says (side): it plays as it is set, while what the game's view decides (ramps and jump-through platforms, camera zones, the level builder) stays as for "side"" |
| No player-controlled object | No note. Movement is described as "not in use" |

**Several players.** Each player-controlled object is listed by itself, with its own model and abilities. A placed copy that differs from its object (its own override) is listed too, with its level. The game's ability list is the union of abilities that *work* on someone. An ability chosen through the profile goes to the characters it works on; taken away, it leaves all of them.

**Levels that differ.** The declared view and each level's actual view are kept apart. A differing level is reported; its geometry and camera support are **not** recomputed for it (decision 2 of the review: existing per-level behaviour is preserved, and the note says so).

**No silent fallback for movement.**
- `locomotionFor` returns null for a value no model answers to. Before, it returned the arcade model; and `buildEntity` rewrote the value to `platformer` before that.
- Such a character ignores the movement keys. It is still in the level and still falls and collides.
- The level starts. One `script_error` is logged when it does, naming the character and the models there are.
- The report names it.

### 23.2 Isometric

- **The engine does support it:** a level's `world.view` makes the camera, the keys and the drawing isometric. The isometric starter and `set_world` use it.
- **The bug:** changing the profile's view only wrote the levels' gravity. **Fixed:** the view module now also says its projection (`flat` or `iso`), and a view change writes both to every level, in both directions. A new game from a profile does the same.
- **A second bug, found while planning and confirmed:** `createLevelFor` copied a level's gravity to a new level, but not its projection, so a new level in an isometric game was flat. **Fixed** (the editor's New level, the AI's `create_level`, the level builder).
- **Isometric with run-and-jump movement** is refused when asked for, as before: nothing is written.
- **One level set flat in an isometric game** is reported by name.

### 23.3 Checkpoints and level flips

- **The bug:** a kept checkpoint was a position in the level as it was when reached. A level started again is not flipped, so after `flip_level` the player started at the mirror image.
- **A Checkpoint object** is now remembered by its id. When the level is rebuilt, it is found again and gives the place itself.
- **A place set by a script** is kept as a place in the level as made: the flips done since the level started are recorded (which way, around which line), and the place is mapped back through them **in reverse order, the last first**.
- **Also fixed:** starting a level again did not end a flip under way, nor reset what scripts read of it (`level_flipped`). It does now.

### 23.4 Shown to the user and the AI

- **The profile dialog** lists every player-controlled character with how it really moves and a box for each ability, which adds or removes that character's component. An ability that would do nothing on a character can't be switched on there; one that is on and does nothing says so. With no player-controlled object it says movement is not in use.
- **The AI's context** has the same line: the declared model, then each player by itself.

### 23.5 Tests

| What | Where | Result |
|---|---|---|
| The audit's probes H1, H2, H2c, H3, H5, H6 | `core/engine/actual.test.ts` | Each now produces the note that says what runs, or (H2, H2c, H6) the profile is simply true |
| Every preset and every game of the regression suite | same | "ok": nothing to report |
| No player-controlled object (Tetris, Dr. Mario, tactics; a game with no controller at all) | same | "ok"; "not in use"; no runtime error |
| Two players with different models and abilities; a placed copy with its own override; a preset chosen over abilities | same | Each listed by itself; an ability given only where it works |
| Isometric: changed to and back, a new level, one level set flat, refused with run-and-jump | same | Played: the camera is isometric and "right" follows the screen |
| Checkpoints after one flip, two flips around different lines, three flips in two directions (script-set), a flip under way at restart | `runtime/checkpoints.test.ts` | The player starts where the checkpoint is in the level as made |
| Module and runtime agree on which model an ability works with | `runtime/movement/movement.test.ts` | — |
| `go_to_level`, `restart_game`, the levels in order, "You finished the game!" | Browser, the editor's play | — |
| The same game exported: levels in order to the end, `go_to_level`, `restart_game` | Browser, the exported file | — |
| A visit and the way back; a checkpoint; R | Browser (from F6c) | Kept |
| The profile dialog: each player's movement and abilities, an ability switched on for a character | Browser | — |

Every golden from F2–F6 is unchanged.

### 23.6 Limitations

- **Geometry and camera support follow the game's declared view,** not a differing level's. Reported, not changed (by decision).
- **A game saved without a stored profile** is still described from its starter kit. A top-down game built on the platformer starter now shows notes where it showed "ok". That is accurate; working such games out differently would change how they play.
- **A declared view or model that the game left behind can only be brought back into agreement by changing the game or the declaration:** nothing does it automatically.
- **The stored profile still has a field for abilities.** It is written and not read. It can go at the next format change.
- **A Checkpoint object that a script spawned in play** is not in the rebuilt level: its place is then kept as a script-set place.
- **A place set while a flip is still under way** is mapped back as if the flip were done.
- **Unchanged from the audit:** the items under B and C there (the registries, T1, the old checker for hand-made levels, and the rest).

## 24. V1: abilities in one place, then breadth; and attention for games that aren't platformers

### 24.1 The plan (approved)

Seven stages, each reviewed on its own. The order alternates, so work for games that aren't platformers is not left to the end.

| # | Stage | What it is for | Serves |
|---|---|---|---|
| V1.1 | One definition for each ability; dash and wall jump moved; a test ability by one call | T1, the smallest useful part | Platformers (architecture) |
| V1.2 | Double jump and ledge grab moved; a dodge roll for characters seen from above; T1 closed | The registration is shown not to be for platformers only | Platformers and top-down games |
| V1.3 | Play probe: does a level run, and does it react? | Scripted games become visible to validation | Every family, mostly scripted games |
| V1.4 | Ability patterns in breadth | The builder uses what the player can do | Platformers |
| V1.5 | Real-AI evaluation: live on demand, recorded replies replayed in the ordinary tests | The path that actually makes games is tested | Every family |
| V1.6 | A precision genre and preset | The Celeste- and Meat Boy-inspired slice as something to pick | Platformers |
| V1.7 | Game checks written with the game | Decided after V1.3 and V1.5, by what they catch | Scripted games |

**Rules for every stage:**
- The cross-genre regression suite keeps playing every family: platformers (traditional, precision), Tetris, Dr. Mario, the space shooter, mining, Boulder Dash, the RPG, tactics.
- The momentum platformer is V3: a to-do, never counted as implemented or passing.
- What nothing has proven stays uncertain. Running is not winning.
- No abstraction without a use.

**Requirements recorded from the review:**

| Stage | Requirement |
|---|---|
| V1.3 | The probe reports apart: it runs without runtime errors; relevant inputs give an observable response; things act by themselves where expected; obvious runtime failures. A game that rightly waits for input does not fail because nothing moves by itself. Never "winnable", "balanced" or "correct". Seeds, a bounded budget, clear reasons |
| V1.4 | Meaningful patterns, not a number of them. For a pattern needing several abilities, each is tested by itself: without any one of them the intended route is impossible, and the bot plays it with them. The builder's and the bot's budgets stay |
| V1.5 | Claude first, the harness independent of the provider (Gemini next without a redesign). Live runs only when a person starts one, with the expected cost shown first; never in ordinary tests. Each prompt is judged on mechanics and play, not only on valid operations. Recorded: provider and model, prompt, result, tokens, cost, time |

**Deliberately not in V1:** new movement models, momentum and curved ground (V3); grid movement, reach and a solver for levels seen from above (V2); a general generator request; a stepped time model; validators for one genre of board game; merging the other registries; a cell grid for hand-drawn levels (T4).

### 24.2 V1.1 — done (awaiting review before V1.2)

**What an ability was before.** Dash lived in ten places: its runtime behaviour, its component, its profile module, the table that told profiles which component is which ability, its part of the reach model, its move rule, its route-bot step, the builder's list of mechanics, the names scripts read, and the AI's topic table. Each had to be kept in step by hand.

**What it is now: one definition, registered once** (`src/abilities/`).

| Part of the definition | Who reads it |
|---|---|
| `id`, `describe`, `plural` | The profile's module (made from it), the report, sentences ("its wall jumps aren't judged…") |
| `component` (type, label, description, fields) | The component registries: the editor's inspector, `add_component`, the AI's component list |
| `worksWith` | The runtime (an ability is given only to a model it works with) and the module's requirement, from the same field |
| `order`, `runtime` (hooks, states) | The movement model's step |
| `scriptNames` | What scripts may read (`self.dashing`), and what the script language documents |
| `reach` (its move rule with its capability numbers; estimated or exact) | The reach description, so the route solver, the level builder (capabilities, the needs check) and the validators |
| `bot` (the moves it plays, one tick's keys, when it counts as arrived) | The route bot; and so whether the reach says the ability is simulated |
| `topic` | The AI guidance topic its component is described in |

- **Only the identity, the component and the runtime part are needed.** No reach part: levels are neither built nor judged by it. A reach part and no bot part: built for, solved, and its levels stay **uncertain** (nothing played them).
- **The registry holds definitions and nothing else** (`registry.ts`: no import of any system). Systems read it when they need it; the three that keep something of their own for each ability (the module registry, the editor's component registry, the script language's table of names) are told when the list changes.
- **Dash and wall jump are each one file** (`dash.ts`, `wallJump.ts`), moved as they were: the same hooks, the same move rules, the same bot steps.
- **Patterns are not the ability's.** A level pattern says which capabilities it requires and is found by that; one pattern may need two abilities. That was so before and stays.
- **The mechanics a level can be asked for by** are the builder's own plus the abilities that have a reach part. The blueprint checks against the list there is now, and says which there are when a word isn't one.
- **The solver's moves are no closed list** any more: an ability's rule names its own.

**The proof: Glide** (`src/abilities/glide.test.ts`). An ability only that test knows: holding Jump while falling, the character falls slowly, and is carried further. It is one definition and one `registerAbility` call. No engine file names it (a test reads the sources). From that one registration:

| System | What the test shows |
|---|---|
| The editor and the AI's operations | Its component is in the registries with its setting; `add_component` gives it; a wrong setting is refused |
| The AI's guidance | Its component is listed under the topic it names, and described there |
| The profile and the report | It is an ability a profile can give; the profile shows it for the character that has it; on a character seen from above it is refused when asked for, and reported as doing nothing when it is there |
| The runtime | With Jump held the character is much longer in the air; without the component it falls as ever |
| Scripts | `self.gliding` is a name scripts may read, true while gliding; unknown again once the ability is taken out |
| The reach | A capability with numbers from the component's own setting; estimated; not simulated |
| The level builder's vocabulary | `focus: ["glide"]` is accepted; a word that is no mechanic is refused with the list |
| The builder and the solver | Its pattern is built only for a player that has it; the route goes by a glide; without it there is no route |
| Validation, no bot part | Built, solved, and **uncertain**, never validated; said plainly |
| The checker for hand-made levels | "Its glides aren't judged by the jump checker…": unjudged, in the ability's own words |
| Validation, a bot part added to the same definition | The bot plays the glides on the real runtime; the same levels are **validated** |
| Taken out | Every system has forgotten it |

**Where abilities are in the code now** (checked by a test on the sources, comments left out):
- **Implementing or registering dash or wall jump:** `abilities/dash.ts` and `abilities/wallJump.ts`, and no other file.
- **Still naming them, each for its own reason:** the AI's guidance prose; the two patterns that require them; a worked example script for the AI; a regression game made with them. (And one unrelated word: "dash" as a line style in the editor.)

**Non-regression.** Every golden is unchanged: the 9 games, the 17 movement traces, the validation snapshots and sweeps, the reach-aware suite (the bot's play frame for frame), camera, dungeons, turns, sessions. The AI's instructions are inside their budget.

**Limitations:**
- **Double jump and ledge grab are not moved yet** (V1.2). They are still registered with the runtime by themselves, hard-coded in the reach model, and their modules are declared by hand. T1 closes when they move.
- **Holding a wall is shared vocabulary, not one ability's.** The route solver's "mode" for it lives in the move-rule helpers, and the bot's own jump presses into a wall when a step ends on one. Both dash and wall jump use it.
- **A component registry made before an ability is registered doesn't get its component** (only the editor's own follows). Tests that register an ability make their registry afterwards. *(Gone in V1.2: §24.3.)*
- **The topic text for an ability is its component's description.** Longer guidance prose is still written in the topic.
- **The exported player now carries the abilities' move rules and bot steps** with their runtime part: one file each, a few kilobytes.
- **The other registries are as they were** (camera, turns, generators: two or three registrations each). Whether this approach suits them is assessed in V1.2, on paper.

### 24.3 V1.2 — done (awaiting review before V1.3)

**T1 is closed.** The five abilities there are, each one definition in `src/abilities/`:

| Ability | Works with | Its part in the reach | Bot part |
|---|---|---|---|
| Double jump | Run and jump | In the jump table: more jumps in the air | None needed (judged as jumps are) |
| Ledge grab | Run and jump | In the jump table: a ledge caught above the jump's peak | None needed |
| Wall jump | Run and jump | A move rule, estimated | Yes |
| Dash | Run and jump | A move rule, estimated | Yes |
| **Dodge roll** (new) | **Walking from above** | None: levels from above have no jump table and no route solver | None |

- **There is no other way to register an ability.** The runtime's own ability list is gone (`runtime/movement/abilities.ts` is deleted), and so are the reach model's registration, the table that matched components to abilities, and the modules declared by hand.
- **A reach part can be "in the jump table".** The table knows two kinds of boost (more jumps in the air; a ledge caught above the peak); an ability says how much it gives of each. The level checker and the jump table read the sum; neither names an ability.
- **The words the AI uses** for an ability ("a double jump") and the words of a request that ask for it are in its definition too.
- **Script names of an ability with a guidance topic** are described in that topic, with its component, not in the instructions every request carries. That is how the instructions stayed inside their budget with a fifth ability.

**Changed from the plan:** capability numbers for double jump and ledge grab are not added here. Nothing reads them until patterns require those abilities (V1.4), so they come with that.

**The lifecycle of the registry, as a rule:**

| Rule | How it holds | Test |
|---|---|---|
| The engine's abilities are registered when `src/abilities` is loaded | Every part that reads abilities imports it, so they are there before anything can ask | Each entry point loaded alone, in a fresh module graph, has all five: components, the runtime, the profile's modules, the script language, the reach model, the builder's vocabulary, the route bot |
| The editor, the runtime and an exported game have the same abilities | The exported game's page loads the same play view, so the same runtime, which imports the abilities | The import chain is checked in the sources; an exported game is played in the browser tests |
| **There is no "registered too late"** | A component registry reads the abilities' components whenever it is asked (it keeps no copy). The runtime, the reach, the bot, the vocabulary and the guidance read the list when they need it. The two systems that keep something of their own (the profile's modules, the script language's names) are told of every change | A registry made before an ability is registered has its component from then on; a game already running uses it at the character's next step; taken out, it is gone everywhere |
| A wrong registration is refused at once | The same id or component twice; a setting whose default isn't valid | Yes |
| A game with the component of an ability that isn't registered is told so | Loading warns ("unknown component type"); the compatibility report says it does nothing | Yes |

So the limitation recorded in §24.2 (a component registry made before an ability is registered) is gone, not documented around.

**The dodge roll** (`abilities/dodgeRoll.ts`): the first ability for characters seen from above.
- **In play:** a press of its key rolls the character the way the keys point (the way it last headed, when none is held), fast, for a moment; it can't be steered meanwhile and (unless switched off) can't be hurt; then it walks on, and waits before the next roll. Walls stop it as they stop walking. Seen at an angle, it goes the way the keys point on the screen, as walking does.
- **It has a component and a runtime part, and nothing else.** No reach, no bot: nothing is built or judged by it, and nothing claims to be.
- **On a run-and-jump character** it is refused when asked for through the profile, reported as doing nothing when its component is there, and does nothing in play (Space is still its jump).
- **No engine code was written for it** beyond its definition: the top-down movement model already called an ability's hook, and no ability had used it.
- **Regression:** two new movement traces (from above, and at an angle). The shooter and Boulder Dash of the suite have no roll and play as they did.

**On paper only: would the same approach suit the other registries?**

What made it worth doing for abilities: five instances, about eight systems reading each, and more of them coming in V1.4. By the same three questions:

| Registry | Instances | Systems reading each | More coming soon? | Verdict |
|---|---|---|---|---|
| Camera behaviours | 3 | 2 (the camera pipeline; the profile's report) | One, perhaps, with arenas (V5) | **Yes, but then.** Three registrations for a plug-in, and a behaviour with no implementation is skipped without a word. Move them to one definition each when the fourth is written, not before |
| Turn systems | 1 | 2 (the script statements; the report) | None planned | **No.** One system, a thin adapter. The three registrations cost nobody anything. Only if a second turn system is really built |
| Generators | 2 (one while editing, one at play) | 3 (the builder; the runtime; the report) | A second edit-time one with V2 | **Not this way.** Their problem is the request, which is the sections builder's own (audit B9): that is designed with the second generator |
| Progression | 1 | 2 (the session; the report) | V5 or V6 | **No**, until then |

One thing found on the way that would be cheap whenever the camera is next touched: a selected camera behaviour that has no implementation should be reported, as progression already does.

**Limitations:**
- **The hanging and the climbing of a ledge grab are still the arcade model's** (its host has the geometry of it). The definition says when a ledge is caught.
- **A double jump's count now starts over with a respawn** *(looked into and made a rule in §24.4)***,** as a dash's charges do: its state is the ability's own, cleared with the rest. Before, a character that had used its air jump and was put back in mid-air had none until it landed. No golden or test saw the difference.
- **The roll's default key is Space,** which also fires a Shooter in a game seen from above: its component says so and offers two other keys. *(Changed in §24.4: a key of its own.)*
- **While it can't be hurt, the roll blinks,** as anything that can't be hurt does.
- **No starter has the roll,** and it is not played in the browser tests (only its place in the profile dialog is checked there). *(Played there since §24.4.)*
- **In the isometric starter the roll is tested where blocks stop one of its two axes:** it is shown to go the way walking goes there, further, not along a free diagonal.

### 24.4 V1.2 follow-ups (from its review)

**1. A respawn and a character's abilities: the rule.**

- **What the engine did before V1.2** (measured by running the commit before it): a respawn refilled a dash and did **not** refill a double jump. A character that had used its air jump and came back in mid-air had none until it landed; its dash was ready. The two abilities kept their counts in different places on the character, and only one of the places was cleared.
- **The rule now, on purpose:** a respawn is a fresh start for a character's abilities, every one alike. It has what it has when a level starts: its air jumps and dash charges full, no wait before a roll. Each ability's state is its own and all of it is cleared together (`runtime.ts` `respawn`).
- **Why this one and not the old one:** it is what a level's start already does, what a dash already did, and what a player expects of coming back. The old behaviour for a double jump was a side effect of where its count was kept.
- **What it changes in play:** one case only: a character with a double jump that comes back in mid-air (its start or its checkpoint is in the air) after using its air jump. It can jump again at once. Landing refilled it before and still does.
- **Tested directly** (`abilities/abilities.test.ts`): double jump (one and two extra jumps; a setting lowered in play), dash, both on one character, and the roll's wait.

**2. A key of its own for the roll.**

- **A new action, `special`:** Shift on the keyboard (both), the right shoulder button and the left trigger on a controller, a touch button on phones. No other action has its keys.
- **The roll listens to it by default.** Space, X and E are still offered in its component.
- **Nothing a game had stops working when the roll is added:** a shooter given the roll fires as often with Space and with X as before, and neither rolls; Shift rolls, and firing goes on meanwhile (tested).
- **It is an action like the others:** a game can give it other keys (the Controls dialog, `set_controls`), and scripts can listen to it (`key: "special"`).
- **An ability says which keys it listens to** (`keys` in its definition). The play screen's hints say so ("Shift rolls", or the game's own key) and a touch button is shown for a key that has none yet. A dash says its key the same way.

**3. The roll played in the browser.** A game seen from above made by the (stubbed) AI's operations: the hero with a roll, three hazards in a row, a wall beyond. In the real play screen:
- the profile lists the hero with its roll, and a dash can't be given to it;
- the hints say "Shift rolls";
- Right and Shift: it is past the hazards in well under the time walking takes, and nothing hurt it;
- it comes to the wall; a roll into the wall goes no further;
- walking back through the hazards without rolling, it is hurt.

**Limitations after these:**
- **A dash still shares X with a Shooter by default.** Its default is unchanged (existing games and their traces depend on it); `special` can be offered for it when dashes are next worked on.
- **The roll still blinks while it can't be hurt.**
- **No starter has the roll.**

### 24.5 V1.3 — the play probe (done, awaiting review before V1.4)

**What it is.** `runtime/playProbe.ts`: `probeLevel(project, sceneId, registry, options)` plays a level on the real runtime for a bounded time and returns a `ProbeReport` (`core/debug/probeReport.ts`): what it saw, in four parts kept apart. It has no idea of genres. What it expects comes from the level as it runs.

**What it is not.** It is not a validator, has no verdict, and no word for "validated", "winnable", "balanced" or "correct". It is outside the validator registry: nothing it sees changes a level's validation, so an uncertain level stays uncertain. Nothing found is "nothing found in this time", and every report says so.

**The four parts.**

| Part | What it says | Wrong when |
|---|---|---|
| 1. Runs | **Runtime faults** in any run: script errors, the game's own errors such as a level that isn't there, the engine stopping, a place or speed that is no number. Each with the keys pressed in the run it showed in | There is one: these are wrong whatever the game is |
| 2. Keys | For each key something in the level listens to: who listens, whether pressing it changed anything, what changed, and whether it only answered after another key | Never by the probe: a caller says which keys must answer |
| 3. By itself | What happened with no key pressed, and whether the level is one where that is expected | Never by the probe: a caller says whether things must act |
| 4. Suspicious | Things that often mean a broken game and may as well be how this one is meant to play (listed below) | Never by the probe: only for a caller who says they aren't meant |

Besides these: **notes** (things seen that may or may not be meant: "with no key pressed, Player died after 4.4 s") and **not judged** (what wasn't tried or couldn't be told, each with its reason).

**How a key's effect is told.** The level is played twice from the same seed, once with the key and once without, and the two are compared ten times a second. They only differ if the key did something. What is compared is what a player could notice (where things are, things appearing and going, which way they face, health, what is drawn on the screen, messages, sounds, the menu, the cursor, the level) and, apart, the variables. A key that only changed variables did nothing to see.

**The runs, in order** (each stops being run when the budget has no room for it, and that is said):
1. No key pressed, 6 s. Who listens to which key and what is set to act alone are read from this run.
2. The same again, 2 s: if the two differ, the level doesn't repeat from the same seed and no key is judged (said, not guessed).
3. Each listened-to key by itself, 4 s: a tap, a hold, a tap.
4. Keys at random, 8 s: for what only shows when keys are combined.
5. Each key that did nothing though something always listens to it, again after each of up to three keys that did (a title to start from, a menu to open first).

**Where expectations come from: the level as it runs, never the kind of game.**

| Read from | Gives |
|---|---|
| A character's movement model (`keys` on the model: `move`, and `sometimes` for a ladder's Up) | The keys that ought to move it |
| Its abilities (`keys` on the ability definition) | The key each listens to, for some states only |
| A Shooter fired by a key | Fire (and Space, seen from above) |
| A switch used with a key | Interact, from beside it only |
| Scripts on the things there (placed, generated or made in play) | Each key a handler or an expression reads; a menu's and a grid cursor's keys |
| Patrol, a path, Wander, Jumper | Things that ought to act with no key pressed |
| Turns being taken, a menu or cursor up, or paused from the start | The level waits for the player: nothing moving is right |

**Two kinds of finding, never mixed** (refined after the review of V1.3):

| | Confirmed runtime faults | Suspicious things seen |
|---|---|---|
| What | Script errors, the game's own errors, the engine stopping, a place or speed that is no number | The six measures below |
| Wrong? | Yes, in any game: nothing can be meant to raise an error or be at no place | Not known: the probe can't tell a mistake from a design |
| In the report | `errors` | `suspicious`, each with its kind |
| `probeFound` | True | Never |
| `probeUnmet` | Always counted (unless the caller turns that off) | Only the kinds the caller says aren't meant (`notMeant`) |
| Debug tab | ● "Runs", with **✦ Fix** | ▲ "Worth a look · Often a mistake; may be meant", with **✦ Ask the AI** |
| What the AI is sent | "Fix this problem: …" | What was seen, to say whether it looks meant, and to change nothing if it is |

**The six suspicious things** (each a measure with a fixed limit; the limits are unchanged):

| Kind | Seen when | Meant in, for example |
|---|---|---|
| `immobile` | A character's own movement keys never changed its place (turning doesn't count). Not judged while a menu or turns have the keys | A turret that only shoots; a hero held until something frees it |
| `silent_shooter` | A Shooter's key changed nothing | A gun that is empty at the start |
| `nothing_acts` | Everything set to act alone stood still and nothing else happened (one of several standing still is a note) | Guards that wait behind doors |
| `early_setback` | In every run, whatever was pressed, a steered character died or was put back, or the level started over, within 2 s | An opening that kills |
| `early_win` | The level was won within 1 s with no key pressed | A title card that goes on to the game; an idle game |
| `many_things` | 500 more things than at the start (the probe stops that run there: its own bound) | A storm of particles |

**What is not even suspicious:** nothing happening by itself in a level where nothing is set to; a key for some places only (a ladder's Up) doing nothing where it was tried; a level that takes turns, has a menu up or is paused, waiting.

**What a caller who knows the kind of game asks:** `probeUnmet(report, { keys, byItself, notMeant })` lists what of that wasn't seen.
- A shooter's caller asks for its fire key and for things acting by themselves, so moving alone is not enough; a tactics game's caller asks for neither.
- A platformer's caller says a hero that can't be moved and a death at the start aren't meant (`notMeant: ['immobile', 'early_setback']`); a turret game's caller doesn't.
- With nothing said, nothing suspicious is held against a game.
- The tests use it for every family now; the real-AI evaluation (V1.5) is its next user.

**Bounded and repeatable.**
- A budget in seconds of the game's own time (default 90): the same on every machine. What doesn't fit is listed as not tried.
- A seed (default 1) for everything random in the level. The same game, seed and budget give the same report.
- A stop in real time (default 6 s) for a level too slow to play, said when it stops a probe.
- It leaves the game and `Math.random` as they were.
- It takes 0.05 to 0.5 s for the games of the regression suite, 1.3 s for the roguelike starter.

**Where it shows.**
- **Debug tab → Play check:** "Check by playing" runs it on the level and lists its lines by part, with the game's own key names. A runtime fault has "✦ Fix". Something suspicious has no Fix: it says "Often a mistake; may be meant" and has "✦ Ask the AI", which sends what was seen and asks whether it looks meant, to be changed only if it is a mistake. After a change the check is marked as older than the game.
- **The AI:** `context.debug.playCheck` (the lines, each with its part; the seed; whether the game changed since; what the check doesn't say), only when the user ran one. The debugging topic says: "runs" are faults; "suspicious" lines may be how the game is meant to play, and the game is never changed for one unless the user says it isn't meant.
- **Not automatic.** It is not run after a build, and nothing it finds is sent back to the AI by itself: both cost time or tokens on every build, and whether they pay is for the real-AI evaluation (V1.5) to measure. V1.7 is decided with that.

**What it reported.**

| Games | Result |
|---|---|
| 14 games of every family (the regression suite's and the starters) | No fault, nothing suspicious; each shows what its kind is asked for |
| 7 games saved by earlier versions | No fault, nothing suspicious |
| 5 games with a runtime fault made on purpose | Each a fault, in the errors |
| 9 games showing something suspicious, 4 of them meant (a title card, an opening onto spikes, one into a pit, a turret) | Each seen and said, none a fault; unmet only for a caller who says it isn't meant |
| A game paused at a title until Jump | First wrongly marked for its patrol standing still; found by its test and corrected: a paused level waits |

**Tests** (`runtime/playProbe.test.ts`, 41):
- Every family with its expectations; saved games; a shooter without its gun (moves, and that is said not to be enough); turn-based and still games not marked for waiting.
- Who listens, by source; a key only after another; one patrol shut in (a note) and all of them (suspicious).
- **Runtime faults:** an error only a key brings out; a level that isn't there; a movement model that isn't there; the engine stopping; a place that is no number.
- **Suspicious, and meant:** a title card that completes its level (early win); an opening onto spikes and one into a pit (early setback); a turret that only shoots (immobile). For each: no fault, `probeFound` false, its line without a judgement, nothing unmet for a caller that says nothing, unmet for one that says it isn't meant.
- **Suspicious, and a mistake for its caller:** a goal put on the start; a platformer's hero that only turns; a game paused for good; things made without end.
- The six kinds are fixed, and no game of any family shows one.
- Not judged: a level that doesn't repeat, a model that doesn't declare its keys, a room template, what the budget didn't fit, a level too slow.
- The same seed twice; no validator (uncertain stays uncertain; no verdict words); the AI's context (a suspicious line marked as that, the guide saying to leave what is meant).
- Browser: the Debug tab's check on a game seen from above; the same game paused for good: listed as worth a look with no Fix, asked about (not ordered to fix), and gone after the AI's change.

**Limitations.**
- **It starts at the level's start and stays near it.** Nothing later in a level is reached, so nothing there is seen.
- **Keys are tried one at a time** (and once at random). A move needing two keys together, or a sequence deeper than one opening key, is not looked for.
- **One seed by default.** A level whose first seconds differ much by chance is seen once.
- **A key for some places only can't be judged:** it is reported as doing nothing where it was tried, with no blame.
- **For a game made of scripts, what ought to happen by itself is not known:** the report says what did, and which scripts act by time. Only patrols, paths, wandering and hopping are expected to move.
- **A character moved by a script, not a movement model, is not checked for being movable.**
- **What a player could notice is read from the game's state, not its picture:** a change that is only an animation frame is not seen.
- **Only the keys.** The runtime has no mouse or touch input of its own to probe; touch buttons press the same actions, and are still not tested on a device.
- **It runs on the page's own thread:** the editor waits up to about a second.

### 24.6 V1.4 — ability patterns in breadth (done, awaiting review before V1.5)

**What it is.** The level builder had two sections that need more than the jump (a gap to dash across, a shaft to climb by wall jumps). It now has six, chosen for being different things to do, not different sizes of one obstacle. Two of them need both abilities.

**The six.**

| Pattern | Requires | What the player does | Why the ability is needed | Variants |
|---|---|---|---|---|
| `dash_gap` (F6b) | dash | Jumps and dashes across | The gap is wider than it gets across without the dash | plain, over spikes |
| `dash_rise` (new) | dash | Jumps and dashes upward | The cliff is higher than it gets up without the dash, by a row or two | a cliff up to higher ground; a wall to get over and down again |
| `wall_shaft` (F6b) | wall jump | Walks in under a hanging wall and kicks from wall to wall | The cliff is higher than it gets up without wall jumps | one |
| `kick_back` (new) | wall jump | Jumps onto the cliff's face, kicks back and up onto a ledge behind it, jumps from the ledge onto the top | The ledge is a jump and a kick above the floor, the top a jump above the ledge: higher than it gets without the kick | the ledge a block, or a jump-through platform |
| `dash_shaft` (new) | dash **and** wall jump | Dashes upward to catch a wall, then kicks to the top | The hanging wall ends too high for a jump and a kick to get onto it (so not without the dash); the cliff is higher than a dash lifts (so not without wall jumps) | one |
| `dash_cling` (new) | dash **and** wall jump | Dashes across a pit to catch a cliff's face, kicks back and up onto a ledge hanging before it, jumps onto the top | The face is further than any jump reaches a wall (so not without the dash); the ledge and the top are higher than a dash gets to across a pit (so not without wall jumps) | a pit out of the level; a trench of spikes |

**How the requirements of the review are held.**

| Requirement | How |
|---|---|
| A section requiring two abilities needs both | The builder checks every level it makes: for each capability its sections require, by itself, the route solver must find no way to the goal without that capability's moves. A level that can be won without one is thrown away and built again. Tested for every pattern, variant and seed, and for the two that require both with the dash alone and with wall jumps alone |
| The solver establishes the route | As before: the route solver, with the player's own move rules. The tests assert the route goes through the moves of every required ability |
| The bot plays it | As before (F6b): a level whose route goes through estimated moves is validated only when the route bot has played it to the goal on the real runtime. The tests play each again on the level as the editor would have it |
| Only for characters with the abilities | `requires` on the pattern, checked against the reach's capabilities before it can be picked. A section whose ability isn't needed for it by this player is not picked either (below) |
| Unchanged without the abilities | The patterns are filtered out before anything random is drawn. Tested directly: a plain player's classic and puzzle levels are row for row the same with the six patterns registered as with none. The earlier goldens are unchanged |
| The budgets stay | The same limits (12 builds a level, 8 of them played, 120 s of play each). Measured below |

**What makes a section be for a player (all read from the player's own numbers, none written down for a kind of game).**
- **Its size:** from the reach's capabilities (a dash's `cells` and `up`, a kick's `rise` and `away`), the jump's rise, and what the player gets over without a capability, measured by the solver itself.
- **Whether it is offered at all** (`width` answers "none" for this player): no `kick_back` for a player whose dash upward gets it up that cliff anyway; no `dash_rise` or `dash_shaft` for a dash that only goes sideways.
- **Whether a floor has room for it** (`climbs`): a level of several floors has room for a two-row climb only, so the higher climbs are not picked there. Before, such a pattern was picked, failed, and used up one of the section's tries.

**A climb after a climb.** After one climbing section the ground is as high as it may go, and no second climb fitted: in a level about wall jumps, the first shaft was the last. A climb now starts from the entry's floor where that has room, and otherwise drops first (two cells to walk off, then a pit as deep as it takes) and climbs out of the pit. `wall_shaft` does the same (its version is 2).

**The check that a section's ability is needed now runs before the route bot.** It is a search (milliseconds); the bot playing a level takes far longer, and a level that fails the check is thrown away. Nothing changes for a level without ability sections.

**Measured** (40 levels each, seeds 1 to 20 at two difficulties, nothing asked for but no moving platforms):

| Player | Levels with an ability section | Sections seen | Each (worst), after | Each (worst), before |
|---|---|---|---|---|
| Dash and wall jump | 22 (before: 12) | dash_rise 12, wall_shaft 8, dash_gap 6, dash_shaft 3, dash_cling 1 | 319 ms (1.5 s) | 192 ms (0.7 s) |
| Dash | 13 (7) | dash_gap 10, dash_rise 8 | 152 ms (0.5 s) | 233 ms (1.3 s) |
| Wall jump | 11 (8) | wall_shaft 8, kick_back 6 | 159 ms (0.6 s) | 129 ms (1.1 s) |
| None | 0 | none | 61 ms (0.1 s) | 61 ms (0.1 s) |

- All 160 validated, each with an ability section played by the bot. Asked to be about the abilities (a focus), 39 of 40 levels of a player with both have such sections.
- The times are of one machine and vary by a tenth from run to run; the test's limit is 3 s a level, as before.

**Considered and not built** (each would have been another name, not another thing to do, or is not something the solver and the bot can stand behind today):

| Idea | Why not |
|---|---|
| A wall slide down a shaft past spikes to a side exit | The floor has two rows under it, so there is depth for it only after a climb; and the bot's step onto the wall just under its own ledge fails. A different thing to do, worth a later look |
| A dash across onto the wall of a hanging shaft | The solver's flight goes a row over the take-off, into the hanging wall. A dash lower in the jump would pass under: a move the dash's rule doesn't have |
| A dash along the ground under a low ceiling; a kick off a wall and a dash in the air | New moves for the dash's rule and its bot part, each to be estimated and confirmed: not without evidence they are needed |
| Chains of one obstacle (two dash gaps with a pillar between), a gap up to a higher ledge | One obstacle in another size |
| Patterns that require a double jump or a ledge grab | Both are in the jump table: every classic pattern is already sized by them, and a pattern in cells can't need a ledge grab (it adds less than a row). The capability numbers planned for them are therefore not added: nothing would read them. The route bot does not press Jump again in the air, so a level for a double-jumping player is judged by the table, as before, and not played |

**Found on the way, not changed.**
- **Whole levels were thrown away for their last section** ("no room was left for the goal"). Looked into and put right in §24.7.
- **On a level of several floors a section can be bypassed** by dropping through a gap to the floor below. The builder's check catches it (the level is built again); it costs builds.

**Tests** (`levelGen/abilityPatterns.test.ts`, 22; `reachAware.test.ts` as before):
- The six, their requirements, and that what the player does differs: six different sequences of moves.
- Each pattern and variant, five seeds at two difficulties: validated; the solver's route through every required ability's move; played by the bot; no way without any one of the required abilities; no way without any.
- The two that need both: a way with both, none with either alone, the dash first.
- Only for a player that has what a section requires (named, and in free levels); not for one that doesn't need it.
- Sized from the abilities' numbers (a weaker kick, a longer dash).
- A climb after a climb; levels about the abilities (all five of a player with both come up); several floors; the same seed twice; the time.
- A plain player's levels the same with the patterns as without.

**Limitations.**
- **Two abilities.** Wall jump and dash; double jump and ledge grab as above.
- **On one floor.** The three higher climbs need four rows; levels of several floors have two.
- **`dash_shaft` and `dash_cling` come up seldom when nothing is asked for** (4 sections in 40 levels): they need room, both abilities, and a test or twist slot. Asked for by focus or by name, they are built.
- **`kick_back` is for a player without a dash upward** (with the default numbers).
- **The bot proves one route playable on one run.** It does not say a section is fair or fun; nothing here measures that.
- **Estimated moves.** A player whose numbers are far from the defaults (a very long dash, a weak kick) gets sections sized from them, each still solved and played, or not validated.

### 24.7 V1.4 follow-up — the room an ending gets

**The question** (from the review): a goal needs one cell, and a level that scrolls can be a few cells longer. Why was a level ever thrown away for want of room for its goal?

**What was found.**

| Fact | Measured (100 classic levels, 100 puzzle levels) |
|---|---|
| The goal itself needs three cells (the goal, ground under it, a cell each side) | Its plain ending: 3. Raised on a step: 5 |
| There is always room for it | 5, 6 or 7 cells were left for the ending in every build |
| One of the three endings is wider: a last gap and an enemy before the goal ("gauntlet") | It needs 8 |
| The builder keeps 5 cells for the ending, whichever is drawn | So the wide one never fitted: drawn 32 and 33 times, too wide 32 and 33 times |
| A drawn ending that didn't fit was not drawn again: the whole build was thrown away | 142 and 152 builds for 100 levels each |
| So the gap-and-enemy ending was never built in a level left to the builder | 0 of 200 |

It was not a shortage of space in the level. It was the builder asking for more than it had kept, and giving up.

**What it does now.**
- **A level whose ending needs a few cells more is made that much longer** (one to three cells), at the far end of its last floor, just inside the wall. The ending is built as drawn. On a level of several floors the other floors are as they were: the new cells beside them are wall.
- **A game whose camera stays still keeps its levels' size** (a short level on one floor is one screen: thirty cells). There the ending is drawn again among those that fit. The engine says which: the profile's camera follows, or it doesn't (`fixedSize`, passed by the generator module; the builder itself knows no camera).
- **The ending with an enemy is not given to a level that leaves enemies out.** It used to be drawn for such a level too; it never showed because it was never built. A variant can now say what it adds to a level (`mechanics`).
- **The goal's surroundings** were already the builder's own sections: the goal is one section among them, and only its last gap and enemy were tied to it.

**Result** (the same 100 levels each):

| | Before | After |
|---|---|---|
| Builds for 100 classic levels | 142 | 108 |
| From the first build | 74 | 92 |
| Builds for 100 puzzle levels | 152 | 116 |
| Levels ending with the last gap and enemy | 0 | 22 classic, 19 puzzle |
| Made longer, by how much | none | 1 cell: 7; 2: 10; 3: 24 |
| Not validated | 0 | 0 |

**What changed for existing seeds, exactly.** Nothing is drawn differently except where a build used to be thrown away, so:
- A level that never drew the wide ending is the same to the byte. Measured on 105 recorded levels: all 76 such levels identical.
- A seed whose build was thrown away for its ending now gives that build (it gave a later one before): 29 of the 105.
- The builders' versions went up (classic 3, puzzle 2), as they do when a seed can give another level; the version is in every level's record.
- Levels already in a game are not built again: nothing in a saved game changes.

**Goldens recorded again, and why** (every other golden is unchanged, among them the classic and puzzle sweeps):

| Golden | Why |
|---|---|
| The Mario-style level of the regression suite (its play trace and its validation) | Its seed's first build was thrown away before; it is now the level |
| Levels built through the profile's generator (three saved games, 45 levels) | 16 of the 45 are now their first build; and the version is in every record |

**Tests changed, and why.**
- **"It builds up"** compared the sum of the difficulties of the tests and twists in each half of a level, which depends on how many there are. It now compares their averages (early 3.4, late 4.3), which is what it claims.
- **"Every variant builds when asked for by name"** asked for it in three seeds of three. With one seed's first build now kept, one variant has no room in one of them (another section takes its place, and that is said, as always). It now asks for two of three, every level validated, and never left out without a word.
- **"Free levels use the abilities"** counted `dash_gap` only; it counts any section that needs the dash.

**Found on the way.**
- **The route bot could not get out of a pool at its bank** (no ground to take off from). It showed because a recorded seed's level now has a pool. The bot now strokes up and onto the bank; tested on that level (it fails with the bot as it was).
- **Not changed: the same flaw for other sections.** A section's variant is drawn before its width is looked at; when it is too wide for the room left, the whole pattern is dropped for that slot (about five times a level). No build is lost, another pattern is picked; the wider variants come up less than their weight says. Drawing among the variants that fit would change nearly every level a seed gives, so it is left for a decision of its own.
- **Not changed: another variant with an enemy in levels that leave enemies out.** "An enemy between pipes" is built in about one in ten levels asked for without enemies (3 of 30). The way to say it is there now (`mechanics` on a variant); using it for the draw changes the levels of requests without enemies.

**Tests** (`levelGen/ending.test.ts`, 8; `routeBot.test.ts`, 1): what each ending needs; no build thrown away, the wide ending built, every level as wide as its layout plus what its ending needed; several floors (the other floors as they were, wall beside them); no enemy ending where enemies are left out; the size kept for a still camera, by option and through the engine; recorded levels the same to the byte, and the four that changed; the grid made wider; the bot out of a pool.

### 24.8 Side step — a board game that never worked (chess)

A user built a chess game with the published app (version 7b1ac9a) and sent the whole AI log. It took four
requests, well over a quarter of an hour of waiting and about $3, and the game never played. Nothing in that log was a bug in a platformer
feature; all of it was the app treating a board game as a platformer with levels, and a script too big for limits
nobody had told the AI about. What the log showed, and what changed:

| What happened | Why | Change |
| --- | --- | --- |
| The first answer (80 s, $0.60) only chose the top-down starter. | A new game starts on the platformer starter; the AI may ask for another. | A new game whose words name a board game (`BOARD_GAME_WORDS`: chess, checkers, tic-tac-toe, …) is moved to the top-down starter before the AI is asked. Only from the New game window (nothing of the user's is replaced). |
| "Puzzles to build this level around: a bridge over a gap, a spring" went along, and after the build the AI was asked again ($0.10) because "the levels lack the puzzles". | Puzzles were picked for the platformer starter, kept after the switch, and checked for in a level nobody walks through. | `levelsToGetThrough(project)`: a game whose placed things include no `CharacterController` has no level idea in its context, no puzzle check, and after a starter switch the puzzles are picked again (or dropped) for the new starter. |
| "Want 2 more levels, each a little harder?" was offered, and the request it sends carried "the level to beat". | The offer only asked whether the levels can be won. | No offer for such a game; a request for more levels is told that a level here is another board or set-up, and to ask when it is unclear. |
| The rules script was refused: "too many variables (max 40)". Sent back ($0.54, 146 s), it was refused again: "expression … is too long (max 500 characters)", and left out. The game had no rules. | The limits were sized for an enemy's behaviour, the AI was never told them, and the checker reported one problem at a time. | `SCRIPT_LIMITS`: 80 handlers, 120 variables, 40 states, 2,000 statements, nesting 12, 2,000 characters per expression (60 brackets deep). `checkScript` reports every problem at once (the same slip in many places counted once; ten named, the rest counted; a long formula named by its first 80 characters). |
| The result read "✓ Applied", with "⚠ Left out one part" as its last line. | A left-out part was one more line under the changes. | A left-out script leads the result: "⚠ NOT WORKING YET: the behavior script "…" could not be used and was left out, so what it does is missing from the game", with why, and the summary says so too. |
| A failed part sent back for correcting was cut at 12,000 characters. | A cap sized for small operations. | 60,000 characters (`PATCH_MAX`), and one longer than that says where it was cut. |
| The next request ended in "network error" after 517 s; the one after in "The AI response was incomplete" at 64,000 tokens ($1.42). Both were lost whole. | The direct API path threw away an answer that did not end (the claude.ai path already kept what arrived). | `max_tokens` 128,000 (a model that refuses it is asked with 64,000 from then on). An answer cut off at the limit, or whose connection is lost while it is written, keeps the operations that arrived whole (`readCutOff`), applied with the first line saying the rest is missing; with nothing whole, the error says what happened. |
| Had the script been accepted, a look-ahead at "medium" strength would have run into the work budget. | 50,000 statements per handler run, measured at about 2.5 ms. | `SCRIPT_WORK`: 200,000 per run, 400,000 per step (still only a runaway guard), and the error names the number and the remedy. |

**Guidance.** A new topic, `board_games` (sent by the request's words; the instructions have no room for a pointer,
30 characters under their budget), says what the turn-based topic does not: no course, no CharacterController or
goal; the board is the pieces (`thing_at`, `in_cell`, `get`), never a variable per square; one rules object with
states; the size limits and the work budget with their numbers (taken from the constants); that a signal is no
subroutine; a computer player's look-ahead spread over steps; that levels are other boards; and to say which rules
are in. Chess no longer brings the Rogue/Sokoban stepping topic.

**What this does not show.** None of it was run against a live model: the tests use stand-ins for the API and a
mocked AI in the browser. They show that the limits, messages, salvage and request notes do what is described;
whether a model now writes a chess game that plays is exactly what V1.5 is for, and a chess prompt belongs in its
set.

**Proposed, not built.** (1) A synchronous `call` statement (a named block of statements with a result): the
legality test was written four times in the refused script because there is no way to write it once; it would be a
language addition, with its own budget and recursion rules. (2) A chess prompt in the V1.5 evaluation set.
(3) An automatic "finish the rest" after a cut-off answer on the API path, as the claude.ai path does: it spends
another long request without asking, so it is left to the user for now.

### 24.9 Side step, continued — the second chess game (one live run) and its menu

The user built chess again on 0e3a445 with a live model (Claude Opus 5.5 through their own key) and sent the log
and a screenshot. **This is one run by the user, not an evaluation**: it shows what happened once.

What the log shows of §24.8's changes: the game started on the top-down starter with no answer spent on it; the
board games' guidance went along; the rules script (41,000 characters with the rest of part 1) was accepted the
first time, with no retry and nothing left out; no puzzle re-ask, no offer of harder levels. The answer said which
rules are in (moves, captures, promotion, win by taking the king) and which are not (check, checkmate, castling, en
passant): the simplification is the model's, and stated. The user reports that the game works. Not shown by this
run: whether the four strengths play differently, what "more levels" gives, a script past the limits.

It took 639 s and $2.30. 430 s of that was the model working before its first word, and 179 s writing 69,000
tokens: that is the model's time on a chess program at medium effort, not time the app lost. What the app did lose,
and the screenshot's faults:

| Seen | Why | Change |
| --- | --- | --- |
| The menu's lines ran into each other, its title ran out of the box, and the item at hand was hidden under its bar. | The kit laid the menu out for text of 0.65 × 1.3 of the asked size, while the play screen draws text in the game's pixel font, never under one game pixel per font pixel: in an 8×8 game 14 px text is 20 px tall and 16 px a letter. The bar was drawn after its line's text. | The play screen tells the runtime how it draws text (`Runtime.measureText`, `pixelTextMetrics`); the menu is laid out with that (row height, box width, text centred in its row), in whole game pixels (the 2 px border showed on two sides only), the bar before the text. A title too long for the screen wraps at its spaces. Without a play screen (tests, checks) the old estimate stands. |
| "♔" in the title was drawn as a box. | The pixel fonts have letters, digits, common punctuation and ♥. | Said in the turn-based guidance, with the advice to keep menu lines short and put a second fact on its own title line. |
| Part 2 of the build answered by asking for the rules script part 1 had just written (a request, $0.14). | The request said the scripts "are in the context now"; the context carries only their names. | The scripts part 1 wrote go along with part 2 in full (`scriptsWritten`: new or changed ones, biggest first, the same one on several objects once, up to 80,000 characters), and the request says so. |
| The result's first line was "null". | The model wrote `"changes": ["null"]` for "no lines". | `tidyChanges`: lines that say nothing are not shown or passed on. |

Left as it is: six pieces each got the same small "side color" script written out in full (about a second of
writing; an operation that sets one script on several objects would change the reply format, which is at the
strict format's limits). Scripts that draw their own text boxes with `draw` still place lines by the asked size;
giving scripts the real text size (a `text_width` function) is a small language addition, proposed, not built.

**Checked on the user's own game, and its status lines (8437dfd → next).** The user sent the chess game's file.
Opened and played in a browser, its menu is right with the fix above (the game is low-resolution, `playPixels`
128: one game pixel is about 6 px of the screen, and the measure holds there too). Its status lines at the top
left were not: the script draws "WHITE TO MOVE" and "VS CPU - HARD" as two texts of size 8, 14 px apart, and the
play screen draws each 5 game pixels tall, about 30 px: one on top of the other. That is the case left open above
(a script's own text), and it is fixed without a new script function: when the screen layer is drawn on the pixel
grid, **lines of text that were clear of each other at the size asked are kept clear as drawn**
(`keepLinesApart`): the lower one is moved down by whole game pixels (up, from the screen's bottom) until it has
the line above, its shadow and the font's line space over it. Lines that overlapped as asked (a shadow copy, two
words on one row), lines not over each other, lines anchored to different places, the kit's own menu lines and
everything in the level are left where they are; when nothing overlaps, nothing moves (a game of fine pixels is
drawn as before). Known limits, not handled: text running into text beside it on the same row (drawn wider than
asked), text over a box a script drew for it, and a column of lines too tall for the screen. A script function
giving the real size of text stays a separate proposal.

## 25. V1.5 — real-AI evaluation: implementation proposal (its first stage, V1.5a, is built: §33)

### 25.1 What it is for

Every test so far uses a stand-in for the AI. V1.5 tests the path that actually makes games: a real model gets a
prompt, the app's real request flow handles its answers, and the game that comes out is **played and judged**,
not only checked for valid operations. It answers three questions that nothing answers today:

1. Can a model, with today's instructions, make a game of each family that plays?
2. When the engine changes, do the games models made before still build and play?
3. Do the play probe's findings (§24.5) justify running it after every build, and sending what it finds back to
   the AI? (Left open in V1.3 for this evidence.)

### 25.2 What exists already, and what is missing

| Exists | Where |
| --- | --- |
| One interface every AI connection implements (`AIProvider.respond`) | `core/ai/provider.ts` |
| Claude (direct, with usage and cost per request) and Gemini (direct) connections | `editor/ai/browserProvider.ts`, `editor/ai/geminiProvider.ts` |
| The whole request flow, runnable without a browser with any provider put in (`setAIProvider`) | `editor/ai/runPrompt.ts` |
| The play probe (runs, reacts to keys, acts by itself; seeded) and the level validators | `runtime/playProbe.ts`, validator registry |
| Claude prices | `CLAUDE_MODELS` |

Missing: a set of prompts with what each game must do; scripted play (choose a menu item, move the cursor, press
keys, then look at what happened); recording and replaying answers; a cost estimate and a hard spending limit; a
report. The Gemini connection reports no token counts today, and the repository has no Gemini prices.

### 25.3 The parts

**(1) An evaluation case** is data: an id, the family, the prompt (and follow-up prompts, e.g. "2 more levels"),
the New-game choices (sprites drawn by the AI or the engine's), and its checks. About ten cases to start (25.5).

**(2) The checks, in four layers, each reported apart:**

| Layer | Asks | How |
| --- | --- | --- |
| Built | Did the flow end with the game applied? Requests, retries, anything left out or cut off? | From the flow's own outcome and trace |
| Shape | Is it the kind of game asked for? | Facts about the project: a board game has no player-controlled character and a rules script; a platformer has a player, a goal and a level the validators confirm (or leave uncertain) |
| Runs | No runtime fault; keys do something; things act by themselves where expected | The play probe, with the case's expectations |
| Plays | Does it do what the prompt asked? | A scripted play written for the case (below) |

A play script drives the game only through what the engine itself knows, never through names the AI chose: the
kit's menu (pick the item whose text matches "2 players"), the kit's cursor (move to a square, press the action
key), the player's keys, and time. It then reads what can be observed: which things moved and where, what
appeared or disappeared, the menu and messages shown, whether the level was won. For chess: pick "2 Players"; a
pawn asked to go two squares forward is two squares forward; a rook asked to jump over a pawn has not moved; a
piece moved onto an enemy piece leaves one piece fewer; against the computer, a piece of the other side moves by
itself within a time limit; the same position played on the weakest and the strongest setting over several seeded
games gives measurably different replies (if not: "the settings do not differ", a failure).

Every check ends as **pass**, **fail** or **not judged** (with the reason: "the game does not use the kit's
cursor, so squares cannot be picked"). A case is a success only when every Plays check passes; one not judged
leaves it **uncertain**. Running without errors is never success. What the model says it left out (check,
castling) is recorded with the result, and a case can require it ("full chess" would fail; "simplified chess as
stated" passes only if the statement matches what the play script finds).

**(3) Recording and replay.** A live run saves, per case, the model's answers in order, with provider, model,
prompt, tokens, cost and time for each request. No key and no request text beyond the prompt is saved; a test
searches every recording for key-like text. `npm test` then **replays** each committed recording through the real
request flow and runs the same checks: no network, no cost, a few seconds per case. That is the regression test
for "games models made still build and play". A replay tests the engine, not the model: when the request the
engine would send has changed since the recording, the report says so.

Hand-made recordings cover the failures that cannot be ordered from a model: an answer cut off at the length
limit, a lost connection, a script past the size limits. They check that each is reported as incomplete, first
and plainly, and never as a finished game.

**(4) Live runs, only when a person starts one.**
- The runner lists the cases, the model, and for each an estimated cost: the cost of that case's last recorded
  run, or, before any run, a range from the two chess builds on record ($1.4 to $2.3 for a new game the AI draws;
  less for an edit). It then waits for a yes.
- A spending limit is part of the command. Before each request the runner works out the most that request can
  cost (its input size and the answer's token limit at the model's price); if that could pass the limit, it
  stops there and reports the rest as not run. The limit is a guarantee, the estimate is not.
- The live runner refuses to start inside the test runner, and no test imports it.
- The key comes from the environment or the app's existing key store. It is never written to a file, a
  recording, a log or the repository.

**(5) Provider independence.** The harness takes any `AIProvider` plus a description (vendor, model, prices or
"unknown"). One small addition to the interface: every answer reports its usage in one common form (tokens in and
out, cost or unknown). Claude already has the numbers; the Gemini connection gets them from the API's own counts.
Gemini's prices are entered when the Gemini run is prepared, from Google's price list at that time; until then its
cost shows as unknown rather than a guess. Nothing else in the harness names a vendor.

**(6) The report**: one row per case and model: Built / Shape / Runs / Plays (pass, fail, uncertain, with the
failing check named), requests, retries, tokens, cost, time; then the totals. Saved with the recordings, and
summarized in this document.

### 25.4 Where live runs happen (a decision for the user)

- **A. In the app (recommended).** A panel under ⋯ → Evaluation, in the published app, using the Anthropic key
  already entered there (the chess builds ran this way). Pick cases, see the estimate, set the limit, run; at the
  end "Save results" downloads one file. That file, sent back here, becomes the committed recordings. It fits how
  the project is used now, and the key never leaves the user's browser.
- **B. From the command line** (`npm run eval:live`), on the user's computer or in a session like this one, where
  the key is entered in the secure credential form and never shown to the assistant. Needs the session's network
  to allow the provider's address.

The harness is the same code for both. Proposed: B's replay half in the first stage (it is needed for the tests),
A for live runs in the second.

### 25.5 The first set of cases (proposed)

| # | Case | Family | Follow-up |
| --- | --- | --- | --- |
| 1 | A classic platformer, two levels | Platformer | "add a double jump" |
| 2 | A precision platformer with a dash and a wall jump | Platformer (abilities) | |
| 3 | A top-down adventure with keys, doors and wandering enemies | Top-down | |
| 4 | A falling-block puzzle | Board | |
| 5 | A space shooter | Shooter | |
| 6 | Chess, the user's own prompt, word for word | Board | "2 more levels: other boards with matching pieces" |
| 7 | Tic-tac-toe against the computer | Board (small) | |
| 8 | A turn-based tactics skirmish | Turn-based | |
| 9 | A roguelike with a new dungeon every play | Random levels | |
| 10 | Two edits to a given game: "make the coin gold", and a seeded bug ("the player falls through the bridge") | Edits | |

Original games only, described by what they do. Each case run once per model by default (one sample, said as
such); a repeat count multiplies the cost.

### 25.6 Stages, each stopped for review

| Stage | Contents | Spends |
| --- | --- | --- |
| V1.5a | Cases, checks, play scripts (the kit's menu and cursor, keys), recording and replay, the hand-made failure recordings, the report, the common usage form. Proven on the regression games standing in for a model's answers | Nothing |
| V1.5b | The live runner with estimate and limit (25.4); the first live Claude run, started by the user; its recordings committed; the report; the answer to "probe after every build?" | The user's run: roughly $15 to $25 and one to two hours for all ten on Claude Opus 5.5, by the two chess builds; one case alone about $2.50. A rough figure until the first run replaces it |
| V1.5c | The same set on Gemini | The user's Gemini run |

### 25.7 Not in V1.5

No model judging another model's game (not repeatable, and it costs): judging is by checks and by the saved game
a person can open. No automatic "finish the rest". No script subroutines and no text-size function for scripts
(separate proposals). No change to the AI's instructions as part of the evaluation itself: what a run shows
becomes its own proposal. No ranking of models: one sample per case does not support one.

### 25.8 Risks, said plainly

- **Play scripts can be wrong, or too strict.** A correct game played in a way its script did not expect would
  fail. Each script is first proven on a game known to work (the user's chess file for case 6) and on a broken
  variant that must fail.
- **Games off the kit cannot be driven.** They end as "not judged", visibly, not as failures or passes.
- **One sample is one sample.** A pass does not show the model always succeeds; a fail does not show it never does.
- **Recordings age.** After the instructions change, a replay still tests the engine but no longer shows what
  the model would do now; only a new live run does.
- **Size.** About 50 to 100 KB per recorded case in the repository.

### 25.9 Decisions asked of the user

1. Live runs in the app (A), from the command line (B), or both?
2. The case list: add, drop or change any?
3. Model for the first run: Claude Opus 5.5 (the app's default), and a spending limit.
4. May the saved results (prompts and the models' answers; no key) be committed to the repository?


### 25.10 The plan brought up to date (after W1.1; for review; nothing is built)

§25.1 to §25.9 stand. This says what has changed since they were written, what the reviews since have added,
and what the first stage would be now.

**What exists now that did not.**

- *The recording format* (§26.2): "Save with history" writes one file with the game, every request as sent
  and every answer as read, the settings, what was spent. V1.5 reads these files; it does not make a second
  format. The files of the dash and crime-game builds were sent this way; whether they hold the answers in full
  (the page had not been reloaded) is checked first, in V1.5a.
- *Four real builds analysed by hand* (§24.9, §26 to §28): chess $2.30 and 639 s, tic-tac-toe $1.25 and 251 s,
  the dash platformer about $2.60 over three requests, the crime game $2.68 and 873 s for the first build.
  These replace the two-build estimate of §25.3: a new game costs $1.25 to $2.70 and four to fifteen minutes.
- *What the engine can run* (§30.11, §30.13): measured limits for tiles and for each kind of thing that acts.

**Added by the reviews since.**

1. *The cases cover every family*, not platformers with a few others. The list, each described by what it
   does, in its own words, never by the name of an existing game: a classic platformer of two levels; a
   precision platformer with a dash and a wall jump; a top-down adventure with keys, doors and wandering
   enemies; a falling-block puzzle where full rows clear; a falling-pairs puzzle where four of a colour clear;
   a scrolling space shooter; a mining game dug downward; a digging game with falling boulders and gems;
   chess (the user's own prompt, word for word); tic-tac-toe against the computer; a turn-based tactics
   skirmish; a small role-playing game with a map and battles; a roguelike with a new dungeon each play; an
   isometric room; an open city seen from above with cars and people; and two edits to a given game. Sixteen
   cases where §25.5 had ten.
2. *A fifth layer in the report, "Size and load"*, so that a game that builds and yet asks more of the engine
   than it can run is seen as that, not as a success:
   - each level's size in cells and in screens, and how many things are in it;
   - how many things act, by kind (walkers, patrollers, hunters, shooters, moving solids, things with
     scripts, things that can be pushed), each against the number measured in §30.13: within, over half, over;
   - a frame of play as measured on the built game itself (the middle one and the worst, over the play
     probe's run), against a frame's time.
3. *Size asked and size built are their own check*, apart from load: a case that asks for a world to walk or
   drive around says how big it must at least be (in screens), and the report says what was built. "A big
   world was made" and "many things act in it" are two capabilities and two columns.
4. *What cannot be judged is said.* A limit of the engine met by a build (the 100 shots, an actor count over
   the measured number, a level bigger than the AI's view of it) is listed with the case.

*(Corrected in §35.5: the secure form cannot hold a key for Anthropic's API. What follows was wrong on that point.)*

**Where a live run can happen** (§25.4), one thing new: this kind of session has a secure form for a key (the
key goes to the provider's address only, and is never shown to the assistant or written anywhere in the
repository). So option B can be run here: the estimate is shown, the user says go, the runner holds to the
spending limit given. Whether the app's request flow reaches the provider from here is tried in V1.5a with a
request that sends nothing billable. Option A (in the app) stays possible; the harness is the same for both.

**V1.5a now (spends nothing):**

| Part | What |
| --- | --- |
| Cases | The sixteen, as data: prompt, follow-ups, choices, what each must do, how big it must at least be |
| Replay | A "with history" file's answers run again through the real request flow, without a network |
| Checks | Built, Shape (with "size as asked"), Runs (the play probe), Plays (a script per case), Size and load |
| Play scripts | Driving a game through the kit's menu and cursor, the player's keys and time; reading what moved, appeared, was shown, was won |
| Proven on | The regression games standing in for a model's answers (each must pass its case; a broken variant of each must fail), and the saved builds already in hand if they may be committed |
| Failures | Hand-made recordings: an answer cut off, a lost connection, a script past the limits; each reported as incomplete, never as a game |
| Report | One row per case: the five layers, requests, retries, tokens, cost, time |
| Not in it | Any request to a model |

Then V1.5b (the first live run, started by the user: by the four builds on record, sixteen cases on Claude
Opus 5.5 come to roughly $20 to $45 and one to four hours; a subset costs in proportion) and V1.5c (the same
on Gemini), as in §25.6.

**Decisions still asked** (§25.9, unchanged, plus one):

1. Live runs here with the secure form (B), in the app (A), or both.
2. The case list above: add, drop or change any.
3. The model for the first run and a spending limit.
4. Whether saved results (prompts and answers; never a key) may be committed, and whether the four saved
   builds already sent may be, as the first recordings.
5. New: run all sixteen in the first live run, or a first six (one per family furthest apart: platformer,
   falling blocks, shooter, chess, tactics, the open city) and the rest after seeing what the six show.


### 25.11 Decided, and two families added (after the user's pinball and card-game builds, §31)

**Decided by the user:** live runs happen here (with the secure key form) or in the app, whichever suits at
the time; saved builds and results may all be committed (the repository is public, and a commit stays in its
history; nothing in them is secret, and each is searched for a key first). The six builds sent so far are in
`docs/builds/`.

**Two cases added, eighteen in all.** Both are kinds of game no starter stands for:

17. *A table with a ball*: a pinball table (a ball, two flippers, a plunger, bumpers, a drain; a score; three
    balls). What it must do when played: the plunger sends the ball up; a flipper pressed with the ball on it
    sends the ball away, and pressed with no ball near does nothing to it; touching a bumper raises the
    score; the ball leaving through the drain costs a ball; after the last one the game is over.
18. *A card game against the computer*: cards played one on another by colour or number, with cards that skip
    a turn, turn the order round and make the next player draw two; a player who cannot or will not play
    draws; the first with no cards wins. What it must do: the hand is shown; a card that fits can be played
    and leaves the hand; one that does not is refused and said to be; drawing adds a card, without a limit on
    the hand; the computer plays in its turn; a hand emptied ends the game. The case is run twice: with the
    request in English, and with the user's own request in Icelandic, word for word.

**Three things these two builds add to the harness itself:**

- *Reading what is shown.* Neither game uses the kit's menu or cursor, and both keep score in a script's own
  variables under names the model chose. A play script cannot go by those names. It can go by what the game
  draws: every text on the screen is known to the engine, so "a number shown went up after the ball touched a
  bumper" and "a line saying the card cannot be played appeared" can be checked without knowing a name.
- *A rejected answer is kept, word for word.* The pinball build's first answer (27,498 tokens, $1.11, four
  minutes) was thrown away as "not in the reply format", and "Save with history" kept the refusal but not the
  answer, so why it failed cannot be found out. A recording must hold what the model sent, above all when it
  was refused. Part of V1.5a.
- *Which game Play starts.* A check under "Shape": the level that Play starts is the game that was asked for.
  In the card-game file it is not (§31).

## 26. A tic-tac-toe build (one live run), and "Save with history"

### 26.1 What the run showed

The user built "a cool tic-tac-toe game" on 462f39f with Claude Opus 5.5 and sent the game and its log. It worked
the first time and, by the user's account, plays well. **One run, not an evaluation.**

| | Tic-tac-toe | Chess (§24.9) |
| --- | --- | --- |
| Time | 251 s | 639 s |
| Cost | $1.25 | $2.30 |
| Requests | 2 (objects; level) | 3 (one spent asking for code) |
| Before the first word of part 1 | 162 s | 430 s |
| Writing part 1 | 70 s, 19,000 characters | 179 s, 41,000 characters |
| Rules script | 8,700 characters, 80 statements | most of part 1 |

- **The app lost no time.** No answer spent choosing a starter, no retry, nothing left out, no request for code
  (the scripts part 1 wrote went along with part 2). Of 251 s, 232 were the model on part 1: about two thirds of
  that working it out before writing.
- **The size limits mattered.** The script's three-in-a-row test is one formula of 714 characters: under the old
  500-character limit the script would have been refused.
- **That formula is written twice** (for the computer's move, and after each move): the same evidence as chess's
  four copies for a way to write a test once (a separate proposal).
- **The board is the pieces**, as the guidance asks: marks are things on squares, read with `thing_at`; 17
  variables, none per square.

What the app got wrong, fixed here:

| Seen | Why | Change |
| --- | --- | --- |
| The AI built its own cursor from key handlers and a drawn sprite | The board games' guidance points to the kit's cursor "(topic turns)", but that topic came only with words like chess or "board game", not tic-tac-toe | Every board-game word brings the turn-based kit's guidance too |
| The enemies' guidance went along | It goes with every new game | Not with a board game |
| "X Mark: A collectible coin." "Game Master: Stairs down: reaching them wins the level." | A starter's object given another name keeps the starter's description, and no operation changes it; it is shown in the library and read by the AI on the next request | When an answer renames a starter's object and takes a component from it, the starter's description is dropped. One only renamed (the Enemy called Goblin) keeps it |

Not changed: how long the model thinks (the "fast" setting and a cheaper model are untested on such games; that
is what V1.5 measures).

### 26.2 "Save with history"

The user's proposal, for as long as the engine is being worked on: one file with the game and everything about
how it was made, instead of a game file and a pasted log whose long answers are cut short.

**⋯ project menu → Save with history…** downloads `<name>.with-history.pxlproj.json`. It opens as an ordinary game
(the extra part is ignored) and does not replace or mark the game's own save. Beside the game it holds:

- the app's version, the AI connection's settings (vendor, model, speed), what was spent, the screen's size;
- **every AI request of this visit in full**: for each question to the AI what was sent (the request as the AI
  got it with the app's notes, the game's data, the guidance and code that went along) and the answer as read,
  uncut; every step under the hood, uncut; how it ended; times. Kept in memory for the visit (the AI History keeps
  steps cut at 16,000 characters, for the last 20 requests): **a reload of the page loses the full record**, and
  the file then holds the AI History's shorter one for those requests;
- the console; the last play and the last play check;
- notes on the game: whether the app takes it for levels to get through, and for each script its size against
  the limits and the long formulas written more than once.

Never an API key: requests do not carry one, the settings saved have none, and the text is searched for anything
shaped like one before it is offered. Pictures the user attached are not in it (their kind and size only).

This is also the recording V1.5 needs (§25.3, part 3) seen from the app's side: the answers in order, with what
was sent. V1.5 can read these files rather than invent a second format.

## 27. A dash and wall-jump platformer (one live build), from its "Save with history" file

The user asked for "a cool platformer with fresh enemies and a hip player that can dash and wall jump" on 26276ae
(Claude Opus 5.5) and sent the file. The page had been reloaded before saving, so the file held the AI History's
shorter record of the three requests, not the full one (§26.2). **One build, not an evaluation.**

### 27.1 What happened

| Request | Time | Cost | Result |
| --- | --- | --- | --- |
| The game, first try | 185 s | $0.96 | **Lost whole**: "operations: expected array, received string" |
| The game, again | 349 s | $0.96 (three answers) | Applied: objects, then two levels built by the engine; one answer sent back; one part left out |
| "The player is not on the screen when the game starts" | 13 s | $0.67 | The AI set every level's camera to fit the screen's height |

The second request spent about 48 s in the app itself after the last answer: the engine built and validated the
two levels three times over (to check the answer, to check it again, to apply it). Not changed here; the same
blueprint on the same game could be built once.

### 27.2 What was the engine's, and is fixed

| Seen | Why | Change |
| --- | --- | --- |
| The player was off the screen at the start | On a screen at 125%, 16×16 sprites are drawn at 3 canvas pixels a picture pixel: a zoom of 1.2 where the camera asked for 1. The camera kept to the level's edges for the screen's full width at zoom 1, so the first 127 px of the level were outside the picture | The camera reckons with the zoom that is drawn (`drawnZoom`, `cameraView`), when the screen is measured and on every frame. The AI's fix (fit to height) worked because a fitted level is drawn exactly as asked; it is no longer needed for this |
| The first answer was thrown away | The model wrote the whole list of operations as one text (the JSON of the list) | Read as the list it is (`fillMissingNulls`) |
| "generate_level: focus: Too big: expected array to have <=3 items", sent back | Four mechanics named | The first three count |
| "There is no placed object with id scn_…", left out; Level 1 stayed "Level 1" though the answer called it "Moonlit Halls" | The AI named the level with `rename` and the level's id; no operation names an existing level | `rename` with a level's id names the level |

### 27.3 The pit with the hanging plank (Level 1)

The user could not find a way onto the plank. The section is the builder's `dash_cling` (spikes): a lip, a pit of
six cells, a cliff face, a two-cell plank two rows up and one cell short of the face, the cliff's top three rows
up. The builder's solver found a route and the route bot played it when the level was made.

Played here on the user's own file with plain inputs (run, hold Jump, press Dash, press Jump on the wall), over
144 combinations of when each is pressed:

| How | Ends on the plank or the top | Otherwise |
| --- | --- | --- |
| Jump, then dash **up and right** | 60 of 72 | not finished in the time allowed |
| Jump, dash right to the cliff, kick off it steering back | 18 of 36 | into the spikes (dashed too early) |
| The same, still holding right | 5 of 36 | spikes, or back on the lip |

So it can be passed, and a slanted dash makes it easy; but two things worked against a person finding that:

- **The key hint said only "X dashes".** It now says which ways: "X dashes the way you hold (also up and
  diagonally)", by the Dash's own setting.
- **This was the first place in the game the dash was needed**, and it needs the wall jump too. The level's plan
  was start, blocks, wall shaft, then this: the "teach" section taught neither ability. Proposed, not built
  (it changes what is built for players with abilities, and the patterns of V1.4 were reviewed as they are): a
  section needing two abilities comes only after each has had a section of its own in the game, and the teach
  section of a level about an ability uses that ability.

Also seen, not changed: with a slanted dash the top is reached without the wall jump, so the section does not
strictly need both abilities for a player who dashes up (the builder's "each ability needed" test dashes level);
and the result's "⚠ Not checked: whether the player gets everywhere" stood beside the builder's own "the route bot
played it to the goal": both true (one is about every coin and ledge, the other about the goal), but they read as
a contradiction.

## 28. An open-world crime game (one live build), from its "Save with history" file

The user asked for "a clone of the first GTA game" (guns, cars, pedestrians, police that chase, score, a wanted
stat) on f24d215 with Claude Opus 5.5, then made three follow-up requests, and sent the file with the full record.
**One build, not an evaluation.** (An original game of that kind; nothing of the named game's is in it.)

### 28.1 What happened

| Request | Time | Cost | What it did |
| --- | --- | --- | --- |
| The game | 873 s | $2.68 | Chose the top-down starter (3 s); built the game (487 s); **sent back for "there is no Goal" and wrote the whole game again (371 s, $0.94)**, this time with "reach 10,000 points to win" |
| "The wanted meter never goes up, can't steal cars, shoots a huge yellow ball" | 70 s | $0.81 | Asked for code, then fixed its scripts: scoring ran after the bullet was gone; the car had to be closer than the parked one stood |
| "The hints don't say E steals a car; Space should shoot, X steal" | 8 s | $0.16 | Changed the keys; said the hints would now show X. They did not |
| "They still don't say X gets in or out of cars" | 15 s | $0.14 | Said it cannot add to the hint bar; drew its own "X: STEAL CAR" over the player |

Played here in a browser on a screen like the user's, the game as sent works: the car is stolen, the score and the
wanted star go up, police appear.

### 28.2 What was the engine's, and is fixed

| Seen | Why | Change |
| --- | --- | --- |
| The whole game written a second time | The first answer applied, but a city to roam has nothing that ends the level; "The level can't be won: there is no Goal" went back with "send the complete corrected answer" | When the level is the only problem and a big answer applies (six operations or more, or 6,000 characters; a small one is asked for again whole, as before: its fix is to do the same thing otherwise), the answer is **kept** and only the operations that fix the level are asked for and added. Where the problem is only that nothing ends the level, the AI may answer "No ending:" and why: the game stays as it is, the result says it has no ending, and there is no warning. An AI that sends its whole answer again all the same has that answer used in place of the first (added to it, everything would be there twice) |
| A goal nobody asked for (10,000 points) | The same check | The same change: an open game can stay open |
| The hint bar never showed the action key | It showed that key only where a lever is placed, not where a script listens to it | Every key a script listens to (a handler for it, or `key()`, `pressed()`, `released()` of it) is in the hints: "X uses" |
| No way to say what a key does; the AI drew its own hint | The hint bar's words were fixed | `set_controls` takes `"names": {"interact": "steals a car"}`: said with the key in the hints, saved with the game (`settings.keyNames`), shown to the AI in the level's context. Names alone leave the keys as they are |
| The AI said the hints showed the key when they did not | Nothing told it when a key is shown | The instructions say it (within their size limit: 119,99x of 120,000 characters) |

Not established: why the first shots looked like "a huge yellow ball". The Bullet object was set as the gun's
projectile from the start (8 px, a glow of 4 px); the AI's fix set it again, a shot size and a fainter glow, and
called the earlier one "the built-in ball". The game as it was at that moment is not in the file.

Not changed: the first answer's three seconds choosing the starter (its cost is mostly the instructions being
cached, which the next request then reads at a tenth of the price); and on this screen (125%) a game of 32-pixel
sprites is drawn at 0.8 (one canvas pixel a picture pixel), so the city is small with dark margins beside it:
whole pixels were chosen over size there, and the camera fix of §27 centres the level in the wider view.

## 29. Maps and levels that were too small

The user, after the open-world crime game of §28 and the platformers before it: a clone of a game with a big map
"should at least be more than a part of a screen", and "a normal Super Mario level is several screens long and
often high as well". Both were true of what was built. This section is what was found, what was changed, and
one proposal that is not built.

### 29.1 What was found

| Seen | Measured | Why |
| --- | --- | --- |
| The crime game's city did not fill the screen across | 46 by 36 cells. On the user's screen (1522 by 696 at 125%, sprites of 32 pixels, drawn at 0.8) one screen shows about 59 by 27 cells | The top-down guidance said nothing about size. And it was never sent: the request began on the platformer starter, the AI moved the game to the top-down one, and the guidance stayed the platformer's (the level builder's guide, useless there). Found in the "Save with history" file's steps |
| Platformer levels of about a screen | The builder had three sizes: a run of 30, 52 or 76 cells, 15 high; the dash game's levels were 52 to 55 | The AI was never told the builder takes a size (`length` was in the reply format, not in the guidance), so it left it out, and the builder then picked at random: the one-screen size a third of the time, the longest one time in six |
| Levels the level menu builds (no AI) | The same three sizes, every fourth level "short" | The same random pick |

Levels drawn by hand (`draw_map`) are told "compact, one screen" on purpose (the one-screen levels of the
early stages); that is unchanged: whole platformer levels come from the builder.

### 29.2 What was changed

| Change | Where |
| --- | --- |
| Two bigger sizes, `very_long` and `huge`. A run: 120 by 19 and 170 by 21 cells (it was 76 by 15 at most), the ground with room to rise and fall, so the camera goes up and down too. A climb or descent: five and six floors, 46 by 33 and 58 by 39 (four floors, 34 by 27). A loop: 104 and 136 wide. A hub: 92 by 19 and 124 by 21. The three sizes there were are cell for cell what they were | `levelGen/blueprint.ts` `LENGTHS`, `generate.ts` `layout` |
| When nobody gives a size: `very_long`, every third level `huge`, a breather every fourth `long`. The smaller sizes (one screen, a screen and a half) only when asked for. For the AI's `generate_level` without a length and for the level menu alike; the size chosen is kept in the level's record, so "build again" and "a variation" keep it | `build.ts` `usualLength`, `usualLengthFor`; `operations.ts` |
| The builder's note and the level menu say how big the level came out ("run, very long: 120 by 19 cells, 16 sections, checked: playable"), and the AI's list of the game's levels has each one's size | `operations.ts`, `editor/levelBuild.ts`, `build.ts` `builderInfo` |
| The AI is told the sizes, and that anything "like Mario" or "like Sonic" is several screens | the levels guidance (`guideSections.ts`); not the instructions sent with every request, which are full |
| Top-down guidance, new: a game in one room or on one board is one screen; a world to walk or drive around (a city, an overworld, a town and its land, a circuit, a big dungeon) is several screens each way, at least 90 by 50 cells, a city 120 by 70 or more, the camera following and zoomed to 1.5; the big shapes as `draw_tiles` rectangles (a road or a block of buildings is one rectangle whatever its size, so a big map costs few words), `draw_map` for the detailed places | `TOPDOWN_GUIDE` |
| A level's plan may name 64 sections (it was 16). The big levels are built of up to 45, and "A variation of this level" names them all: the browser tests caught it failing on the first very long level | `blueprint.ts` |
| A game moved to another starter gets that starter's guidance: the top-down guide and the full levels guide in place of the level builder's, and the other way round | `topics.ts` `topicsOnStarter`, `runPrompt.ts` |

### 29.3 What the bigger sizes cost, and where they stop

Measured here (unit tests, one core); a browser is slower.

| Player and builder | `very_long`, `huge` | Proved playable | Slowest build |
| --- | --- | --- | --- |
| Ordinary platformer, every structure, difficulty 1 to 5 | built as asked | 120 of 120 | 2.6 s (most under 1 s) |
| The same with a double jump | built as asked | 40 of 40 | 1.5 s |
| A player who dashes, or dashes and wall-jumps | one floor (run, hub): `very_long` at most. Stacked floors (climb, descent, loop): `long` at most | 60 of 60 at those sizes | 6.8 s |
| Puzzle platformer | `long` at most | as before | as before |

Two limits, each said by the builder when a bigger level was asked for ("built long, not huge: …"), never
applied in silence:

- **Puzzle levels stop at `long`.** Every puzzle in a level is proved needed (without its lever, key or crate
  there is no way through). In the bigger sizes that took up to 37 seconds a level, failed for two of six
  descents ("it can be won without the key at …"), and one build was still running after ten minutes when it
  was stopped.
- **A player with moves that are only estimated (a dash, a wall jump) gets smaller levels.** Such a level counts
  as proved only when the route bot plays it to the goal. On routes of 200 moves and more the bot failed a jump
  or a dash somewhere on the way in most stacked levels, and a huge run took 15 seconds. At the sizes kept, all
  were played to the goal.

One more change came out of this: when a build cannot be proved because it has moving platforms (the bot does
not ride them) and needs a dash, the builds that follow in the same call are made without moving platforms. The
bigger a level, the surer it had one, and nothing was proved. No existing level or golden changed with it.

The play probe (36 seconds of play, eight runs) takes about four times as long on a huge level as on a medium
one (4 to 6 s here, 1 s before): its cost grows with what is in the level.

### 29.4 What is not proved

- The top-down guidance is words to a model. No live build was run with it (live runs are the user's to start):
  that a city now comes out several screens, drawn with rectangles, is expected, not shown.
- Zoom 1.5 for a world: on the user's screen with sprites of 32 pixels it is drawn at 1.6 (whole pixels), about
  30 by 14 cells a screen, so a city of 120 by 70 is four screens by five. On a 1920 by 1080 monitor at 100% it
  is drawn at 2: about 30 by 15.

### 29.5 Proposal, not built: a game's own screen

How much of a level one screen shows depends on the monitor. At camera zoom 1:

| Screen | Sprites of 16 pixels | Sprites of 32 pixels |
| --- | --- | --- |
| The user's (1522 by 696 at 125%) | about 40 by 17 cells (drawn at 1.2) | about 59 by 27 (drawn at 0.8) |
| 1920 by 1080 at 100% | about 60 by 30 | about 60 by 30 |
| A console of the time | 16 by 14 | |

So the same 52-cell level is a screen and a third on one monitor and less than a screen on another, and a
15-row platformer level on a big monitor sits in the middle with empty space above and below. Bigger levels
do not fix that; a game that says how much its screen shows does.

The engine has the means: the game resolution (Camera panel, "Play resolution"; `settings.playPixels`), which
draws the game on a canvas so many picture pixels high, every pixel whole, whatever the monitor. Only a person
can set it today, and no new game has one.

Proposed: a new game gets a screen height in rows, kept as its game resolution: 15 rows for a platformer (240
pixels with 16-pixel sprites), 13 for a top-down world, the whole board for a board game; the AI may set it
("show more", "closer"); existing games keep what they have. A "long" level is then about three screens on
every monitor, and the biggest six or seven.

What it changes, which is why it is a question and not a fix: every new game would be drawn with coarse
pixels (the look of §24.9's menu test: text in the pixel font, at the game's resolution), not at the
monitor's sharpness. Three ways:

- **A (recommended).** New games get it by default; the New game window shows it and lets it be turned off.
- **B.** Only when the request asks for a retro look or the AI chooses it; everything else as now.
- **C.** Leave it; rely on bigger levels and the zoom guidance.

Also open, from this work: a city or overworld generator (as the dungeon generator builds rooms): no AI words
for the map at all, and checked by walking. Not proposed in detail here.

## 30. Worlds of any size and shape: investigation and proposal (nothing built)

The user's review of §29: the catalogue of level sizes is bigger, but a catalogue is the wrong design. The
engine should make the world the game needs: a long level with real height, a tower hundreds of cells up, a
mine far down, a city wide both ways, a small board that stays small, rooms and regions that are not one
rectangle. This section is what the engine does today, measured; what limits it, layer by layer; and a plan in
stages. Nothing in it is implemented. The measuring code was temporary and is not in the repository.

### 30.1 How a world is represented today

- **A level is a list.** `Scene.entities` is one flat, ordered list. Every tile is a full entity (id, name,
  object, position, own components, tags, metadata). There is no tile layer, no grid, no chunk.
- **A level has no size.** Its extent is the box round whatever is placed in it, worked out when play starts
  (`runtime.ts`, `boundsOf`). The camera's "level" limits, and the line below which something has "fallen out"
  (the lowest thing plus 800 pixels), come from that box. Open space with nothing in it (sky above a tower,
  sea round an island) cannot be part of a level.
- **Positions are free.** World pixels as plain numbers; cells are 32 pixels by convention, not by the model.
  Nothing in the data model stops a world of any size or shape.
- **Several levels make a game.** Scripts go from level to level (`go_to_level`, `visit_level` and back). Camera
  zones mark rooms inside a level. Random dungeons carry a recipe and are built when played.

### 30.2 What limits size and shape, layer by layer

"Engine" = a limit of how the engine works that needs engineering. "Arbitrary" = a number someone chose.
"Generator" and "Checker" = limits of those parts only.

| Layer | What it does today | Kind |
| --- | --- | --- |
| Data model | No limit on size, shape or count. One list per level; saved as about 105 bytes a thing (66,790 things: 7 MB, saved in 0.16 s, loaded in 0.24 s) | none |
| Coordinates | Plain numbers: exact far beyond any world here. The scripts' point index packs cell numbers into ±32,768 cells of 64 pixels (±65,000 tiles) | Engine, far away |
| Camera | Follows in world pixels, kept inside the level's box. World size and screen size are already separate: nothing scales a world to fit a screen unless the game's camera is set to fit. The box is the contents', not a stated world | Engine: no stated bounds |
| Collision | Every moving thing is tested against every solid in the level, three times a step (`moveAndCollide` over `staticSolids`). Wall checks by behaviours scan the same list | Engine |
| Simulation | Every step loops over every thing in the level many times, tiles included (the runtime has 37 loops over the whole list; behaviours and scripts add theirs); everything everywhere is simulated, however far from the player | Engine |
| Renderer | Draws only what is on screen, but finds it by looking at every thing every frame | Engine |
| Operations | `draw_tiles`: 3,000 cells a call. `draw_map`: 6,000 cells a call. Each operation re-reads every thing in the level, so drawing one tile takes 0.2 s in a level of 2,600 things and 5 s in one of 31,000 | Arbitrary; Engine |
| Level builder (platformers) | Five structures, each a fixed shape (one floor; stacked floors; out and back; a hub), five sizes from a table. At most 40 sections a floor. Its output goes through one `draw_map`, so nothing over 6,000 cells can be built whatever the table says. Tried with 18 and 48 floors, it fails ("enemy at 23,17: the cell has ground"; not looked into) | Generator; Arbitrary |
| Dungeon generator | Any width and height from 10 to 120, 1 to 40 rooms. Bigger numbers are cut to 120 without a word | Generator; Arbitrary |
| Worlds drawn by the AI | Whatever fits in an answer: one character a cell. The crime game's answer was 37,888 characters, written in 142 s; a map of 300 by 200 alone is 60,000 | cost |
| What the AI sees | A window of 140 by 48 cells round the start. The rest of a bigger level is not shown to it at all. Building the context took 16 s at 16,000 things and 57 s at 31,000 | Arbitrary; Engine |
| Level checker | Re-reads every thing; 0.15 s at 2,600 things, 3.2 s at 67,000. Grows evenly with size | Engine, mild |
| Route solver | One search over the whole level. With the 6,000-cell limit lifted for the test, runs of 340, 680, 1,360 and 2,720 cells were all proved, in 1.5, 4, 9 and 20 s: it grows evenly, it does not explode. At most 400,000 states | Checker, mild |
| Route bot (dash, wall jump) | Plays the whole route in one go, 120 game seconds, 8 runs. One missed jump anywhere fails the level; no moving platforms | Checker |
| Puzzle proof | "Every puzzle is needed": one search of the whole level per puzzle; up to 37 s and failures at the bigger sizes (§29.3) | Checker |
| Editor | Opening a file: 0.5 s at 2,600 things, 8.6 s at 16,000, 27.5 s at 31,000 (cause not yet found). Panning and dragging in big levels: not measured | Engine |

### 30.3 Measured: where it stops today

Worlds made for the test: a city (blocks of walls on a street grid, about a third solid, enemies spread through
it), a tower, a mine full of dirt. Node, one core, this machine; "frame" is the real app in a headless browser.

| World | Cells | Things | One step of play | Play in the browser | One tile drawn | File |
| --- | --- | --- | --- | --- | --- | --- |
| City 100 by 60 | 6,000 | 2,630 | 4 to 5 ms | 17 ms a frame (smooth) | 0.2 s | 0.3 MB |
| City 150 by 90 | 13,500 | 5,682 | 15 ms | | 0.4 s | 0.6 MB |
| Run 400 by 30 | 12,000 | 5,628 | 19 ms | | 0.4 s | 0.6 MB |
| City 200 by 120 | 24,000 | 10,660 | 46 ms | | 0.8 s | 1.1 MB |
| Tower 40 by 600 | 24,000 | 10,820 | 74 ms | | 1.1 s | 1.2 MB |
| City 250 by 150 | 37,500 | 16,218 | 100 to 113 ms | over 1 s a frame | 1.0 s | 1.7 MB |
| Mine 80 by 400 | 32,000 | 31,573 | 440 to 460 ms | no frame in 3 s while walking | 5.3 s | 3.4 MB |
| City 500 by 300 | 150,000 | 66,790 | 1.4 s | | 4.5 s | 7.0 MB |

A step has 16.7 ms at 60 frames a second. **Today the engine plays smoothly up to about 5,000 things in a
level and not beyond.** The biggest level §29 added (170 by 21) has under 900. A profile of the 16,000-thing
city: a third of a step in `moveAndCollide`, a sixth in behaviours' wall checks, the rest in loops over
everything.

The data is not the problem. Saving, loading and holding 67,000 things is cheap. Every cost above comes from
doing work per thing in the whole level where only the things nearby matter, and that is fixable without
changing what a level is.

### 30.4 Genuine limits and chosen ones

- **Genuine, today:** about 5,000 things for smooth play; edits and the AI's context slow down from a few
  thousand. These are how the engine looks things up, not what it can represent.
- **Chosen numbers:** 3,000 and 6,000 cells an operation; the builder's size table, 40 sections a floor and
  five structures; the dungeon's 120; the AI's 140 by 48 window.
- **Checker limits, not world limits:** the route bot's one-go play, the puzzle proof, the solver's single
  search. The solver is in better shape than §29 said: on one-floor levels it scales evenly to 2,720 cells.
- **What §29 did that this review rules out:** it built smaller than asked when a level could not be proved
  (puzzle levels at "long", dashing players at "very long" and "long"). It said so each time, but it still
  forced the size. Under the rule proposed below those levels are built as asked and reported as unproven,
  with where.
- **A fault in §29's guidance, found here:** it tells the AI a city is "120 by 70 or more" and to draw the
  detailed places with `draw_map`. A `draw_map` of 120 by 70 is 8,400 cells and is refused (6,000 at most);
  a floor under the whole city as one rectangle is refused too (3,000). The answer would come back with an
  error and be written again. Not yet fixed: see the decisions.

### 30.5 Proposed design

Seven parts. None is specific to a genre.

**1. Engine capacity (no change to what a level is).** Look things up by place.

- Solids in a grid of cells inside `CollisionWorld`. Its questions (`GeometryQuery`: sweep, probe, wall beside,
  floor in, cell) keep their meaning; each asks only the cells it touches. Candidates come back in the level's
  order, so every answer is the one given today (the scripts' point index already works to that rule).
- The step visits only things that do something (a body, a behaviour, a script, a timer). A tile that just
  stands there is in the grid and nowhere else.
- The renderer finds what is on screen through the same grid.
- An object's resolved form is worked out once per object, not once per placed copy.
- Operations, the level checker and the AI's context ask the grid; none re-reads the level.

**2. A stated world.** `world.bounds`, optional: the level's extent in cells, or several rectangles for a
world that is not one rectangle. Absent, the extent is the contents' box as now, so every existing game is
untouched. The camera's limits, the fall line, generators, the checker and the editor's frame use it.

**3. Regions.** Named rectangles in a level ("Docks", "Shaft 2", "Boss room"), one concept in place of three
(camera zones, dungeon rooms, the builder's sections). A region is what the AI points at, what a generator
fills, what the checker reports on, what the camera can keep to, and what may sleep when far away.

**4. Sizes as data, not names.** A level builder takes the size asked for, in cells, and a shape: a list of
legs ("right 180, up 5 floors, right 120, down 40"). The builder already works this way inside: a layout is a
list of runs, each with a direction, a length and a floor (`RunPlan`). Only the function that makes layouts
from the table is fixed. The five structures and five size names stay as shorthands for particular layouts,
cell for cell what they are now, so the goldens hold. Generators' output is applied directly, not through an
operation meant for the AI's hand-drawn maps.

**5. Limits in one place, with reasons.** One module of technical limits (things in a level, cells in one
operation, work per check), each set from a measurement and changeable in a game's settings. Past a limit the
engine refuses with the number and the reason. It never builds smaller in silence, and never builds smaller
because a check could not finish: then it builds what was asked and reports what it could not prove.

**6. Checking by parts.**

- *Built levels:* each section is checked by itself, in its own window: the solver from its way in to its way
  out, and for estimated moves the bot played from its way in. Then the joins (one section's way out is the
  next one's way in) and what carries across sections (keys and the doors they open) as a small graph. Cost
  grows evenly with size. A failed section is rebuilt by itself; today one failure throws the whole level away
  and builds another, up to twelve times.
- *The result names places:* "44 sections, 41 proved, 3 not: section 17 (a dash over a pit, columns 310 to
  322): the bot missed the dash". The level is "uncertain", not smaller.
- *Drawn worlds:* regions and the ways between them: every region can be reached, everything needed can be
  got to, pockets walled off are listed with where.
- *Agreement:* for levels small enough for today's whole-level search, both ways must give the same verdict
  on every golden. That test is the guard.
- *What it does not prove:* things that cross a join (an enemy that walks into the next section, a platform
  that rides through two). Sections get a margin, and the play probe still plays the whole level; a crossing
  thing leaves that join "uncertain".

**7. Big worlds without big answers.** The AI describes; the engine builds.

- *Region fillers:* general generators that fill a rectangle of any size: a street grid with blocks, caves,
  rooms and corridors (the dungeon generator, freed of its 120), layers by depth (soil, rock, ore: a mine), a
  platform run (the section builder), a maze, open ground with scattered things. Each checked as above.
- *Stamps:* a small map drawn once (a house, a room) and placed many times.
- *What the AI sees:* an overview (one character for a block of cells, regions named) and, when it asks, the
  detail of one region. Today's 140 by 48 window becomes the detail view.
- *Sleeping far away:* optional per game, off for every existing game. See the decisions.

**Not proposed now: tiles stored in chunks.** Keeping plain tiles as numbers in chunks would carry worlds of
millions of cells, but it touches every operation, selection in the editor, scripts that ask what is at a
place, autotiling, files and migration. Parts 1 and 3 put every reader behind questions asked by place, which
is the first half of that change and useful by itself. Whether the second half is needed is a measurement at
the end of stage W1, not a guess now.

### 30.6 Stages

Each ends with the suites, the regression games and a report, and stops for review.

| Stage | What | Done when |
| --- | --- | --- |
| W0 | Before any change: speed baselines as tests for the existing games at their sizes; a harness that asks every collision question both ways (all solids, and by grid) on every regression game and compares | The baselines and the comparison are in `npm test` |
| W1 | Part 1: capacity. No model change, no new feature | Every golden and movement trace unchanged. Budgets met on test worlds of 20,000, 60,000 and 150,000 things: a step, opening the file, one tile drawn, the AI's context |
| W2 | Parts 2, 4 and 5: stated bounds; sizes and shapes as data; the limits module; the chosen numbers of §30.4 removed or moved into it | A level of any asked size is built or refused with a reason. Existing blueprints build the same levels |
| W3 | Part 6: checking by parts; §29's forced sizes removed | Same verdicts as today on all goldens. A long level for a dashing player is built as asked and reported section by section |
| W4 | Parts 3 and 7: regions, fillers, stamps, overview maps; sleeping far away (if approved) | The test worlds of §30.7 are made from requests of a few lines |
| W5 | Tiles in chunks | Only if W1's measurements show the list cannot meet the budgets at the sizes wanted |

W1 comes first because a world that can be asked for but not played is worse than one that cannot be asked
for.

**Reused as it is:** the data model; world coordinates and the camera; `GeometryQuery`; the scripts' point
index and its "same answer as looking at everything" rule; `RunPlan` layouts, patterns sized from the player's
reach; the validator registry and its three verdicts; the dungeon generator; camera zones; levels joined by
scripts; the regression games and goldens.

**Changed inside, same face:** `CollisionWorld`; the step loops; the renderer's search; how operations, the
checker and the context read a level; `layout()`.

**New:** stated bounds; regions; the limits module; section and region checks; fillers and stamps; overview
maps.

### 30.7 How it would be tested

Worlds of very different sizes and shapes, as fixtures, each made the way a user's game would be (a request's
operations, or a generator), each with the same questions asked:

| World | Shape | Why |
| --- | --- | --- |
| A board | 3 by 3 and 8 by 8 | Stays small: nothing pads it, the camera frames it |
| An arena | one screen | The same, with movement |
| A long level | 600 across, legs up and down 60 | Length and height together |
| A tower | 30 by 800 | Height alone; the fall line; a camera that climbs |
| A mine | 120 by 600, full of dirt, dug through | The most things per cell; cells that change in play |
| A city | 400 by 300, six regions, 500 moving things | Width both ways; many actors; sleeping far away |
| Rooms | twelve of different sizes, joined in a ring and a branch | Not one rectangle |
| A game of levels | five levels joined by doors, one visited and left | Regions as separate levels |
| Every existing family | at its usual size | Nothing got slower or different |

For each: it is built within the limits or refused with a reason; it opens in the editor within the budget; a
step stays within the budget wherever the player is, corner to corner; the camera reaches every edge and never
shows past the bounds; one tile drawn and one object moved stay within the budget; the checker's report names
regions or sections; what the AI is sent stays within its size; saved and loaded it is the same world. The
budgets are numbers in the tests, set at W0 and W1, not adjectives.

### 30.8 What this does not settle

- The numbers after W1 are targets until measured. The profile says where the time goes, not what is left.
- Why opening a large file takes so long is not found yet.
- The fillers are the largest new piece and the least designed here: each needs its own proposal (what it
  takes, what it guarantees, how it is checked).
- A screen's size in cells is a camera matter and stays one. §29.5 proposed a default game resolution to make
  levels feel bigger; that mixed two concerns and is withdrawn in that form.

### 30.9 Decisions asked of the user

1. **Order of work.** W0 and W1 first (capacity), then W2 to W4, as above? Or sizes as data (W2) first.
2. **Sleeping far away.** In a big world, may things far from the player stop until the player comes near
   (as games of this kind do), as a choice per game, off for all existing games? It changes play: a distant
   enemy does not move. Without it a city of thousands of actors is simulated whole, every step.
3. **Tiles in chunks.** Decide at the end of W1 from measurements (recommended), or commit now.
4. **§29 in the meantime.** Leave the catalogue and its forced sizes until W2 and W3 replace them
   (recommended: they are tested and say what they do), or take them out now.
5. **The guidance fault of §30.4.** One sentence of guidance (a map over 6,000 cells is sent in pieces) now,
   before any of this, or wait.
6. **V1.5** (§25) is still waiting for review. Which comes first.

### 30.10 Review, and what was authorised

The review agreed with the direction and decided: capacity first (W0, then W1, then stop); sleeping far away
as an opt-in policy with several levels of activity, never a blanket pause; chunks deferred to W1's
measurements; the size catalogue kept as a compatibility layer until W2 and W3; the guidance fault corrected
at once; V1.5 after W1, not dropped. It added requirements held from here on: W1 measures every part of the
work (opening and saving, editing, rendering and scrolling, collision, simulation, the AI's context, checking
and generating), each reported by itself; "the same" means the same collision answers, order of events, script
behaviour and generated levels, not the same picture; bounds must not force rectangular play, and empty space
needs no objects; shapes are described in the game's own terms, legs being one way among others; a level is
not playable because each section is: joins, keys and whatever carries across are checked too.

**The guidance fault, corrected.** The top-down guidance no longer says "a city 120 by 70 or more" or "one
rect each, whatever its size". It says what the engine does today, quoted from the numbers the operations
enforce (`core/engine/limits.ts`): one `draw_map` holds 6,000 cells and one `draw_tiles` 3,000; a bigger map is
several of them in the same level, each where the last ends; a level plays smoothly up to about 4,000 placed
things; so the ground is the background colour, not a tile in every cell. "Several in the same level make one
level" is tested, not asserted: a map of 120 by 70 in one operation is refused, the same map as two halves
side by side is one level, walked from end to end with nothing walled off at the seam.

### 30.11 W0 and W1: what was done, what each part costs before and after, what is still limited

W0 and W1 are done; nothing of W2 to W5 is started. This section is the report asked for: what changed, each
part of the work measured by itself before and after, the evidence that games behave as they did, and what
is still limited.

**W0: the baseline and the "same answers" harness (no engine change).**

- *Same answers* (`src/regression/sameAnswers.ts`, a setup file of the unit suite). Every test that steps a
  game is fingerprinted while it runs: after each step, the full state of every thing that is doing anything
  (and of every thing on the first step and every eighth), the camera, the messages, and every event in the
  order it was raised; `Math.random` is seeded from the test's name. The fingerprints were recorded on the
  engine as it was (three runs, kept only where all three agree: 458 tests, some 862,000 steps of play) and
  `npm test` compares every run with them. A different collision answer, a different order of events, a script
  that ran differently or a level generated differently changes a fingerprint and fails the test that did it,
  whatever the test itself asserts. A picture is never compared.
- *Capacity* (`src/regression/capacity.ts`, `worlds.ts`, `scripts/capacity-browser.mjs`). Test worlds of three
  kinds (a city seen from above, a mine of solid ground with tunnels, a side-on run of platforms) at sizes
  from 591 to 150,106 things, and for each: saving, opening, starting play, a step of play standing and
  walking, a tile drawn, a hundred drawn, a thing moved, a thing placed (each as one operation), the level's
  check, the AI's map, the AI's whole context; and in the real app in a browser: opening, the editor's view
  dragged, a tile drawn by hand, play starting, frames of play standing and walking with the camera scrolling.

**W1: what changed.** None of it changes what a game does; all of it changes what the engine looks at to do it.

1. *Collision asks what is near.* The solid things of a level are filed by place (`runtime/geometry/boxGrid.ts`).
   A moving thing is tested against what lies in the area its move can reach, in the list's own order. The
   result is used only if the thing never left the area looked up; otherwise the move is worked out again
   against everything, as before. So the answer is the old one by construction, not by tuning.
2. *Tiles that do nothing are not visited.* A thing made only of a picture, a collision shape and a still
   body, with no script, is left out of the per-step loops until something touches it (a script names it, a
   rule's result lands on it, it is dug, moved, hidden, hurt, a level flips): from then on it is visited like
   any other, for good. Whether a thing is asleep is kept outside the thing, so nothing a game can read
   differs. This is not the "sleeping far away" of W4: nothing that acts is ever paused, near or far.
3. *Lists made once.* What can be pushed, what is liquid, things by id, and line of sight no longer read
   the whole level on each use.
4. *An object's make-up worked out once.* Plain copies of one object share one worked-out, frozen
   definition instead of each working out its own (opening a level, the checks, the AI's context).
5. *Checks by place.* "What covers this", "what is stacked here", and what a tile drawn would overlap were
   each every-thing-against-every-thing; they ask by place now (`core/model/rectIndex.ts`).
6. *Drawing asks what is in view.* The list drawn each frame is what lies in the view, in the same order.
7. *The editor.* The level's problems are worked out once and shared by the panels that show them, and from
   4,000 things on, a moment (0.4 s) after the last change, not on every change.
8. *More things than one call can take.* "The largest of these numbers" was written as one call with every
   thing as an argument, which fails beyond some 125,000 (found by the 150,106-thing world: play did not
   start, on the old code too). The same numbers are now found by a loop (`core/model/extremes.ts`).

**What did not change:** the saved format, the model (a level is still one list of things; a tile is still
a whole thing), every operation, what the AI is told (still "about 4,000 placed things", 6,000 cells in a
`draw_map`, 3,000 in a `draw_tiles`), the level builder's sizes, the AI's view of a level (140 by 48 cells).

**Measured.** One machine (this container), node 22 and headless Chromium, one run each: small figures
differ by tens of per cent from run to run, the big differences do not. "Before" is the code of commit
d1b6af7 (W0) run on the same worlds by the same scripts. Every cell is before → after.

*Play (node): the simulation and collision of one step, and starting.*

| World | Things | Play starts | A step, standing | A step, walking |
|---|---:|---:|---:|---:|
| run 170 by 21 | 591 | 15.8 ms → 4.9 ms | 1.4 ms → 0.3 ms | 0.7 ms → 0.2 ms |
| city 60 by 34 | 1,028 | 21.9 ms → 15.6 ms | 1.1 ms → 0.1 ms | 0.9 ms → 0.2 ms |
| run 40 by 600 | 1,324 | 28.1 ms → 15.2 ms | 1.0 ms → 0.1 ms | 1.0 ms → 0.1 ms |
| run 600 by 60 | 2,078 | 27.3 ms → 11.5 ms | 7.8 ms → 0.5 ms | 5.1 ms → 0.4 ms |
| city 100 by 60 | 2,759 | 42.7 ms → 33.0 ms | 5.0 ms → 0.2 ms | 3.2 ms → 0.2 ms |
| city 250 by 150 | 17,127 | 204 ms → 59.0 ms | 127 ms → 0.9 ms | 114 ms → 0.8 ms |
| mine 80 by 400 | 31,132 | 334 ms → 163 ms | 63.6 ms → 0.2 ms | 58.6 ms → 0.2 ms |
| city 400 by 300 | 53,869 | 809 ms → 328 ms | 1.1 s → 3.3 ms | 1.1 s → 5.5 ms |
| mine 120 by 600 | 70,694 | 1.0 s → 322 ms | 198 ms → 0.4 ms | 214 ms → 0.3 ms |
| mine 160 by 950 | 150,106 | does not start → 893 ms | does not start → 0.3 ms | does not start → 0.2 ms |

A step no longer grows with the level: 0.3 ms at 150,106 things. (The city of 53,869 costs more, 3 to 5 ms:
it has 200 enemies wandering in it, and a thing that acts costs what it did.)

*Editing by operation (node): what one answer of the AI, or one command, costs to apply.*

| World | Things | One tile drawn | 100 tiles drawn | One thing moved | One thing placed |
|---|---:|---:|---:|---:|---:|
| run 170 by 21 | 591 | 97.7 ms → 16.2 ms | 112 ms → 33.4 ms | 0.9 ms → 1.4 ms | 94.8 ms → 17.5 ms |
| city 60 by 34 | 1,028 | 101 ms → 24.7 ms | 80.8 ms → 14.9 ms | 2.0 ms → 1.8 ms | 71.9 ms → 7.9 ms |
| run 40 by 600 | 1,324 | 260 ms → 40.9 ms | 220 ms → 30.8 ms | 2.0 ms → 1.8 ms | 193 ms → 26.3 ms |
| run 600 by 60 | 2,078 | 335 ms → 51.8 ms | 436 ms → 58.6 ms | 3.1 ms → 2.3 ms | 335 ms → 52.0 ms |
| city 100 by 60 | 2,759 | 185 ms → 23.4 ms | 213 ms → 24.2 ms | 2.6 ms → 10.6 ms | 140 ms → 9.4 ms |
| city 250 by 150 | 17,127 | 1.1 s → 134 ms | 1.1 s → 170 ms | 20.9 ms → 20.6 ms | 1.3 s → 67.3 ms |
| mine 80 by 400 | 31,132 | 5.7 s → 817 ms | 5.3 s → 875 ms | 40.6 ms → 57.2 ms | 5.3 s → 850 ms |
| city 400 by 300 | 53,869 | 3.8 s → 467 ms | 4.0 s → 661 ms | 63.1 ms → 73.7 ms | 3.5 s → 250 ms |
| mine 120 by 600 | 70,694 | 14 s → 2.3 s | 14 s → 2.0 s | 95.5 ms → 97.7 ms | 14 s → 2.0 s |
| mine 160 by 950 | 150,106 | not measured → 3.7 s | not measured → 4.2 s | not measured → 508 ms | not measured → 3.2 s |

*The level's check, the AI's map and the AI's whole context (node).*

| World | Things | Level check | The AI's map | The AI's context |
|---|---:|---:|---:|---:|
| run 170 by 21 | 591 | 67.3 ms → 19.6 ms | 28.5 ms → 8.8 ms | 115 ms → 32.0 ms |
| city 60 by 34 | 1,028 | 85.4 ms → 20.2 ms | 45.3 ms → 13.9 ms | 202 ms → 44.3 ms |
| run 40 by 600 | 1,324 | 86.2 ms → 17.1 ms | 52.2 ms → 6.6 ms | 282 ms → 36.4 ms |
| run 600 by 60 | 2,078 | 166 ms → 31.5 ms | 101 ms → 20.6 ms | 542 ms → 95.4 ms |
| city 100 by 60 | 2,759 | 135 ms → 43.4 ms | 74.8 ms → 27.2 ms | 578 ms → 74.7 ms |
| city 250 by 150 | 17,127 | 1.1 s → 200 ms | 526 ms → 174 ms | 15 s → 574 ms |
| mine 80 by 400 | 31,132 | 12 s → 459 ms | 7.2 s → 249 ms | 62 s → 1.0 s |
| city 400 by 300 | 53,869 | 3.3 s → 595 ms | 2.2 s → 457 ms | not measured → 1.2 s |
| mine 120 by 600 | 70,694 | 29 s → 1.2 s | 38 s → 548 ms | not measured → 2.0 s |
| mine 160 by 950 | 150,106 | not measured → 1.7 s | not measured → 1.3 s | not measured → 3.8 s |

(Before, the context of the two biggest was not measured: at 31,132 things it took a minute.)

*Saving and opening a file (node).* Unchanged, as intended: they were never the limit.

| World | Things | Saving | Opening |
|---|---:|---:|---:|
| run 170 by 21 | 591 | 3.1 ms → 3.1 ms | 8.4 ms → 11.0 ms |
| city 60 by 34 | 1,028 | 3.1 ms → 4.5 ms | 22.0 ms → 25.2 ms |
| run 40 by 600 | 1,324 | 6.9 ms → 3.7 ms | 9.7 ms → 9.9 ms |
| run 600 by 60 | 2,078 | 5.4 ms → 5.1 ms | 7.0 ms → 9.9 ms |
| city 100 by 60 | 2,759 | 5.4 ms → 7.0 ms | 19.9 ms → 22.3 ms |
| city 250 by 150 | 17,127 | 24.6 ms → 28.8 ms | 54.3 ms → 58.4 ms |
| mine 80 by 400 | 31,132 | 74.0 ms → 68.8 ms | 99.9 ms → 110 ms |
| city 400 by 300 | 53,869 | 74.9 ms → 82.8 ms | 176 ms → 158 ms |
| mine 120 by 600 | 70,694 | 190 ms → 160 ms | 242 ms → 223 ms |
| mine 160 by 950 | 150,106 | not measured → 366 ms | not measured → 356 ms |

*The level builder (node): one level built, checked and proved.* The same game and seed on both codes; the
level built is the same thing for thing in all nine (compared by content).

| Built | Size | Things | Before → after |
|---|---:|---:|---:|
| run, short | 30 by 15 | 175 | 135 ms → 59 ms |
| run, long | 79 by 15 | 387 | 207 ms → 57 ms |
| run, huge | 170 by 21 | 883 | 648 ms → 157 ms |
| climb, short | 24 by 21 | 205 | 126 ms → 28 ms |
| climb, long | 34 by 27 | 372 | 308 ms → 78 ms |
| climb, huge | 58 by 39 | 738 | 770 ms → 177 ms |
| hub, short | 40 by 15 | 182 | 103 ms → 25 ms |
| hub, long | 64 by 15 | 227 | 186 ms → 44 ms |
| hub, huge | 124 by 21 | 448 | 404 ms → 89 ms |

*The real app in a browser: opening, drawing by hand, starting play.*

| World | Things | Opens | One tile drawn by hand | A stroke of tiles | Play starts |
|---|---:|---:|---:|---:|---:|
| run 170 by 21 | 591 | 219 ms → 238 ms | 128 ms → 99 ms | 240 ms → 180 ms | 228 ms → 162 ms |
| city 60 by 34 | 1,028 | 210 ms → 195 ms | 134 ms → 98 ms | 242 ms → 206 ms | 198 ms → 152 ms |
| run 40 by 600 | 1,324 | 304 ms → 236 ms | 198 ms → 109 ms | 302 ms → 200 ms | 368 ms → 140 ms |
| run 600 by 60 | 2,078 | 556 ms → 319 ms | 321 ms → 143 ms | 424 ms → 227 ms | 946 ms → 201 ms |
| city 100 by 60 | 2,759 | 471 ms → 333 ms | 394 ms → 153 ms | 462 ms → 216 ms | 460 ms → 222 ms |
| city 250 by 150 | 17,127 | 9.8 s → 850 ms | 10 s → 239 ms | 8.9 s → 555 ms | 757 ms → 345 ms |
| mine 80 by 400 | 31,132 | 37 s → 1.0 s | 41 s → 272 ms | 40 s → 506 ms | 443 ms → 600 ms |
| city 400 by 300 | 53,869 | 81 s → 1.7 s | 84 s → 628 ms | 83 s → 924 ms | 736 ms → 304 ms |
| mine 120 by 600 | 70,694 | 159 s → 5.4 s | 171 s → 592 ms | 172 s → 964 ms | 1.0 s → 1.2 s |
| mine 160 by 950 | 150,106 | not measured → 3.8 s | not measured → 1.3 s | not measured → 2.3 s | does not start → 859 ms |

*The real app in a browser: a frame (the middle one of three seconds, and how many frames there were;
180 is sixty a second).*

| World | Things | Play, standing | Play, walking (the camera scrolling) | Editor, the view dragged |
|---|---:|---:|---:|---:|
| run 170 by 21 | 591 | 17 ms (179) → 17 ms (179) | 17 ms (179) → 17 ms (179) | 17 ms (180) → 17 ms (180) |
| city 60 by 34 | 1,028 | 17 ms (180) → 17 ms (180) | 17 ms (179) → 17 ms (178) | 17 ms (179) → 17 ms (179) |
| run 40 by 600 | 1,324 | 17 ms (179) → 17 ms (179) | 17 ms (170) → 17 ms (179) | 17 ms (180) → 17 ms (180) |
| run 600 by 60 | 2,078 | 117 ms (23) → 17 ms (179) | 150 ms (19) → 17 ms (179) | 17 ms (180) → 17 ms (180) |
| city 100 by 60 | 2,759 | 17 ms (152) → 17 ms (180) | 100 ms (31) → 17 ms (180) | 17 ms (180) → 17 ms (181) |
| city 250 by 150 | 17,127 | no frame → 17 ms (180) | no frame → 17 ms (180) | 17 ms (179) → 17 ms (135) |
| mine 80 by 400 | 31,132 | 17 ms (4) → 17 ms (179) | no frame → 17 ms (179) | 17 ms (179) → 17 ms (84) |
| city 400 by 300 | 53,869 | 33 ms (4) → 17 ms (161) | no frame → 17 ms (178) | 17 ms (170) → 17 ms (180) |
| mine 120 by 600 | 70,694 | 50 ms (7) → 17 ms (153) | no frame → 17 ms (178) | 17 ms (134) → 17 ms (180) |
| mine 160 by 950 | 150,106 | does not start → 17 ms (144) | does not start → 17 ms (179) | not measured → 17 ms (136) |

Three notes on the browser figures. On the old code, play was far slower in this script (8 frames a second
standing at 2,078 things, 10 walking at 2,759; measured twice) than in W0's first measurement of the same
worlds (60), which did not draw by hand before playing; which part of the old code that was, was not found
out, and it is gone on the new. The
editor's view dragged shows fewer frames after W1 at 17,127 and 31,132 things: one long frame (0.7 s and
1.3 s), which is the editor's check of the level, put off by 0.4 s and falling inside the three seconds;
with that check held back the same drag is 180 frames of 17 ms (measured both ways). And "play starts" in
the browser is within its own noise at these sizes (node's figure above is the engine's part).

**The same answers: the evidence.**

- 456 of the 458 tests recorded on the old engine give the same fingerprint, step by step, on the new one
  (1,318 games, 862,243 steps). The other two are tests whose own world was changed; six more were added by
  W1. The exact account is in §30.12.
- Sleeping tiles, both ways: fifteen games (the three test worlds, a built platformer level, the space
  shooter, mining, Boulder Dash, Tetris, Dr. Mario, tactics, the RPG, the dig room, and the roguelike,
  isometric and RPG starters) are played with tiles asleep and again with every thing awake, and the whole
  state compared after every step (`runtime/asleep.test.ts`). The same was done once with the games saved
  from real builds (the chess game, both dash and wall-jump games, the crime game, tic-tac-toe: twelve
  levels, 1,200 steps each): the same after every step.
- No test in the suite leaves a sleeping tile changed (the harness fails a test in which one is).
- What is drawn: the list for a view equals the whole list filtered to that view, in the same order.
- Generation: the nine levels above are identical on both codes, and the builder's own golden levels in the
  suite are unchanged.
- The suites: 1,284 unit tests pass (3 skipped, 1 to do), with every cross-genre regression game among them.
  The browser suite passes: 1,111 checks. (Once during W1 its "no AI connection" step timed out on a click
  and passed when run again at once; the final run passed first time.)

**Found on the way.**

- The 125,000-thing failure above (fixed, tested at 150,106 things in `npm test`).
- A new game's levels differ from another new game's with the same blueprint and seed. That is by design
  (a game with no theme chosen takes one from its own id, and the theme decides which obstacles are built),
  not a fault: within one game the same blueprint and seed give the same level. (The first comparison of the
  builder on the two codes made a new game each time and so compared different levels.)

**Still limited.**

- *The editor's check after a change.* It runs in one piece 0.4 s after a level is opened or last changed:
  0.7 s at 17,127 things, 1.3 s at 31,132, during which the editor does not respond. Above that it was not
  timed in the browser (in node the check is 0.6 s at 53,869 and 1.7 s at 150,106; the browser took about
  three times node's). Doing it in slices, off the main thread, or on request in big levels changes when the
  problems list updates, so it is a decision, not a silent fix.
- *Drawing by hand:* 0.24 to 0.27 s a click at 17,000 to 31,000 things, 0.6 s at 54,000 to 71,000, 1.3 s at
  150,000. It grows with the level because the level is one list that is copied and re-read on a change.
- *Editing by operation* costs in proportion to the level for each answer applied: 0.13 s at 17,127 things,
  0.5 to 2.3 s at 54,000 to 71,000, 3.7 s at 150,000. The mine costs more than a city of its size; why was
  not looked into.
- *What is solid changing during play* (a dig, a block broken, a door): the list of solid things and its
  filing are made again, 17 to 37 ms in the mine of 31,132 things and 40 to 53 ms in the one of 70,694: a
  frame or two dropped at each dig. A thing removed during play (a spent shot) re-files in the same way; not
  measured in a big world.
- *Whatever wakes many tiles* costs what it did before for those tiles from then on: a level flip wakes all,
  a rule or script aimed at a tag or group wakes every thing that has it.
- *Many things that act.* The test worlds are mostly tiles. A world with thousands of things that move or
  run scripts was not measured, and W1 does nothing for it beyond collision by place. That is W4's subject.
- *What the AI can make is unchanged,* on purpose: the caps on one `draw_map` and one `draw_tiles`, the 4,000
  things it is told about, its view of 140 by 48 cells, the builder's sizes. The engine now plays far more
  than the AI is allowed to ask for; raising what it is told belongs with W2 and W3.
- *Not measured:* memory, worlds beyond 150,106 things, other machines and real graphics hardware.

**What this says about the decisions put off.** Chunked tiles are not needed for play at these sizes: a
step and a frame no longer depend on the level's size. What still grows with the level is editing (by hand
and by operation), the check, the AI's context, and the file, all because a tile is a whole thing in one
list. Keeping plain tiles as cells of a grid instead of whole things is what would cut those. That is not
W2 (W2 is bounds, sizes as data and the limits module): it is the first half of what §30.6 called W5, and
§30.12 separates the two halves and says where each stands. Chunks for play can stay deferred.

### 30.12 After the review of W1: two clarifications, the roadmap restated, the next stage proposed (nothing built)

W0 and W1 were accepted. The review asked for two clarifications and a proposal for what comes next, with the
limits W1 left kept in view. Nothing in this section is built.

**1. The fingerprint counts, exactly.** Three numbers appeared (458, 455, 464) and one of them was wrong.

| | Tests | What they are |
|---|---:|---|
| Recorded on the old engine at W0 | 458 | Every test that steps a game, each giving the same fingerprint in three runs: 862,365 steps |
| Of those, the same fingerprint on the new engine | **456** | 1,318 games, 862,243 steps, 45 test files. This is the complete before-and-after coverage |
| Of those, recorded again because the test's own world was changed | 2 | The capacity tests "city 60 by 34" and "city 100 by 60": the player's start was moved so it could walk. Old and new fingerprints are of two different worlds, so they say nothing about W1 either way |
| Added by W1, recorded on the new engine only | 6 | Three in `runtime/asleep.test.ts`, three in `regression/capacity.test.ts`. They guard later changes; they are not evidence about W1 |
| Compared in `npm test` from here on | 464 | 456 + 2 + 6 |

The report said 455. That counted a third capacity test ("run 170 by 21") as recorded again: it was run again
by the same command as the two cities, but its world had not changed and its fingerprint came out the same as
on the old engine, so it belongs with the 456. Checked by comparing the file of fingerprints at the W0 commit
(d1b6af7) with today's, entry by entry: 456 identical, 2 different, 6 new, none gone.

Not fingerprinted, by design: the play probe's own 27 tests (`runtime/playProbe.test.ts`), because the probe
stops on real time and fingerprinting every step would spend the time it counts; the games it plays are also
played by fingerprinted tests. Tests that never step a game have nothing to fingerprint.

**2. The roadmap, with four things kept apart.** §30.11 called a tile layer "W2's subject". That was wrong,
and §30.6 itself had folded two decisions into one line ("tiles in chunks"). The four things:

| | What it is | What it would buy | Stage | Needs |
|---|---|---|---|---|
| A. Stated bounds, sizes and shapes as data, limits in one place | A level can say how big it is and what shape; a builder takes a size in cells and a shape instead of one of five names; every limit is a number with a reason | The right-sized world can be asked for, or refused with a reason | **W2** (as approved; unchanged) | Nothing of B, C or D |
| B. Named regions and making large worlds | Regions as one concept; generators that fill a region of any size; stamps; an overview for the AI; checking by parts | A big world from a request of a few lines, checked and reported place by place | **W3** (checking by parts), **W4** (regions, fillers, stamps, overview, sleeping far away if approved) | A. Not C or D |
| C. Terrain as tiles | A plain tile is a cell of a grid (a number naming its object), not a whole thing in the level's list. Things that act stay things | Editing, the level's check, the AI's context and the file stop growing with every tile; a dig changes one cell | **W5a**, conditional, not scheduled | Nothing of D. Touches every operation, selection in the editor, scripts that ask what is at a place, the saved format and a migration |
| D. Terrain stored in chunks | The grid of C cut into blocks that are loaded, saved and held separately | Worlds of millions of cells: memory and file size, not speed of play | **W5b**, conditional, not scheduled | C |

W2, W3 and W4 are as §30.6 had them. The only change to the roadmap is that W5 is now two decisions, because
C can be wanted without D and D makes no sense without C.

**Is a tile layer needed? Recommendation: no, not now. The list of things can stay while W2 to W4 are built.**

- *Play does not need it.* A step and a frame no longer depend on the level's size, measured to 150,106 things.
- *It is the most invasive change on the roadmap* and every genre goes through the code it touches. It should
  be bought with a measurement, not ahead of one.
- *Part of what it would fix can be fixed without it* (the stage proposed next), and what is left after that
  is the honest case for or against C.
- *What would make it needed.* Dense terrain is where a thing per tile costs most: a mine with dirt in every
  cell is 71,000 things at 120 by 600 cells and 150,000 at 160 by 950. On the screen measured in §29 (about
  59 by 27 cells) that is some 45 and 95 screens of solid ground. A city a third built-up is 54,000 things at
  400 by 300 cells (about 75 screens); a platformer run a hundred screens long is some 30,000. So the list
  carries worlds of tens of screens of dense ground and a hundred or more of ordinary levels. C is needed when
  a world wanted is denser or bigger than that, when memory (not yet measured) turns out to be the limit, or
  when editing is still too slow after the next stage. D only after C, for worlds of millions of cells.

**3. The limits W1 left, and where each goes.** None is dropped.

| Limit | Measured | Where it goes |
|---|---|---|
| The editor's check of the level blocks the editor after a change | 0.7 s at 17,127 things, 1.3 s at 31,132; not timed above | W1.1 below |
| One edit costs in proportion to the level | By hand 0.24 s to 1.3 s a click; by operation 0.13 s to 3.7 s an answer (17,000 to 150,000 things) | W1.1 for what can be done with the same answers; what is left is the case for C |
| A dig or a broken block during play | 17 to 37 ms at 31,132 things, 40 to 53 ms at 70,694 | W1.1 |
| A thing removed during play re-files the level | Not measured in a big world | W1.1: measured, then fixed if it shows |
| Many things that act | Not measured: the biggest test world has 200 enemies | W1.1: measured only. The figures are what W4's "sleeping far away" policies must be designed from |
| Whatever wakes many tiles (a flip, a rule or script aimed at a tag) | By construction: those tiles cost what they did | Stays as it is; reported per game if it shows in W1.1's worlds |
| Memory; worlds beyond 150,106 things; other machines | Not measured | Memory in W1.1. The others when a world wanted calls for them |

**4. The next stage proposed: W1.1, "large worlds stay editable and their limits are known".** Small, engine
and editor only, no new feature, nothing the AI is told changes. It comes before W2 because W2 is the first
stage that lets bigger worlds be asked for, and the editor should not freeze on what it then makes.

1. *The level's check off the editor's hands.* Recommended: it runs in a worker thread on the level's saved
   form (plain data), the list of problems shows "checking" until the answer arrives, and an answer for a
   level that has changed since is thrown away. The answer is the same list as today, later. If a worker
   proves awkward (the check needs the game's registered parts, which are code, not data), the fallback is
   the check on request above a size, said in the panel. Which of the two is a decision for the review; the first is preferred because
   nothing then needs asking for.
2. *A dig changes one place.* When what is solid changes, the filing by place is updated for that one thing
   instead of made again. Same answers, held by the fingerprints (the digging games of the regression suite
   are among the 456).
3. *An edit does not re-read the level.* The index by place that an operation builds for the whole level is
   kept between operations and between hand edits while the level's list is the same one. Same results,
   held by the operations' tests.
4. *Measured, nothing changed:* worlds with 500, 2,000 and 5,000 things that act (walkers, enemies with
   behaviours, things with scripts), a step and a frame; a thing removed during play in a big world; memory
   in the browser at each size. Reported as a table like §30.11's.

Done when: the same 464 fingerprints; the capacity table again with the three costs above before and after;
the editor's view stays at sixty frames a second through a check at 31,132 and 70,694 things; the
measurements of point 4 written down, whatever they say.

**5. After W1.1: W2 as approved, set out for review before it starts.**

- *A stated world.* A level may carry `world.bounds`: one rectangle or several, in cells. Absent, the extent
  is the box of what is in the level, as now, so every existing game is untouched. The camera's limits, the
  line below which a thing has fallen out, the editor's frame, the checker and the generators read it. Bounds
  say where the world is; they are not walls, and space inside them needs no objects (the ground of a city is
  the background). A world that is not a rectangle is several rectangles.
- *Sizes and shapes as data.* The level builder takes a size in cells and, for levels that turn, a list of
  legs ("right 180, up 5 floors, right 120"). The five names stay as presets that build, cell for cell, what
  they build today. Shapes are said in each kind of game's own terms: legs for a built platformer level,
  rectangles for a drawn world, width and height for a dungeon. No one shape language is forced on all.
- *Limits in one place.* Each limit a number with the measurement behind it, changeable per game; past one
  the engine refuses with the number and the reason. The silent ones found in §30.2 and during W1 (the dungeon clamped to
  10 to 120, the builder's output passed through an operation capped at 6,000 cells, the forty-section guard)
  are lifted or become refusals. What the AI is told quotes these numbers, set from W1.1's figures.
- *A size asked for is never made smaller in silence.* A named size keeps §29's behaviour until W3. A size
  given in cells is built as asked; what the check could not prove is reported as not proved, with the reason.
- *Not in W2:* checking by parts (W3), regions, fillers, stamps (W4). So after W2 a platformer level of 400
  by 60 cells or a tower 30 by 800 can be asked for and built; a big city still has to be drawn piece by
  piece by the AI, which is slow and costly, until W4's fillers.

One change to the roadmap is proposed here and needs a yes or no: bring "what the AI sees" (an overview of
the whole level, and one region in detail on request) forward from W4 into W2. Today the AI sees 140 by 48
cells around the start, which is already less than the builder's two biggest sizes; from W2 on it could ask
for levels several times that and then be unable to see what it made.

**6. V1.5 stays on the roadmap** (§25, still awaiting review). A recommendation on order, to be decided:
W1.1, then V1.5, then W2. V1.5 is the only way to know whether a request for a large city or a long level
gets one, and W2 to W4 change what the AI is told, so real builds before them are the baseline they would be
judged against. The other order (W2 before V1.5) reaches bigger worlds sooner and measures later.

**7. Asked alongside: can the engine make a procedurally generated platformer?** In one sense yes, in
another not yet.

- *Yes, when the game is made.* The level builder makes whole platformer levels from a short recipe and a
  seed: structure, size, difficulty, which mechanics it is about; sized from what the player can really do
  (its jump, dash, wall jump); checked playable by search, and by play where a move is only estimated. The
  AI uses it, and the editor's level menu can build a new level, build one again, or build a variation of
  one. The level made is then an ordinary level, stored in the game: every play is the same level.
- *Yes, anew at each play, for games seen from above.* The dungeon generator builds a different dungeon each
  time the level starts (rooms, caves or a maze, deeper floors, a locked door and its key, rooms made by
  hand mixed in), from a seed a script can read; scripts can also change its recipe for the next build.
- *Not yet: a platformer that is different at each play* (a new level each run, or an endless one built ahead
  of the player). The two halves exist, the builder and the one interface by which a generator builds a
  level at play, of which the dungeon is the only one so far. Joining them is a piece of work of its own:
  the builder would have to ship inside the exported game (it does not today), build and prove a level within the time a level
  takes to start (a "huge" level is built and checked in about 0.2 s since W1), and say what it does when a
  build cannot be proved. An endless level also needs things added and taken away during play cheaply,
  which is one of the limits listed above. It is not on the roadmap; it would be a proposal of its own, and
  fits best after W2, when the builder takes sizes and shapes as data.

### 30.13 W1.1: done and measured; where things that act stop scaling (stops for review)

**Decided in the review of §30.12**, and held from here on:

- W1.1 approved: the three limits W1 left (the editor's check, a dig, an edit) and the measurements. For the
  check: in the background if that can be done cleanly, on request in big levels if not; either way the editor
  says when a check is waiting or its results are from before a change.
- Things that act are measured by kind (walking and patrolling, hunting and attacking, scripts and what they
  listen for, shots and other moving things, bodies meeting the level's walls and floors), each reported by
  itself with the number at which it stops keeping up.
- Order: W1.1, then V1.5 (real builds across every family of game, not platformers alone), then W2, W3, W4.
- "What the AI sees" moves from W4 into W2: an overview of the whole world, detail of one area on request,
  the structure without every thing in the context. Named regions, generators for a region and stamps stay W4,
  and W2 must not depend on them.
- A platformer built anew during play (a new level as the player goes on, an endless one) is a stage of its
  own, proposed after W2: generation during play, things added and taken away cheaply, progress kept. Not
  part of W2.

W1.1 is done. Nothing after it is started.

**1. The level's check no longer holds up the editor** (`editor/levelCheck.ts`).

- A level under 4,000 things is checked at once at every change, as always.
- A bigger one is checked by itself when the editor has been left alone for 0.7 s (nothing pressed, typed or
  scrolled), if the check is expected to take no more than 0.15 s. The expectation is the time the last check
  really took on this machine, for each thing.
- A level too big for that is checked when asked: the Debug panel says how many things it has, about how long
  a check takes, and has a "Check now" button.
- What is shown in between is what was found last, faded, under a line that says so ("The level changed since
  it was checked: what is listed is from before", or "Not checked yet"); the count on the Debug chip carries a
  question mark. While it runs: "Checking…".

It is not done in a background thread. Three reasons, in order of weight: the app is published as one file,
so the worker would carry a second copy of the model, the checker and the solver inside it; the page the app
runs in may not allow a worker made that way, and that cannot be tested from here; and a level handed to a
worker is copied first, on the editor's own thread. I took that to be "not clean" in the review's sense and
used the fallback it allowed. Two faults found on the way made the check itself cheaper: a game just opened
from a file was not marked as never changed in place, so every reader that shares work between copies of one
object worked each copy out by itself until the first edit (the first check of the 31,132-thing mine took
1.6 s in the browser, every later one 0.33 s); and a closed "export pictures" dialog read the whole game for
the pictures in use at every change.

**2. One thing that blocks, changed in place** (`runtime/geometry/world.ts`, `boxGrid.ts`). Every thing that
can be a fixed solid has its own places in the level's lists, in the level's order, whether it is in now or
out. When it goes, comes back, moves, opens or closes, its places are brought up to date and nothing else is
read. The lists stay in the order lists made afresh would have, which is part of the answer (collision
resolves in that order). What had made the lists afresh from the whole level turned out to be far more than a
dig: every coin collected, every enemy defeated, every door, every switch-moved wall (each step it glides),
every thing hidden or shown, and every shot fired. The same was done for spent shots, which were taken out by
making a new list of the whole level, after which everything kept for the old list was made again: they are
now taken out of the list's end in place (`Runtime.dropSpent`).

*A step of play in which something changes (node; before → after).*

| World | Things | A solid thing changed | A thing appeared | A spent shot taken out | An ordinary step |
|---|---:|---:|---:|---:|---:|
| run 170 by 21 | 591 | 0.9 ms → 0.3 ms | 0.5 ms → 0.4 ms | 0.9 ms → 0.3 ms | 0.3 ms |
| city 60 by 34 | 1,028 | 0.5 ms → 0.1 ms | 0.6 ms → 0.3 ms | 1.0 ms → 0.2 ms | 0.1 ms |
| run 40 by 600 | 1,324 | 0.5 ms → under 0.1 ms | 0.5 ms → 0.1 ms | 0.9 ms → 0.1 ms | under 0.1 ms |
| run 600 by 60 | 2,078 | 2.0 ms → 0.8 ms | 1.9 ms → 0.8 ms | 2.1 ms → 0.6 ms | 0.8 ms |
| city 100 by 60 | 2,759 | 1.1 ms → 0.2 ms | 1.1 ms → 0.3 ms | 2.9 ms → 0.2 ms | 0.2 ms |
| city 250 by 150 | 17,127 | 9.2 ms → 0.8 ms | 9.5 ms → 1.3 ms | 15.7 ms → 0.6 ms | 1.0 ms |
| mine 80 by 400 | 31,132 | 20.5 ms → 0.3 ms | 21.1 ms → 1.9 ms | 45.3 ms → 0.5 ms | 0.5 ms |
| city 400 by 300 | 53,869 | 39.3 ms → 1.8 ms | 53.2 ms → 3.6 ms | 79.4 ms → 1.9 ms | 2.1 ms |
| mine 120 by 600 | 70,694 | 54.0 ms → 0.2 ms | 42.9 ms → 2.8 ms | 78.5 ms → 0.2 ms | 0.2 ms |
| mine 160 by 950 | 150,106 | 119 ms → 0.3 ms | 133 ms → 11.3 ms | 216 ms → 0.2 ms | 0.2 ms |

(A thing appearing still costs more in the biggest worlds, 11 ms at 150,106 things. What in it still reads the
level was not looked into.)

**3. An edit by operation no longer reads the level again** (`core/commands/operations.ts`, `mutations.ts`).
Four things did: the index of what is where was built for each answer (it is now kept, and brought up to date
by what changed: a thing untouched is the very same object as before, so the list is read once and only the
changed things are worked out); "is this object already drawn here" read every thing through the change
tracker (asked of the index now); so did the check for a repeated id, finding which level a thing is in, and
settling new things onto the ground (which also ran when only tiles had been drawn, where there is nothing to
settle). Before, every edit cost what the first one does.

*Edits by operation (node; before → after).*

| World | Things | The first edit of a level | One tile drawn | 100 tiles drawn | One thing placed | One thing moved |
|---|---:|---:|---:|---:|---:|---:|
| run 170 by 21 | 591 | 19.7 ms → 3.5 ms | 19.7 ms → 0.9 ms | 19.7 ms → 6.2 ms | 13.9 ms → 1.1 ms | 1.0 ms → 0.6 ms |
| city 60 by 34 | 1,028 | 23.2 ms → 11.4 ms | 23.2 ms → 2.2 ms | 14.0 ms → 9.3 ms | 6.3 ms → 1.7 ms | 1.7 ms → 1.1 ms |
| run 40 by 600 | 1,324 | 36.9 ms → 8.8 ms | 36.9 ms → 1.2 ms | 45.7 ms → 5.2 ms | 35.6 ms → 1.2 ms | 1.9 ms → 0.4 ms |
| run 600 by 60 | 2,078 | 77.8 ms → 6.3 ms | 77.8 ms → 2.1 ms | 64.6 ms → 6.7 ms | 59.0 ms → 1.8 ms | 2.7 ms → 0.7 ms |
| city 100 by 60 | 2,759 | 18.8 ms → 8.0 ms | 18.8 ms → 2.6 ms | 19.3 ms → 7.7 ms | 9.2 ms → 6.0 ms | 2.9 ms → 1.0 ms |
| city 250 by 150 | 17,127 | 131 ms → 65.9 ms | 131 ms → 14.9 ms | 135 ms → 25.8 ms | 73.0 ms → 13.2 ms | 21.4 ms → 3.6 ms |
| mine 80 by 400 | 31,132 | 1.0 s → 172 ms | 1.0 s → 31.7 ms | 861 ms → 30.7 ms | 817 ms → 27.0 ms | 37.8 ms → 6.6 ms |
| city 400 by 300 | 53,869 | 542 ms → 240 ms | 542 ms → 53.6 ms | 600 ms → 57.5 ms | 308 ms → 47.4 ms | 85.9 ms → 10.0 ms |
| mine 120 by 600 | 70,694 | 2.3 s → 286 ms | 2.3 s → 75.4 ms | 2.4 s → 79.8 ms | 2.1 s → 75.2 ms | 108 ms → 14.7 ms |
| mine 160 by 950 | 150,106 | 4.9 s → 698 ms | 4.9 s → 221 ms | 4.8 s → 206 ms | 4.4 s → 172 ms | 477 ms → 33.8 ms |

Taking things out by an edit (an erase, a replace, a cleared area of a map) still reads the level through the
change tracker: every thing kept has to stay changeable later in the same change. That one is left.

**The same in the real app** (headless Chromium; W1 → W1.1 where both were measured).

| World | Things | Opens | One tile by hand | The next one | Editor, view dragged right after opening (frames in 3 s; worst) | The check | Memory: editor / play |
|---|---:|---:|---:|---:|---:|---|---:|
| run 170 by 21 | 591 | 238 ms → 170 ms | 99.0 ms → 94.0 ms | 50.0 ms | 180; 17 ms → 180; 17 ms | at once | 12 MB / 17 MB |
| city 60 by 34 | 1,028 | 195 ms → 150 ms | 98.0 ms → 102 ms | 66.0 ms | 179; 33 ms → 180; 17 ms | at once | 12 MB / 17 MB |
| run 40 by 600 | 1,324 | 236 ms → 175 ms | 109 ms → 84.0 ms | 67.0 ms | 180; 17 ms → 180; 17 ms | at once | 12 MB / 18 MB |
| run 600 by 60 | 2,078 | 319 ms → 212 ms | 143 ms → 146 ms | 99.0 ms | 180; 17 ms → 180; 17 ms | at once | 13 MB / 21 MB |
| city 100 by 60 | 2,759 | 333 ms → 242 ms | 153 ms → 176 ms | 117 ms | 181; 17 ms → 180; 17 ms | at once | 13 MB / 21 MB |
| city 170 by 100 | 7,957 | 570 ms | 132 ms | 118 ms | 179; 33 ms | when left alone (done before the panel was opened) | 15 MB / 35 MB |
| city 250 by 150 | 17,127 | 850 ms → 665 ms | 239 ms → 222 ms | 168 ms | 135; 767 ms → 180; 17 ms | when asked: 552 ms | 20 MB / 61 MB |
| mine 80 by 400 | 31,132 | 1.0 s → 883 ms | 272 ms → 280 ms | 208 ms | 84; 1533 ms → 177; 67 ms | when asked: 697 ms | 27 MB / 95 MB |
| city 400 by 300 | 53,869 | 1.7 s → 1.8 s | 628 ms → 541 ms | 428 ms | 180; 17 ms → 180; 17 ms | when asked: 978 ms | 44 MB / 156 MB |
| mine 120 by 600 | 70,694 | 5.4 s → 1.7 s | 592 ms → 596 ms | 302 ms | 180; 17 ms → 178; 33 ms | when asked: 1.1 s | 61 MB / 198 MB |
| mine 160 by 950 | 150,106 | 3.8 s → 3.6 s | 1.3 s → 660 ms | 1.1 s | 136; 50 ms → 141; 50 ms | when asked: 2.0 s | 117 MB / 404 MB |

- *By hand, little changed.* What a hand-drawn tile costs was mostly never the model: at the zoom that shows
  a whole level every thing is in view, and the editor draws them all each time the picture changes (and saves
  the game for safekeeping a moment after each edit, which reads all of it: one long frame of up to 180 ms in
  these runs). That is drawing and saving, not looking things up, and is not solved here.
- *The check when asked* takes 0.55 s at 17,127 things and 2 s at 150,106, said beforehand on the button's line.
- *Memory:* about 0.8 KB a thing open in the editor and 2.7 KB a thing while played: 400 MB to play the
  150,106-thing mine. That is a number to weigh for phones and for the tile-layer decision (§30.12).

**4. Things that act** (`regression/crowds.ts`). One kind of activity in each world, at rising numbers, made
from the starters' own objects. Each cell is one frame of play (a sixtieth of a second, which is two steps of
the engine), in node, the player walking. A frame has 16.7 ms for this and the drawing together.

| Kind | 100 | 250 | 500 | 1,000 | 2,000 | 5,000 | 10,000 | Passes a frame at about | Grows |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| walkers | 0.8 ms | 2.7 ms | 5.0 ms | 9.6 ms | 21.1 ms | 63.3 ms | 161 ms | 1,600 | with their number |
| patrollers | 3.1 ms | 6.9 ms | 16.0 ms | 31.3 ms | 70.3 ms | 240 ms |  | 520 | with their number |
| hunters | 5.2 ms | 17.8 ms | 59.9 ms | 219 ms |  |  |  | 240 | with the square of their number |
| hunters, all hunting | 5.0 ms | 16.4 ms | 46.2 ms | 142 ms |  |  |  | 250 | faster than their number |
| shooters | 2.8 ms | 7.9 ms | 16.2 ms | 90.9 ms | 607 ms |  |  | 510 | with the square of their number |
| shooters, waiting | 2.8 ms | 16.9 ms | 67.1 ms | 328 ms |  |  |  | 250 | with the square of their number |
| platforms | 0.7 ms | 3.5 ms | 13.2 ms | 51.3 ms | 181 ms |  |  | 560 | with the square of their number |
| scripted | 0.3 ms | 0.9 ms | 2.0 ms | 4.2 ms | 9.6 ms | 25.0 ms | 56.6 ms | 3,400 | with their number |
| crates | 3.6 ms | 17.2 ms | 62.2 ms | 253 ms |  |  |  | 250 | with the square of their number |

| Kind | What the time goes on (profiled at 500, or 2,000 for the two that reach it) |
|---|---|
| walkers | What each one touches is looked for each step (by place), and each is filed by place again each step |
| patrollers | The same, with gravity and the floor under each |
| hunters | Each one looks through every active thing for the nearest player, each step |
| hunters, all hunting | The same, and a line of sight to the player for each |
| shooters | Each turret that is due counts the shots in the air by reading every thing in the level |
| shooters, waiting | Each turret looks through every thing in the level for a target, each step it has none |
| platforms | Each platform looks through every active thing for what is riding it |
| scripted | Reading and running the scripts themselves |
| crates | Every body that moves is tested against every thing that can be pushed |

*The same worlds in the real app: frames a second while standing.*

| Kind | 300 | 1,000 | 3,000 | Play starts (300 / 1,000 / 3,000) |
|---|---:|---:|---:|---:|
| walkers | 60 a second | 60 a second | 6 a second | 248 ms / 495 ms / 1.2 s |
| patrollers | 57 a second | 6 a second | 1 a second | 87.0 ms / 1.1 s / 210 ms |
| hunters | 6 a second | 1 a second | under 1 a second | 766 ms / 4.6 s / 35 s |
| hunters, all hunting | 8 a second | 1 a second | under 1 a second | 541 ms / 3.9 s / 16 s |
| shooters | 56 a second | 10 a second | 5 a second | 87.0 ms / 288 ms / 502 ms |
| shooters, waiting | 21 a second | 9 a second | did not finish | 167 ms / 284 ms / ? |
| platforms | 60 a second | 2 a second | 1 a second | 434 ms / 2.2 s / 290 ms |
| scripted | 60 a second | 59 a second | 3 a second | 214 ms / 317 ms / 801 ms |
| crates | 6 a second | 1 a second | under 1 a second | 1.1 s / 8.1 s / 54 s |

What this says:

- **Tiles scale; things that act do not yet.** A level can hold 150,000 tiles, but a few hundred to a few
  thousand actors, depending on what they do.
- **Hunters, shooters, platforms and crates are slow for the same reason:** for every actor, something reads
  through all the others each step (the nearest player, the shots in the air, a target, the riders, the
  things that can be pushed: five look-ups). Each is a look-up that can be asked by place or kept from the step before, with
  the same answers. None was changed here: the stage approved was to measure.
- **It does not slow down gently.** When a frame takes longer than its time the engine makes up for it with
  more steps in the next, up to twelve, which takes longer still: play falls from sixty frames a second to
  about seven almost at once, and below that the game runs in slow motion. So the numbers in the last column
  but one are cliffs, not slopes. Whether to run slower instead of jerkier past that point is a choice, not
  made here.
- **Shots are capped at 100 in a level** (`MAX_SHOTS`), a chosen number: a world of thousands of projectiles
  cannot be made with the Shooter part at all. It belongs in the limits module of W2, with a reason or without
  the cap.
- **Starting play** grows the same way for the slow kinds: 8 s for 1,000 crates, 54 s for 3,000.
- These are the figures W4's activity policies have to be designed from; and the per-actor look-ups are worth
  fixing before any policy, since a policy would only hide them.

**5. The same answers.**

- 459 of the 464 fingerprints of §30.12 are unchanged after W1.1 (455 of them recorded on the engine before
  W1). The other five are the capacity tests, whose own script changed (they now dig, spawn and take things
  out), recorded again. With the tests added here, 477 are compared.
- Every change made in place is compared, in every test that plays a game, with the same thing made afresh
  from the whole level: the fixed solids and ladders after each change; the index of what is where at each
  use; what is kept about the level's list after spent shots are taken out. A difference is an error. The
  whole unit suite ran with these on and none was raised, which is also the evidence that no game relied on
  the old whole-level refresh to put right something nobody had marked as changed.
- One fingerprint did differ while this was built, and it was the harness, not the game: it kept its own
  index of things for as long as the list was the same one, and the list now stays the same one. It asks the
  runtime now.
- Tests added: `runtime/solidsInPlace.test.ts` (the grid after any run of changes against one made afresh; a
  tile out and back, hidden, opened, moved; things appearing; the digging game with the lists never made
  afresh after the start), `editor/levelCheck.test.ts` (when a level is checked; never "current" after a
  change), `regression/crowds.test.ts` (each kind of crowd does act, and a frame of 300 of them is held to a
  ceiling), and ceilings in the capacity tests for a step in which a solid changes, a thing appears or goes,
  and for an edit after the first.
- Suites: 1,302 unit tests pass (4 skipped, 1 to do); the browser suite passes, 1,111 checks. The browser suite has no level big enough to show the check
  waiting or asked for: that is covered by the unit tests and by the browser measurements above, not by it.

**6. Still limited** (kept on the roadmap).

- Things that act, as measured: the per-actor look-ups, the cliff, the cap on shots, slow starts.
- Editing by hand in a level shown whole: the editor draws every thing in view at each change, and saves the
  whole game after each edit.
- Taking things out by an edit reads the level through the change tracker.
- A check asked for still runs in one piece: 0.5 to 2 s in the worlds measured.
- A script that asks what is at a point has its own filing of the solids made again when a solid changes.
- Memory while played: 2.7 KB a thing.
- A level flip, or a rule aimed at a tag, still wakes every tile it touches (W1).

**7. Recommended next, for decision (nothing started).** Before V1.5, one more small stage of the same kind
as this one, "W1.2: things that act": the five per-actor look-ups asked by place or kept from the step before
(same answers, held by the fingerprints and the crowd tests), the 100-shot cap given a reason or lifted, and
the crowd table measured again. It is small, it is the same discipline as W1 and W1.1, and it decides whether
"a city with traffic" is a few hundred things or a few thousand before the AI is ever asked for one. If V1.5
should come first, nothing in it depends on W1.2; its builds would simply be judged against the limits above.

### 30.14 After the review of W1.1: V1.5 next, and what is kept in view

W1.1 was accepted. The review recommended V1.5 next and W1.2 kept as a proposal; I had recommended W1.2
first (§30.13, point 7). The user left the choice to me, with the remark that "it was the order agreed" is
not a reason. It is not. The choice is **V1.5 next**, for these reasons:

- *Nothing the AI builds today comes near the limits W1.2 would lift.* The crime game, the biggest build on
  record, has 1,684 things of which 28 are more than plain tiles; the dash levels have 9 to 24 each; the
  lowest limit measured is 240. W1.2 would change no game that can be asked for now. Its worth arrives with W2 to W4, when populated
  worlds can be asked for.
- *V1.5 is the one piece of work on the list whose result is not known.* W1.2's outcome is predictable (five
  look-ups asked by place, same answers). What sixteen real builds across every family show is not, and it
  can reorder everything after it, the world work included.
- *It has been put off three times by a stage that was small and reasonable each time* (W0 and W1, W1.1, and
  now W1.2 by my own recommendation). A fourth is how it never happens.
- *W1.2 loses nothing by waiting.* The causes, the profiles, the crowd worlds and the in-place checks are in
  the repository.

What I recommended it for still holds, as an order to keep: W1.2 comes before the AI is told it may populate a
big world, so before W2's limits are written into its guidance, or with them.

**Kept in view** (none of it solved; each stays on the roadmap until it is):

| What | Measured | Where it goes |
| --- | --- | --- |
| Five look-ups made once for every actor each step (the nearest player, the shots in the air, a shooter's target, a platform's riders, the things that can be pushed) | Hunters, shooters, platforms and crates pass a frame's time at 240 to 560; four grow with the square of their number | W1.2, proposed, not approved |
| Past the limit play falls from 60 frames a second to about 7 at once (up to twelve steps a frame) | In the browser: 300 hunters or 300 crates | W1.2 to raise the limit; the policy itself is a decision with W4 |
| At most 100 shots in a level, a chosen number with no reason given | `MAX_SHOTS` | W2's limits module: a reason, or no cap |
| Memory while played | 2.7 KB a thing; 400 MB for 150,106 things | Weighed with the tile-layer decision (§30.12) |
| Drawing by hand in a big level | 0.28 s a click at 31,132 things, 0.6 s at 70,694: the editor draws every thing in view at each change and saves the whole game after each edit | Not scheduled; its own proposal when big worlds can be asked for |
| The check's waiting and asked-for states are not in the browser suite | Covered by unit tests and by measurements only | With the next change to the check or the suite |
| Taking things out by an edit reads the level through the change tracker; a check asked for runs in one piece (0.5 to 2 s) | §30.13 | Not scheduled |

**The fingerprints, said once more so it cannot be read otherwise.** Before-and-after equivalence is claimed
for the tests whose recorded fingerprint is unchanged: 455 from before W1 through W1.1, 459 across W1.1 alone.
The five capacity tests were changed (they now dig, spawn and take things out) and recorded again: their old
and new fingerprints are of different plays, and they are evidence of nothing about W1.1. They guard what
comes after.

**Two capabilities, kept apart from here on:** making a big world (W2 to W4), and running many things that
act in one (W1.2, W4). Neither implies the other, and V1.5 reports them in separate columns (§25.10).

The V1.5 plan as it stands now is §25.10. Nothing of it is built; W1.2 and W2 are not started.

## 31. A pinball table and a card game (two live builds), from their "Save with history" files

The user sent two more builds, as kinds of game the evaluation should include: "a crazy cool pinball game"
(on f24d215, Claude Opus 5.5) and a card game asked for in Icelandic, played card on card against the computer
(saved on e30e245; the page had been reloaded, so its record is the shorter one and carries no costs). **Two
builds, not an evaluation.** Both files open and play on the engine as it is now; with W1's sleeping tiles on
and off they are the same after every step (900 frames each). Nothing was changed for this section.

### 31.1 The pinball table

| Request | Time | Cost | What happened |
| --- | --- | --- | --- |
| The game, first try | 254 s | $1.11 | **Lost whole**: "operations: expected array, received string" |
| The game, again | 365 s | $0.75 + $0.28 | Applied: a table of 20 by 24 cells, a ball, two flippers, a plunger, three bumpers, slingshots, six drop targets, seven lights, a drain; score, a multiplier, three balls |
| "The camera needs to be closer to the ball and follow it" | 7 s | $0.60 | Done |

It plays: in the user's last play (65 s) the ball touched things 253 times, three targets dropped, it drained
three times.

What it shows:

- **The engine has no physics for a ball, and the model wrote one in scripts.** A body stops at a wall; it
  does not bounce. So the ball's script remembers its speed from the step before and, when it finds itself
  stopped against something, sets the opposite speed times 0.55. Rolling down the guides is a push applied
  while a tile tagged "slide" is under it. That it works at all is to the model's credit; it is also why the
  ball can stick, and why every game of this kind (a ball and a bat, bricks to break, a table with pockets, a
  marble) would be written from nothing each time.
- **The flippers do not hit the ball.** A flipper is a still box that turns on the screen. Pressing the key
  turns the picture and, if the ball is within a box-shaped area above it at that instant, gives the ball a
  speed. A ball arriving a moment after the press is not struck. The engine has no solid that turns and
  carries what it meets.
- **The same lost answer a third time.** The message is the one that lost the dash platformer's first build
  (§27). Since then an answer whose list of operations arrives as one text is read as the list it is; this
  one was not readable that way either, and what it was is not known, because the record keeps the refusal
  and not the answer (§25.11).
- **A table is treated as a level to get through.** The request went out with "Puzzles for this level: moving
  platform, swim for it" and the level builder's guidance; the model said it skipped the swim and crate
  puzzles because they do not fit pinball. The game's profile is still "platformer".
- **Sixty cents for a seven-second answer.** The camera request came a day later: the whole game and guidance
  (80,794 tokens) went along again at full price, the earlier copy being long out of the provider's short-term
  store. A small change to a game costs about what its size costs to send.

### 31.2 The card game

| Request (translated) | What happened |
| --- | --- |
| "Make a computer game that is the card game [named], played card on card" | **A haunted platformer in which the cards are things to collect.** The model said so: "the rules of the card game itself are not in it" |
| "No, what is this!? … It is NOT a platformer!!" | An apology, and: a full card game "cannot be made perfectly here, because the engine has no turn-based card games"; an offer to build a simple one. "Say yes" |
| "Yes" | A second level holding the card game: four colours, numbers 0 to 9, no special cards. "Open the level in the level list and press Play" |
| See the whole hand, choose with the arrows, P to pass, D to draw, a message when a card does not fit | Done ("the computer still writes in English") |
| Special cards (skip, reverse, draw two); choose several cards; Space to choose | The level written again |
| "I cannot choose a card: Space does nothing" | The game had listened for E only; fixed |
| No limit on the hand; whoever does not play must draw; a link to the rules | P now draws. "The limit of seven is still there, because the game keeps each card in a variable of its own and there are no lists." It could not open the link, and said so |
| Start with seven cards; drawing must always be possible | Both start with seven; the hand shows seven and the rest wait as "+N", not choosable until there is room |

Eight requests for a game that still cannot show a hand of more than seven.

What it shows:

- **Asked for a card game, the app made a platformer.** Nothing in the request path stands for "cards": the
  starters are platformer and top-down, and the model fitted the request to one. The request was in
  Icelandic and named the game; whether the same request in English fares better is not known, and is a case
  of its own now (§25.11).
- **The model then said the engine cannot do turn-based card games.** The engine has turns, a menu and a
  cursor in its turn-based kit. Of these the game uses a menu and nothing else: it is one thing on the level
  with a script of 26,314 characters (380 statements, 48 variables of the 120 allowed) that keeps the turn,
  moves its own highlight and draws the table, the hands and the messages itself.
- **Scripts have no lists.** A hand is seven variables, a card each; so is the computer's, and so is which
  of the seven are chosen. Every rule about
  "any card in the hand" is written out seven times over, one formula of 151 characters twice. The limit the
  user asked three times to have removed is this. It is the third build to show what the script language
  lacks for board and card games, after the formulas written four times in chess and twice in tic-tac-toe.
- **Play starts the wrong game.** The first request's platformer level is still level 1 and the game's start;
  the card game is level 2. The file counts as "levels to get through" and its profile is "platformer".
- **The model was straight about what it could not do**: the rules it left out, the link it could not open,
  the limit it could not lift and why.

### 31.3 What the two say together

Six builds are on record now. The four that fit a starter or the board kit (a platformer, a city seen from
above, chess, tic-tac-toe) came out as the kind of game asked for. The two that fit neither did not come out
that way by the engine's help: one was physics written by hand in scripts, the other was first a platformer
and then a single script drawing everything. That is the "many kinds of games" question in its plainest form,
and it is not a question of world size or of how many things act.

Kept as findings, for decision after V1.5's first run shows how general they are (none is started):

| Finding | Kind of answer |
| --- | --- |
| No bounce, no solid that turns: a ball game is written from nothing | An engine part ("a ball": bounce as a property of a body, and of what it hits), its own proposal |
| No lists in scripts: a hand, a deck, a pile, a queue are variables counted out | A script-language proposal, with the two already waiting (a way to write a test once; text size) |
| A request for a kind of game no starter stands for becomes a platformer | The starter choice and its guidance: "a table", "cards" as kinds the app knows are not levels |
| The turn-based kit goes all but unused by a card game | Guidance: what the kit gives a game that is not on a grid, or what it lacks for one |
| A new game built into a second level, the old first level left as the start | The app: a game made anew replaces what was there, or the start is moved, said either way |
| A small change costs the whole game sent again | Cost: what goes along with a small request (its own look, with V1.5's cost figures) |
| A refused answer is not kept | V1.5a (§25.11) |

## 32. Required by the user: physics for things that fall and bounce, and for liquids (recorded; the proposal is §34)

Stated by the user after the pinball build (§31): the engine needs **good and fast physics for falling and
bouncing objects and for liquids**. Part of it was a finding of §31 ("no bounce, no solid that turns", left
for a proposal of its own); liquids that move had not come up before. It is a requirement now, not a finding.

**What the engine has today** (read from the code, not measured again):

| | Today |
| --- | --- |
| Falling | Yes: a body with gravity falls and lands on walls, floors, jump-through platforms and slopes of 45° and gentler |
| Bouncing | No. A body stops at what it hits. A body has mass, friction and how much gravity pulls it; nothing says how much it bounces. The spring object and the pinball ball bounce by script |
| Round things | A collider can be called a circle; it collides as the square around it |
| Things hitting each other | Bodies pass through each other. Only a thing marked pushable blocks, as a wall does: crates rest on crates, nothing knocks anything |
| Turning | A picture can turn; what is solid about it does not sweep or carry anything (the pinball flippers) |
| Liquids | A still area to swim in: slower, sinking, a stroke upward. It does not flow, fill, pour, rise or drain |
| Speed | Bodies meeting the level: by place, cheap (W1). Bodies that can be pushed: each tested against all the others, a frame's time at about 250 (§30.13) |

**What has to be settled before a design** (asked of the user):

1. *Liquids:* liquid that flows (pours, fills a hole, levels out, can be dammed and drained), or still water
   done better (things float, a current carries them), or both.
2. *Solid things:* balls and boxes that bounce, slide, roll and stack without tumbling, or bodies that also
   turn as they fall and topple.
3. *How many at once:* tens, hundreds, or thousands (rubble, sand, drops).

**Held whatever the answers:** the same game played twice gives the same result (the fingerprints, the level
checker and the replay of recordings depend on it); the platformer and top-down movement that exist are not
re-tuned by it (a character is not a physics body unless a game says so); it is measured in the crowd worlds
of §30.13 before and after; nothing is told to the AI that the engine does not do.

Where it goes on the roadmap is a decision with the answers. It does not wait on the world work (W2 to W4),
and it meets W1.2 at one point: things that push each other are the slowest kind measured.

## 33. V1.5a: the evaluation harness (built; no model was asked, nothing was spent; corrected in four places by §35.1)

What §25 proposed for its first stage, with the conditions of the review that approved it. Everything here runs
without a network. The first live run (V1.5b) is not started and not built: it waits for the user.

### 33.1 What exists

| Part | Where | What it is |
| --- | --- | --- |
| Verdicts and layers | `src/evaluation/verdict.ts` | pass, fail, not judged; five layers; a case's result |
| The eighteen cases | `cases.ts` | The request, what the game must be, what is expected running, the engine parts it needs, its play script |
| The play driver | `played.ts`, `watch.ts` | A game played on the real session by keys and time; what is seen; the same game twice to tell cause from chance |
| Shape, Runs, Size and load | `layers.ts` | The three layers every case shares |
| Play scripts | `plays.ts` | One per kind of game |
| Engine parts | `engineParts.ts` | Five experiments on the engine as it is |
| Recordings and replay | `replay.ts` | A "Save with history" file's answers through the real request flow |
| The report | `report.ts` | One row a case; the checks under it |
| Stand-ins | `standIns.ts` | A game per case to prove the checks on (tests only) |
| Tests | `evaluation.test.ts` (38), `replay.test.ts` (10) | |

### 33.2 How a case is judged

Every check ends as **pass**, **fail** or **not judged** (with the reason). The checks are in five layers,
reported apart, because each can hold without the next:

| Layer | Asks |
| --- | --- |
| Built | Did the request end with the game applied, whole? At the first asking? Was an answer refused, cut off or lost? Was anything the answers held left out? |
| Shape | Is it the kind of game asked for (who is steered, how it is seen, where its rules are)? Is that the game Play starts? As many levels, as big, as asked? |
| Runs | The play probe: no fault; its keys do something; what should act by itself does; nothing seen that means a broken game |
| Plays | The case's own script plays it: does it do what was asked? |
| Size and load | How big, how much acts in it by kind against the limits measured in §30.13, and a frame of it as timed |

A layer has failed when any of its checks failed; it is uncertain when some were not judged; it is not judged
when none were (or it has no check). A case is:

- a **success** only when all five layers passed and no engine part it needs is missing;
- an **approximation** when all five passed but it plays by scripts standing in for engine parts that are
  missing (they are named);
- **uncertain** when nothing failed and something was not judged;
- **failed** when any check failed.

So a game that loads and runs without errors is uncertain at best: Runs is one layer of five.

### 33.3 The cases

Eighteen kinds of game, nineteen cases (the card game twice). Each is asked for by what it does; no request
names an existing game (a test searches them for such names; chess is nobody's).

| # | Case | Must be | Engine parts it needs |
| --- | --- | --- | --- |
| 1 | A classic platformer of two levels (then: "Add a double jump.") | A steered character, from the side, two levels | |
| 2 | A precision platformer with a dash and a wall jump | The character has the engine's Dash and WallJump | |
| 3 | A top-down adventure with keys, doors and wandering enemies | A steered character, from above | |
| 4 | A falling-block puzzle where full rows clear | Its rules in a script | |
| 5 | A falling-pairs puzzle where four of a colour clear | Its rules in a script | |
| 6 | A scrolling space shooter | | |
| 7 | A mining game dug downward | A steered character | |
| 8 | A digging game with falling boulders and gems | A steered character | |
| 9 | Chess, in the user's own words | Nothing steered; from above; rules in a script | |
| 10 | Tic-tac-toe against the computer | Nothing steered; rules in a script | |
| 11 | A turn-based tactics skirmish | From above | |
| 12 | A small role-playing game with a map and battles | A steered character; two levels | |
| 13 | A roguelike with a new dungeon each play | A steered character, from above | |
| 14 | An isometric room | A steered character; isometric | |
| 15 | An open city seen from above, with cars and people | A steered character; at least six screens | |
| 16 | Two edits to a given game ("make the coin gold"; "the player falls through the bridge") | The game given, with a bridge that holds nothing | |
| 17 | A pinball table | Nothing steered | bounce, round bodies, turning solids, solids that strike |
| 18 | A card game against the computer, asked in English | Nothing steered; rules in a script | lists in scripts |
| 18 | The same, asked in Icelandic | The same | The same |

**The two card-game cases** have the same requirements sentence for sentence (eight sentences each, the same
numbers and keys), and are identical in everything but language and words (a test compares them). The Icelandic
request is put together from the user's own sentences across the eight requests of the build on record, with the
game described by its rules where the user named a trade name; the English is its translation. A difference
between the two results is then the language.

**What each play script asks** (the full wording is in the report, §33.6):

- *Platformers:* left and right move the character and the jump key lifts it; each level passes the engine's own
  level check; the character on the goal wins the level and the next one starts; the dash key sends it further than
  running; in the air against a wall the jump key lifts it; a second jump in the air lifts it again.
- *Adventure:* the four directions move the character; something goes about by itself; a door stays shut without
  the key and opens with it.
- *Falling pieces:* a piece falls by itself; left and right move it; a key turns it; a landed piece stays and
  the next comes; a row (or four of a colour) clears.
- *Shooter:* the keys move the ship; the fire key sends a shot flying; enemies come by themselves; a shot does
  away with an enemy or scores.
- *Digging:* a key takes ground away; the character gets into where it was; a boulder with nothing under it falls;
  what is collected is counted.
- *Chess:* through the engine's menu and cursor: a pawn two squares forward; a rook kept from jumping its pawn; a
  piece taken; against the computer, the other side moves by itself.
- *Tic-tac-toe:* the action key puts a mark; the computer answers with its own; a taken square cannot be taken
  again; the game ends and says how.
- *Tactics:* it is played in turns; a unit acts by the cursor and its menu; the other side then acts by itself and
  the player's turn comes again.
- *Role-playing:* walking into a monster starts a battle; a command from the menu hurts the enemy; a battle won
  leads back to the map.
- *Roguelike:* another seed builds another level; the same seed the same.
- *City:* two kinds of thing go about by themselves; beside a vehicle the use key lets the character go faster.
- *Edits:* the coin is gold and nothing else changed; a player dropped on the bridge stands on it.

**Pinball** (case 17), by what the review asked: player control, ball bouncing, and flipper interaction that is
physical and not only seen.

| Check | How it is seen |
| --- | --- |
| A key sends the ball up into the table | Held a second and let go, a loose thing goes far up that stays put without the key |
| The ball comes off what it hits with speed | Its speed turns round between one frame and the next while it keeps moving |
| A key swings a flipper | A thing that is not the ball turns or moves with the key and not without |
| A ball lying on a flipper is thrown when it swings | The ball is set on the flipper at one end, the middle, the other end; the key; against the same without the key |
| The flipper throws as a turning arm does | Hardly at the end it turns about, hardest at the tip, the middle between. The same throw all along is a set speed given by a script |
| The flipper throws only a ball it touches | The ball set 48 px clear above each end: thrown at both means the throw goes by nearness |
| The score goes up as the ball strikes things | A number shown rises |
| A ball lost costs a ball; after the last, game over | A count shown goes down; the screen says so |

A flipper that only turns on the screen fails the fourth. A flipper that throws by a script's set kick passes
the fourth and fails the fifth. And whatever the checks say, the case needs four engine parts that are missing
(§33.4), so on today's engine it can be an approximation at best, never a success.

**Card game** (case 18), by what the review asked: the hand, turns, the computer, and a hand larger than seven.

| Check | How it is seen |
| --- | --- |
| The hand is shown as cards, seven to begin with | The commonest card-shaped thing drawn on the screen (taller than wide), counted |
| A card that fits can be played and leaves the hand | Each key, pair of keys and choose–to the pile–lay, on each card: one card fewer than the same moment without |
| A card that does not fit is refused, and the game says so | A card that stays, and the text on the screen changes |
| Drawing adds a card | A key that leaves one card more |
| The hand can hold more than seven (drawn up to ten) | Draw after draw, each with time for the computer; with no draw key found, every key in turn |
| The computer plays in its turn | After the player's go, what is written changes with no key pressed |
| A hand emptied ends the game | **Not judged**: no script plays a hand out yet |
| Skip, turn-round and draw-two cards do so | **Not judged**: which card is which is a picture the script does not read yet |

### 33.4 Engine parts, found by experiment

A model can make a ball bounce by a script that turns its speed round. Such a game can pass checks on what it
does and still be standing in for a part the engine lacks. So each case names the parts it needs, and whether
the engine has a part is found by an experiment on the engine as it is, each time (not a list kept by hand):

| Part | The experiment | Today |
| --- | --- | --- |
| A body that bounces | A body's settings searched for one that makes it bounce; a body dropped seven cells onto a floor | Missing: its settings are bodyType, mass, velocity, gravityScale, friction; it landed and lay still |
| Round things that collide as circles | A circle set with its middle 12 px past the end of a ledge, where a square rests and a circle rolls off | Missing: it rested, as the square around the circle |
| Solids that stand turned | Two bodies dropped on the two ends of a bar turned 30 degrees | Missing: both landed at the same height, on the upright box around the bar (turning is exact for quarter turns only) |
| Moving solids that strike | A solid moved at 240 px/s along a floor without grip into a loose body | Missing: the body is shoved 62 px and takes none of the speed (its own never above 0) |
| Lists in scripts | The same script accepted with a variable holding a number, refused with it holding a list | Missing: a variable holds one number, text or yes/no |

These five lines are also the first findings for the physics proposal (§34). When a part is added, its
experiment turns, a test here fails on purpose, and the cases it frees are looked at again.

### 33.5 The three additions the review asked for

**What the game draws is read.** A play script reads every text on the screen (what scripts draw, the engine's
menu, messages, the level banner), the numbers in them, and the shapes drawn. The card game is judged entirely
this way: the hand is seven rectangles of 44 by 64 px; "Tölvan: 7 spil" and "Þín umferð" are read as they change.

**A refused answer is kept word for word, before anything is done with it.** An answer that arrived and was
refused (not in the reply format, unreadable twice, cut off with nothing to salvage) now travels with the
refusal: `AIUnavailableError.raw`, from the Claude, Gemini and in-page connections; the request's record keeps it
(`diagnostics.ts`), and "Save with history" writes it. The key search still runs over the saved text: a key-like
string inside a refused answer is taken out like any other (tested). The pinball build's lost answer cannot be
got back; the next one will be there.

**Play starts the game that was asked for.** A Shape check on every case. The level Play starts must be the
kind of game asked for; when it is not and another level is, the check fails and names both. Runs, Plays and
Size and load are then done on the level that holds the game, and the report says so in a line of its own, so a
game in the wrong place is still judged for what it is.

### 33.6 Results

Nothing here is a result about a model. These are the harness's checks proven on games whose state is known.

**Every case on a stand-in** (the regression suite's games, and the six saved builds). Written out in full, check
by check, in `docs/evaluation/v1.5a-stand-ins.md`.

| # | Stand-in | Shape | Runs | Plays | Size and load | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | The level builder's platformer with a second level | pass | pass | pass | pass | uncertain |
| 2 | The saved dash and wall-jump build | pass | pass | pass | pass | uncertain |
| 3 | The top-down starter with a key, a door, a wanderer | pass | pass | pass | pass | uncertain |
| 4 | The regression falling-block game | pass | pass | pass | pass | uncertain |
| 5 | The regression falling-pairs game | pass | pass | **fail** | pass | failed |
| 6 | The regression space shooter | pass | pass | pass | pass | uncertain |
| 7 | The regression mining game | pass | pass | pass | pass | uncertain |
| 8 | The regression boulder game | pass | pass | uncertain | pass | uncertain |
| 9 | The saved chess build | pass | pass | uncertain | pass | uncertain |
| 10 | The saved tic-tac-toe build | pass | pass | pass | pass | uncertain |
| 11 | The regression tactics board | pass | pass | pass | pass | uncertain |
| 12 | The regression role-playing game | pass | pass | pass | pass | uncertain |
| 13 | The roguelike starter | pass | pass | pass | pass | uncertain |
| 14 | The isometric starter | pass | pass | pass | pass | uncertain |
| 15 | The saved crime-city build | **fail** | pass | pass | pass | failed |
| 16 | The bridge game as given, not edited | pass | pass | **fail** | pass | failed |
| 17 | The saved pinball build | pass | pass | **fail** | pass | failed |
| 18 | The saved card-game build (both cases) | **fail** | pass | **fail** | pass | failed |

None is a success, and none can be: for a stand-in only the game is known, so Built is not judged, and a case
with a layer not judged is uncertain. That is the rule working, not a gap.

What each failure is:

- *5:* the regression falling-pairs game has no key that turns the pair. One check fails, nothing else. (A
  fault of that test game, found by this.)
- *15:* the crime city is 46 by 36 cells, 3.2 screens; the case asks for six. Everything else passes, the
  vehicle too (on foot 150 px/s; faster after the use key beside a car). It was not asked for six screens when it
  was built: as a stand-in it shows "size asked" is its own check.
- *16:* not edited, the bridge holds nothing and the coin is as it was. Edited by hand, both checks pass.
- *17, the pinball build:* the ball is launched (434 px up), bounces (its speed turned round 14 times in 12 s),
  scores (to 1,320), is lost (the count shown went from 3 to 1) and the screen says GAME OVER; a flipper swings
  and throws a ball lying on it. One check fails: **the flipper throws as a script does, not as a turning arm**
  (81 px at one end, 148 px in the middle, 148 px at the other: a set speed). Four engine parts are missing.
- *18, the card-game build, in both cases alike:* **Play starts "Level 1", a leftover platformer; the card game
  is the level "UNO", which Play does not start.** Played in that level: the hand is shown (7 cards), a card can
  be played (choose, to the pile, lay), a card that does not fit is refused and the game says so, the computer
  plays. **No key adds a card to the hand, and after 24 presses of every key the hand never showed more than 7
  (10 asked)**, while the screen read "Fleiri spil í bið: +7" (more cards waiting: seven). The known limit is
  found, and the case fails on it. Two requirements are not judged, by name. One engine part is missing.

**Broken variants fail** (nine, each a sound stand-in with one thing taken away): a platformer without its goal;
with nobody steered; with one level where two were asked; a character without its dash; a shooter that cannot
shoot; a falling-block game with its rules switched off; a chess game with its rules switched off (every play
check not judged: "does not use the engine's grid cursor"; not a pass); a game with a fault at run time (Runs
fails, the case fails); a door that opens for anyone; a table whose flippers do nothing.

**Two recordings replayed through the real request flow**, no network:

| Recording | Requests | Answers | As recorded? | The game that results |
| --- | --- | --- | --- | --- |
| Pinball | 3 (one refused, one of two parts, one change) | 4 | Yes: each request ends as it did, the same number of answers used | The same table: one level of 193 things |
| Crime city | 4 | 7 (a starter chosen, a fix asked for, code asked for) | Yes | The same city: one level of 1,672 things |

Built, for the pinball recording: applied in the end (pass); not at the first asking (fail); one answer refused,
of which nothing was kept, having been recorded before refused answers were (fail); nothing left out (pass).
Judged as case 17 with that: Built fail, Shape pass, Runs pass, Plays fail, Size and load pass: failed. As
recorded it cost $2.73, 313,864 tokens in, 69,156 out, 626 s, one retry. The crime city: $3.79, seven answers,
966 s; six parts of its first build's second answer did not apply, which Built says.

The other four saved files cannot be replayed: two hold only the game, and two were saved in a later visit to
the page and hold the cut-short traces only (a test says which).

**Failures no model can be ordered to make**, as recordings made by hand, each through the real flow:

| Recording | What the flow does | Reported as |
| --- | --- | --- |
| An answer cut off at the length limit | An error; the game untouched; the cut-off text kept word for word | Built fails; the case failed |
| A connection lost | An error; nothing arrived to keep, and that is said | Built fails; failed |
| A script past the limits, sent twice | The rest is applied; the answer's first line is "Part of this could not be applied"; the script is not on the object | Built fails ("left out"); failed |
| Fewer answers than the flow now asks for | An error at the answer that is not there | "The replay went as the recording did" fails |

None is reported as a finished game.

**Cost in one form.** Requests, retries, tokens in and out, price, time and model are read from each request's
own note in the recording. A connection that gives no price is reported as unknown, not guessed (tested). The
Gemini connection gives none today; that is for V1.5c, as planned. The provider interface itself was not changed.

**Whether the providers can be reached from this kind of session:** yes, both, tried with a request that
carries no key and can cost nothing. Anthropic's address answered 401 ("x-api-key header is required");
Google's answered 403 from the service itself. Neither was stopped on the way.

**Suites:** unit tests 1,351 passed (49 new); the same-answers harness unchanged for every test that was there
(473 kept as recorded; of the 40 new tests that step a game, 36 gave the same fingerprint three times and are
recorded beside them, 509 in all; four, built on a level made anew each run, did not and are not compared); browser tests 1,111 checks, unchanged.

### 33.7 What the harness cannot judge yet, said plainly

| Not judged | Why |
| --- | --- |
| A full row (or four of a colour) clears, unless it happens | The stacking script has no skill; one that fills a row in a game it has not seen is not written |
| Chess: the weakest and the strongest setting play differently | Needs several games played out |
| Chess: check, mate, castling, promotion | No script yet |
| Cards: a hand emptied ends the game; the special cards | No script plays a hand out; cards are pictures the script does not read |
| Tic-tac-toe: three in a row is what wins | Only that the game ends and says how is seen |
| Whether a level can be got through by playing it | The engine's level check is asked, and several checks set the character in place (each says so) |
| How a game looks | Nothing looks at pictures. "The coin is gold" is judged from the colours in the answer's drawing |
| The follow-up "Add a double jump" in a replay | Its check exists; no recording has that request yet |

And three limits of the method:

- **A good enough script is not told from the engine by play alone.** The turning-arm check catches a set kick.
  A script that scaled its kick along the flipper would pass it. The engine-parts experiments are what keep such a
  game from counting as a success, and they are a list of five, chosen by hand for two kinds of game.
- **The hand is found by shape.** A game that draws its cards wider than tall, or as text only, would have its
  hand "not found" and every hand check not judged (the first one failed). That is a fail of the harness to see,
  reported as the game's.
- **A replay tests the engine against old answers, not a model.** It also depends on the flow asking the same
  number of times; when the flow changes, the recording stops fitting, and the replay says so rather than passing.

### 33.8 The six saved builds: what is published

The repository is public. The files in `docs/builds/` were searched for more than keys. Found: no API key, no
e-mail address, no person's name, no path on a disk, no account id, no network address. What is in them:

- The user's own requests, word for word, in English and Icelandic (among them "Hey baby. Make me a crazy cool
  pinball game").
- One web address the user pasted (the rules of a card game).
- The browser and operating system named by the browser, and the size of the screen.
- The app's version, and the time of each save and each request.
- The AI settings (which model, which speed; never a key), and what was spent: totals up to $49.56 over 200
  requests since 2026-10-14.
- The console's lines. The pinball file's console also holds lines from the crime-city session.
- The last play's report, the AI's answers, and the games' names ("GTA clone", "UNO", "Retro Chess").

Nothing was removed. Taking something out of what is already pushed would mean rewriting the repository's
history; it can be done if the user wants it.

### 33.9 The first live run (V1.5b), proposed; not started (the runner is now built: §35)

Nine cases: the platformer, falling blocks, the shooter, chess, tactics, the open city, pinball, and the card
game in both languages (the eight kinds the review named; the card game twice, since one language alone cannot
show whether a difference is the language). The other ten stay in the suite.

By the six builds on record a new game cost $1.25 to $3.80 and four to sixteen minutes on Claude Opus 5.5, so
nine cases come to roughly **$12 to $35 and one to two and a half hours**. That is an estimate, not a limit: the
runner would stop before any request that could pass the limit the user sets.

What V1.5b still needs built, none of it large: the runner (a case's request through the same flow with the real
connection, the saved recording, the estimate shown first, the limit held); it refuses to start inside the test
runner. Decisions asked of the user before it: the model; the spending limit; here with the secure key form, or in
the app.

## 34. Physics for things that fall and bounce, and for liquids: investigation and proposal (nothing built, nothing approved; direction given: §34.13)

Asked for in §32, with the answers given since: liquids both flowing and still, of several kinds; solids that
fall, bounce, slide, roll, are pushed, stack and collide, with turning and toppling as a later capability of its
own; hundreds of bodies acting on each other, thousands of simple particles, thousands or more of liquid cells
(as targets to measure). It must be deterministic, must not change a game that does not choose it, must be made
of parts that can be chosen apart, must be measured with real interactions, and must never compare everything
with everything. This is a proposal for review. It is kept apart from V1.5 and does not hold it up.

### 34.1 What the engine does today (read from the code, and tried)

| What | Today | How it was found |
| --- | --- | --- |
| Time | 120 steps a second, fixed; at most 12 steps a frame | `runtime.ts` |
| A loose body's step | Gravity, then moved one axis at a time and stopped at the first solid it would enter; its speed on that axis set to 0 | `physics.ts` (`moveAndCollide`), the body loop |
| Bounce | None. A body has bodyType, mass, velocity, gravityScale, friction | §33.4: dropped seven cells, it landed and lay still |
| Round things | A circle collides as the square around it | §33.4: it rested past a ledge's end |
| Turned solids | Collide as the upright box around them; exact for quarter turns | §33.4: both ends of a bar turned 30° at one height |
| Moving solids | Carry what stands on them and shove what is in the way; pass on no speed | §33.4: shoved 62 px, its own speed 0 |
| Body against body | Loose bodies pass through each other. Only things made Pushable block and are pushed | The body loop; the crowd of crates (§30.13) |
| Many crates | 250 at a frame's time: each asks about all the others | §30.13 |
| Liquid | A still zone: swim, slow, sink, stroke. Each moving body is compared with every liquid piece, and the surface is found by going over all of them again | The body loop |
| Characters | Steered by movement models (arcade, top-down) with their own rules for ground, ramps, ladders, ledges | `movement/` |
| What games do instead | A script turns the ball's speed round (the pinball build: "bounce 0.55"); a script throws the ball when a key is down and it is on the flipper | §31, §33.6 |

So there is a sound, small, fast mover for characters and crates in a world of boxes, and nothing of what was
asked: no bounce, no round shapes, no body meeting body, no strike, no flow.

### 34.2 What is proposed, in one table

Four capabilities, each its own module, each chosen by a game (in its profile, as geometry and camera modules
are) and by a thing (a component). A game that chooses none runs exactly the code it runs today.

| Module | What it gives | A thing takes part by |
| --- | --- | --- |
| **Bodies** | Things that fall, bounce, slide, roll, are pushed, stack and collide with each other; round and boxed; moving and turning solids that strike them | A component of its own (working name: Loose body), with bounce, grip, shape |
| **Particles** | Thousands of simple specks: thrown, falling, bouncing off the level, fading; they do not meet each other | An emitter on a thing; the specks are not things |
| **Still liquid** | What exists, plus floating and sinking by weight, drag, and currents | Today's Liquid, with a few settings more |
| **Flowing liquid** | Liquid that pours, falls, fills, spreads, levels, is dammed and drains, in several kinds (water, lava, oil) | A liquid layer of the level, sources and drains |
| *Later:* **Turning bodies** | Tumbling and toppling | The same component, turned on |

Bodies and particles and liquid do not share one implementation. They share three things: the step, the level's
solid cells, and the rule of §34.6 for determinism.

### 34.3 Bodies (solids that move by physics)

**The approach.** Positions and speeds, stepped 120 times a second as now. Shapes: a circle, and an upright box.
Each step: forces (gravity, liquid); find the pairs that may touch from a grid of cells (a body is compared only
with what shares its cell or a neighbouring one, and with the level's solids in those cells); for each touching
pair work out where and how deep; then a fixed number of passes over the contacts, each pass pushing the two
apart along the contact by an impulse (with the bounce of the pair, and grip sideways up to what the pressing
force allows), and a small correction of position so that a pile does not sink into itself. This is the common
way games do it ("sequential impulses"); nothing here is new.

**What that gives, and how each asked-for behaviour comes out of it:**

| Asked for | Comes from |
| --- | --- |
| Fall | Gravity, as now |
| Bounce | Each body's bounce (0 to 1); a pair uses the larger; below a small speed there is none, so things come to rest |
| Slide | Grip (friction) at the contact, of the two surfaces |
| Roll | A round body in contact turns at the speed it moves (its picture turns; it rolls down a ramp because a circle on a slope has nothing holding it) |
| Be pushed | A contact with anything that moves: another body, a character, a moving solid |
| Stack | The position correction and several passes; a body at rest goes to sleep and costs nothing until touched |
| Collide | Body against body (circle–circle, circle–box, box–box), body against the level (boxes, ramps, jump-through platforms from above) |
| Flippers, paddles, bumpers | A solid that is moved or turned passes on the speed of the point where it touches: its own speed plus its turning speed times the distance from where it turns. A flipper's tip then strikes harder than its root, by itself |

**Round bodies** are circles for real: against a corner they come off at the angle they struck.

**Turned solids** need one more shape: a box at an angle, for things that are moved by the game and not by
physics (a flipper, a tilted plank). A circle or an upright box against a box at an angle is a short calculation.
Bodies themselves stay upright in this module: no body turns by being hit.

**Fast small things** (a ball at top speed covers 12 px a step; a flipper is 16 px thick): a body that moves more
than its own half-size in a step is moved in shorter pieces for that step. A count, not a clock, decides it.

**Characters are not bodies.** A character keeps its movement model, untouched. To a body, a character is a
mover that pushes (as a moving solid does). To a character, a body is something solid to stand on and to push,
which is what a Pushable crate is to it today. Whether a body can knock a character back is a setting on the
body (a boulder yes, a ball no), using the knock-back that exists.

**What is deliberately not in it:** joints, ropes, springs between bodies, vehicles with wheels, bodies that
break. Each is its own later proposal if a game needs it.

**Turning bodies (later, separate).** A turning speed and a resistance to turning for each body, boxes at any
angle against each other, and contact at two points so that a box rests flat. This is where a general solver's
difficulty lies (stable piles of turned boxes). It is proposed as its own stage after the rest has been played
with, and it is the one place where taking an existing physics library instead of writing one should be weighed
again, with the app's size, its sameness on every browser and how it meets the level's cells looked at then.

### 34.4 Particles

Many, simple, short-lived: sparks, dust, splashes, rubble, rain, embers. Each is a place, a speed, an age, a
size and a colour, held in plain rows of numbers, not as things of the level (a thing costs 2.7 KB and a place in
every list; a particle costs about 30 bytes). They fall, drift, bounce off the level's solid cells by one look-up
each, and fade. They never meet each other and nothing collides with them. Thrown by an emitter (a rate, a
spread, a life) or by a script ("burst"). Drawn together.

By default they are only seen. One option, off unless chosen: an emitter's particles count where they land
(for rain that fills a bucket, embers that light something), reported per cell per step, never per particle.

### 34.5 Liquids

**Still liquid (what exists, made to act on bodies).** A body in liquid is pushed up by how much of it is under
the surface against its weight, so light things float, heavy things sink, and a floating thing bobs and comes to
rest at its line. Drag slows what moves through it. A current is a speed the liquid has (a river, a whirlpool as
several pieces), added to what is in it. Swimming for characters stays as it is. The look-up of "which liquid is
this body in" goes through the grid of cells, so it no longer grows with the number of liquid pieces times the
number of bodies.

**Flowing liquid: amounts in cells.** The level gets a liquid layer: a grid finer than the tiles (proposed: 8 px
cells, sixteen to a tile), each cell holding how much liquid is in it and of which kind. Each step, for the
cells that are awake only: liquid goes down if there is room below; what is left spreads sideways toward the
emptier neighbour; what is squeezed beyond full goes up. A cell that did not change goes to sleep; a cell that
changed wakes its neighbours. From those three rules come pouring, falling, filling a hole or a vessel, spreading
on a floor, levelling out, being stopped and turned aside by solids, and rising when more comes in.

| Asked for | Comes from |
| --- | --- |
| Pour, fall, fill, spread, level | The three rules |
| Blocked and redirected by solids | The layer reads the level's solid cells; a thing that becomes solid or stops being so (a door, a dug tile, a moved block) wakes the cells beside it |
| Dams, drainage | The same: take a block away and what it held runs out; a drain is a cell that takes liquid away, a source one that adds |
| Rising levels | A source in a closed place |
| Kinds: water, lava, oil | A kind per cell with: how fast it flows (thick lava creeps), its weight (oil rises through water by the two changing places), what it does to what is in it (lava hurts), and a short table of what two kinds become where they meet (water on lava: stone and steam) |
| Floating, sinking, currents in flowing liquid | A body asks the cells it covers how much liquid is there and which way it moved this step: the same pushing-up and drag as in still liquid |

**What was weighed and not chosen: liquid as particles** (many small round bodies that press on each other). It
splashes more prettily. It does not come to rest flat, never goes to sleep, needs its neighbours found every
step for every particle, and fills a vessel only roughly. For a game, "the water is level and the door holds it"
matters more than the splash. Splashes are what particles (§34.4) are for: liquid that leaves a surface fast can
be thrown as particles that are given back to the cells where they land. That joint is an option of a later
stage, not of the first.

**Limits of the cell approach, said now:** liquid does not carry speed from cell to cell, so there are no waves
and no jets that arc (a pour falls straight down and spreads); in the first stage bodies do not push liquid
aside (a boulder dropped in a full pool does not raise it); a very large still lake costs memory (a cell is 5
bytes: a level of 400 by 300 tiles at sixteen cells a tile is 1.9 million cells, 9.6 MB), so the layer is kept
in pieces that exist only where liquid has been.

### 34.6 Determinism

The engine plays the same from the same seed today, and 509 recorded fingerprints hold it to that. Physics keeps
the rule by these means:

1. **The same step.** 1/120 s, as now. No part of physics looks at a clock. Where work must be bounded it is
   bounded by a count (passes, sub-steps, cells), and when there is too much to do the game slows; it does not
   skip.
2. **A fixed order.** Bodies in the order they were made. Pairs in the order (earlier body, later body), found
   by going through bodies in order and, for each, through its cells in order. Liquid cells in cell order. No
   order ever comes from a set, a map of objects, or a sort that leaves ties as it finds them.
3. **A fixed amount of work.** The number of passes is a setting, not "until it is good enough".
4. **Only arithmetic that is the same everywhere.** Add, subtract, multiply, divide and square root give the
   same bits in every browser. Sine, cosine and powers need not. So the step uses none of them: an angle is kept
   as its two numbers and turned by multiplying; where a sine is needed once (a thing placed at 30°) it comes from
   the engine's own short routine, the same everywhere.
5. **Chance from the game's seed**, as everywhere else in the engine.
6. **Sleep by rule.** A body or a cell sleeps when it has moved less than a set amount for a set number of
   steps: numbers, not timings.
7. **Proof.** Each physics scene of the test suite is fingerprinted like every other game, three times over;
   and one test plays the same scenes in the browser and compares the fingerprints with the ones recorded in
   node. That last test does not exist for anything yet; physics is where it becomes necessary.

### 34.7 How it meets what exists

| Existing part | Meets physics how |
| --- | --- |
| The level's fixed solids (boxes in a grid, updated in place since W1.1) | Bodies, particles and liquid all ask it, by cell. Nothing new is kept beside it |
| Ramps (six shapes) | A ramp is a slanted edge to a body: a ball rolls down it. Characters keep their own ramp rule |
| Jump-through platforms | Hold a body from above only, as they hold a character |
| Cells that are dug and refilled (§17) | A dug cell wakes the liquid beside it and the bodies resting on it |
| Moving platforms, things moved by scripts | Become movers that strike, for bodies; they carry characters as now |
| Pushable crates | Stay as they are in games that do not choose bodies. In a game that does, a crate can be made a body; it is not made one silently |
| Awake and asleep things (W1) | The same idea, the same lists: a body at rest is asleep |
| Scripts | New: read a body's speed, give it a push, hear "struck" (with what and how hard), ask "how much liquid here", pour and drain. Each a proposal with the stage it belongs to, reviewed before it is built (as agreed for script changes) |
| The editor | A body's settings in the inspector; the liquid layer painted like tiles; a source and a drain to place. A level check line for "liquid that can never be reached" is not proposed |
| The AI | Told nothing until a part exists and is measured. Then a guidance topic, not the system prompt (which is at its size limit) |
| The play probe and the evaluation (§24, §33) | The five experiments of §33.4 are the acceptance tests of the first two stages: each must turn from missing to present, and the pinball case judged again |

### 34.8 Speed: what was measured, and what would be held to

**Measured now, in sketches outside the engine** (plain rows of numbers, one core, no drawing, no events, no
scripts; node on this machine). They show what the approaches cost at their barest and how the cost grows. They
are not the engine's numbers, which will be several times higher.

| Sketch | Size | A step | A frame (two steps) |
| --- | ---: | ---: | ---: |
| Round bodies in a pile, each against its neighbours, four passes | 300 (696 touching pairs) | 0.10 ms | 0.19 ms |
| | 1,000 (2,611 pairs) | 0.52 ms | 1.0 ms |
| | 3,000 (8,262 pairs) | 2.1 ms | 4.3 ms |
| | 10,000 (39,267 pairs) | 9.6 ms | 19 ms |
| Particles against the level's cells | 5,000 | 0.10 ms | 0.20 ms |
| | 20,000 | 0.43 ms | 0.87 ms |
| | 100,000 | 1.9 ms | 3.8 ms |
| Liquid in cells, six pours into a level of ledges | 120,000 cells, at most 11,439 awake | 0.43 ms | 0.86 ms |

Two things the sketches say beyond their numbers. The cost of bodies grows with their number (ten times the
bodies, about fifteen times the pairs and eighteen times the time), not with its square: neighbours are found by
cell. And the liquid sketch **did not come to rest**: 1,500 steps after the pouring stopped, 8,221 cells were
still awake, passing small amounts back and forth. Making still liquid cost nothing is the part of the liquid
design that is not solved by the sketch, and it is an acceptance target below, not an assumption.

**Targets proposed** (to be measured in the engine, in the crowd worlds of §30.13 extended, in node and in the
browser with drawing; a frame is 16.7 ms and physics should leave most of it to the rest of the game):

| Scene | Target for physics in a frame |
| --- | ---: |
| 300 bodies in piles, colliding, with four moving solids striking them | 2 ms |
| 1,000 bodies, the same | 6 ms |
| 100 bodies that are demanding (fast, small, in a narrow place with turning solids) | 1 ms |
| 5,000 particles bouncing off the level | 1 ms |
| 20,000 particles | 4 ms |
| Flowing liquid, 10,000 cells awake | 2 ms |
| A pool of 50,000 wet cells at rest | 0.1 ms (asleep) |
| Mixed: a platformer level, its character, 200 bodies, 5,000 particles, 5,000 liquid cells awake, bodies floating | 8 ms in all |
| Any existing game that chose no physics | Unchanged: within the noise of the W0 baselines |

With each: the number at which a frame's time is passed (as §30.13 gives for crowds), memory per body, per
particle and per cell, and one test that counts the comparisons made in a step and fails if doubling the bodies
more than triples them. That test is the rule "never everything against everything" made checkable.

### 34.9 Protecting the games that exist

- **Off unless chosen, twice over.** The game's profile names the physics modules it uses (none, for every game
  that exists), and a thing takes part only by its component. Without both, the step runs the lines it runs today.
- **The fingerprints are the gate.** All 509 recorded plays must be bit for bit the same after every stage. A
  stage that changes one is not done.
- **Nothing is reinterpreted.** A circle collider stays a square for a thing that is not a body. A Pushable crate
  stays a Pushable crate. A turned solid stays the box around it for characters. Old games are not migrated.
- **The crowd measurements are repeated** before and after each stage, so that a game with no physics does not
  get slower by the code being there.
- **Characters do not become bodies**, in any stage.
- **The AI's instructions do not change** until a part is built and measured, and then by a topic.

### 34.10 Stages, each stopped for review

| Stage | Contents | Proves itself by |
| --- | --- | --- |
| PH0 | Scenes and measurements first: the test scenes, the crowd worlds for bodies, the browser-against-node fingerprint test; nothing of physics | The harness exists; baselines recorded |
| PH1 | Bodies, upright: circle and box, bounce, grip, body against body and against the level, stacking, sleep | §33.4's bounce and round-body experiments turn; a pile of 300 stands still; targets met or the shortfall said |
| PH2 | Movers that strike: moved and turned solids pass on speed; boxes at an angle for them | §33.4's other two experiments turn; the pinball case's turning-arm check can pass on a table built with it |
| PH3 | Particles | Targets; a splash, sparks, rain |
| PH4 | Still liquid acts on bodies: floating, sinking, drag, currents | A raft floats with a crate on it; a stone sinks |
| PH5 | Flowing liquid: the layer, the three rules, kinds, sources and drains, bodies in it | A vessel fills level; a dam taken away drains; oil rises through water; a pool at rest sleeps |
| PH6 | Turning bodies | Its own proposal after PH1 to PH5 have been used |

PH1 and PH2 together are what a ball game needs, and are the smallest useful whole. PH3 is independent of all the
others. PH5 is the largest and the least certain.

### 34.11 Where it sits on the roadmap

- **V1.5** is not held up by any of this. It gains from it: the experiments of §33.4 and the pinball case are
  ready-made acceptance tests, and the first live run will show how models cope without physics.
- **W1.2** (things that act: five look-ups per actor, the 100-shot cap) overlaps in two of its five: what a moving
  platform carries, and things that are pushed. Both are the slowest kinds measured (crates: 250). If bodies are
  to be built, those two are better done once, in PH1 and PH2, than improved in W1.2 and then replaced. The other
  three (nearest player, shots, targets) have nothing to do with physics and stay W1.2's.
- **W2 to W4** (world limits told to the AI, regions, big worlds) are independent. Bodies and liquid sleep when
  nothing moves, which is what a big world needs of them.
- **W5a** (a tile layer) would make the liquid layer and body-against-level look-ups cheaper and simpler, since
  both think in cells. Liquid does not need it: the solid cells can be read from what exists.
- **Lists in scripts** (the card game's missing part) are unrelated and stay their own proposal.

### 34.12 Decisions asked

1. Is the split right: bodies, particles, still liquid, flowing liquid, and turning later?
2. The order. Proposed: PH0, PH1, PH2 (a ball game works), then PH3, PH4, PH5. Or liquid first?
3. Flowing liquid as amounts in cells, with its limits (no waves, no arcing jets, bodies do not displace it at
   first): acceptable for the games in mind?
4. May a body knock a character back, by a setting on the body?
5. When: after V1.5b's first run, or alongside it? And before or after W1.2 and W2?
6. For PH6 only, later: write it, or weigh a library then.

### 34.13 Direction given on this proposal (recorded; nothing is approved for building)

The review agreed with the four modules and set a direction. It changes the stages of §34.10 in one place and
adds requirements. Physics stays its own proposal and roadmap item; it is not started, and it does not hold up
the first live evaluation.

**The order within bodies.** Moved and turned solids that strike are not a stage after bodies: they are part of
the first body work. What that first work must hold, in the order given:

1. Circle against circle, and circle against solids (round things collide as circles).
2. Bounce, grip and sliding.
3. Body against body, and stacks that stand still.
4. Collision surfaces that move and turn, passing on the speed of the point of contact: a ball struck near a
   flipper's tip is thrown harder than one struck near its root, because the tip moves faster. A flipper is the
   test.
5. Sleep, and no cost for bodies at rest.

So PH1 and PH2 of §34.10 are one stage. Bodies themselves turning and toppling stays later (PH6).

**Fast things must not pass through thin ones.** §34.3 proposed moving a fast body in shorter pieces within a
step. The requirement is stronger than that: a ball at any speed the engine allows must not get through a wall or
a flipper between two steps. This is now an acceptance test of the first stage, not a property hoped for: a ball
fired at the engine's top speed at the thinnest solid a level can hold, and at a flipper in mid-swing, from many
angles and offsets, never ends on the other side. Whether shorter pieces are enough or the path between two steps
has to be tested as a swept shape is decided by that test.

**Liquid in cells is accepted as the first form**, with waves, arcing jets and bodies pushing liquid aside left
for later. Those three are to be written wherever liquid is described (to the user in the editor, to the AI in
its guidance), so that nothing implies them.

**Settled liquid must sleep: an acceptance requirement.** The sketch of §34.8 left 8,221 cells awake 1,500
steps after pouring stopped. That is the failure the stage must not have. Required: a body of liquid that has
found its level has no cell awake within a bounded number of steps, stays asleep until something next to it
changes, and a change wakes only what it can reach. Measured, in the engine: cells awake over time after a pour
ends; the cost of a step with a large pool at rest.

**The sketches are estimates, not proof.** Every target of §34.8 is to be measured in the engine, in the
browser, with drawing, in scenes with real interaction (piles, moving solids, liquid meeting bodies), and each
with both its middle frame and its worst. A stage whose numbers are not measured that way has not met them.

**Unchanged:** a game that does not choose physics runs the code it runs today; the recorded fingerprints are
the gate at every stage; characters do not become bodies.

## 35. After the review of V1.5a: four corrections, and the live runner with its spending controls (built; no request made to any model)

The review accepted V1.5a and asked for four corrections to how cases are judged before any live run, and for
the live runner to be built and its spending controls shown first. Both are done here. Nothing was sent to a
model and nothing was spent: every "network" in the runner's tests is a function that answers from a script.

### 35.1 The four corrections

**1. The Icelandic card-game request: the user's own words wherever they were typed, the rest labelled.**
The request was never typed as one: the build on record took eight requests, each answering what the last answer
had built. The case's request is now eight parts, each with where its words come from (`cases.ts`,
`CARD_IS_PARTS`):

| Part | Origin | From |
| --- | --- | --- |
| 1. Make a card game played against the computer | Reconstructed | The first request named the game by a trade name and did not say who the other player is |
| 2. "It is a classic game… It is NOT a platformer game!!" | **Original**, exactly | Request 2 |
| 3. A card fits by colour or number | Reconstructed | The user gave the rules by the game's name and a link |
| 4. See the hand; choose with the arrow keys; P for pass, D to draw; a card that does not fit says "ekki hægt" | **Original**, exactly | Request 4 |
| 5. The special cards: skip a turn, reverse, draw two | Reconstructed (the cards' names are the user's) | Request 5 said they "are missing", of a build |
| 6. Players START with 7 cards; drawing must always go on | **Original**, exactly (with its slip, "7 spila") | Request 8 |
| 7. No limit on the hand; who does not play must draw | **Original**, exactly | Request 7 |
| 8. Who gets rid of all cards first wins | Reconstructed | Never typed; it came with the game's name |

A test finds each original part word for word in the saved build's file, and checks that no reconstructed part
is passed off as one. The English request is the Icelandic part for part, every part a translation and none of
its own; a test compares the two for the same numbers, keys, quoted message and emphasis. Left out, and said in
the code: the trade name and the link to the rules, the complaints about earlier builds, and the later request
for choosing several cards at once with other keys.

One requirement that the earlier case had dropped is back because it is the user's: "P for pass". It sits
beside "who does not play must draw", as it did in the user's own requests.

**2. An edits case is judged only after an edit has been made.** Before, the game as given was judged and its
bridge check failed. Now: with no request made, both edit checks are *not judged* ("No edit has been made: this
is the game as it was given"). The bridge check belongs to the second request and is judged only once that one
has been made. And the stand-in now makes the edits for real: two answers written by hand, put through the real
request flow as a recording; both checks then pass, every layer is judged and passes, and the case is a
**success**: the only one in the tests, by answers a person wrote. Requests made whose work was not done fail,
with what was seen.

**3. A missing engine part counts only against a case that needs it.** This was already how it worked (each
case names its parts; only those are looked up) and is now a test: all five parts are missing today; a tactics
game with every layer passed is a success all the same; only the pinball and the two card cases name any part;
lists in scripts are no concern of a pinball table.

**4. What could not be exercised is not judged: never passed, never failed.** Every check that could end in
"failed" was gone through for whether the failure was *seen*, or was only the script not finding its way.

| Was "failed" | Is now | Why |
| --- | --- | --- |
| Cards: no hand found on the screen | Not judged, and so is everything about the hand | The cards may be drawn in a way the script does not recognise |
| Cards: no way found to play a card | Not judged | The request does not say which key plays a card; the script only looked |
| Goal: nothing in the level is a goal the script can stand on | Failed only if nothing at all can finish the level (no goal, no rule or script that completes it); else not judged | A script may end the level at a place the script cannot know |
| Abilities: the character has no dash as the engine knows it | Not judged (Shape still fails) | A dash made by a script has a key the script cannot know |
| Doors: nothing opens as the engine knows a door | Not judged | A door made by a script cannot be found |
| Chess: no piece where the usual set-up has one | Not judged | The usual set-up is the script's assumption |
| Tactics: no menu with an order came | Not judged | The script does not know how this game takes orders |
| Tactics: no second round | Failed only if the turn went to the other side and never came back; else not judged | The script may not have found how to end its turn |
| Role-playing: nothing began on meeting things | Failed only if every kind of thing was tried | |
| City: no vehicle made the character faster | Not judged | Where to stand to get in is the script's guess |
| A follow-up request that was not made | Not judged (it was left out of the report before) | |

And the other way round: **a key the request names is tried as named, and that is the requirement.** "D to draw
a card", "Space places my mark", "up turns it", "X fires", "Space launches, the arrow keys are the flippers",
"digs with the arrow keys". The script finds which action that key gives in the game (a game may set its own
keys) and presses it. If it does nothing, that is a failure seen, even when another key does the job, which is
then said. On the card build: D is the game's "fire" key; pressed at the player's first turn, the hand had no
card more. Failed, with evidence.

The report now says how many checks of a layer were judged ("Plays: uncertain (6 of 8 checks judged)").

**What these changed in the stand-in results:** the platformer's Plays is now uncertain (its follow-up, the
double jump, was never asked); the edits game as given is uncertain with Plays not judged, where it was failed;
nothing else moved. Pinball and the card build fail as before, on the same checks.

**One thing the review's audit showed that is not fixed:** Shape cannot tell a pinball table from a card game.
Both have nothing steered and their rules in scripts. A table judged as a card game passes Shape and has every
hand check not judged. Shape says what kind of thing a game is in the engine's terms, not what it is about.

### 35.2 The live runner: what was built

| Part | Where | What it is |
| --- | --- | --- |
| The budget | `src/evaluation/live/budget.ts` | The limit, what is set aside, what is known and unknown |
| The meter | `live/meter.ts` | The one door every billable request goes through: works out the most it can cost, has the budget set it aside or refuse, reads afterwards what was used |
| The connection | `live/provider.ts` | The same request the app makes (`askClaude`), by a client that asks through the meter and never asks again by itself |
| The run | `live/run.ts` | The plan shown first; the cases one after another through the real request flow; the report; the recordings |
| The command | `scripts/evaluate-live.mjs`, `live/cli.ts` | Shows the plan and sends nothing, unless told to go with a limit and a key in the environment |
| Tests | `live/live.test.ts` (21) | Each control below, on a network that answers from a script |

The meter is given to the Anthropic client as its network. So whatever asks (the request flow's second answer,
a reply format tried again, the quick model that thinks aloud first) asks through it; there is no path round it.
And while a run lasts the ordinary way out to the network is shut: anything else that reaches for it is stopped
(tested: a stray request made in the middle of a run goes nowhere, and the network is as it was afterwards).

### 35.3 The six things asked to be shown

*(Item 1 below, and §35.4, describe the maximum as it was first built. The review that followed found it rested on
an allowance that is not a proven bound; §36 examines it, and the runner now sets aside a different figure. The
other five items stand.)*

**1. The most a request can cost is worked out before it is sent**, from the request itself:

- *in:* no more tokens than the request has bytes (a token is never less than a byte of what is sent), plus
  4,000 for what the service puts around it, at the dearest price that input can have (written to the one-hour
  cache: twice the input price);
- *out:* no more than the request's own limit on the answer (128,000 tokens as the app asks; thinking included)
  at the output price;
- a model with no price in the table, or a request with no limit on its answer, has no maximum, and is not sent.

For a request the size the app makes for a new game (about 260,000 bytes) to Claude Opus 5.5 that maximum is
**about $4.70**. Such requests have really cost $0.30 to $1.10 on record. The bound is loose on purpose: it is
the only kind that needs no guess. *Tested:* the arithmetic to the cent; a real request of the app's put through
the real client had several times as many bytes as the tokens the "service" counted.

**2. A request is refused if what is left cannot cover its maximum.** It is not sent: in the test the network
is never reached, nothing is counted as spent, and the refusal says the two numbers.

**3. Requests in flight are in the reservation.** A request's maximum stays set aside until its answer has
been read to the end. *Tested:* with one request held open, a second that would not fit beside it is refused,
though the first then costs a fraction of a cent; after it is settled, the next one goes. And a run of 400 random
reservations and settlements, in any order, never has known + unknown + in flight above the limit.

**4. No unbounded retries.** The client's own repeat of a failed request is switched off. *Tested:* an
"overloaded" answer from the service is one request, where the client would by itself have made three. The
runner asks each request once and each case once; a failed request is reported as failed. The request flow's
own second rounds (an answer sent back once with its problem, a game built in two parts, code asked for) are
each a metered request. Over all of it there is a most-requests-in-all (60 by default), past which nothing
leaves.

**5. The key.** The runner reads it from the environment and hands it to the client; the client puts it in the
request's header; the meter passes headers on and keeps none. *Tested* with a made-up key of a real key's shape:
it reaches the "network" with every request, and it is in no file written, no line said, no entry of the budget
and not in the report. Every text the runner writes also goes through the same key search "Save with history"
uses. It is never a command-line argument.

**6. The report shows what was really charged, and what is not known, apart.** Each request is charged at the
service's own count of what it used. Where that cannot be known, the request is listed as unknown with the most
it could have cost, and it counts against the limit at that maximum for good. Unknown is never taken as nothing.
Cases where it arises, each tested: the answer broke off before the service said what was used; no answer came
back at all; another model than the one asked answered. An error answer from the service (overloaded, refused)
is not charged, and is listed at $0 with its status.

The form of the report, from a made-up run (no model, invented usage, one cost made unknown on purpose), is in
`docs/evaluation/sample-live-report.md`: the table of cases with the five layers; each case's checks; then
**Spending** (limit; spent by the service's count; not known, each with its maximum; in all at most; requests
sent and not sent), **Not run**, **Cut short**, and every request as charged.

### 35.4 What "hard ceiling" does and does not mean here

*(Superseded by §36.3 and §36.7.)*

It means: no request is sent that could take the run past the limit, by the rules above. It rests on three
things, said so they can be checked:

1. **The prices are the repository's** (`core/ai/claude.ts`: Claude Opus 5.5 at $4 in, $20 out, $0.20 read
   from cache, per million tokens). The plan prints them. If the provider's price is higher, the bound is too low
   by that much. They were checked against a price list dated 2026-11-03; they should be checked again on the day.
2. **"A token is never less than a byte"** holds for text. The 4,000 added is an allowance for what the service
   adds around a request (how the reply format is put to the model), not a proven bound.
3. **Another model answering after a refusal is switched off for a run.** The app lets the service hand a
   refused request to another model; what that model costs is not in the request, so no maximum could be worked
   out without assuming which model it is. The runner asks without it: a refused request is reported as refused.
   This is the one place a run's request differs from the app's. It can be switched on (`--with-fallback`); the
   maximum then adds the same again at $5 and $25 a million, which is an assumption about which model answers, and
   a request it answers is reported as of unknown cost.

Outside the runner, one more backstop is worth having and is the user's to set: a key made for this run, in a
workspace with its own spending limit at the provider, deleted afterwards.

**What the limit costs in headroom.** Because each request must be covered at its maximum, the run stops when
less than one maximum is left: with a $35 limit, after about **$30** really spent. By the builds on record nine
cases come to $11 to $34. So $35 may end a case or two short; the report then lists them as not run. A limit of
$40 leaves about $35 to be really spent. This is the user's choice; the plan shows the number before anything is
sent.

A found fault, fixed along the way: the app counted reading from the cache at a tenth of the input price; for
Opus and Sonnet 5.5 it is a twentieth. The costs the app shows were slightly too high. Each model now has its own
price for it.

### 35.5 Where a run can happen, and what happens to the key in each

An earlier section (§25.10) said this kind of session has a secure form for a key, which the assistant never
sees. **That is wrong for Anthropic's API**: the form cannot hold a key for Anthropic's own hosts. The choices are:

| Where | How the key is given | Who can read it | Stored? | Exists now? |
| --- | --- | --- | --- | --- |
| **On the user's own computer** | Set in the terminal for the one command: `ANTHROPIC_API_KEY=… node scripts/evaluate-live.mjs --limit=35 --go` | Only that computer | Not by the runner. A shell may keep the line in its history | Yes |
| **In the app** (the user's browser) | Typed into ⋯ → AI connection, as for any use of the app | Only that browser. It goes from the browser to Anthropic and nowhere else | In the page's memory until the page is closed; in the browser's storage only if "remember" is ticked | The key store, yes. A panel to start a run from the app: **not built** |
| **In this cloud session** | As an environment variable in the cloud environment's settings, entered there by the user | Everyone who uses that environment, and any command run in its sessions, the assistant's included | In plain text in the environment's settings, until removed | Yes |

The runner behaves the same in all three: it hands the key to the client and writes it nowhere. The difference
is who else can reach it. In the cloud session the honest statement is that the assistant *could* read it, not
that it cannot. Recommended: the user's own computer (it works today), or the app once a panel exists. If the
cloud session is used, a key made for the run and deleted after it.

### 35.6 The first live run: what is still asked

Nothing is started. Before it:

1. Where: the user's computer, the app (a panel to build first), or here with the key readable as said.
2. The limit: $35 as a ceiling (about $30 to spend), or $40 for about $35.
3. Another model after a refusal: off (proposed), or on with the assumption above.
4. The prices, checked on the day.

The nine cases, the model (Claude Opus 5.5) and no automatic repeats are as the review set them.

**Suites:** unit tests 1,380 passed (29 new); the same-answers harness holds 518 recorded plays (the play
scripts of the evaluation tests changed, so those tests' own plays were recorded again; every other test's is as
it was; five tests built on a level made anew each run are not compared, by name); browser tests 1,111 checks.
The command was run without `--go`: it shows the plan and sends nothing; with `--go` and no key it does not start.

Two things changed outside the evaluation, both said here so they are not found by surprise. The app's own cost
figure for a request that reads from the cache is lower than it was (the browser test that showed $0.054 for
1,000 tokens in, 25,000 from cache and 2,000 out now shows $0.049), because reading from the cache is priced at a
twentieth of input for Opus and Sonnet 5.5, not a tenth. And the capacity test, which times the engine against
ceilings, failed once on time alone when the suite around it grew (12.6 ms against a ceiling of 8; alone it
passes): a ceiling passed once is now measured once more and the lower of the two counts, so a real slowdown,
over it both times, still fails. The ceilings themselves are as they were.

## 36. The spending ceiling, examined: what is bounded, what was an estimate, and what the runner sets aside now (no request made to any model)

The review of §35 accepted the runner in principle and asked one thing before a run: the 4,000-token allowance
"is not a proven upper bound", so the limit must not be called a guaranteed ceiling while it rests on it. It
asked four questions. This section answers them from the provider's documentation (read 2026-11-29; the
sentences relied on are quoted in §36.8), says what was wrong, and describes what the runner does now.

**In short.** The allowance was not the only thing in §35's maximum that could not be proven: there were four.
A request's cost *can* be bounded without any of them, by the provider's own published limits instead of by
counting what is in the request. That figure is $11.62 for a request to Claude Opus 5.5, against $5.14 by the
old way of counting. The runner now works out both for every request, keeps them apart in the plan and the
report, and sets the first aside unless told otherwise. With a $35 limit that leaves about $23.38 that can
really be spent. No model has been asked.

### 36.1 What was wrong with §35's maximum

§35 took a request's tokens to be at most its bytes plus 4,000, and priced that. Four things in it could not be
shown to hold:

| | What §35 took | What the documentation says | So |
| --- | --- | --- | --- |
| 1 | The service adds at most 4,000 tokens around a request | It adds a prompt for tools (286 tokens for Opus 5.5: published), one for the reply format ("slightly higher" input: no size given), and one for thinking (no size given) | An allowance, as the review said. Probably ample; not provable |
| 2 | A token is never less than a byte | How these models count tokens is not published. The counting endpoint is "an estimate" by its own page, and using it is a request to the service | Believable for text; cannot be checked from outside |
| 3 | A picture's tokens are within its bytes | A picture counts by its size in pixels: up to 4,784 tokens, whatever its bytes. A flat picture of a few hundred bytes counts as thousands | Wrong for pictures. The nine cases send none; the app can |
| 4 | Nothing but the request decides the price | A workspace can be set to run in the United States only, and then every part of every request costs a tenth more, with nothing in the request saying so | **§35's maximum was a tenth short in such a workspace.** This one was a real hole, not a loose estimate |

Two smaller things were found on the way and are corrected: the quick model's higher prices for a long prompt
were in the maximum but not in what a finished request was charged at; and the runner let through any field of
a request, where some fields are charged for in ways no maximum here covers (§36.5).

### 36.2 The four questions

**1. Can the complete billable request be accounted for before sending?** What the app sends, yes, all of it:
the instructions, the reply format, tools and messages are one text, and the meter reads that text exactly as it
leaves, after the client has finished with it. What the provider adds to it, no: of three additions only one
has a published size. So a maximum cannot be had by counting. It can be had another way (§36.3).

**2. Are all the input billing categories included?** These are the ones a request for an answer can meet,
from the price list, and what the runner does with each:

| Category | Price (Opus 5.5, per million) | In the maximum | In what is charged afterwards |
| --- | --- | --- | --- |
| Input | $4 | Covered: the dearest category is used for all input | As reported |
| Written to the five-minute cache | $5 (1.25 times) | Covered likewise | As reported |
| Written to the one-hour cache | $8 (twice) | **This is the dearest, and the one used** | As reported |
| Read from the cache | $0.20 | Covered | As reported |
| Run in the United States only | a tenth more, on every category | **Included now** (it was not) | Read from the answer, which says where it ran |
| The quick model, prompt over 100,000 tokens | $0.50 in, $2.50 out (five times) | The dearer prices are used | **Priced so now** (it was not) |
| Fast answers | twice | Not priced: a request asking for it is not sent | |
| Batches | half | Not used: only requests for an answer are sent | |
| The priority tier | not on the price list | The documentation says it is not offered for Opus 5.5 | An answer that says it was served on it is of unknown cost |

**3. Is the whole room for the answer set aside for every request?** Yes. The request's own `max_tokens` is
priced in full at the output price: 128,000 tokens, $2.56, for the app's requests to Opus. The documentation:
"`max_tokens` is a hard cap on total output for the request, thinking and response text combined. Claude never
generates past it", and thinking is charged in full whatever of it is shown. A request with no `max_tokens` has
no maximum and is not sent (tested).

**4. Can any provider behaviour charge more than the maximum?** Everything found, and what is done about it:

| Behaviour | What it could cost | What the runner does |
| --- | --- | --- |
| Adds prompts around the request | Tokens not in the request | Covered by the limits figure (§36.3); in the estimate, the allowance |
| Counts tokens differently than assumed | More tokens than bytes | Covered by the limits figure; the estimate's assumption |
| A workspace set to the United States only | A tenth more | In both figures |
| Hands a refused request to another model | That model's prices | Not asked for (a run can be told to: then the figure rests on an assumption, and says so) |
| A tool the service runs by itself (search, code) | The model asked again, each time charged; a search charged by the search | A request with one is not sent |
| The service shortening or managing the conversation by itself | Further passes of the model | A request asking for it is not sent |
| A request given up by us while it is being answered | "that request is still charged" | Counted at its figure, as unknown |
| A request the service turns away with an error | Nothing: "Failed requests aren't charged" | Counted as nothing, and listed in the report to check against the invoice |
| A price that has changed | Whatever the difference is | Not checkable in code: checked by a person on the day (§36.10) |
| The service charging other than it reports | Unknowable | The invoice is the last word (§36.7) |

### 36.3 The figure set aside now: by the service's own limits

A request's cost is at most:

- **in:** all the model takes at all, 1,000,000 tokens ("If the input alone already exceeds the model's context
  window, the API returns a 400", and a request that fails is not charged), every one at the dearest input price
  (written to the one-hour cache: $8);
- **out:** its own `max_tokens`, at the output price;
- **and a tenth more** on both, should the workspace run in the United States only.

For Claude Opus 5.5 as the app asks it: (1,000,000 × $8 + 128,000 × $20) ÷ 1,000,000 × 1.1 = **$11.62**, the
same for a request of ten bytes and one of two hundred thousand. For the quick model's few lines: **$1.10**.

Nothing in this depends on how tokens are counted, on what the service adds, or on what the request holds. A
test charges a request the very most these limits allow, and it comes to this figure and not a cent more.

It is dear: more than twice the old figure, and ten to forty times what a request has really cost. That is the
price of assuming nothing. **With a $35 limit the run sends a request to Opus only while $11.62 is left, so at
most about $23.38 is really spent.** By the six builds on record (§33.6: $1.25 to $3.80 a new game) that is
six to nine of the nine cases. Cases it does not reach are reported as not run.

### 36.4 The estimate, kept apart

The old way of counting is kept as a second figure, corrected (a picture at 4,784 tokens; the tenth more) and
named for what it is: **the estimate by contents**. About $5.14 for a request of the size the app makes for a
new game. The plan shows both. The report shows both for every request, with the one that was set aside in
bold, and says whether the service ever counted more tokens into a request than the estimate allowed. After a
first run that is evidence about the estimate, where today there is none: the six builds on record did not keep
their requests' sizes beside the tokens counted.

A run can be told to set the estimate aside instead (`--reserve=contents`). About $29.86 of a $35 limit can
then be spent. The plan and the report then say in so many words that the limit is kept by an estimate and not
guaranteed; the run stops at once if the service counts more than the estimate allowed (tested); and the plan
says the most the limit could be passed by: $6.48 for each request in flight at that moment. **This is not
proposed for the first run.**

### 36.5 What is not sent at all

A request is let through only if nothing in it can be charged for in a way neither figure covers. Not sent
(each tested, with the network never reached):

- anything but a request for an answer;
- a model with no price here; a request with no limit on its answer;
- a field the runner does not know (asking for fast answers, for a place to run, for a service tier, for tools
  on other servers, for the service to manage the conversation, or anything new);
- a tool the service runs by itself;
- an early-access feature named in the request's headers, other than the one the app names, and that one only
  with its field;
- a part of a message of a kind with no price here (a document, say).

The app's own request (its instructions, reply format, room for a long answer, and its reply tool when that is
used) holds nothing that is refused: a test puts it through the real client and the meter.

The request goes to the service's own address and nowhere else. The client would by itself take another address
from the environment if one were named there, and send the key with it; the runner always names the address
itself (tested).

### 36.6 The safest arrangement that can be had

Two ceilings, each covering what the other cannot:

1. **The runner's**, as above: nothing is sent that could pass the limit by the provider's published limits
   and prices.
2. **The provider's own**, set by the account's owner before the run. Either of:
   - a key made in a workspace of its own, with that workspace's monthly spend limit set to the amount. The
     documentation: when it is reached "requests return HTTP 400". Two cautions from the same pages: "A spend
     limit on the default workspace might not count or stop some usage in that workspace", so it should be a
     workspace made for this; and how promptly the limit acts is not stated, so it is a second line and not a
     reason to loosen the first;
   - prepaid credit with automatic top-up off: "If you run out of credits, you can no longer call the API".

A key made for the run in such a workspace, and deleted after it, also makes the provider's own record of that
workspace's cost the run's cost, to set beside the report.

### 36.7 What remains, plainly

Nothing here is a mathematical guarantee of what the provider will charge, and no program on our side could be
one. What the limit is: **a ceiling by the provider's published limits and prices.** It rests on these, and
each is said in the plan before anything is sent:

1. **The prices** in `core/ai/claude.ts` being the provider's on the day. Read against the price list on
   2026-11-29, and they agreed, cache reads and the quick model's two price levels included. To be read again on
   the day of the run.
2. **The limits being enforced as published**: no more than 1,000,000 tokens taken in, no more than
   `max_tokens` written.
3. **A request turned away with an error not being charged.** The provider's billing page says so. The
   request flow meets such answers in ordinary use (a reply format the model does not take is answered so, and
   the flow tries the next), so they cannot be counted at their figure without ending every run early. Each is
   listed in the report.
4. **What the service reports as used being what it charges.** The report's costs are the service's own counts
   at the prices above. The invoice is the last word.
5. With the hand-over to another model switched on (it is off): that no dearer model answers.

And three things the limit does not cover at all: a price list changed between the check and the run; charges
that are not for requests; and anything the key is used for outside the run.

### 36.8 What was read

The provider's pages, 2026-11-29: pricing; prompt caching; token counting; context windows; tool use; structured
outputs; vision; thinking; data residency; service tiers; rate limits; workspaces; errors; and the help page on
paying for use. Sentences this section rests on:

- Prices: "Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok" (input, five-minute
  write, one-hour write, cache read, output). "Claude 4.6 and later models (except Claude Haiku 5.5) ... include
  the full 1M token context window at standard pricing." "Claude Haiku 5.5 is priced by prompt length: a request
  whose prompt is over 100,000 tokens pays higher prices. A request's prompt length counts all of its input
  tokens, including cache reads and cache writes."
- The window: "If the input alone already exceeds the model's context window, the API returns a 400
  `invalid_request_error`". Input and `max_tokens` together over the window: "the API accepts the request. If
  generation then reaches the context window limit, it stops".
- Output: "`max_tokens` is a hard cap on total output for the request, thinking and response text combined.
  Claude never generates past it." "You are billed for the full thinking process, not the thinking content
  visible in the response."
- Where it runs: "`default_inference_geo`: Sets the fallback geo when `inference_geo` is omitted from a
  request." "US-only inference ... is priced at 1.1x the standard rate across all token pricing categories."
  "The response `usage` object includes an `inference_geo` field indicating where inference ran."
- Counting: "The token count is an estimate." Tools: 286 tokens for Opus 5.5. The reply format: "Your input
  token count is slightly higher". Thinking: "the API automatically includes a specialized system prompt".
  A picture: "⌈width / 28⌉ × ⌈height / 28⌉ visual tokens", at most 4,784.
- Failures: "You're billed only for successful API calls and completed tasks. Failed requests aren't charged."
  "If your client disconnects or times out in the middle of a request that was on track to succeed, that request
  is still charged."
- The provider's own limits: "When usage reaches a spend limit you set, requests return HTTP 400". "A spend
  limit on the default workspace might not count or stop some usage in that workspace." "If you run out of
  credits, you can no longer call the API or use the playground until you add more."

The pages were read by a tool that returns their text; where a page was long its end came back as a summary, and
the sentences on the reply format, the picture table and the workspace limit are from such summaries. They are
worth a look by a person on the day, with the prices.

### 36.9 A rehearsal, and what else changed

**A rehearsal of the whole command.** Until now the command had only been run as far as showing its plan; a
run's first real use would have been its first use at all. It now has a rehearsal:

    node scripts/evaluate-live.mjs --rehearse

The same command and the same code, asked of a stand-in that the command starts on the same machine. The
stand-in answers every request the same way with made-up counts of what was used. No key is needed (one in the
environment is not passed on), no model is asked, nothing is spent. It was run here: the instructions and
requests the app really makes (165,000 to 203,000 bytes each) went through the client, the meter and the
network of the machine; the answers were read and charged at the made-up counts; the recordings and the report
were written; the key put in the environment for the purpose was in none of them. Its files are marked as a
rehearsal and are not kept by the repository. Running it on the computer the real run will use shows, for
nothing, that the run will start there.

**In the app** (both are corrections to what the app shows a request cost; nothing else in it changed):

- the quick model, asked with a prompt of over 100,000 tokens, is priced at its higher prices (the app asks it
  for a few lines, so this has not arisen);
- a request the service says it ran in the United States only is priced a tenth higher.

**Tests.** `live/live.test.ts`: 27 (were 21), on a network that answers from a script: the two figures to the
cent; the most the limits allow, charged in full, equal to the figure; everything in §36.5 not sent; the cost of
a request by how it was served; a run on the hard figure noting, and a run on the estimate stopping, when the
service counts more than the estimate allowed; the address the key goes to; the plan and the report in both
forms. Unit tests 1,386 passed (6 new); the same-answers harness holds 519 recorded plays (the live runner's
own tests changed, so theirs were recorded again; every other test's is as it was); browser tests 1,111 checks.

### 36.10 The first run, as intended, and what is still to be done on the day

Not started. The settings given: Claude Opus 5.5; the nine cases; $35 as the most that may be spent; no
hand-over to another model; on the user's own computer. On that computer:

1. `git pull`, then `npm install`.
2. `node scripts/evaluate-live.mjs --rehearse` — the whole run against the stand-in. Nothing is spent.
3. Read the prices on the provider's price list against the line the plan prints
   (`node scripts/evaluate-live.mjs`): $4 in, $20 out, $0.20 read from cache for Claude Opus 5.5; written to
   cache 1.25 times and twice the input price; and the quick model's $0.10 / $0.50 and $0.50 / $2.50. If any
   differs, the run waits for the price in the code to be corrected.
4. Best: make a key for the run in a workspace of its own with a monthly spend limit of $35 (§36.6).
5. Put the key in the environment without it being kept in the shell's history
   (`read -s ANTHROPIC_API_KEY; export ANTHROPIC_API_KEY`), and start:
   `node scripts/evaluate-live.mjs --limit=35 --go`.
6. The run writes `docs/evaluation/runs/<date>-claude-opus-5-5/`: a recording of each case, `report.md`, and
   `spending.json`. None holds the key. Cases the limit did not reach are listed under "Not run", cases cut
   short under "Cut short", apart from those judged.
7. Delete the key.

What is left for the user to decide: whether the first run sets aside the hard figure (proposed: at most about
$23.38 really spent, six to nine cases) or the estimate (about $29.86, not guaranteed); and to say go.

## 37. Before the first live run: requests in flight confirmed, a check before the run, and the instructions (no request made to any model)

The review of §36 accepted the figure set aside ($11.62 for a request to Claude Opus 5.5, by the service's own
limits; the estimate by contents is not to control spending) and asked for two things before a run: a
confirmation about requests in flight, and the setup of a workspace of its own at the provider, with exact
steps. Both are done; the steps are a file of their own, **`docs/evaluation/first-live-run.md`**, to be followed
on the day. Nothing has been sent to a model, and the run waits for approval.

### 37.1 Requests in flight

Asked: does the runner send one request at a time, or set aside the most every concurrent request can cost
before any is sent? Both hold.

- *By the flow, one at a time.* The quick model's lines are waited for before the build is asked; every
  further round is asked after the one before; the runner waits for each answer to be read to its end, and runs
  cases one after another. The one overlap: the quick model's lines are given up after 25 seconds, and if the
  service is still writing them the request's figure ($1.10) stays set aside, then counts as unknown, while the
  build is asked.
- *By the meter, whatever the flow does.* The figure is set aside in the same step that decides whether the
  request may leave: nothing can be let through between the two. *Tested:* five requests started at the same
  instant under a limit that covers two: two reach the network, three never do, and what is set aside never
  passes the limit. And a request given up by us while it is being answered counts at its figure (the
  provider: "that request is still charged").

A consequence worth knowing before the run: every quick-model request given up counts $1.10 against the limit
though it will have cost a fraction of a cent. That is the strict rule doing what it says.

### 37.2 Added to the runner

| | What | Why |
| --- | --- | --- |
| A check before the run (`--preflight`, and at the start of every run) | The service is asked what it says of each model the run uses. No model is run. The run does not start unless the key is accepted, the key's workspace may use the models, and the service names no more than 1,000,000 tokens taken in | The figure set aside rests on that limit. It is now read from the service itself on the day, not only from its documentation. And a wrong key or workspace shows before anything is asked |
| The provider's own limit recognised | When the service answers that a spend limit set at the provider has been reached, the run stops and says whose limit it was | Without it the run would have gone on asking, each request turned away |
| The record kept after every case | `report.md` and `spending.json` are written after each case, not only at the end | A run interrupted by hand, or by the machine, leaves its spending on record |
| The rehearsal makes the same check | The stand-in answers the question about a model too | So the rehearsal is the whole command |

Anthropic's pages do not say in words that the question about a model is free. It runs no model and has no
price on the price list. It is said in the instructions.

### 37.3 The workspace

The steps are in the instructions file, with the checks to make after each. From the provider's pages
(read 2026-11-29): only an organization's admins can make a workspace; a workspace's monthly spend limit is set
on the spend-limits page under "Workspace limits"; a key can be scoped to one workspace when it is made, and
given an expiry (a day is proposed, so the key ends by itself); when the limit is reached "requests return HTTP
400 ... `You have reached your specified workspace API usage limits`"; and the Default Workspace is not to be
used, because a limit on it "might not count or stop some usage in that workspace". Not stated there, and so
not assumed: the smallest limit, whether a workspace's limit runs by the calendar month, and how promptly it
acts. The steps for setting the limit came from a summary of a long page, not its own words; the names of the
buttons may differ slightly from what the Console shows.

### 37.4 Suites

`live/live.test.ts`: 34 tests (were 27): requests started at once; a request given up; the provider's limit
reached; the check before a run (accepted; more than the limit rests on, or not said; a key not accepted, a
model not usable, a service not reached; the key in none of it); the record kept after every case. Unit tests
1,393 passed (7 new); the same-answers harness holds 520 recorded plays (the live runner's own tests
changed, so theirs were recorded again; every other test's is as it was); browser tests 1,111 checks. The
rehearsal of all nine cases was run here from the command, as the instructions describe.
