/* ============================================================================
   STRATEGY: remove every hardcoded presentation decision from DisplayOutput.cs
   and drive it from the estate.

   Runner:
     cd C:\lab\repos\sfx-embody
     node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <this file>

   Executed against the live sidefx estate 2026-09-21, estate_model_pk 34.
   All batches READ ONLY. Observed results recorded above each batch.

   ---------------------------------------------------------------------------
   WHAT THE PROFILE CARRIES — enumerated from the pre-profile
   languages/csharp/src/ScenarioKernel/bootstrap/DisplayOutput.cs
   (Node and Python renderers still carry the same decisions until conformed.)

     #   line      literal                              produces
     1   17        "\u2713"                             the ✓
     2   18        "\u00d7"                             the ×
     3   19        "\u2014"                             the —
     4   29-33     switch default -> ""                 unknown status renders blank
     5   105/234   glyph + " "                          one space after the mark
     6   107       new string(' ', depth * 2)           indent unit = 2 spaces
     7   97        "  (" + note + ")"                   entry note wrapper
     8   98        " " + admission                      entry admission separator
     9   99        "  " + timing                        entry timing separator
    10   97-99     text, note, admission, timing        entry field ORDER
    11   129       "## " + text                         markdown heading prefix
    12   129       new string('-', text.Length)         the ----------- rule
    13   129       rule width = text length             rule sizing policy
    14   134-137   label + " " + value                  field separator
    15   137       "  (" + note + ")"                   field note wrapper
    16   142/151/158  depth 1 / 0 / 0                   lane, tree, list start depth
     17   139-172   8 type names in the switch           declared: blocks map types, each naming a kernel rendering kind
     18   various   string.Join("\n", ...)               declared: lineSeparator, block and document joins

   ---------------------------------------------------------------------------
   THE STRATEGY, in one line: the renderer is a token+template evaluator.
   No presentation literal survives in code. The estate declares a PRESENTATION
   PROFILE; the capability's declared display carries it; the renderer resolves
   and applies it.

     capability display declaration
       semantics.cli.display.presentation    (declared profile, optional)
                    |
                    v  absent -> the kernel seed stands in
     kernel seed  kernel/semantic-authority/consumer/display-presentation.seed.v1.json
                    |
                    v
     sfx-display-presentation-profile.v1  -> marks, indent, affixes, templates,
                                             block vocabulary and kinds
                    |
                    v
     DisplayOutput.* evaluates declared templates and kinds only.

   FAIL CLOSED for anything declared: a declared profile missing a token an
   emitted document needs yields DISPLAY_PRESENTATION_TOKEN_NOT_DECLARED; a
   document naming an undeclared block type yields
   DISPLAY_BLOCK_TYPE_NOT_DECLARED. The seed remains the one declared document
   the kernel reads until the estate installs its profile, after which the seed
   is unreachable.
   ============================================================================ */


/* ---- S1  THE SEED PROFILE --------------------------------------------------
   The exact document at
   kernel/semantic-authority/consumer/display-presentation.seed.v1.json.
   Every decision above, expressed as declared data: marks, indent, affixes,
   templates, the block vocabulary and each block's kernel rendering kind.
   Installing this and changing nothing else must produce byte-identical output
   — that is the migration's acceptance test.
   OBSERVED: execute this batch to record the seed's bytes, block-type count and
   mark round-trip in the live estate. The row should read VALID JSON, 8 block
   types and the seed's completed mark (✓).
   --------------------------------------------------------------------------- */
DECLARE @profile nvarchar(max) = N'{
  "profileType": "sfx-display-presentation-profile.v1",
  "profileId": "sfx-default-console.v1",
  "lineSeparator": "\n",
  "marks": {
    "completed": "\u2713",
    "failed": "\u00d7",
    "unobserved": "\u2014"
  },
  "markDefault": "",
  "markSuffix": " ",
  "indentUnit": "  ",
  "entry": {
    "order": ["text", "note", "admission", "timing"],
    "affix": {
      "text": { "prefix": "", "suffix": "" },
      "note": { "prefix": "  (", "suffix": ")" },
      "admission": { "prefix": " ", "suffix": "" },
      "timing": { "prefix": "  ", "suffix": "" }
    }
  },
  "observation": {
    "entryTemplate": "  {mark}{when}{entry}",
    "edgeMark": "\u21b3",
    "mechanicMark": "\u00b7",
    "defaultMark": "\u2713"
  },
  "blocks": {
    "heading": {
      "kind": "heading",
      "text": { "template": "{text}{rule}", "ruleChar": "-", "ruleWidth": "text" },
      "markdown": { "template": "## {text}" }
    },
    "field": {
      "kind": "field",
      "template": "{label} {value}{note}",
      "affix": { "note": { "prefix": "  (", "suffix": ")" } }
    },
    "lane": { "kind": "entries", "labelTemplate": "{label}", "entryDepth": 1 },
    "tree": { "kind": "tree", "labelTemplate": "{label}", "entryDepth": 0 },
    "list": { "kind": "list", "entryDepth": 0, "emptyTemplate": "{emptyText}" },
    "display": { "kind": "display", "jsonMode": "json" },
    "line": { "kind": "line", "template": "{text}" },
    "blank": { "kind": "blank", "template": "" }
  }
}';
SELECT 'S1-seed-profile' AS result_set,
       CASE WHEN ISJSON(@profile)=1 THEN 'VALID JSON' ELSE 'INVALID' END AS json_check,
       LEN(@profile)                                          AS bytes,
       JSON_VALUE(@profile,'$.marks.completed')               AS mark_completed,
       JSON_VALUE(@profile,'$.blocks.heading.text.ruleChar')  AS heading_rule_char,
       JSON_VALUE(@profile,'$.entry.affix.note.prefix')       AS entry_note_prefix,
       (SELECT COUNT(*) FROM OPENJSON(@profile,'$.blocks'))   AS block_types_declared;
GO


/* ---- S2  MIGRATION BLAST RADIUS -------------------------------------------
   OBSERVED: capabilities 323 | with_display 11 | with_profile_override 0
             would_take_estate_default 11
   Only 11 capabilities render a display document. That is the whole surface
   this change can affect.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id, d.object_kind,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
),
cap AS (
  SELECT c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
)
SELECT 'S2-blast-radius' AS result_set,
  COUNT(*) AS capabilities,
  SUM(CASE WHEN JSON_VALUE(def.envelope,'$.semantics.cli.display.transformationId') IS NOT NULL THEN 1 ELSE 0 END) AS with_display,
  SUM(CASE WHEN JSON_VALUE(def.envelope,'$.semantics.cli.display.presentationProfileId') IS NOT NULL THEN 1 ELSE 0 END) AS with_profile_override,
  SUM(CASE WHEN JSON_VALUE(def.envelope,'$.semantics.cli.display.transformationId') IS NOT NULL
             AND JSON_VALUE(def.envelope,'$.semantics.cli.display.presentationProfileId') IS NULL
           THEN 1 ELSE 0 END) AS would_take_estate_default
FROM cap
JOIN def ON def.declared_id=cap.capability_id AND def.rn=1 AND def.object_kind='CAPABILITY' AND ISJSON(def.envelope)=1;
GO


/* ---- S3  THE 11 CAPABILITIES THAT RENDER ----------------------------------
   The migration's regression set: capture each one's current bytes, install
   the profile, re-run, diff. Byte-identical or the profile is wrong.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id, d.object_kind,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
),
cap AS (
  SELECT c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
)
SELECT 'S3-regression-set' AS result_set, cap.capability_id,
       JSON_VALUE(def.envelope,'$.semantics.cli.display.transformationId')    AS display_transformation,
       JSON_VALUE(def.envelope,'$.semantics.cli.display.as')                  AS display_as,
       JSON_VALUE(def.envelope,'$.semantics.cli.display.presentationProfileId') AS profile_override
FROM cap
JOIN def ON def.declared_id=cap.capability_id AND def.rn=1 AND def.object_kind='CAPABILITY' AND ISJSON(def.envelope)=1
WHERE JSON_VALUE(def.envelope,'$.semantics.cli.display.transformationId') IS NOT NULL
ORDER BY cap.capability_id;
GO


/* ---- S4  WHICH BLOCK TYPES ARE ACTUALLY EMITTED ---------------------------
   The renderer knows 8 block types. This shows which ones the declared display
   transformations actually reference, so the template set can be sized to
   reality rather than to the switch statement.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
  WHERE d.object_kind='TRANSFORMATION'
),
t AS (SELECT declared_id, envelope FROM def WHERE rn=1 AND declared_id LIKE '%-observe-display.v1')
SELECT 'S4-block-usage' AS result_set, b.block_type,
       COUNT(*) AS transformations_referencing
FROM t
CROSS APPLY (VALUES ('heading'),('field'),('lane'),('tree'),('list'),('display'),('line'),('blank')) AS b(block_type)
WHERE t.envelope LIKE '%"' + b.block_type + '"%'
GROUP BY b.block_type
ORDER BY transformations_referencing DESC;
