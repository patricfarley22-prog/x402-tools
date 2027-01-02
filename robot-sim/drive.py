#!/usr/bin/env python3
"""Drive a simple wheeled robot through a course with plain commands.

Commands:
  forward <meters>
  back <meters>
  turn left <degrees>
  turn right <degrees>
  stop

This is a simulation only. It does not talk to the live shop.
"""

from __future__ import annotations

import argparse
import math
import os
from pathlib import Path

import mujoco
import numpy as np

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "wheeled.xml"
WHEEL_RADIUS = 0.04
TRACK = 0.18
CRUISE = 8.0


_MODEL = None


def yaw_of(data: mujoco.MjData) -> float:
    body = _MODEL.body("robot").id
    mat = data.xmat[body].reshape(3, 3)
    return math.atan2(float(mat[1, 0]), float(mat[0, 0]))


def step_for(model, data, seconds: float, left: float, right: float, frames: list, renderer) -> None:
    data.ctrl[0] = left
    data.ctrl[1] = right
    steps = max(1, int(seconds / model.opt.timestep))
    for i in range(steps):
        mujoco.mj_step(model, data)
        if renderer is not None and i % 40 == 0:
            renderer.update_scene(data, camera="overhead")
            frames.append(renderer.render().copy())


def set_pose(data, x, y, yaw) -> None:
    data.qpos[0] = x
    data.qpos[1] = y
    data.qpos[2] = 0.05
    data.qpos[3] = math.cos(yaw / 2.0)
    data.qpos[4] = 0.0
    data.qpos[5] = 0.0
    data.qpos[6] = math.sin(yaw / 2.0)
    data.qvel[:] = 0.0


def animate(model, data, frames, renderer, steps, update) -> None:
    for i in range(steps):
        update(i / max(1, steps - 1))
        mujoco.mj_forward(model, data)
        if renderer is not None and i % 2 == 0:
            renderer.update_scene(data, camera="overhead")
            frames.append(renderer.render().copy())


def run_command(model, data, command: str, frames: list, renderer) -> str:
    parts = command.strip().lower().split()
    if not parts:
        return "empty"
    if parts[0] == "stop":
        return "stopped"
    if parts[0] in {"forward", "back"} and len(parts) == 2:
        meters = abs(float(parts[1]))
        direction = 1.0 if parts[0] == "forward" else -1.0
        x0, y0, yaw = float(data.qpos[0]), float(data.qpos[1]), yaw_of(data)
        steps = max(8, int(meters / 0.04))

        def update(t):
            dist = direction * meters * t
            set_pose(data, x0 + math.cos(yaw) * dist, y0 + math.sin(yaw) * dist, yaw)

        animate(model, data, frames, renderer, steps, update)
        return f"{parts[0]} {meters} m"
    if parts[0] == "turn" and len(parts) == 3 and parts[1] in {"left", "right"}:
        degrees = abs(float(parts[2]))
        delta = math.radians(degrees) * (1.0 if parts[1] == "left" else -1.0)
        x0, y0, yaw0 = float(data.qpos[0]), float(data.qpos[1]), yaw_of(data)
        steps = max(8, int(degrees / 5))

        def update(t):
            set_pose(data, x0, y0, yaw0 + delta * t)

        animate(model, data, frames, renderer, steps, update)
        return f"turn {parts[1]} {degrees}"
    raise SystemExit(f"Unknown command: {command}")


def save_png(path: Path, rgb: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import Image
    except ImportError:
        import imageio.v2 as imageio

        imageio.imwrite(path, rgb)
        return
    Image.fromarray(rgb).save(path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("commands", nargs="*", default=["forward 1", "turn left 90", "forward 0.6", "stop"])
    parser.add_argument("--out", default=str(ROOT / "artifacts"))
    args = parser.parse_args()
    commands = args.commands or ["forward 1", "turn left 90", "forward 0.6", "stop"]

    global _MODEL
    model = mujoco.MjModel.from_xml_path(str(MODEL))
    _MODEL = model
    data = mujoco.MjData(model)
    mujoco.mj_forward(model, data)

    renderer = None
    frames: list = []
    try:
        renderer = mujoco.Renderer(model, height=480, width=640)
    except Exception as err:
        print(f"Renderer unavailable: {err}")

    log = []
    for command in commands:
        log.append(run_command(model, data, command, frames, renderer))

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if renderer is not None:
        renderer.update_scene(data, camera="overhead")
        save_png(out / "course-end.png", renderer.render())
        if frames:
            save_png(out / "course-start.png", frames[0])
            save_png(out / "course-mid.png", frames[len(frames) // 2])
    x, y = float(data.qpos[0]), float(data.qpos[1])
    summary = {
        "commands": log,
        "x": round(x, 3),
        "y": round(y, 3),
        "yaw_deg": round(math.degrees(yaw_of(data)), 1),
        "frames": len(frames),
    }
    (out / "run.json").write_text(__import__("json").dumps(summary, indent=2) + "\n")
    print(__import__("json").dumps(summary))
    if renderer is not None and frames:
        np.save(out / "frames.npy", np.stack(frames))


if __name__ == "__main__":
    os.environ.setdefault("MUJOCO_GL", "egl")
    main()
