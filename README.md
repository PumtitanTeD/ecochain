# EcoChain · Living Island — Expansion Update 1

EcoChain is a self-contained 2D top-down ecosystem sandbox for desktop and mobile browsers. One island, fourteen species, eight biomes, a live day/night cycle, wind, weather, eight player-triggered disasters, and an ecology that keeps running by its own rules. There are no missions, scores, or scripted population outcomes.

![EcoChain island](docs/preview.png)

## Play

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`).

Production build:

```bash
npm run build
npm run preview
```

`dist/` is a static build. Serve it from any static web server; opening the built HTML directly from the filesystem may be blocked by browser module security rules.

## Controls

| Input | Action |
| --- | --- |
| Left click / tap | Place the selected species, or use the active tool |
| Drag with **Explore** | Pan the camera |
| Right-drag / middle-drag | Pan with any tool |
| Wheel / pinch | Zoom |
| Mouse hover | Inspect an animal or plant |
| **Inspect** tool + click | Pin an animal's full detail sheet |
| **Cull** tool + click | Remove every organism inside the cull radius (60–220) |
| `Space` | Pause / resume |
| `1` `2` `4` `8` | Simulation speed |
| `F` | Fit the island in view |
| `Esc` | Close menus / sheets / pinned inspector |

Species hotkeys:

| Key | Species | Key | Species |
| --- | --- | --- | --- |
| `G` | Grass | `R` | Rabbit |
| `B` | Bush | `D` | Deer |
| `T` | Tall tree | `L` | Elephant |
| `M` | Mushroom | `W` | Wolf |
| `E` | Eraser | `Y` | Tiger |
| `I` | Inspect | `N` | Bear |
| `X` | Cull | `S` | Snake |
| `H` | Hand / Explore | `C` | Crocodile |
| | | `K` | Seedbird |
| | | `V` | Hawk |

The menu contains **Save & load**, **Food web**, **Timeline**, a **Trails** switch, weather and disaster access, Help, and **Begin a new island**. Mobile uses the same tools through a horizontally scrollable dock, one-finger panning with Explore, and pinch zoom.

## Species

| Species | Role | Diet | Habitats |
| --- | --- | --- | --- |
| Grass | Producer | Sun, water, soil | Meadow, savanna, forest, coast, beach |
| Bush | Producer | Sun, water, soil | Forest, meadow, coast |
| Tall tree | Producer | Sun, water, soil | Forest, meadow, savanna |
| Mushroom | Decomposer | Litter / dead matter | Forest, meadow, coast |
| Rabbit | Herbivore | Grass, bush | Meadow, forest, coast, savanna |
| Deer | Herbivore | Bush, grass, tree | Forest, meadow, coast |
| Elephant | Megaherbivore | Tree, bush, grass | Savanna, meadow, forest |
| Wolf | Pack predator | Rabbit, deer | Forest, meadow, savanna, mountain |
| Tiger | Apex ambush predator | Deer, rabbit | Forest, savanna, meadow |
| Bear | Omnivore | Bush, mushroom, grass; rabbit, deer, seedbird | Forest, mountain, meadow |
| Snake | Venomous ambusher | Rabbit, seedbird | Savanna, meadow, forest, beach |
| Crocodile | Aquatic ambusher | Deer, rabbit, seedbird | Lake, coast, beach |
| Seedbird | Seed-eating bird | Grass, bush, tree, mushroom | Meadow, savanna, coast, forest |
| Hawk | Raptor | Seedbird, rabbit | Meadow, savanna, mountain, forest |

**Owner decision:** the brief left Tiger/Lion unresolved. The owner approved **Tiger only**, so the island has a single big-cat species and no lion. The Hawk occupies the brief's "Hawk/Eagle" raptor slot, chosen because a single broad raptor category was requested.

## What is simulated

### Island and biomes

A deterministic 2,000 × 1,400 island with an 80 × 56 environment grid, two freshwater lakes, a coastline, beaches, coastal scrub, meadow, savanna, forest, mountain, and cliff terrain. Macro-height and slope are separate from the flood-height field, so existing flood behaviour is preserved. Cliffs are impassable on foot, ground animals avoid them, fliers cross them, and crocodiles can enter fresh water. Every cell tracks moisture, fertility, fire scorch, litter, and landslide/quake scar.

### Time, seasons and activity

A game day lasts 90 real seconds. Twelve named months form four seasons and a 120-day year. Sunlight follows a dawn-to-dusk curve, and weather modifies it. Animals follow **diurnal**, **nocturnal**, **crepuscular**, or **cathemeral** cycles: rabbits and seedbirds sleep at night, tigers and crocodiles sleep through the day, deer are active at dawn and dusk, and bears sleep in short irregular spells. Sleeping animals recover energy, wake when starving or threatened, and are easier prey.

### Wind

A live wind vector drifts with weather and time. Wind carries wind-dispersed seed downwind (larger distances in strong wind), carries scent to predators and herbivores, and biases wildfire spread direction and speed. `wind` weather strengthens all three effects.

### Plants and soil

Grass, bush, tall trees, and fungi grow from seedlings; consume local water and fertility; respond to sunlight, season, weather, shade, scorch, scar, and biome suitability; spread into suitable empty ground; and die under drought, heat, cold, fire, flood, or overgrazing. Trees shade the ground and slow evaporation. Fungi consume litter left by dead organisms and return fertility to the soil. After a wildfire, only pioneer species (grass, fungi) can colonise hot burned ground; climax species return as scorch decays, and ash raises fertility. Recovery follows the normal growth and dispersal rules — nothing is re-added by script.

### Animals and AI

Every animal is a small, explainable agent driven by simulated state:

- **Senses:** a direct perception radius plus a coarse scent grid. Scent is wind-weighted, so animals can locate food or prey beyond sight when the wind favours them.
- **Memory:** up to four remembered productive places (food, prey, nest), refreshed by feeding, aging out over days, used when direct senses and scent fail.
- **Herds and packs:** stable pack IDs, cohesion steering, separation, shared vigilance, inherited pack membership at birth, and pack rallying.
- **Hunting:** pursuit, stalking, ambush waiting and lunges, cooperative wolf packs sharing a kill, attack success influenced by prey health, energy, injury, youth, sleep, ambush, pack support, defence, and prey scarcity.
- **Sleep and rest:** activity-cycle sleep, energy recovery, nest-rest bonus, and waking for hunger or danger.
- **Injury and venom:** failed attacks wound prey, large prey can injure predators, wounds slow movement, raise energy drain, and can kill; snake venom is a lingering damage-over-time effect.
- **Nests and shelters:** nest builders prepare a nest/den/warren, give birth there, remember it, and rest better nearby.
- **Survival:** energy, health, age, disease, starvation, old age, drowning, burning, heat, cold, landslides, quakes, and predation all feed the same death tally.

### Food web and cascades

The food web is derived from the same diet tables the simulation uses, so the diagram cannot drift from behaviour. It contains multiple trophic levels and decomposer nutrient links. Removing a prey species causes predator energy and population decline; removing predators lets herbivores grow until food or disease limits them. Carrying capacities are ecological limits, not scripted outcomes.

### Disasters and sandbox tools

All eight disasters are **manual only** — nothing triggers automatically:

| Disaster | Effect |
| --- | --- |
| Wildfire | Burns dry fuel, spreads with wind and biome flammability, injures animals, leaves ash and scorch |
| Drought | Dries soil, wilts plants, stresses animals |
| Flood | Submerges low elevation, drowns vulnerable life, leaves fertile silt |
| Disease | Contagious within one species, drains health, can kill |
| Extreme heat | Baking temperature, rapid moisture loss, heat stress |
| Extreme cold | Freezing temperature, slowed growth, cold stress |
| Landslide | Selects an inhabited slope, buries plants, injures/kills animals, leaves scar |
| Earthquake | Shakes a region, kills or injures life, cracks the ground |

The **Cull** tool removes all organisms inside a player-set radius and records a cull tally. The eraser removes single organisms. The player can place any of the 14 species at any time.

### Observation

- Hover inspection with live state, energy, health and threat line.
- Pinned animal detail sheet: category, activity, diet, habitat, energy, health, injury, venom, gestation, herd/pack size, nest, memory entries, current goal, traits, age, threat level.
- Per-animal movement trails, toggleable globally, with a highlighted trail for the pinned animal.
- Interactive SVG food web: 14 nodes, 35 links (hunt, graze, litter, nutrient), hover tracing, click-to-pin species details, rare/extinct states, keyboard support.
- Field-notes timeline grouped by day with filters for birth/death/hunt/disaster/weather/nature/ecology/milestone.
- Population chart (wildlife/flora/both), environment readout, wind dial, biome legend, live minimap.

## Persistence

- Autosave every 10 seconds, on page hide, and on close.
- **Autosave + three manual save slots**, each with its own backup record.
- Save & load sheet shows date, in-game day, organism counts, size, and backup recovery.
- **Export file** downloads the current simulation as a portable JSON document; **Import file** validates and restores it (16 MB limit).
- State is stored under `ecochain.save.v2.*` in `localStorage`. A corrupt primary record falls back to its backup; the autosave slot also migrates the original `ecochain.save.v1` key.
- The v1 save schema (five species, no wind/litter/scar/packs) restores with defaults, and the next save upgrades it to v2.
- Restoring includes time, weather, wind, speed, all organisms, environment grids, litter/scar, history, events, totals, disaster, RNG state, pack IDs, memories, injuries, and nests.
- The simulation never advances while the browser is closed.

## Architecture

```text
src/
  game/
    app.ts            app lifecycle, camera/tool wiring, save/import/export actions
    simulation.ts     fixed-step ecology engine, no rendering dependencies
    config.ts         species, biomes, seasons, weather, wind, balance data
    world.ts          deterministic island geometry, terrain height, slope, biome grid
    foodweb.ts        food-web graph derived from diet tables
    persistence.ts    multi-slot saves, backups, legacy migration, import/export
    input.ts          pointer, touch, keyboard and camera gestures
    random.ts         seeded RNG, value noise and math helpers
    spatial.ts        spatial hash for local queries
    types.ts          shared simulation types
  render/
    renderer.ts       Canvas 2D world, baked sprite atlases, weather, disasters, trails, day/night
    terrain.ts        one-time biome/terrain cache
    camera.ts         smooth camera with fit, pan and zoom
  ui/
    ui.ts             HUD, panels, modals, minimap, toolbar, callbacks
    contract.ts       app ↔ UI interface contract
    chart.ts          population history chart
    foodweb.ts        interactive food-web diagram
    timeline.ts       field-notes timeline
    saves.ts          save-slot and import/export sheet
    inspector.ts      pinned animal inspector
    icons.ts          inline SVG icon set
  styles.css          responsive cartoon UI
  main.ts             bootstrap / fatal-error screen
tests/
  simulation.test.ts  original ecology, calendar, tools, persistence tests
  expansion.test.ts   expansion coverage: species, biomes, AI, disasters, saves
scripts/
  verify-*.mjs        Playwright browser checks
  responsive-check.mjs
```

The simulation is independent of the renderer, updates in fixed 0.1-second steps, and is frame-rate independent. Runtime code has no third-party dependencies.

## Verification

Actual results from the final build:

```text
npm test
  tests/simulation.test.ts  12 passed
  tests/expansion.test.ts   22 passed
  Test Files 2 passed · Tests 34 passed

npm run build
  tsc --noEmit: clean
  dist/index.html               14.87 kB │ gzip  3.41 kB
  dist/assets/index-*.css       61.59 kB │ gzip 13.01 kB
  dist/assets/index-*.js       306.39 kB │ gzip 90.43 kB
```

Browser checks (headless Chromium, preview server on `http://127.0.0.1:4173/`):

| Command | Result |
| --- | --- |
| `npm run verify:ui` | no page/console errors, desktop + mobile layout checks pass |
| `npm run verify:advanced` | autosave/weather/menus/chart/touch checks pass, `FAILURES [] ERRORS []` |
| `npm run verify:disasters` | all four original disaster visuals/effects pass |
| `npm run verify:expansion` | **PASS**, `FAILURES [] ERRORS [] SELECTOR NOTES []`; 14 species tools in 5 groups, 14-node/35-link food web, 9 timeline filters, all 8 disasters, save/load slot, trails, pinned inspector, desktop + 390×844 mobile |
| `npm run verify:responsive` | tablet/small phone/landscape/wide layouts pass, no errors |

The expansion browser check also captures screenshots into `screenshots/` (initial, tools, placed, inspect, food web, timeline, saves, trails, all eight disasters, mobile variants).

### Measured performance (software-rendered headless Chromium)

- Desktop 1440 × 900: roughly 25–35 fps at fit zoom, 15–30 fps at 8× with a dense late-game island; the first second after loading includes one-time atlas/JIT warm-up.
- Mobile 390 × 844 at DPR 2: roughly 35–46 fps.
- Load to interactive: roughly 0.5–1.2 s depending on browser cache and cold start.
- The sprite atlas is pre-baked at load (≈52 MB of canvas backing store across 504 frames). Frame-rate measurements on this shared, software-rasterized machine varied between runs; GPU-accelerated browsers will generally be faster. Fire is the heaviest effect (per-cell gradients).
- Backdrop blur was removed from the glass panels because re-blurring the animated canvas cut software-rendered frame rate by more than half; the translucent glass look is retained.

### Known limitations

- Firefox and Safari were not available for browser automation in this environment; all browser verification is Chromium. Mobile is emulated (390 × 844 DPR 2), not a physical device.
- The 52 MB baked atlas can cause a brief first-frame stall on slow devices; it is the main memory cost of the visual expansion.
- Animals are drawn above plant sprites, so an animal can appear in front of a tree canopy it is standing behind. Fixing this needs merged y-sorting of every plant each frame and was left out deliberately.
- Save records are roughly 230 KB each; eight records (autosave, backup, three manual slots, their backups) stay well inside a 5 MB `localStorage` budget but may fail on heavily restricted storage.
- No automatic disasters, genetics, advanced reproduction, insects, or aquatic ecosystems were added. The crocodile uses fresh water as a habitat within the selected species list; there is no separate aquatic biome system.
- Species can go locally extinct through fire, disease, or cascade effects. Nothing reintroduces them automatically; the player can place them again.
- The tiger is the only big cat because the owner chose Tiger only.
- Simulation remains deterministic for equal fixed-step spans, but restoring a save resumes from the stored RNG state rather than replaying history.

## License

The source code is released under the [MIT License](LICENSE).

No external art or runtime assets are used; all visuals are generated in code with Canvas 2D, CSS, and inline SVG. There is no hosted demo yet: clone the repository and run it locally (see [Play](#play)).
