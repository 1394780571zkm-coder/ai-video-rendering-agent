from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .pipeline import default_model_root, run_edit


def _progress(stage: str, fraction: float, message: str) -> None:
    print(f"[{fraction * 100:5.1f}%] {stage}: {message}", flush=True)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="本地纯程序化口播剪辑智能体")
    subparsers = parser.add_subparsers(dest="command", required=True)
    edit = subparsers.add_parser("edit", help="转写、程序匹配、声学剪辑并核验")
    edit.add_argument("--video", required=True, help="视频或音频路径")
    edit.add_argument("--script", required=True, help="正确口播原稿路径")
    edit.add_argument("--model-root", default=str(default_model_root()), help="本地 FunASR 模型根目录")
    edit.add_argument("--output", help="指定一个尚不存在的输出目录")
    edit.add_argument("--device", default="cpu", choices=["cpu", "cuda"], help="FunASR 运行设备")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "edit":
        try:
            report = run_edit(
                args.video,
                args.script,
                model_root=args.model_root,
                output_dir=args.output,
                device=args.device,
                progress_callback=_progress,
            )
        except Exception as exc:
            print(f"剪辑失败: {exc}", file=sys.stderr, flush=True)
            return 1
        print(json.dumps({"status": report["status"], "final_video": report["final_video"], "report": str(Path(report["output_dir"]) / "report.json")}, ensure_ascii=False, indent=2))
        return 0
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
