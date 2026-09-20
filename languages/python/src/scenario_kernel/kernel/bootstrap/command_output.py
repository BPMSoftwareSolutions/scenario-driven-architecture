"""Load shared output policy; hosts supply facts and bind the resolved plan."""
import json
from functools import cache
from pathlib import Path
from scenario_kernel.adapters.semantic_transformation_program import load_transformation_program


@cache
def output_program():
    root = Path(__file__).resolve().parents[6] / "kernel/semantic-authority/consumer"
    bundle = json.loads((root / "command-output.sej.bundle.v1.json").read_bytes())
    return load_transformation_program((root / bundle["authorityRef"]).read_bytes(),
                                       (root / bundle["profileRef"]).read_bytes(), bundle)


def resolve_output(facts):
    return output_program().execute("resolve", facts)
