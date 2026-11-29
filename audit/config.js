import NonOccludedAnchorElements from "./gatherer.js";
import BigScreenshot from "./big-screenshot-gatherer.js";
import AnchorLooksLikeAButtonAudit from "./anchor-looks-like-a-button.js";

export default {
  extends: "lighthouse:default",
  artifacts: [
    {
      id: "NonOccludedAnchorElements",
      gatherer: NonOccludedAnchorElements,
    },
    {
      id: "BigScreenshot",
      gatherer: BigScreenshot,
    },
  ],
  audits: [AnchorLooksLikeAButtonAudit],
  categories: {
    custom_ally: {
      title: "ML A11Y Metrics",
      description: "A11Y Metrics done by ML.",
      auditRefs: [
        // When we add more custom audits, `weight` controls how they're averaged together.
        { id: "anchor-looks-like-a-button", weight: 1 },
      ],
    },
  },
};
