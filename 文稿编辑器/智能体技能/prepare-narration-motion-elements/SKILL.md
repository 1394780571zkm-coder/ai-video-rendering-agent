---
name: prepare-narration-motion-elements
description: Analyze Chinese narration Markdown as complete motion elements rather than isolated nouns, connect discontinuous supporting text, write ordered human-readable analysis files, and register generated image, HTML, code, or document materials so the 文档写作助手 shows the same orange, green, tooltip, guide-line, and inspector states as its API workflow. Use for 文稿编辑器/文稿储存 projects, imported narration .md files, or when Codex or Claude Code must operate the document-writing assistant before the API workflow is used.
---

# Prepare Narration Motion Elements

Operate the same file-backed project store as the desktop application. The visible project is always under `文稿储存/<项目>/`; never create a competing analysis tree or hand-edit the internal JSON index.

## Locate and inspect

Treat the directory three levels above `scripts/project-store-cli.cjs` as `文稿编辑器`.

List projects and inspect the selected project before changing it:

```powershell
node scripts/project-store-cli.cjs list
node scripts/project-store-cli.cjs status "<项目名>"
```

Use the returned `sourcePath`. Read the source Markdown as UTF-8. Do not guess when a project or source is ambiguous.

## Read the only formal rules

Before discovery, final analysis, or material generation, read all four Markdown files under `../../规则/` in filename order. They are the only semantic, ordering, state, and model-routing rules. This Skill intentionally does not duplicate their bodies.

## Create a project from an existing Markdown file

```powershell
node scripts/project-store-cli.cjs create "<项目名>" "<口播文稿.md>"
```

This copies the original Markdown into the project's readable `原始文本/` directory and creates the Chinese motion-element directories. Then perform the two stages below.

## Analyze in exactly two stages

Do not produce final files directly from an unvalidated first impression.

1. Stage 1 — discovery: identify complete, non-overlapping contiguous `primary_text` ranges that each form one animation presentation. Add `linked_spans` only for discontinuous words that really enter the same picture, such as `我们` supplying the people in `浏览B站刷短视频`. Do not split `B站` and `视频` into separate tasks merely because they are nouns.
2. Save Stage 1 as UTF-8 JSON using the exact discovery schema in `规则/03_两轮智能体返回数据规范.md`, then validate it:

```powershell
node scripts/project-store-cli.cjs validate-discovery "<项目名>" "<第一轮.json>"
```

3. Stage 2 — final: treat the validated discovery JSON as fixed input. Do not add, remove, merge, or move candidates. Add the one-sentence `hover_summary` used as the Markdown `简要概括版`, complete per-range `analysis`, editable `plan`, output type, and generation prompt. The summary only says what animation will be made, within 32 Unicode characters; it never repeats the title, proof, link reason, or implementation detail. Every non-punctuation character in the primary and linked ranges must be covered by an analysis item.
4. Save Stage 2 as UTF-8 JSON using the exact final schema, then import both stages together:

```powershell
node scripts/project-store-cli.cjs import-analysis "<项目名>" "<第一轮.json>" "<第二轮.json>"
```

The deterministic writer revalidates both stages, creates `001_…/`, `002_…/` element folders in article order, writes `动效元素分析.md` inside each folder, and refreshes the same index the UI reads. Stop after Stage 2; never invent a third semantic round to repair or reinterpret an invalid result. Correct the invalid stage locally and validate it again.

## Generate or register one complete element

Run `status` and choose the element by `id`, `order`, or exact `primaryText`. Read its full analysis and current plan. Generate one real result that represents the primary and linked text together, then register it:

```powershell
node scripts/project-store-cli.cjs record-material "<项目名>" "<元素ID、顺序或完整主文字>" "<真实素材路径>"
```

Use a language/code model for HTML, code, or documents, and an image model for image output. The registration command copies the real file beside `动效元素分析.md` in the same ordered element folder and refreshes orange/green state from file timestamps. Do not claim green completion when registration rejects the file. Never recreate separate analysis and material root directories.

## Keep UI and local files identical

- Orange means the ordered analysis Markdown exists and matches the current source.
- Green means a real non-empty artifact exists and is newer than the current analysis.
- Editing `plan` invalidates older material until a new artifact is registered.
- The UI tooltip shows only `hover_summary` from the Markdown `简要概括版`; it is anchored above the center of the primary text. The guide line still uses `linked_spans`; the right `分析` panel uses the complete `analysis`; the editable `准备怎么做` panel uses `plan`.
- Preserve the original narration unless the user explicitly asks to edit it.
- Never hand-edit `动效元素/.writer/动效元素索引.json`.
