# Presentation tools

These scripts make the SideFX presentation workflow reproducible without embedding paths from one developer machine.

## Inspect any PowerPoint deck

`inspect-presentation.mjs` imports a `.pptx` with the artifact runtime and prints an NDJSON inventory followed by a summary of slides, masters, and layouts.

```bash
"$RUNTIME_NODE" docs/presentation-tools/inspect-presentation.mjs path/to/deck.pptx
```

Use `--max-chars <number>` to change the inspection output limit.

## Build the SideFX AI safety deck

`build-sidefx-ai-safety-deck.mjs` is the complete, editable 12-slide build source. It is also a useful starter for other 16:9 decks that should reuse the visual system, helper functions, speaker-note pattern, and validation pipeline.

The build requires the presentation skill runtime. Export these paths from the workspace dependency loader before running it:

- `RUNTIME_NODE`: bundled Node.js executable
- `RUNTIME_NODE_MODULES`: bundled Node.js module directory
- `RUNTIME_PYTHON`: bundled Python executable
- `SKILL_DIR`: presentation skill directory containing `container_tools/`

Then run:

```bash
"$RUNTIME_NODE" docs/presentation-tools/build-sidefx-ai-safety-deck.mjs \
  --workspace "$PWD" \
  --source-pptx path/to/reference.pptx \
  --cover-image path/to/cover.png \
  --output docs/presentation-outputs/SideFX_AI_Safety_Architecture_Enhanced_v3.pptx
```

The source presentation is used as the font-policy reference. The current deck uses Aptos Display, Aptos, and Cascadia Code. The builder writes intermediate files to `.presentation-build/sidefx-ai-safety/` and validation artifacts to `.presentation-finalizer/sidefx-ai-safety/`; those directories are disposable and should stay out of version control.

The finalizer intentionally refuses to overwrite an existing deck. Choose a new output filename for each retained revision. Optional `--build-dir` and `--staging-dir` arguments can redirect the intermediate files while keeping them inside the workspace.
