package scenario.kernel.conformance;

import java.util.ArrayList;
import java.util.List;

/**
 * The Java kernel's shared-corpus conformance, one area per corpus. Each area
 * replays its corpus through the Java module named in
 * docs/request-java-kernel-parity.md section 3; the process fails when any
 * area fails or registers no case. CI runs this beside the SEJ and consumer
 * suites.
 */
public final class KernelConformanceSuite {
    private KernelConformanceSuite() {}

    @FunctionalInterface
    private interface Area {
        void register(Conformance suite) throws Exception;
    }

    private record Entry(String label, Area area) {}

    private static final List<Entry> AREAS = List.of(
        new Entry("CANONICAL ENCODING", CanonicalEncodingConformanceSuite::register),
        new Entry("OBSERVATION FILTER", ObservationFilterConformanceSuite::register),
        new Entry("OBSERVATION PROJECTION", ObservationProjectionConformanceSuite::register),
        new Entry("OBSERVATION CREDENTIAL REDACTION", ObservationCredentialRedactionConformanceSuite::register),
        new Entry("EXECUTION FACT ENVELOPE", ExecutionFactEnvelopeConformanceSuite::register),
        new Entry("EXECUTION PATTERN", ExecutionPatternConformanceSuite::register),
        new Entry("GRAPH SYMBOL TABLE", GraphSymbolTableConformanceSuite::register),
        new Entry("COMPILED PLAN CACHE", CompiledPlanCacheConformanceSuite::register),
        new Entry("CANONICAL GRAPH HOST INVARIANCE", CanonicalGraphHostInvarianceSuite::register),
        new Entry("CLI INVOCATION CONTRACT", CliInvocationContractConformanceSuite::register),
        new Entry("DECLARATION CACHE", DeclarationCacheConformanceSuite::register),
        new Entry("DELIVERY OBSERVATION", DeliveryObservationConformanceSuite::register),
        new Entry("COMMAND TIMELINE", CommandTimelineConformanceSuite::register),
        new Entry("DECLARED PROVIDER OPERATION", DeclaredProviderOperationConformanceSuite::register),
        new Entry("MECHANIC REGISTRY", MechanicRegistryConformanceSuite::register),
        new Entry("DECLARED READ PORT", DeclaredReadPortConformanceSuite::register),
        new Entry("TRUSTED INVOCATION AUTHORITY", TrustedInvocationAuthorityConformanceSuite::register),
        new Entry("DECLARED CHANGE", DeclaredChangeConformanceSuite::register),
        new Entry("DECLARED CHANGE PROVIDER", DeclaredChangeProviderConformanceSuite::register),
        new Entry("COMMAND CARRIER", CommandCarrierConformanceSuite::register),
        new Entry("INVOCATION BOOT", InvocationBootConformanceSuite::register),
        new Entry("BOOT COMPILE", BootCompileConformanceSuite::register),
        new Entry("DECLARED READ DELIVERY", DeclaredReadDeliveryConformanceSuite::register),
        new Entry("KERNEL ENTRY", KernelEntryConformanceSuite::register),
        new Entry("RESIDENT DELIVERY", ResidentDeliveryConformanceSuite::register),
        new Entry("RESIDENT PARTS AND DETACHED", ResidentPartsAndDetachedConformanceSuite::register),
        new Entry("RESIDENT HOST INVOCATIONS", ResidentHostInvocationsConformanceSuite::register),
        new Entry("PROVIDER REQUIREMENTS", ProviderRequirementsConformanceSuite::register),
        new Entry("RESIDENT GENERATION", ResidentGenerationConformanceSuite::register),
        new Entry("HOST BOUND PORTS", HostBoundPortsConformanceSuite::register),
        new Entry("KERNEL BOOT", KernelBootConformanceSuite::register),
        new Entry("DECLARATIVE MECHANICS", DeclarativeMechanicsConformanceSuite::register),
        new Entry("REQUEST-NAMED CAPABILITY INVOCATION", RequestNamedCapabilityInvocationConformanceSuite::register),
        new Entry("PROJECTED CAPABILITY INVOCATION", ProjectedCapabilityInvocationConformanceSuite::register),
        new Entry("NESTED INVOCATION", NestedInvocationConformanceSuite::register),
        new Entry("DELIVERY LIFETIME", DeliveryLifetimeConformanceSuite::register),
        new Entry("HOST CREDENTIAL AUTHORITY", HostCredentialAuthorityConformanceSuite::register),
        new Entry("KERNEL INSTALL", KernelInstallConformanceSuite::register),
        new Entry("KERNEL ACCEPTANCE", KernelAcceptanceConformanceSuite::register));

    public static void main(String[] args) {
        int tests = 0;
        int passed = 0;
        List<String> failed = new ArrayList<>();
        for (Entry entry : AREAS) {
            Conformance suite = new Conformance(entry.label());
            suite.run(entry.label() + " corpus loads", () -> entry.area().register(suite));
            if (!suite.report()) failed.add(entry.label());
            tests += suite.tests();
            passed += suite.passed();
        }
        System.out.printf("JAVA KERNEL CONFORMANCE: areas %d, tests %d, pass %d, fail %d%n",
            AREAS.size(), tests, passed, tests - passed);
        if (!failed.isEmpty()) {
            System.out.println("FAILED AREAS: " + String.join(", ", failed));
            System.exit(1);
        }
    }
}
