from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
from math import inf
from typing import Iterable

from .contracts import CharacterToken, KeepUnit, ScriptCharacter


@dataclass(slots=True)
class AlignmentSummary:
    total_cost: float
    exact_matches: int
    substitutions: int
    missing_script_characters: int
    protected_uncertain_asr_characters: int
    mapped_pairs: list[tuple[int, int]]

    @property
    def target_coverage(self) -> float:
        denominator = self.exact_matches + self.substitutions + self.missing_script_characters
        return 0.0 if denominator == 0 else (self.exact_matches + self.substitutions) / denominator


def _is_better(candidate: tuple[float, int, int], current: tuple[float, int, int]) -> bool:
    # Lower edit cost wins. On exact ties, a later accumulated ASR index wins,
    # which implements "keep the last complete take" without a language model.
    return candidate < current


def align_last_complete_take(
    script: list[ScriptCharacter],
    tokens: list[CharacterToken],
) -> AlignmentSummary:
    target = [item.char for item in script]
    spoken = [item.char for item in tokens]
    n, m = len(target), len(spoken)

    # State tuple: edit cost, negative late score, operation priority.
    states: list[list[tuple[float, int, int]]] = [[(inf, 0, 99) for _ in range(m + 1)] for _ in range(n + 1)]
    back: list[list[tuple[int, int, str] | None]] = [[None for _ in range(m + 1)] for _ in range(n + 1)]
    states[0][0] = (0.0, 0, 0)

    for i in range(n + 1):
        for j in range(m + 1):
            if i == 0 and j == 0:
                continue
            best = (inf, 0, 99)
            previous: tuple[int, int, str] | None = None
            if j > 0:
                prev = states[i][j - 1]
                # Spoken material before the selected take (or after the whole
                # script) is free. This prevents a hybrid made from the prefix
                # of an earlier retry and the suffix of the final retry.
                insertion_cost = 0.0 if i in {0, n} else 0.55
                option = (prev[0] + insertion_cost, prev[1], 2)
                if _is_better(option, best):
                    best, previous = option, (i, j - 1, "insert_asr")
            if i > 0:
                prev = states[i - 1][j]
                option = (prev[0] + 1.10, prev[1], 3)
                if _is_better(option, best):
                    best, previous = option, (i - 1, j, "missing_script")
            if i > 0 and j > 0:
                exact = target[i - 1] == spoken[j - 1]
                prev = states[i - 1][j - 1]
                previous_step = back[i - 1][j - 1]
                resumed_after_skipped_speech = bool(previous_step and previous_step[2] == "insert_asr")
                resume_penalty = (0.0 if exact else 0.75) if resumed_after_skipped_speech else 0.0
                retry_bridge_penalty = 0.0
                if not exact and i < n and spoken[j - 1] == target[i]:
                    lookahead = spoken[j : min(m, j + 4)]
                    if target[i] in lookahead:
                        retry_bridge_penalty = 0.85
                option = (
                    prev[0] + (0.0 if exact else 1.25) + resume_penalty + retry_bridge_penalty,
                    prev[1] - j,
                    0 if exact else 1,
                )
                if _is_better(option, best):
                    best, previous = option, (i - 1, j - 1, "exact" if exact else "substitution")
            states[i][j] = best
            back[i][j] = previous

    pairs: list[tuple[int, int]] = []
    relations: dict[int, str] = {}
    missing = 0
    i, j = n, m
    while i or j:
        step = back[i][j]
        if step is None:
            raise RuntimeError(f"alignment backtrack failed at {i},{j}")
        pi, pj, operation = step
        if operation in {"exact", "substitution"}:
            pairs.append((i - 1, j - 1))
            relations[j - 1] = operation
        elif operation == "missing_script":
            missing += 1
        i, j = pi, pj
    pairs.reverse()

    for token in tokens:
        token.kept = False
        token.target_index = None
        token.target_char = None
        token.relation = "deleted_retry_or_extra"
    for target_index, token_index in pairs:
        token = tokens[token_index]
        token.kept = True
        token.target_index = target_index
        token.target_char = script[target_index].char
        token.relation = relations[token_index]

    protected = _protect_small_unrepeated_gaps(script, tokens, pairs)
    exact_matches = sum(1 for token in tokens if token.kept and token.relation == "exact")
    substitutions = sum(1 for token in tokens if token.kept and token.relation == "substitution")
    return AlignmentSummary(
        total_cost=round(states[n][m][0], 4),
        exact_matches=exact_matches,
        substitutions=substitutions,
        missing_script_characters=missing,
        protected_uncertain_asr_characters=protected,
        mapped_pairs=pairs,
    )


def _protect_small_unrepeated_gaps(
    script: list[ScriptCharacter],
    tokens: list[CharacterToken],
    pairs: list[tuple[int, int]],
) -> int:
    protected = 0
    for (left_target, left_token), (right_target, right_token) in zip(pairs, pairs[1:]):
        gap_indices = list(range(left_token + 1, right_token))
        if not gap_indices or len(gap_indices) > 4 or right_target - left_target > 1:
            continue
        gap_text = "".join(tokens[index].char for index in gap_indices)
        upcoming = "".join(item.char for item in script[right_target : right_target + max(4, len(gap_text))])
        previous = "".join(item.char for item in script[max(0, left_target - len(gap_text) + 1) : left_target + 1])
        retry_ratio = SequenceMatcher(None, gap_text, upcoming[: len(gap_text)]).ratio() if upcoming else 0.0
        trailing_retry_ratio = SequenceMatcher(None, gap_text, previous[-len(gap_text) :]).ratio() if previous else 0.0
        begins_retry = bool(upcoming and gap_text and gap_text[0] == upcoming[0])
        ends_retry = bool(previous and gap_text and gap_text[-1] == previous[-1])
        repeated_boundary = tokens[left_token].char == tokens[right_token].char
        if retry_ratio >= 0.45 or trailing_retry_ratio >= 0.45 or begins_retry or ends_retry or repeated_boundary:
            continue
        # Short length alone never authorizes deletion. Preserve one to four
        # extra spoken characters only when they do not show evidence of a
        # failed/repeated restart; the post-publish pass separately removes a
        # confirmed earlier retry and retains its later take.
        for index in gap_indices:
            tokens[index].kept = True
            tokens[index].relation = "protected_asr_uncertainty"
            protected += 1
    return protected


def build_keep_units(tokens: list[CharacterToken]) -> list[KeepUnit]:
    groups: list[list[CharacterToken]] = []
    current: list[CharacterToken] = []

    def group_kind(token: CharacterToken) -> str:
        # Conservative Codex recovery must remain a separate physical unit so
        # the user can audition and delete it without sacrificing a trusted
        # neighbouring sentence.
        return "codex_uncertain_preserved" if token.relation == "codex_uncertain_preserved" else "normal"

    for token in tokens:
        if token.kept:
            if current and (
                token.index != current[-1].index + 1
                or group_kind(token) != group_kind(current[-1])
            ):
                groups.append(current)
                current = []
            current.append(token)
        elif current:
            groups.append(current)
            current = []
    if current:
        groups.append(current)

    units: list[KeepUnit] = []
    for index, group in enumerate(groups, 1):
        units.append(
            KeepUnit(
                id=f"U{index:04d}",
                token_indices=[token.index for token in group],
                start_character_id=group[0].id,
                end_character_id=group[-1].id,
                text="".join(token.char for token in group),
                start_anchor_ms=group[0].start_ms,
                end_anchor_ms=group[-1].end_ms,
                reason=group_kind(group[0]) if group_kind(group[0]) != "normal" else "semantic_unit",
            )
        )
    return units


def selected_text(tokens: Iterable[CharacterToken]) -> str:
    return "".join(token.char for token in tokens if token.kept)
