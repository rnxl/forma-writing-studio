# Forma

A free, browser-based writing studio with a compact charcoal workspace. Rewriting runs on the user's device; there are no subscriptions, ads, or cloud inference calls.

## Run or host the website

The repository includes a ready-to-host static website: root `index.html`, the complete `assets/` folder, `favicon.svg`, and `_headers`. These generated files work on an ordinary static host without compiling TypeScript or running Node. Upload them together, preserving the folder structure. `_headers` configures headers on hosts that support that file, including Cloudflare Pages.

Serve through HTTPS or localhost. WebGPU needs a secure browser context; opening `index.html` with `file://` is not a supported preview. No API key, Node server, or cloud inference is needed in production. The Qwen worker and runtime load on demand, and model weights download only when requested in the app.

### Edit and rebuild

Edit the source template at `static-app/index.html`, the React entry at `main.tsx`, and the editor code under `app/`, `components/`, and `lib/`. The root `index.html` is generated output, so manual edits there will be replaced. `public/favicon.svg` supplies the source icon. The `build/` folder contains Sites tooling, not a ready-to-host website.

With Node 22.13+ and pnpm 11.25 installed:

```sh
pnpm install --frozen-lockfile
pnpm dev:static
```

`dev:static` runs the editable source. Open the localhost URL printed by Vite. To rebuild and preview the production files:

```sh
pnpm build:static
pnpm test:static
pnpm preview:static
```

`build:static` runs the static build script: it builds `static-dist/`, then refreshes the committed root `index.html`, `assets/`, `favicon.svg`, and `_headers`. `test:static` checks both copies on a plain HTTP server at root and nested paths, including lazy modules and worker assets. `preview:static` serves `static-dist/`. Commit the refreshed generated files **with every source change** so a host that skips compilation receives the current version. Older hashed root assets are retained for tabs opened before an update.

You can also upload the **contents of `static-dist/`** as a complete standalone deployment. Relative asset paths support hosting in a subdirectory. Do not upload only the source template or point a plain static host at `main.tsx`: browsers need the generated HTML and JavaScript assets. The static build reuses the same editor and rewriting code as the Sites version.

### Cloudflare Pages

For deployment directly from the committed files, choose framework **None**, leave the build command blank, and select the repository root as the output directory (`/` or the root selection accepted by the dashboard). Leave the project root directory at the repository root. If the dashboard requires a build command, `exit 0` is a no-op alternative described in Cloudflare's [static HTML guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/). Cloudflare also documents the blank-command option in its [build configuration guide](https://developers.cloudflare.com/pages/configuration/build-configuration/).

Alternatively, have Cloudflare compile the source: use framework **None**, build command `pnpm build:static`, and output directory `static-dist`. This path needs the project's Node and pnpm versions. Both approaches serve the same browser-local app; neither needs a Cloudflare Worker or server-side rendering.

## Current functionality

- Browser AI rewriting by default, with an explicit Quick cleanup mode for limited phrase edits.
- Protected phrases, quotations, citations, URLs, and code spans, including during selection editing.
- Editable original and result panes, word-level change comparison, and approximate writing statistics.
- Browser-local autosave, 25 revision snapshots, recovery of active drafts when restoring history, and up to 20 saved voice profiles.
- Plain text / Markdown import, original or revision download, and clipboard copying.
- Keyboard shortcuts, accessible dialogs, and responsive desktop/mobile layouts.
- Persistent editor customization: font family and size, density, accent color, focus mode, and optional writing insights.
- Rewrite customization: tone, editing depth, reconstruction strategy, a short custom brief, a voice sample, and US/UK/original spelling.

## Browser language model

For a document or selection with at least 12 editable words, output with less than 5% wording change is rejected before optional typos are applied. The previous result stays intact, and the error suggests Auto mode or a different brief. This prevents unchanged text being presented as a completed rewrite; it does not prove factual or stylistic quality.

The Browser AI engine uses WebLLM 0.2.86 in a dedicated worker with Qwen3 4B or 8B quantized weights. The selected engine and model persist across visits; refreshes and unloading never silently select phrase editing. Model files download only after clicking **Download & load Qwen3**, from Hugging Face and MLC GitHub. Cached weights may survive reloads; loading a model is always explicit. Inference and drafts stay in the browser. No API key or AI service connection is needed.

Deep rewrite requests new sentence openings, clause order, and rhythm from the source meaning. Balanced rewriting keeps more useful wording. Automatic mode allows at most one extra attempt per section for a near-copy or invalid draft; substantial rewrites can finish in one pass even when their opening words match. One-pass mode makes one model call per section and still rejects invalid output. A factually valid but lighter revision remains available after bounded retries and is explicitly labeled Limited revision when it misses the requested depth. Near-unchanged output is rejected instead of being passed off as a rewrite. Reconstruction instructions follow JSON-quoted source in the user message. The displayed Editable wording changed figure compares editable words; it is neither a detector score nor a guarantee of fidelity. Protected text is excluded. Retained wording or sentence openings are disclosed instead of claiming a successful transformation. Validation feedback targets the actual retry failure: invented numbers, missing markers, formatting, length, or incomplete output. Proven numbering on exact source headings and exact adjacent numeric reference echoes are normalized; unsupported factual numbers still fail.

This requires WebGPU, shader-f16, and sufficient graphics memory (roughly 3.4 GB for 4B or 5.7 GB for 8B, plus browser overhead). Estimates are GPU memory, not download sizes. Actual device compatibility, generation quality, and speed vary. The initial multi-GB download needs a network connection. The small phrase editor remains available without model loading.

Browser AI groups adjacent prose paragraphs into bounded passages (headings, lists, and protected blocks remain boundaries), processes up to 6,000 words / 45,000 characters, carries a short continuity context, and accepts an 800-character style example (a bounded excerpt enters each prompt). This is inference with pretrained weights and custom instructions, not training new model weights. Protected spans use verified placeholders, with bounded reference excerpts to retain their meaning in context. Empty, truncated, missing-placeholder, reordered-placeholder, new-digit, and extreme length-change outputs are rejected without saving a partial rewrite. These checks do not establish semantic equivalence; every output needs human review.

An optional typo pass attempts an internal letter swap with probability 0.0001 per eligible word from a small lowercase allowlist, capped at two per run. It is off by default, excludes protected content, saves its random seed, and discloses applied changes. It does not intentionally damage grammar. The probability is per eligible word, not every word in an essay.

Forma has no AI detector score and cannot promise that a rewrite passes any detector. The phrase editor uses explicit English phrase rules and supports up to 2,000 words / 20,000 characters.

## Development

Node 22.13+ and pnpm 11.25 are used. The framework is React with the supplied Sites Vinext integration. The model runtime, worker, and model configuration panel load on demand. A lightweight typed client talks to the pinned WebLLM 0.2.86 worker protocol, keeping its large runtime out of the main-thread bundle. Loading inspects existing model caches without network requests and requests persistent cache storage only on an explicit load action. Ready models remain loaded between rewrites; reloads reuse cached files but still require GPU preparation. Unused starter UI components and their dependencies have been removed.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The development server listens on port 5173.

## Validation

```sh
pnpm test
pnpm typecheck
pnpm build
```

The existing Sites workflow is unchanged: `pnpm dev` and `pnpm build` use the supplied Vinext integration, and Sites publishing uses the identity in `.openai/hosting.json`. Preserve that identity. The standalone static commands above are a separate hosting option. No runtime secrets are needed. Build/type checks and UI tests do not validate model generation; that requires loading weights on a compatible device and evaluating representative essays. `scripts/rewrite-cases.json` contains the mitochondria and protected-fact review cases. The dedicated worker uses Vite's `?worker` constructor import so Vinext does not resolve its URL to a filesystem origin.

Drafts and profiles belong to the browser origin where they were created. They do not migrate automatically between local preview and the hosted site. Export important drafts before clearing browser storage.
