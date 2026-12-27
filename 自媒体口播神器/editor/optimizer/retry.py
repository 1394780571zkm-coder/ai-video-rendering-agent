from __future__ import annotations

import time
from typing import Callable

from .process import EditCancelled


RETRY_DELAYS = (5.0, 15.0)


def wait_for_retry(
    attempt: int,
    *,
    progress: Callable[[str], None] | None = None,
    cancel_requested: Callable[[], bool] | None = None,
) -> None:
    """Bounded backoff; cancellation must also work between network attempts."""
    delay = RETRY_DELAYS[min(attempt - 1, len(RETRY_DELAYS) - 1)]
    if progress:
        progress(f"连接暂时中断，{int(delay)} 秒后自动重连（第 {attempt + 1}/3 次），已完成的结果已保留")
    deadline = time.monotonic() + delay
    while True:
        if cancel_requested and cancel_requested():
            raise EditCancelled("用户已停止剪辑。")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(0.1, remaining))
    if progress:
        progress(f"正在重新连接（第 {attempt + 1}/3 次），已完成的结果已保留")
