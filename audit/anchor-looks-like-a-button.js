import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Audit } from "lighthouse";
import * as tf from "@tensorflow/tfjs";
import sharp from "sharp";

const AUDIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL_PATH = path.join(AUDIT_DIR, "model", "model.json");
const CLASS_LABELS = ["Button", "Text Link"];
const modelCache = new Map();

/**
 * Loads a TensorFlow.js LayersModel and its binary weight shards from disk
 * without requiring @tensorflow/tfjs-node native bindings.
 */
export async function loadButtonClassifierModel(
  modelPath = DEFAULT_MODEL_PATH
) {
  const resolvedPath = path.resolve(modelPath);
  if (modelCache.has(resolvedPath)) {
    return modelCache.get(resolvedPath);
  }

  const loadPromise = (async () => {
    await tf.ready();
    const rawJson = await readFile(resolvedPath, "utf8");
    const modelJson = JSON.parse(rawJson);
    const modelDir = path.dirname(resolvedPath);
    const manifest = modelJson.weightsManifest || [];

    const weightSpecs = [];
    const shardBuffers = [];
    for (const group of manifest) {
      weightSpecs.push(...(group.weights || []));
      for (const relPath of group.paths || []) {
        shardBuffers.push(await readFile(path.join(modelDir, relPath)));
      }
    }

    const combined = Buffer.concat(shardBuffers);
    const weightData = combined.buffer.slice(
      combined.byteOffset,
      combined.byteOffset + combined.byteLength
    );

    return tf.loadLayersModel({
      load: async () => ({
        modelTopology: modelJson.modelTopology,
        format: modelJson.format,
        generatedBy: modelJson.generatedBy,
        convertedBy: modelJson.convertedBy,
        weightSpecs,
        weightData,
      }),
    });
  })().catch((err) => {
    modelCache.delete(resolvedPath);
    throw err;
  });

  modelCache.set(resolvedPath, loadPromise);
  return loadPromise;
}

/**
 * Clamps a CSS-pixel bounding rect into valid screenshot pixel extract bounds.
 */
export function computeExtractRegion(
  rect,
  scaleX,
  scaleY,
  imageWidth,
  imageHeight
) {
  if (
    !rect ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    scaleX <= 0 ||
    scaleY <= 0
  ) {
    return null;
  }

  const left = Math.max(0, Math.floor(rect.left * scaleX));
  const top = Math.max(0, Math.floor(rect.top * scaleY));
  if (left >= imageWidth || top >= imageHeight) {
    return null;
  }

  const width = Math.min(Math.ceil(rect.width * scaleX), imageWidth - left);
  const height = Math.min(Math.ceil(rect.height * scaleY), imageHeight - top);
  if (width <= 0 || height <= 0) {
    return null;
  }

  return { left, top, width, height };
}

/**
 * Classifies an element PNG buffer as "Button" or "Text Link".
 */
export async function classifyImage(model, imageBuffer) {
  const { data, info } = await sharp(imageBuffer)
    .removeAlpha()
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const scores = tf.tidy(() => {
    const decoded = tf.tensor3d(
      Float32Array.from(data),
      [info.height, info.width, info.channels],
      "float32"
    );
    const resized = tf.image.resizeBilinear(decoded, [256, 256]);
    const batched = resized.div(255.0).expandDims(0);
    const prediction = model.predict(batched);
    const probabilities = prediction.softmax();
    return Array.from(probabilities.dataSync());
  });

  const maxScore = Math.max(...scores);
  const maxIdx = scores.indexOf(maxScore);

  return {
    classname: CLASS_LABELS[maxIdx] || "Text Link",
    score: maxScore,
  };
}

function resolveScale(fullPageScreenshot, metadata) {
  const dpr = fullPageScreenshot.devicePixelRatio || 1;
  const scaleX =
    fullPageScreenshot.contentWidth > 0 && metadata.width > 0
      ? metadata.width / fullPageScreenshot.contentWidth
      : dpr;
  const scaleY =
    fullPageScreenshot.contentHeight > 0 && metadata.height > 0
      ? metadata.height / fullPageScreenshot.contentHeight
      : dpr;
  return { scaleX, scaleY };
}

export class AnchorLooksLikeAButtonAudit extends Audit {
  static get meta() {
    return {
      id: "anchor-looks-like-a-button",
      title: "Anchor elements look like links",
      failureTitle: "Anchor elements look like buttons",
      description:
        "Links should look like links and buttons should look like buttons.",
      requiredArtifacts: [
        "AnchorElements",
        "NonOccludedAnchorElements",
        "BigScreenshot",
      ],
    };
  }

  static async audit(artifacts, context) {
    const headings = [
      {
        key: "node",
        valueType: "node",
        label: "Failing Elements",
      },
      {
        key: "suggestion",
        valueType: "text",
        label: "Suggestion",
      },
    ];

    const fullPageScreenshot = artifacts.BigScreenshot;
    const nonOccludedAnchorElements =
      artifacts.NonOccludedAnchorElements || [];
    const anchorElements = artifacts.AnchorElements || [];

    if (
      !fullPageScreenshot?.screenshot ||
      nonOccludedAnchorElements.length === 0
    ) {
      return {
        score: 1,
        displayValue: "Found 0 anchors that look like buttons",
        details: Audit.makeTableDetails(headings, []),
      };
    }

    const anchorMap = new Map();
    for (const anchorElement of anchorElements) {
      if (anchorElement?.node?.devtoolsNodePath) {
        anchorMap.set(anchorElement.node.devtoolsNodePath, anchorElement.node);
      }
    }

    const rawBase64 = fullPageScreenshot.screenshot.replace(
      /^data:image\/(jpeg|png|webp);base64,/,
      ""
    );
    const screenshot = sharp(Buffer.from(rawBase64, "base64"));
    const metadata = await screenshot.metadata();
    const { scaleX, scaleY } = resolveScale(fullPageScreenshot, metadata);

    const saveDebugImages =
      Boolean(context?.options?.saveDebugImages) ||
      process.env.SAVE_DEBUG_IMAGES === "1";
    const debugImagesDir =
      context?.options?.debugImagesDir || path.join(AUDIT_DIR, "images");

    if (saveDebugImages) {
      await mkdir(debugImagesDir, { recursive: true });
      await screenshot
        .clone()
        .png()
        .toFile(path.join(debugImagesDir, "screenshot.png"));
    }

    const model = await loadButtonClassifierModel(context?.options?.modelPath);
    const buttonsOnPage = [];

    for (const anchorElement of nonOccludedAnchorElements) {
      const region = computeExtractRegion(
        anchorElement?.node?.newBoundingRect,
        scaleX,
        scaleY,
        metadata.width || 0,
        metadata.height || 0
      );
      if (!region) {
        continue;
      }

      const crop = screenshot.clone().extract(region);
      const imageBuffer = await crop.png().toBuffer();
      const { classname } = await classifyImage(model, imageBuffer);

      if (saveDebugImages) {
        const safeId = String(anchorElement.node?.lhId || "anchor").replace(
          /[^a-zA-Z0-9_-]/g,
          "_"
        );
        await sharp(imageBuffer)
          .png()
          .toFile(path.join(debugImagesDir, `${safeId}-${classname}.png`));
      }

      if (classname === "Button") {
        buttonsOnPage.push(anchorElement);
      }
    }

    const failingItems = buttonsOnPage.map((button) => {
      const matchedNode =
        anchorMap.get(button.node?.devtoolsNodePath) || button.node;
      return {
        node: Audit.makeNodeItem(matchedNode),
        suggestion:
          "People might confuse this link with a button. Consider changing the style of the link to make it look like a link.",
      };
    });

    return {
      score: buttonsOnPage.length > 0 ? 0 : 1,
      displayValue: `Found ${buttonsOnPage.length} anchors that look like buttons`,
      details: Audit.makeTableDetails(headings, failingItems),
    };
  }
}

export default AnchorLooksLikeAButtonAudit;
