cmake_minimum_required(VERSION 3.22.1)
project(mi14_nojump_zygisk LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(mi14_nojump SHARED
    jni/main.cpp
)

target_include_directories(mi14_nojump PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/jni
    ${CMAKE_CURRENT_BINARY_DIR}
)

find_library(log-lib log)

target_link_libraries(mi14_nojump
    ${log-lib}
)

target_compile_options(mi14_nojump PRIVATE
    -O2
    -fvisibility=hidden
    -fno-exceptions
    -fno-rtti
)

target_link_options(mi14_nojump PRIVATE
    -Wl,--gc-sections
    -Wl,--strip-all
)
