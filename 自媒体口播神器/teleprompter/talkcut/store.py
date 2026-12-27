from __future__ import annotations

import json
import os
import tempfile
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterator

from .config import PROJECTS_DIR


class ProjectStore:
    def __init__(self, root_dir: Path = PROJECTS_DIR) -> None:
        self.root_dir = Path(root_dir)
        self.root_dir.mkdir(parents=True, exist_ok=True)
        self._project_locks: dict[str, threading.RLock] = {}
        self._project_locks_guard = threading.Lock()

    def path_for(self, project_id: str) -> Path:
        if not project_id or any(char not in "abcdefghijklmnopqrstuvwxyz0123456789-" for char in project_id):
            raise ValueError("项目编号无效")
        return self.root_dir / project_id

    def _lock_for(self, project_id: str) -> threading.RLock:
        self.path_for(project_id)
        with self._project_locks_guard:
            return self._project_locks.setdefault(project_id, threading.RLock())

    @contextmanager
    def project_lock(self, project_id: str) -> Iterator[None]:
        """Serialize one project's in-process reads and writes.

        The lock is reentrant because an atomic update may call the regular
        load/save/write helpers while it owns the project lock.
        """

        with self._lock_for(project_id):
            yield

    def load(self, project_id: str) -> dict[str, Any]:
        with self.project_lock(project_id):
            path = self.path_for(project_id) / "project.json"
            if not path.exists():
                raise FileNotFoundError(project_id)
            project = json.loads(path.read_text(encoding="utf-8"))
            media = project.setdefault("media", {})
            has_video = bool(media.get("video_codec") or media.get("width") or media.get("height"))
            media.setdefault("has_video", has_video)
            media.setdefault("media_type", "video" if has_video else "audio")
            project.setdefault("history_directory", str(self.path_for(project_id)))
            return project

    def save(self, project: dict[str, Any]) -> dict[str, Any]:
        project_id = str(project.get("id") or "")
        with self.project_lock(project_id):
            project["updated_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
            directory = self.path_for(project_id)
            directory.mkdir(parents=True, exist_ok=True)
            target = directory / "project.json"
            fd, temp_name = tempfile.mkstemp(prefix=".project-", suffix=".json", dir=directory)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(project, handle, ensure_ascii=False, indent=2)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temp_name, target)
            finally:
                if os.path.exists(temp_name):
                    os.unlink(temp_name)
            return project

    def update(
        self,
        project_id: str,
        updater: Callable[[dict[str, Any]], dict[str, Any] | None],
    ) -> dict[str, Any]:
        """Atomically load, mutate and save one project in this process.

        Returning ``None`` from the updater saves the supplied project object.
        If the updater raises, no project update is written.
        """

        with self.project_lock(project_id):
            project = self.load(project_id)
            updated = updater(project)
            if updated is None:
                updated = project
            if not isinstance(updated, dict):
                raise TypeError("项目更新函数必须返回项目对象或 None")
            if str(updated.get("id") or "") != project_id:
                raise ValueError("项目更新不能改变项目编号")
            return self.save(updated)

    def write_json(self, project_id: str, filename: str, payload: Any) -> Path:
        return self._write_text(
            project_id,
            filename,
            json.dumps(payload, ensure_ascii=False, indent=2),
        )

    def write_text(self, project_id: str, filename: str, text: str) -> Path:
        return self._write_text(project_id, filename, text)

    def _write_text(self, project_id: str, filename: str, text: str) -> Path:
        if Path(filename).name != filename or not filename:
            raise ValueError("项目文件名无效")
        with self.project_lock(project_id):
            directory = self.path_for(project_id)
            directory.mkdir(parents=True, exist_ok=True)
            target = directory / filename
            fd, temp_name = tempfile.mkstemp(prefix=f".{target.stem}-", suffix=target.suffix, dir=directory)
            try:
                with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                    handle.write(text)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temp_name, target)
            finally:
                if os.path.exists(temp_name):
                    os.unlink(temp_name)
            return target

    def list(self) -> list[dict[str, Any]]:
        projects: list[dict[str, Any]] = []
        for path in self.root_dir.glob("*/project.json"):
            try:
                item = json.loads(path.read_text(encoding="utf-8"))
                media = item.get("media", {})
                has_video = bool(media.get("video_codec") or media.get("width") or media.get("height"))
                projects.append(
                    {
                        "id": item["id"],
                        "name": item.get("name"),
                        "status": item.get("status"),
                        "created_at": item.get("created_at"),
                        "updated_at": item.get("updated_at"),
                        "duration": media.get("duration"),
                        "media_type": media.get("media_type", "video" if has_video else "audio"),
                        "has_transcript": bool(item.get("characters")),
                        "has_edit_plan": bool(item.get("edit_plan")),
                        "last_export": item.get("last_export"),
                    }
                )
            except (OSError, ValueError, KeyError):
                continue
        return sorted(projects, key=lambda item: item.get("updated_at") or "", reverse=True)
