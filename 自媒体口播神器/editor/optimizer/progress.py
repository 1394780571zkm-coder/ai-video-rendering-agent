from __future__ import annotations

import math
import threading
import time
from collections.abc import Callable
from typing import TypeVar


T = TypeVar("T")
Progress = Callable[[str, float, str], None]


def run_with_activity_progress(
    operation: Callable[[], T],
    *,
    progress: Progress | None,
    stage: str,
    start_fraction: float,
    ceiling_fraction: float,
    message: str | Callable[[], str],
    interval_seconds: float = 1.0,
    time_constant_seconds: float = 50.0,
) -> T:
    """Run one blocking operation while publishing honest elapsed-time activity.

    FunASR and FFmpeg do not expose reliable internal percentages.  The pulse
    advances only inside a reserved range and explicitly labels itself as an
    activity estimate; the next real pipeline checkpoint supplies the exact
    progress value.
    """

    if progress is None:
        return operation()

    start = max(0.0, min(1.0, float(start_fraction)))
    ceiling = max(start, min(1.0, float(ceiling_fraction)))
    interval = max(0.05, float(interval_seconds))
    time_constant = max(interval, float(time_constant_seconds))
    stop = threading.Event()
    started_at = time.monotonic()
    def activity_message() -> str:
        return message() if callable(message) else message

    progress(stage, start, f"{activity_message()}（活动进度）")

    def pulse() -> None:
        while not stop.wait(interval):
            elapsed = max(0.0, time.monotonic() - started_at)
            ratio = 1.0 - math.exp(-elapsed / time_constant)
            fraction = start + (ceiling - start) * ratio
            progress(stage, min(fraction, ceiling), f"{activity_message()}（活动进度，已用时 {int(elapsed)} 秒）")

    thread = threading.Thread(target=pulse, name=f"progress-{stage}", daemon=True)
    thread.start()
    try:
        return operation()
    finally:
        stop.set()
        thread.join(timeout=max(1.0, interval * 2.0))
