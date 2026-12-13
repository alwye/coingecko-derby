# Assets: sources and licences

Every file in `public/assets/`, where it came from, who made it and its licence. Each source page was checked again on 12 Dec 2026. The archive links are Wayback Machine snapshots of those pages; the date is in each link.

The licences:

- CC0 1.0 (public domain): https://creativecommons.org/publicdomain/zero/1.0/ (archive: https://web.archive.org/web/20261212051633/https://creativecommons.org/publicdomain/zero/1.0/)
- CC BY 3.0: https://creativecommons.org/licenses/by/3.0/ (archive: https://web.archive.org/web/20261212194711/https://creativecommons.org/licenses/by/3.0/)
- SIL Open Font License 1.1: https://openfontlicense.org/ (archive: https://web.archive.org/web/20261211221500/https://openfontlicense.org/). The full text ships beside each font.

## Horses and jockeys

Rendered offline from two 3D models with `tools/sprites` (see its README). Only the rendered images are here. The model files are not in this repo.

| File | What it is |
|---|---|
| `sprites/gallop-1.webp`, `sprites/gallop-2.webp`, `sprites/gallop-3.webp`, `sprites/gallop-4.webp`, `sprites/gallop-5.webp`, `sprites/gallop-6.webp`, `sprites/gallop-7.webp`, `sprites/gallop-8.webp` | One sheet per lane: 10 gallop frames, 384x240 each. Horse and jockey only, no shadow. |
| `sprites/gallop-shadow.webp` | The cast shadow for the same 10 frames. One sheet for all lanes. |
| `sprites/portrait-1.webp`, `sprites/portrait-2.webp`, `sprites/portrait-3.webp`, `sprites/portrait-4.webp`, `sprites/portrait-5.webp`, `sprites/portrait-6.webp`, `sprites/portrait-7.webp`, `sprites/portrait-8.webp` | Each lane's horse and jockey standing, three-quarter view, with its shadow. |

Made from:

| Model | Used for | Source page | Author | Licence | Checked | Archive |
|---|---|---|---|---|---|---|
| Horse (Gallop and Idle clips; coat recoloured per lane) | the horses | https://poly.pizza/m/qvTrSG9pZF | Quaternius | CC0 1.0 (the page says "Public Domain (CC0)") | 12 Dec 2026 | https://web.archive.org/web/20261213000414/https://poly.pizza/m/qvTrSG9pZF |
| Man (Sitting clip, posed as a jockey; shirt and cap in lane silks) | the jockeys | https://poly.pizza/m/HMnuH5geEG | Quaternius | CC0 1.0 (the page says "Public Domain (CC0)") | 12 Dec 2026 | https://web.archive.org/web/20261213000454/https://poly.pizza/m/HMnuH5geEG |

The saddle cloths, saddles and reins are made in code in `tools/sprites/sprites.html`. The cloth numbers are set in Barlow Condensed Black (see Fonts).

**Quaternius licence note.** quaternius.com now shows the "Quaternius Asset License (QAL) v1.0", last updated 28 Aug 2026 (https://quaternius.com/license.html, archive: https://web.archive.org/web/20261213000617/https://quaternius.com/license.html). It says the assets may not be resold or redistributed as assets, and that changes do not apply to assets obtained under an earlier version. Poly Pizza still lists both models as CC0 (both pages are dated 2021), and a CC0 dedication cannot be withdrawn. This repo ships only images rendered from the models, never the model files, so it does not redistribute the assets either way.

## Racecourse

| File | Made from | Source page | Author | Licence | Checked | Archive |
|---|---|---|---|---|---|---|
| `scenery/stands.webp` | Tileable grandstands with a crowd and a hedge, rendered with `tools/sprites`. Racing Kit grandStandCovered, grandStandAwning, treeLarge, treeSmall, flagGreen, flagRed, lightPostLarge, with seats, trees and flags retinted. The crowd is 675 copies of the Man model above in random clothes. | https://kenney.nl/assets/racing-kit and https://poly.pizza/m/HMnuH5geEG | Kenney; Quaternius | CC0 1.0 (the Kenney page says "CC0 License") | 12 Dec 2026 | https://web.archive.org/web/20261213000523/https://kenney.nl/assets/racing-kit |
| `scenery/trees.webp` | Tree line: Racing Kit treeLarge and treeSmall, retinted, rendered with `tools/sprites` | https://kenney.nl/assets/racing-kit | Kenney | CC0 1.0 | 12 Dec 2026 | https://web.archive.org/web/20261213000523/https://kenney.nl/assets/racing-kit |
| `scenery/rail.webp` | Running rail: Racing Kit railDouble, rendered with `tools/sprites` | https://kenney.nl/assets/racing-kit | Kenney | CC0 1.0 | 12 Dec 2026 | https://web.archive.org/web/20261213000523/https://kenney.nl/assets/racing-kit |
| `scenery/flag.webp` | Finish flag: Racing Kit flagCheckers, rendered with `tools/sprites` | https://kenney.nl/assets/racing-kit | Kenney | CC0 1.0 | 12 Dec 2026 | https://web.archive.org/web/20261213000523/https://kenney.nl/assets/racing-kit |
| `scenery/cloud1.png`, `scenery/cloud3.png`, `scenery/cloud5.png`, `scenery/cloud6.png`, `scenery/cloud8.png` | Clouds, unchanged, from `PNG/Retina` in the zip | https://kenney.nl/assets/background-elements-remastered | Kenney | CC0 1.0 (the page says "CC0 License") | 12 Dec 2026 | https://web.archive.org/web/20261213000553/https://kenney.nl/assets/background-elements-remastered |
| `scenery/Kenney-License.txt` | `License.txt` from the Racing Kit zip | | | | | |
| `scenery/Kenney-License-Background-Elements.txt` | `License.txt` from the Background Elements Remastered zip | | | | | |

Left out of the Racing Kit on purpose: flagTankco and the billboards, which carry a made-up brand.

## Icons

From game-icons.net. Files from https://github.com/game-icons/icons, byte for byte the same as the repo's master branch on 12 Dec 2026 before the change below. Licence: CC BY 3.0 (https://game-icons.net/about.html, archive: https://web.archive.org/web/20261213000644/https://game-icons.net/about.html). Change made: the black background square was removed and the glyph filled white, so the icons work as CSS masks.

| File | Icon | Source page | Author | Licence | Checked | Archive |
|---|---|---|---|---|---|---|
| `icons/monkey.svg` | monkey | https://game-icons.net/1x1/lorc/monkey.html | Lorc | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213000812/https://game-icons.net/1x1/lorc/monkey.html |
| `icons/stopwatch.svg` | stopwatch | https://game-icons.net/1x1/lorc/stopwatch.html | Lorc | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213000853/https://game-icons.net/1x1/lorc/stopwatch.html |
| `icons/bell.svg` | ringing-bell | https://game-icons.net/1x1/lorc/ringing-bell.html | Lorc | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213001123/https://game-icons.net/1x1/lorc/ringing-bell.html |
| `icons/horse-head.svg` | horse-head | https://game-icons.net/1x1/delapouite/horse-head.html | Delapouite | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213001152/https://game-icons.net/1x1/delapouite/horse-head.html |
| `icons/trophy.svg` | trophy-cup | https://game-icons.net/1x1/delapouite/trophy-cup.html | Delapouite | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213001221/https://game-icons.net/1x1/delapouite/trophy-cup.html |
| `icons/laurels-trophy.svg` | laurels-trophy | https://game-icons.net/1x1/delapouite/laurels-trophy.html | Delapouite | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213001251/https://game-icons.net/1x1/delapouite/laurels-trophy.html |
| `icons/checkered-flag.svg` | checkered-flag | https://game-icons.net/1x1/delapouite/checkered-flag.html | Delapouite | CC BY 3.0 | 12 Dec 2026 | https://web.archive.org/web/20261213001333/https://game-icons.net/1x1/delapouite/checkered-flag.html |
| `icons/game-icons-license.txt` | `license.txt` from the icons repo | https://github.com/game-icons/icons/blob/master/license.txt | | | 12 Dec 2026 | https://web.archive.org/web/20261213001036/https://github.com/game-icons/icons/blob/master/license.txt |

Credit line for the page footer and the README: "Icons by Lorc and Delapouite, game-icons.net (CC BY 3.0)."

## Fonts

Shipped unchanged as TTF, byte for byte the same as the google/fonts repo's main branch on 12 Dec 2026. Each sits beside its licence.

| File | Font | Source page | Designer | Licence | Checked | Archive |
|---|---|---|---|---|---|---|
| `fonts/LilitaOne-Regular.ttf`, `fonts/OFL-LilitaOne.txt` | Lilita One | https://github.com/google/fonts/tree/main/ofl/lilitaone | Juan Montoreano | SIL OFL 1.1, Reserved Font Name "Lilita" | 12 Dec 2026 | https://web.archive.org/web/20261213000858/https://github.com/google/fonts/tree/main/ofl/lilitaone |
| `fonts/BarlowCondensed-Black.ttf`, `fonts/BarlowCondensed-SemiBold.ttf`, `fonts/OFL-BarlowCondensed.txt` | Barlow Condensed | https://github.com/google/fonts/tree/main/ofl/barlowcondensed | Jeremy Tribby (The Barlow Project Authors) | SIL OFL 1.1 | 12 Dec 2026 | https://web.archive.org/web/20261213000923/https://github.com/google/fonts/tree/main/ofl/barlowcondensed |

Lilita One has a Reserved Font Name, so a subset or converted copy must not be called "Lilita". Shipping the TTF unchanged avoids that.

## Link preview

| File | What it is |
|---|---|
| `og.jpg` | The image in a shared link's preview card (`og:image`), 1200x630 JPEG. A screenshot of this page replaying race `20261213-071900-5819` about 2 minutes in, taken on 13 Dec 2026 in headless Chromium with token logos blocked. The intro line, the race heading and the top button were hidden so the logo bar and the track fit. Everything in it is from this repo's assets and the recorded race. The page never loads it. |

## Not shipped

- The model files (.glb), the Racing Kit zip and three.js. `tools/sprites/README.md` says how to fetch them into git-ignored folders.
- three.js r187 (MIT, https://github.com/mrdoob/three.js/blob/dev/LICENSE, archive: https://web.archive.org/web/20261213001047/https://github.com/mrdoob/three.js/blob/dev/LICENSE) renders the sprites and scenery. It is not part of the page.
- Token logos. The page loads them at run time from assets.geckoterminal.com.

`ASSETS.md` is this file. The server does not serve it.
