from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from .config import DATA_DIR
from .store import ProjectStore
from .teleprompter_files import TeleprompterFileError, save_linked_article_copy
from .reading_annotations import matching_shared_article, read_source_annotations, validated_annotations


TELEPROMPTER_DRAFT_FILENAME = "提词器草稿.json"
PROJECT_SCRIPT_FILENAME = "用户口播原稿.txt"
LEGACY_SESSION_PATH = DATA_DIR / "last_session.json"
TELEPROMPTER_STATE_VERSION = 1


class TeleprompterSettings(BaseModel):
    """Settings shared by the web workbench and future teleprompter controls."""

    model_config = ConfigDict(extra="allow")

    speed: float = Field(default=42.0, ge=10.0, le=120.0)
    font_size: float = Field(default=54.0, ge=28.0, le=96.0)
    line_height: float = Field(default=1.65, ge=1.2, le=2.4)
    line_chars: int = Field(default=10, ge=6, le=30)
    overlay_scale: float = Field(default=1.0, ge=0.6, le=1.8)
    focus_position: float = Field(default=0.5, ge=0.2, le=0.8)
    mirror: bool = False
    text_color: str = Field(default="#ffffff", pattern=r"^#[0-9a-fA-F]{6}$")
    background_color: str = Field(default="#071019", pattern=r"^#[0-9a-fA-F]{6}$")
    transparent: bool = True
    mode: Literal["voice", "constant"] = "voice"
    constant_playing: bool = False
    constant_reset_token: int = Field(default=0, ge=0)
    match_characters: int = Field(default=4, ge=1, le=10)
    use_gpu: bool = True
    microphone_name: str = ""
    floating: bool = True
    always_on_top: bool = True
    window_opacity: float = Field(default=1.0, ge=0.1, le=1.0)


class TeleprompterPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    script_text: str = ""
    settings: TeleprompterSettings = Field(default_factory=TeleprompterSettings)


def default_teleprompter_settings() -> dict[str, Any]:
    return TeleprompterSettings().model_dump()


def normalize_script_text(text: str | None) -> str:
    return (text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")


def normalize_settings(
    settings: dict[str, Any] | TeleprompterSettings | None,
    *,
    base: dict[str, Any] | None = None,
) -> dict[str, Any]:
    merged = default_teleprompter_settings()
    if base:
        merged.update(base)
    if isinstance(settings, TeleprompterSettings):
        merged.update(settings.model_dump())
    elif settings:
        merged.update(settings)
    return TeleprompterSettings.model_validate(merged).model_dump()


def load_draft(store: ProjectStore) -> dict[str, Any]:
    path = _draft_path(store)
    raw = _read_json_object(path)
    if raw is None:
        migrated = _load_legacy_session()
        if migrated is not None:
            payload = _payload_from_raw(migrated)
            _write_draft_file(path, payload, migrated_from=str(LEGACY_SESSION_PATH))
            return payload
        return {
            "script_text": "",
            "settings": default_teleprompter_settings(),
        }
    return _payload_from_raw(raw)


def save_draft(
    store: ProjectStore,
    *,
    script_text: str,
    settings: dict[str, Any] | TeleprompterSettings,
    save_linked_copy: bool = True,
) -> dict[str, Any]:
    existing = load_draft(store)
    payload = {
        "script_text": normalize_script_text(script_text),
        "settings": normalize_settings(settings, base=existing.get("settings")),
    }
    saved_source = None
    payload["settings"]["reading_annotations"] = validated_annotations(
        payload["script_text"], payload["settings"].get("reading_annotations")
    )
    if not payload["settings"]["reading_annotations"]:
        payload["settings"]["reading_annotations"] = _source_annotations(
            payload["script_text"], payload["settings"]
        )
    if save_linked_copy and payload["script_text"] != existing.get("script_text"):
        saved_source = _save_linked_source_copy(
            payload["script_text"],
            payload["settings"].get("article_source"),
        )
    if saved_source:
        payload["settings"]["article_source"] = saved_source
    _write_draft_file(_draft_path(store), payload)
    return payload


def load_project_teleprompter(
    store: ProjectStore,
    project_id: str,
) -> dict[str, Any]:
    project = store.load(project_id)
    draft = load_draft(store)
    project_settings = _project_settings(project)
    inherited_settings = dict(draft.get("settings") or {})
    # A linked source file belongs to one document, not to the user's visual
    # preferences. Letting a project inherit the global draft's article_source
    # could overwrite that unrelated external file when the project auto-saves.
    inherited_settings.pop("article_source", None)
    inherited_settings.pop("reading_annotations", None)
    return {
        "script_text": resolve_project_script(store, project),
        "settings": normalize_settings(
            project_settings,
            base=inherited_settings,
        ),
    }


def save_project_teleprompter(
    store: ProjectStore,
    project_id: str,
    *,
    script_text: str,
    settings: dict[str, Any] | TeleprompterSettings,
    save_linked_copy: bool = True,
) -> dict[str, Any]:
    project = store.load(project_id)
    previous_script = resolve_project_script(store, project)
    clean_script = normalize_script_text(script_text)
    existing = load_project_teleprompter(store, project_id)
    clean_settings = normalize_settings(settings, base=existing["settings"])
    clean_settings["reading_annotations"] = validated_annotations(
        clean_script, clean_settings.get("reading_annotations")
    )
    saved_source = None
    if save_linked_copy and clean_script != previous_script:
        saved_source = _save_linked_source_copy(
            clean_script,
            clean_settings.get("article_source"),
        )
    if saved_source:
        clean_settings["article_source"] = saved_source

    store.write_text(project_id, PROJECT_SCRIPT_FILENAME, clean_script)
    project["script_text"] = clean_script
    project["original_script_filename"] = PROJECT_SCRIPT_FILENAME
    project["teleprompter_settings"] = clean_settings
    project["teleprompter_updated_at"] = _now()

    plan = project.get("edit_plan")
    if isinstance(plan, dict):
        plan["script_text"] = clean_script
        if clean_script != previous_script:
            project["edit_plan_stale"] = True
            project["edit_plan_stale_reason"] = (
                "提词稿已经更新，请用当前共享原稿重新生成剪辑草案"
            )
            if project.get("last_export"):
                project["last_export_stale"] = True
        plan_filename = str(project.get("edit_plan_filename") or "").strip()
        if plan_filename and Path(plan_filename).name == plan_filename:
            store.write_json(project_id, plan_filename, plan)

    store.save(project)
    return {
        "script_text": clean_script,
        "settings": clean_settings,
    }


def resolve_project_script(
    store: ProjectStore,
    project: dict[str, Any],
) -> str:
    if "script_text" in project and project.get("script_text") is not None:
        return normalize_script_text(str(project.get("script_text") or ""))

    legacy_teleprompter = project.get("teleprompter")
    if isinstance(legacy_teleprompter, dict) and legacy_teleprompter.get(
        "script_text"
    ) is not None:
        return normalize_script_text(str(legacy_teleprompter["script_text"]))

    filenames: list[str] = []
    configured = str(project.get("original_script_filename") or "").strip()
    if configured:
        filenames.append(configured)
    if PROJECT_SCRIPT_FILENAME not in filenames:
        filenames.append(PROJECT_SCRIPT_FILENAME)
    for filename in filenames:
        if not filename or Path(filename).name != filename:
            continue
        path = store.path_for(project["id"]) / filename
        try:
            if path.is_file():
                return normalize_script_text(path.read_text(encoding="utf-8-sig"))
        except OSError:
            continue

    plan = project.get("edit_plan")
    if isinstance(plan, dict) and plan.get("script_text") is not None:
        return normalize_script_text(str(plan.get("script_text") or ""))
    return ""


def _project_settings(project: dict[str, Any]) -> dict[str, Any]:
    current = project.get("teleprompter_settings")
    if isinstance(current, dict):
        return current
    legacy = project.get("teleprompter")
    if isinstance(legacy, dict) and isinstance(legacy.get("settings"), dict):
        return legacy["settings"]
    return {}


def _save_linked_source_copy(
    script_text: str,
    source: Any,
) -> dict[str, Any] | None:
    if not isinstance(source, dict) or not str(source.get("path") or "").strip():
        return None
    saved_source = save_linked_article_copy(script_text, source)
    if not saved_source:
        raise TeleprompterFileError(
            "关联的编辑副本已经不存在；请重新打开原文或另存为，系统不会在旧路径偷偷重建文件。"
        )
    return saved_source


def _payload_from_raw(raw: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "script_text": normalize_script_text(str(raw.get("script_text") or "")),
        "settings": normalize_settings(
            raw.get("settings") if isinstance(raw.get("settings"), dict) else {},
        ),
    }
    source = payload["settings"].get("article_source")
    if isinstance(source, dict) and source.get("role", "original") == "original":
        source_path = str(source.get("path") or "").strip()
        if source_path:
            shared = matching_shared_article(Path(source_path), payload["script_text"])
            if shared:
                payload["settings"]["article_source"] = {
                    **source,
                    "path": str(shared),
                    "name": shared.name,
                    "original_path": str(shared),
                    "original_name": shared.name,
                }
                source = payload["settings"]["article_source"]
        linked_path = Path(str(source.get("path") or ""))
        if linked_path.parent.name == "口播原稿" and linked_path.suffix.lower() == ".md":
            try:
                payload["script_text"] = normalize_script_text(linked_path.read_text(encoding="utf-8-sig"))
            except (OSError, UnicodeError):
                pass
    payload["settings"]["reading_annotations"] = validated_annotations(
        payload["script_text"], payload["settings"].get("reading_annotations")
    )
    if not payload["settings"]["reading_annotations"]:
        payload["settings"]["reading_annotations"] = _source_annotations(
            payload["script_text"], payload["settings"]
        )
    return payload


def _source_annotations(script_text: str, settings: dict[str, Any]) -> dict[str, Any]:
    source = settings.get("article_source")
    source_path = str(source.get("path") or "").strip() if isinstance(source, dict) else ""
    return read_source_annotations(Path(source_path), script_text) if source_path else {}


def _load_legacy_session() -> dict[str, Any] | None:
    raw = _read_json_object(LEGACY_SESSION_PATH)
    if raw is None:
        return None
    legacy_settings: dict[str, Any] = {}
    mappings = {
        "use_gpu": "use_gpu",
        "animation_fps": "animation_fps",
        "main_geometry": "main_geometry",
        "overlay_geometry": "overlay_geometry",
        "main_window_state": "main_window_state",
        "article_source": "article_source",
        "microphone": "microphone",
    }
    for source_key, target_key in mappings.items():
        if source_key in raw:
            legacy_settings[target_key] = raw[source_key]
    if "threshold" in raw:
        legacy_settings["match_characters"] = 4
    microphone = raw.get("microphone")
    if isinstance(microphone, dict):
        legacy_settings["microphone_name"] = str(microphone.get("name") or "")
    if "topmost" in raw:
        legacy_settings["always_on_top"] = bool(raw["topmost"])
        legacy_settings["topmost"] = bool(raw["topmost"])
    legacy_settings["floating"] = True
    return {
        "script_text": normalize_script_text(str(raw.get("article") or "")),
        "settings": legacy_settings,
    }


def _draft_path(store: ProjectStore) -> Path:
    return store.root_dir / TELEPROMPTER_DRAFT_FILENAME


def _read_json_object(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, UnicodeError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _write_draft_file(
    path: Path,
    payload: dict[str, Any],
    *,
    migrated_from: str | None = None,
) -> None:
    document = {
        "version": TELEPROMPTER_STATE_VERSION,
        "script_text": payload["script_text"],
        "settings": payload["settings"],
        "updated_at": _now(),
    }
    if migrated_from:
        document["migrated_from"] = migrated_from
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(
        prefix=".teleprompter-",
        suffix=".json",
        dir=path.parent,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(document, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")
