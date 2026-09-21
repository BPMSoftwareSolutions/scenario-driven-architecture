"""Exercise the real cmd/PowerShell carrier with a native child and shared policy."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

pytestmark = pytest.mark.skipif(os.name != "nt", reason="Windows process carrier")
SOURCE = Path(__file__).resolve().parents[4] / "languages/csharp/src/ScenarioKernel/Install/WindowsLauncher"


@pytest.fixture
def launcher(tmp_path):
    for name in ("sfx.cmd", "sfx.ps1"):
        shutil.copyfile(SOURCE / name, tmp_path / name)
    child = tmp_path / "child.py"
    child.write_text('''import json, os, sys
from scenario_kernel.kernel.bootstrap.command_timeline import CommandTimeline, span
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
timeline = CommandTimeline(sys.stderr, "--json" in sys.argv, trace="--trace" in sys.argv,
    setting=os.environ.get("SFX_TIMING"), capture=os.environ.get("SFX_TIMING_CAPTURE") == "1")
with timeline.open("kernel-command") as root:
    with span("read"):
        print(json.dumps({"args":sys.argv[1:],"price":123.45,"currency":"USD","text":"\\u2713","profile":os.environ.get("SFX_OUTPUT_PROFILE")}, ensure_ascii=False), flush=True)
        if os.environ.get("FIXTURE_ERROR"):
            print("original native error", file=sys.stderr, flush=True)
    root.status = "completed"
sys.exit(int(os.environ.get("FIXTURE_EXIT", "0")))
''', encoding="utf-8")
    def run(args=(), *, cli=None, env=None, direct=False, entry_args=(), warmup_ms=0):
        (tmp_path / "sfx.config.json").write_text(json.dumps({"cli": cli or {}, "deliveries": {"database-memory": {
            "command": sys.executable, "cwd": str(tmp_path), "args": [str(child), "--stdin-envelope", *entry_args]
        }}}))
        environment = {k:v for k,v in os.environ.items() if k not in (
            "SFX_TIMING", "SFX_OUTPUT_PROFILE", "SFX_TIMING_CAPTURE", "SIDEFX_OBSERVE", "SFX_CLI_START_TIME", "SFX_CMD_INPUT_QUOTES")}
        environment["SFX_TIMING_DIRECTORY"] = str(tmp_path / "traces")
        environment.update(env or {})
        carrier = tmp_path / "sfx.ps1"
        if warmup_ms:
            carrier = tmp_path / "existing-session.ps1"
            carrier.write_text(
                'param([Parameter(ValueFromRemainingArguments=$true)][string[]]$arguments)\n'
                f'Start-Sleep -Milliseconds {warmup_ms}\n'
                '& (Join-Path $PSScriptRoot "sfx.ps1") @arguments\n'
                'exit $LASTEXITCODE\n', encoding="utf-8")
        command = (["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(carrier)] if direct
                   else ["cmd.exe", "/d", "/c", "sfx.cmd"])
        return subprocess.run(command + list(args), cwd=tmp_path, env=environment,
                              capture_output=True, encoding="utf-8", timeout=20)
    return run


def records(tmp_path):
    return [json.loads(line) for p in (tmp_path / "traces").glob("*.ndjson") for line in p.read_text(encoding="utf-8").splitlines()]


@pytest.mark.parametrize("exit_code", [0, 7])
def test_launcher_preserves_output_exit_errors_and_closes_accounting(launcher, tmp_path, exit_code):
    result = launcher(["capability", "observe", "example"], env={"FIXTURE_EXIT": str(exit_code), "FIXTURE_ERROR":"1"})
    assert result.returncode == exit_code, result.stderr
    payload = json.loads(result.stdout)
    assert payload["price"] == 123.45 and payload["text"] == "\u2713"
    assert "original native error" in result.stderr
    assert "SFX_TIMING " not in result.stderr
    assert not any(line.startswith("TIMING ") for line in result.stderr.splitlines())
    completed = [r for r in records(tmp_path) if r["clockDomain"] == "launcher" and r["status"] != "started"]
    assert completed[0]["clockOrigin"] == "cmd-entry-clock-10ms"
    assert completed[-1]["status"] == ("completed" if exit_code == 0 else "failed")
    assert abs(sum(r["selfMilliseconds"] for r in completed) - completed[-1]["durationMilliseconds"]) < .02
    assert any(r["clockDomain"] == "kernel" and r["phase"] == "read" for r in records(tmp_path))


def test_existing_powershell_session_age_is_not_charged_to_the_command(launcher, tmp_path):
    result = launcher(["--input", "example"], direct=True, warmup_ms=1200)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["args"] == ["--input", "example"]
    completed = [r for r in records(tmp_path) if r["clockDomain"] == "launcher" and r["status"] != "started"]
    startup = next(r for r in completed if r["phase"] == "shell-startup")
    assert startup["durationMilliseconds"] < 100, "Time before this command belongs to the existing shell session"
    assert startup["clockOrigin"] == "powershell-script-entry"
    assert abs(sum(r["selfMilliseconds"] for r in completed) - completed[-1]["durationMilliseconds"]) < .02


@pytest.mark.parametrize("mode", ["summary", "detail", "quiet"])
def test_estate_console_policy_keeps_result_and_full_trace(launcher, tmp_path, mode):
    result = launcher(["--input", "'SPY'"], cli={"timing":{"console":mode}})
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["args"] == ["--input", "SPY"]
    assert len(records(tmp_path)) == 11
    assert ("read started" in result.stderr) == (mode == "detail")
    assert (result.stderr == "") == (mode == "quiet")


@pytest.mark.parametrize("args,env,mode", [([], {"SFX_TIMING":"detail"}, "detail"),
    (["--trace"], {"SFX_TIMING":"quiet"}, "detail"), (["--json"], {"SFX_TIMING":"quiet"}, "machine")])
def test_overrides_and_machine_stdout_are_independent(launcher, tmp_path, args, env, mode):
    result = launcher(args, cli={"timing":{"console":"quiet"}}, env=env)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["price"] == 123.45
    assert {r["presentation"] for r in records(tmp_path) if r["clockDomain"] == "kernel"} == {mode}
    if mode == "machine":
        assert all(line.startswith("SFX_TIMING ") for line in result.stderr.splitlines())
        assert len(result.stderr.splitlines()) == len(records(tmp_path))
    else:
        assert "read started" in result.stderr
        assert "SFX_TIMING " not in result.stderr


@pytest.mark.parametrize("value,expected", [("'SPY'", "SPY"), ("SPY", "SPY"), ("O'Reilly", "O'Reilly"),
    ("'O'Reilly'", "O'Reilly"), ("@input.json", "@input.json"), ("''", ""), ("'two words'", "two words")])
def test_cmd_input_compatibility(launcher, value, expected):
    result = launcher(["--input", value])
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["args"] == ["--input", expected]


def test_literal_input_mode_and_direct_powershell_preserve_apostrophes(launcher):
    for options in ({"cli":{"input":{"cmdSingleQuotes":"literal"}}},
                    {"env":{"SFX_CMD_INPUT_QUOTES":"literal"}}, {"direct":True}):
        result = launcher(["--input", "'SPY'"], **options)
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["args"] == ["--input", "'SPY'"]


def test_native_argument_quoting_preserves_json_backslashes_and_empty_values(launcher):
    values = ['{"symbol":"SPY","label":"two words"}', 'C:\\path with spaces\\', 'a\\"b', '', "'unchanged'"]
    result = launcher(entry_args=values)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["args"] == values


def test_trace_directory_configuration_and_failure_do_not_remove_result(launcher, tmp_path):
    configured = tmp_path / "configured"
    result = launcher(cli={"timing":{"directory":str(configured)}}, env={"SFX_TIMING_DIRECTORY":""})
    assert result.returncode == 0, result.stderr
    assert len(list(configured.glob("*.ndjson"))) == 1
    blocked = tmp_path / "file-not-directory"
    blocked.write_text("existing")
    result = launcher(env={"SFX_TIMING_DIRECTORY":str(blocked)})
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["price"] == 123.45
    assert "SFX_TIMING_SINK_UNAVAILABLE" in result.stderr


def test_invalid_setting_is_explicit(launcher):
    result = launcher(env={"SFX_TIMING":"silent"})
    assert result.returncode != 0
    assert "COMMAND_TIMING_PRESENTATION_INVALID" in result.stderr


@pytest.mark.parametrize("override,expected", [(None, "evidence"), ("human", "human")])
def test_output_profile_is_bound_from_estate_with_environment_override(launcher, override, expected):
    result = launcher(cli={"output": {"profile": "evidence"}},
                      env={} if override is None else {"SFX_OUTPUT_PROFILE": override})
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["profile"] == expected


def test_missing_configuration_has_a_failed_total(tmp_path):
    environment = dict(os.environ, SFX_TIMING_DIRECTORY=str(tmp_path / "traces"))
    result = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SOURCE / "sfx.ps1")],
                            cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=20)
    assert result.returncode == 4
    assert "SFX_CONFIG_NOT_FOUND" in result.stderr
    assert records(tmp_path)[-1]["phase"] == "launcher-command"
    assert records(tmp_path)[-1]["status"] == "failed"
