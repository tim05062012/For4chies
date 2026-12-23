#include <jni.h>
#include <whisper.h>
#include <android/log.h>

#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#define F4C_LOG(...) __android_log_print(ANDROID_LOG_INFO, "F4CWhisper", __VA_ARGS__)

static std::string json_escape(const std::string &input) {
    std::string out;
    out.reserve(input.size() + 16);
    for (unsigned char c : input) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

static std::string jstring_to_utf8(JNIEnv *env, jstring value) {
    if (value == nullptr) return "";
    const char *chars = env->GetStringUTFChars(value, nullptr);
    if (chars == nullptr) return "";
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_for4chies_mobile_Whisper_nativeLoad(JNIEnv *env, jclass, jstring j_model_path) {
    std::string model_path = jstring_to_utf8(env, j_model_path);
    whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = false;
    whisper_context *ctx = whisper_init_from_file_with_params(model_path.c_str(), cparams);
    return reinterpret_cast<jlong>(ctx);
}

extern "C" JNIEXPORT void JNICALL
Java_com_for4chies_mobile_Whisper_nativeFree(JNIEnv *, jclass, jlong handle) {
    auto *ctx = reinterpret_cast<whisper_context *>(handle);
    if (ctx != nullptr) {
        whisper_free(ctx);
    }
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_for4chies_mobile_Whisper_nativeTranscribe(JNIEnv *env, jclass, jlong handle,
                                                  jfloatArray j_samples, jint j_threads,
                                                  jstring j_language) {
    auto *ctx = reinterpret_cast<whisper_context *>(handle);
    if (ctx == nullptr) {
        return env->NewStringUTF("{\"error\":\"model not loaded\",\"segments\":[]}");
    }
    const jsize n = env->GetArrayLength(j_samples);
    if (n <= 0) {
        return env->NewStringUTF("{\"language\":\"\",\"segments\":[]}");
    }
    std::vector<float> samples(static_cast<size_t>(n));
    env->GetFloatArrayRegion(j_samples, 0, n, samples.data());

    std::string language = jstring_to_utf8(env, j_language);
    const bool auto_language = language.empty() || language == "auto";

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = j_threads > 0 ? j_threads : 4;
    params.no_context = true;
    params.single_segment = false;
    params.print_special = false;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.translate = false;
    params.language = auto_language ? nullptr : language.c_str();
    // NOTE: detect_language=true makes whisper.cpp exit right after language
    // detection; leave it false so auto mode detects and then transcribes.
    params.detect_language = false;
    params.temperature = 0.0f;
    params.greedy.best_of = 1;
    params.suppress_blank = true;
    params.no_timestamps = false;
    params.token_timestamps = false;
    params.max_len = 0;
    params.audio_ctx = 0;

    F4C_LOG("transcribe start: samples=%d threads=%d lang=%s auto=%d", n, params.n_threads,
            auto_language ? "auto" : language.c_str(), auto_language ? 1 : 0);
    int status = whisper_full(ctx, params, samples.data(), n);
    F4C_LOG("whisper_full status=%d segments=%d", status, status == 0 ? whisper_full_n_segments(ctx) : -1);
    if (status != 0) {
        std::string err = "{\"error\":\"whisper_full failed with code " + std::to_string(status) +
                          "\",\"segments\":[]}";
        return env->NewStringUTF(err.c_str());
    }

    const int lang_id = whisper_full_lang_id(ctx);
    const char *lang_str = whisper_lang_str(lang_id);
    std::string json = "{\"language\":\"" + json_escape(lang_str ? lang_str : "") + "\",\"segments\":[";
    const int n_segments = whisper_full_n_segments(ctx);
    bool first = true;
    for (int i = 0; i < n_segments; i++) {
        const char *text = whisper_full_get_segment_text(ctx, i);
        if (text == nullptr) continue;
        std::string clean(text);
        // Trim whitespace
        size_t a = clean.find_first_not_of(" \t\r\n");
        if (a == std::string::npos) continue;
        size_t b = clean.find_last_not_of(" \t\r\n");
        clean = clean.substr(a, b - a + 1);
        if (clean.empty()) continue;
        const double start = static_cast<double>(whisper_full_get_segment_t0(ctx, i)) / 100.0;
        const double end = static_cast<double>(whisper_full_get_segment_t1(ctx, i)) / 100.0;
        if (!first) json += ",";
        first = false;
        char buf[96];
        std::snprintf(buf, sizeof(buf), "{\"start\":%.2f,\"end\":%.2f,\"text\":\"", start, end);
        json += buf;
        json += json_escape(clean);
        json += "\"}";
    }
    json += "]}";
    F4C_LOG("json len=%zu first=%.240s", json.size(), json.c_str());
    return env->NewStringUTF(json.c_str());
}
