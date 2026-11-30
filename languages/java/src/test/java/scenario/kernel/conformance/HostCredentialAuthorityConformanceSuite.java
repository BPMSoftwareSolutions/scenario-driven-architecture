package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.Map;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

/**
 * The host credential authority declaration
 * (conformance/corpus/declared-provider-credential/host-credential-authority.v1.json)
 * admitted by its declared contract, kernel/schemas/host-credential-authority.v1.schema.json
 * (csharp HostCredentialAuthorityDeclarationTests). The declaration is data the
 * host owns: a credential reference, the parameter it fills, and where the host
 * releases it from. Java reads it as a declaration only.
 *
 * <p>Not applicable: the SQL Server vault live-wiring cases that replay the same
 * corpus (python test_consumer_sql_server_vault_live_wiring.py, csharp
 * ConsumerSqlServerVaultLiveWiringTests, node consumer-sql-server-vault-live-wiring)
 * realize the credential store and open the database connection; credential
 * stores and vaults are KV-005 and the session KV-001, host concerns java does
 * not carry.
 */
public final class HostCredentialAuthorityConformanceSuite {
    static final String CORPUS = "conformance/corpus/declared-provider-credential/host-credential-authority.v1.json";
    static final String SCHEMA = "kernel/schemas/host-credential-authority.v1.schema.json";

    private HostCredentialAuthorityConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("HOST CREDENTIAL AUTHORITY");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> schema = object(Conformance.json(SCHEMA));
        Map<String, Object> authority = object(Conformance.json(CORPUS));

        suite.run("the host credential authority declaration validates against its schema", () -> {
            check(SemanticContractCatalogAdmission.admitsSchema(schema, authority), "the declaration is admitted");
            Map<String, Object> entry = object(array(authority.get("credentials")).get(0));
            Map<String, Object> connection = object(entry.get("connection"));
            assertEquals("host-credential-authority.v1", authority.get("authorityType"), "authorityType");
            assertEquals("SFX_IDENTITY_DATABASE", entry.get("credentialReference"), "credentialReference");
            assertEquals("connectionString", entry.get("parameterName"), "parameterName");
            assertEquals("vault", entry.get("source"), "source");
            assertEquals("linux-secret-service-credential-store-provider", entry.get("realization"), "realization");
            assertEquals(entry.get("storeLocator"), connection.get("storeLocator"), "the connection's store locator");
            assertEquals(entry.get("credentialReference"), connection.get("credentialReference"), "the connection's reference");
        });

        suite.run("a declaration outside its schema is not admitted", () -> {
            Map<String, Object> undeclaredSource = object(copy(authority));
            object(array(undeclaredSource.get("credentials")).get(0)).put("source", "environment");
            check(!SemanticContractCatalogAdmission.admitsSchema(schema, undeclaredSource), "a source the contract does not declare");
            Map<String, Object> secret = object(copy(authority));
            object(array(secret.get("credentials")).get(0)).put("value", "a released secret");
            check(!SemanticContractCatalogAdmission.admitsSchema(schema, secret), "a member the contract does not declare");
        });
    }
}
