from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher


SENTENCE_PATTERN = re.compile(r"[^。！？!?；;\n]+[。！？!?；;]?")
CLAUSE_ENDINGS = "，、：,："


def normalize_speech_text(text: str) -> str:
    """Keep letters and numbers only, so punctuation errors do not affect matching."""

    return "".join(
        character.lower()
        for character in text
        if not character.isspace()
        and not unicodedata.category(character).startswith(("P", "S"))
    )


def split_article(text: str) -> list[str]:
    """Split an article into semantic sentences while preserving sentence punctuation."""

    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    sentences: list[str] = []
    for paragraph in normalized.split("\n"):
        paragraph = re.sub(r"\s+", "", paragraph).strip()
        if not paragraph:
            continue
        parts = [item.strip() for item in SENTENCE_PATTERN.findall(paragraph)]
        sentences.extend(item for item in parts if normalize_speech_text(item))
    return sentences


def wrap_sentence(sentence: str, max_chars: int = 10) -> list[str]:
    """Wrap one sentence into readable prompt lines no longer than max_chars."""

    sentence = re.sub(r"\s+", "", sentence).strip()
    if not sentence:
        return []
    if max_chars < 2:
        raise ValueError("max_chars must be at least 2")

    lines: list[str] = []
    remaining = sentence
    while len(remaining) > max_chars:
        window = remaining[:max_chars]
        split_at = max(
            (window.rfind(mark, 1, max_chars) + 1 for mark in CLAUSE_ENDINGS),
            default=0,
        )
        # Avoid creating a very short line merely because a comma occurs near the start.
        if split_at < max(4, max_chars // 2):
            split_at = max_chars
        lines.append(remaining[:split_at])
        remaining = remaining[split_at:]
    if remaining:
        lines.append(remaining)
    return lines


def _counts_toward_line_limit(character: str) -> bool:
    return bool(character) and not unicodedata.category(character).startswith("P")


def build_cues(article: str, max_chars: int = 10) -> list[str]:
    """Build continuous fixed-width lines; punctuation stays with the preceding text."""

    if max_chars < 2:
        raise ValueError("max_chars must be at least 2")
    characters = [
        character
        for character in article.replace("\r\n", "\n").replace("\r", "\n")
        if not character.isspace()
    ]
    cues: list[str] = []
    current: list[str] = []
    content_count = 0
    index = 0
    while index < len(characters):
        character = characters[index]
        current.append(character)
        if _counts_toward_line_limit(character):
            content_count += 1
        index += 1
        if content_count < max_chars:
            continue
        while (
            index < len(characters)
            and not _counts_toward_line_limit(characters[index])
        ):
            current.append(characters[index])
            index += 1
        cues.append("".join(current))
        current = []
        content_count = 0
    if current and content_count:
        cues.append("".join(current))
    return cues


def _longest_common_block(left: str, right: str) -> int:
    return max(
        (block.size for block in SequenceMatcher(None, left, right).get_matching_blocks()),
        default=0,
    )


def _best_contiguous_block(target: str, spoken: str) -> tuple[int, int]:
    """Return the strongest exact block as (size, target_end)."""

    blocks = SequenceMatcher(None, target, spoken).get_matching_blocks()
    best = max(
        blocks,
        key=lambda block: (block.size, block.a + block.size, -block.a),
        default=None,
    )
    if best is None:
        return 0, 0
    return best.size, best.a + best.size


def _ordered_match_details(target: str, spoken: str) -> tuple[int, int]:
    """Return ordered evidence characters and the furthest target position reached."""

    blocks = [
        block
        for block in SequenceMatcher(None, target, spoken).get_matching_blocks()
        if block.size
    ]
    if not blocks:
        return 0, 0
    return (
        sum(block.size for block in blocks),
        max(block.a + block.size for block in blocks),
    )


def _continuation_match_details(
    target: str,
    spoken: str,
    confirmed_end: int,
) -> tuple[int, int]:
    """Extend saved progress when a later ASR window overlaps its trailing edge."""

    if confirmed_end <= 0:
        return 0, confirmed_end
    candidates = [
        block
        for block in SequenceMatcher(None, target, spoken).get_matching_blocks()
        if block.size >= 2
        and block.a < confirmed_end
        and block.a + block.size > confirmed_end
    ]
    if not candidates:
        return 0, confirmed_end
    best = max(candidates, key=lambda block: (block.a + block.size, block.size))
    return best.size, best.a + best.size


def visible_line_span(
    *,
    font_size: float = 54.0,
    line_height: float = 1.65,
    overlay_scale: float = 1.0,
    focus_position: float = 0.5,
) -> tuple[int, int]:
    """Mirror the native overlay layout and return visible lines above/below focus."""

    safe_font_size = max(28.0, min(96.0, float(font_size)))
    safe_line_height = max(1.2, min(2.4, float(line_height)))
    safe_overlay_scale = max(0.6, min(1.8, float(overlay_scale)))
    safe_focus_position = max(0.2, min(0.8, float(focus_position)))
    canvas_height = max(280, round(720 * safe_overlay_scale))
    line_gap = max(1.0, safe_font_size * safe_line_height)
    center_y = canvas_height * safe_focus_position
    maximum_radius = 15.0
    above_radius = min(
        maximum_radius,
        max(0.5, center_y / line_gap - 0.5),
    )
    below_radius = min(
        maximum_radius,
        max(0.5, (canvas_height - center_y) / line_gap - 0.5),
    )
    return math.floor(above_radius), math.floor(below_radius)


def _ordered_coverage(target: str, spoken: str) -> float:
    if not target:
        return 0.0
    target_index = 0
    for character in spoken:
        if target_index < len(target) and character == target[target_index]:
            target_index += 1
    return target_index / len(target)


def _multiset_coverage(target: str, spoken: str) -> float:
    if not target:
        return 0.0
    target_counts = Counter(target)
    spoken_counts = Counter(spoken)
    shared = sum(min(count, spoken_counts[character]) for character, count in target_counts.items())
    return shared / len(target)


def _partial_ratio(target: str, spoken: str) -> float:
    """Best sequence ratio against a similarly sized window of the spoken text."""

    if not target or not spoken:
        return 0.0
    if len(spoken) <= len(target):
        return SequenceMatcher(None, target, spoken).ratio()

    target_length = len(target)
    best = 0.0
    min_window = max(3, target_length - 2)
    max_window = min(len(spoken), target_length + 3)
    for window_length in range(min_window, max_window + 1):
        for start in range(0, len(spoken) - window_length + 1):
            ratio = SequenceMatcher(
                None, target, spoken[start : start + window_length]
            ).ratio()
            if ratio > best:
                best = ratio
    return best


@dataclass(frozen=True)
class MatchScore:
    score: float
    coverage: float
    evidence_characters: int
    contiguous_characters: int
    ordered_characters: int
    target_end: int


def score_spoken_text(spoken_text: str, target_text: str) -> MatchScore:
    """Score imperfect ASR text against a prompt line."""

    spoken = normalize_speech_text(spoken_text)
    target = normalize_speech_text(target_text)
    if not spoken or not target:
        return MatchScore(0.0, 0.0, 0, 0, 0, 0)

    longest = _longest_common_block(target, spoken)
    ordered_characters, target_end = _ordered_match_details(target, spoken)
    block_coverage = longest / len(target)
    ordered = _ordered_coverage(target, spoken)
    multiset = _multiset_coverage(target, spoken)
    partial = _partial_ratio(target, spoken)
    coverage = max(block_coverage, ordered, multiset)
    evidence = min(len(target), max(longest, round(multiset * len(target))))

    if target in spoken:
        return MatchScore(
            1.0,
            1.0,
            len(target),
            len(target),
            len(target),
            len(target),
        )

    # The score rewards correct order most, but tolerates homophones and missing characters.
    score = 0.44 * partial + 0.30 * ordered + 0.18 * multiset + 0.08 * block_coverage
    return MatchScore(
        min(1.0, score),
        min(1.0, coverage),
        evidence,
        longest,
        ordered_characters,
        target_end,
    )


@dataclass(frozen=True)
class TrackingDecision:
    previous_index: int
    current_index: int
    matched_index: int | None
    best_index: int
    score: float
    coverage: float
    matched_characters: int
    progress_line_index: int
    spoken_characters: int
    remaining_characters: int
    line_characters: int
    normalized_recognized_text: str
    progress_line_text: str
    progress_spoken_text: str
    progress_remaining_text: str
    progress_alignment: str
    progress_confirmed: bool
    advanced: bool


class PromptTracker:
    """Track speech only inside the lines currently visible in the native overlay."""

    def __init__(
        self,
        cues: list[str],
        *,
        threshold: float = 0.64,
        lookahead: int = 2,
        visible_radius: int = 5,
        visible_before: int | None = None,
        visible_after: int | None = None,
        match_characters: int = 4,
        early_advance_remaining: int = 3,
    ) -> None:
        if not cues:
            raise ValueError("At least one cue is required")
        self.cues = cues
        self.threshold = threshold
        self.lookahead = max(0, lookahead)
        self.visible_radius = max(0, visible_radius)
        self.visible_before = max(
            0,
            self.visible_radius if visible_before is None else int(visible_before),
        )
        self.visible_after = max(
            0,
            self.visible_radius if visible_after is None else int(visible_after),
        )
        self.match_characters = max(1, min(10, int(match_characters)))
        self.early_advance_remaining = max(0, int(early_advance_remaining))
        self.current_index = 0
        self.progress_line_index = 0
        self.spoken_characters = 0
        self.line_characters = len(normalize_speech_text(self.cues[0]))
        self.remaining_characters = self.line_characters
        self.normalized_recognized_text = ""
        self.progress_line_text = normalize_speech_text(self.cues[0])
        self.progress_spoken_text = ""
        self.progress_remaining_text = self.progress_line_text
        self.progress_alignment = "waiting_for_speech"
        self.progress_confirmed = False

    def set_index(self, index: int) -> int:
        self.current_index = max(0, min(int(index), len(self.cues) - 1))
        self.progress_line_index = self.current_index
        self.spoken_characters = 0
        self.line_characters = len(
            normalize_speech_text(self.cues[self.current_index])
        )
        self.remaining_characters = self.line_characters
        self.normalized_recognized_text = ""
        self.progress_line_text = normalize_speech_text(
            self.cues[self.progress_line_index]
        )
        self.progress_spoken_text = ""
        self.progress_remaining_text = self.progress_line_text
        self.progress_alignment = "manual_position"
        self.progress_confirmed = False
        return self.current_index

    def previous(self) -> int:
        return self.set_index(self.current_index - 1)

    def next(self) -> int:
        return self.set_index(self.current_index + 1)

    def process(self, spoken_text: str) -> TrackingDecision:
        previous_index = self.current_index
        first_visible = max(0, self.current_index - self.visible_before)
        last_visible = min(
            len(self.cues),
            self.current_index + self.visible_after + 1,
        )
        visible_candidates = [
            (index, score_spoken_text(spoken_text, cue))
            for index, cue in enumerate(
                self.cues[first_visible:last_visible],
                start=first_visible,
            )
        ]
        scores = dict(visible_candidates)
        best_index, best_score = max(
            visible_candidates,
            key=lambda item: (
                item[1].contiguous_characters,
                item[1].ordered_characters,
                item[1].score,
                item[1].coverage,
                item[1].evidence_characters,
                -abs(item[0] - self.current_index),
                item[0],
            ),
        )

        # Candidate order is deliberate: keep the current line stable, then try
        # the next line, then inspect the remaining visible lines by distance.
        priority_indices: list[int] = []
        if self.current_index in scores:
            priority_indices.append(self.current_index)
        if self.current_index + 1 in scores:
            priority_indices.append(self.current_index + 1)
        priority_indices.extend(
            sorted(
                (
                    index
                    for index in scores
                    if index not in priority_indices
                ),
                key=lambda index: (
                    abs(index - self.current_index),
                    0 if index > self.current_index else 1,
                    index,
                ),
            )
        )
        spoken = normalize_speech_text(spoken_text)
        self.normalized_recognized_text = spoken
        alignment_method = "no_new_match"

        def has_required_evidence(index: int, score: MatchScore) -> bool:
            if score.contiguous_characters >= self.match_characters:
                return True
            # Local ASR can omit a word inside an otherwise correct phrase.
            # Only the current line may use this tolerant path, and its first
            # aligned block must anchor at the start of that line. Other
            # visible lines still require a contiguous match before jumping.
            target = normalize_speech_text(self.cues[index])
            ordered_blocks = [
                block
                for block in SequenceMatcher(None, target, spoken).get_matching_blocks()
                if block.size
            ]
            return (
                index == self.current_index
                and score.ordered_characters >= self.match_characters
                and score.contiguous_characters >= min(2, self.match_characters)
                and bool(ordered_blocks)
                and ordered_blocks[0].a == 0
            )

        matched_index = next(
            (
                index
                for index in priority_indices
                if has_required_evidence(index, scores[index])
            ),
            None,
        )
        matched_target_end: int | None = None
        matched_evidence_floor = 0
        matched_score = (
            scores[matched_index]
            if matched_index is not None
            else MatchScore(0.0, 0.0, 0, 0, 0, 0)
        )
        if matched_index is not None:
            matched_target_end = matched_score.target_end
            alignment_method = "current_or_visible_line"
        else:
            # FunASR recognizes a sliding audio window rather than one growing
            # transcript. Continue from the saved position when a short later
            # window overlaps the already confirmed tail and extends it.
            if first_visible <= self.progress_line_index < last_visible:
                progress_target = normalize_speech_text(
                    self.cues[self.progress_line_index]
                )
                _, continuation_end = _continuation_match_details(
                    progress_target,
                    spoken,
                    self.spoken_characters,
                )
                if continuation_end > self.spoken_characters:
                    matched_index = self.progress_line_index
                    matched_target_end = continuation_end
                    matched_score = scores[matched_index]
                    matched_evidence_floor = self.match_characters
                    alignment_method = "sliding_window_continuation"

        if matched_index is None:
            # ASR windows often straddle a display wrap. Permit a contiguous
            # match across two adjacent visible lines, but never beyond them.
            pair_starts = list(
                range(
                    first_visible,
                    max(first_visible, last_visible - 1),
                )
            )
            pair_starts.sort(
                key=lambda start: (
                    0
                    if start == self.current_index
                    else (1 if start == self.current_index + 1 else 2),
                    min(
                        abs(start - self.current_index),
                        abs(start + 1 - self.current_index),
                    ),
                    0 if start >= self.current_index else 1,
                    start,
                )
            )
            for start in pair_starts:
                first_target = normalize_speech_text(self.cues[start])
                second_target = normalize_speech_text(self.cues[start + 1])
                combined_target = first_target + second_target
                block_size, combined_end = _best_contiguous_block(
                    combined_target,
                    spoken,
                )
                if block_size < self.match_characters:
                    continue
                matched_score = score_spoken_text(
                    spoken_text,
                    self.cues[start] + self.cues[start + 1],
                )
                if combined_end <= len(first_target):
                    matched_index = start
                    matched_target_end = combined_end
                else:
                    matched_index = start + 1
                    matched_target_end = combined_end - len(first_target)
                alignment_method = "adjacent_line_window"
                break

        if matched_index is not None:
            target = normalize_speech_text(self.cues[matched_index])
            progress = max(0, min(len(target), int(matched_target_end or 0)))
            if matched_index == self.progress_line_index:
                progress = max(self.spoken_characters, progress)
            self.progress_line_index = matched_index
            self.spoken_characters = progress
            self.line_characters = len(target)
            self.remaining_characters = max(0, len(target) - progress)
            self.progress_confirmed = True
            # Local ASR arrives late. As soon as only three characters remain on
            # the matched line, start moving the focus to the following line.
            if (
                self.remaining_characters <= self.early_advance_remaining
                and matched_index < len(self.cues) - 1
            ):
                self.current_index = matched_index + 1
            else:
                self.current_index = matched_index
        else:
            # Show a useful provisional count before the configured lock
            # threshold is reached. It may update the monitor, but it never
            # moves the prompt until enough evidence is confirmed.
            current_score = scores[self.current_index]
            current_target = normalize_speech_text(self.cues[self.current_index])
            current_blocks = [
                block
                for block in SequenceMatcher(
                    None,
                    current_target,
                    spoken,
                ).get_matching_blocks()
                if block.size
            ]
            provisional_floor = min(3, self.match_characters)
            if (
                self.progress_line_index == self.current_index
                and current_score.ordered_characters >= provisional_floor
                and current_blocks
                and current_blocks[0].a == 0
            ):
                self.spoken_characters = max(
                    self.spoken_characters,
                    current_score.target_end,
                )
                self.line_characters = len(current_target)
                self.remaining_characters = max(
                    0,
                    self.line_characters - self.spoken_characters,
                )
                alignment_method = "provisional_current_line"

        progress_target = normalize_speech_text(
            self.cues[self.progress_line_index]
        )
        safe_progress = max(
            0,
            min(len(progress_target), int(self.spoken_characters)),
        )
        self.progress_line_text = progress_target
        self.progress_spoken_text = progress_target[:safe_progress]
        self.progress_remaining_text = progress_target[safe_progress:]
        self.progress_alignment = alignment_method

        return TrackingDecision(
            previous_index=previous_index,
            current_index=self.current_index,
            matched_index=matched_index,
            best_index=matched_index if matched_index is not None else best_index,
            score=matched_score.score if matched_index is not None else best_score.score,
            coverage=(
                matched_score.coverage if matched_index is not None else best_score.coverage
            ),
            matched_characters=(
                max(
                    matched_score.contiguous_characters,
                    matched_score.ordered_characters,
                    matched_evidence_floor,
                )
                if matched_index is not None
                else max(
                    best_score.contiguous_characters,
                    best_score.ordered_characters,
                )
            ),
            progress_line_index=self.progress_line_index,
            spoken_characters=self.spoken_characters,
            remaining_characters=self.remaining_characters,
            line_characters=self.line_characters,
            normalized_recognized_text=self.normalized_recognized_text,
            progress_line_text=self.progress_line_text,
            progress_spoken_text=self.progress_spoken_text,
            progress_remaining_text=self.progress_remaining_text,
            progress_alignment=self.progress_alignment,
            progress_confirmed=self.progress_confirmed,
            advanced=matched_index is not None,
        )
