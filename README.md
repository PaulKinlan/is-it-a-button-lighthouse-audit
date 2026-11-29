# is-it-a-button-lighthouse-audit

An experimental custom [Lighthouse](https://github.com/GoogleChrome/lighthouse) audit (`anchor-looks-like-a-button`) that captures visible text `<a>` links on a page and uses a TensorFlow.js image classifier to flag links styled to look like buttons.

Learn more about the motivation in [Button and link scraping for ML training](https://paul.kinlan.me/button-and-link-scraping-for-ml-training/).

## Architecture

```mermaid
flowchart LR
  Page["Target Web Page"] --> BigShot["BigScreenshot Gatherer (audit/big-screenshot-gatherer.js)"]
  Page --> Anchors["NonOccludedAnchorElements Gatherer (audit/gatherer.js)"]
  BigShot --> Audit["AnchorLooksLikeAButtonAudit (audit/anchor-looks-like-a-button.js)"]
  Anchors --> Audit
  Model["TF.js LayersModel (audit/model/model.json + shards)"] --> Audit
  Audit --> Report["Lighthouse Category: custom_ally (audit/config.js)"]
```

## How It Works

1. `NonOccludedAnchorElements` (`audit/gatherer.js`) collects visible, non-occluded text-only `<a>` elements (excluding `[role="button"]`, `<img>`, and `<button>` descendants) with padded document-relative bounding boxes.
2. `BigScreenshot` (`audit/big-screenshot-gatherer.js`) captures a full-page PNG screenshot via `Page.captureScreenshot` along with `devicePixelRatio` and content dimensions.
3. `AnchorLooksLikeAButtonAudit` (`audit/anchor-looks-like-a-button.js`) crops each anchor region with `sharp`, converts it to a `256×256` grayscale tensor, and classifies it as `"Button"` or `"Text Link"` using `@tensorflow/tfjs` and `audit/model/model.json`.
4. Any `<a>` classified as `"Button"` fails the audit under the `custom_ally` ("ML A11Y Metrics") Lighthouse category configured in `audit/config.js`.

## Requirements

- Node.js `>=20.3.0`
- Google Chrome / Chromium (detected by `chrome-launcher` or `CHROME_PATH`)

## Setup

```sh
npm install
```

## Usage

Run from the repository root using Lighthouse with `./audit/config.js`:

```sh
npx lighthouse https://paul.kinlan.me/ --config-path=./audit/config.js --view
```

Or run against `https://example.com` via the package script:

```sh
npm run run
```

To save the full-page screenshot and per-anchor cropped debug PNGs to `audit/images/`, set `SAVE_DEBUG_IMAGES=1`.

## Development

```sh
npm run check
npm test
```

- `npm run check` — Syntax-check all `audit/*.js` files and `test/audit.test.js` with `node --check`
- `npm test` — Run unit and end-to-end Lighthouse tests (`node --test test/audit.test.js`)

## Caveats

1. Links that wrap across multiple lines may be misclassified due to training data limitations.
2. Inference runs on the pure-JS `@tensorflow/tfjs` CPU backend so it works across modern Node.js releases without native C++ addon builds.

## Project Layout

- `audit/config.js` — Lighthouse configuration extending `lighthouse:default` with `custom_ally`
- `audit/gatherer.js` — `NonOccludedAnchorElements` gatherer (`collectNonOccludedAnchors`)
- `audit/big-screenshot-gatherer.js` — `BigScreenshot` full-page capture gatherer
- `audit/anchor-looks-like-a-button.js` — `AnchorLooksLikeAButtonAudit`, `loadButtonClassifierModel`, `computeExtractRegion`, `classifyImage`
- `audit/model/` — TensorFlow.js `model.json` and binary weight shards (`group1-shard1of4.bin`..`group1-shard4of4.bin`)
- `test/audit.test.js` — Unit tests plus local HTTP server + Chrome Lighthouse integration tests

## License

Licensed under the [Apache License 2.0](LICENSE).
