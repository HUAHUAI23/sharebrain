import { describe, expect, test } from "bun:test";

import { extractDocumentLinkTargets } from "./indexer.service";

describe("extractDocumentLinkTargets", () => {
  test("extracts stable document URLs from rich text links, deduplicating is left to the sync boundary", () => {
    const targetId = "6c0dcf7b-c31f-4d61-9a73-d54cc2ba6e88";
    expect(extractDocumentLinkTargets([
      { type: "a", url: `/documents/${targetId}` },
      { type: "a", href: `https://sharebrain.local/projects/abc?documentId=${targetId}&moduleId=knowledge` },
      { type: "p", children: [{ text: targetId }] },
      { type: "img", url: "https://example.com/image.png" },
    ])).toEqual([
      { href: `/documents/${targetId}`, targetId },
      { href: `https://sharebrain.local/projects/abc?documentId=${targetId}&moduleId=knowledge`, targetId },
    ]);
  });
});
