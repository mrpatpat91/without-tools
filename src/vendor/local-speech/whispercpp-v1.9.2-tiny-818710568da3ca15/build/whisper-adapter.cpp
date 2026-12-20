#include "whisper.h"

#include <emscripten.h>

#include <algorithm>
#include <cstdint>
#include <iomanip>
#include <sstream>
#include <string>
#include <unordered_map>

namespace {

std::unordered_map<std::uint32_t, whisper_context *> g_contexts;
std::uint32_t g_next_handle = 1;
std::string g_last_result;

EM_JS(void, emit_progress, (int progress), {
    if (typeof Module !== "undefined" && typeof Module.onProgress === "function") {
        Module.onProgress(progress);
    }
});

struct ProgressState {
    int last = -1;
};

void progress_callback(
        whisper_context *,
        whisper_state *,
        int progress,
        void * user_data) {
    auto * state = static_cast<ProgressState *>(user_data);
    const int normalized = std::clamp(progress, 0, 100);
    if (state != nullptr && state->last == normalized) {
        return;
    }
    if (state != nullptr) {
        state->last = normalized;
    }
    emit_progress(normalized);
}

std::string json_escape(const char * value) {
    std::ostringstream out;
    const auto * cursor = reinterpret_cast<const unsigned char *>(value == nullptr ? "" : value);

    for (; *cursor != '\0'; ++cursor) {
        switch (*cursor) {
            case '"': out << "\\\""; break;
            case '\\': out << "\\\\"; break;
            case '\b': out << "\\b"; break;
            case '\f': out << "\\f"; break;
            case '\n': out << "\\n"; break;
            case '\r': out << "\\r"; break;
            case '\t': out << "\\t"; break;
            default:
                if (*cursor < 0x20) {
                    out << "\\u00" << std::hex << std::setw(2) << std::setfill('0')
                        << static_cast<int>(*cursor) << std::dec;
                } else {
                    out << static_cast<char>(*cursor);
                }
        }
    }

    return out.str();
}

std::string error_json(const std::string & message) {
    return "{\"language\":\"\",\"segments\":[],\"error\":\"" +
        json_escape(message.c_str()) + "\"}";
}

std::uint32_t init_model(const char * path) {
    if (path == nullptr || *path == '\0') {
        return 0;
    }

    whisper_context_params params = whisper_context_default_params();
    params.use_gpu = false;
    params.flash_attn = false;

    whisper_context * context = whisper_init_from_file_with_params(path, params);
    if (context == nullptr) {
        return 0;
    }

    std::uint32_t handle = g_next_handle++;
    if (handle == 0) {
        handle = g_next_handle++;
    }
    g_contexts.emplace(handle, context);
    return handle;
}

bool free_model(std::uint32_t handle) {
    const auto found = g_contexts.find(handle);
    if (found == g_contexts.end()) {
        return false;
    }

    whisper_free(found->second);
    g_contexts.erase(found);
    return true;
}

std::string transcribe_impl(
        std::uint32_t handle,
        const float * samples,
        int sample_count,
        const char * requested_language) {
    const auto found = g_contexts.find(handle);
    if (found == g_contexts.end()) {
        return error_json("unknown model handle");
    }

    if (samples == nullptr || sample_count <= 0) {
        return error_json("audio must contain 16 kHz mono Float32 samples");
    }

    whisper_context * context = found->second;
    std::string language = requested_language == nullptr || *requested_language == '\0'
        ? "auto"
        : requested_language;
    if (!whisper_is_multilingual(context)) {
        language = "en";
    } else if (language != "auto" && whisper_lang_id(language.c_str()) < 0) {
        return error_json("unsupported language: " + language);
    }

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 1;
    params.translate = false;
    params.no_context = true;
    params.no_timestamps = false;
    params.print_special = false;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.language = language.c_str();
    params.detect_language = false;
    ProgressState progress_state;
    params.progress_callback = progress_callback;
    params.progress_callback_user_data = &progress_state;

    progress_callback(nullptr, nullptr, 0, &progress_state);
    whisper_reset_timings(context);
    const int status = whisper_full(
        context,
        params,
        samples,
        sample_count);
    if (status != 0) {
        return error_json("whisper_full failed with status " + std::to_string(status));
    }
    progress_callback(nullptr, nullptr, 100, &progress_state);

    const int language_id = whisper_full_lang_id(context);
    const char * detected_language = language_id >= 0 ? whisper_lang_str(language_id) : language.c_str();

    std::ostringstream result;
    result << "{\"language\":\"" << json_escape(detected_language) << "\",\"segments\":[";

    const int segment_count = whisper_full_n_segments(context);
    for (int index = 0; index < segment_count; ++index) {
        if (index > 0) {
            result << ',';
        }
        result << "{\"startMs\":" << whisper_full_get_segment_t0(context, index) * 10
               << ",\"endMs\":" << whisper_full_get_segment_t1(context, index) * 10
               << ",\"text\":\"" << json_escape(whisper_full_get_segment_text(context, index))
               << "\"}";
    }

    result << "]}";
    return result.str();
}

} // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE std::uint32_t without_whisper_init(const char * path) {
    return init_model(path);
}

EMSCRIPTEN_KEEPALIVE const char * without_whisper_transcribe(
        std::uint32_t handle,
        const float * samples,
        int sample_count,
        const char * requested_language) {
    g_last_result = transcribe_impl(handle, samples, sample_count, requested_language);
    return g_last_result.c_str();
}

EMSCRIPTEN_KEEPALIVE int without_whisper_free(std::uint32_t handle) {
    return free_model(handle) ? 1 : 0;
}

} // extern "C"
