package com.for4chies.mobile;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Core on-device storage, job queue and processing pipeline for the Android app. */
public final class MobileEngine {
    public static final String[] STEMS = {"vocals", "drums", "bass", "other"};
    private static final String[][] COLORS = {
            {"#7c5cff", "#22d3ee"}, {"#ff5c93", "#ffb84d"}, {"#22c55e", "#0ea5e9"},
            {"#f97316", "#e11d48"}, {"#06b6d4", "#8b5cf6"}, {"#eab308", "#ef4444"},
            {"#3b82f6", "#ec4899"}, {"#14b8a6", "#84cc16"},
    };
    private static final String DEMUCS_URL = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx";
    private static final long DEMUCS_MIN_BYTES = 160_000_000L;
    private static final String WHISPER_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";
    private static final String[] DEMUCS_SOURCES = {"drums", "bass", "other", "vocals"};

    private static MobileEngine instance;

    private final Context context;
    private final File filesDir;
    private final File songsDir;
    private final File exportsDir;
    private final File modelsDir;
    private final File settingsFile;
    private final Object lock = new Object();
    private final Map<String, JSONObject> songs = new HashMap<>();
    private final Map<String, JSONObject> jobs = Collections.synchronizedMap(new HashMap<>());
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "f4c-worker");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    private JSONObject settings;

    private MobileEngine(Context ctx) {
        this.context = ctx.getApplicationContext();
        this.filesDir = context.getFilesDir();
        this.songsDir = new File(filesDir, "songs");
        this.exportsDir = new File(filesDir, "exports");
        this.modelsDir = new File(filesDir, "models");
        this.settingsFile = new File(filesDir, "settings.json");
        songsDir.mkdirs();
        exportsDir.mkdirs();
        modelsDir.mkdirs();
        loadSettings();
        loadSongs();
    }

    public static synchronized MobileEngine get(Context ctx) {
        if (instance == null) instance = new MobileEngine(ctx);
        return instance;
    }

    public File getFilesDir() { return filesDir; }

    // ------------------------------------------------------------------ file helpers
    private static void writeJson(File file, JSONObject obj) throws IOException {
        File parent = file.getParentFile();
        if (parent != null) parent.mkdirs();
        File tmp = new File(file.getParentFile(), file.getName() + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
        }
        if (file.exists() && !file.delete()) {
            // Windows-style lock is rare on Android; overwrite directly as fallback.
            try (FileOutputStream fos = new FileOutputStream(file)) {
                fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            }
            tmp.delete();
            return;
        }
        if (!tmp.renameTo(file)) {
            try (FileOutputStream fos = new FileOutputStream(file)) {
                fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            }
            tmp.delete();
        }
    }

    private static JSONObject readJson(File file) {
        try {
            if (!file.exists()) return null;
            byte[] data = new byte[(int) file.length()];
            try (FileInputStream fis = new FileInputStream(file)) {
                int off = 0;
                while (off < data.length) {
                    int n = fis.read(data, off, data.length - off);
                    if (n < 0) break;
                    off += n;
                }
            }
            return new JSONObject(new String(data, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject copy(JSONObject o) {
        try { return new JSONObject(o.toString()); } catch (Exception e) { return new JSONObject(); }
    }

    private static long now() { return System.currentTimeMillis() / 1000L; }

    private void loadSettings() {
        JSONObject defaults = new JSONObject();
        try {
            defaults.put("whisper_model", "base");
            defaults.put("lyrics_language", "auto");
            defaults.put("auto_lyrics", true);
            defaults.put("export_format", "wav");
            defaults.put("separation_quality", "standard");
            defaults.put("chord_source", "mix");
            JSONObject stored = readJson(settingsFile);
            if (stored != null) {
                java.util.Iterator<String> it = stored.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    if (defaults.has(k)) defaults.put(k, stored.get(k));
                }
            }
        } catch (Exception ignored) {}
        settings = defaults;
    }

    private void loadSongs() {
        File[] dirs = songsDir.listFiles();
        if (dirs == null) return;
        for (File d : dirs) {
            if (!d.isDirectory()) continue;
            JSONObject meta = readJson(new File(d, "meta.json"));
            if (meta == null) continue;
            try {
                if (!meta.has("id")) meta.put("id", d.getName());
                if ("processing".equals(meta.optString("status")) || "pending".equals(meta.optString("status"))) {
                    meta.put("status", "error");
                    meta.put("error", "Обработка была прервана (не хватило памяти или приложение закрылось). Закройте лишние приложения и запустите разбор заново.");
                    writeJson(new File(d, "meta.json"), meta);
                }
                songs.put(meta.getString("id"), meta);
            } catch (Exception ignored) {}
        }
    }

    // ------------------------------------------------------------------ settings / health
    public JSONObject getSettings() {
        synchronized (lock) { return copy(settings); }
    }

    public JSONObject updateSettings(JSONObject patch) {
        synchronized (lock) {
            try {
                if (patch.has("whisper_model")) {
                    String v = patch.optString("whisper_model", "base");
                    if (v.equals("base") || v.equals("small") || v.equals("medium")) settings.put("whisper_model", v);
                }
                if (patch.has("lyrics_language")) settings.put("lyrics_language", patch.optString("lyrics_language", "auto"));
                if (patch.has("auto_lyrics")) settings.put("auto_lyrics", patch.optBoolean("auto_lyrics", true));
                if (patch.has("export_format")) settings.put("export_format", "wav");
                if (patch.has("separation_quality")) {
                    String v = patch.optString("separation_quality", "standard");
                    if (v.equals("standard") || v.equals("pro")) settings.put("separation_quality", v);
                }
                if (patch.has("chord_source")) {
                    String v = patch.optString("chord_source", "mix");
                    if (v.equals("mix") || v.equals("other") || v.equals("bass") || v.equals("vocals")) settings.put("chord_source", v);
                }
                writeJson(settingsFile, settings);
            } catch (Exception ignored) {}
            return copy(settings);
        }
    }

    private File demucsModel() { return new File(modelsDir, "htdemucs_fp16weights.onnx"); }

    private static String whisperFile(String model) {
        if ("small".equals(model)) return "ggml-small-q5_1.bin";
        if ("medium".equals(model)) return "ggml-medium-q5_0.bin";
        return "ggml-base.bin";
    }

    private static long whisperMin(String model) {
        if ("small".equals(model)) return 185_000_000L;
        if ("medium".equals(model)) return 520_000_000L;
        return 145_000_000L;
    }

    private File whisperModel(String model) { return new File(modelsDir, whisperFile(model)); }

    private boolean whisperInstalled(String model) {
        File f = whisperModel(model);
        return f.exists() && f.length() >= whisperMin(model);
    }

    public JSONObject health() throws Exception {
        JSONObject out = new JSONObject();
        out.put("status", "ok");
        out.put("app", "For4chies");
        out.put("version", BuildConfig.VERSION_NAME);
        out.put("device", "android");
        out.put("ffmpeg_ok", true);
        out.put("data_dir", filesDir.getAbsolutePath());
        out.put("free", true);
        out.put("license", "MIT");
        out.put("time", now());
        JSONObject models = new JSONObject();
        JSONObject demucs = new JSONObject();
        demucs.put("id", "htdemucs");
        demucs.put("name", "HTDemucs v4 · ONNX");
        demucs.put("installed", demucsModel().exists() && demucsModel().length() >= DEMUCS_MIN_BYTES);
        demucs.put("bundled", false);
        demucs.put("will_download", true);
        models.put("demucs", demucs);
        JSONObject beat = new JSONObject();
        beat.put("id", "mobile-dsp");
        beat.put("name", "For4chies Mobile DSP · темп и доли");
        beat.put("installed", true);
        models.put("beat_this", beat);
        JSONObject chords = new JSONObject();
        chords.put("id", "mobile-dsp");
        chords.put("name", "For4chies Mobile DSP · chroma + Viterbi");
        chords.put("installed", true);
        models.put("chords", chords);
        JSONObject whisper = new JSONObject();
        JSONObject curSettings = getSettings();
        String selected = curSettings.optString("whisper_model", "base");
        whisper.put("selected", selected);
        whisper.put("installed", whisperInstalled("base") || whisperInstalled("small") || whisperInstalled("medium"));
        JSONArray wmodels = new JSONArray();
        String[][] info = {
                {"base", "Base — быстро", "148"},
                {"small", "Small — баланс", "190"},
                {"medium", "Medium — качество", "539"},
        };
        for (String[] row : info) {
            JSONObject m = new JSONObject();
            m.put("id", row[0]);
            m.put("title", row[1]);
            m.put("size_mb", Integer.parseInt(row[2]));
            m.put("installed", whisperInstalled(row[0]));
            wmodels.put(m);
        }
        whisper.put("models", wmodels);
        models.put("whisper", whisper);
        out.put("models", models);
        out.put("settings", curSettings);
        return out;
    }

    // ------------------------------------------------------------------ jobs
    private JSONObject activeJobFor(String songId) {
        synchronized (jobs) {
            JSONObject best = null;
            for (JSONObject j : jobs.values()) {
                if (!songId.equals(j.optString("song_id"))) continue;
                String st = j.optString("status");
                if ("queued".equals(st) || "running".equals(st)) {
                    if (best == null || j.optLong("created_at") < best.optLong("created_at")) best = j;
                }
            }
            return best == null ? null : copy(best);
        }
    }

    public boolean hasActiveJob(String songId) {
        return activeJobFor(songId) != null;
    }

    private JSONObject createJob(String songId, String kind, JSONObject options) {
        JSONObject job = new JSONObject();
        try {
            job.put("id", "job_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
            job.put("song_id", songId);
            job.put("kind", kind);
            job.put("status", "queued");
            job.put("stage_key", "queued");
            job.put("stage_label", "В очереди");
            job.put("progress", 0.0);
            job.put("message", JSONObject.NULL);
            job.put("error", JSONObject.NULL);
            job.put("options", options == null ? new JSONObject() : options);
            job.put("cancel_requested", false);
            job.put("created_at", now());
            job.put("updated_at", now());
            job.put("started_at", JSONObject.NULL);
            job.put("finished_at", JSONObject.NULL);
        } catch (Exception ignored) {}
        jobs.put(job.optString("id"), job);
        return job;
    }

    private JSONObject jobSnapshot(JSONObject job) {
        if (job == null) return null;
        JSONObject c = copy(job);
        c.remove("options");
        c.remove("cancel_requested");
        try {
            c.put("progress", Math.round(c.optDouble("progress", 0) * 10.0) / 10.0);
            c.put("queue_position", 0);
        } catch (Exception ignored) {}
        return c;
    }

    private void updateJob(String jobId, double progress, String stageKey, String stageLabel, String message) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return;
        synchronized (j) {
            try {
                j.put("progress", Math.max(0, Math.min(100, progress)));
                j.put("stage_key", stageKey);
                j.put("stage_label", stageLabel);
                j.put("message", message == null ? JSONObject.NULL : message);
                j.put("updated_at", now());
            } catch (Exception ignored) {}
        }
    }

    private boolean isCancelled(String jobId) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return true;
        synchronized (j) { return j.optBoolean("cancel_requested", false); }
    }

    public JSONObject getJob(String jobId) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return null;
        JSONObject snap = jobSnapshot(j);
        if (snap != null && "queued".equals(snap.optString("status"))) {
            int pos = 1;
            synchronized (jobs) {
                for (JSONObject o : jobs.values()) {
                    if (o != j && "queued".equals(o.optString("status")) && o.optLong("created_at") < j.optLong("created_at")) pos++;
                }
            }
            try { snap.put("queue_position", pos); } catch (Exception ignored) {}
        }
        return snap;
    }

    public boolean cancelJob(String jobId) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return false;
        synchronized (j) {
            if (!"queued".equals(j.optString("status")) && !"running".equals(j.optString("status"))) return false;
            try {
                j.put("cancel_requested", true);
                if ("queued".equals(j.optString("status"))) {
                    j.put("status", "cancelled");
                    j.put("stage_label", "Отменено");
                }
            } catch (Exception ignored) {}
            return true;
        }
    }

    public JSONObject submitProcess(String songId, JSONObject options) {
        JSONObject meta = songs.get(songId);
        if (meta == null) throw new RuntimeException("Трек не найден");
        if (hasActiveJob(songId)) throw new RuntimeException("Этот трек уже обрабатывается");
        JSONObject curSettings = getSettings();
        JSONObject opts = new JSONObject();
        try {
            boolean lyrics = options != null && options.has("lyrics") ? options.optBoolean("lyrics", true) : curSettings.optBoolean("auto_lyrics", true);
            opts.put("lyrics", lyrics);
            String wm = options != null && options.has("whisper_model") && !options.isNull("whisper_model") ? options.optString("whisper_model") : curSettings.optString("whisper_model", "base");
            opts.put("whisper_model", wm);
            String lang = options != null && options.has("language") && !options.isNull("language") ? options.optString("language") : curSettings.optString("lyrics_language", "auto");
            opts.put("language", lang);
            String quality = options != null && options.has("separation_quality") && !options.isNull("separation_quality")
                    ? options.optString("separation_quality", "standard") : curSettings.optString("separation_quality", "standard");
            opts.put("separation_quality", "pro".equals(quality) ? "pro" : "standard");
            String source = options != null && options.has("chord_source") && !options.isNull("chord_source")
                    ? options.optString("chord_source", "mix") : curSettings.optString("chord_source", "mix");
            opts.put("chord_source", ("other".equals(source) || "bass".equals(source) || "vocals".equals(source)) ? source : "mix");
            synchronized (lock) {
                meta.put("status", "processing");
                meta.put("error", JSONObject.NULL);
                meta.put("warnings", new JSONArray());
            }
        } catch (Exception ignored) {}
        JSONObject job = createJob(songId, "process", opts);
        String jobId = job.optString("id");
        executor.submit(() -> runProcessJob(jobId));
        return jobSnapshot(job);
    }

    public JSONObject submitLyrics(String songId, String model, String language) {
        JSONObject meta = songs.get(songId);
        if (meta == null) throw new RuntimeException("Трек не найден");
        if (hasActiveJob(songId)) throw new RuntimeException("Этот трек уже обрабатывается");
        JSONObject curSettings = getSettings();
        JSONObject opts = new JSONObject();
        try {
            opts.put("whisper_model", model != null && !model.isEmpty() ? model : curSettings.optString("whisper_model", "base"));
            opts.put("language", language != null && !language.isEmpty() ? language : curSettings.optString("lyrics_language", "auto"));
        } catch (Exception ignored) {}
        JSONObject job = createJob(songId, "lyrics", opts);
        String jobId = job.optString("id");
        executor.submit(() -> runLyricsJob(jobId));
        return jobSnapshot(job);
    }

    // ------------------------------------------------------------------ library views
    private JSONObject summary(JSONObject meta) {
        JSONObject s = new JSONObject();
        try {
            s.put("id", meta.getString("id"));
            s.put("title", meta.optString("title", "Без названия"));
            s.put("artist", meta.optString("artist", "Неизвестный исполнитель"));
            s.put("album", meta.optString("album", ""));
            s.put("duration", meta.optDouble("duration", 0));
            s.put("status", meta.optString("status", "ready"));
            s.put("created_at", meta.optLong("created_at", 0));
            s.put("updated_at", meta.optLong("updated_at", 0));
            s.put("color", meta.optJSONArray("color") == null ? new JSONArray().put("#7c5cff").put("#22d3ee") : meta.optJSONArray("color"));
            s.put("source_ext", meta.optString("source_ext", ""));
            s.put("source_size", meta.optLong("source_size", 0));
            s.put("error", meta.has("error") ? meta.get("error") : JSONObject.NULL);
            s.put("warnings", meta.optJSONArray("warnings") == null ? new JSONArray() : meta.optJSONArray("warnings"));
            JSONArray stems = meta.optJSONArray("stems");
            s.put("stems", stems == null ? new JSONArray() : stems);
            s.put("has_analysis", meta.optJSONObject("analysis") != null);
            JSONObject lyrics = meta.optJSONObject("lyrics");
            s.put("has_lyrics", lyrics != null && lyrics.optJSONArray("lines") != null && lyrics.optJSONArray("lines").length() > 0);
            JSONObject an = meta.optJSONObject("analysis");
            s.put("bpm", an != null && an.has("bpm") && !an.isNull("bpm") ? an.get("bpm") : JSONObject.NULL);
            s.put("key", an != null ? an.optString("key", "") : "");
            s.put("job", activeJobFor(meta.getString("id")) == null ? JSONObject.NULL : activeJobFor(meta.getString("id")));
        } catch (Exception ignored) {}
        return s;
    }

    public JSONArray listSongs() {
        List<JSONObject> list;
        synchronized (lock) { list = new ArrayList<>(songs.values()); }
        list.sort((a, b) -> Long.compare(b.optLong("created_at", 0), a.optLong("created_at", 0)));
        JSONArray out = new JSONArray();
        for (JSONObject m : list) out.put(summary(m));
        return out;
    }

    public JSONObject getSongDetail(String id) {
        JSONObject meta;
        synchronized (lock) {
            JSONObject m = songs.get(id);
            if (m == null) return null;
            meta = copy(m);
        }
        try {
            JSONObject peaks = meta.optJSONObject("peaks");
            if (peaks != null) peaks.remove("original");
            JSONObject aj = activeJobFor(id);
            meta.put("job", aj == null ? JSONObject.NULL : aj);
        } catch (Exception ignored) {}
        return meta;
    }

    public JSONObject patchSong(String id, String title, String artist) {
        synchronized (lock) {
            JSONObject meta = songs.get(id);
            if (meta == null) throw new RuntimeException("Трек не найден");
            try {
                if (title != null && !title.trim().isEmpty()) meta.put("title", title.trim().substring(0, Math.min(160, title.trim().length())));
                if (artist != null && !artist.trim().isEmpty()) meta.put("artist", artist.trim().substring(0, Math.min(160, artist.trim().length())));
                meta.put("updated_at", now());
                persist(meta);
            } catch (Exception ignored) {}
        }
        return getSongDetail(id);
    }

    public void deleteSong(String id) {
        if (hasActiveJob(id)) throw new RuntimeException("Дождитесь окончания обработки трека");
        synchronized (lock) { songs.remove(id); }
        deleteRecursive(new File(songsDir, id));
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) for (File c : children) deleteRecursive(c);
        }
        f.delete();
    }

    private void persist(JSONObject meta) {
        try {
            writeJson(new File(new File(songsDir, meta.getString("id")), "meta.json"), meta);
        } catch (Exception ignored) {}
    }

    private void addWarning(String id, String warning) {
        synchronized (lock) {
            JSONObject meta = songs.get(id);
            if (meta == null) return;
            try {
                JSONArray w = meta.optJSONArray("warnings");
                if (w == null) { w = new JSONArray(); meta.put("warnings", w); }
                for (int i = 0; i < w.length(); i++) if (warning.equals(w.optString(i))) return;
                w.put(warning);
            } catch (Exception ignored) {}
        }
    }

    private File songDir(String id) { return new File(songsDir, id); }
    private File originalFile(String id) { return new File(songDir(id), "original.wav"); }
    private File stemsDir(String id) { return new File(songDir(id), "stems"); }
    private File stemFile(String id, String stem) { return new File(stemsDir(id), stem + ".wav"); }

    // ------------------------------------------------------------------ import
    public JSONObject importAudio(Uri uri) throws Exception {
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        File dir = songDir(id);
        dir.mkdirs();
        File wav = new File(dir, "original.wav");
        AudioDecoder.Imported imported;
        try {
            imported = AudioDecoder.decodeToWav(context, uri, wav);
        } catch (Exception e) {
            deleteRecursive(dir);
            throw e;
        }
        WavIO.Pcm16 pcm = WavIO.readPcm16(wav);
        double duration = pcm.frames / 44100.0;
        JSONArray originalPeaks = WavIO.computePeaks(pcm.samples, pcm.frames, pcm.channels, 1400);
        pcm.samples = null;
        JSONObject meta = new JSONObject();
        meta.put("id", id);
        meta.put("title", imported.title);
        meta.put("artist", imported.artist);
        meta.put("album", "");
        meta.put("duration", Math.round(duration * 1000.0) / 1000.0);
        meta.put("status", "processing");
        meta.put("created_at", now());
        meta.put("updated_at", now());
        String[] color = COLORS[(id.substring(0, 4).hashCode() & 0x7fffffff) % COLORS.length];
        meta.put("color", new JSONArray().put(color[0]).put(color[1]));
        meta.put("source_ext", imported.ext);
        meta.put("source_size", wav.length());
        meta.put("error", JSONObject.NULL);
        meta.put("warnings", new JSONArray());
        meta.put("stems", new JSONArray());
        meta.put("stem_stats", new JSONObject());
        JSONObject peaks = new JSONObject();
        peaks.put("original", originalPeaks);
        meta.put("peaks", peaks);
        meta.put("analysis", JSONObject.NULL);
        meta.put("lyrics", JSONObject.NULL);
        synchronized (lock) {
            songs.put(id, meta);
            persist(meta);
        }
        JSONObject job = submitProcess(id, null);
        JSONObject out = new JSONObject();
        out.put("song", getSongDetail(id));
        out.put("job", job);
        return out;
    }

    // ------------------------------------------------------------------ processing
    private static class StageProgress implements Progress {
        final String jobId;
        final double startPct, endPct;
        final String stageKey, stageLabel;
        final MobileEngine engine;
        StageProgress(MobileEngine e, String jobId, String stageKey, String stageLabel, double startPct, double endPct) {
            this.engine = e; this.jobId = jobId; this.stageKey = stageKey; this.stageLabel = stageLabel; this.startPct = startPct; this.endPct = endPct;
        }
        @Override
        public void onProgress(double fraction, String message) {
            double f = Math.max(0, Math.min(1, fraction));
            engine.updateJob(jobId, startPct + (endPct - startPct) * f, stageKey, stageLabel, message);
        }
    }

    private void separateStems(String jobId, String songId, String quality, double startPct, double endPct, String sepLabel) throws Exception {
        updateJob(jobId, startPct, "separation", sepLabel, "Проверка модели HTDemucs…");
        File model = demucsModel();
        double modelReady;
        if (!(model.exists() && model.length() >= DEMUCS_MIN_BYTES)) {
            final double dlStart = startPct;
            final double dlEnd = Math.min(endPct, startPct + 6.0);
            downloadFile(DEMUCS_URL, model, DEMUCS_MIN_BYTES, (fraction, message) ->
                    updateJob(jobId, dlStart + (dlEnd - dlStart) * fraction, "separation", sepLabel, message));
            modelReady = dlEnd;
        } else {
            modelReady = startPct;
        }
        final double sepFrom = modelReady;
        DemucsSeparator.separate(originalFile(songId), stemsDir(songId), model, quality, (fraction, message) -> {
            if (isCancelled(jobId)) throw new RuntimeException("cancelled");
            updateJob(jobId, sepFrom + (endPct - sepFrom) * fraction, "separation", sepLabel, message);
        });
    }

    private void analyzeTrack(String jobId, String songId, File wav, double duration, String source,
                              String startMessage, double startPct, double endPct) {
        try {
            updateJob(jobId, startPct, "analysis", "Анализ трека: темп, тональность, аккорды", startMessage);
            JSONObject analysis = Analysis.analyze(wav, duration, source);
            synchronized (lock) {
                JSONObject live = songs.get(songId);
                if (live != null) { live.put("analysis", analysis); persist(live); }
            }
        } catch (Exception e) {
            addWarning(songId, "Не удалось выполнить анализ аккордов и темпа: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
        updateJob(jobId, endPct, "analysis", "Анализ трека завершён",
                "mix".equals(source) ? "Аккорды и темп определены" : "Аккорды и темп определены по выбранной партии");
    }

    private void computeStemStats(String jobId, String songId, double pct, String sepLabel) throws Exception {
        updateJob(jobId, pct, "separation", sepLabel, "Сохранение стемов…");
        JSONObject stemPeaks = new JSONObject();
        JSONObject stemStats = new JSONObject();
        JSONArray stemList = new JSONArray();
        for (String stem : STEMS) {
            try {
                WavIO.Pcm16 sp = WavIO.readPcm16(stemFile(songId, stem));
                stemPeaks.put(stem, WavIO.computePeaks(sp.samples, sp.frames, sp.channels, 1400));
                double sumSq = 0; int peak = 0;
                for (int i = 0; i < sp.samples.length; i++) {
                    int v = sp.samples[i];
                    sumSq += (double) v * v;
                    if (Math.abs(v) > peak) peak = Math.abs(v);
                }
                double rms = sp.samples.length > 0 ? Math.sqrt(sumSq / sp.samples.length) / 32768.0 : 0;
                JSONObject st = new JSONObject();
                st.put("rms", Math.round(rms * 1e6) / 1e6);
                st.put("peak", Math.round((peak / 32768.0) * 1e5) / 1e5);
                st.put("duration", Math.round((sp.frames / 44100.0) * 1000) / 1000.0);
                stemStats.put(stem, st);
                stemList.put(stem);
                sp.samples = null;
            } catch (Exception e) {
                // Should not happen; still register the file if it exists.
                if (stemFile(songId, stem).exists()) { stemList.put(stem); stemStats.put(stem, new JSONObject()); stemPeaks.put(stem, new JSONArray()); }
            }
        }
        synchronized (lock) {
            JSONObject live = songs.get(songId);
            if (live != null) {
                live.put("stems", stemList);
                live.put("stem_stats", stemStats);
                JSONObject peaks = live.optJSONObject("peaks");
                if (peaks == null) { peaks = new JSONObject(); live.put("peaks", peaks); }
                java.util.Iterator<String> it = stemPeaks.keys();
                while (it.hasNext()) { String k = it.next(); peaks.put(k, stemPeaks.get(k)); }
                persist(live);
            }
        }
    }

    private void runProcessJob(String jobId) {
        JSONObject job = jobs.get(jobId);
        if (job == null) return;
        String songId = job.optString("song_id");
        JSONObject opts = copy(job.optJSONObject("options") == null ? new JSONObject() : job.optJSONObject("options"));
        boolean doLyrics = opts.optBoolean("lyrics", true);
        synchronized (job) {
            try {
                job.put("status", "running");
                job.put("started_at", now());
                job.put("stage_key", "starting");
                job.put("stage_label", "Подготовка");
            } catch (Exception ignored) {}
        }
        long startTime = System.currentTimeMillis();
        try {
            JSONObject meta;
            synchronized (lock) {
                meta = songs.get(songId);
                if (meta == null) throw new RuntimeException("Трек был удалён");
                meta.put("status", "processing");
                meta.put("error", JSONObject.NULL);
                meta.put("warnings", new JSONArray());
                meta.put("analysis", JSONObject.NULL);
                meta.put("lyrics", JSONObject.NULL);
                meta.put("stems", new JSONArray());
                meta.put("peaks", new JSONObject());
                persist(meta);
            }
            deleteRecursive(stemsDir(songId));
            double duration = meta.optDouble("duration", 0);
            String quality = opts.optString("separation_quality", "standard");
            if (!"pro".equals(quality)) quality = "standard";
            String chordSource = opts.optString("chord_source", "mix");
            if (!("other".equals(chordSource) || "bass".equals(chordSource) || "vocals".equals(chordSource))) chordSource = "mix";
            boolean sepFirst = !"mix".equals(chordSource);

            final double analysisStart = sepFirst ? 67.0 : 1.0;
            final double analysisEnd = sepFirst ? 90.0 : 24.0;
            final double sepStart = sepFirst ? 0.5 : 24.5;
            final double sepEnd = sepFirst ? 66.0 : 83.0;
            final double statsPct = sepEnd + 0.5;
            final double lyrStart = sepFirst ? 91.5 : 84.0;
            final String sepLabel = "Разделение на стемы: вокал, ударные, бас, другое";

            if (sepFirst) {
                // Chords/tempo depend on a stem: separate first, then analyse that stem.
                try {
                    separateStems(jobId, songId, quality, sepStart, sepEnd, sepLabel);
                } catch (Exception e) {
                    if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
                    String msg = "Не удалось разделить трек на стемы: " + (e.getMessage() == null ? e.toString() : e.getMessage());
                    synchronized (lock) {
                        JSONObject live = songs.get(songId);
                        if (live != null) {
                            try { live.put("status", "error"); live.put("error", msg); persist(live); } catch (Exception ignored) {}
                        }
                    }
                    finishJobError(jobId, msg);
                    return;
                }
                computeStemStats(jobId, songId, statsPct, sepLabel);
                if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
                updateJob(jobId, sepEnd, "separation", "Стемы готовы", "Вокал, ударные, бас и другое разделены");

                analyzeTrack(jobId, songId, stemFile(songId, chordSource), duration, chordSource,
                        "Определение темпа и долей по выбранной партии…", analysisStart, analysisEnd);
                if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
            } else {
                // 1. Analysis of the mix: tempo, key, chords.
                analyzeTrack(jobId, songId, originalFile(songId), duration, "mix",
                        "Определение темпа и долей…", analysisStart, analysisEnd);
                if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }

                // 2. Stem separation (HTDemucs ONNX).
                try {
                    separateStems(jobId, songId, quality, sepStart, sepEnd, sepLabel);
                } catch (Exception e) {
                    if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
                    String msg = "Не удалось разделить трек на стемы: " + (e.getMessage() == null ? e.toString() : e.getMessage());
                    synchronized (lock) {
                        JSONObject live = songs.get(songId);
                        if (live != null) {
                            try { live.put("status", "error"); live.put("error", msg); persist(live); } catch (Exception ignored) {}
                        }
                    }
                    finishJobError(jobId, msg);
                    return;
                }
                computeStemStats(jobId, songId, statsPct, sepLabel);
                if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
                updateJob(jobId, sepEnd, "separation", "Стемы готовы", "Вокал, ударные, бас и другое разделены");
            }

            // 3. Lyrics.
            if (doLyrics) {
                String lyrLabel = "Распознавание текста песни";
                try {
                    String wm = opts.optString("whisper_model", "base");
                    String lang = opts.optString("language", "auto");
                    JSONObject lyrics = transcribe(songId, wm, lang, (fraction, message) -> {
                        if (isCancelled(jobId)) throw new RuntimeException("cancelled");
                        updateJob(jobId, lyrStart + (99.0 - lyrStart) * fraction, "lyrics", lyrLabel, message);
                    });
                    synchronized (lock) {
                        JSONObject live = songs.get(songId);
                        if (live != null) { live.put("lyrics", lyrics); persist(live); }
                    }
                } catch (Exception e) {
                    if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
                    addWarning(songId, "Не удалось распознать текст: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
                }
            }
            synchronized (lock) {
                JSONObject live = songs.get(songId);
                if (live != null) {
                    live.put("status", "ready");
                    live.put("error", JSONObject.NULL);
                    live.put("updated_at", now());
                    persist(live);
                }
            }
            finishJobDone(jobId);
        } catch (Exception e) {
            synchronized (lock) {
                JSONObject live = songs.get(songId);
                if (live != null) {
                    try {
                        if ("processing".equals(live.optString("status"))) {
                            live.put("status", "error");
                            live.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                            persist(live);
                        }
                    } catch (Exception ignored) {}
                }
            }
            finishJobError(jobId, e.getMessage() == null ? e.toString() : e.getMessage());
        } finally {
            // Keep only recent jobs to bound memory.
            if (jobs.size() > 40) {
                List<String> done = new ArrayList<>();
                synchronized (jobs) {
                    for (JSONObject j : jobs.values()) {
                        if ("done".equals(j.optString("status")) || "error".equals(j.optString("status")) || "cancelled".equals(j.optString("status"))) done.add(j.optString("id"));
                    }
                }
                for (int i = 0; i < done.size() - 20; i++) jobs.remove(done.get(i));
            }
        }
    }

    private void runLyricsJob(String jobId) {
        JSONObject job = jobs.get(jobId);
        if (job == null) return;
        String songId = job.optString("song_id");
        JSONObject opts = copy(job.optJSONObject("options") == null ? new JSONObject() : job.optJSONObject("options"));
        synchronized (job) {
            try { job.put("status", "running"); job.put("started_at", now()); } catch (Exception ignored) {}
        }
        try {
            String wm = opts.optString("whisper_model", "base");
            String lang = opts.optString("language", "auto");
            JSONObject lyrics = transcribe(songId, wm, lang, (fraction, message) -> {
                if (isCancelled(jobId)) throw new RuntimeException("cancelled");
                updateJob(jobId, fraction * 100.0, "lyrics", "Распознавание текста песни", message);
            });
            synchronized (lock) {
                JSONObject live = songs.get(songId);
                if (live != null) {
                    live.put("lyrics", lyrics);
                    JSONArray oldWarnings = live.optJSONArray("warnings");
                    if (oldWarnings != null) {
                        JSONArray kept = new JSONArray();
                        for (int i = 0; i < oldWarnings.length(); i++) {
                            String w = oldWarnings.optString(i);
                            if (!w.toLowerCase().contains("текст") && !w.toLowerCase().contains("вокал")) kept.put(w);
                        }
                        live.put("warnings", kept);
                    }
                    persist(live);
                }
            }
            finishJobDone(jobId);
        } catch (Exception e) {
            if (isCancelled(jobId)) { finishCancelled(jobId, songId); return; }
            addWarning(songId, "Не удалось распознать текст: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
            finishJobError(jobId, "Не удалось распознать текст: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
    }

    private void finishJobDone(String jobId) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return;
        synchronized (j) {
            try {
                j.put("status", "done"); j.put("progress", 100.0); j.put("stage_key", "done"); j.put("stage_label", "Готово");
                j.put("message", JSONObject.NULL); j.put("finished_at", now()); j.put("updated_at", now());
            } catch (Exception ignored) {}
        }
    }

    private void finishJobError(String jobId, String error) {
        JSONObject j = jobs.get(jobId);
        if (j == null) return;
        synchronized (j) {
            try {
                j.put("status", "error"); j.put("error", error); j.put("stage_label", "Ошибка обработки");
                j.put("finished_at", now()); j.put("updated_at", now());
            } catch (Exception ignored) {}
        }
    }

    private void finishCancelled(String jobId, String songId) {
        synchronized (lock) {
            JSONObject live = songs.get(songId);
            if (live != null) {
                try {
                    live.put("status", "error");
                    live.put("error", "Обработка отменена. Запустите разбор заново.");
                    persist(live);
                } catch (Exception ignored) {}
            }
        }
        JSONObject j = jobs.get(jobId);
        if (j != null) synchronized (j) {
            try { j.put("status", "cancelled"); j.put("stage_label", "Отменено"); j.put("finished_at", now()); } catch (Exception ignored) {}
        }
    }

    // ------------------------------------------------------------------ model download
    private void downloadFile(String urlStr, File dest, long minBytes, Progress progress) throws Exception {
        if (dest.exists() && dest.length() >= minBytes) return;
        dest.getParentFile().mkdirs();
        File part = new File(dest.getParentFile(), dest.getName() + ".part");
        String current = urlStr;
        HttpURLConnection conn = null;
        for (int redirects = 0; redirects < 8; redirects++) {
            conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "For4chies-Android/" + BuildConfig.VERSION_NAME);
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new IOException("Редирект без адреса");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code != 200) throw new IOException("HTTP " + code + " при загрузке модели");
            break;
        }
        if (conn == null) throw new IOException("Не удалось открыть соединение");
        long total = conn.getContentLengthLong();
        long done = 0;
        int lastPct = -1;
        try (InputStream in = new BufferedInputStream(conn.getInputStream(), 1 << 16); FileOutputStream fos = new FileOutputStream(part)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                done += n;
                if (progress != null) {
                    if (total > 0) {
                        int pct = (int) (done * 100 / total);
                        if (pct != lastPct && (pct % 3 == 0 || pct >= 99)) {
                            lastPct = pct;
                            progress.onProgress(Math.min(1.0, done / (double) total), "Загрузка модели · " + (done / 1048576) + " / " + (total / 1048576) + " МБ");
                        }
                    } else if (done % (8 * 1048576) < 65536 && progress != null) {
                        progress.onProgress(0.5, "Загрузка модели · " + (done / 1048576) + " МБ");
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
        if (part.length() < minBytes) {
            part.delete();
            throw new IOException("Загруженный файл модели неполный");
        }
        if (dest.exists()) dest.delete();
        if (!part.renameTo(dest)) throw new IOException("Не удалось сохранить модель");
        if (progress != null) progress.onProgress(1.0, "Модель загружена");
    }

    // ------------------------------------------------------------------ lyrics
    private JSONObject transcribe(String songId, String model, String language, Progress progress) throws Exception {
        if (model == null || !(model.equals("base") || model.equals("small") || model.equals("medium"))) model = "base";
        File vocals = stemFile(songId, "vocals");
        File source = vocals.exists() ? vocals : originalFile(songId);
        if (!source.exists()) throw new RuntimeException("Аудиофайл трека не найден");

        if (progress != null) progress.onProgress(0.0, "Проверка вокальной дорожки…");
        WavIO.Pcm16 pcm = WavIO.readPcm16(source);
        double duration = pcm.frames / (double) pcm.sampleRate;
        if (vocals.exists()) {
            long sumSq = 0; int peak = 0;
            for (short s : pcm.samples) {
                sumSq += (long) s * s;
                if (Math.abs((int) s) > peak) peak = Math.abs((int) s);
            }
            double rms = Math.sqrt(sumSq / (double) Math.max(1, pcm.samples.length));
            if (peak < 295 || rms < 36) {
                pcm.samples = null;
                JSONObject lyr = new JSONObject();
                lyr.put("lines", new JSONArray());
                lyr.put("text", "");
                lyr.put("language", JSONObject.NULL);
                lyr.put("language_probability", 0.0);
                lyr.put("model", model);
                lyr.put("source", "vocals");
                lyr.put("duration", Math.round(duration * 1000.0) / 1000.0);
                lyr.put("generated_at", now());
                lyr.put("instrumental", true);
                lyr.put("message", "В треке не обнаружен вокал — распознавать нечего.");
                return lyr;
            }
        }

        final String modelName = model;
        File modelFile = whisperModel(modelName);
        if (!whisperInstalled(modelName)) {
            downloadFile(WHISPER_BASE_URL + whisperFile(modelName), modelFile, whisperMin(modelName), (fraction, message) -> {
                if (progress != null) progress.onProgress(0.02 + 0.28 * fraction, "Загрузка модели распознавания «" + modelName + "» · " + message.replace("Загрузка модели · ", ""));
            });
        }
        if (progress != null) progress.onProgress(0.32, "Подготовка вокала…");
        float[] mono16k = AudioDecoder.monoFloat(pcm.samples, pcm.frames, pcm.channels, pcm.sampleRate, 16000);
        pcm.samples = null;
        if (progress != null) progress.onProgress(0.38, "Распознавание вокала… (может занять несколько минут)");
        int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
        long t0 = System.currentTimeMillis();
        Whisper.Result res = Whisper.transcribe(modelFile, mono16k, language == null ? "auto" : language, threads);
        if (progress != null) progress.onProgress(0.97, "Формирование строк текста…");
        JSONArray lines = buildLines(res.segments, duration);
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < lines.length(); i++) {
            if (i > 0) text.append("\n");
            text.append(lines.getJSONObject(i).optString("text", ""));
        }
        JSONObject lyr = new JSONObject();
        lyr.put("lines", lines);
        lyr.put("text", text.toString());
        lyr.put("language", res.language == null || res.language.isEmpty() ? JSONObject.NULL : res.language);
        lyr.put("language_probability", res.language == null || res.language.isEmpty() ? 0.0 : 0.98);
        lyr.put("model", model);
        lyr.put("source", vocals.exists() ? "vocals" : "original");
        lyr.put("duration", Math.round(duration * 1000.0) / 1000.0);
        lyr.put("generated_at", now());
        lyr.put("elapsed_sec", Math.round((System.currentTimeMillis() - t0) / 100.0) / 10.0);
        lyr.put("instrumental", false);
        if (lines.length() == 0) {
            lyr.put("message", "Текст не распознан. Попробуйте выбрать модель побольше в настройках.");
        } else {
            lyr.put("message", JSONObject.NULL);
        }
        if (progress != null) progress.onProgress(1.0, "Текст готов");
        return lyr;
    }

    private static JSONArray buildLines(List<Whisper.Segment> segments, double duration) throws Exception {
        JSONArray lines = new JSONArray();
        final int maxWords = 8, maxChars = 48;
        for (Whisper.Segment seg : segments) {
            String text = seg.text == null ? "" : seg.text.trim();
            if (text.isEmpty()) continue;
            if (text.length() <= maxChars && text.split("\\s+").length <= maxWords) {
                addLine(lines, seg.start, seg.end, text, duration);
                continue;
            }
            String[] words = text.split("\\s+");
            List<String> current = new ArrayList<>();
            int curChars = 0;
            int curStartWord = 0;
            for (int i = 0; i < words.length; i++) {
                String w = words[i];
                int add = w.length() + (current.isEmpty() ? 0 : 1);
                if (!current.isEmpty() && (current.size() >= maxWords || curChars + add > maxChars)) {
                    double start = seg.start + (seg.end - seg.start) * (curStartWord / (double) words.length);
                    double end = seg.start + (seg.end - seg.start) * (i / (double) words.length);
                    addLine(lines, start, end, String.join(" ", current), duration);
                    current = new ArrayList<>();
                    curChars = 0;
                    curStartWord = i;
                }
                current.add(w);
                curChars += add;
            }
            if (!current.isEmpty()) {
                double start = seg.start + (seg.end - seg.start) * (curStartWord / (double) words.length);
                addLine(lines, start, seg.end, String.join(" ", current), duration);
            }
        }
        return lines;
    }

    private static void addLine(JSONArray lines, double start, double end, String text, double duration) throws Exception {
        if (text == null || text.trim().isEmpty()) return;
        start = Math.max(0, Math.min(start, duration));
        end = Math.max(start + 0.3, Math.min(end, Math.max(duration, start + 0.3)));
        if (lines.length() > 0) {
            JSONObject prev = lines.getJSONObject(lines.length() - 1);
            if (prev.optString("text").equalsIgnoreCase(text.trim()) && start - prev.optDouble("end") < 0.8) return;
            if (start < prev.optDouble("end") - 0.05) start = Math.max(prev.optDouble("end"), start);
        }
        JSONObject o = new JSONObject();
        o.put("start", Math.round(start * 100.0) / 100.0);
        o.put("end", Math.round(end * 100.0) / 100.0);
        o.put("text", text.trim());
        lines.put(o);
    }

    // ------------------------------------------------------------------ export
    private static String sanitize(String name) {
        String s = name == null ? "track" : name.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        if (s.isEmpty()) s = "track";
        return s.length() > 80 ? s.substring(0, 80) : s;
    }

    private File uniqueFile(String base, String ext) {
        File f = new File(exportsDir, base + ext);
        int i = 2;
        while (f.exists()) f = new File(exportsDir, base + " (" + i++ + ")" + ext);
        return f;
    }

    public JSONObject exportSong(String id, JSONObject payload) throws Exception {
        JSONObject meta;
        synchronized (lock) {
            JSONObject m = songs.get(id);
            if (m == null) throw new RuntimeException("Трек не найден");
            meta = copy(m);
        }
        if (meta.optJSONArray("stems") == null || meta.optJSONArray("stems").length() == 0) throw new RuntimeException("Стемы ещё не готовы");
        String format = payload.optString("format", "wav").toLowerCase();
        if (!format.equals("wav")) throw new RuntimeException("На Android доступен экспорт WAV (MP3/FLAC появятся в следующих версиях)");
        String mode = payload.optString("mode", "mix");
        JSONArray stemsReq = payload.optJSONArray("stems");
        List<String> selected = new ArrayList<>();
        Map<String, Float> gains = new HashMap<>();
        if (stemsReq != null) {
            for (int i = 0; i < stemsReq.length(); i++) {
                JSONObject s = stemsReq.getJSONObject(i);
                String sid = s.optString("id");
                boolean valid = false;
                for (String st : STEMS) if (st.equals(sid)) valid = true;
                if (!valid || !stemFile(id, sid).exists()) continue;
                selected.add(sid);
                gains.put(sid, (float) Math.max(0, Math.min(2, s.optDouble("volume", 1.0))));
            }
        }
        if (selected.isEmpty()) throw new RuntimeException("Не выбрано ни одной дорожки для экспорта");
        selected.sort(Comparator.comparingInt(s -> {
            for (int i = 0; i < STEMS.length; i++) if (STEMS[i].equals(s)) return i;
            return 99;
        }));
        String title = sanitize(meta.optString("title", "track"));
        JSONObject result = new JSONObject();
        if ("mix".equals(mode)) {
            File out = exportMix(id, selected, gains, title);
            result.put("path", out.getAbsolutePath());
            result.put("filename", out.getName());
            result.put("size", out.length());
            result.put("format", "wav");
            result.put("mode", "mix");
            result.put("stems", new JSONArray(selected));
        } else {
            File out = exportZip(id, selected, gains, title);
            result.put("path", out.getAbsolutePath());
            result.put("filename", out.getName());
            result.put("size", out.length());
            result.put("format", "wav");
            result.put("mode", "stems");
            result.put("stems", new JSONArray(selected));
        }
        return result;
    }

    private File exportMix(String id, List<String> selected, Map<String, Float> gains, String title) throws Exception {
        float[] acc = null;
        int frames = 0;
        for (String stem : selected) {
            WavIO.Pcm16 p = WavIO.readPcm16(stemFile(id, stem));
            if (acc == null) { acc = new float[p.frames * 2]; frames = p.frames; }
            float g = gains.get(stem);
            int n = Math.min(p.frames, frames);
            for (int i = 0; i < n * 2; i++) acc[i] += (p.samples[i] / 32768f) * g;
            p.samples = null;
        }
        if (acc == null) throw new RuntimeException("Нет дорожек для экспорта");
        File out = uniqueFile(title + " — микс", ".wav");
        try (FileOutputStream fos = new FileOutputStream(out); BufferedOutputStream bos = new BufferedOutputStream(fos, 1 << 16)) {
            WavIO.writeHeader(fos, (long) frames * 4L, 44100, 2);
            byte[] buf = new byte[32768 * 4];
            int frame = 0;
            while (frame < frames) {
                int n = Math.min(32768, frames - frame);
                for (int i = 0; i < n; i++) {
                    float l = acc[(frame + i) * 2], r = acc[(frame + i) * 2 + 1];
                    if (l > 1) l = 1; else if (l < -1) l = -1;
                    if (r > 1) r = 1; else if (r < -1) r = -1;
                    short ls = (short) Math.round(l * 32767f), rs = (short) Math.round(r * 32767f);
                    buf[i * 4] = (byte) (ls & 0xff); buf[i * 4 + 1] = (byte) ((ls >> 8) & 0xff);
                    buf[i * 4 + 2] = (byte) (rs & 0xff); buf[i * 4 + 3] = (byte) ((rs >> 8) & 0xff);
                }
                bos.write(buf, 0, n * 4);
                frame += n;
            }
        }
        return out;
    }

    private static final String[] STEM_LABELS_RU = {"Вокал", "Ударные", "Бас", "Другое"};

    private File exportZip(String id, List<String> selected, Map<String, Float> gains, String title) throws Exception {
        File out = uniqueFile(title + " — стемы (WAV)", ".zip");
        try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(out), 1 << 16))) {
            for (String stem : selected) {
                WavIO.Pcm16 p = WavIO.readPcm16(stemFile(id, stem));
                String label = stem;
                for (int i = 0; i < STEMS.length; i++) if (STEMS[i].equals(stem)) label = STEM_LABELS_RU[i];
                zos.putNextEntry(new ZipEntry(title + " — " + label + ".wav"));
                byte[] header = wavHeaderBytes((long) p.frames * 4L);
                zos.write(header);
                float g = gains.get(stem);
                byte[] buf = new byte[32768 * 4];
                int frame = 0;
                while (frame < p.frames) {
                    int n = Math.min(32768, p.frames - frame);
                    for (int i = 0; i < n; i++) {
                        float l = (p.samples[(frame + i) * 2] / 32768f) * g;
                        float r = (p.samples[(frame + i) * 2 + 1] / 32768f) * g;
                        if (l > 1) l = 1; else if (l < -1) l = -1;
                        if (r > 1) r = 1; else if (r < -1) r = -1;
                        short ls = (short) Math.round(l * 32767f), rs = (short) Math.round(r * 32767f);
                        buf[i * 4] = (byte) (ls & 0xff); buf[i * 4 + 1] = (byte) ((ls >> 8) & 0xff);
                        buf[i * 4 + 2] = (byte) (rs & 0xff); buf[i * 4 + 3] = (byte) ((rs >> 8) & 0xff);
                    }
                    zos.write(buf, 0, n * 4);
                    frame += n;
                }
                zos.closeEntry();
                p.samples = null;
            }
        }
        return out;
    }

    private static byte[] wavHeaderBytes(long dataBytes) {
        java.nio.ByteBuffer b = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes(StandardCharsets.US_ASCII));
        b.putInt((int) (36 + dataBytes));
        b.put("WAVE".getBytes(StandardCharsets.US_ASCII));
        b.put("fmt ".getBytes(StandardCharsets.US_ASCII));
        b.putInt(16); b.putShort((short) 1); b.putShort((short) 2);
        b.putInt(44100); b.putInt(44100 * 4); b.putShort((short) 4); b.putShort((short) 16);
        b.put("data".getBytes(StandardCharsets.US_ASCII));
        b.putInt((int) dataBytes);
        return b.array();
    }

    public JSONObject saveExportToDownloads(String sourcePath, String defaultName) throws Exception {
        File src = new File(sourcePath);
        String rootPath = exportsDir.getCanonicalPath();
        if (!src.getCanonicalPath().startsWith(rootPath + File.separator) || !src.exists()) {
            throw new RuntimeException("Файл экспорта не найден");
        }
        String name = sanitize(defaultName == null || defaultName.isEmpty() ? src.getName() : defaultName);
        String savedPath;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            String mime = name.toLowerCase().endsWith(".zip") ? "application/zip" : "audio/wav";
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/For4chies");
            Uri uri = context.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new RuntimeException("Не удалось создать файл в Загрузках");
            try (InputStream in = new FileInputStream(src); OutputStream out = context.getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new RuntimeException("Не удалось открыть файл в Загрузках");
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            savedPath = "Download/For4chies/" + name;
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "For4chies");
            dir.mkdirs();
            File dst = new File(dir, name);
            try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            savedPath = dst.getAbsolutePath();
        }
        JSONObject out = new JSONObject();
        out.put("saved", true);
        out.put("path", savedPath);
        return out;
    }
}
