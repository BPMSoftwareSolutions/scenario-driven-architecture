import { SemanticExecutionGraphCompiler } from "@sda/semantic-execution-graph-resolver";

const compiler = new SemanticExecutionGraphCompiler();

export async function compileSemanticExecutionGraph(_configuration, input) {
  return compiler.compile(input);
}
