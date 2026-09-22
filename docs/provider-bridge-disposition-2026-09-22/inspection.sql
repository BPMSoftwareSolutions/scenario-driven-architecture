-- inspection.sql — provider-bridge disposition probes (READ-ONLY)
--
-- Surface: sfx-providers bridge (eleven local HTTPS services, providerId
-- sfx-authoring-altitude-NN, https://localhost:8790/altitude-NN/<toolId>).
-- Question: is anything about the bridge declared in the estate?
-- Expected on 2026-09-22: every bridge probe returns ZERO rows (nothing declared,
-- nothing installed, preflight never reached); the two positive controls (vault
-- authorities, compact + altitude contracts) return rows, proving the probes work.
--
-- Run read-only (no transaction opened, no writes). Each SELECT labels its
-- result_set. Expected counts are in comments; any nonzero bridge count is a
-- finding that must be attached to the ruling record.
SET NOCOUNT ON;
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);

-- p0: estate under inspection (1 row).
SELECT N'p0_estate' AS result_set, @estate AS estate_model_pk;

-- p1: provider rows for the bridge identities (expect 0).
SELECT N'p1_bridge_provider_rows' AS result_set, p.provider_id, pd.name,
  LOWER(CONVERT(varchar(64), pd.definition_digest, 2)) AS definition_digest
FROM model.provider p
JOIN model.provider_definition pd ON pd.provider_definition_pk = (
  SELECT MAX(pd2.provider_definition_pk) FROM model.provider_definition pd2 WHERE pd2.provider_pk = p.provider_pk)
WHERE p.provider_id LIKE N'sfx-authoring-altitude-%' OR p.provider_id LIKE N'sfx-providers%';

-- p2: selected PROVIDER definitions for the bridge identities (expect 0).
SELECT N'p2_bridge_provider_selected' AS result_set, d.declared_id, d.namespace_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PROVIDER'
  AND (d.declared_id LIKE N'sfx-authoring-altitude-%' OR d.definition_json LIKE N'%sfx-providers%' COLLATE Latin1_General_100_BIN2_UTF8);

-- p3: PORT endpoint authorities pointing at the bridge host (expect 0).
-- Matches urlPrefixes containing localhost:8790, 127.0.0.1:8790, :8790, or sfx-providers.
SELECT N'p3_bridge_endpoint_authorities' AS result_set, d.namespace_id, d.declared_id,
  JSON_VALUE(ea.value, '$.endpointAuthorityDigest') AS endpoint_authority_digest,
  u.value AS url_prefix
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.endpointAuthorities')) ea
CROSS APPLY OPENJSON(JSON_QUERY(ea.value, '$.urlPrefixes')) u
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND (u.value LIKE N'%localhost:8790%' OR u.value LIKE N'%127.0.0.1:8790%'
    OR u.value LIKE N'%:8790/%' OR u.value LIKE N'%sfx-providers%');

-- p4: credential authorities naming the bridge stub rule/reference (expect 0).
SELECT N'p4_bridge_credential_authorities' AS result_set, d.namespace_id, d.declared_id,
  JSON_VALUE(ca.value, '$.referenceName') AS reference_name,
  JSON_VALUE(ca.value, '$.source') AS source,
  JSON_VALUE(ca.value, '$.storeLocator') AS store_locator,
  JSON_VALUE(ca.value, '$.injectionRule.id') AS injection_rule,
  JSON_VALUE(ca.value, '$.injectionRule.headerName') AS header_name
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.credentialAuthorities')) ca
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND (JSON_VALUE(ca.value, '$.referenceName') = N'ALTITUDE_LOCAL_NO_CREDENTIAL'
    OR JSON_VALUE(ca.value, '$.injectionRule.id') = N'altitude-local-no-credential.v1');

-- p5: the eleven minted endpoint-authority digests, if any is installed (expect 0).
SELECT N'p5_bridge_endpoint_digest_match' AS result_set, d.namespace_id, d.declared_id,
  JSON_VALUE(ea.value, '$.endpointAuthorityDigest') AS endpoint_authority_digest
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.endpointAuthorities')) ea
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND JSON_VALUE(ea.value, '$.endpointAuthorityDigest') IN (
    N'sha256:7b5619b1714681144b640d2050b884ecd923acf37adc98865c9c5ddcc1612b8d',
    N'sha256:35e92eaaa18731dd45ac7eeecf7b342c54435ca84e8561709c11ab72ffdf9439',
    N'sha256:8af5be937c0c1b3a8b06e4b24a6dde21256b59fae6843bee33a9feff0b0c9984',
    N'sha256:5585a2361f40be39469dfae46883d0476a0ed3c7785110b4ddc646024596829f',
    N'sha256:e862a3dda41f8bd0e444e27a8c6f6f3950e29f5da1f631a8c7d018438d3866ab',
    N'sha256:3884ae9cd1ed7a8b8adf3873075a4ade8f46b83bfdd186ce070889b30d55d30c',
    N'sha256:a46f302203f00285ff6fe2466b773bc36c9290647626856cc25625e4328c37fb',
    N'sha256:aca45f2e9bebda1fa599fe70ad5a4136a2ffa558da75ba6f64f4569a828a424f',
    N'sha256:9b8e41679dfb9f415d29870c9c4e8f90e1f05c979b15ad6974c7b667e0587aa9',
    N'sha256:d6a261377f50900ab6bea5cb3fb257828d853b4cf838406ae182524e7d9ee9e6',
    N'sha256:2e4d0a11ae652364caa780a386d353a4829b09b6d23f364d22321ea5a654fbc8');

-- p6: broad text sweep over selected definitions (expect 0 rows; sample capped).
SELECT N'p6_bridge_text_sweep' AS result_set, d.object_kind, d.namespace_id, d.declared_id,
  LEFT(d.definition_json, 200) AS definition_head
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate
  AND (d.definition_json LIKE N'%sfx-authoring-altitude%' COLLATE Latin1_General_100_BIN2_UTF8
    OR d.definition_json LIKE N'%sfx-providers%' COLLATE Latin1_General_100_BIN2_UTF8
    OR d.definition_json LIKE N'%localhost:8790%' COLLATE Latin1_General_100_BIN2_UTF8
    OR d.definition_json LIKE N'%ALTITUDE_LOCAL_NO_CREDENTIAL%' COLLATE Latin1_General_100_BIN2_UTF8
    OR d.definition_json LIKE N'%altitude-local-no-credential%' COLLATE Latin1_General_100_BIN2_UTF8);

-- p7: POSITIVE CONTROL — installed vault credential authorities (expect >=5 rows).
-- Proves p3/p4 would find authorities if the bridge had any.
SELECT N'p7_vault_authorities_control' AS result_set, d.namespace_id, d.declared_id,
  JSON_VALUE(ca.value, '$.referenceName') AS reference_name,
  JSON_VALUE(ca.value, '$.source') AS source,
  JSON_VALUE(ca.value, '$.storeLocator') AS store_locator,
  JSON_VALUE(ca.value, '$.injectionRule.id') AS injection_rule
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.credentialAuthorities')) ca
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND JSON_VALUE(ca.value, '$.source') = N'vault';

-- p8: provider_binding rows touching bridge providers (expect 0).
SELECT N'p8_bridge_provider_bindings' AS result_set, p.provider_id, b.provider_binding_pk,
  s.slot_id, ctx.target_id
FROM model.provider p
JOIN model.provider_definition pd ON pd.provider_pk = p.provider_pk
JOIN model.provider_binding b ON b.provider_definition_pk = pd.provider_definition_pk
JOIN model.provider_binding_scope bs ON bs.provider_binding_scope_pk = b.provider_binding_scope_pk
JOIN model.provider_slot s ON s.provider_slot_pk = bs.provider_slot_pk
JOIN model.binding_context ctx ON ctx.binding_context_pk = bs.binding_context_pk
WHERE p.provider_id LIKE N'sfx-authoring-altitude-%';

-- p9: POSITIVE CONTROL — compact + altitude contracts retained (expect 13 rows).
SELECT N'p9_compact_altitude_contracts_control' AS result_set, d.declared_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'CONTRACT'
  AND (d.declared_id IN (N'altitude-model-request.v1', N'altitude-model-response.v1')
    OR d.declared_id LIKE N'altitude-%-output.v1')
ORDER BY d.declared_id;

-- p10: assembled graph source of the stub circuit mentioning the bridge (expect 0 / NULL).
SELECT N'p10_stub_graph_bridge_refs' AS result_set, g.capability_id,
  CASE WHEN CONVERT(nvarchar(max), g.graph_source) LIKE N'%localhost:8790%' THEN 1 ELSE 0 END AS mentions_localhost_8790,
  CASE WHEN CONVERT(nvarchar(max), g.graph_source) LIKE N'%sfx-authoring-altitude%' THEN 1 ELSE 0 END AS mentions_bridge_provider,
  CASE WHEN CONVERT(nvarchar(max), g.graph_source) LIKE N'%ALTITUDE_LOCAL_NO_CREDENTIAL%' THEN 1 ELSE 0 END AS mentions_stub_credential,
  DATALENGTH(g.graph_source) AS graph_bytes
FROM analysis.capability_graph_source(N'authoring-altitude-model-stubs', 1, NULL) g;

-- p11: disposition summary (all bridge counts in one row; expect all zeros).
SELECT N'p11_bridge_disposition' AS result_set,
  (SELECT COUNT(*) FROM model.provider p
    WHERE p.provider_id LIKE N'sfx-authoring-altitude-%') AS bridge_provider_rows,
  (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition d
    CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.endpointAuthorities')) ea
    CROSS APPLY OPENJSON(JSON_QUERY(ea.value, '$.urlPrefixes')) u
    WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
      AND (u.value LIKE N'%:8790/%' OR u.value LIKE N'%sfx-providers%')) AS bridge_endpoint_prefixes,
  (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition d
    CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.credentialAuthorities')) ca
    WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
      AND JSON_VALUE(ca.value, '$.referenceName') = N'ALTITUDE_LOCAL_NO_CREDENTIAL') AS bridge_stub_credentials,
  (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition d
    WHERE d.estate_model_pk = @estate
      AND (d.definition_json LIKE N'%sfx-authoring-altitude%' COLLATE Latin1_General_100_BIN2_UTF8
        OR d.definition_json LIKE N'%localhost:8790%' COLLATE Latin1_General_100_BIN2_UTF8)) AS bridge_text_hits;
