# Démo audio-réactive WebGPU — 7 scènes, DSP en Blood

Une **librairie de 7 scènes WGSL audio-réactives** rendues en WebGPU, pilotées chaque frame par un
**analyseur spectral compilé depuis Blood en WebAssembly** et un **tempo tracker léger** (BPM, phase
de beat, phase de mesure). Les scènes sont des classiques de la demoscene — copper bars Amiga,
tunnel 90s, rotozoomer, métaballes — écrits dans le sous-ensemble WGSL que `pkg/shader` sait aussi
rendre sur CPU, donc testables sans GPU.

![Les 7 scènes : 3 états (silence, drop, mode 1) par scène](preview/contact-sheet.png)

*Planche contact (référence CPU, 360×224) : `copper_bars`, `geomagnetic`, `magnetosphere`, `metaballs`,
`reactor`, `rotozoom`, `tunnel` — colonnes silence · drop · mode 1.*

![Les 21 modes : 3 modes par scène, état drop](preview/modes-sheet.png)

*Les 21 modes sur une planche (`preview/modes-sheet.png`, rendu GPU vgpu) : lignes = `reactor`
(rings · strands · vortex), `copper_bars` (kefrens · raster · spectrum), `tunnel` (checker ·
neon · plasma), `rotozoom` (checker · plasma · rings), `metaballs` (chrome · lava · contour),
`geomagnetic` (field · aurora · storm), `magnetosphere` (swarm · filaments · bloom).*

| scène | capture live (navigateur, démo) |
| --- | --- |
| reactor | ![reactor](docs/shot-reactor.png) |
| copper_bars | ![copper_bars](docs/shot-copper_bars.png) |
| tunnel | ![tunnel](docs/shot-tunnel.png) |
| rotozoom | ![rotozoom](docs/shot-rotozoom.png) |
| metaballs | ![metaballs](docs/shot-metaballs.png) |
| geomagnetic | ![geomagnetic](docs/shot-geomagnetic.png) |
| magnetosphere | ![magnetosphere](docs/shot-magnetosphere.png) |
| iPhone (émulation 390×844) | ![iphone](docs/shot-iphone.png) |

## La librairie — 7 scènes, un seul contrat

`src/shaders/catalog.blood` ordonne la galerie ; chaque scène est un fichier Blood avec son WGSL
en chaîne brute et ses annotations de contrôles. Toutes partagent le **même `Params` de 112 o** :
10 moniteurs audio, puis `gain`, `mode` (3 options), `warp`, `hot`, `cold`, `abyss`.

| id | scène | modes | référence demoscene | ce qui réagit à quoi |
| --- | --- | --- | --- | --- |
| `reactor` | Audio Reactor | rings · strands · vortex | réacteur/plasma des démos 90s | bass gonfle l'orbe, mid pousse les anneaux, treble fait claquer les éclats, beat allume, tempo/phase/bar → anneau de choc, pulse du cœur, drive, teinte par mesure |
| `copper_bars` | Copper Bars | kefrens · raster · spectrum | **copper list Amiga** (OCS, 1986+) et **barres de Kefrens** (démos Amiga, cf. Kefrens — *Desert Dream*, 1993) | mid règle la hauteur du ruban, bass son amplitude, beat le saut ; `spectrum` = 16 barres à lobes bass/mid/treble + reflet ; `raster` = barres horizontales dérivantes |
| `tunnel` | Tunnel | checker · neon · plasma | tunnel pseudo-3D des démos PC 1990–93 | twist corkscrew ∝ bass, vitesse ∝ mid + drive, treble allume la grille, phase → saut de profondeur + anneau de choc |
| `rotozoom` | Rotozoom | checker · plasma · rings | **Second Reality** (Future Crew, Assembly 1993) et son rotozoomer | bass → vitesse de rotation + zoom, beat → punch de zoom, treble → arêtes des cases, bar → quart de tour |
| `metaballs` | Metaballs | chrome · lava · contour | métaballes 2D des démos 90s | 5 balles en orbite : bass/mid/treble gonflent leurs rayons, beat pulse, bar → phase d'orbite, phase → cœur |
| `magnetosphere` | Magnetosphere | swarm · filaments · bloom | **Robert Hodgin — Magnetosphere** (2004–2008, visualiseur iTunes par défaut en 2007) : particules chargées, forces attractives/répulsives, FFT par particule, glow additif | 5 charges (3 attractrices, 2 répulsives) déforment un réseau de particules ; chaque particule écoute sa propre bande (bass à gauche → treble à droite) ; bass → force des attracteurs, treble → répulseurs, mid → la paire du milieu, beat → flash des noyaux, phase → pulse des charges, bar → rotation du dispositif |
| `geomagnetic` | Geomagnetic | field · aurora · storm | **magnétosphère terrestre** (imagerie NASA/ESA) : lignes de champ dipôle `L = r/sin²θ`, vent solaire, arc de choc, oval auroral, ceintures de Van Allen, reconnexion | bass → gonfle ceintures et oval + comprime l'arc de choc, mid → vitesse du vent et du flux le long des lignes, treble → rayons de l'aurore, phase → le point de reconnexion migre dans la queue, bar → tourne l'oval / re-phase les lignes |

Chaque scène ajoute sa signature culinaire : scanlines + vignette + grain, palettes cuivre
(`#ff7a1f` / `#ffe6b0`), néon rose/cyan, rouge/bleu Second Reality, chrome cyan/rose, pour
`geomagnetic` un bleu nuit `#03050f`, cyan `#3fd8ff` et magenta `#ff2d95` (aurore verte en dur
dans le mode `aurora`), et pour `magnetosphere` (Hodgin) vert menthe `#4dffc3` + orange additif
`#ff7a3a` sur `#04060c`.

## Pipeline

```
AudioWorklet (1024 f32, 21 ms)              Blood → wasm32 (web/dsp.wasm, 30 Ko, 0 import)
        │                                         ar_push(ptr, len) → ring 4096
        ▼                                         ar_frame(dt, out) → Hann 2048 + FFT radix-2
  AudioContext ──► tap ─┬─► [wasm: Analyzer] ─► 7 f32 : level bass mid treble beat flux centroid
                        │                                  │
                        └─► realtime-bpm-analyzer          │   web/tempo.js (PLL) : readings.bpmExact
                              (worklet, readings + kicks) ─┴─► + kicks → tempo, phase, bar (3 f32)
                                                                     │
web/shaders/<id>.json (généré par pkg/shader)                         ▼
  layout {key,type,offset} + defaults + WGSL   Params uniform 112 o : 10 features aux offsets 0..36,
        │                                      puis gain, mode(u32), warp, hot, cold, abyss (UI)
        ▼                                              │
  WebGPU : binding 0 Frame (32 o) + binding 1 Params (112 o) → triangle plein écran (shader_vs/shader_fs)
```

- **DSP** : `src/dsp/analyzer.blood` — zéro allocation après `new`, zéro FFI, FFT radix-2 et fenêtre
  de Hann du paquet `audio` de Blood ; bandes 30–220 Hz / 220–1800 Hz / 1,8–9 kHz mappées en dB
  (plancher −60 dB), lissage attaque/relâche, flux spectral, centroïde, détecteur d'onset sur le
  flux basse (beat avec cooldown 130 ms).
- **Bridge wasm** : `src/dsp/bridge.blood` — `ar_new(sr) -> handle`, `ar_push(handle, ptr, len)`,
  `ar_frame(handle, dt, ptr, len)`, `ar_reset`, `ar_free`. État dans un box `std.hot` ; pointeurs
  via `blood_alloc`. Aucun import : le module s'instancie avec `WebAssembly.instantiate(bytes, {})`.
- **Shaders** : `src/shaders/*.blood` — WGSL conforme au contrat du paquet `shader`
  (`struct Params` annoté = schéma de contrôles, `shade(uv, px)`), corps dans le sous-ensemble
  interprétable CPU (aucune boucle de programme, aucun tableau ; `fbm` du prélude seulement pour
  le plasma de rotozoom) → mêmes images en référence CPU headless.
- **Générateur** : `src/tools/gen.blood` (`blood run ar.gen.main`) boucle sur le catalogue, valide
  chaque WGSL, écrit `web/shaders/<id>.json`, `<id>.wgsl`, le manifeste `index.json` (id, nom,
  à-propos, libellés des modes, taille) et 3 rendus CPU par scène (`preview/cpu/<id>-{silence,drop,rich}.ppm`).
  Un WGSL rejeté n'arrête pas les autres : le générateur sort en code 1 à la fin.
- **Tempo / phase** : `web/tempo.js` (`TempoTracker`, PLL partagé navigateur/Node) + bibliothèque
  **realtime-bpm-analyzer 6.3.1** (Apache-2.0, zéro dépendance, vendorée dans `web/vendor/`).
  Elle écoute le même tap mono et émet `reading` (`bpm`, `bpmExact`, `confidence`) et `kick`
  (marqueurs de beat horodatés sur l'horloge AudioContext) ; le PLL avance `phase` au tempo et la
  recale sur chaque kick (repli : feature `beat` du wasm si pas de kick). Sorties : `tempo` =
  `(bpm − 60)/120` borné 0..1 (0 = pas de tempo), `phase` 0..1 (0 sur le beat), `bar` 0..1 (4/4).
- **Hôte web (galerie)** : `web/index.html`, `web/app.js`, `web/tap-worklet.js` — sélecteur de
  **scène** (5 boutons) à côté des sources Démo (synthé Web Audio : kick 4-on-floor, hats, basse
  saw, pad), Micro, Fichier (`decodeAudioData` + boucle `AudioBufferSourceNode`), mute.
  Changer de scène recharge `shaders/<id>.json`, reconstruit pipeline + buffer d'uniform + bind
  group **sans couper l'audio** (le wasm et le tracker continuent), relabellise les modes
  (`kefrens/raster/spectrum`…), affiche l'à-propos et le layout réel. `?scene=tunnel` à l'URL.
  `window.__ar` expose l'état (`snapshot()`, `setParam()`, `selectScene()`, `scenes()`, `pump()`,
  `startFile()`), dont `scene`, `bpm`, `bpmExact`, `bpmConfidence`, `bpmState`, `libraryKicks`.

## Démarrer

Prérequis : Blood **0.0.24** (`curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh`,
puis `export PATH="$HOME/.blood/bin:$PATH"`), `wasm-ld` (`brew install lld`), Node (smoke test),
Xcode CLT.

```sh
./build.sh                      # check + 13 tests + 7 scènes générées + wasm + smoke Node + parité vgpu 21/21
python3 -m http.server 8791 --directory web
# ouvrir http://127.0.0.1:8791/ dans Chrome/Edge 113+ ou Safari 26+ (WebGPU)
# cliquer « Démo » (1er clic = démarrage de l'AudioContext ; « Son » coupe la sortie), puis une scène
```

`./build.sh` enchaîne :

| étape | commande | résultat |
| --- | --- | --- |
| vérif + tests | `blood check`, `blood test` | **13 tests** : 10 analyseur (isolation des bandes, gate, beat, flux, reset) + 3 contrat librairie (chaque scène charge, 16 params/112 o, 3 modes distincts, réagit à tempo/phase/bar, déterministe) |
| artefacts scènes | `blood run ar.gen.main` | `web/shaders/*.json` + `*.wgsl` + `index.json` (7 scènes, 0 rejetées), `preview/cpu/*.ppm` (21) |
| module wasm | `blood build ar.bridge.ar_root --target wasm32-unknown-unknown --emit cdylib -o web/dsp.wasm` | 30 Ko, zéro import |
| smoke test Node | `node tools/wasm_smoke.mjs` | 8 vérifications sur le même ABI que le navigateur |
| previews | `python3 tools/ppm2png.py preview/cpu` | PNG + `preview/contact-sheet.png` (3×7) |
| **GPU headless (vgpu)** | `node tools/vgpu_render.mjs` | Dawn rend les 21 états et compare à la référence CPU : 21/21, écart moyen ≤ 0.005/255 |
| diagnostic | `blood run ar.probe.main` | table des features pour sinus 60 Hz → 5 kHz, burst, silence |

Autres outils : `tools/make_test_wav.py` (boucle 120 BPM 4 s en `samples/beat-loop.wav`, sans
ffmpeg), `tools/png_probe.py` (sonde de pixels PNG, stdlib), `tools/analyze_track.mjs` (analyse de
morceaux, voir plus bas).

## Presets de morceaux (songs)

Trois extraits de 45 s du matériel Dustempo sont embarqués dans `web/songs/` (AAC 44,1 kHz, ~625 Ko
pièce), générés par `npm run songs` (`tools/make_song_presets.py` : coupe 45 s, fondus 0,35 s,
`afconvert -f m4af -d aac -b 112000`) :

| preset | extrait | BPM | scène · mode chargés | fichier |
| --- | --- | ---: | --- | --- |
| ♪ Dustempo | 108→153 s de *Cycle of Sound — Dustempo* | 120 | `tunnel` · checker | `songs/dustempo.m4a` |
| ♪ ALYOTIS remix | 60→105 s du remix ALYOTIS | 120 | `rotozoom` · checker | `songs/alyotis.m4a` |
| ♪ ATUM remix | 60→105 s du remix ATUM | 120 | `copper_bars` · spectrum | `songs/atum.m4a` |

`web/songs/index.json` porte le manifeste (`id, label, title, bpm, scene, mode, secs, file`). Un tap
sur un preset = un seul geste : `ensureAudio()` (débloque l'AudioContext), chargement de la
scène/mode associés (le mapping de `docs/tracks.md`), `fetch` + `decodeAudioData` + boucle
`AudioBufferSourceNode` branchée sur le même tap que les autres sources — le wasm Blood et le tempo
tracker voient le morceau exactement comme un fichier importé. `__ar.playSong('dustempo')` pour
l'automatisation. Vérifié (desktop et iPhone émulé) : tap → `song:dustempo`, scène `tunnel`,
`bpm 120` (exact 119.9) en ~3 s, 47–60 fps.

## iPhone / iOS (Safari 26+, WebGPU)

Deux mises en page : ≥ 760 px = HUD en calques sur le canvas (desktop) ; < 760 px = canvas 16:10 en
haut, puis les panneaux qui coulent et la page qui défile (émulation 390×844 : `scrollWidth 390`,
aucun débordement horizontal, canvas 780×488 px pour un DPR 3).

- **viewport** : `viewport-fit=cover` + `env(safe-area-inset-*)` (encoche, barre home), `100dvh`,
  `apple-mobile-web-app-capable` (plein écran depuis l'écran d'accueil), `theme-color`, icône
  180 px (`web/icon-180.png`), `touch-action: manipulation`, pas de surbrillance de tap, boutons
  40–44 px, sliders à pouce 22 px, `#about` sur 2 lignes max.
- **audio iOS** : `navigator.audioSession.type = 'playback'` (le commutateur silencieux ne coupe
  plus le son), `AudioContext.resume()` appelé **synchroniquement dans le geste** avant tout
  `await` (Safari suspend un contexte créé hors geste), + buffer silencieux d'1 échantillon joué
  dans le geste (déverrouillage classique iOS), reprise auto au `visibilitychange` et au
  `pointerdown` suivant (verrouillage / arrière-plan → état `interrupted`), bandeau « Son en pause —
  touchez l'écran pour reprendre ».
- **chemin audio découplé du worklet** (correctif « pas de son sur iOS », 27-12) : le son ne passe
  plus *à travers* l'AudioWorklet. Le graphe est
  `sources → bus → master (volume) → destination` (chemin audible) et
  `bus → tap (AudioWorkletNode) → gain 0 → destination` (chemin d'analyse seulement, qui alimente
  le wasm et le tempo tracker). Un worklet qui décroche ou des options `AudioWorkletNode` refusées
  par Safari ne peuvent donc plus rendre le site muet ; le worklet est **optionnel** (si
  `addModule` échoue : son OK, features/tempo à 0, `status.workletError` renseigné). Le worklet
  poste ses blocs en *structured clone* (sans liste de transfert, que Safari digère mal) et tolère
  un input vide. L'init est mémoïsée et **n'attend jamais indéfiniment le `resume()`** (WebKit peut
  laisser la promesse en attente) — c'était le suspect n°1 de silence total. `?worklet=0` simule un
  worklet cassé : vérifié, le bus sort 0.227 RMS, features à 0. Vérifié aussi worklet débranché en
  cours de lecture (blocks figés, bus toujours à 0.15 RMS).
- **diagnostic visible sur téléphone** : ligne `#diag` sous les contrôles — `audio running ·
  48000 Hz · worklet 211 blocs` (ou `audio suspended · … · touchez l'écran`, ou `worklet KO (…)`).
  `__ar.snapshot()` expose `audioState`, `audioSampleRate`, `workletBlocks`.
- **GPU** : dpr plafonné à 2 (iPhone = 3) et largeur à 1600 px ; **qualité adaptative** (fps < 27
  → dpr ×0,875 ; remonte si fps > 52 ; `status.quality`) ; **reprise après perte de device**
  (`device.lost` → nouvel adapter/device, canvas reconfiguré, scène rechargée, `status.gpuRevives`).
- **WebGPU** : Safari 26 / iOS 26 requis ; message explicite sinon (Chrome/Edge 113+, Firefox 141+).
- **Testé** : émulation iPhone dans un vrai navigateur (viewport 390×844, DPR 3, tactile, UA
  Safari iOS, Metal) : boot 7 scènes, tap sur un preset → musique + scène + `bpm 120`, ~47 fps,
  zéro erreur (`docs/shot-iphone.png`). **Pas testé sur un iPhone physique** ni dans le simulateur
  iOS (Xcode 27.1 sans runtime Simulator installé ici) : à confirmer sur l'appareil.

## En ligne — Cloudflare Workers (static assets)

**https://audio-reactive-webgpu.jeremy-saintprix.workers.dev**

`wrangler.jsonc` : worker sans script, `assets.directory = "./web"` (28 fichiers, ~3 Mo) ;
`web/_headers` : `no-cache` pour HTML, JS et `shaders/*.json`, 1 h pour `dsp.wasm`, 24 h pour
`songs/*` et `vendor/*`. Déployé depuis ce dépôt avec wrangler 4.177 (devDependency) :

```sh
npm run deploy          # = npx wrangler deploy   (compte Cloudflare…, Workers static assets)
npx wrangler whoami     # vérifier la session OAuth
curl -sI https://audio-reactive-webgpu.jeremy-saintprix.workers.dev/dsp.wasm   # application/wasm
```

Vérifié sur l'URL publique (navigateur local, Metal) : 7 scènes, 3 presets, tap → musique + scène +
`bpm 120` en ~3 s, 47 fps, zéro erreur ; `/dsp.wasm` servi en `application/wasm`, `/songs/*.m4a` en
`audio/mp4` + `Cache-Control: public, max-age=86400`, `/shaders/*.json` en `no-cache`. Piège : au
tout premier déploiement `/shaders/index.json` a répondu 404 (`error code: 1042`) quelques minutes
avant de passer 200 — relancer `npx wrangler deploy` (il ne ré-uploade que les changements) si un
asset fraîchement publié manque.

## Contrat entre les trois mondes

Les **10 premiers champs** de `Params` sont les features audio : 7 écrites par le wasm Blood
(`ar.dsp.FEATURES`), puis 3 écrites par le host (`ar.dsp.TRACK_FEATURES` : tempo, phase, bar).

| feature | offset | feature | offset |
| --- | --- | --- | --- |
| level | 0 | beat | 16 |
| bass | 4 | flux | 20 |
| mid | 8 | centroid | 24 |
| treble | 12 | tempo | 28 |
| | | phase | 32 |
| | | bar | 36 |

…puis `gain` 40, `mode` (u32) 44, `warp` 48, `hot` 64, `cold` 80, `abyss` 96 → **112 octets**.
`src/tools/contract_tests.blood` boucle sur `ar.shaders.count()` et échoue si **une** scène
s'écarte de ce contrat (ordre, types, offsets, 3 options de mode) ; `ar.gen.main` refuse un WGSL
hors sous-ensemble CPU ou avec une annotation invalide.

## Tempo / phase (léger) — realtime-bpm-analyzer + PLL

- **Entrées** : `realtime-bpm-analyzer` 6.3.1 (Apache-2.0, 0 dépendance, ~135 Ko ESM + 64 Ko de
  worklet, vendorés) branché sur la sortie du tap (`tap → analyzer.input`, avant le gain master :
  muet ne l'aveugle pas). `reading` toutes les ~0,5 s : `bpm` entier, `bpmExact` (grille de phase),
  `confidence` ; `kick` : beat basse détecté dans le worklet avec `contextTime` + `strength`.
- **PLL** (`web/tempo.js`) : `phase += dt · bpmExact/60` ; chaque kick tire `phase` vers
  `(audioNow − contextTime) · bpmExact/60` (correction proportionnelle, erreurs > 0,25 de cycle
  ignorées : mauvais mètre half/double). Sans kick de la lib, la feature `beat` du wasm sert de
  marqueur. `bar = (beats + phase) / 4` (4/4). Reset au Stop (`tempo/phase/bar = 0`).
- **Dans les shaders** : `lock = smoothstep(0, 0.06, tempo)` ; `pulse = pow(½ + ½cos(phase·τ), 4)`
  ouvre le cœur sur le beat ; **anneau de choc** (reactor, tunnel) qui s'expand à chaque beat ;
  `drive = 1 + (tempo − 0.5)·0.9·lock` module la vitesse (anneaux, tunnel, rotozoom, orbites) ;
  `bar` tourne la teinte des anneaux, le quart de tour du rotozoom, la phase d'orbite des métaballes.
- **Vérifié** : démo (122 BPM programmé) → `bpm 120–121`, `bpmExact ≈ 121.2`, `confidence 0.71`,
  `bpmState locked`, `libraryKicks true` ; WAV 120 BPM (`samples/beat-loop.wav`) → `bpm 120`,
  `bpmExact 120.02`, `confidence 0.95` ; Stop → `bpm 0`, `tempo/phase/bar = 0` ; 8 morceaux réels
  → voir ci-dessous ; parité vgpu ↔ CPU 21/21.
- **Limites connues** : gamme par défaut 90–180 BPM (hors gamme → demi/double) ; pas de downbeat
  (le 1 de la mesure n'est pas détecté, `bar` est un compteur 4/4 arbitraire) ; `confidence` nulle
  hors gamme mesurée ; le worklet de la lib ajoute ~200 Ko à charger.

## Tests sur morceaux (Dustempo & co, disque Satechi 2T)

`tools/analyze_track.mjs` fait tourner **la même chaîne** (wasm + realtime-bpm-analyzer) sur des
WAV : lecture de tempo, onsets, features moyennes, et `gridR` = concentration des onsets sur la
grille du BPM détecté (1 = tout sur le beat, ~0 = hors grille).

| morceau | bpm | conf | gridR | style | scènes retenues |
| --- | ---: | ---: | ---: | --- | --- |
| `dustempo` (Cycle of Sound) | 120 | 0.91 | 0.10 | techno/house dense | `tunnel`·checker, `reactor`·strands, `copper_bars`·spectrum |
| `alyotis_dustempo` (remix) | 120 | 0.95 | **0.30** | remix 4/4 très net | `rotozoom`·checker |
| `fingertrips` (Caustic Window) | 118 | 0.90 | 0.11 | breakbeat IDM brillant | `metaballs`·chrome |
| `pepe bradock` — homo sandwichus | 124 | 0.91 | 0.18 | house | `copper_bars`·kefrens |
| `sculpture` — Plastic Infinite | 109 | 0.70 | 0.05 | expérimental/bruit | `tunnel`·plasma |
| `kaneel` | 160 | 0.79 | 0.16 | IDM rapide (double-time ?) | `rotozoom`·plasma |
| `mind_against` (mix RA482) | 122 | 0.86 | 0.24 | techno mélodique | `reactor`·rings |

Détail, fenêtres, planches 4×4 (`preview/tracks/*/sheet.png`) et recommandations par style :
**[docs/tracks.md](docs/tracks.md)**. Constat principal : le tempo ne décroche sur aucun des 8
morceaux (0.70–0.95 de confiance) ; la feature `beat` du wasm est bavarde (~2–4 fronts par beat)
donc le flash « beat » scintille sur les morceaux réels — le `pulse` calé sur `phase` reste net.

## Plug vgpu (Vercel Labs) — le GPU hors navigateur

[vgpu](https://vgpu.sh) (0.7.1, MIT, TypeScript) est une API WebGPU unique pour le navigateur et
Node : côté Node elle s'appuie sur **Dawn**, l'implémentation WebGPU de Chrome, et permet de
rendre un shader, lire les pixels et les comparer dans un test — sans navigateur, sans capture
d'écran (et sur Linux, sans GPU grâce à un renderer CPU). C'est exactement le chaînon manquant
entre la référence CPU de `pkg/shader` et le host WebGPU maison.

**Aucun WGSL adaptateur :** vgpu réfléchit `web/shaders/<id>.wgsl` tel quel. Il réutilise le vertex
stage `shader_vs` déclaré dans le module, on choisit `entry: { fragment: 'shader_fs' }`, et les
deux uniforms se remplissent par leur nom : `set({ frame: {...}, params: { level, bass, …, hot } })`.

```sh
npm install                                   # vgpu, @vgpu/wgsl, pngjs (≈ 99 Mo, node_modules ignoré)
npx vgpu doctor                               # verdict JSON : adapter Dawn/Metal healthy
npm run vgpu:check                            # vgpu check sur chaque web/shaders/*.wgsl
npm run vgpu:verify                           # GPU vs référence CPU : 7 scènes × 3 états = 21 frames
npm run vgpu:scenes                           # idem + écrit preview/vgpu/*.png
npm run vgpu:frames                           # WAV → wasm Blood → 240 frames @ 60 fps → PNG
```

- `tools/vgpu_render.mjs` — pour chaque scène du manifeste, rend les 3 états de `ar.gen.main`
  (`silence`, `drop`, `rich` mode 1 ; mêmes frame uniforms que `render_cpu` : dpr 1, pointer
  0.5/0.5, seed 0) sur une cible 360×224 et diffe contre `preview/cpu/<id>-<état>.png` :
  **21/21, mean |Δ| ≤ 0.005/255** : 18 frames à 0.000–0.001 (max 1/255, ou un pixel isolé à 57 et
  65), `geomagnetic` à 0.003–0.005 (quelques pixels de bord de ligne à 81–113, 0.01 % > 8 : dérive
  d'arrondi f32 entre l'interpréteur et le GPU sur les `smoothstep` de lignes). Le build
  échoue si l'écart moyen dépasse 2/255 (`--tol`). `--write` écrit `preview/vgpu/*.png`,
  `--shader <id>` restreint à une scène.
- `tools/vgpu_audio_frames.mjs` — rendu **offline audio-réactif** sans navigateur : lit un WAV
  (PCM 16 bits), pousse le PCM dans `web/dsp.wasm` (même ABI `ar_push`/`ar_frame` que le host,
  60 images/s), puis rend chaque frame avec vgpu (1440 frames en ~2 s). Options : `--shader <id>`
  (défaut `reactor`), `--mode 0|1|2`, `--every N`, `--from <s>`, `--length <s>`, `--out <dir>`
  (défaut `preview/frames`). Imprime la timeline des features, les pics et les moyennes de la
  fenêtre ; y ajoute le tempo : `analyzeChannelData` (realtime-bpm-analyzer/node) lit le WAV →
  `bpm 120 / exact 120.02 / conf 0.95`, `TempoTracker` (le même que le navigateur) produit
  tempo/phase/bar par frame.
- `tools/vgpu_common.mjs` — `buildSet(cfg, feat, opts)` (fabrique le sac `frame` + `params` depuis
  le `runtime_config` de la scène) et `diffRgb`.
- `tools/vgpu_modes_sheet.mjs` — les **21 modes** sur une planche (`preview/modes-sheet.png`,
  cellules dans `preview/modes/<id>-m<0|1|2>.png`) : état drop, t = 1,25 s, même `buildSet`.
  `npm run vgpu:modes`, `--shader <id>`, `--no-cells`, `--out`. C'est cette planche qui a montré
  que `rotozoom`·rings ne rendait qu'un anneau flou et que son plasma était mou — les deux ont
  été refaits (palette cyclique abyss → hot → blanc → cold → abyss pour le plasma ; anneaux fins
  sur disque sombre + halo pour rings).
- `tools/analyze_track.mjs` — analyse un ou plusieurs WAV (voir plus haut) : `--max-seconds`,
  `--json`.

Ce que ça change : (1) on peut **valider les 7 scènes sur GPU en CI** (Dawn, Linux CPU ou Metal) en
comparant au même interpréteur CPU que `blood test`, donc zéro dérive silencieuse entre les deux
mondes ; (2) on peut **rendre une séquence audio-réactive en batch** sur n'importe quel morceau,
n'importe quelle scène, sans ouvrir de navigateur ni piloter un canvas (utilisé pour les 9 planches
de `docs/tracks.md`). Choix assumé : le host navigateur reste le nôtre (le host vgpu côté web
demande un bundler Vite/webpack pour le loader `.wgsl`).

## Ce que Blood 0.0.24 a donné (et ce qu'il faut savoir)

- **Installation** : installeur officiel, 0.0.24, binaire + `std-store` dans `~/.blood`
  (`blood-dev` fourni). `blood new`, `blood check`, `blood test`, `blood run`, `blood lint`,
  `blood build --target wasm32-unknown-unknown` fonctionnent tel quel sur macOS arm64.
  Le repo officiel n'a **pas** le paquet `gpu` branché sur un backend navigateur : `pkg/shader`
  cible wgpu/WebGPU mais c'est à l'hôte de compiler `Shader.wgsl()` — d'où l'hôte JS ici.
- **Ce qui marche très bien** : `pkg/shader` (schéma de contrôles dérivé des annotations,
  `pack_params`, `runtime_config` JSON, interpréteur CPU déterministe → tests et previews sans
  GPU), `pkg/audio` (FFT SIMD, Hann — compilé en wasm sans effort), les tests à même le fichier,
  le lint qui pointe le code mort (`Analyzer.reset` non câblé → devenu l'export `ar_reset`).
  Côté librairie : `mp.options` d'un paramètre `@enum` est lisible depuis le schéma, donc le
  manifeste porte les libellés de modes sans les redéclarer ; un `const str` se matérialise à
  chaque usage, ce qui permet `catalog`/`source(id)` sur des WGSL de 12–20 Ko.
- **Pièges rencontrés** :
  - `let mut` n'existe plus (0.0.24) : `let` suffit, `var` est refusé ; `mut` se met à l'appel
    (`f(mut x)`), pas dans la signature de l'appelant ; un argument `mut` doit être une place
    (pas une expression temporaire) — d'où `report(label, hz, …)` qui crée son analyseur.
  - pas d'imports : chemins complets (`audio.fft_radix2_inplace`), donc namespaces courts (`ar.*`).
  - `@export("nom")` exige `ffi: Ffi { symbols: ["ar_*"] }` dans `package.blood` ; sans ancre
    (`ar_root`) le cdylib n'embarque pas forcément tout ; les slices traversent en (ptr, len),
    les `u64` en `BigInt`.
  - `assert cond, "message"` n'existe pas ; `Vec.filled(2048, 0.0)` demande `<f32>` ; un `?`
    sur un `fails` se convertit avec `try { …? }` ; un appel qui `fails` dans une boucle `for`
    a besoin de `?` dans le corps (pas d'inférence d'échec sur la boucle).
  - pas de `continue` simple : le générateur passe par `gen_one(i) -> u64` (0 = ok, 1 = rejet)
    et somme les échecs.
  - WGSL : les `;` sont obligatoires (contrairement à Blood) ; `if` en statement → préférer
    `select(...)` pour rester dans le sous-ensemble CPU ; `mod()` n'existe pas dans le
    sous-ensemble → `%` sur des flottants positifs.
  - le paquet `audio` demande `caps: [.Fs]` à l'ajout (`blood pkg add audio --caps Fs`) même si
    le module wasm n'embarque rien de Fs (vérifié : 0 import).
  - build wasm : `wasm-ld` requis (installé via `brew install lld`, qui a tiré llvm 23).
  - côté navigateur : `fetch` des artefacts générés avec `{ cache: 'no-store' }` (sinon un
    `shader.json` périmé est servi après un build), `rAF` + timers throttlés en onglet caché /
    headless → watchdog + `__ar.pump()` pour les tests ; changer de scène doit re-créer pipeline,
    buffer d'uniform et bind group (le `layout: 'auto'` d'une pipeline ne se réutilise pas pour
    un autre module).
  - hors navigateur : `afconvert -d LEI16 -c 1` tronque certains MP3 VBR (pepe bradock : 98 s au
    lieu de 354 s) → convertir en stéréo.
- **Limites du spike** : 3 contrôles UI sur 6 (pas de color pickers pour hot/cold/abyss), pas
  d'enregistrement vidéo, pas de MIDI. La FFT (2048) est refaite à chaque frame d'animation
  (~60 Hz) ; un hop fixe sur les blocs de 1024 serait plus régulier. Tempo : pas de downbeat,
  `bar` est un compteur 4/4 arbitraire ; gamme 90–180 BPM. Le générateur rend les 15 planches CPU
  en ~3 min 20 s (l'interpréteur `pkg/shader` n'est pas JIT ; `geomagnetic` (fbm + 3 couches) et
  `magnetosphere` (boucle 3×3 + divergence par pixel) coûtent ~1 min de plus à eux deux).

## Idées suivantes

1. Brancher la grappe audio : entrée ligne de l'EP‑40 / ToneX en micro, ou MIDI pour moduler
   `gain`, `mode`, `warp` ; exporter en WebM via `MediaRecorder` sur le canvas.
2. Passer à un vrai plan de contrôle : `shader.controls_json` fournit déjà `knobs` + `leva` —
   générer le panneau UI depuis le schéma (couleurs, ranges) au lieu de 3 contrôles en dur.
3. Un mode « démo » qui enchaîne les 7 scènes sur une mesure (ou sur une section) et affiche le
   nom de la scène en gros, comme une vraie production.
4. Un shader à feedback persisté (ping-pong de textures) en `.GpuOnly` : le paquet `shader` le
   garde pour le GPU seulement (plus de rendu CPU, donc plus de previews headless).
5. Calmer la feature `beat` du wasm (seuil sur le flux montant, cooldown plus long) pour que le
   flash « beat » retombe entre les kicks sur les morceaux réels.

## Arborescence

```
audio-reactive-webgpu/
  build.sh                    pipeline complet
  package.blood, package.lock deps blood : shader, audio (tag v0.0.24)
  src/shaders/catalog.blood          liste des scènes (id → source)
  src/shaders/audio_reactor.blood    Audio Reactor (const AUDIO_REACTOR_WGSL)
  src/shaders/copper_bars.blood      Copper Bars (kefrens / raster / spectrum)
  src/shaders/tunnel.blood           Tunnel (checker / neon / plasma)
  src/shaders/rotozoom.blood         Rotozoom (checker / plasma / rings)
  src/shaders/metaballs.blood        Metaballs (chrome / lava / contour)
  src/shaders/geomagnetic.blood      Geomagnetic (field / aurora / storm) — magnétosphère terrestre
  src/shaders/magnetosphere.blood    Magnetosphere (swarm / filaments / bloom) — copie de R. Hodgin
  src/dsp/analyzer.blood             analyseur spectral pur (+ analyzer_tests.blood)
  src/dsp/bridge.blood               exports wasm ar_*
  src/tools/gen.blood                générateur natif (web/shaders/*, manifeste, previews CPU)
  src/tools/contract_tests.blood     contrat des 7 scènes + rendus CPU
  src/tools/probe.blood              table de features en texte
  web/                        index.html, app.js (galerie), tap-worklet.js, tempo.js (PLL),
                              vendor/ (realtime-bpm-analyzer 6.3.1 ESM + worklet + LICENSE),
                              dsp.wasm*, shaders/<id>.json + .wgsl + index.json (* générés),
                              songs/<id>.m4a + index.json (* générés par npm run songs),
                              icon-180.png (icône écran d'accueil), _headers (Cloudflare)
  tools/                      wasm_smoke.mjs, ppm2png.py, png_probe.py, make_test_wav.py,
                              vgpu_render.mjs, vgpu_audio_frames.mjs, vgpu_common.mjs,
                              vgpu_modes_sheet.mjs, analyze_track.mjs, make_song_presets.py
  wrangler.jsonc              déploiement Cloudflare Workers (web/ en static assets)
  package.json                scripts vgpu:check / vgpu:verify / vgpu:scenes / vgpu:modes /
                              vgpu:frames / analyze / songs / deploy (vgpu 0.7.1, @vgpu/wgsl,
                              pngjs, rba 6.3.1, wrangler 4.177 en devDependency)
  samples/beat-loop.wav       boucle de test 120 BPM (Fichier)
  preview/cpu/                références CPU (21 PNG, 3 états × 7 scènes)
  preview/vgpu/               mêmes états rendus par Dawn (vgpu)
  preview/contact-sheet.png   planche 3×7 (silence · drop · mode 1)
  preview/modes-sheet.png     les 21 modes (3 par scène) + preview/modes/<id>-m<0..2>.png
  preview/tracks/             planches 4×4 des morceaux testés (Dustempo & co)
  docs/                       captures navigateur (7 scènes) + tracks.md (rapport de tests)
```

## Versionnage (git)

Un commit par étape, message en français au format `type: résumé` (`feat:`, `fix:`, `docs:`, `chore:`),
corps facultatif qui rappelle ce qui a été vérifié. Avant chaque commit : `./build.sh` doit passer
(13 tests Blood, smoke test wasm, parité vgpu ↔ CPU 21/21) ; `node_modules/`, `.blood/` et les logs
ne sont pas versionnés.

## Références

- Blood : https://blood-lang.org · https://github.com/anomalyco/blood · skill agent : `skills/blood/SKILL.md`
- Contrat shader : `pkg/shader/README.md` (annotations, prélude, sous-ensemble WGSL, MSL)
- `pkg/audio/README.md` (FFT, Hann, DSP) · `pkg/gpu/README.md` (primitives GPU pures, `Gpu.Sim`)
- Robert Hodgin — Magnetosphere : https://roberthodgin.com/project/magnetosphere (visualiseur iTunes par défaut en 2007) · note vault : [[Robert Hodgin — Magnetosphere-27-12-2026]]
- Magnétosphère : https://en.wikipedia.org/wiki/Magnetosphere · https://en.wikipedia.org/wiki/Aurora · https://en.wikipedia.org/wiki/Van_Allen_radiation_belt · reconnexion magnétique : https://en.wikipedia.org/wiki/Magnetic_reconnection
- Demoscene : *Second Reality* par Future Crew (Assembly 1993) — https://www.pouet.net/prod.php?which=63 ·
  *State of the Art* par Spaceballs (The Party 1992), *Desert Dream* par Kefrens (The Gathering 1993),
  *Unreal* par Future Crew (Assembly 1992) — fiches sur pouet.net · « Amiga copper » (OCS, 1985) :
  https://en.wikipedia.org/wiki/Original_Amiga_chipset#Copper · métaballes :
  https://en.wikipedia.org/wiki/Metaballs · demoscene : https://en.wikipedia.org/wiki/Demoscene
- Tempo : realtime-bpm-analyzer 6.3.1 (Apache-2.0) — https://www.realtime-bpm-analyzer.com · https://github.com/dlepaux/realtime-bpm-analyzer · licence dans `web/vendor/realtime-bpm-analyzer.LICENSE.md`
- vgpu : https://vgpu.sh · https://github.com/vercel-labs/vgpu (0.7.1, MIT) · notes du projet : `docs/`
