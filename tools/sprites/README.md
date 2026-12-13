# Sprite tools

These files render the horses, jockeys and racecourse in `public/assets/` from free 3D models. The page loads only the rendered images. The models and three.js are not in this repo, and the server never serves this folder.

| File | What it does |
|---|---|
| `sprites.html` | Renders the gallop sheets, the shared shadow sheet and the portraits. Also makes contact sheets for review. |
| `scenery.html` | Renders the stands with the crowd, the tree line, the running rail and the finish flag. |
| `run.mjs` | Opens a page in headless Chromium, runs each job and writes the files. |
| `jobs-sprites.json` | Settings for the sprites: camera, pose, coats, cloth numerals, light, outline, quality. |
| `jobs-scenery.json` | Settings for the scenery strips. |
| `jobs-contact.json` | Contact sheets of the sprites on turf, at the sizes the race draws them. |

## 1. Get the models and three.js

Put them in `tools/sprites/models/` and `tools/sprites/vendor/`. Both folders are in `.gitignore`. Never commit them.

Models (all CC0 1.0):

- Horse by Quaternius: https://poly.pizza/m/qvTrSG9pZF. Press Download, choose glTF, save as `models/Horse.glb`.
- Man by Quaternius: https://poly.pizza/m/HMnuH5geEG. Same, save as `models/man.glb`.
- Racing Kit by Kenney: https://kenney.nl/assets/racing-kit. Download the zip and copy every file in `Models/GLTF format/` to `models/racing-kit/`. Scenery uses grandStandCovered, grandStandAwning, treeLarge, treeSmall, flagGreen, flagRed, lightPostLarge, railDouble and flagCheckers.

three.js r187 (MIT), from npm:

```sh
cd tools/sprites
mkdir -p vendor/three/addons/loaders vendor/three/addons/utils
npm pack three@0.187.0
tar -xzf three-0.187.0.tgz
cp package/LICENSE package/build/three.module.js package/build/three.core.js vendor/three/
cp package/examples/jsm/loaders/GLTFLoader.js vendor/three/addons/loaders/
cp package/examples/jsm/utils/SkeletonUtils.js package/examples/jsm/utils/BufferGeometryUtils.js vendor/three/addons/utils/
rm -rf package three-0.187.0.tgz
```

The files used for the images in this repo had these SHA-256 sums:

```
fae7a7ec91e0d6a33554efb896fac9c4e8c632644183bcb8cc962f673d3ce609  models/Horse.glb
dad8fa3ca2bc7760892f9ff47f544941179e50acb2aa772cf9f035154a37fc58  models/man.glb
8a71ea16219315a01d00d5a90c4f6b5c090faddbc56d80ecf727e2b3b853c6c0  kenney_racing-kit.zip
ff540832ded0cfe919764d24a3d88f3e2a05f23303f876423e4f893841e90728  three-0.187.0.tgz
```

## 2. Get a headless Chromium

`run.mjs` needs playwright-core. It is not an app dependency, so install it outside the repo:

```sh
mkdir -p ~/derby-tools && cd ~/derby-tools
npm install playwright-core
npx playwright-core install chromium
```

Then point `PLAYWRIGHT_CORE` at the package folder. Set `CHROME` only to use a different Chromium binary. WebGL runs on SwiftShader, so no GPU is needed.

## 3. Render

From the repo root:

```sh
export PLAYWRIGHT_CORE=~/derby-tools/node_modules/playwright-core
node tools/sprites/run.mjs sprites.html jobs-sprites.json    # public/assets/sprites/
node tools/sprites/run.mjs scenery.html jobs-scenery.json    # public/assets/scenery/
```

Without `--out`, files go straight into `public/assets/`. To try a change first, add `--out` with any folder; the same paths are made under it.

Look at the result on turf before committing:

```sh
node tools/sprites/run.mjs sprites.html jobs-contact.json --out ../derby-contact
```

That writes three PNGs: lanes 1 to 4 and lanes 5 to 8, every frame at 0.62x and 1.24x (the largest a horse is drawn on a desktop at 1x and 2x pixel density), and the portraits at 0.5x and 1x.

With Chromium 159 (Playwright 1.66) and the inputs above, a second run gives byte-identical files.

## What the sprite settings do

- **Sheets.** One sheet per lane, `gallop-1.webp` to `gallop-8.webp`: 10 frames side by side, 384x240 each, one full gallop stride (the clip is 0.583 s). The horse faces right. Over all frames the runner and its outline sit inside x 15 to 366 and y 5 to 225 of a frame, and the hooves meet the ground near y 222 to 225.
- **Shadow.** The runner sheets have no cast shadow. `gallop-shadow.webp` holds the shadow for the same 10 frames, black with soft alpha. It is the same for every lane, so the stage draws it under each horse with the same frame and position.
- **Portraits.** `portrait-1.webp` to `portrait-8.webp`, 340x280, standing, three-quarter view. These keep their shadow.
- **Coats and silks.** Each lane has its own coat, silks and cap. Lane 6 has black silks, so its horse is a light dun. The lane colours match `CLOTH` and `CLOTH_TEXT` in `public/track.js`.
- **Cloth numbers.** The saddle cloth shows the lane number in Barlow Condensed Black, as large as the cloth allows, so a horse can be told apart without its pin.
- **Light.** A sun with shadows, a sky light and a soft rim light. The rim light lifts the top edges of the horse and jockey, so dark coats and black silks still read on the turf.
- **Edges.** WebGL draws into a premultiplied buffer, so an edge pixel keeps its true colour at partial alpha and no background colour leaks in. A 2 px dark outline goes round each runner.

### Why 10 frames and an opaque outline

The 12-frame sheets with a 50% outline came to 945 KB for the eight lanes, over the 800 KB budget. 10 frames cut that by 16%, and an opaque outline by another 10%. The eight sheets are now 711 KB, and the shadow sheet 22 KB.

Turf-keyed edges were tried: edge pixels blended with turf green and made opaque. It saved 16%, but where horses overlap in a bunched field each horse got a green ring. Premultiplied edges have no ring, so `edge` is `premul` and `turfKey` is off. Both are still options in `sprites.html`.

## Licences

Every shipped file, its source, author and licence: `public/assets/ASSETS.md`.
