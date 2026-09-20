import io
import json
from pathlib import Path
import pytest
from scenario_kernel.kernel.bootstrap.command_timeline import CommandTimeline, program, span
from scenario_kernel.kernel.bootstrap.command_output import output_program
from scenario_kernel.kernel.bootstrap.entry import _with_timeout

ROOT = Path(__file__).resolve().parents[4]

@pytest.mark.parametrize("family,vector", [(family, vector)
    for family in ("command-timing", "command-output")
    for vector in json.loads((ROOT / f"conformance/corpus/sej/{family}.v1.json").read_bytes())["vectors"]],
    ids=lambda v: v["id"] if isinstance(v, dict) else v)
def test_shared_output(family, vector):
    selected = program() if family == "command-timing" else output_program()
    if "refused" in vector:
        with pytest.raises(Exception, match=vector["refused"]):
            selected.execute(vector["entry"], vector["input"])
        return
    assert selected.execute(vector["entry"], vector["input"]) == vector["expected"]


@pytest.mark.parametrize("setting,human_lines", [("summary", 1), ("detail", 4), ("quiet", 0)])
def test_console_configuration_preserves_every_captured_span(setting, human_lines):
    output = io.StringIO()
    timeline = CommandTimeline(output, setting=setting, capture=True)
    with timeline.open("kernel-command") as root:
        with span("read"):
            pass
        root.status = "completed"
    lines = output.getvalue().splitlines()
    assert sum(line.startswith("SFX_TIMING ") for line in lines) == 4
    assert sum(line.startswith("TIMING ") for line in lines) == human_lines
    assert len(timeline.snapshot()) == 2

def test_clock_accounting_and_timeout_worker_context():
    now = [0.0]
    output = io.StringIO()
    timeline = CommandTimeline(output, True, 20, lambda: now[0])
    with timeline.open("kernel-command") as root:
        root.start = 0
        timeline.record_startup()
        now[0] = .01
        def work():
            with span("database-session"):
                now[0] = .015
                with span("database-connect"):
                    now[0] = .02
                now[0] = .04
        _with_timeout(1000, work)
        now[0] = .1
        root.status = "completed"
    records = timeline.snapshot()
    assert records[-1]["durationMilliseconds"] == 120
    assert records[-1]["selfMilliseconds"] == 70
    assert sum(r["selfMilliseconds"] for r in records) == 120
    with span("after-command") as inactive:
        assert inactive is None

def test_failed_scope_closes_and_preserves_error():
    timeline = CommandTimeline(io.StringIO(), True)
    with pytest.raises(ValueError, match="original"):
        with timeline.open("kernel-command"):
            with span("read"):
                raise ValueError("original")
    assert [r["status"] for r in timeline.snapshot()] == ["failed", "failed"]
