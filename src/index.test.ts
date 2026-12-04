import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";

test("renders inline dollar math next to CJK prose and punctuation", async () => {
  const dom = parseHTML("<!doctype html><html><body></body></html>");
  Object.defineProperty(dom.document, "compatMode", { value: "CSS1Compat" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLAnchorElement: dom.window.HTMLAnchorElement,
    HTMLImageElement: dom.window.HTMLImageElement,
    HTMLPreElement: dom.window.HTMLPreElement,
    getComputedStyle: dom.window.getComputedStyle,
  });
  const { renderMarkdown } = await import("./index.js");
  const target = document.createElement("div");

  await renderMarkdown("中$A$，中$B$–$C$、", target);

  expect(target.querySelectorAll(".katex")).toHaveLength(3);
});

test("display math directly after a paragraph line interrupts the paragraph", async () => {
  const { renderMarkdown } = await import("./index.js");
  const target = document.createElement("div");

  await renderMarkdown("If\n\\[\nt_{\\rm AR}=a_{\\rm AR}+b_{\\rm AR}T,\\qquad\nt_{\\rm AG}=a_{\\rm AG}+b_{\\rm AG}T,\n\\]\nthen their difference is\n$$\n\\Delta t=(a_{\\rm AR}-a_{\\rm AG})T.\n$$\nso the gap grows with T.", target);

  expect(target.querySelectorAll(".katex-display")).toHaveLength(2);
  expect([...target.querySelectorAll("p")].map(paragraph => paragraph.textContent)).toEqual(["If", "then their difference is", "so the gap grows with T."]);
});

test("escaped brackets inside a paragraph stay literal text", async () => {
  const { renderMarkdown } = await import("./index.js");
  const target = document.createElement("div");

  await renderMarkdown("see\n\\[not math] here", target);

  expect(target.querySelectorAll(".katex")).toHaveLength(0);
  expect(target.textContent).toContain("[not math] here");
});

test("highlights Python, C++, CUDA, Rust, SQL, and TSX code blocks", async () => {
  const { renderMarkdown } = await import("./index.js");
  const target = document.createElement("div");

  await renderMarkdown([
    "```python\ndef add(a: int, b: int) -> int:\n    return a + b\n```",
    "```py\nx = [i for i in range(10)]\n```",
    "```cpp\nint main() { return 0; }\n```",
    "```cuda\n__global__ void kernel(float* x) { x[0] = 1.0f; }\n```",
    "```rust\nfn main() { let x = 42; }\n```",
    "```sql\nSELECT id FROM items WHERE active = 1;\n```",
    "```tsx\nexport const View = () => <div className=\"a\">{1}</div>;\n```",
  ].join("\n\n"), target);

  for (const selector of [
    "code.language-python .token.keyword",
    "code.language-python .token.function",
    "code.language-cpp .token.keyword",
    "code.language-cuda .token.keyword",
    "code.language-rust .token.keyword",
    "code.language-sql .token.keyword",
    "code.language-tsx .token.keyword",
  ]) {
    expect(target.querySelector(selector)).not.toBeNull();
  }
});

test("pre code stylesheet resets inline code error tint", async () => {
  const css = await Bun.file(new URL("./style.css", import.meta.url)).text();
  expect(css).toMatch(/\.note-renderer pre code\s*\{[^}]*color:\s*var\(--note-renderer-code-text,\s*#ccc\)/);
});
