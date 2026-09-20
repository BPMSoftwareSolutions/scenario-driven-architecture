"""The Windows process carrier preserves bytes/exit status and accounts its wall."""
import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

pytestmark = pytest.mark.skipif(os.name != "nt", reason="Windows process carrier")
SOURCE = Path(__file__).resolve().parents[4] / "languages/csharp/src/ScenarioKernel/Install/WindowsLauncher"


@pytest.mark.parametrize("exit_code", [0, 7])
def test_launcher_preserves_output_exit_and_closes_accounting(tmp_path, exit_code):
    for name in ("sfx.cmd", "sfx.ps1"):
        shutil.copyfile(SOURCE / name, tmp_path / name)
    child = tmp_path / "child.cmd"
    child.write_text(f"@echo off\necho native-output\nexit /b {exit_code}\n")
    (tmp_path / "sfx.config.json").write_text(json.dumps({"deliveries": {"database-memory": {
        "command": str(child), "cwd": str(tmp_path), "args": ["--stdin-envelope", "--config", "kernel-host.json"]
    }}}))
    result = subprocess.run(["cmd.exe", "/d", "/c", str(tmp_path / "sfx.cmd"), "capability", "observe", "example"],
                            cwd=tmp_path, capture_output=True, text=True, timeout=20)
    assert result.returncode == exit_code
    assert result.stdout.strip() == "native-output"
    records = [json.loads(line[11:]) for line in result.stderr.splitlines() if line.startswith("SFX_TIMING ")]
    completed = [record for record in records if record["status"] != "started"]
    assert completed[0]["clockOrigin"] == "cmd-entry-clock-10ms"
    assert completed[-1]["status"] == ("completed" if exit_code == 0 else "failed")
    assert abs(sum(r["selfMilliseconds"] for r in completed) - completed[-1]["durationMilliseconds"]) < .02


def test_missing_configuration_has_a_failed_total(tmp_path):
    result = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SOURCE / "sfx.ps1")],
                            cwd=tmp_path, capture_output=True, text=True, timeout=20)
    assert result.returncode == 4
    assert "SFX_CONFIG_NOT_FOUND" in result.stderr
    records = [json.loads(line[11:]) for line in result.stderr.splitlines() if line.startswith("SFX_TIMING ")]
    assert records[-1]["phase"] == "launcher-command"
    assert records[-1]["status"] == "failed"
