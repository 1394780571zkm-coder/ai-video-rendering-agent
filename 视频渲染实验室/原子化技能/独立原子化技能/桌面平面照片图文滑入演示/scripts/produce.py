"""
produce.py — 「桌面平面照片图文滑入演示」一键生产与验收流水线
依次执行：
  1. 事前 JSON 硬规则预检（qa_check.py）
  2. 多进程无状态渲染（scene_runner.py，强制 -an 零音轨）
  3. 事后 MP4 硬规则验收（qa_check.py -> qa_report.json）
  4. 自动抽取 20 帧节奏拼图（preview_sheet.py）供肉眼 1:1 审图
"""
import os
import subprocess
import sys

SKILL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENGINE_DIR = os.path.join(SKILL_ROOT, "复现代码")
SCRIPTS_DIR = os.path.join(SKILL_ROOT, "scripts")


def run_step(cmd, title):
    print(f"\n=== [{title}] ===")
    res = subprocess.run(cmd)
    if res.returncode != 0:
        raise SystemExit(f"步骤失败：{title} (exit {res.returncode})")


def main():
    if len(sys.argv) < 3:
        print("Usage: python produce.py <scene_spec.json> <output.mp4> [width=1920] [height=1080] [fps=30]")
        sys.exit(1)

    spec_p = os.path.abspath(sys.argv[1])
    mp4_p = os.path.abspath(sys.argv[2])
    w = sys.argv[3] if len(sys.argv) > 3 else "1920"
    h = sys.argv[4] if len(sys.argv) > 4 else "1080"
    fps = sys.argv[5] if len(sys.argv) > 5 else "30"

    out_dir = os.path.dirname(mp4_p)
    stem = os.path.splitext(os.path.basename(mp4_p))[0]
    qa_json = os.path.join(out_dir, f"{stem}_qa_report.json")
    sheet_jpg = os.path.join(out_dir, f"{stem}_20帧拼图.jpg")

    py = sys.executable
    run_step([py, os.path.join(ENGINE_DIR, "qa_check.py"), spec_p], "1/4 事前 JSON 硬规则预检")
    run_step([py, os.path.join(ENGINE_DIR, "scene_runner.py"), spec_p, mp4_p, w, h, fps], "2/4 6-DOF 多进程视频渲染")
    run_step([py, os.path.join(ENGINE_DIR, "qa_check.py"), spec_p, mp4_p, qa_json], "3/4 事后 MP4 硬规则实测")
    run_step([py, os.path.join(SCRIPTS_DIR, "preview_sheet.py"), mp4_p, sheet_jpg, "20", "5"], "4/4 抽取 20 帧拼图供肉眼审图")
    print(f"\n[produce] 全流程通过！请务必用视觉审阅 {sheet_jpg} 后再交付。")


if __name__ == "__main__":
    main()
