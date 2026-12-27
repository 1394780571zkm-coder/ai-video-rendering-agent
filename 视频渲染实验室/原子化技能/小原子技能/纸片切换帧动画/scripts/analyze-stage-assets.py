#!/usr/bin/env python3
"""Validate registered stage assets and emit deterministic alpha bounds.

The scene plan is authored next to its source assets. Every foreground, prop,
actor, and actor state must be a transparent full-canvas layer exported from
the same master scene. Backgrounds are allowed to be opaque.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any, Iterable

from PIL import Image


ID_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--output", type=Path)
    return parser.parse_args()


def iter_assets(scene: dict[str, Any]) -> Iterable[tuple[str, dict[str, Any], bool]]:
    yield "background", scene["background"], False
    for group in ("rear", "actors", "props", "foreground"):
        for item in scene.get(group, []):
            yield group, item, True
            for state in item.get("states", []):
                merged = {**state, "id": f'{item["id"]}--{state["id"]}'}
                yield "states", merged, True


def resolve_asset(plan_path: Path, value: str) -> Path:
    candidate = Path(value)
    if not candidate.is_absolute():
        candidate = plan_path.parent / candidate
    return candidate.resolve()


def alpha_bbox(image: Image.Image) -> tuple[int, int, int, int] | None:
    if "A" not in image.getbands():
        return None
    return image.getchannel("A").getbbox()


def main() -> int:
    args = parse_args()
    plan_path = args.plan.resolve()
    plan = json.loads(plan_path.read_text(encoding="utf-8-sig"))
    errors: list[str] = []
    report: dict[str, Any] = {
        "plan": str(plan_path),
        "schema_version": plan.get("schema_version"),
        "scenes": [],
    }

    if plan.get("schema_version") != 1:
        errors.append("schema_version 必须为 1")
    composition_id = plan.get("composition_id", "")
    if not ID_PATTERN.fullmatch(str(composition_id)):
        errors.append(f"composition_id 必须是 ASCII kebab-case: {composition_id!r}")
    experimental_raw = plan.get("experimental_features", [])
    if not isinstance(experimental_raw, list) or any(not isinstance(value, str) for value in experimental_raw):
        errors.append("experimental_features 必须是字符串数组")
        experimental_features: set[str] = set()
    else:
        experimental_features = set(experimental_raw)
        unknown_features = experimental_features - {"state-switch"}
        if unknown_features:
            errors.append(f"未知 experimental_features: {sorted(unknown_features)}")
    canvas = plan.get("canvas") or {}
    if (canvas.get("width"), canvas.get("height"), canvas.get("fps")) != (1920, 1080, 30):
        errors.append("当前版本画布只能是 1920x1080、30fps")
    if (plan.get("audio") or {}).get("enabled") is not False:
        errors.append("当前版本只支持 audio.enabled=false；有声计划尚未接入生产入口")
    if not str(plan.get("source_text") or "").strip():
        errors.append("source_text 不能为空")
    if len(plan.get("scenes") or []) != 1:
        errors.append("当前一个计划必须且只能包含一个完整舞台场景")

    scene_ids: set[str] = set()
    for scene in plan.get("scenes", []):
        scene_id = scene.get("id", "")
        if not scene_id or scene_id in scene_ids:
            errors.append(f"场景 id 缺失或重复: {scene_id!r}")
        elif not ID_PATTERN.fullmatch(scene_id):
            errors.append(f"场景 id 必须是 ASCII kebab-case: {scene_id!r}")
        scene_ids.add(scene_id)

        master_id = scene.get("master_id")
        master_path = resolve_asset(plan_path, scene.get("master_image", ""))
        if not master_id:
            errors.append(f"{scene_id}: master_id 不能为空")
        elif not ID_PATTERN.fullmatch(str(master_id)):
            errors.append(f"{scene_id}: master_id 必须是 ASCII kebab-case: {master_id!r}")
        if not master_path.is_file():
            errors.append(f"{scene_id}: 母场景不存在: {master_path}")
            continue

        with Image.open(master_path) as master_image:
            registered_size = master_image.size
        if abs((registered_size[0] / registered_size[1]) - (16 / 9)) > 0.01:
            errors.append(f"{scene_id}: 母场景必须接近16:9，当前为 {registered_size}")

        original_items = [scene.get("background", {})]
        for group_name in ("rear", "actors", "props", "foreground"):
            original_items.extend(scene.get(group_name, []))
        for item in original_items:
            item_id = item.get("id", "")
            if item_id and not ID_PATTERN.fullmatch(item_id):
                errors.append(f"{scene_id}: 实体 id 必须是 ASCII kebab-case: {item_id!r}")
            state_ids: set[str] = set()
            for state in item.get("states", []):
                state_id = state.get("id", "")
                if not state_id or state_id in state_ids or not ID_PATTERN.fullmatch(state_id):
                    errors.append(f"{scene_id}/{item_id}: state id 缺失、重复或不是 ASCII kebab-case: {state_id!r}")
                state_ids.add(state_id)
            initial_state = item.get("initial_state")
            if initial_state and initial_state not in state_ids:
                errors.append(f"{scene_id}/{item_id}: initial_state 不存在: {initial_state}")

        z_values: dict[str, int] = {}
        assets: dict[str, Any] = {}
        for group, item, alpha_required in iter_assets(scene):
            asset_id = item.get("id", "")
            image_value = item.get("image", "")
            if not asset_id or asset_id in assets:
                errors.append(f"{scene_id}: 资产 id 缺失或重复: {asset_id!r}")
                continue
            asset_path = resolve_asset(plan_path, image_value)
            if not asset_path.is_file():
                errors.append(f"{scene_id}/{asset_id}: 文件不存在: {asset_path}")
                continue

            with Image.open(asset_path) as image:
                size = image.size
                bbox = alpha_bbox(image)
                mode = image.mode

            if size != registered_size:
                errors.append(
                    f"{scene_id}/{asset_id}: {size} 与母场景 {registered_size} 尺寸不一致"
                )
            if alpha_required and bbox is None:
                errors.append(f"{scene_id}/{asset_id}: 必须是带 Alpha 的透明 PNG")
            if alpha_required and bbox == (0, 0, size[0], size[1]):
                errors.append(f"{scene_id}/{asset_id}: Alpha 覆盖整画布，疑似未抠图")

            if bbox is None:
                bbox = (0, 0, size[0], size[1])
            left, top, right, bottom = bbox
            pivot = item.get("pivot") or {
                "x": (left + right) / 2 / size[0],
                "y": bottom / size[1],
            }
            assets[asset_id] = {
                "group": group,
                "source": str(asset_path),
                "mode": mode,
                "width": size[0],
                "height": size[1],
                "bbox_px": [left, top, right, bottom],
                "bbox_norm": [
                    round(left / size[0], 6),
                    round(top / size[1], 6),
                    round(right / size[0], 6),
                    round(bottom / size[1], 6),
                ],
                "pivot_norm": [round(float(pivot["x"]), 6), round(float(pivot["y"]), 6)],
            }
            if "z" in item:
                z_values[asset_id] = int(item["z"])

        actor_ids = {item["id"] for item in scene.get("actors", [])}
        prop_ids = {item["id"] for item in scene.get("props", [])}
        entity_ids = actor_ids | prop_ids | {
            item["id"] for item in scene.get("rear", []) + scene.get("foreground", [])
        }
        for owner in [*scene.get("props", []), *scene.get("foreground", [])]:
            for target in owner.get("occludes", []):
                if target not in entity_ids:
                    errors.append(f"{scene_id}/{owner['id']}: occludes 目标不存在: {target}")
                elif z_values.get(owner["id"], 0) <= z_values.get(target, 0):
                    errors.append(
                        f"{scene_id}/{owner['id']}: z 必须高于被遮挡对象 {target}"
                    )

        group_z = {
            "background": [int(scene["background"].get("z", 0))],
            "rear": [int(item.get("z", 0)) for item in scene.get("rear", [])],
            "actors": [int(item.get("z", 0)) for item in scene.get("actors", [])],
            "props": [int(item.get("z", 0)) for item in scene.get("props", [])],
            "foreground": [int(item.get("z", 0)) for item in scene.get("foreground", [])],
        }
        ordered_groups = ["background", "rear", "actors", "props", "foreground"]
        previous_name = None
        previous_max = None
        for group_name in ordered_groups:
            values = group_z[group_name]
            if not values:
                continue
            current_min = min(values)
            if previous_max is not None and previous_max >= current_min:
                errors.append(
                    f"{scene_id}: 层序必须是 background < rear < actors < props < foreground，"
                    f"但 {previous_name} max={previous_max}，{group_name} min={current_min}"
                )
            previous_name = group_name
            previous_max = max(values)

        valid_events = {
            "idle_rock",
            "ensemble_discussion",
            "stepped_traverse",
            "enter_wobble",
            "exit_wobble",
            "reaction_turn",
            "point_beat",
            "state_switch",
            "camera_focus",
            "camera_reset",
            "spotlight",
            "reaction_symbol",
            "burst",
        }
        duration_frames = int(scene.get("duration_frames", 0))
        channel_intervals: dict[tuple[str, str], list[tuple[int, int, str]]] = {}
        state_events: dict[str, list[dict[str, Any]]] = {}
        single_target_types = {
            "stepped_traverse",
            "enter_wobble",
            "exit_wobble",
            "point_beat",
            "state_switch",
            "camera_focus",
            "spotlight",
            "reaction_symbol",
            "burst",
        }
        channel_by_type = {
            "idle_rock": "idle",
            "ensemble_discussion": "idle",
            "stepped_traverse": "entrance",
            "enter_wobble": "entrance",
            "exit_wobble": "entrance",
            "reaction_turn": "emphasis",
            "point_beat": "emphasis",
            "state_switch": "state",
        }
        for event in scene.get("events", []):
            event_type = event.get("type")
            start_raw = event.get("start_frame", -1)
            duration_raw = event.get("duration_frames", 0)
            if isinstance(start_raw, bool) or not isinstance(start_raw, int):
                errors.append(f"{scene_id}/{event_type}: start_frame 必须是整数")
                start = -1
            else:
                start = start_raw
            if isinstance(duration_raw, bool) or not isinstance(duration_raw, int):
                errors.append(f"{scene_id}/{event_type}: duration_frames 必须是整数")
                duration = 0
            else:
                duration = duration_raw
            targets = event.get("targets") or ([event.get("target")] if event.get("target") else [])
            if event_type not in valid_events:
                errors.append(f"{scene_id}: 未知事件类型 {event_type!r}")
            if start < 0 or duration <= 0 or start + duration > duration_frames:
                errors.append(f"{scene_id}/{event_type}: 时间超出场景范围")
            if event_type != "camera_reset" and not targets:
                errors.append(f"{scene_id}/{event_type}: 必须提供非空 target 或 targets")
            if event_type in single_target_types and not event.get("target"):
                errors.append(f"{scene_id}/{event_type}: 必须使用单一 target")
            if len(targets) != len(set(targets)):
                errors.append(f"{scene_id}/{event_type}: targets 不能重复")
            for target in targets:
                if target not in entity_ids:
                    errors.append(f"{scene_id}/{event_type}: 目标不存在: {target}")
            if not str(event.get("evidence") or "").strip():
                errors.append(f"{scene_id}/{event_type}: evidence 不能为空")
            hold_raw = event.get("hold_frames", 6)
            if isinstance(hold_raw, bool) or not isinstance(hold_raw, int) or hold_raw < 1:
                errors.append(f"{scene_id}/{event_type}: hold_frames 必须是大于等于1的整数")
                hold = 6
            else:
                hold = hold_raw
            if event_type == "reaction_turn" and duration <= (2 * hold + max(0, len(targets) - 1)):
                errors.append(f"{scene_id}/{event_type}: duration_frames 太短，反应末态与回正之间必须至少相隔1帧")
            if event_type == "point_beat" and duration <= hold:
                errors.append(f"{scene_id}/{event_type}: duration_frames 必须至少比 hold_frames 多1帧以便回正")
            if event_type in {"spotlight", "reaction_symbol", "burst"}:
                screen = event.get("screen") or {}
                try:
                    screen_valid = 0 <= float(screen.get("x", -1)) <= 1 and 0 <= float(screen.get("y", -1)) <= 1
                except (TypeError, ValueError):
                    screen_valid = False
                if not screen_valid:
                    errors.append(f"{scene_id}/{event_type}: 必须提供0到1范围内的 screen.x/screen.y")
            if event_type == "state_switch":
                if "state-switch" not in experimental_features:
                    errors.append(
                        f"{scene_id}/{event_type}: 尚未纳入普通生产；实验计划必须显式加入 "
                        'experimental_features: ["state-switch"]'
                    )
                actor = next((item for item in scene.get("actors", []) if item.get("id") == event.get("target")), None)
                state_ids = {state.get("id") for state in (actor or {}).get("states", [])}
                if event.get("from_state") not in state_ids or event.get("to_state") not in state_ids:
                    errors.append(f"{scene_id}/{event_type}: from_state/to_state 必须存在于目标人物 states")
                if event.get("target"):
                    state_events.setdefault(event["target"], []).append(event)

            channel = channel_by_type.get(event_type)
            if channel:
                for target in targets:
                    key = (channel, target)
                    for previous_start, previous_end, previous_type in channel_intervals.setdefault(key, []):
                        if start < previous_end and previous_start < start + duration:
                            errors.append(
                                f"{scene_id}/{target}: 同一 {channel} 通道事件重叠: "
                                f"{previous_type} 与 {event_type}"
                            )
                    channel_intervals[key].append((start, start + duration, str(event_type)))

            if event_type in {"camera_focus", "camera_reset"}:
                key = ("camera", "stage-world")
                for previous_start, previous_end, previous_type in channel_intervals.setdefault(key, []):
                    if start < previous_end and previous_start < start + duration:
                        errors.append(
                            f"{scene_id}: camera 通道事件重叠: {previous_type} 与 {event_type}"
                        )
                channel_intervals[key].append((start, start + duration, str(event_type)))

        actors_by_id = {item.get("id"): item for item in scene.get("actors", [])}
        for actor_id, switches in state_events.items():
            actor = actors_by_id.get(actor_id) or {}
            states = actor.get("states", [])
            current_state = actor.get("initial_state") or (states[0].get("id") if states else None)
            for switch in sorted(switches, key=lambda item: item.get("start_frame", -1)):
                if switch.get("from_state") != current_state:
                    errors.append(
                        f"{scene_id}/{actor_id}: state_switch 状态链断裂，"
                        f"当前应从 {current_state!r} 开始，计划写成 {switch.get('from_state')!r}"
                    )
                current_state = switch.get("to_state")

        report["scenes"].append(
            {
                "id": scene_id,
                "master_id": master_id,
                "registered_size": list(registered_size),
                "assets": assets,
            }
        )

    report["ok"] = not errors
    report["errors"] = errors
    rendered = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
