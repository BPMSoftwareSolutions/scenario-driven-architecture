# Scenario Kernel C++

This target is the native C++20 embodiment of the language-neutral Scenario Kernel. It is intentionally registered through `language-target-registration.v1`; shared projection code contains no C++ target branch.

The target currently closes the first native projection slice:

- canonical schema authority projects to value-semantic C++20 aggregates;
- absence is explicit through `std::optional` and open payloads through `std::any`;
- the five-step execution vector projects to injected native ports;
- cancellation, admission rejection, and execution failure retain distinct typed paths;
- the configured compiler proves both generated planes and runs five execution-vector cases.

The language binding remains `DECLARED`. Promotion to `IMPLEMENTING` is reserved for the later full kernel-admission slice, including shared-corpus ingestion and source-mechanic observation coverage.

With CMake installed, the native package can also be built directly:

```sh
cmake -S languages/cpp -B languages/cpp/build/cmake
cmake --build languages/cpp/build/cmake
ctest --test-dir languages/cpp/build/cmake --output-on-failure
```
