cmake_minimum_required(VERSION 3.20)
project(scenario_kernel_cpp LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(scenario_kernel_cpp STATIC
  generated/execution/scenario_kernel_execution.generated.cpp
)
target_include_directories(scenario_kernel_cpp PUBLIC
  generated/include
  generated/execution
)

add_library(scenario_kernel_cpp_platform STATIC
  platform/json_value.cpp
  platform/consumer_platform.cpp
)
target_include_directories(scenario_kernel_cpp_platform PUBLIC platform)
target_link_libraries(scenario_kernel_cpp_platform PUBLIC scenario_kernel_cpp)

# Portable semantic-execution-graph runtime: declaration-order JSON, SHA-256,
# transformation evaluator, graph compiler/validator/scheduler, provider
# factories, contract admission and the Runtime A consumer host. No Apple or
# CommonCrypto dependency. POSIX-only pieces are added below where available.
set(SDA_CPP_GRAPH_PORTABLE_SOURCES
  graph/ordered_json.cpp
  graph/transformation_evaluator.cpp
  graph/graph_normalizer.cpp
  graph/transformation_graph_compiler.cpp
  graph/execution_graph_validator.cpp
  graph/execution_graph_compiler.cpp
  graph/execution_graph_scheduler.cpp
  graph/contract_catalog_admission.cpp
  graph/execution_graph_overlay_provider.cpp
  graph/execution_graph_mechanic_provider.cpp
  graph/execution_graph_declared_read_provider.cpp
  graph/execution_graph_compilation_provider.cpp
  graph/execution_graph_execution_provider.cpp
  graph/execution_graph_effect_provider.cpp
  graph/consumer_host.cpp
  platform/sha256.cpp
)
add_library(scenario_kernel_cpp_graph STATIC ${SDA_CPP_GRAPH_PORTABLE_SOURCES})
target_include_directories(scenario_kernel_cpp_graph PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})

if(NOT WIN32)
  find_package(Threads REQUIRED)
  target_sources(scenario_kernel_cpp_graph PRIVATE
    graph/governed_effect_ports.cpp
    graph/artifact_store_provider.cpp
    graph/load_memory_scenario.cpp
  )
  target_link_libraries(scenario_kernel_cpp_graph PUBLIC Threads::Threads)
endif()

add_executable(scenario_kernel_cpp_conformance_bridge
  conformance/bridge/conformance_bridge.cpp
)
target_link_libraries(scenario_kernel_cpp_conformance_bridge PRIVATE scenario_kernel_cpp_graph)

add_executable(scenario_kernel_cpp_execution_graph_test
  conformance/execution_graph_test.cpp
)
target_link_libraries(scenario_kernel_cpp_execution_graph_test PRIVATE scenario_kernel_cpp_graph)
target_include_directories(scenario_kernel_cpp_execution_graph_test PRIVATE conformance)
get_filename_component(SDA_CPP_REPOSITORY_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
add_test(
  NAME scenario-kernel-cpp-execution-graph
  COMMAND scenario_kernel_cpp_execution_graph_test "${SDA_CPP_REPOSITORY_ROOT}"
)

add_executable(scenario_kernel_cpp_graph_compilation_test
  conformance/graph_compilation_test.cpp
)
target_link_libraries(scenario_kernel_cpp_graph_compilation_test PRIVATE scenario_kernel_cpp_graph)
target_include_directories(scenario_kernel_cpp_graph_compilation_test PRIVATE conformance)
add_test(
  NAME scenario-kernel-cpp-graph-compilation
  COMMAND scenario_kernel_cpp_graph_compilation_test "${SDA_CPP_REPOSITORY_ROOT}"
)

if(NOT WIN32)
  add_executable(scenario_kernel_cpp_governed_effect_ports_test conformance/governed_effect_ports_test.cpp)
  target_link_libraries(scenario_kernel_cpp_governed_effect_ports_test PRIVATE scenario_kernel_cpp_graph)
  add_test(NAME scenario-kernel-cpp-governed-effect-ports COMMAND scenario_kernel_cpp_governed_effect_ports_test)

  add_executable(scenario_kernel_cpp_artifact_store_test conformance/artifact_store_test.cpp)
  target_link_libraries(scenario_kernel_cpp_artifact_store_test PRIVATE scenario_kernel_cpp_graph)
  add_test(NAME scenario-kernel-cpp-artifact-store COMMAND scenario_kernel_cpp_artifact_store_test)

  add_executable(scenario_kernel_cpp_load_memory_scenario_test conformance/load_memory_scenario_test.cpp)
  target_link_libraries(scenario_kernel_cpp_load_memory_scenario_test PRIVATE scenario_kernel_cpp_graph)
  add_test(NAME scenario-kernel-cpp-load-memory-scenario COMMAND scenario_kernel_cpp_load_memory_scenario_test)

  add_executable(scenario_kernel_cpp_graph_host_effect_test conformance/graph_host_effect_test.cpp)
  target_link_libraries(scenario_kernel_cpp_graph_host_effect_test PRIVATE scenario_kernel_cpp_graph)
  target_include_directories(scenario_kernel_cpp_graph_host_effect_test PRIVATE conformance)
  add_test(
    NAME scenario-kernel-cpp-graph-host-effect
    COMMAND scenario_kernel_cpp_graph_host_effect_test "${SDA_CPP_REPOSITORY_ROOT}"
  )
endif()

if(APPLE)
  find_library(COCOA_FRAMEWORK Cocoa REQUIRED)
  find_library(FOUNDATION_FRAMEWORK Foundation REQUIRED)
  add_library(scenario_kernel_cpp_appkit STATIC
    ui/consumer_ui_model.cpp
    ui/authority_backed_appkit_application.cpp
  )
  target_include_directories(scenario_kernel_cpp_appkit PUBLIC ui platform)
  target_link_libraries(scenario_kernel_cpp_appkit PUBLIC scenario_kernel_cpp_platform ${COCOA_FRAMEWORK} ${FOUNDATION_FRAMEWORK})
endif()

enable_testing()
add_executable(scenario_kernel_cpp_execution_vector_test
  conformance/shared_fixture_authority.cpp
  conformance/execution_vector_test.cpp
)
target_link_libraries(scenario_kernel_cpp_execution_vector_test PRIVATE scenario_kernel_cpp)
target_link_libraries(scenario_kernel_cpp_execution_vector_test PRIVATE scenario_kernel_cpp_platform)
target_include_directories(scenario_kernel_cpp_execution_vector_test PRIVATE conformance platform)
get_filename_component(SDA_REPOSITORY_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
add_test(
  NAME scenario-kernel-cpp-execution-vector
  COMMAND scenario_kernel_cpp_execution_vector_test
    "${SDA_REPOSITORY_ROOT}/conformance/corpus/execution"
    "${SDA_REPOSITORY_ROOT}/conformance/expectations/execution"
    "${SDA_REPOSITORY_ROOT}/kernel/contracts/execution/scenario-kernel-execution-vector.json"
)

if(APPLE)
  add_executable(scenario_kernel_cpp_ui_parity_test conformance/ui_parity_test.cpp)
  target_link_libraries(scenario_kernel_cpp_ui_parity_test PRIVATE scenario_kernel_cpp_appkit)
  add_test(
    NAME scenario-kernel-cpp-appkit-ui-parity
    COMMAND scenario_kernel_cpp_ui_parity_test
      "${SDA_REPOSITORY_ROOT}"
      "${SDA_REPOSITORY_ROOT}/examples/generic-capability"
      "${CMAKE_CURRENT_BINARY_DIR}/ui-parity-evidence"
  )
endif()

add_executable(scenario_kernel_cpp_consumer_platform_test
  conformance/consumer_platform_test.cpp
)
target_link_libraries(scenario_kernel_cpp_consumer_platform_test PRIVATE scenario_kernel_cpp_platform)
add_test(
  NAME scenario-kernel-cpp-consumer-platform
  COMMAND scenario_kernel_cpp_consumer_platform_test "${SDA_REPOSITORY_ROOT}"
)
