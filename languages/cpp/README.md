# Scenario Kernel C++

This target is the native C++20 embodiment of the language-neutral Scenario Kernel. It is intentionally registered through `language-target-registration.v1`; shared projection code contains no C++ target branch.

The target currently closes the native projection and shared-corpus execution slices:

- canonical schema authority projects to value-semantic C++20 aggregates;
- absence is explicit through `std::optional` and open payloads through `std::any`;
- the five-step execution vector projects to injected native ports;
- cancellation, admission rejection, and execution failure retain distinct typed paths;
- the configured compiler proves both generated planes;
- the C++ conformance executable parses the canonical JSON corpus, expectations, and execution vector directly through C++20 mechanics and runs all five cases;
- Apple Clang produces a native macOS ARM64 Mach-O executable whose runtime boundary declares no foreign runtime dependency or semantic delegation.
- the admitted native consumer platform supplies all 13 mandatory mechanics, including deterministic JSON, schema admission, authority-backed scenario delivery, transformation, telemetry, and atomic durable artifacts.
- the admitted `cpp-appkit` claimant projects a sterile C++ seam from JSON profile data, materializes real AppKit controls from UI authority, executes the shared three-vector corpus, and closes all 56 cross-apply proof cells against WPF, React, HTML, and JavaFX.

Projection governance is an external repository concern: the registered process provider lives under `tools/providers`, while declarative C++ projection policy remains under `languages/cpp/projection`. No foreign-language runtime participates in the C++ execution or conformance boundary.

The language binding is `IMPLEMENTING`: kernel admission, mandatory consumer mechanics, and native UI parity close together under the repository reference gate.

With CMake installed, the native package can also be built directly:

```sh
cmake -S languages/cpp -B languages/cpp/build/cmake
cmake --build languages/cpp/build/cmake
ctest --test-dir languages/cpp/build/cmake --output-on-failure
```
