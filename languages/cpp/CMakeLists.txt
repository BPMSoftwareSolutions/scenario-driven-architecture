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

enable_testing()
add_executable(scenario_kernel_cpp_execution_vector_test
  conformance/shared_fixture_authority.cpp
  conformance/execution_vector_test.cpp
)
target_link_libraries(scenario_kernel_cpp_execution_vector_test PRIVATE scenario_kernel_cpp)
target_include_directories(scenario_kernel_cpp_execution_vector_test PRIVATE conformance)
get_filename_component(SDA_REPOSITORY_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
add_test(
  NAME scenario-kernel-cpp-execution-vector
  COMMAND scenario_kernel_cpp_execution_vector_test
    "${SDA_REPOSITORY_ROOT}/conformance/corpus/execution"
    "${SDA_REPOSITORY_ROOT}/conformance/expectations/execution"
    "${SDA_REPOSITORY_ROOT}/kernel/contracts/execution/scenario-kernel-execution-vector.json"
)
