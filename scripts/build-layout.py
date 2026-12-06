"""从一个 Git 提交打包 agents-order 的布局与运行组件。"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

MODS = ("agents-order", "agents-order-chrome", "compact-spaces", "pane-grid",
        "native-status", "session-footer", "magpie-status")


def build(revision, output):
    """固定提交并写出可追溯归档和版本清单。"""
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", revision + "^{commit}"],
        text=True).strip()
    version = "agents-order-" + commit[:12]
    output.mkdir(exist_ok=True, parents=True)
    archive = output / (version + ".tar.gz")
    subprocess.run(["git", "archive", "--format=tar.gz", "-o", archive, commit,
                    "layouts/agents-order.json", *["mods/" + name for name in MODS]], check=True)
    manifest = dict(version=version, commit=commit, archive=archive.name,
                    sha256=hashlib.sha256(archive.read_bytes()).hexdigest())
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(version)


if __name__ == "__main__":
    build(sys.argv[1], Path(sys.argv[2]))
