// Windows worker for the pinned whisper.cpp ABI. Stdin is a private pipe of
// little-endian byte lengths followed by 16 kHz mono PCM16. No files or ports.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include "whisper.h"

#define LOAD(symbol) __typeof__(&symbol) fn_##symbol = (__typeof__(&symbol)) GetProcAddress(lib, #symbol); \
                     if (!fn_##symbol) return 3

static void signal_line(const char *text) {
    printf("SK1 %s\n", text);
    fflush(stdout);
}

int main(int argc, char **argv) {
    if (argc < 2) return 1;
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    HMODULE backend = LoadLibraryW(L"ggml.dll");
    if (!backend) return 2;
    void (*load_devices)(void) = (void (*)(void)) GetProcAddress(backend, "ggml_backend_load_all");
    if (!load_devices) return 3;
    load_devices();
    HMODULE lib = LoadLibraryW(L"whisper.dll");
    if (!lib) return 2;
    LOAD(whisper_context_default_params);
    LOAD(whisper_init_from_file_with_params);
    LOAD(whisper_full_default_params);
    LOAD(whisper_full);
    LOAD(whisper_full_n_segments);
    LOAD(whisper_full_get_segment_text);
    LOAD(whisper_free);

    struct whisper_context_params cp = fn_whisper_context_default_params();
    cp.use_gpu = argc < 3 || strcmp(argv[2], "cpu") != 0;
    if (cp.use_gpu) {
        __typeof__(&ggml_backend_dev_by_type) device =
            (__typeof__(&ggml_backend_dev_by_type)) GetProcAddress(backend, "ggml_backend_dev_by_type");
        if (!device || !device(GGML_BACKEND_DEVICE_TYPE_GPU)) return 5;
    }
    struct whisper_context *ctx = fn_whisper_init_from_file_with_params(argv[1], cp);
    if (!ctx) return 4;
    struct whisper_full_params p = fn_whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    p.n_threads = 4;
    p.language = "en";
    p.no_context = true;
    p.no_timestamps = true;
    p.print_progress = p.print_realtime = p.print_special = p.print_timestamps = false;
    p.temperature = p.temperature_inc = 0;
    p.greedy.best_of = 1;
    p.suppress_nst = true;

    // Pay one-time CUDA kernel initialization on silence, never a user's first question.
    if (cp.use_gpu) {
        static const float silence[24000] = {0};
        if (fn_whisper_full(ctx, p, silence, 24000)) return 6;
    }
    signal_line("ready");
    uint32_t bytes;
    while (fread(&bytes, sizeof bytes, 1, stdin) == 1) {
        if (!bytes || bytes % 2 || bytes > 32000 * 32) break;
        int n = (int)(bytes / 2);
        int16_t *samples = malloc(bytes);
        float *audio = malloc(n * sizeof(float));
        if (!samples || !audio || fread(samples, 1, bytes, stdin) != bytes) {
            free(samples);
            free(audio);
            break;
        }
        for (int i = 0; i < n; ++i) audio[i] = samples[i] / 32768.0f;
        free(samples);
        int rc = fn_whisper_full(ctx, p, audio, n);
        free(audio);
        if (rc) {
            signal_line("error");
            continue;
        }
        fputs("SK1 text ", stdout);
        for (int i = 0; i < fn_whisper_full_n_segments(ctx); ++i) {
            const char *s = fn_whisper_full_get_segment_text(ctx, i);
            for (; s && *s; ++s) putchar(*s == '\n' || *s == '\r' ? ' ' : *s);
        }
        putchar('\n');
        fflush(stdout);
    }
    fn_whisper_free(ctx);
    return 0;
}
