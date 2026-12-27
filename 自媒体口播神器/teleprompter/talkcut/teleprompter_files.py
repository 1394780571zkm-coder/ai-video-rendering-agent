from __future__ import annotations

from pathlib import Path
import os
from typing import Any

from pydantic import BaseModel

from .config import ROOT_DIR
from .reading_annotations import matching_shared_article, read_source_annotations
from .teleprompter_follow import (
    TeleprompterFollowError,
    load_desktop_teleprompter,
)


class TeleprompterFileError(RuntimeError):
    pass


class ArticleSelectRequest(BaseModel):
    initial_path: str = ""
    selected_path: str = ""


def select_article_dialog(initial_path: str = "", selected_path: str = "") -> dict[str, Any]:
    path_text = selected_path or _show_dialog(initial_path=initial_path)
    if not path_text:
        return {"cancelled": True}
    path = Path(path_text).resolve()
    try:
        desktop = load_desktop_teleprompter()
        text, encoding = desktop.read_article_file(path)
    except (OSError, UnicodeError, TeleprompterFollowError) as exc:
        raise TeleprompterFileError(f"无法读取提词文稿：{exc}") from exc
    if not text.strip():
        raise TeleprompterFileError("口播原稿是空的，请选择包含正文的文稿。")
    shared = matching_shared_article(path, text)
    if shared:
        path = shared
    return {
        "cancelled": False,
        "script_text": text,
        "reading_annotations": read_source_annotations(path, text),
        "source": {
            "path": str(path),
            "name": path.name,
            "encoding": encoding,
            "role": "original",
            "original_path": str(path),
            "original_name": path.name,
        },
    }


def save_linked_article_copy(
    script_text: str,
    source: dict[str, Any] | None,
) -> dict[str, Any] | None:
    if not isinstance(source, dict):
        return None
    path_text = str(source.get("path") or "").strip()
    if not path_text:
        return None
    path = Path(path_text).resolve()
    encoding = str(source.get("encoding") or "utf-8")
    original_text = str(source.get("original_path") or "").strip()
    original_path = Path(original_text).resolve() if original_text else None

    # Old versions stored the original itself as the write-back target. Migrate
    # that association to a sibling copy before writing even one new character.
    if not original_path and str(source.get("role") or "") not in {"copy", "body"}:
        if not path.is_file():
            return None
        original_path = path
        path = _available_sibling_path(original_path, "副本")
        source = {
            **source,
            "path": str(path),
            "name": path.name,
            "role": "copy",
            "original_path": str(original_path),
            "original_name": original_path.name,
        }
    elif original_path and path == original_path:
        if not original_path.is_file():
            return None
        path = _available_sibling_path(original_path, "副本")
        source = {
            **source,
            "path": str(path),
            "name": path.name,
            "role": "copy",
        }
    elif not path.is_file():
        # A missing former target is never silently recreated.
        return None

    try:
        desktop = load_desktop_teleprompter()
        desktop.write_article_file(path, script_text, encoding)
    except (OSError, UnicodeError, TeleprompterFollowError) as exc:
        raise TeleprompterFileError(f"自动保存编辑副本失败：{exc}") from exc
    return {
        **source,
        "path": str(path),
        "name": path.name,
        "encoding": encoding,
    }


def _available_sibling_path(path: Path, label: str) -> Path:
    candidate = path.with_name(f"{path.stem}{label}{path.suffix}")
    if not candidate.exists():
        return candidate
    for number in range(2, 10_000):
        candidate = path.with_name(f"{path.stem}{label}{number}{path.suffix}")
        if not candidate.exists():
            return candidate
    raise TeleprompterFileError(f"无法为“{path.name}”生成可用的{label}文件名。")


def _show_dialog(*, initial_path: str) -> str:
    try:
        import tkinter as tk
        from tkinter import filedialog
    except Exception as exc:
        raise TeleprompterFileError(f"系统文件窗口不可用：{exc}") from exc

    root = tk.Tk()
    root.withdraw()
    try:
        root.attributes("-topmost", True)
    except tk.TclError:
        pass
    shared = Path(os.environ.get("SELF_MEDIA_ARTICLE_DIR", str(ROOT_DIR)))
    initial = shared if shared.is_dir() and os.environ.get("SELF_MEDIA_ARTICLE_DIR") else Path(initial_path) if initial_path else ROOT_DIR
    if initial.is_file():
        initial_directory = initial.parent
    else:
        initial_directory = initial if initial.is_dir() else ROOT_DIR
    filetypes = [
        ("Markdown / TXT", "*.md *.txt"),
        ("Markdown", "*.md"),
        ("Text", "*.txt"),
    ]
    try:
        root.update_idletasks()
        result = filedialog.askopenfilename(
            title="选择正确口播稿",
            initialdir=str(initial_directory),
            filetypes=filetypes,
            parent=root,
        )
    finally:
        root.destroy()
    return str(result or "")
