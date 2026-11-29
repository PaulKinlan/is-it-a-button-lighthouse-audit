import { Gatherer } from "lighthouse";

/* global window */

/* c8 ignore start */
function getDevicePixelRatio() {
  return window.devicePixelRatio || 1;
}
/* c8 ignore stop */

export class BigScreenshot extends Gatherer {
  /** @type {import('lighthouse').LH.Gatherer.GathererMeta} */
  meta = {
    supportedModes: ["snapshot", "timespan", "navigation"],
  };

  /**
   * @param {import('lighthouse').LH.Gatherer.Context} passContext
   */
  async getArtifact(passContext) {
    const session = passContext.driver.defaultSession;
    const [layoutMetrics, devicePixelRatio] = await Promise.all([
      session.sendCommand("Page.getLayoutMetrics"),
      passContext.driver.executionContext.evaluate(getDevicePixelRatio, {
        args: [],
        useIsolation: true,
      }),
    ]);

    const contentWidth = Math.ceil(
      layoutMetrics.cssContentSize?.width ||
        layoutMetrics.cssVisualViewport?.clientWidth ||
        0
    );
    const contentHeight = Math.ceil(
      layoutMetrics.cssContentSize?.height ||
        layoutMetrics.cssVisualViewport?.clientHeight ||
        0
    );

    const captureParams = {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
    };

    if (contentWidth > 0 && contentHeight > 0) {
      captureParams.clip = {
        x: 0,
        y: 0,
        width: contentWidth,
        height: contentHeight,
        scale: 1,
      };
    }

    const { data } = await session.sendCommand(
      "Page.captureScreenshot",
      captureParams
    );

    return {
      screenshot: data,
      devicePixelRatio,
      contentWidth,
      contentHeight,
    };
  }
}

export default BigScreenshot;
