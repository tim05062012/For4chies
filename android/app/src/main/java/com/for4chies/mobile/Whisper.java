package com.for4chies.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/** JNI wrapper around whisper.cpp for on-device vocal transcription. */
public final class Whisper {
    static {
        System.loadLibrary("whisper_jni");
    }

    private Whisper() {}

    private static native long nativeLoad(String modelPath);
    private static native void nativeFree(long handle);
    private static native String nativeTranscribe(long handle, float[] samples, int threads, String language);

    public static class Segment {
        public double start;
        public double end;
        public String text;
    }

    public static class Result {
        public String language = "";
        public List<Segment> segments = new ArrayList<>();
    }

    /** pcm16k must be mono 16 kHz float PCM. */
    public static Result transcribe(File model, float[] pcm16k, String language, int threads) throws Exception {
        long handle = nativeLoad(model.getAbsolutePath());
        if (handle == 0) throw new RuntimeException("Не удалось загрузить модель Whisper");
        try {
            String lang = (language == null || language.equalsIgnoreCase("auto") || language.isEmpty()) ? "auto" : language;
            String json = nativeTranscribe(handle, pcm16k, threads, lang);
            // (auto detection is handled natively by whisper.cpp when language == "auto")
            JSONObject obj = new JSONObject(json);
            if (obj.has("error")) throw new RuntimeException(obj.getString("error"));
            Result res = new Result();
            res.language = obj.optString("language", "");
            JSONArray segs = obj.optJSONArray("segments");
            if (segs != null) {
                for (int i = 0; i < segs.length(); i++) {
                    JSONObject s = segs.getJSONObject(i);
                    Segment seg = new Segment();
                    seg.start = s.optDouble("start", 0);
                    seg.end = s.optDouble("end", 0);
                    seg.text = s.optString("text", "").trim();
                    if (!seg.text.isEmpty()) res.segments.add(seg);
                }
            }
            return res;
        } finally {
            nativeFree(handle);
        }
    }
}
