"""Exercise the real cmd/PowerShell carrier with a native child and shared policy."""
import json
import os
from pathlib import Path
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time

import pytest

pytestmark = pytest.mark.skipif(os.name != "nt", reason="Windows process carrier")
SOURCE = Path(__file__).resolve().parents[4] / "languages/csharp/src/ScenarioKernel/Install/WindowsLauncher"


@pytest.fixture
def launcher(tmp_path):
    for name in ("sfx.cmd", "sfx.ps1"):
        shutil.copyfile(SOURCE / name, tmp_path / name)
    # The console code page decides how PowerShell encodes its stdout into the
    # pipe; 65001 keeps the declared glyphs byte-exact. The wrapper keeps argv
    # quoting intact (chcp and the carrier must not share one /c argument).
    (tmp_path / "sfx-utf8.cmd").write_text(
        "@echo off\r\nchcp 65001 >nul\r\ncall \"%~dp0sfx.cmd\" %*\r\nexit /b %ERRORLEVEL%\r\n", encoding="ascii")
    child = tmp_path / "child.py"
    # The child stands in for a kernel delivery: it writes the declared scenario
    # output to stdout and the observation channel (SFX_OBSERVATION, SFX_TIMING)
    # to stderr, plus one native diagnostic when asked. It records the developer
    # bindings it received next to itself.
    child.write_text('''import json, os, sys
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "bindings.json"), "w", encoding="utf-8") as handle:
    handle.write(json.dumps({"args":sys.argv[1:],
        "developerCompact":os.environ.get("SFX_DEVELOPER_COMPACT"),
        "developerEvidence":os.environ.get("SFX_DEVELOPER_EVIDENCE"),
        "profile":os.environ.get("SFX_OUTPUT_PROFILE"),
        "timingCapture":os.environ.get("SFX_TIMING_CAPTURE")}))
print(json.dumps({"contractId":"dispatch-pair-result.v1","disposition":"DISPATCH_PAIR_RESOLVED",
    "payload":{"price":123.45,"currency":"USD","company":{"fixture":"delay"}}}, ensure_ascii=False), flush=True)
print("SFX_OBSERVATION " + json.dumps({"testimonyType":"cell-execution-testimony.v1",
    "cellId":"cell:scenario:dispatch-pair-demo"}), file=sys.stderr, flush=True)
print("SFX_TIMING " + json.dumps({"observationType":"command-timing.v1","clockDomain":"kernel",
    "phase":"read","status":"completed"}), file=sys.stderr, flush=True)
if os.environ.get("FIXTURE_ERROR"):
    print("original native error", file=sys.stderr, flush=True)
sys.exit(int(os.environ.get("FIXTURE_EXIT", "0")))
''', encoding="utf-8")

    def run(args=(), *, cli=None, developer=None, observability=None, env=None, direct=False, entry_args=(), warmup_ms=0):
        config = {"cli": cli or {}, "deliveries": {"database-memory": {
            "command": sys.executable, "cwd": str(tmp_path), "args": [str(child), "--stdin-envelope", *entry_args]
        }}}
        if developer is not None:
            config["developer"] = developer
        if observability is not None:
            config["observability"] = observability
        (tmp_path / "sfx.config.json").write_text(json.dumps(config))
        environment = {k: v for k, v in os.environ.items() if k.upper() not in (
            "SFX_TIMING", "SFX_OUTPUT_PROFILE", "SFX_TIMING_CAPTURE", "SIDEFX_OBSERVE",
            "SFX_CLI_START_TIME", "SFX_CMD_INPUT_QUOTES", "SFX_DEVELOPER_COMPACT",
            # The carrier runs sfx-utf8.cmd by name from its cwd, which needs
            # cmd's default current-directory search.
            "NODEFAULTCURRENTDIRECTORYINEXEPATH")}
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
        if direct:
            command = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(carrier)]
        else:
            command = ["cmd.exe", "/d", "/c", "sfx-utf8.cmd"]
        return subprocess.run(command + list(args), cwd=tmp_path, env=environment,
                              capture_output=True, encoding="utf-8", errors="replace", timeout=30)
    return run


def records(tmp_path):
    return [json.loads(line) for p in (tmp_path / "traces").glob("*.ndjson") for line in p.read_text(encoding="utf-8").splitlines()]


def bindings(tmp_path):
    return json.loads((tmp_path / "bindings.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("exit_code", [0, 7])
def test_launcher_preserves_output_exit_errors_and_closes_accounting(launcher, tmp_path, exit_code):
    result = launcher(["capability", "observe", "example", "--json", "--trace"],
                      env={"FIXTURE_EXIT": str(exit_code), "FIXTURE_ERROR": "1"})
    assert result.returncode == exit_code, result.stderr
    payload = json.loads(result.stdout)
    assert payload["contractId"] == "dispatch-pair-result.v1"
    assert payload["payload"]["price"] == 123.45
    assert "original native error" in result.stderr
    assert "SFX_TIMING" not in result.stderr
    assert "SFX_OBSERVATION" not in result.stderr
    completed = [r for r in records(tmp_path) if r["clockDomain"] == "launcher" and r["status"] != "started"]
    assert completed[0]["clockOrigin"] == "cmd-entry-clock-10ms"
    assert completed[-1]["status"] == ("completed" if exit_code == 0 else "failed")
    assert abs(sum(r["selfMilliseconds"] for r in completed) - completed[-1]["durationMilliseconds"]) < .02
    assert any(r["clockDomain"] == "kernel" and r["phase"] == "read" for r in records(tmp_path))


def test_operator_surface_carries_only_the_scenario_output(launcher, tmp_path):
    result = launcher(["capability", "observe", "example", "--json"])
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert list(payload.keys()) == ["contractId", "disposition", "payload"]
    assert "SFX_TIMING" not in result.stderr
    assert "SFX_OBSERVATION" not in result.stderr
    assert "TIMING" not in result.stderr
    assert result.stderr == ""

    observed = launcher(["capability", "observe", "example", "--json"], env={"SIDEFX_OBSERVE": "1"})
    assert observed.returncode == 0, observed.stderr
    assert json.loads(observed.stdout)["contractId"] == "dispatch-pair-result.v1"
    assert "SFX_TIMING" not in observed.stderr
    assert "SFX_OBSERVATION" not in observed.stderr


def test_timing_capture_is_bound_for_a_trace_or_an_enabled_sink(launcher, tmp_path):
    result = launcher(["--input", "example"])
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["timingCapture"] is None

    result = launcher(["--input", "example"], env={"SIDEFX_OBSERVE": "1"})
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["timingCapture"] is None

    result = launcher(["--input", "example", "--trace"])
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["timingCapture"] == "1"

    result = launcher(["--capability", "observe", "example", "--json"],
                      observability={"enabled": True, "url": "http://127.0.0.1:1/events"})
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["timingCapture"] == "1"

    result = launcher(["--capability", "observe", "example", "--json"],
                      observability={"enabled": False, "url": "http://127.0.0.1:1/events"})
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["timingCapture"] is None


def test_existing_powershell_session_age_is_not_charged_to_the_command(launcher, tmp_path):
    result = launcher(["--input", "example", "--trace"], direct=True, warmup_ms=1200)
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["args"] == ["--input", "example", "--trace"]
    completed = [r for r in records(tmp_path) if r["clockDomain"] == "launcher" and r["status"] != "started"]
    startup = next(r for r in completed if r["phase"] == "shell-startup")
    assert startup["durationMilliseconds"] < 100, "Time before this command belongs to the existing shell session"
    assert startup["clockOrigin"] == "powershell-script-entry"
    assert abs(sum(r["selfMilliseconds"] for r in completed) - completed[-1]["durationMilliseconds"]) < .02


def test_trace_file_is_written_only_for_an_explicit_trace_flag(launcher, tmp_path):
    result = launcher(["--input", "example"])
    assert result.returncode == 0, result.stderr
    assert list((tmp_path / "traces").glob("*.ndjson")) == []

    result = launcher(["--input", "example"], env={"SIDEFX_OBSERVE": "1"})
    assert result.returncode == 0, result.stderr
    assert list((tmp_path / "traces").glob("*.ndjson")) == []

    result = launcher(["--input", "example", "--trace"])
    assert result.returncode == 0, result.stderr
    assert len(list((tmp_path / "traces").glob("*.ndjson"))) == 1
    assert records(tmp_path)


def test_developer_config_binds_compact_only(launcher, tmp_path):
    default = launcher(["--input", "example"])
    assert default.returncode == 0, default.stderr
    assert bindings(tmp_path)["developerCompact"] == "1"
    assert bindings(tmp_path)["developerEvidence"] is None

    declared = launcher(["--input", "example"], developer={"compactOutput": False})
    assert declared.returncode == 0, declared.stderr
    assert bindings(tmp_path)["developerCompact"] == "0"

    declared = launcher(["--input", "example"], developer={"compactOutput": True, "evidence": True})
    assert declared.returncode == 0, declared.stderr
    assert bindings(tmp_path)["developerCompact"] == "1"
    assert bindings(tmp_path)["developerEvidence"] is None


@pytest.mark.parametrize("value,expected", [("'SPY'", "SPY"), ("SPY", "SPY"), ("O'Reilly", "O'Reilly"),
    ("'O'Reilly'", "O'Reilly"), ("@input.json", "@input.json"), ("''", ""), ("'two words'", "two words")])
def test_cmd_input_compatibility(launcher, tmp_path, value, expected):
    result = launcher(["--input", value])
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["args"] == ["--input", expected]


def test_literal_input_mode_and_direct_powershell_preserve_apostrophes(launcher, tmp_path):
    for options in ({"cli": {"input": {"cmdSingleQuotes": "literal"}}},
                    {"env": {"SFX_CMD_INPUT_QUOTES": "literal"}}, {"direct": True}):
        result = launcher(["--input", "'SPY'"], **options)
        assert result.returncode == 0, result.stderr
        assert bindings(tmp_path)["args"] == ["--input", "'SPY'"]


def test_native_argument_quoting_preserves_json_backslashes_and_empty_values(launcher, tmp_path):
    values = ['{"symbol":"SPY","label":"two words"}', 'C:\\path with spaces\\', 'a\\"b', '', "'unchanged'"]
    result = launcher(entry_args=values)
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["args"] == values


def test_trace_directory_configuration_and_failure_do_not_remove_result(launcher, tmp_path):
    configured = tmp_path / "configured"
    result = launcher(["--trace"], cli={"timing": {"directory": str(configured)}}, env={"SFX_TIMING_DIRECTORY": ""})
    assert result.returncode == 0, result.stderr
    assert len(list(configured.glob("*.ndjson"))) == 1
    blocked = tmp_path / "file-not-directory"
    blocked.write_text("existing")
    result = launcher(["--trace"], env={"SFX_TIMING_DIRECTORY": str(blocked)})
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["contractId"] == "dispatch-pair-result.v1"
    assert "SFX_TIMING_SINK_UNAVAILABLE" in result.stderr


@pytest.mark.parametrize("override,expected", [(None, "evidence"), ("human", "human")])
def test_output_profile_is_bound_from_estate_with_environment_override(launcher, tmp_path, override, expected):
    result = launcher(cli={"output": {"profile": "evidence"}},
                      env={} if override is None else {"SFX_OUTPUT_PROFILE": override})
    assert result.returncode == 0, result.stderr
    assert bindings(tmp_path)["profile"] == expected


def test_missing_configuration_has_a_failed_total(tmp_path):
    environment = dict(os.environ, SFX_TIMING_DIRECTORY=str(tmp_path / "traces"))
    result = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SOURCE / "sfx.ps1"), "--trace"],
                            cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=20)
    assert result.returncode == 4
    assert "SFX_CONFIG_NOT_FOUND" in result.stderr
    assert records(tmp_path)[-1]["phase"] == "launcher-command"
    assert records(tmp_path)[-1]["status"] == "failed"


class _HoldingHandler(socketserver.BaseRequestHandler):
    """Read the POST and never respond: the accepts-but-never-responds collector."""

    def handle(self):
        self.request.settimeout(0.5)
        while not self.server.stopping:
            try:
                if not self.request.recv(65536):
                    return
            except socket.timeout:
                continue
            except OSError:
                return


class _HoldingCollector(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), _HoldingHandler)
        self.stopping = False

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server_address[1]}/events"


def test_stalled_collector_does_not_block_the_native_child(launcher, tmp_path):
    """The launcher drains both pipes while the collector never responds; the
    child finishes, the result is preserved, and the sender is terminated at the
    declared drain deadline instead of one request timeout per batch."""
    (tmp_path / "child.py").write_text('''import json, os, sys
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
here = os.path.dirname(os.path.abspath(__file__))
for index in range(1, 201):
    print("SFX_OBSERVATION " + json.dumps({"testimonyType":"cell-execution-testimony.v1","transportSeq":index}),
          file=sys.stderr, flush=True)
with open(os.path.join(here, "child-done.txt"), "w", encoding="utf-8") as handle:
    handle.write("done")
print(json.dumps({"contractId":"transport-fixture-result.v1","payload":{"observations":200}}), flush=True)
sys.exit(0)
''', encoding="utf-8")
    collector = _HoldingCollector()
    thread = threading.Thread(target=collector.serve_forever, daemon=True)
    thread.start()
    started = time.monotonic()
    try:
        result = launcher(["--capability", "observe", "example", "--json"],
                          observability={"enabled": True, "url": collector.url,
                                         "requestTimeoutMs": 10000, "drainDeadlineMs": 1000})
    finally:
        collector.stopping = True
        collector.shutdown()
        collector.server_close()
    elapsed_ms = (time.monotonic() - started) * 1000
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "child-done.txt").exists(), "pipe backpressure must not stall the child"
    assert json.loads(result.stdout) == {"contractId": "transport-fixture-result.v1", "payload": {"observations": 200}}
    assert "SFX_OBSERVATION_DELIVERY_INCOMPLETE" in result.stderr
    assert "\"drainTimedOut\":true" in result.stderr
    assert elapsed_ms < 15000, f"stalled collector held the launcher for {elapsed_ms:.0f}ms"
