import { Gatherer } from "lighthouse";
import { pageFunctions } from "lighthouse/core/lib/page-functions.js";

/* global document window HTMLAnchorElement getElementsInDocument getNodeDetails */

/**
 * Executed in the target page context to collect visible, non-occluded
 * text-only anchor elements along with document-relative bounding boxes.
 */
/* c8 ignore start */
export function collectNonOccludedAnchors() {
  const initialScrollX = window.scrollX;
  const initialScrollY = window.scrollY;

  function isPointVisible(element, px, py) {
    const stack = document.elementsFromPoint(px, py);
    if (stack.length === 0) {
      return false;
    }
    return stack[0] === element || element.contains(stack[0]);
  }

  function measureAnchorRect(el) {
    const initialRect = el.getBoundingClientRect();
    if (initialRect.width <= 0 || initialRect.height <= 0) {
      return null;
    }

    el.scrollIntoView({
      behavior: "auto",
      block: "center",
      inline: "center",
    });

    const { x, y, width, height } = el.getBoundingClientRect();
    if (width <= 0 || height <= 0) {
      return null;
    }

    const padX = Math.min(10, width / 4);
    const padY = Math.min(10, height / 4);
    const visible =
      isPointVisible(el, x + width / 2, y + height / 2) &&
      isPointVisible(el, x + padX, y + padY) &&
      isPointVisible(el, x + width - padX, y + padY) &&
      isPointVisible(el, x + padX, y + height - padY) &&
      isPointVisible(el, x + width - padX, y + height - padY);

    if (!visible) {
      return null;
    }

    const rawLeft = x + window.scrollX - 10;
    const rawTop = y + window.scrollY - 10;
    const left = Math.max(Math.floor(rawLeft), 0);
    const top = Math.max(Math.floor(rawTop), 0);
    const right = Math.ceil(rawLeft + width + 20);
    const bottom = Math.ceil(rawTop + height + 20);

    return {
      left,
      top,
      width: Math.max(right - left, 0),
      height: Math.max(bottom - top, 0),
    };
  }

  const allAnchors = getElementsInDocument("a");
  const textAnchors = allAnchors.filter((el) =>
    el.matches("a:not([role=button]):not(:has(img)):not(:has(button))")
  );

  const elementSummaries = [];
  for (const anchor of textAnchors) {
    const position = measureAnchorRect(anchor);
    if (!position || position.width <= 0 || position.height <= 0) {
      continue;
    }

    const nodeDetails = getNodeDetails(anchor);
    nodeDetails.newBoundingRect = position;

    elementSummaries.push({
      tagName: anchor.tagName,
      rel: anchor.getAttribute("rel") || "",
      href:
        anchor instanceof HTMLAnchorElement
          ? anchor.href
          : anchor.href?.baseVal || "",
      role: anchor.getAttribute("role") || "",
      name: anchor.getAttribute("name") || "",
      node: nodeDetails,
    });
  }

  window.scrollTo(initialScrollX, initialScrollY);
  return elementSummaries;
}
/* c8 ignore stop */

export class NonOccludedAnchorElements extends Gatherer {
  /** @type {import('lighthouse').LH.Gatherer.GathererMeta} */
  meta = {
    supportedModes: ["snapshot", "navigation"],
  };

  /**
   * @param {import('lighthouse').LH.Gatherer.Context} passContext
   */
  async getArtifact(passContext) {
    return passContext.driver.executionContext.evaluate(
      collectNonOccludedAnchors,
      {
        args: [],
        useIsolation: true,
        deps: [
          pageFunctions.getElementsInDocument,
          pageFunctions.getNodeDetails,
        ],
      }
    );
  }
}

export default NonOccludedAnchorElements;
