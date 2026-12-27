from __future__ import annotations

import ctypes
import re
import sys
import tkinter as tk
from dataclasses import dataclass
from pathlib import Path
from tkinter import filedialog, ttk

# Enable crisp High-DPI rendering on Windows
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(1)
except Exception:
    pass


DEFAULT_DIR = Path(str(Path(__file__).resolve().parents[1] / "口播素材"))
SENTENCE_HEADER_RE = re.compile(r"^\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\]\s*")
CHAR_TOKEN_RE = re.compile(r"(.)\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\]")


@dataclass(slots=True)
class CharTiming:
    char: str
    start: float
    end: float
    sent_start: float | None
    sent_end: float | None


def format_mmss(seconds: float) -> str:
    minutes = int(seconds // 60)
    rem = seconds - minutes * 60
    return f"{minutes:02d}:{rem:05.2f}"


def parse_timestamp_file(path: Path) -> tuple[list[str], dict[tuple[int, int], CharTiming], list[tuple[int, float, float]]]:
    """Parse a *_逐字时间戳.txt file into clean display lines and (line_no, col) -> CharTiming map."""
    raw_lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    display_lines: list[str] = []
    char_map: dict[tuple[int, int], CharTiming] = {}
    sentence_ranges: list[tuple[int, float, float]] = []

    for line_idx, raw_line in enumerate(raw_lines, start=1):
        sent_start: float | None = None
        sent_end: float | None = None
        m = SENTENCE_HEADER_RE.match(raw_line)
        body = raw_line
        if m:
            sent_start = float(m.group(1))
            sent_end = float(m.group(2))
            body = raw_line[m.end() :]
            sentence_ranges.append((line_idx, sent_start, sent_end))

        out_chars: list[str] = []
        pos = 0
        for tok in CHAR_TOKEN_RE.finditer(body):
            if tok.start() > pos:
                out_chars.extend(body[pos : tok.start()])
            ch = tok.group(1)
            s = float(tok.group(2))
            e = float(tok.group(3))
            col = len(out_chars)
            out_chars.append(ch)
            char_map[(line_idx, col)] = CharTiming(
                char=ch,
                start=s,
                end=e,
                sent_start=sent_start,
                sent_end=sent_end,
            )
            pos = tok.end()
        if pos < len(body):
            out_chars.extend(body[pos:])

        display_lines.append("".join(out_chars))

    return display_lines, char_map, sentence_ranges


class HoverTooltip:
    """Floating tooltip near the mouse cursor showing character timestamp details."""

    def __init__(self, parent: tk.Misc) -> None:
        self.parent = parent
        self.win: tk.Toplevel | None = None
        self.label: tk.Label | None = None

    def show(self, x_root: int, y_root: int, text: str) -> None:
        if self.win is None:
            self.win = tk.Toplevel(self.parent)
            self.win.wm_overrideredirect(True)
            self.win.attributes("-topmost", True)
            self.label = tk.Label(
                self.win,
                text=text,
                justify="left",
                background="#1E293B",
                foreground="#F8FAFC",
                relief="solid",
                borderwidth=1,
                padx=10,
                pady=6,
                font=("Microsoft YaHei UI", 10),
            )
            self.label.pack()
        else:
            assert self.label is not None
            self.label.config(text=text)
            self.win.deiconify()

        self.win.update_idletasks()
        w = self.win.winfo_width()
        h = self.win.winfo_height()
        sw = self.win.winfo_screenwidth()
        sh = self.win.winfo_screenheight()
        px = min(x_root + 16, sw - w - 12)
        py = min(y_root + 20, sh - h - 12)
        self.win.wm_geometry(f"+{px}+{py}")

    def hide(self) -> None:
        if self.win is not None:
            self.win.withdraw()


class TimestampViewerApp:
    def __init__(self, root: tk.Tk, initial_path: Path | None = None) -> None:
        self.root = root
        self.root.title("逐字时间戳可视化查看器")
        self.root.geometry("1280x820")
        self.root.minsize(900, 600)

        self.current_dir: Path = DEFAULT_DIR if DEFAULT_DIR.is_dir() else Path.cwd()
        self.files: list[Path] = []
        self.current_file: Path | None = None
        self.char_map: dict[tuple[int, int], CharTiming] = {}
        self.sentence_ranges: list[tuple[int, float, float]] = []
        self.font_size = 13
        self.search_matches: list[tuple[str, str]] = []
        self.search_cursor = -1

        self.tooltip = HoverTooltip(self.root)
        self._build_ui()

        if initial_path and initial_path.is_file():
            self.current_dir = initial_path.parent
            self._scan_directory(self.current_dir)
            self._load_file(initial_path)
        else:
            if initial_path and initial_path.is_dir():
                self.current_dir = initial_path
            self._scan_directory(self.current_dir)

    def _build_ui(self) -> None:
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except Exception:
            pass

        # Top toolbar
        toolbar = ttk.Frame(self.root, padding=(10, 8))
        toolbar.pack(fill="x")

        ttk.Button(toolbar, text="打开目录", command=self._choose_directory).pack(side="left", padx=(0, 6))
        ttk.Button(toolbar, text="打开文件", command=self._choose_file).pack(side="left", padx=(0, 14))

        ttk.Label(toolbar, text="查找:").pack(side="left")
        self.search_var = tk.StringVar()
        search_entry = ttk.Entry(toolbar, textvariable=self.search_var, width=22)
        search_entry.pack(side="left", padx=(4, 4))
        search_entry.bind("<Return>", lambda _e: self._find_next())
        ttk.Button(toolbar, text="下一个", command=self._find_next).pack(side="left", padx=(0, 14))

        ttk.Label(toolbar, text="跳转秒数:").pack(side="left")
        self.jump_var = tk.StringVar()
        jump_entry = ttk.Entry(toolbar, textvariable=self.jump_var, width=10)
        jump_entry.pack(side="left", padx=(4, 4))
        jump_entry.bind("<Return>", lambda _e: self._jump_to_time())
        ttk.Button(toolbar, text="跳转", command=self._jump_to_time).pack(side="left", padx=(0, 14))

        ttk.Button(toolbar, text="A-", width=3, command=lambda: self._change_font(-1)).pack(side="right", padx=(4, 0))
        ttk.Button(toolbar, text="A+", width=3, command=lambda: self._change_font(1)).pack(side="right", padx=(4, 0))
        ttk.Button(toolbar, text="复制选中时间", command=self._copy_selection_time).pack(side="right", padx=(0, 10))

        # Main split pane
        paned = ttk.PanedWindow(self.root, orient="horizontal")
        paned.pack(fill="both", expand=True, padx=10, pady=(0, 6))

        # Left file list
        left_frame = ttk.Frame(paned, width=290)
        paned.add(left_frame, weight=0)

        self.dir_label = ttk.Label(left_frame, text="", font=("Microsoft YaHei UI", 9), foreground="#475569")
        self.dir_label.pack(fill="x", pady=(0, 4))

        list_scroll = ttk.Scrollbar(left_frame, orient="vertical")
        self.file_listbox = tk.Listbox(
            left_frame,
            yscrollcommand=list_scroll.set,
            font=("Microsoft YaHei UI", 10),
            activestyle="none",
            selectbackground="#2563EB",
            selectforeground="#FFFFFF",
            borderwidth=1,
            relief="solid",
            width=36,
        )
        list_scroll.config(command=self.file_listbox.yview)
        self.file_listbox.pack(side="left", fill="both", expand=True)
        list_scroll.pack(side="right", fill="y")
        self.file_listbox.bind("<<ListboxSelect>>", self._on_file_select)

        # Right text viewer
        right_frame = ttk.Frame(paned)
        paned.add(right_frame, weight=1)

        text_scroll = ttk.Scrollbar(right_frame, orient="vertical")
        self.text = tk.Text(
            right_frame,
            wrap="word",
            yscrollcommand=text_scroll.set,
            font=("Microsoft YaHei UI", self.font_size),
            spacing1=6,
            spacing2=4,
            spacing3=10,
            padx=18,
            pady=14,
            background="#FFFFFF",
            foreground="#0F172A",
            selectbackground="#BFDBFE",
            selectforeground="#0F172A",
            borderwidth=1,
            relief="solid",
            cursor="arrow",
        )
        text_scroll.config(command=self.text.yview)
        self.text.pack(side="left", fill="both", expand=True)
        text_scroll.pack(side="right", fill="y")

        self.text.tag_configure("hover_char", background="#FDE047", foreground="#0F172A")
        self.text.tag_configure("search_hit", background="#FDBA74", foreground="#0F172A")

        # Keep Text read-only while still allowing selection/copy
        self.text.bind("<Key>", self._on_text_key)
        self.text.bind("<Motion>", self._on_mouse_move)
        self.text.bind("<Leave>", self._on_mouse_leave)
        self.text.bind("<<Selection>>", self._on_selection_change)

        # Bottom status bar
        status_frame = ttk.Frame(self.root, padding=(10, 4, 10, 8))
        status_frame.pack(fill="x")
        self.status_var = tk.StringVar(value="将鼠标移动到任意文字或数字上，即可查看该字在视频中的精确时间。")
        ttk.Label(
            status_frame,
            textvariable=self.status_var,
            font=("Microsoft YaHei UI", 10),
            foreground="#1E293B",
        ).pack(side="left", fill="x", expand=True)

    def _on_text_key(self, event: tk.Event) -> str | None:
        # Allow Ctrl+C / Ctrl+A / navigation keys, block edits
        if (event.state & 0x4) and event.keysym.lower() in ("c", "a", "f"):
            if event.keysym.lower() == "f":
                self._find_next()
            return None
        if event.keysym in ("Up", "Down", "Left", "Right", "Prior", "Next", "Home", "End"):
            return None
        return "break"

    def _choose_directory(self) -> None:
        chosen = filedialog.askdirectory(initialdir=str(self.current_dir), title="选择包含 *_逐字时间戳.txt 的目录")
        if chosen:
            self.current_dir = Path(chosen)
            self._scan_directory(self.current_dir)

    def _choose_file(self) -> None:
        chosen = filedialog.askopenfilename(
            initialdir=str(self.current_dir),
            title="选择逐字时间戳文本文件",
            filetypes=[("逐字时间戳文本", "*_逐字时间戳.txt"), ("文本文件", "*.txt"), ("所有文件", "*.*")],
        )
        if chosen:
            path = Path(chosen)
            self.current_dir = path.parent
            self._scan_directory(self.current_dir)
            self._load_file(path)

    def _scan_directory(self, directory: Path) -> None:
        self.dir_label.config(text=f"目录: {directory}")
        self.files = sorted(directory.rglob("*_逐字时间戳.txt"))
        self.file_listbox.delete(0, "end")
        for f in self.files:
            display_name = f.stem.replace("_逐字时间戳", "")
            self.file_listbox.insert("end", display_name)
        if self.files:
            self.file_listbox.selection_set(0)
            self._load_file(self.files[0])
        else:
            self.status_var.set(f"目录 {directory} 下未找到 *_逐字时间戳.txt 文件")

    def _on_file_select(self, _event: tk.Event) -> None:
        sel = self.file_listbox.curselection()
        if not sel:
            return
        idx = sel[0]
        if 0 <= idx < len(self.files):
            self._load_file(self.files[idx])

    def _load_file(self, path: Path) -> None:
        self.current_file = path
        lines, char_map, sentence_ranges = parse_timestamp_file(path)
        self.char_map = char_map
        self.sentence_ranges = sentence_ranges

        self.text.delete("1.0", "end")
        self.text.insert("1.0", "\n".join(lines))
        self.text.tag_remove("hover_char", "1.0", "end")
        self.text.tag_remove("search_hit", "1.0", "end")
        self.search_matches.clear()
        self.search_cursor = -1

        total_chars = len(char_map)
        total_dur = sentence_ranges[-1][2] if sentence_ranges else 0.0
        self.root.title(f"逐字时间戳可视化查看器 - {path.stem.replace('_逐字时间戳', '')}")
        self.status_var.set(
            f"已加载: {path.name} | 共 {total_chars} 字 | 总时长约 {total_dur:.2f}s ({format_mmss(total_dur)}) | 鼠标悬停任意字查看时间"
        )

    def _index_to_line_col(self, index_str: str) -> tuple[int, int]:
        line_s, col_s = index_str.split(".")
        return int(line_s), int(col_s)

    def _on_mouse_move(self, event: tk.Event) -> None:
        idx = self.text.index(f"@{event.x},{event.y}")
        bbox = self.text.bbox(idx)
        self.text.tag_remove("hover_char", "1.0", "end")

        if not bbox:
            self.tooltip.hide()
            return

        bx, by, bw, bh = bbox
        # Only trigger when cursor is actually within the character bounding box
        if not (bx <= event.x <= bx + max(bw, 10) and by <= event.y <= by + bh):
            self.tooltip.hide()
            return

        line_no, col = self._index_to_line_col(idx)
        timing = self.char_map.get((line_no, col))
        if timing is None:
            self.tooltip.hide()
            return

        self.text.tag_add("hover_char", idx, f"{idx}+1c")
        sent_info = ""
        if timing.sent_start is not None and timing.sent_end is not None:
            sent_info = f"\n整句: {timing.sent_start:.2f}s - {timing.sent_end:.2f}s ({format_mmss(timing.sent_start)} - {format_mmss(timing.sent_end)})"

        tip_text = (
            f"字: 「{timing.char}」\n"
            f"时间: {timing.start:.2f}s - {timing.end:.2f}s ({format_mmss(timing.start)} - {format_mmss(timing.end)})"
            f"{sent_info}"
        )
        self.tooltip.show(event.x_root, event.y_root, tip_text)
        self.status_var.set(
            f"当前字「{timing.char}」: {timing.start:.2f}s - {timing.end:.2f}s ({format_mmss(timing.start)} - {format_mmss(timing.end)})"
            + (f"  |  整句: {timing.sent_start:.2f}s - {timing.sent_end:.2f}s" if timing.sent_start is not None else "")
        )

    def _on_mouse_leave(self, _event: tk.Event) -> None:
        self.text.tag_remove("hover_char", "1.0", "end")
        self.tooltip.hide()

    def _selection_time_range(self) -> tuple[int, float, float] | None:
        try:
            start_idx = self.text.index("sel.first")
            end_idx = self.text.index("sel.last")
        except tk.TclError:
            return None

        cur = start_idx
        timings: list[CharTiming] = []
        while self.text.compare(cur, "<", end_idx):
            line_no, col = self._index_to_line_col(cur)
            t = self.char_map.get((line_no, col))
            if t is not None:
                timings.append(t)
            cur = self.text.index(f"{cur}+1c")

        if not timings:
            return None
        return len(timings), timings[0].start, timings[-1].end

    def _on_selection_change(self, _event: tk.Event) -> None:
        info = self._selection_time_range()
        if info is None:
            return
        count, s, e = info
        self.status_var.set(
            f"已选中 {count} 字 | 时间区间: {s:.2f}s - {e:.2f}s ({format_mmss(s)} - {format_mmss(e)}) | 时长: {e - s:.2f}s"
        )

    def _copy_selection_time(self) -> None:
        info = self._selection_time_range()
        if info is None:
            self.status_var.set("请先用鼠标拖选一段文字，再点击“复制选中时间”。")
            return
        count, s, e = info
        text_val = f"{s:.2f}-{e:.2f}"
        self.root.clipboard_clear()
        self.root.clipboard_append(text_val)
        self.status_var.set(f"已复制到剪贴板: {text_val}（共 {count} 字，{format_mmss(s)} - {format_mmss(e)}）")

    def _find_next(self) -> None:
        query = self.search_var.get().strip()
        if not query:
            return

        self.text.tag_remove("search_hit", "1.0", "end")
        self.search_matches.clear()

        pos = "1.0"
        while True:
            hit = self.text.search(query, pos, stopindex="end")
            if not hit:
                break
            end_hit = self.text.index(f"{hit}+{len(query)}c")
            self.search_matches.append((hit, end_hit))
            self.text.tag_add("search_hit", hit, end_hit)
            pos = end_hit

        if not self.search_matches:
            self.status_var.set(f"未找到: {query}")
            return

        self.search_cursor = (self.search_cursor + 1) % len(self.search_matches)
        hit_start, hit_end = self.search_matches[self.search_cursor]
        self.text.tag_remove("sel", "1.0", "end")
        self.text.tag_add("sel", hit_start, hit_end)
        self.text.see(hit_start)

        info = self._selection_time_range()
        if info:
            _, s, e = info
            self.status_var.set(
                f"匹配 {self.search_cursor + 1}/{len(self.search_matches)}「{query}」: {s:.2f}s - {e:.2f}s ({format_mmss(s)} - {format_mmss(e)})"
            )

    def _jump_to_time(self) -> None:
        raw = self.jump_var.get().strip()
        if not raw:
            return
        try:
            if ":" in raw:
                parts = raw.split(":")
                target = float(parts[0]) * 60 + float(parts[1])
            else:
                target = float(raw)
        except ValueError:
            self.status_var.set("请输入有效秒数（如 125.5）或 分:秒（如 02:05.5）")
            return

        best_line = 1
        for line_no, s, e in self.sentence_ranges:
            best_line = line_no
            if s <= target <= e or s >= target:
                break
        self.text.see(f"{best_line}.0")
        self.text.tag_remove("sel", "1.0", "end")
        self.text.tag_add("sel", f"{best_line}.0", f"{best_line}.end")
        self.status_var.set(f"已跳转到 {target:.2f}s ({format_mmss(target)}) 附近（第 {best_line} 句）")

    def _change_font(self, delta: int) -> None:
        self.font_size = max(10, min(28, self.font_size + delta))
        self.text.config(font=("Microsoft YaHei UI", self.font_size))


def main() -> None:
    initial = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    root = tk.Tk()
    TimestampViewerApp(root, initial_path=initial)
    root.mainloop()


if __name__ == "__main__":
    main()
