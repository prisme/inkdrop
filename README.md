# INKDROP — démo audio-réactive Blood → WebGPU (v2)

**v2 remplace la librairie de 7 scènes par une seule pièce**, *Inkdrop* : une goutte d'encre pourpre
tramée en points sur papier noir, dans l'esthétique **rouge / blanc / noir de Blood** (blood-lang.org,
finale *Requiem*, drum machine `beat.wasm`). Les 7 scènes v1 sont archivées dans `archive/shaders/`
(+ historique git) — elles ne sont plus compilées ni servies.

![Inkdrop, mode drop](docs/shot-desktop.png)

| mode | ce que c'est | capture |
| --- | --- | --- |
| `drop` | la goutte + un front d'onde par beat qui se casse en stipple | `docs/shot-desktop.png` |
| `storm` | le champ de globules tramés (beat machine) qui tourne autour d'elle | `docs/shot-storm.png` |
| `fracture` | fissures log-polaires qui courent avec le beat autour de la goutte | `docs/shot-fracture.png` |

![iPhone](docs/shot-iphone.png)

## L'esthétique Blood — rouge / blanc / noir

Relevé dans `anomalyco/blood` (dossier `site/`) : tokens `site/builder/styles.css`, constantes et
helpers du shader du finale `site/requiem/req_gpu_shaders.blood`, carte OG `site/card.png`, still du
drum machine `site/beat-still.png`, capture du hero de blood-lang.org.

| rôle | hex | token / shader |
| --- | --- | --- |
| fond page | `#0b0909` (`#0a0a0a` dans le shader) | `--bg` / `BG` |
| panneau | `#131010` · ligne `#2b2424` | `--surface` / `--line` |
| vin sombre | `#1e0308` | `WINE_D` |
| vin | `#3d0610` | `WINE` |
| **rouge sang** | `#e01e32` (`#dc1f3a` dans le shader) | `--accent` / `RED` |
| ember | `#ff4254` (`#f75c40` en shader) | `--ember` / `EMBER` |
| os (blanc papier) | `#f3efe6` (`#f4ede4`) | `--ink` / `BONE` |
| texte secondaire | `#9c938d` | `--muted` |

Jamais de blanc pur, jamais de dégradé lisse : le rouge est l'accent (onglet actif, liens, chips
noir-sur-rouge, barres hachurées), le blanc est chaud, le noir est chaud. Typo : condensé extra-gras
pour le wordmark (`Anton` → Impact en fallback d'`OpenMono UC`), mono minuscules pour le corps
(`OpenMono Kinky` → `ui-monospace`/SF Mono), labels majuscules espacés.

**La recette shader** (portée dans notre sous-ensemble WGSL) :

```
ink(cov, th)  = step(th, cov)                      // encre ou pas : point dur, pas de glow lisse
lay(a, col, k) = mix(a, col, clamp(k, 0., 1.))     // empile une encre
by = bayer8(grid) · ig = ign(center + 0.37)        // trame ordonnée + interleaved gradient noise
```

- **cellule d'impression de 2 px CSS** (`cell = 2 · frame.dpr`) : chaque pixel est un point de la
  trame → `grid = floor(px / cell)`, la scène est évaluée au centre de la cellule.
- **calques** : `wine → red → bone` (+ `wineD`, `ember`) posés par `ink(couverture, seuil)` dans cet
  ordre ; le corps de la goutte est une encre dure dans sa couleur de chaleur.
- **la goutte** = `sd_drop` (bulbe + pointe, tangentes — même construction que `sdDrop` du finale),
  gonfle avec `bass` + pulsation (`throb = 1 + 0.22·pulse·lock + 0.10·bass`).
- **halo / corona** = `exp(-sd/…)` tramé, **jamais sur la silhouette** ; s'épaissit au beat.
- **front d'onde** (1 par beat) : `rs = 0.085 + 0.50·phase`, anneau razor `1 - smoothstep(0.0015,
  0.0075, |sd - rs|)`, crête os → **se casse en stipple** quand `fade = 1 - phase` décroît.
- **motes** = hash de cellule (0,3 %) en bande annulaire, couleur ember, densité ∝ `treble`.
- **storm** : grille de sphères 7×7 (boucle 3×3), chaque colonne écoute sa bande (bass à gauche,
  treble à droite), shading `lit = dot(n, L)`, corps rouge en trame, cap os `lit⁹` ; le champ tourne
  d'une case par mesure (`bar`).
- **fracture** : espace log-polaire (`u = angle/2π·24`, `v = log(r)·4.2`), fissures hairline aux
  parois de cellule avec 20 % de cases vides, `lead = 0.20 + 0.55·phase·(…)` → elles courent avec
  le beat, pointe blanc-chaud, cassées en stipple.
- **papier** : `grain(px, 0.035)` + vignette `1 - 0.45·smoothstep(0.30, 0.85, |p|)` ; sortie sRGB
  directe (pas de tonemap : les encres restent exactes : `#dc1f3a`, `#f4ede4`, `#0a0a0a`).
- `bar` : la goutte reste droite (léger balancement ±5,7°) ; c'est la plaque autour qui tourne
  (trame de l'onde, champ storm, fissures, étincelles).

## Contrat d'uniform (112 o, inchangé)

`level, bass, mid, treble, beat, flux, centroid, tempo, phase, bar` (10 f32) puis `gain`, `mode`
(u32 : 0 drop · 1 storm · 2 fracture), `warp`, et 3 couleurs `hot` `#dc1f3a`, `cold` `#f4ede4`,
`abyss` `#0a0a0a`. Même hôte WebGPU qu'en v1 : `?scene=inkdrop` reste un deep link valide. Les
presets de morceaux choisissent le mode : **Dustempo → drop**, **Thomas Muller remix → storm**,
**ATUM remix → fracture**.

## Pipeline

```
micro / fichier / preset m4a ─► AudioContext ─┬─► bus ─► master (volume) ─► sortie               (son)
                                              │      └─► AudioWorklet tap ─► ar.gen → dsp.wasm    (7 features)
                                              └─► realtime-bpm-analyzer (worklet) → PLL tempo/phase/bar
dsp.wasm (Blood, spectre) ──ar_frame──► 10 monitors + params ──► uniform 112 o ──► WGSL (inkdrop) ─► WebGPU
```

DSP inchangé depuis v1 (`src/dsp/analyzer.blood` : FFT Hann 2048, anneau 4096, hop 1024, 3 bandes
30–220 / 220–1800 / 1,8–9 kHz, plancher −60 dB, onset cooldown 130 ms, 7 features) ; `tempo/phase/bar`
viennent du PLL `web/tempo.js` alimenté par `realtime-bpm-analyzer` 6.3.1 vendoré. Hôte : `web/index.html`
(HUD Blood : wordmark goutte + `BLOOD`, chips, onglets soulignés rouge, barres hachurées, scrims),
`web/app.js`, `web/tap-worklet.js`, `web/tempo.js`. `#diag` affiche `audio running · 48000 Hz ·
worklet N blocs` ; `window.__ar` expose `snapshot()`, `playSong(id)`, `features`, `pump(n)`, etc.

## Démarrer

```sh
./build.sh                       # blood check + test, gen web/shaders/*, dsp.wasm, smoke wasm, PNG, vgpu
python3 -m http.server 8791 --directory web
# ouvrir http://127.0.0.1:8791/ dans Chrome/Edge 113+ ou Safari 26+ (WebGPU)
```

Cliquer la plaque rouge **« Lancer la démo »** au centre du canvas (= source Démo : kick 4-on-floor,
hats, basse saw, pad ; 1er clic = AudioContext + geste) — la plaque revient au Stop — ou un onglet
(Démo · Micro · Fichier · Son coupe la sortie), un morceau preset, ou glisser un fichier.

![Bouton play au boot](docs/shot-play.png)

Le panneau de droite se termine par un bloc `<details>` **About** (fermé par défaut, marqueur `+` rouge
qui devient `−`) : un paragraphe de description de la pièce (DSP Blood → wasm, tempo tracker, shader
WGSL, 3 modes, palette Blood, trame bayer8/ign) — `docs/shot-about.png`.

**Focus** : quand l'onglet ou la fenêtre perd le focus (`window blur`, `visibilitychange` caché), la
scène s'arrête — `pauseScene()` annule le tick en attente (plus de rAF, plus de travail GPU) ; l'audio
continue de jouer et le wasm continue de recevoir les blocs du worklet ; au retour (`focus`, onglet
visible) `resumeScene()` relance la boucle (dt recalé). Un onglet ouvert en arrière-plan démarre en
pause ; `__ar.scenePaused` expose l'état et `__ar.pump(n)` force le rendu même en pause. Vérifié :
blur → frames figées (55→55 sur 1,2 s), worklet 188→251 blocs, `audio running` ; focus → frames
repartent ; onglet caché simulé → pause puis reprise.

Outils : `blood run ar.gen.main` (WGSL + rendus CPU 3 états),
`node tools/vgpu_render.mjs [--write]` (GPU Dawn vs référence CPU), `node tools/vgpu_modes_sheet.mjs`
(planche 3 modes), `node tools/vgpu_frame.mjs inkdrop 1 0.8 out.png` (une frame à une phase donnée),
`npm run songs` (presets m4a 45 s AAC 112 kbps), `npm run deploy`.

## iPhone / iOS (Safari 26+, WebGPU)

Deux mises en page : ≥ 760 px = HUD en calques sur le canvas ; < 760 px = canvas 16:10 en haut, les
panneaux coulent, la page défile (émulation 390×844 : `scrollWidth 390`, canvas 780×488 px à DPR 3,
0 débordement).

- **viewport** : `viewport-fit=cover` + `env(safe-area-inset-*)`, `100dvh`,
  `apple-mobile-web-app-capable`, `theme-color #0b0909`, icône 180 px (goutte tramée),
  `touch-action: manipulation`, boutons ≥ 40 px, pouces de slider 20×22 px.
- **audio iOS** : `navigator.audioSession.type = 'playback'` (le commutateur silencieux ne coupe
  plus le son), `AudioContext.resume()` **synchroniquement dans le geste** avant tout `await` +
  buffer silencieux d'1 échantillon joué dans le geste (unlock classique), reprise auto sur
  `visibilitychange` / `pointerdown`, bandeau « Son en pause — touchez l'écran pour reprendre ».
- **chemin audio découplé du worklet** (correctif « pas de son sur iOS ») :
  `sources → bus → master (volume) → destination` (audible) et
  `bus → tap (AudioWorkletNode) → gain 0 → destination` (analyse seule : wasm + tempo). Worklet
  **optionnel** (échec de `addModule`/node → son OK, features 0, `status.workletError`), options du
  node avec fallback, blocs postés en *structured clone* sans liste de transfert, `inputs` vides
  tolérés. L'init est mémoïsée et **n'attend jamais `resume()`** (WebKit peut laisser la promesse
  pendante = suspect n°1 du silence). `?worklet=0` simule un worklet cassé : vérifié, le bus sort
  0.227 RMS, features à 0 ; worklet débranché en lecture : blocks figés, bus 0.15 RMS.
- **diagnostic visible sur téléphone** : `#diag` — `audio running · 48000 Hz · worklet N blocs`
  (ou `audio suspended · … · touchez l'écran`, `worklet KO (…)`).
- **GPU** : dpr plafonné à 2, largeur 1600 px, qualité adaptative (fps < 27 → ×0.875, remonte à
  > 52), reprise sur `device.lost`.
- **Testé** : émulation iPhone 390×844 DPR 3 tactile UA Safari iOS (navigateur local Metal) — boot,
  plaque play centrée dans le canvas (163×40 à (113,102)), tap → `demo`, `audio running`, 141 blocs,
  46,8 fps ; tap Thomas Muller remix → `song:muller` / `storm`, `audio running`, 412 blocs, `bpm 120`
  (`docs/shot-iphone-play.png`, `shot-iphone.png`). **Pas testé sur un iPhone physique** (Xcode 27.1
  sans runtime Simulator ici) : à confirmer sur l'appareil.

## En ligne — Cloudflare Workers (static assets)

**https://audio-reactive-webgpu.jeremy-saintprix.workers.dev**

`wrangler.jsonc` : worker sans script, `assets.directory = "./web"` ; `web/_headers` : `no-cache`
pour HTML/JS/shaders json, 1 h pour `dsp.wasm`, 24 h pour `songs/*` et `vendor/*`. Déploiement :
`npm run deploy` (= `npx wrangler deploy`, wrangler 4.177 en devDependency, OAuth local). Vérifier :
`curl -sI …/dsp.wasm` → `application/wasm` ; `curl -s …/songs/index.json`. Piège déjà vu : un asset
fraîchement publié peut rester quelques minutes en 404/ancien (`error code: 1042`) → relancer
`npx wrangler deploy` (il ne ré-uploade que les changements).

## Blood 0.0.24 — ce qu'il faut savoir (rappel v1)

Sous-ensemble WGSL maison : pas de matrices/structs/tableaux utilisateurs, boucles `for` autorisées
dans un budget partagé de 256 itérations/fragment, `select()` plutôt que `if` dans les expressions,
pas de `mod()` → `%` ; prélude : `hash11/12/22/33`, `rot2`, `noise`/`fbm`/`voronoi`, `ign`,
`bayer4`, `bayer8`, `grain(px, amount)`. Blood : pas de `let mut`, `mut` au site d'appel, pas
d'imports, `@export` + `ffi: Ffi { symbols }`, fetch `{cache:'no-store'}` ; `blood test` sur les
rendus CPU peut dépasser 30 s → `BLOOD_TEST_TIMEOUT_MS=120000` (déjà dans `build.sh`). Lint : 0
finding.

## Arborescence (v2)

```
src/shaders/inkdrop.blood     la pièce : INKDROP_WGSL (@shader, 16 params, 3 modes)
src/shaders/catalog.blood     count() = 1, id_at(0) = "inkdrop", source() = INKDROP_WGSL
src/dsp/, src/tools/          DSP + tests (inchangés v1)
archive/shaders/              les 7 scènes v1 (plus compilées) + archive/tracks-v1.md, preview-tracks/
web/                          index.html (HUD Blood), app.js, tempo.js, tap-worklet.js, vendor/
web/shaders/inkdrop.{json,wgsl}, web/shaders/index.json    (* générés par ar.gen.main)
web/songs/{dustempo,muller,atum}.m4a + index.json (scene inkdrop, modes 0/1/2)
preview/contact-sheet.png     planche 3 états (silence | drop | rich)
preview/modes-sheet.png       planche 3 modes (drop | storm | fracture)
docs/shot-{desktop,storm,fracture,iphone}.png
tools/                        vgpu (dont vgpu_frame.mjs), analyze_track.mjs, make_song_presets.py…
```

## Versionnage (git)

Un commit par étape (`type: résumé`), arbre vert avant chaque commit (`./build.sh`). v1 : 7 scènes
(commits `d7c96ac` → `349d974` + correctif audio iOS), notes Obsidian « Audio Reactor WebGPU en
Blood » et « Esthétique Blood — rouge blanc noir ». **v2 : cette pièce.**

## Références

- https://blood-lang.org — site officiel (esthétique, finale Requiem, beat machine)
- `anomalyco/blood` → `site/builder/styles.css`, `site/requiem/req_gpu_shaders.blood`, `site/card.png`,
  `site/beat-still.png`, `pkg/shader/library.blood` (prélude WGSL : `bayer8`, `ign`, `grain`)
- `@blood_lang`, `@kitlangton` sur X (démos Blood)
- vgpu (Vercel Labs) pour la validation GPU headless (Dawn/Metal)
- realtime-bpm-analyzer 6.3.1 (Apache-2.0) — licence dans `web/vendor/realtime-bpm-analyzer.LICENSE.md`
