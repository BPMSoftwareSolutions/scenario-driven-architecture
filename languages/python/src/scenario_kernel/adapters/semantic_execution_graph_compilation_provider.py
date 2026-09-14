"""Admitted provider boundary for sda-semantic-execution-graph-compilation-port.v1."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .semantic_execution_graph_compiler import SemanticExecutionGraphCompiler

_COMPILER = SemanticExecutionGraphCompiler()


def compile_semantic_execution_graph(_configuration: object, input_value: Mapping[str, Any]) -> dict[str, Any]:
    return _COMPILER.compile(input_value)
