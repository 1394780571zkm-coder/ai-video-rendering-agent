---
name: masked-object-noun-carousel
description: "Create Chinese HyperFrames visual explainers that introduce 2-5 related concrete nouns as accumulating circle-and-card units, with narration optional. Each real-object bitmap grows from the center of a circular mask, may peek only slightly beyond the circle's left edge, can never escape on the right, expands an open-sided cut-corner frame, reveals only the noun and one short core role, then shrinks into a retained stack before the next noun arrives. Use for 并列深入研究多个相关名词、多个名词逐层保留、圆形蒙版里长出来、从圆心探出头、左侧可轻微越界右侧不可越界、圆窗加切角信息框、无解说视觉版、画面只放重点, especially for visually concrete tools, interfaces, components, instruments, products, foods, or organs. Do not use for abstract-only terms, dense paragraph reading, ordinary slides, or subtitle-only work."
---

# Masked Object Noun Carousel

Turn a short topic brief or optional narration into one continuous 16:9 accumulation of related noun units. Preserve the reusable behavior—center-grown real objects, left-only optional peek, horizontal frame expansion, concise core-role reveal, and retained stacking—not any reference video's brands, copy, artwork, typography, subtitles, audio, or exact geometry.

## Workflow

1. Read the topic brief or optional narration and select 2-5 related concrete nouns that each have an unmistakable real-object image. Reject abstract nouns that require explanation-heavy text.
2. Read `技能说明/02_文案或输入解析规则.md`. Give each noun one name, one indispensable action phrase, and up to three short feature words.
3. Read `技能说明/03_素材需求生成规则.md`. Generate or source one original bitmap cutout per noun. Formal cases must use PNG/JPG/WebP subjects; never reuse reference-video subjects.
4. Copy `复现代码/HyperFrames/` when a verified base must remain unchanged. Replace object files and content while preserving project-local GSAP, the two-layer mask, the circle-center constants, and the single paused timeline.
5. Read `技能说明/04_动画结构与复现规则.md`. Map the content to the five-phase chain: center growth, frame expansion, information reveal, core-role reveal, unit contraction and retained stacking.
6. Render and inspect the actual MP4. Static checks alone do not prove the subject is centered, the right edge is sealed, accumulated units remain readable, or the requested audio state is correct.

## Non-negotiable behavior

- Align the visible alpha-bounds center of each object to the circle center, not merely the transparent PNG canvas center. Keep center error within 8% of the circle radius; prefer 5% or less.
- Build every object as two synchronized layers: a circle-clipped layer plus a duplicate clipped to the circle's left half-plane. The duplicate may reveal only a small left-side peek. No object pixel may appear outside the circle on the right.
- Left escape is optional. If the source shape does not naturally peek while its visual center remains inside the tolerance, keep it fully inside the circle.
- Grow the subject in place from the circle center using scale and opacity. Do not slide the whole subject in from outside the circle.
- After a noun is explained, shrink the entire circle-and-card unit and retain it in the stack. Do not delete earlier related nouns when the next one arrives.
- In the final stack, distribute retained units on one vertical axis with exactly equal center-to-center spacing. Vertically center the closing text block as a whole; do not place either area by eye.
- Keep explanatory text in the right cut-corner frame and outside the object's visible alpha bounds for the whole timeline.
- Use a solid full-frame background; no linear, radial, conic, or AI-generated gradient backgrounds.
- Decorative lines must never cross, touch, or stack on the circle outline, card outline, information dividers, or one another. Remove any line without a clear structural or semantic purpose. Keep the card's circle-facing edge open instead of drawing a vertical border through the circle, and do not add a detached bottom rail.
- Keep only the noun plus one short core role on screen; do not add sentences, English subtitles, numbered labels, feature lists, or a dense closing summary. The closing frame should normally use no more than two text lines.
- Audio is request-controlled. If the user asks for a silent version, remove all `<audio>` elements and verify the final container has zero audio streams; do not merely mute the narration.
- Use one continuous master timeline registered at `window.__timelines["main"]`; motion must remain deterministic and seek-safe.
- Show no bottom subtitles by default. Exclude watermarks, account identifiers, test numbers, shot numbers, sample names, material labels, and original-video captions.
- Preserve only structural motion ideas from references. Change topic, subject imagery, palette, typography, frame proportions, corner geometry, icon treatment, and micro-timing.
- Fail closed if the subject center, right-side seal, final stack, or actual exported video cannot be verified.

## Verified examples

- `实验文件夹/实验一_手冲咖啡三件工具/` records the first test made from the mistakenly supplied reference.
- `实验文件夹/实验二_正确参考视频_圆心探出/` is the corrected verification case and should be treated as the current formal example.
