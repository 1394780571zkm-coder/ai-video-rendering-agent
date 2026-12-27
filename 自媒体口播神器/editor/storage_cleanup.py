from __future__ import annotations

import logging
import re
import shutil
import stat
import time
import uuid
from pathlib import Path

from .optimizer.cache import read_object

logger = logging.getLogger(__name__)
JOB_ID = re.compile(r"[0-9a-f]{12}")
ACTIVE_STATES = {"queued", "running", "cancelling"}
BUILD_FILE = re.compile(r"\..+\.[0-9a-f]{32}\.building\.(?:mp4|ffconcat)")
REMOVAL = re.compile(r"\.cleanup-[0-9a-f]{32}")


def plain_stat(path: Path):
    try:
        info = path.lstat()
    except OSError:
        return None
    attributes = getattr(info, "st_file_attributes", 0)
    if stat.S_ISLNK(info.st_mode) or attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return None
    return info


def inside(root: Path, path: Path) -> bool:
    return all(plain_stat(item) is not None for item in (*reversed(path.parents[:len(path.relative_to(root).parts)]), path))


def tree_size(path: Path) -> int:
    info = plain_stat(path)
    if info is None:
        return 0
    if stat.S_ISREG(info.st_mode):
        return info.st_size
    if stat.S_ISDIR(info.st_mode):
        return sum(tree_size(child) for child in path.iterdir())
    return 0


def job_dirs(root: Path) -> list[Path]:
    return [
        path for path in root.iterdir()
        if JOB_ID.fullmatch(path.name) and (info := plain_stat(path)) and stat.S_ISDIR(info.st_mode)
    ]


def cache_paths(root: Path, jobs: list[Path]) -> list[Path]:
    paths = [root / ".edit-cache", *(p for p in root.iterdir() if REMOVAL.fullmatch(p.name))]
    for job in jobs:
        result = job / "result"
        paths.extend(result / "manual" / name for name in ("playback", "previews"))
        if inside(root, result) and result.is_dir():
            paths.extend(p for p in result.iterdir() if BUILD_FILE.fullmatch(p.name) and p.is_file())
    return [p for p in paths if inside(root, p)]


def inspect(root: Path, live: dict[str, str]) -> dict:
    jobs = job_dirs(root)
    rows = []
    for job in jobs:
        state_path = job / "job-state.json"
        state = (read_object(state_path) or {}) if inside(root, state_path) else {}
        result = job / "result"
        report = result / "report.json"
        status = live.get(job.name) or ("completed" if inside(root, report) else state.get("status", "unknown"))
        if job.name not in live and status in ACTIVE_STATES:
            status = "interrupted"
        inputs = job / "inputs"
        source = None
        for media_dir, pattern in ((inputs, "原始素材.*"), (job / "uploads", "上传视频.*")):
            if inside(root, media_dir):
                source = next((p for p in media_dir.glob(pattern) if inside(root, p)), None)
                if source:
                    break
        request = result / "input.json"
        saved_request = job / "job-request.json"
        details = (read_object(saved_request) or {}) if inside(root, saved_request) else {}
        if not details and inside(root, request):
            details = read_object(request) or {}
        source_name = Path(str(details.get("source_name") or details.get("video_path") or "")).name
        final = result / "最终成片.mp4"
        has_final = inside(root, final) and final.is_file()
        manual = result / "manual"
        has_refined = inside(root, manual) and any(
            inside(root, p) and p.is_file() for p in manual.glob("revision-*/人工精修成片*.mp4")
        )
        rows.append({
            "id": job.name,
            "status": status,
            "bytes": tree_size(job),
            "sourceBytes": tree_size(source) if source else 0,
            "sourceName": source_name,
            "updatedAt": int(max(job.stat().st_mtime, state_path.stat().st_mtime if inside(root, state_path) else 0) * 1000),
            "hasOutput": has_final or has_refined,
        })
    return {
        "cacheBytes": sum(tree_size(p) for p in cache_paths(root, jobs)),
        "jobs": sorted(rows, key=lambda row: -row["bytes"]),
    }


def _retry_while_windows_file_is_busy(operation, *args):
    deadline = time.monotonic() + 3
    while True:
        try:
            return operation(*args)
        except OSError as error:
            # Windows can keep a directory locked until the preview stream closes.
            if getattr(error, "winerror", None) not in {5, 32, 33} or time.monotonic() >= deadline:
                raise
            time.sleep(0.15)


def clean(root: Path, cache: bool, ids: list[str]) -> dict:
    jobs = job_dirs(root)
    selected = [p for p in jobs if p.name in ids]
    paths = (cache_paths(root, jobs) if cache else []) + selected
    removed_jobs = []
    failures = sorted(set(ids) - {job.name for job in selected})
    removed_bytes = 0
    for target in paths:
        name = target.relative_to(root).as_posix()
        if any(target.is_relative_to(job) and target != job for job in selected):
            continue
        try:
            if not inside(root, target):
                raise OSError("文件位置已变化")
            size = tree_size(target)
            if target in selected:
                parked = root / f".cleanup-{uuid.uuid4().hex}"
                _retry_while_windows_file_is_busy(target.rename, parked)
                removed_jobs.append(target.name)
                _retry_while_windows_file_is_busy(shutil.rmtree, parked)
            elif target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink()
            removed_bytes += size
        except OSError as error:
            logger.warning("Could not remove editor storage item %s: %s", name, error)
            failures.append(name)
    return {"removedBytes": removed_bytes, "removedJobs": removed_jobs, "failures": failures}
