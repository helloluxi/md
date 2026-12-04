import DOMPurify from "dompurify";
import katex, { type KatexOptions } from "katex";
import { Marked, type Token } from "marked";
import markedAlert from "marked-alert";
import markedFootnote from "marked-footnote";
import { gfmHeadingId } from "marked-gfm-heading-id";
import mermaid from "mermaid";
import Prism from "prismjs";
import "prismjs/components/prism-bash.js";
import "prismjs/components/prism-c.js";
import "prismjs/components/prism-cpp.js";
import "prismjs/components/prism-csharp.js";
import "prismjs/components/prism-cmake.js";
import "prismjs/components/prism-csv.js";
import "prismjs/components/prism-diff.js";
import "prismjs/components/prism-docker.js";
import "prismjs/components/prism-glsl.js";
import "prismjs/components/prism-go.js";
import "prismjs/components/prism-graphql.js";
import "prismjs/components/prism-http.js";
import "prismjs/components/prism-ini.js";
import "prismjs/components/prism-java.js";
import "prismjs/components/prism-jq.js";
import "prismjs/components/prism-json.js";
import "prismjs/components/prism-jsx.js";
import "prismjs/components/prism-kotlin.js";
import "prismjs/components/prism-latex.js";
import "prismjs/components/prism-llvm.js";
import "prismjs/components/prism-lua.js";
import "prismjs/components/prism-makefile.js";
import "prismjs/components/prism-markdown.js";
import "prismjs/components/prism-matlab.js";
import "prismjs/components/prism-nasm.js";
import "prismjs/components/prism-nix.js";
import "prismjs/components/prism-objectivec.js";
import "prismjs/components/prism-opencl.js";
import "prismjs/components/prism-perl.js";
import "prismjs/components/prism-markup-templating.js";
import "prismjs/components/prism-php.js";
import "prismjs/components/prism-powershell.js";
import "prismjs/components/prism-protobuf.js";
import "prismjs/components/prism-python.js";
import "prismjs/components/prism-r.js";
import "prismjs/components/prism-regex.js";
import "prismjs/components/prism-ruby.js";
import "prismjs/components/prism-rust.js";
import "prismjs/components/prism-scala.js";
import "prismjs/components/prism-scss.js";
import "prismjs/components/prism-shell-session.js";
import "prismjs/components/prism-sql.js";
import "prismjs/components/prism-swift.js";
import "prismjs/components/prism-toml.js";
import "prismjs/components/prism-typescript.js";
import "prismjs/components/prism-tsx.js";
import "prismjs/components/prism-verilog.js";
import "prismjs/components/prism-wgsl.js";
import "prismjs/components/prism-yaml.js";
import "prismjs/components/prism-zig.js";

if (Prism.languages.cpp && !Prism.languages.cuda) {
  Prism.languages.cuda = Prism.languages.cpp;
}

type SourceToken = Token & {
  items?: SourceToken[];
  lineStart?: number;
  lineEnd?: number;
};

export type SourceLines = false | "zero-based" | "one-based";

export interface CodeBlockToolbarContext {
  /** Zero-based position among rendered code blocks in this render. */
  index: number;
  /** Normalized language name, so aliases such as `sh` are reported as `bash`. */
  language: string;
  /** Code source captured before highlighting or rendering. */
  source: string;
  /** Renderer-owned wrapper containing the toolbar and rendered content. */
  block: HTMLElement;
  /** The `pre` element, or the Mermaid holder after diagram rendering. */
  content: HTMLElement;
}

export interface ResourceRenderContext<T extends HTMLAnchorElement | HTMLImageElement> {
  /** Sanitized element, before host customization. */
  element: T;
  /** Sanitized destination as authored, before baseUrl resolution. */
  destination: string;
  /** Destination after the renderer's optional baseUrl resolution. */
  resolvedDestination: string;
}

export interface RenderOptions {
  /** Adds source positions to rendered block, list-item, and table-row elements. */
  sourceLines?: SourceLines;
  /** A stable prefix for generated heading and footnote ids. */
  headingIdPrefix?: string;
  /** Resolves relative URLs after sanitization; it never installs navigation behavior. */
  baseUrl?: string | URL;
  /** KaTeX macros owned by the calling application's Markdown dialect. */
  katexMacros?: KatexOptions["macros"];
  /** The Mermaid palette is derived from these CSS variables when present. */
  theme?: "light" | "dark" | "auto";
  /** Shows copy buttons for rendered code blocks. Defaults to true. */
  codeCopyButton?: boolean;
  /** Supplies host-owned buttons for the right side of each code-block toolbar. */
  codeBlockToolbarButtons?: (context: CodeBlockToolbarContext) => readonly HTMLButtonElement[];
  /** Trusted host customization after sanitization. Return a replacement or mutate the element. */
  renderLink?: (context: ResourceRenderContext<HTMLAnchorElement>) => Node | void;
  /** Trusted host customization; the default remains an ordinary Markdown image. */
  renderImage?: (context: ResourceRenderContext<HTMLImageElement>) => Node | void;
}

export interface RenderResult {
  /** Number of block nodes receiving source metadata. */
  sourceLineNodes: number;
  /** Number of Mermaid blocks queued for rendering. */
  mermaidBlocks: number;
}

const INLINE_DOLLAR_MATH = /^(\${1,2})(?!\$)((?:\\.|[^\\\n])*?(?:\\.|[^\\\n$]))\1(?=[\s\p{P}]|$)/u;
// A display delimiter may share its line with TeX. Stop at the first
// unescaped pair so adjacent formulas remain separate Markdown tokens.
const DISPLAY_DOLLAR_MATH = /^(\$\$)(?!\$)((?:\\[^]|[^\\$\n]|\$(?!\$)|\n(?![ \t]*\n))+?)\$\$[ \t]*(?:\n|$)/;
const BLOCK_DOLLAR_MATH = /^(\${1,2})\n((?:\\[^]|[^\\])+?)\n\1(?:\n|$)/;
const INLINE_BACKSLASH_MATH = /^\\\(([^\n]+?)\\\)/;
const BLOCK_BACKSLASH_MATH = /^\\\[\n?((?:\\[^]|[^\\])+?)\n?\\\](?:\n|$)/;
let renderSequence = 0;
let mermaidSequence = 0;

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function mathPlaceholder(text: string, display: boolean): string {
  const tag = display ? "div" : "span";
  return `<${tag} class="note-renderer-math" data-display="${display}">${escapeHtml(text)}</${tag}>`;
}

function isEscaped(source: string, offset: number): boolean {
  let backslashes = 0;
  while (source[offset - backslashes - 1] === "\\") backslashes += 1;
  return backslashes % 2 === 1;
}

function lineStartMathOffset(source: string, delimiter: string, ...patterns: RegExp[]): number | undefined {
  for (let offset = source.indexOf(delimiter); offset >= 0; offset = source.indexOf(delimiter, offset + 1)) {
    if ((offset === 0 || source[offset - 1] === "\n") && patterns.some(pattern => pattern.test(source.slice(offset)))) return offset;
  }
  return undefined;
}

function mathExtensions() {
  return {
    extensions: [
      {
        name: "noteRendererInlineDollarMath",
        level: "inline" as const,
        start(source: string) {
          for (let offset = source.indexOf("$"); offset >= 0; offset = source.indexOf("$", offset + 1)) {
            if (!isEscaped(source, offset) && INLINE_DOLLAR_MATH.test(source.slice(offset))) return offset;
          }
          return undefined;
        },
        tokenizer(source: string) {
          const match = INLINE_DOLLAR_MATH.exec(source);
          return match ? { type: "noteRendererInlineDollarMath", raw: match[0], text: match[2].trim(), display: match[1].length === 2 } : undefined;
        },
        renderer(token: { text: string; display: boolean }) {
          return mathPlaceholder(token.text, token.display);
        },
      },
      {
        name: "noteRendererBlockDollarMath",
        level: "block" as const,
        start(source: string) {
          return lineStartMathOffset(source, "$", DISPLAY_DOLLAR_MATH, BLOCK_DOLLAR_MATH);
        },
        tokenizer(source: string) {
          const match = DISPLAY_DOLLAR_MATH.exec(source) ?? BLOCK_DOLLAR_MATH.exec(source);
          return match ? { type: "noteRendererBlockDollarMath", raw: match[0], text: match[2].trim(), display: match[1].length === 2 } : undefined;
        },
        renderer(token: { text: string; display: boolean }) {
          return `${mathPlaceholder(token.text, token.display)}\n`;
        },
      },
      {
        name: "noteRendererInlineBackslashMath",
        level: "inline" as const,
        start(source: string) {
          const index = source.indexOf("\\(");
          return index < 0 ? undefined : index;
        },
        tokenizer(source: string) {
          const match = INLINE_BACKSLASH_MATH.exec(source);
          return match ? { type: "noteRendererInlineBackslashMath", raw: match[0], text: match[1], display: false } : undefined;
        },
        renderer(token: { text: string; display: boolean }) {
          return mathPlaceholder(token.text, token.display);
        },
      },
      {
        name: "noteRendererBlockBackslashMath",
        level: "block" as const,
        start(source: string) {
          return lineStartMathOffset(source, "\\[", BLOCK_BACKSLASH_MATH);
        },
        tokenizer(source: string) {
          const match = BLOCK_BACKSLASH_MATH.exec(source);
          return match ? { type: "noteRendererBlockBackslashMath", raw: match[0], text: match[1].trim(), display: true } : undefined;
        },
        renderer(token: { text: string; display: boolean }) {
          return `${mathPlaceholder(token.text, token.display)}\n`;
        },
      },
      {
        name: "noteRendererGitHubMath",
        level: "inline" as const,
        start(source: string) {
          const index = source.indexOf("$`");
          return index < 0 ? undefined : index;
        },
        tokenizer(source: string) {
          const match = /^\$`([^\n]*?)`\$/.exec(source);
          return match ? { type: "noteRendererGitHubMath", raw: match[0], text: match[1], display: false } : undefined;
        },
        renderer(token: { text: string; display: boolean }) {
          return mathPlaceholder(token.text, token.display);
        },
      },
    ],
  };
}

function recordSourceLines(tokens: SourceToken[]): SourceToken[] {
  let line = 0;
  for (const token of tokens) {
    const raw = token.raw ?? "";
    const body = raw.replace(/\n+$/, "");
    token.lineStart = line;
    token.lineEnd = line + (body.match(/\n/g)?.length ?? 0);
    line += raw.match(/\n/g)?.length ?? 0;
  }
  return tokens;
}

function sourceLine(line: number, mode: SourceLines): string {
  return String(mode === "one-based" ? line + 1 : line);
}

function setSourceRange(element: Element, token: SourceToken, mode: SourceLines): void {
  element.setAttribute("data-source-line-start", sourceLine(token.lineStart ?? 0, mode));
  element.setAttribute("data-source-line-end", sourceLine(token.lineEnd ?? 0, mode));
}

function applySourceLines(target: HTMLElement, tokens: SourceToken[], mode: SourceLines): number {
  if (!mode) return 0;
  const blocks = tokens.filter(token => !["space", "footnote", "footnotes"].includes(token.type));
  const children = Array.from(target.children).filter(element => !element.classList.contains("footnotes"));
  let childIndex = 0;
  let sourceLineNodes = 0;
  for (const token of blocks) {
    const block = children[childIndex];
    if (!block) {
      if (token.type === "html") continue;
      return 0;
    }
    if (token.type === "html") {
      const tag = /^\s*<([a-z][a-z\d-]*)\b/i.exec(token.raw ?? "")?.[1]?.toUpperCase();
      if (!tag || block.tagName !== tag) continue;
    }
    setSourceRange(block, token, mode);
    if (token.type === "list") applyListItemLines(block, token, mode);
    if (token.type === "table") applyTableRowLines(block, token, mode);
    childIndex += 1;
    sourceLineNodes += 1;
  }
  return childIndex === children.length ? sourceLineNodes : 0;
}

function applyListItemLines(list: Element, token: SourceToken, mode: SourceLines): void {
  const items = token.items ?? [];
  const listItems = Array.from(list.children).filter(element => element.tagName === "LI");
  if (items.length !== listItems.length) return;
  let line = token.lineStart ?? 0;
  items.forEach((item, index) => {
    const raw = item.raw ?? "";
    const body = raw.replace(/\n+$/, "");
    listItems[index]!.setAttribute("data-source-line-start", sourceLine(line, mode));
    listItems[index]!.setAttribute("data-source-line-end", sourceLine(line + (body.match(/\n/g)?.length ?? 0), mode));
    line += raw.match(/\n/g)?.length ?? 0;
  });
}

function applyTableRowLines(table: Element, token: SourceToken, mode: SourceLines): void {
  table.querySelectorAll("tbody > tr").forEach((row, index) => {
    const line = (token.lineStart ?? 0) + 2 + index;
    row.setAttribute("data-source-line-start", sourceLine(line, mode));
    row.setAttribute("data-source-line-end", sourceLine(line, mode));
  });
}

function createParser(capture: (tokens: SourceToken[]) => void, headingIdPrefix: string): Marked {
  const parser = new Marked();
  parser.use({ gfm: true, breaks: false });
  parser.use(gfmHeadingId({ prefix: headingIdPrefix }));
  parser.use(markedAlert({ variants: ["note", "tip", "important", "warning", "caution"].map(type => ({ type, icon: "" })) }));
  parser.use(markedFootnote({ prefixId: `${headingIdPrefix}footnote-` }));
  parser.use(mathExtensions(), {
    hooks: {
      processAllTokens(tokens) {
        capture(recordSourceLines(tokens as SourceToken[]));
        return tokens;
      },
    },
    renderer: {
      checkbox({ checked }) {
        return `<span class="note-renderer-checkbox" data-checked="${checked}"></span> `;
      },
      code({ text, lang }) {
        const language = String(lang ?? "").trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
        if (language === "math") return `${mathPlaceholder(text, true)}\n`;
        return `<pre><code class="language-${escapeHtml(language)}">${escapeHtml(text)}</code></pre>`;
      },
    },
  });
  return parser;
}

function restoreCheckboxes(target: HTMLElement): void {
  target.querySelectorAll<HTMLElement>(".note-renderer-checkbox").forEach(marker => {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = marker.dataset.checked === "true";
    checkbox.disabled = true;
    checkbox.tabIndex = -1;
    checkbox.setAttribute("aria-hidden", "true");
    marker.closest("li")?.classList.add("task-list-item");
    marker.closest("li")?.parentElement?.classList.add("contains-task-list");
    marker.replaceWith(checkbox);
  });
}

function configureUrls(target: HTMLElement, headingIdPrefix: string, baseUrl?: string | URL): void {
  target.querySelectorAll<HTMLAnchorElement | HTMLImageElement>("a[href], img[src]").forEach(element => {
    const attribute = element instanceof HTMLAnchorElement ? "href" : "src";
    const value = element.getAttribute(attribute);
    if (!value) return;
    if (value.startsWith("#")) {
      const targetId = value.slice(1);
      if (!targetId.startsWith(headingIdPrefix) && target.querySelector(`#${CSS.escape(`${headingIdPrefix}${targetId}`)}`)) {
        element.setAttribute(attribute, `#${headingIdPrefix}${targetId}`);
      }
      return;
    }
    if (!baseUrl || /^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith("/")) return;
    try {
      element.setAttribute(attribute, new URL(value, baseUrl).href);
    } catch {
      // DOMPurify has already removed unsafe URL schemes. Preserve malformed relative values for host diagnostics.
    }
  });
}

function renderMath(target: HTMLElement, macros?: KatexOptions["macros"]): void {
  target.querySelectorAll<HTMLElement>(".note-renderer-math").forEach(placeholder => {
    try {
      katex.render(placeholder.textContent ?? "", placeholder, { displayMode: placeholder.dataset.display === "true", throwOnError: false, strict: false, macros });
    } catch {
      placeholder.classList.add("note-renderer-math-error");
    }
  });
}

const CODE_LANGUAGE_ALIASES: Record<string, string> = {
  "c#": "csharp",
  "c++": "cpp",
  cc: "cpp",
  console: "shell-session",
  cs: "csharp",
  cu: "cuda",
  cuh: "cuda",
  cxx: "cpp",
  dockerfile: "docker",
  hh: "cpp",
  hpp: "cpp",
  htm: "html",
  js: "javascript",
  jsonc: "json",
  jsonl: "json",
  make: "makefile",
  md: "markdown",
  mk: "makefile",
  objc: "objectivec",
  patch: "diff",
  proto: "protobuf",
  ps1: "powershell",
  pwsh: "powershell",
  py: "python",
  py3: "python",
  python3: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  tex: "latex",
  text: "none",
  plaintext: "none",
  txt: "none",
  ts: "typescript",
  yml: "yaml",
  zsh: "bash",
};

const CODE_LANGUAGE_LABELS: Record<string, string> = {
  bash: "Bash",
  c: "C",
  cmake: "CMake",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  csv: "CSV",
  cuda: "CUDA",
  diff: "Diff",
  docker: "Dockerfile",
  glsl: "GLSL",
  go: "Go",
  graphql: "GraphQL",
  html: "HTML",
  http: "HTTP",
  ini: "INI",
  java: "Java",
  javascript: "JavaScript",
  jq: "jq",
  json: "JSON",
  jsx: "JSX",
  kotlin: "Kotlin",
  latex: "LaTeX",
  llvm: "LLVM IR",
  lua: "Lua",
  makefile: "Makefile",
  markdown: "Markdown",
  markup: "Markup",
  matlab: "MATLAB",
  nasm: "NASM",
  nix: "Nix",
  none: "Text",
  objectivec: "Objective-C",
  opencl: "OpenCL",
  perl: "Perl",
  php: "PHP",
  powershell: "PowerShell",
  protobuf: "Protobuf",
  python: "Python",
  r: "R",
  regex: "Regex",
  ruby: "Ruby",
  rust: "Rust",
  scala: "Scala",
  scss: "SCSS",
  "shell-session": "Shell",
  sql: "SQL",
  swift: "Swift",
  toml: "TOML",
  tsx: "TSX",
  typescript: "TypeScript",
  verilog: "Verilog",
  wgsl: "WGSL",
  xml: "XML",
  yaml: "YAML",
  zig: "Zig",
};

function normalizeCodeLanguage(language: string): string {
  const value = language.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9#+.-]*$/.test(value) ? CODE_LANGUAGE_ALIASES[value] ?? value : "none";
}

function codeLanguageLabel(language: string): string {
  return CODE_LANGUAGE_LABELS[language] ?? language.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

type EnhancedCodeBlock = CodeBlockToolbarContext & { actions: HTMLElement };

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Clipboard permission can be denied even in a secure context.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}

function enhanceCodeBlocks(target: HTMLElement, copyButton: boolean): EnhancedCodeBlock[] {
  const blocks: EnhancedCodeBlock[] = [];
  target.querySelectorAll("pre > code").forEach(code => {
    const declaredClass = [...code.classList].find(name => name.startsWith("language-"));
    const language = normalizeCodeLanguage(declaredClass ? declaredClass.slice("language-".length) : "");
    for (const name of [...code.classList]) {
      if (name.startsWith("language-")) code.classList.remove(name);
    }
    code.classList.add(`language-${language}`);
    const pre = code.parentElement;
    if (!(pre instanceof HTMLPreElement)) return;
    pre.classList.add(`language-${language}`);
    pre.tabIndex = 0;
    const block = document.createElement("div");
    block.className = "note-renderer-code-block";
    block.dataset.language = language;
    const toolbar = document.createElement("div");
    toolbar.className = "note-renderer-code-block-toolbar";
    const label = document.createElement("span");
    label.className = "note-renderer-code-block-language";
    label.textContent = codeLanguageLabel(language);
    const actions = document.createElement("span");
    actions.className = "note-renderer-code-block-actions";
    if (copyButton) {
      const source = code.textContent ?? "";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "note-renderer-code-block-action note-renderer-copy";
      button.textContent = "Copy";
      button.setAttribute("aria-label", `Copy ${label.textContent} code`);
      button.setAttribute("aria-live", "polite");
      button.addEventListener("click", async () => {
        if (button.disabled) return;
        button.disabled = true;
        try {
          await copyText(source);
          button.textContent = "Copied";
        } catch {
          button.textContent = "Copy failed";
        }
        window.setTimeout(() => { button.textContent = "Copy"; button.disabled = false; }, 1200);
      });
      actions.append(button);
    }
    toolbar.append(label, actions);
    const lineStart = pre.getAttribute("data-source-line-start");
    if (lineStart !== null) {
      block.setAttribute("data-source-line-start", lineStart);
      block.setAttribute("data-source-line-end", pre.getAttribute("data-source-line-end") ?? "");
    }
    pre.before(block);
    block.append(toolbar, pre);
    blocks.push({ index: blocks.length, language, source: code.textContent ?? "", block, content: pre, actions });
  });
  return blocks;
}

function addCodeBlockToolbarButtons(
  blocks: EnhancedCodeBlock[],
  createButtons?: RenderOptions["codeBlockToolbarButtons"],
): void {
  if (!createButtons) return;
  for (const context of blocks) {
    const copy = context.actions.querySelector(".note-renderer-copy");
    for (const button of createButtons(context)) {
      button.classList.add("note-renderer-code-block-action");
      context.actions.insertBefore(button, copy);
    }
  }
}

function themeValue(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function mermaidIsDark(theme: NonNullable<RenderOptions["theme"]>): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  const explicitTheme = document.documentElement.dataset.theme || document.body.dataset.theme;
  if (explicitTheme === "dark" || explicitTheme === "light") return explicitTheme === "dark";
  const channels = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.map(Number);
  if (channels && channels.length >= 3) {
    const [red, green, blue] = channels.map(channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! < 0.45;
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function mermaidIsTopDownFlowchart(source: string): boolean {
  return /^[ \t]*(?:flowchart|graph)[ \t]+(?:TD|TB)\b/im.test(source);
}

function configureMermaid(theme: NonNullable<RenderOptions["theme"]>, source: string): void {
  const dark = mermaidIsDark(theme);
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    darkMode: dark,
    ...(mermaidIsTopDownFlowchart(source) ? { flowchart: { rankSpacing: 24 } } : {}),
    themeVariables: {
      background: themeValue("--note-renderer-background", dark ? "#0d1117" : "#ffffff"),
      primaryColor: themeValue("--note-renderer-surface", dark ? "#161b22" : "#f6f8fa"),
      primaryTextColor: themeValue("--note-renderer-text", dark ? "#e6edf3" : "#1f2328"),
      primaryBorderColor: themeValue("--note-renderer-accent", dark ? "#58a6ff" : "#0969da"),
      lineColor: themeValue("--note-renderer-muted", dark ? "#8b949e" : "#57606a"),
    },
  });
}

async function renderMermaid(blocks: EnhancedCodeBlock[], theme: NonNullable<RenderOptions["theme"]>): Promise<number> {
  const mermaidBlocks = blocks.filter(block => block.language === "mermaid");
  if (mermaidBlocks.length === 0) return 0;
  for (const [index, context] of mermaidBlocks.entries()) {
    configureMermaid(theme, context.source);
    const pre = context.content;
    const holder = document.createElement("div");
    holder.className = "note-renderer-mermaid";
    pre.before(holder);
    holder.append(pre);
    context.content = holder;
    try {
      const { svg, bindFunctions } = await mermaid.render(`note-renderer-mermaid-${++mermaidSequence}-${index}`, context.source);
      const diagram = document.createElement("div");
      diagram.className = "note-renderer-mermaid-diagram";
      diagram.setAttribute("role", "img");
      diagram.setAttribute("aria-label", "Mermaid diagram");
      diagram.innerHTML = svg;
      holder.replaceChildren(diagram);
      bindFunctions?.(diagram);
    } catch {
      holder.classList.add("note-renderer-mermaid-error");
      Prism.highlightAllUnder(holder);
    }
  }
  return mermaidBlocks.length;
}

// DOMPurify's default URI allowlist, plus `name.ext:12` file-and-line
// references such as `app.js:12` or `justfile:3:5`, which it would otherwise
// strip as an unknown scheme. Script schemes stay excluded.
const SAFE_URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$)|(?!(?:java|vb)script:|data:)[\w.-]+:\d+(?:[:-]\d+)*(?:#[\w-]*)?$)/i;

/** Renders canonical note Markdown into an existing browser element. */
export async function renderMarkdown(markdown: string, target: HTMLElement, options: RenderOptions = {}): Promise<RenderResult> {
  const sourceLines = options.sourceLines ?? false;
  const headingIdPrefix = options.headingIdPrefix ?? `note-renderer-${++renderSequence}-`;
  let tokens: SourceToken[] = [];
  const parser = createParser(captured => { tokens = captured; }, headingIdPrefix);
  const html = parser.parse(markdown, { async: false });
  target.classList.add("note-renderer");
  target.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "iframe", "object", "embed", "form", "fieldset", "legend", "label", "input", "button", "textarea", "select", "option", "optgroup", "datalist", "output", "svg", "math"],
    FORBID_ATTR: ["style", "srcdoc"],
    ADD_TAGS: ["details", "summary"],
    ALLOWED_URI_REGEXP: SAFE_URI,
  });
  const sourceLineNodes = applySourceLines(target, tokens, sourceLines);
  const resources = Array.from(target.querySelectorAll<HTMLAnchorElement | HTMLImageElement>('a[href], img[src]'), element => ({
    element, destination: element.getAttribute(element.tagName === 'A' ? 'href' : 'src') || '',
  }));
  configureUrls(target, headingIdPrefix, options.baseUrl);
  for (const { element, destination } of resources) {
    if (!target.contains(element)) continue;
    const replacement = element.tagName === 'A'
      ? options.renderLink?.({ element: element as HTMLAnchorElement, destination, resolvedDestination: element.getAttribute('href') || '' })
      : options.renderImage?.({ element: element as HTMLImageElement, destination, resolvedDestination: element.getAttribute('src') || '' });
    if (replacement && replacement !== element) element.replaceWith(replacement);
  }
  restoreCheckboxes(target);
  renderMath(target, options.katexMacros);
  const codeBlocks = enhanceCodeBlocks(target, options.codeCopyButton ?? true);
  const mermaidBlocks = await renderMermaid(codeBlocks, options.theme ?? "auto");
  Prism.highlightAllUnder(target);
  addCodeBlockToolbarButtons(codeBlocks, options.codeBlockToolbarButtons);
  return { sourceLineNodes, mermaidBlocks };
}
