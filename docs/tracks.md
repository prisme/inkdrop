# Tests sur morceaux — Dustempo & co (volume « Satechi 2T »)

Deux questions : est-ce que la chaîne **wasm Blood + tempo + WebGPU** tient sur de vrais
morceaux, et **quelle scène** de la librairie colle à quel style ?

## Méthode

- **Sources** (disque externe `Satechi 2T`) :
  - `archives/artistique/prisme/Desktop-MUSIC/dustempo/` : `dustempo.mp3` (copie dans `~/Public/Cycle of Sound - Dustempo.mp3`), `ATUM - DUSTEMPO.wav`, `CYCLE OF SOUND -DUSTEMPO ALYOTIS REMIX.wav` ;
  - `archives/artistique/prisme/Music/` : MP3 de styles variés (Caustic Window, pepe bradock, Sculpture, kaneel, mix Resident Advisor).
- **Décodage** : `afconvert -f WAVE -d LEI16` (ffmpeg Homebrew est cassé sur la machine). Piège :
  `-c 1` (mono) a tronqué `pepe bradock - homo sandwichus.mp3` à 98 s sur 354 s → convertir en
  stéréo, `analyze_track.mjs` replie les canaux lui-même.
- **Analyse** : `node tools/analyze_track.mjs <wav>…` — même `web/dsp.wasm` et même
  `realtime-bpm-analyzer` 6.3.1 (entrée node) que le navigateur, features à 60 fps, puis :
  - `bpm / exact / conf` : lecture de tempo complète (`analyzeChannelData`) ;
  - `onsets/min` : fronts montants de la feature `beat` du wasm (cooldown 130 ms côté wasm) ;
  - `gridR` : concentration circulaire de l'énergie d'onset sur la grille du BPM détecté
    (`w = max(0, flux[t] − flux[t−1])`, `φ = frac(t · bpm/60)` ; 1 = tous les onsets sur le beat,
    ~0 = réparti / hors grille) ; `gridOff` = phase moyenne de cette énergie.
- **Rendu hors navigateur** : `node tools/vgpu_audio_frames.mjs <wav> --shader <id> --mode <n>
  --from <s> --length 24 --every 90 --out preview/tracks/<nom>` — fenêtre de 24 s, 60 fps, une
  image toutes les 1,5 s → planche 4×4 + timeline des features. Même wasm, même WGSL, Dawn (vgpu).

## 1. Analyse

| fichier | durée | bpm | exact | conf | onsets/min | gridR | gridOff | level | bass | mid | treb | flux | cent | lecture |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `dustempo` (Cycle of Sound) | 452 s | 120 | 120.03 | 0.91 | 204 | 0.10 | 0.94 | 0.72 | 0.71 | 0.68 | 0.32 | 0.27 | 0.57 | techno/house 4/4 dense, kick marqué |
| `atum_dustempo` | 452 s | 120 | 120.03 | 0.91 | 203 | 0.10 | 0.94 | 0.72 | 0.72 | 0.68 | 0.33 | 0.27 | 0.59 | **identique octet pour octet** à `ACID OASIS - DUSTEMPO.wav` (même md5) → un seul test |
| `alyotis_dustempo` (remix) | 480 s | 120 | 120.02 | **0.95** | 167 | **0.30** | 0.95 | 0.73 | 0.79 | 0.56 | 0.28 | 0.33 | 0.62 | le plus « sur la grille » : confiance max, gridR max |
| `fingertrips` (Caustic Window) | 257 s | 118 | 117.98 | 0.90 | 187 | 0.11 | 0.61 | 0.71 | 0.72 | 0.60 | **0.53** | 0.32 | **0.93** | breakbeat IDM très brillant (centroïde 0.93) |
| `pepe_stereo` (pepe bradock) | 354 s | 124 | 124.00 | 0.91 | 233 | 0.18 | 0.06 | 0.74 | 0.77 | 0.68 | 0.45 | 0.34 | 0.73 | house, beaucoup d'onsets |
| `sculpture_plastic` | 316 s | 109 | 109.00 | **0.70** | 220 | **0.05** | 0.13 | 0.73 | 0.72 | 0.75 | 0.60 | 0.29 | 0.72 | expérimental/bruit : confiance et gridR au plancher |
| `kaneel` | 600 s* | 160 | 159.91 | 0.79 | 221 | 0.16 | 0.61 | 0.85 | 0.89 | 0.83 | 0.69 | 0.25 | 0.75 | IDM rapide, très énergique ; 160 = probable double-time d'un 80 |
| `mind_against` (RA482) | 600 s* | 122 | 122.06 | 0.86 | 222 | 0.24 | 0.70 | 0.72 | 0.76 | 0.67 | 0.31 | 0.25 | 0.66 | mix techno mélodique |

\* mix de 59 min analysé sur ses 600 premières secondes (`--max-seconds 600`).

Aucun morceau n'a décroché : 120 / 118 / 124 / 109 / 160 / 122 BPM, confiance 0.70–0.95, y
compris sur le bruit de Sculpture (109, confiance 0.70) et sur un mix de 1 h. Le `gridR` trie
bien les styles : remix ALYOTIS (0.30) et Mind Against (0.24) en tête, Sculpture (0.05) et
Dustempo (0.10, remplies de syncopes/16ᵉ) en queue.

## 2. Scènes × styles (rendus vgpu)

| morceau | scène · mode | fenêtre | planche | ce qu'on voit |
| --- | --- | --- | --- | --- |
| Dustempo | `tunnel` · checker | 120–144 s | `preview/tracks/dustempo-tunnel-m0/sheet.png` | tunnel torsadé, cases magenta/cyan, cœur lumineux ; les cases de parité sombre restent sombres → rendu nocturne (plancher éclairci à 0.17 après ce test) |
| Dustempo | `reactor` · strands | 150–174 s | `preview/tracks/dustempo-reactor-m1/sheet.png` | cœur rouge, anneaux et filaments cyan, halo qui s'ouvre aux kicks |
| Dustempo | `copper_bars` · spectrum | 90–114 s | `preview/tracks/dustempo-copper_bars-m2/sheet.png` | analyseur 16 barres cuivre + reflet au sol, crêtes nettes |
| ALYOTIS remix | `rotozoom` · checker | 64–88 s | `preview/tracks/alyotis_dustempo-rotozoom/sheet.png` | damier cyan/rouge biseauté qui tourne et zoome (punch aux kicks) — le plus lisible des 8 |
| fingertrips | `metaballs` · chrome | 60–84 s | `preview/tracks/fingertrips-metaballs-m0/sheet.png` | chrome liquide qui fusionne et se creuse, reflets vifs (centroïde 0.93) |
| pepe bradock | `copper_bars` · kefrens | 60–84 s | `preview/tracks/pepe_stereo-copper_bars-m0/sheet.png` | ruban de barres Kefrens qui ondule au-dessus de son reflet |
| kaneel | `rotozoom` · plasma | 120–144 s | `preview/tracks/kaneel-rotozoom-m1/sheet.png` | plasma rouge/blanc/bleu ; 160 bpm → `tempo` 0.83 → drive élevé, la texture file |
| Sculpture | `tunnel` · plasma | 60–84 s | `preview/tracks/sculpture_plastic-tunnel-m2/sheet.png` | spirale cyan/magenta autour du cœur : le plus « démo » des rendus sombres |
| Mind Against | `reactor` · rings | 300–324 s | `preview/tracks/mind_against-reactor-m0/sheet.png` | anneaux concentriques qui respirent, flash sur le beat |

## 3. Ce qu'on en retient

- **Techno/house 4/4 net** (Dustempo, ALYOTIS, Mind Against, pepe) → `rotozoom`·checker et
  `reactor`·rings/strands : le tempo est fiable (conf ≥ 0.91, gridR 0.18–0.30), le punch de zoom
  et l'anneau de choc tombent juste.
- **Breakbeat / IDM brillant** (fingertrips, kaneel) → `metaballs`·chrome (le centroïde élevé
  donne des reflets vifs) ou `rotozoom`·plasma ; en `copper_bars` ça fonctionne aussi mais le
  spectre monte moins haut.
- **Expérimental / bruit** (Sculpture) → `tunnel`·plasma : les volutes remplissent l'écran même
  quand le beat n'est pas fiable (gridR 0.05, conf 0.70) ; éviter les scènes qui dépendent
  uniquement de `beat`.
- **La feature `beat` du wasm est bavarde sur les morceaux réels** : 167–233 fronts/min (~2–4 par
  beat) car chaque onset de basses fréquences redéclenche. Visuellement ça donne un
  scintillement continu plutôt qu'un flash par beat ; le `pulse` calé sur `phase` (PLL) reste,
  lui, net. Piste : seuil sur le flux montant ou cooldown plus long.
- **Tempo** : jamais 0, jamais de saut de grille pendant les 24 s rendues (`peaks tempo` 0.41–0.83
  selon le morceau, bpm constant sur 1440 frames).

## Reproduire

```sh
T=/chemin/vers/wav                                    # afconvert -f WAVE -d LEI16 source.mp3 dest.wav
node tools/analyze_track.mjs $T/dustempo.wav $T/alyotis_dustempo.wav …
node tools/vgpu_audio_frames.mjs $T/dustempo.wav --shader tunnel --mode 0 \
     --from 120 --length 24 --every 90 --out preview/tracks/dustempo-tunnel-m0
```
