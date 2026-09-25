import json
from pathlib import Path

import pytest

from scenario_kernel.adapters.semantic_transformation_evaluator import _Refusal, evaluate

ROOT = Path(__file__).resolve().parents[4]
CORPUS = json.loads((ROOT / "conformance/execution-graph/mechanics/bind-path.v1").read_text(encoding="utf-8"))


@pytest.mark.parametrize("vector", CORPUS["vectors"], ids=lambda vector: vector["label"])
def test_bind_path_vectors(vector):
    if "notAdmitted" in vector["outcome"]:
        with pytest.raises(_Refusal) as error:
            evaluate(vector["expression"], vector["scope"])
        assert error.value.code == vector["outcome"]["notAdmitted"]
    else:
        assert evaluate(vector["expression"], vector["scope"]) == vector["outcome"]["value"]


def test_bind_path_clone_leaves_the_source_carrier_untouched():
    assert CORPUS["mechanicId"] == "bind-path"
    source = {"a": {"b": 1}, "c": 2}
    outcome = evaluate({
        "op": "bind-path",
        "from": "input",
        "path": "a.b",
        "value": {"op": "literal", "value": 2},
    }, {"input": source})
    assert outcome == {"a": {"b": 2}, "c": 2}
    assert outcome is not source
    assert source == {"a": {"b": 1}, "c": 2}
