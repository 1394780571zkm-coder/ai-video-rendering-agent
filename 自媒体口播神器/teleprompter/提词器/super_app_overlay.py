from __future__ import annotations

import argparse
import json
import logging
import os
import queue
import threading
import time
import traceback
import tkinter as tk
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

try:
    from .teleprompter_app import TransparentPromptWindow
    from .teleprompter_core import build_cues
except ImportError:  # Executed directly by the native overlay child process.
    from teleprompter_app import TransparentPromptWindow
    from teleprompter_core import build_cues


LOGGER = logging.getLogger("talkcut.native_overlay")
from talkcut.reading_annotations import cue_camera_flags


def _create_overlay_root() -> tk.Tk:
    try:
        return tk.Tk()
    except tk.TclError as exc:
        # A temporary read failure in the bundled Tcl scripts would otherwise
        # make the web client stop an already working microphone.
        if "tk.tcl" not in str(exc) and "init.tcl" not in str(exc):
            raise
        LOGGER.warning("Retrying Tk initialization after script read failure", exc_info=True)
        time.sleep(0.15)
        return tk.Tk()


def _write_state_atomic(path: Path | None, payload: dict[str, Any]) -> None:
    if path is None:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
        try:
            temporary.write_text(
                json.dumps(payload, ensure_ascii=False),
                encoding="utf-8",
            )
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
    except OSError:
        pass


class SuperAppOverlay:
    """Native transparent child window controlled by the TalkCut web workbench."""

    POLL_INTERVAL_SECONDS = 0.16
    DOCUMENT_REFRESH_SECONDS = 0.9
    DISCONNECT_GRACE_SECONDS = 45.0
    REQUEST_TIMEOUT_SECONDS = 3.0

    def __init__(
        self,
        base_url: str,
        project_id: str | None,
        *,
        standby: bool = False,
        control_file: str = "",
        state_file: str = "",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.project_id = project_id or ""
        self.visible = not standby
        self.control_path = Path(control_file) if control_file else None
        self.state_path = Path(state_file) if state_file else None
        self._control_seq = 1 if self.control_path else 0
        self._control_mtime_ns = -1
        self._document_loaded = False
        self._wake_poll_event = threading.Event()
        self.root = _create_overlay_root()
        self.root.withdraw()
        self.root.report_callback_exception = self._report_callback_exception
        self.events: queue.Queue[tuple[str, Any]] = queue.Queue()
        self.stop_event = threading.Event()
        self.script_text = ""
        self.cues: list[str] = []
        self.current_index = 0
        self.recognized_index: int | None = None
        self.last_match_event_id = 0
        self.last_position_event_id = 0
        self.line_chars = 10
        self.settings: dict[str, Any] = {}
        self.constant_reset_token = 0
        self.constant_last_tick = time.perf_counter()
        self.position_restored = False
        self.last_server_contact = time.monotonic()
        self.connected_once = False
        self.overlay = TransparentPromptWindow(
            self.root,
            self.manual_move,
            self.manual_seek,
            lambda active: None,
            self.persist_geometry,
        )
        if self.visible:
            self.overlay.show()
            self._wake_poll_event.set()
        else:
            self.overlay.hide()
            self._wake_poll_event.set()
        self._publish_state()
        self.root.after(35, self._drain_events)
        self.root.after(16, self._constant_tick)
        threading.Thread(
            target=self._poll,
            name="talkcut-native-overlay-poll",
            daemon=True,
        ).start()

    @property
    def document_path(self) -> str:
        if self.project_id:
            return f"/api/projects/{self.project_id}/teleprompter"
        return "/api/teleprompter/draft"

    def _publish_state(self) -> None:
        _write_state_atomic(
            self.state_path,
            {
                "pid": os.getpid(),
                "visible": bool(self.visible),
                "seq": int(self._control_seq),
                "updated_at": time.time(),
            },
        )

    def _prime_initial_state(self) -> None:
        """Fetch current script and follow position right before showing the overlay."""
        try:
            doc = self._request("GET", self.document_path, timeout=1.2)
            self._apply_document(doc)
            self._document_loaded = True
            self.last_server_contact = time.monotonic()
            self.connected_once = True
        except Exception:
            pass
        try:
            status = self._request("GET", "/api/teleprompter/follow/status", timeout=1.0)
            self._apply_status(status)
            self.last_server_contact = time.monotonic()
            self.connected_once = True
        except Exception:
            pass

    def _check_control_file(self) -> bool:
        path = self.control_path
        if path is None:
            return False
        try:
            stat = path.stat()
        except OSError:
            return False
        if stat.st_mtime_ns == self._control_mtime_ns:
            return False
        try:
            command = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            return False
        if not isinstance(command, dict):
            return False
        self._control_mtime_ns = stat.st_mtime_ns
        seq = int(command.get("seq") or 0)
        if seq <= self._control_seq and self._control_mtime_ns != stat.st_mtime_ns:
            return False
        if command.get("shutdown"):
            self._control_seq = max(self._control_seq, seq)
            self.visible = False
            self._publish_state()
            return True

        next_base_url = str(command.get("base_url") or self.base_url).rstrip("/")
        next_project_id = str(command.get("project_id") or "").strip()
        next_visible = bool(command.get("visible", True))
        recover = bool(command.get("recover", False))

        endpoint_changed = (
            next_base_url != self.base_url or next_project_id != self.project_id
        )
        self.base_url = next_base_url
        self.project_id = next_project_id
        if endpoint_changed:
            self._document_loaded = False

        if next_visible:
            was_hidden = not self.visible
            self.visible = True
            self.last_server_contact = time.monotonic()
            if was_hidden or recover or endpoint_changed:
                self.last_position_event_id = 0
                self.last_match_event_id = 0
                self._document_loaded = False
                if recover:
                    self.position_restored = False
                    geometry = str(self.settings.get("overlay_geometry") or "")
                    if geometry:
                        self.overlay.set_position(geometry)
                        self.position_restored = True
            self.overlay.show()
            self._wake_poll_event.set()
        else:
            self.visible = False
            self.overlay.hide()

        self._control_seq = max(self._control_seq, seq)
        self._publish_state()
        return False

    def run(self) -> None:
        try:
            self.root.mainloop()
        finally:
            self.stop_event.set()
            self._wake_poll_event.set()

    def manual_move(self, direction: int) -> None:
        if self.cues:
            self.current_index = max(
                0,
                min(len(self.cues) - 1, self.current_index + (-1 if direction < 0 else 1)),
            )
            self.recognized_index = None
            self.overlay.update_prompt(
                self.cues,
                self.current_index,
                highlight_index=None,
            )
        self._post_background(
            "/api/teleprompter/follow/seek",
            {"direction": -1 if direction < 0 else 1},
        )

    def manual_seek(self, index: int) -> None:
        if self.cues:
            self.current_index = max(0, min(len(self.cues) - 1, int(index)))
            self.recognized_index = None
            self.overlay.update_prompt(
                self.cues,
                self.current_index,
                highlight_index=None,
            )
        self._post_background(
            "/api/teleprompter/follow/seek",
            {"index": max(0, int(index))},
        )

    def persist_geometry(self) -> None:
        geometry = self.overlay.geometry()

        def worker() -> None:
            try:
                payload = self._request("GET", self.document_path)
                settings = dict(payload.get("settings") or {})
                settings["overlay_geometry"] = geometry
                settings["always_on_top"] = bool(
                    settings.get("always_on_top", True)
                )
                self._request(
                    "PUT",
                    self.document_path,
                    {
                        "script_text": str(payload.get("script_text") or ""),
                        "settings": settings,
                    },
                )
            except Exception:
                return

        threading.Thread(
            target=worker,
            name="talkcut-native-overlay-save-position",
            daemon=True,
        ).start()

    def _post_background(self, path: str, payload: dict[str, Any]) -> None:
        def worker() -> None:
            try:
                self._request("POST", path, payload)
            except Exception:
                return

        threading.Thread(
            target=worker,
            name="talkcut-native-overlay-command",
            daemon=True,
        ).start()

    def _poll(self) -> None:
        next_document_refresh = 0.0
        standby_primed = False
        while not self.stop_event.is_set():
            self._wake_poll_event.wait(self.POLL_INTERVAL_SECONDS)
            self._wake_poll_event.clear()
            if self.stop_event.is_set():
                return
            if not self.visible:
                self.last_server_contact = time.monotonic()
                if not standby_primed:
                    standby_primed = True
                    try:
                        self.events.put(
                            ("document", self._request("GET", self.document_path, timeout=1.0))
                        )
                        self._document_loaded = True
                    except Exception:
                        pass
                continue
            now = time.monotonic()
            if not self._document_loaded or now >= next_document_refresh:
                try:
                    self.events.put(
                        ("document", self._request("GET", self.document_path))
                    )
                    self._document_loaded = True
                    self.last_server_contact = time.monotonic()
                    self.connected_once = True
                    next_document_refresh = now + self.DOCUMENT_REFRESH_SECONDS
                except Exception as exc:
                    self.events.put(("connection_error", str(exc)))
                    next_document_refresh = now + 0.25
            try:
                self.events.put(
                    (
                        "status",
                        self._request("GET", "/api/teleprompter/follow/status"),
                    )
                )
                self.last_server_contact = time.monotonic()
                self.connected_once = True
            except Exception:
                pass
            if (
                self.connected_once
                and time.monotonic() - self.last_server_contact
                >= self.DISCONNECT_GRACE_SECONDS
            ):
                LOGGER.error(
                    "Main workbench has been unreachable for %.1f seconds; "
                    "closing native overlay",
                    self.DISCONNECT_GRACE_SECONDS,
                )
                self.events.put(("shutdown", None))
                return

    @staticmethod
    def _report_callback_exception(
        exception_type: type[BaseException],
        exception: BaseException,
        exception_traceback: Any,
    ) -> None:
        LOGGER.error(
            "Unhandled Tk callback exception\n%s",
            "".join(
                traceback.format_exception(
                    exception_type,
                    exception,
                    exception_traceback,
                )
            ),
        )

    def _drain_events(self) -> None:
        if self._check_control_file():
            self.stop_event.set()
            self._wake_poll_event.set()
            self.root.destroy()
            return
        if self.visible:
            try:
                if self.overlay.window.state() == "withdrawn":
                    self.visible = False
                    self._publish_state()
            except tk.TclError:
                pass
        should_shutdown = False
        try:
            while True:
                kind, payload = self.events.get_nowait()
                if kind == "document":
                    self._apply_document(payload)
                elif kind == "status":
                    self._apply_status(payload)
                elif kind == "shutdown":
                    should_shutdown = True
                    break
        except queue.Empty:
            pass
        if should_shutdown:
            if self.control_path is not None:
                self.visible = False
                self.overlay.hide()
                self._publish_state()
            else:
                self.stop_event.set()
                self._wake_poll_event.set()
                self.root.destroy()
                return
        if not self.stop_event.is_set():
            self.root.after(35, self._drain_events)

    def _apply_document(self, payload: dict[str, Any]) -> None:
        script_text = str(payload.get("script_text") or "")
        settings = dict(payload.get("settings") or {})
        previous_settings = self.settings
        line_chars = max(6, min(30, int(settings.get("line_chars", 10))))
        if script_text != self.script_text or line_chars != self.line_chars:
            self.script_text = script_text
            self.line_chars = line_chars
            self.cues = (
                build_cues(script_text, max_chars=line_chars)
                if script_text
                else []
            )
            self.current_index = min(
                self.current_index,
                max(0, len(self.cues) - 1),
            )
            self.overlay.update_prompt(
                self.cues,
                self.current_index,
                highlight_index=self.recognized_index,
                animate=False,
            )
        self.settings = settings
        self.overlay._camera_flags = cue_camera_flags(script_text, self.cues, settings.get("reading_annotations"))
        self.overlay._render_prompt(self.overlay._visual_center)
        reset_token = max(0, int(settings.get("constant_reset_token", 0)))
        if reset_token != self.constant_reset_token:
            self.constant_reset_token = reset_token
            self.current_index = 0
            self.recognized_index = 0 if self.cues else None
            self.overlay.set_visual_center(0.0, highlight_current=True)
        self.constant_last_tick = time.perf_counter()
        topmost = bool(settings.get("always_on_top", True))
        if topmost != bool(previous_settings.get("always_on_top", True)):
            self.overlay.set_topmost(topmost)
        animation_fps = int(settings.get("animation_fps", 60))
        if animation_fps != int(previous_settings.get("animation_fps", 60)):
            self.overlay.set_animation_fps(animation_fps)
        display_settings = (
            float(settings.get("font_size", 54.0)),
            float(settings.get("line_height", 1.65)),
            str(settings.get("text_color", "#ffffff")),
        )
        previous_display_settings = (
            float(previous_settings.get("font_size", 54.0)),
            float(previous_settings.get("line_height", 1.65)),
            str(previous_settings.get("text_color", "#ffffff")),
        )
        if not previous_settings or display_settings != previous_display_settings:
            self.overlay.set_display_settings(
                font_size=display_settings[0],
                line_height=display_settings[1],
                text_color=display_settings[2],
            )
        geometry = str(settings.get("overlay_geometry") or "")
        if geometry and not self.position_restored:
            self.overlay.set_position(geometry)
            self.position_restored = True
        display_scale = max(
            0.6,
            min(1.8, float(settings.get("overlay_scale", 1.0))),
        )
        previous_display_scale = max(
            0.6,
            min(1.8, float(previous_settings.get("overlay_scale", 1.0))),
        )
        if not previous_settings or display_scale != previous_display_scale:
            self.overlay.set_display_scale(display_scale)
        focus_position = max(
            0.2,
            min(0.8, float(settings.get("focus_position", 0.5))),
        )
        previous_focus_position = max(
            0.2,
            min(0.8, float(previous_settings.get("focus_position", 0.5))),
        )
        if not previous_settings or focus_position != previous_focus_position:
            self.overlay.set_focus_position(focus_position)

    def _constant_tick(self) -> None:
        now = time.perf_counter()
        elapsed = min(0.1, max(0.0, now - self.constant_last_tick))
        self.constant_last_tick = now
        if (
            self.visible
            and self.settings.get("mode") == "constant"
            and bool(self.settings.get("constant_playing"))
            and self.cues
        ):
            speed = max(10.0, min(120.0, float(self.settings.get("speed", 42.0))))
            center, at_end = self.overlay.advance_prompt_pixels(speed * elapsed)
            self.current_index = max(0, min(len(self.cues) - 1, round(center)))
            self.recognized_index = self.current_index
            if at_end:
                self.settings["constant_playing"] = False
        if not self.stop_event.is_set():
            self.root.after(16, self._constant_tick)

    def _apply_status(self, payload: dict[str, Any]) -> None:
        if not payload.get("running"):
            return
        raw_cues = payload.get("cues")
        if isinstance(raw_cues, list) and raw_cues:
            cues = [str(item) for item in raw_cues]
            if cues != self.cues:
                self.cues = cues
        try:
            position_event_id = int(payload.get("position_event_id", 0))
        except (TypeError, ValueError):
            position_event_id = 0
        if (
            position_event_id > 0
            and position_event_id != getattr(self, "last_position_event_id", 0)
            and self.cues
        ):
            try:
                target_index = int(payload.get("current_index", 0))
            except (TypeError, ValueError):
                target_index = 0
            maximum = len(self.cues) - 1
            target_index = max(0, min(target_index, maximum))
            self.last_position_event_id = position_event_id
            self.current_index = target_index
            self.recognized_index = target_index
            self.overlay.update_prompt(
                self.cues,
                target_index,
                highlight_index=target_index,
                animate=False,
            )
        raw_event_id = payload.get("match_event_id", 0)
        raw_matched_characters = payload.get("matched_characters", 0)
        raw_required_characters = payload.get("match_characters", 4)
        try:
            event_id = int(raw_event_id)
            matched_characters = int(raw_matched_characters)
            required_characters = max(1, min(10, int(raw_required_characters)))
        except (TypeError, ValueError):
            return
        if event_id <= 0 or event_id == self.last_match_event_id:
            return
        if matched_characters < required_characters:
            return
        raw_recognized_index = payload.get("recognized_index")
        raw_target_index = payload.get("current_index", raw_recognized_index)
        try:
            recognized_index = int(raw_recognized_index)
            target_index = int(raw_target_index)
        except (TypeError, ValueError):
            return
        maximum = max(0, len(self.cues) - 1)
        recognized_index = max(0, min(recognized_index, maximum))
        target_index = max(0, min(target_index, maximum))
        self.last_match_event_id = event_id
        self.current_index = target_index
        self.recognized_index = recognized_index
        self.overlay.update_prompt(
            self.cues,
            target_index,
            highlight_index=recognized_index,
        )

    def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        data = None
        headers = {"Accept": "application/json"}
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(
            f"{self.base_url}{path}",
            data=data,
            headers=headers,
            method=method,
        )
        effective_timeout = timeout if timeout is not None else self.REQUEST_TIMEOUT_SECONDS
        try:
            with urllib.request.urlopen(request, timeout=effective_timeout) as response:
                result = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise RuntimeError(str(exc)) from exc
        return result if isinstance(result, dict) else {}


def _configure_logging(log_file: str) -> None:
    if not log_file:
        return
    path = Path(log_file)
    path.parent.mkdir(parents=True, exist_ok=True)
    handler = logging.FileHandler(path, encoding="utf-8")
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    )
    LOGGER.setLevel(logging.INFO)
    LOGGER.addHandler(handler)


def _signal_ready(ready_file: str) -> None:
    if not ready_file:
        return
    path = Path(ready_file)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "pid": os.getpid(),
                "launcher_pid": os.getppid(),
                "ready_at": time.time(),
            }
        ),
        encoding="utf-8",
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:17920/teleprompter",
    )
    parser.add_argument("--project-id", default="")
    parser.add_argument("--ready-file", default="")
    parser.add_argument("--control-file", default="")
    parser.add_argument("--state-file", default="")
    parser.add_argument("--standby", action="store_true")
    parser.add_argument("--log-file", default="")
    args = parser.parse_args()
    _configure_logging(args.log_file)
    try:
        overlay = SuperAppOverlay(
            args.base_url,
            args.project_id or None,
            standby=bool(args.standby),
            control_file=args.control_file,
            state_file=args.state_file,
        )
        _signal_ready(args.ready_file)
        LOGGER.info(
            "Native overlay ready pid=%s standby=%s base_url=%s project_id=%s",
            os.getpid(),
            bool(args.standby),
            args.base_url,
            args.project_id or "<draft>",
        )
        overlay.run()
        LOGGER.info("Native overlay closed normally")
    except BaseException:
        LOGGER.exception("Native overlay crashed during startup or runtime")
        raise


if __name__ == "__main__":
    main()
