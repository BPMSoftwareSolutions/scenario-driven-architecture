import json
import time
from pathlib import Path

import pytest

from scenario_kernel.adapters.semantic_transformation_program import TransformationProgram, load_transformation_program
from scenario_kernel.kernel.install.kernel_acceptance import evaluate_delivery, validate_suite, ACCEPTANCE_SEJ_AUTHORITY_DIGEST, construct_invocation_envelope, construct_suite_read_envelope

ROOT = Path(__file__).resolve().parents[4]
AUTHORITY = json.loads((ROOT / "kernel/semantic-authority/consumer/kernel-acceptance.sej.v1.json").read_text(encoding="utf-8"))
PROFILE = json.loads((ROOT / "kernel/semantic-authority/consumer/sej-pure-profile.v1.json").read_text(encoding="utf-8"))
VECTORS = json.loads((ROOT / "conformance/corpus/sej/kernel-acceptance.v1.json").read_text(encoding="utf-8"))["vectors"]
BUNDLE = json.loads((ROOT / "kernel/semantic-authority/consumer/kernel-acceptance.sej.bundle.v1.json").read_text(encoding="utf-8"))
def artifact(name): return (ROOT / "kernel/semantic-authority/consumer" / name).read_bytes()
PROGRAM = load_transformation_program(artifact(BUNDLE["authorityRef"]), artifact(BUNDLE["profileRef"]), BUNDLE)

ENVELOPE_BUNDLE = json.loads(artifact("command-envelope.sej.bundle.v1.json"))
ENVELOPE_PROGRAM = load_transformation_program(artifact(ENVELOPE_BUNDLE["authorityRef"]), artifact(ENVELOPE_BUNDLE["profileRef"]), ENVELOPE_BUNDLE)

GRAPH_BUNDLE = json.loads(artifact("graph-dispatch-policy.sej.bundle.v1.json"))
GRAPH_PROGRAM = load_transformation_program(artifact(GRAPH_BUNDLE["authorityRef"]), artifact(GRAPH_BUNDLE["profileRef"]), GRAPH_BUNDLE)


@pytest.mark.parametrize("vector", json.loads((ROOT / "conformance/corpus/sej/command-envelope.v1.json").read_bytes())["vectors"], ids=lambda v: v["id"])
def test_command_envelope(vector):
    assert ENVELOPE_PROGRAM.execute(vector["entry"], vector["input"]) == vector["expected"]
    actual = construct_suite_read_envelope() if vector["entry"] == "construct-suite-read-envelope" else construct_invocation_envelope(vector["input"])
    assert actual == vector["expected"]


def test_command_envelope_tamper_denied():
    with pytest.raises(Exception, match="SEJ_AUTHORITY_DIGEST_MISMATCH"):
        load_transformation_program(b"{}", artifact(ENVELOPE_BUNDLE["profileRef"]), ENVELOPE_BUNDLE)


@pytest.mark.parametrize("vector", json.loads((ROOT / "conformance/corpus/sej/graph-dispatch.v1.json").read_bytes())["vectors"], ids=lambda v: v["id"])
def test_graph_dispatch(vector):
    with pytest.raises(Exception, match="SEJ_AUTHORITY_DIGEST_MISMATCH"):
        load_transformation_program(b"{}", artifact(GRAPH_BUNDLE["profileRef"]), GRAPH_BUNDLE)
    if "refused" in vector:
        with pytest.raises(Exception) as error:
            GRAPH_PROGRAM.execute(vector["entry"], vector["input"])
        assert getattr(error.value, "code", None) == vector["refused"]
    else:
        assert GRAPH_PROGRAM.execute(vector["entry"], vector["input"]) == vector["expected"]


def test_acceptance_budget():
    budget = json.loads((ROOT / "governance/sej-migrations/verification.v1.json").read_text())["budgets"]
    start = time.perf_counter()
    cold = load_transformation_program(artifact(BUNDLE["authorityRef"]), artifact(BUNDLE["profileRef"]), BUNDLE)
    cold_ms = (time.perf_counter() - start) * 1000
    cases = [v for v in VECTORS if v["entry"] == "evaluate-delivery" and "refused" not in v]
    start = time.perf_counter()
    for _ in range(20):
        for v in cases:
            cold.execute(v["entry"], v["input"])
    warm_ms = (time.perf_counter() - start) * 1000 / (20 * len(cases))
    print(json.dumps(dict(target="python", coldMs=cold_ms, warmMs=warm_ms, decisions=20 * len(cases))))
    assert cold_ms < budget["coldLoadMilliseconds"] and warm_ms < budget["warmDecisionMeanMilliseconds"]


@pytest.mark.parametrize("vector", VECTORS, ids=lambda vector: vector["id"])
def test_shared_sej_acceptance(vector):
    if "refused" in vector:
        with pytest.raises(Exception) as error:
            PROGRAM.execute(vector["entry"], vector["input"])
        assert getattr(error.value, "code", None) == vector["refused"]
    else:
        assert PROGRAM.execute(vector["entry"], vector["input"]) == vector["expected"]


def test_pinned_host_and_tamper_denial():
    assert ACCEPTANCE_SEJ_AUTHORITY_DIGEST == BUNDLE["authorityDigest"]
    for vector in VECTORS:
        if vector["entry"] == "evaluate-delivery":
            value = vector["input"]
            run = lambda: evaluate_delivery(value["invocation"], value["exitCode"], value["standardOutput"])
        elif vector["entry"] == "validate-suite":
            run = lambda: validate_suite(vector["input"])
        else:
            continue
        if "refused" in vector:
            with pytest.raises(Exception) as error:
                run()
            assert error.value.code == vector["refused"], vector["id"]
        else:
            assert run() == vector["expected"], vector["id"]
    with pytest.raises(Exception, match="SEJ_AUTHORITY_DIGEST_MISMATCH"):
        load_transformation_program(b"{}", artifact(BUNDLE["profileRef"]), BUNDLE)


@pytest.mark.parametrize("vector", json.loads((ROOT / "conformance/corpus/sej/pure-profile.v1.json").read_text(encoding="utf-8"))["vectors"], ids=lambda v: v["id"])
def test_pure_profile(vector):
    def run():
        profile = {**PROFILE, "limits": {**PROFILE["limits"], **vector.get("limits", {})}}
        return TransformationProgram(vector["authority"], profile).execute(vector["entry"], vector["input"])
    if "refused" in vector:
        with pytest.raises(Exception) as error:
            run()
        assert getattr(error.value, "code", None) == vector["refused"]
    else:
        assert run() == vector["expected"]


DOCUMENTS = json.loads((ROOT / "conformance/corpus/sej/document-selection.v1.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("vector", DOCUMENTS["vectors"], ids=lambda v: v["id"])
def test_document_selection(vector):
    value = dict(vector["input"])
    for key, fixture in vector.get("documentFixtures", {}).items():
        value[key] = "".join(part if isinstance(part, str) else part["repeat"] * part["count"] for part in DOCUMENTS["documents"][fixture])
    def run():
        profile = {**PROFILE, "limits": {**PROFILE["limits"], **vector.get("limits", {})}}
        return TransformationProgram(vector.get("authority", AUTHORITY), profile).execute(vector["entry"], value)
    runs = [run]
    if "authority" not in vector and "limits" not in vector:
        runs.append(lambda: evaluate_delivery(value["invocation"], value["exitCode"], value["standardOutput"]))
    for execute in runs:
        if "refused" in vector:
            with pytest.raises(Exception) as error:
                execute()
            assert getattr(error.value, "code", None) == vector["refused"]
        else:
            assert execute() == vector["expected"]
