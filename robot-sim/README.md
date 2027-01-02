# Robot course simulation

Headless MuJoCo simulation of a two-wheel robot. An agent can send plain commands. This folder is not part of the live shop and is not included in the npm package.

## Setup

```bash
python3 -m pip install --user mujoco pillow
```

## Run

```bash
MUJOCO_GL=egl python3 robot-sim/drive.py "forward 1" "turn left 90" "forward 0.6" "stop"
```

Supported commands: `forward <meters>`, `back <meters>`, `turn left <degrees>`, `turn right <degrees>`, `stop`.

The run writes `robot-sim/artifacts/course-start.png`, `course-mid.png`, `course-end.png`, and `run.json`.

The driver loads the MuJoCo model and applies each command as a pose change, then renders the overhead camera. Free-wheel contact on this machine was unstable, so the course uses commanded poses rather than wheel torque.
