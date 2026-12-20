set(TARGET whisper-runtime)

add_executable(${TARGET} emscripten.cpp)

include(DefaultTargetOptions)

target_link_libraries(${TARGET} PRIVATE whisper)

set_target_properties(${TARGET} PROPERTIES
    OUTPUT_NAME "whisper"
    SUFFIX ".js"
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_SOURCE_DIR}/../artifacts"
    LINK_FLAGS " \
        -O3 \
        -lworkerfs.js \
        -s INITIAL_MEMORY=128MB \
        -s MAXIMUM_MEMORY=1024MB \
        -s ALLOW_MEMORY_GROWTH=1 \
        -s DYNAMIC_EXECUTION=0 \
        -s FORCE_FILESYSTEM=1 \
        -s MODULARIZE=1 \
        -s EXPORT_NAME=createWhisperModule \
        -s EXPORT_ES6=1 \
        -s ENVIRONMENT=worker \
        -s EXPORTED_FUNCTIONS=\"['_malloc','_free','_without_whisper_init','_without_whisper_transcribe','_without_whisper_free']\" \
        -s EXPORTED_RUNTIME_METHODS=\"['FS','WORKERFS','HEAPU8','HEAPF32','UTF8ToString']\" \
    ")
