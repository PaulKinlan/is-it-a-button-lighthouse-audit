# Is it a button Lighthouse audit?

This is an experimental Lighthouse Audit that looks at visible `<a>` elements on a page and uses a TensorFlow.js image classifier to detect links styled to look like buttons.

Learn more about [why](https://paul.kinlan.me/button-and-link-scraping-for-ml-training/) this is getting built.

## Requirements

- Node.js `>=20.3.0`
- Google Chrome / Chromium (detected by `chrome-launcher` or `CHROME_PATH`)

## Setup

```sh
npm install
```

## How to use

Run from the repository root using the locally installed Lighthouse CLI (or via `npm run run`):

```sh
npx lighthouse https://paul.kinlan.me/ --config-path=./audit/config.js --view
```

Or:

```sh
npm run run
```

To also save cropped debug PNGs to `audit/images/`, set `SAVE_DEBUG_IMAGES=1`.

## Development

```sh
npm run check
npm test
```

## Caveats

1. There are some training issues with links that go over multiple lines.
2. Inference runs on the pure-JS `@tensorflow/tfjs` CPU backend so it works across modern Node.js releases without native C++ addon builds.
