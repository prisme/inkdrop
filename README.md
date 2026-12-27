# Audio Reactor — shader audio-réactif WebGPU, DSP en Blood

Spike vertical : un **shader WGSL audio-réactif rendu en WebGPU**, dont les paramètres d'uniform
sont écrits chaque frame par un **analyseur spectral compilé depuis Blood en WebAssembly** et par
un **tempo tracker léger** (BPM, phase de beat, phase de mesure).

![Audio Reactor, mode rings](docs/shot-rings.png)

*Démo live (1440×900, Apple M4 / `apple metal-3`) : les 10 meters en bas à gauche — 7 features du
wasm Blood + tempo/phase/bar du tempo tracker — pilotent les anneaux, le halo et l'anneau de choc.*

| strands | vortex |
| --- | --- |
| ![strands](docs/shot-strands.png) | ![vortex](docs/shot-vortex.png) |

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
web/shader.json (généré par pkg/shader)                              ▼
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
- **Shader** : `src/shaders/audio_reactor.blood` — WGSL conforme au contrat du paquet `shader`
  (`struct Params` annoté = schéma de contrôles, `shade(uv, px)`), corps dans le sous-ensemble
  interprétable CPU (aucune boucle, aucun tableau) → mêmes images en référence CPU headless.
- **Tempo / phase** : `web/tempo.js` (`TempoTracker`, PLL partagé navigateur/Node) + bibliothèque
  **realtime-bpm-analyzer 6.3.1** (Apache-2.0, zéro dépendance, vendorée dans `web/vendor/`).
  Elle écoute le même tap mono et émet `reading` (`bpm`, `bpmExact`, `confidence`) et `kick`
  (marqueurs de beat horodatés sur l'horloge AudioContext) ; le PLL avance `phase` au tempo et la
  recale sur chaque kick (repli : feature `beat` du wasm si pas de kick). Sorties : `tempo` =
  `(bpm − 60)/120` borné 0..1 (0 = pas de tempo), `phase` 0..1 (0 sur le beat), `bar` 0..1 (4/4).
- **Hôte web** : `web/index.html`, `web/app.js`, `web/tap-worklet.js` — sources Démo (synthé Web
  Audio : kick 4-on-floor, hats, basse saw, pad), Micro, Fichier (`decodeAudioData` + boucle
  `AudioBufferSourceNode`), mute, 3 modes, sliders gain/warp. `window.__ar` expose l'état
  (`snapshot()`, `setParam()`, `pump()`, `startFile()`), dont `bpm`, `bpmExact`, `bpmConfidence`,
  `bpmState`, `libraryKicks`.

## Démarrer

Prérequis : Blood **0.0.24** (`curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh`,
puis `export PATH="$HOME/.blood/bin:$PATH"`), `wasm-ld` (`brew install lld`), Node (smoke test),
Xcode CLT.

```sh
./build.sh                      # check + 16 tests + génération shader + wasm + smoke test Node + parité vgpu
python3 -m http.server 8791 --directory web
# ouvrir http://127.0.0.1:8791/ dans Chrome/Edge 113+ ou Safari 26+ (WebGPU)
# cliquer « Démo » (1er clic = démarrage de l'AudioContext ; « Son » coupe la sortie)
```

`./build.sh` enchaîne :

| étape | commande | résultat |
| --- | --- | --- |
| vérif + tests | `blood check`, `blood test` | 16 tests : analyseur (isolation des bandes, gate, beat, flux, reset) + contrat shader (offsets, 10 features, tempo/phase/bar) + rendus CPU |
| artefacts shader | `blood run ar.gen.main` | `web/shader.json` (layout + défauts + WGSL assemblé), `web/shader.wgsl`, `preview/*.ppm` |
| module wasm | `blood build ar.bridge.ar_root --target wasm32-unknown-unknown --emit cdylib -o web/dsp.wasm` | 30 Ko, zéro import |
| smoke test Node | `node tools/wasm_smoke.mjs` | 8 vérifications sur le même ABI que le navigateur |
| previews | `python3 tools/ppm2png.py preview` | PNG + planche contact (les rendus CPU) |
| **GPU headless (vgpu)** | `node tools/vgpu_render.mjs` | Dawn rend `web/shader.wgsl` et compare aux images CPU : 5/5 presets, écart max 1/255 |
| diagnostic | `blood run ar.probe.main` | table des features pour sinus 60 Hz → 5 kHz, burst, silence |

Autres outils : `tools/make_test_wav.py` (boucle 120 BPM 4 s en `samples/beat-loop.wav`, sans
ffmpeg), `tools/png_probe.py` (sonde de pixels PNG, stdlib).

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
`src/tools/contract_tests.blood` échoue si l'ordre, les types ou les offsets changent ;
`ar.gen.main` refuse un WGSL hors sous-ensemble CPU ou avec une annotation invalide.

## Tempo / phase (léger) — realtime-bpm-analyzer + PLL

- **Entrées** : `realtime-bpm-analyzer` 6.3.1 (Apache-2.0, 0 dépendance, ~135 Ko ESM + 64 Ko de
  worklet, vendorés) branché sur la sortie du tap (`tap → analyzer.input`, avant le gain master :
  muet ne l'aveugle pas). `reading` toutes les ~0,5 s : `bpm` entier, `bpmExact` (grille de phase),
  `confidence` ; `kick` : beat basse détecté dans le worklet avec `contextTime` + `strength`.
- **PLL** (`web/tempo.js`) : `phase += dt · bpmExact/60` ; chaque kick tire `phase` vers
  `(audioNow − contextTime) · bpmExact/60` (correction proportionnelle, erreurs > 0,25 de cycle
  ignorées : mauvais mètre half/double). Sans kick de la lib, la feature `beat` du wasm sert de
  marqueur. `bar = (beats + phase) / 4` (4/4). Reset au Stop (`tempo/phase/bar = 0`).
- **Dans le shader** : `lock = smoothstep(0, 0.06, tempo)` ; `pulse = pow(½ + ½cos(phase·τ), 4)`
  ouvre le cœur sur le beat ; **anneau de choc** `exp(−|r − (core + 0.05 + 0.44·phase)|·42) ·
  (1 − phase)` qui s'expand du cœur à chaque beat ; `drive = 1 + (tempo − 0.5)·0.9·lock` module la
  vitesse des anneaux/rayons/bras ; `hue` des anneaux tourne de `2π·bar` par mesure.
- **Vérifié** : démo (122 BPM programmé) → `bpm 120–121`, `bpmExact ≈ 121.2`, `confidence 0.71`,
  `bpmState locked`, `libraryKicks true` ; WAV 120 BPM (`samples/beat-loop.wav`) → `bpm 120`,
  `bpmExact 120.02`, `confidence 0.95` après ~3 s ; Stop → `bpm 0`, `tempo/phase/bar = 0` ;
  offline (`analyzeChannelData` dans `tools/vgpu_audio_frames.mjs`) → `120 / 120.02 / 0.95`, phase
  qui boucle en 0,5 s ; parité vgpu ↔ CPU toujours 0.000/255 (max 1).
- **Limites connues** : gamme par défaut 90–180 BPM (hors gamme → demi/double) ; pas de downbeat
  (le 1 de la mesure n'est pas détecté, `bar` est un compteur 4/4 arbitraire) ; `confidence` nulle
  hors gamme mesurée ; le worklet de la lib ajoute ~200 Ko à charger.

## Plug vgpu (Vercel Labs) — le GPU hors navigateur

[vgpu](https://vgpu.sh) (0.7.1, MIT, TypeScript) est une API WebGPU unique pour le navigateur et
Node : côté Node elle s'appuie sur **Dawn**, l'implémentation WebGPU de Chrome, et permet de
rendre un shader, lire les pixels et les comparer dans un test — sans navigateur, sans capture
d'écran (et sur Linux, sans GPU grâce à un renderer CPU). C'est exactement le chaînon manquant
entre la référence CPU de `pkg/shader` et le host WebGPU maison.

**Aucun WGSL adaptateur :** vgpu réfléchit `web/shader.wgsl` tel quel. Il réutilise le vertex
stage `shader_vs` déclaré dans le module, on choisit `entry: { fragment: 'shader_fs' }`, et les
deux uniforms se remplissent par leur nom : `set({ frame: {...}, params: { level, bass, …, hot } })`.

```sh
npm install                                   # vgpu, @vgpu/wgsl, pngjs (≈ 99 Mo, node_modules ignoré)
npx vgpu doctor                               # verdict JSON : adapter Dawn/Metal healthy
npx vgpu check web/shader.wgsl                # validation + reflection (diagnostics: [])
npm run vgpu:verify                           # GPU vs référence CPU des 5 presets
npm run vgpu:frames                           # WAV → wasm Blood → 240 frames @ 60 fps → PNG
```

- `tools/vgpu_render.mjs` — rend les 5 états de `ar.gen.main` (mêmes frame uniforms que
  `render_cpu` : dpr 1, pointer 0.5/0.5, seed 0) sur une cible 480×300 et diffe contre
  `preview/*.png` : **mean |Δ| 0.000/255, max 1/255, 0 % de pixels > 8** sur les 5 presets. Le
  build échoue si l'écart moyen dépasse 2/255 (`--tol`). `--write` écrit `preview/vgpu/*.png`.
  Intégré à `./build.sh` (sauté si `node_modules/vgpu` est absent).
- `tools/vgpu_audio_frames.mjs` — rendu **offline audio-réactif** sans navigateur : lit
  `samples/beat-loop.wav` (PCM 16 bits), pousse le PCM dans `web/dsp.wasm` (même ABI
  `ar_push`/`ar_frame` que le host, 60 images/s), puis rend chaque frame avec vgpu. 240 frames en
  quelques secondes → `preview/frames/frame-0XX.png` (1 sur 20) + `sheet.png` (planche 4×3) ;
  imprime la timeline des features (pics : bass 0.91, mid 0.71, treble 0.42, beat 1.00) et y ajoute
  le tempo : `analyzeChannelData` (realtime-bpm-analyzer/node) lit le WAV → `bpm 120 / exact 120.02
  / conf 0.95`, `TempoTracker` (le même que le navigateur) produit tempo/phase/bar par frame.
  `--mode 1|2`, `--every N`.
- `tools/vgpu_common.mjs` — `buildSet(cfg, feat, opts)` (fabrique le sac `frame` + `params` depuis
  `web/shader.json`) et `diffRgb`.

Ce que ça change : (1) on peut **valider le shader sur GPU en CI** (Dawn, Linux CPU ou Metal) en
comparant au même interpréteur CPU que `blood test`, donc zéro dérive silencieuse entre les deux
mondes ; (2) on peut **rendre une séquence audio-réactive en batch** (frames PNG, planche contact)
sans ouvrir de navigateur ni piloter un canvas. Choix assumé : le host navigateur reste le nôtre
(le host vgpu côté web demande un bundler Vite/webpack pour le loader `.wgsl`).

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
- **Pièges rencontrés** :
  - `let mut` n'existe plus (0.0.24) : `let` suffit, `var` est refusé ; `mut` se met à l'appel
    (`f(mut x)`), pas dans la signature de l'appelant ; un argument `mut` doit être une place
    (pas une expression temporaire) — d'où `report(label, hz, …)` qui crée son analyseur.
  - pas d'imports : chemins complets (`audio.fft_radix2_inplace`), donc namespaces courts (`ar.*`).
  - `@export("nom")` exige `ffi: Ffi { symbols: ["ar_*"] }` dans `package.blood` ; sans ancre
    (`ar_root`) le cdylib n'embarque pas forcément tout ; les slices traversent en (ptr, len),
    les `u64` en `BigInt`.
  - `assert cond, "message"` n'existe pas ; `Vec.filled(2048, 0.0)` demande `<f32>` ; un `?`
    sur un `fails` se convertit avec `try { …? }`.
  - WGSL : les `;` sont obligatoires (contrairement à Blood) ; `if` en statement → préférer
    `select(...)` pour rester dans le sous-ensemble CPU.
  - le paquet `audio` demande `caps: [.Fs]` à l'ajout (`blood pkg add audio --caps Fs`) même si
    le module wasm n'embarque rien de Fs (vérifié : 0 import).
  - build wasm : `wasm-ld` requis (installé via `brew install lld`, qui a tiré llvm 23).
  - côté navigateur : `fetch` des artefacts générés avec `{ cache: 'no-store' }` (sinon un
    `shader.json` périmé est servi après un build), `rAF` + timers throttlés en onglet caché /
    headless → watchdog + `__ar.pump()` pour les tests.
- **Limites du spike** : un seul shader (3 modes dans le même corps WGSL), 3 contrôles UI sur 6
  (pas de color pickers), pas d'enregistrement vidéo, pas de MIDI. La FFT (2048) est refaite à
  chaque frame d'animation (~60 Hz) ; un hop fixe sur les blocs de 1024 serait plus régulier.
  Tempo : pas de downbeat, `bar` est un compteur 4/4 arbitraire ; gamme 90–180 BPM.

## Idées suivantes

1. Brancher la grappe audio : entrée ligne de l'EP‑40 / ToneX en micro, ou MIDI pour moduler
   `gain`, `mode`, `warp` ; exporter en WebM via `MediaRecorder` sur le canvas.
   (Tempo/phase : fait — `realtime-bpm-analyzer` + `web/tempo.js`. Étape suivante si besoin :
   downbeat/sections, ou chroma/clé via essentia.js.)
2. Passer à un vrai plan de contrôle : `shader.controls_json` fournit déjà `knobs` + `leva` —
   générer le panneau UI depuis le schéma au lieu de 3 contrôles en dur.
3. Un deuxième shader (feedback persisté, textures) en `.GpuOnly` : le paquet `shader` le garde
   pour le GPU seulement (plus de rendu CPU, donc plus de previews headless).
4. Banc de mesure : latence audio → feature → pixel (le buffer d'uniform est déjà à 112 o).

## Arborescence

```
audio-reactive-webgpu/
  build.sh                    pipeline complet
  package.blood, package.lock deps blood : shader, audio (tag v0.0.24)
  src/shaders/audio_reactor.blood   WGSL source (const Blood) + annotations de contrôles
  src/dsp/analyzer.blood            analyseur spectral pur (+ analyzer_tests.blood)
  src/dsp/bridge.blood              exports wasm ar_*
  src/tools/gen.blood               générateur natif (shader.json, shader.wgsl, previews)
  src/tools/contract_tests.blood    contrat shader ↔ features ↔ offsets + rendus CPU
  src/tools/probe.blood             table de features en texte
  web/                        index.html, app.js, tap-worklet.js, tempo.js (PLL),
                              vendor/ (realtime-bpm-analyzer 6.3.1 ESM + worklet + LICENSE),
                              shader.json*, shader.wgsl*, dsp.wasm* (* générés par build.sh)
  tools/                      wasm_smoke.mjs, ppm2png.py, png_probe.py, make_test_wav.py,
                              vgpu_render.mjs, vgpu_audio_frames.mjs, vgpu_common.mjs
  package.json                scripts vgpu:check / vgpu:verify / vgpu:frames
                              (vgpu 0.7.1, @vgpu/wgsl, pngjs, realtime-bpm-analyzer 6.3.1)
  samples/beat-loop.wav       boucle de test 120 BPM (Fichier)
  preview/, preview/frames/   rendus CPU + rendu GPU headless (vgpu) + séquence audio offline
  docs/                       captures WebGPU (navigateur)
```

## Versionnage (git)

Un commit par étape, message en français au format `type: résumé` (`feat:`, `fix:`, `docs:`, `chore:`),
corps facultatif qui rappelle ce qui a été vérifié. Avant chaque commit : `./build.sh` doit passer
(16 tests Blood, smoke test wasm, parité vgpu ↔ CPU) ; `node_modules/`, `.blood/` et les logs ne
sont pas versionnés.

## Références

- Blood : https://blood-lang.org · https://github.com/anomalyco/blood · skill agent : `skills/blood/SKILL.md`
- Contrat shader : `pkg/shader/README.md` (annotations, prélude, sous-ensemble WGSL, MSL)
- `pkg/audio/README.md` (FFT, Hann, DSP) · `pkg/gpu/README.md` (primitives GPU pures, `Gpu.Sim`)
- Tempo : realtime-bpm-analyzer 6.3.1 (Apache-2.0) — https://www.realtime-bpm-analyzer.com · https://github.com/dlepaux/realtime-bpm-analyzer · licence dans `web/vendor/realtime-bpm-analyzer.LICENSE.md`
