import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as ChromeLauncher from "chrome-launcher";
import lighthouse from "lighthouse";
import * as tf from "@tensorflow/tfjs";
import sharp from "sharp";
import config from "../audit/config.js";
import AnchorLooksLikeAButtonAudit, {
  classifyImage,
  computeExtractRegion,
  loadButtonClassifierModel,
} from "../audit/anchor-looks-like-a-button.js";

const execFileAsync = promisify(execFile);

function findChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((p) => fs.existsSync(p));
}

test("computeExtractRegion scales and clamps coordinates safely", () => {
  assert.deepEqual(
    computeExtractRegion(
      { left: 10, top: 20, width: 100, height: 40 },
      2,
      2,
      500,
      500
    ),
    { left: 20, top: 40, width: 200, height: 80 }
  );

  assert.deepEqual(
    computeExtractRegion(
      { left: 450, top: 480, width: 100, height: 50 },
      1,
      1,
      500,
      500
    ),
    { left: 450, top: 480, width: 50, height: 20 }
  );

  assert.equal(
    computeExtractRegion(
      { left: 600, top: 10, width: 20, height: 20 },
      1,
      1,
      500,
      500
    ),
    null
  );
  assert.equal(
    computeExtractRegion({ left: 0, top: 0, width: 0, height: 20 }, 1, 1, 500, 500),
    null
  );
});

test("loadButtonClassifierModel and classifyImage classify without leaking tensors", async () => {
  const model = await loadButtonClassifierModel();
  const baseTensors = tf.memory().numTensors;

  const samplePng = await sharp({
    create: {
      width: 160,
      height: 48,
      channels: 3,
      background: { r: 24, g: 112, b: 224 },
    },
  })
    .png()
    .toBuffer();

  const result1 = await classifyImage(model, samplePng);
  const result2 = await classifyImage(model, samplePng);

  assert.ok(result1.classname === "Button" || result1.classname === "Text Link");
  assert.ok(result1.score >= 0 && result1.score <= 1);
  assert.equal(result1.classname, result2.classname);
  assert.equal(tf.memory().numTensors, baseTensors);
});

test("AnchorLooksLikeAButtonAudit handles missing/empty artifacts and optional debug output", async () => {
  const emptyResult = await AnchorLooksLikeAButtonAudit.audit(
    {
      AnchorElements: [],
      NonOccludedAnchorElements: [],
      BigScreenshot: null,
    },
    {}
  );
  assert.equal(emptyResult.score, 1);
  assert.equal(emptyResult.displayValue, "Found 0 anchors that look like buttons");

  const screenshotBuf = await sharp({
    create: {
      width: 200,
      height: 120,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .png()
    .toBuffer();

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lh-audit-debug-"));
  try {
    const result = await AnchorLooksLikeAButtonAudit.audit(
      {
        AnchorElements: [],
        NonOccludedAnchorElements: [
          {
            node: {
              lhId: "page-0-A",
              devtoolsNodePath: "1,HTML,1,BODY,0,A",
              selector: "a#cta",
              boundingRect: { left: 10, top: 10, width: 120, height: 40 },
              newBoundingRect: { left: 10, top: 10, width: 120, height: 40 },
              snippet: '<a id="cta">Go</a>',
              nodeLabel: "Go",
            },
          },
          {
            node: {
              lhId: "page-1-A",
              devtoolsNodePath: "1,HTML,1,BODY,1,A",
              selector: "a#oob",
              boundingRect: { left: 999, top: 999, width: 20, height: 20 },
              newBoundingRect: { left: 999, top: 999, width: 20, height: 20 },
              snippet: '<a id="oob">OOB</a>',
              nodeLabel: "OOB",
            },
          },
        ],
        BigScreenshot: {
          screenshot: screenshotBuf.toString("base64"),
          devicePixelRatio: 1,
          contentWidth: 200,
          contentHeight: 120,
        },
      },
      {
        options: {
          saveDebugImages: true,
          debugImagesDir: tmpDir,
        },
      }
    );

    assert.ok(result.score === 0 || result.score === 1);
    assert.equal(result.details.type, "table");
    const files = await readdir(tmpDir);
    assert.ok(files.includes("screenshot.png"));
    assert.ok(files.some((f) => f.startsWith("page-0-A-")));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("runs end-to-end Lighthouse audit with custom config on local page", async () => {
  const chromePath = findChromePath();
  assert.ok(chromePath, "Expected local Chrome/Chromium executable");

  const html = `<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Button Link Audit Test</title>
      <style>
        body { margin: 40px; font-family: system-ui, sans-serif; background: #fff; }
        .row { margin: 28px 0; }
        .btn-link {
          display: inline-block;
          padding: 12px 24px;
          background: #1a73e8;
          color: #ffffff;
          border-radius: 6px;
          text-decoration: none;
          font-weight: 600;
        }
        .overlay-wrap { position: relative; display: inline-block; }
        .overlay-cover { position: absolute; inset: 0; background: #eee; z-index: 10; }
      </style>
    </head>
    <body>
      <main>
        <div class="row"><a id="plain" href="/docs">Read documentation</a></div>
        <div class="row"><a id="cta" class="btn-link" href="/start">Get Started</a></div>
        <div class="row"><a id="role-btn" role="button" href="/role">Role Button</a></div>
        <div class="row"><a id="img-link" href="/img"><img alt="x" width="16" height="16" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /></a></div>
        <div class="row overlay-wrap">
          <a id="occluded" href="/hidden">Hidden link</a>
          <div class="overlay-cover"></div>
        </div>
      </main>
    </body>
  </html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;

  const chrome = await ChromeLauncher.launch({
    chromePath,
    chromeFlags: ["--headless", "--no-sandbox", "--disable-gpu"],
  });

  try {
    const runnerResult = await lighthouse(
      url,
      {
        port: chrome.port,
        logLevel: "error",
        output: "json",
        onlyCategories: ["custom_ally"],
      },
      config
    );

    assert.ok(runnerResult);
    assert.equal(runnerResult.lhr.runtimeError, undefined);

    const auditResult = runnerResult.lhr.audits["anchor-looks-like-a-button"];
    assert.ok(auditResult);
    assert.equal(auditResult.errorMessage, undefined);
    assert.equal(auditResult.score, 0);
    assert.equal(auditResult.details.type, "table");
    assert.equal(auditResult.details.items.length, 1);
    assert.match(auditResult.details.items[0].node.selector, /#cta$/);

    const bigScreenshot = runnerResult.artifacts.BigScreenshot;
    assert.ok(bigScreenshot?.screenshot?.length > 0);
    assert.ok(bigScreenshot.contentWidth > 0 && bigScreenshot.contentHeight > 0);

    const nonOccluded = runnerResult.artifacts.NonOccludedAnchorElements;
    const selectors = nonOccluded.map((item) => item.node.selector);
    assert.ok(selectors.some((s) => s.includes("plain")));
    assert.ok(selectors.some((s) => s.includes("cta")));
    assert.ok(!selectors.some((s) => s.includes("role-btn")));
    assert.ok(!selectors.some((s) => s.includes("img-link")));
    assert.ok(!selectors.some((s) => s.includes("occluded")));
  } finally {
    await chrome.kill();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Lighthouse CLI runs cleanly with --config-path=./audit/config.js from repo root", async () => {
  const chromePath = findChromePath();
  assert.ok(chromePath, "Expected local Chrome/Chromium executable");

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><html lang="en"><body><a href="/next">Next Page</a></body></html>'
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "lh-cli-"));
  const reportPath = path.join(tmpDir, "report.json");
  const repoRoot = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    ".."
  );
  const lighthouseBin = path.join(
    repoRoot,
    "node_modules",
    "lighthouse",
    "cli",
    "index.js"
  );

  try {
    await execFileAsync(
      process.execPath,
      [
        lighthouseBin,
        `http://127.0.0.1:${port}/`,
        "--config-path=./audit/config.js",
        "--only-categories=custom_ally",
        "--output=json",
        `--output-path=${reportPath}`,
        "--quiet",
        '--chrome-flags=--headless --no-sandbox --disable-gpu',
      ],
      {
        cwd: repoRoot,
        env: { ...process.env, CHROME_PATH: chromePath },
      }
    );

    const report = JSON.parse(await readFile(reportPath, "utf8"));
    assert.equal(report.runtimeError, undefined);
    assert.ok(report.audits["anchor-looks-like-a-button"]);
    assert.equal(
      report.audits["anchor-looks-like-a-button"].errorMessage,
      undefined
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});
