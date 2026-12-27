from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(slots=True)
class CharacterToken:
    id: str
    index: int
    char: str
    start_ms: int
    end_ms: int
    kept: bool = False
    target_index: int | None = None
    target_char: str | None = None
    relation: str = "unreviewed"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

@dataclass(slots=True)
class ScriptCharacter:
    id: str
    index: int
    char: str
    punctuation_after: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class KeepUnit:
    id: str
    token_indices: list[int]
    start_character_id: str
    end_character_id: str
    text: str
    start_anchor_ms: int
    end_anchor_ms: int
    reason: str = "semantic_unit"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class MediaSegment:
    id: str
    unit_id: str
    start_ms: float
    end_ms: float
    start_character_id: str
    end_character_id: str
    text: str
    reason: str = "semantic_unit"
    pause_after_kind: str = "none"

    @property
    def duration_ms(self) -> float:
        return max(0.0, self.end_ms - self.start_ms)

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["duration_ms"] = round(self.duration_ms, 3)
        return data


@dataclass(slots=True)
class CandidateResult:
    name: str
    wav_path: str
    overlap_ms: float
    room_tone: bool
    score: float
    metrics: dict[str, float] = field(default_factory=dict)
    seam_metrics: list[dict[str, float]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
