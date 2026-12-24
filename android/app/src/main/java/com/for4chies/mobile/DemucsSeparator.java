package com.for4chies.mobile;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * On-device HTDemucs v4 stem separation using the demucs-onnx export
 * (StemSplitio/htdemucs-onnx, single file, input mix[1,2,343980] → stems[1,4,2,343980]).
 */
public final class DemucsSeparator {
    public static final int SAMPLE_RATE = 44100;
    public static final int N = 343980; // 7.8 seconds
    private static final String[] SOURCES = {"drums", "bass", "other", "vocals"};
    private static final String[] FILE_NAMES = {"drums", "bass", "other", "vocals"};

    private DemucsSeparator() {}

    private static void logPss(String stage) {
        try {
            long pssKb = android.os.Debug.getPss();
            android.util.Log.i("F4CDemucs", stage + " pss=" + (pssKb / 1024) + "MB");
        } catch (Throwable ignored) {}
    }

    public static void separate(File originalWav, File stemsDir, File modelFile, Progress progress) throws Exception {
        separate(originalWav, stemsDir, modelFile, "standard", progress);
    }

    /**
     * @param quality "standard" (25% overlap, stride N/4) or "pro" (50% overlap, stride N/2).
     *                Pro uses the same native memory as standard, but ~1.5x more chunks
     *                (and therefore ~1.5x the inference time); the two-shift averaging of
     *                the desktop engine is not used on Android to keep processing time sane.
     */
    public static void separate(File originalWav, File stemsDir, File modelFile, String quality, Progress progress) throws Exception {
        final boolean pro = "pro".equals(quality);
        final int overlap = pro ? N / 2 : N / 4;
        final int stride = N - overlap;
        WavIO.Pcm16 pcm = WavIO.readPcm16(originalWav);
        if (pcm.sampleRate != SAMPLE_RATE || pcm.channels != 2) {
            throw new IOException("Ожидался WAV 44.1 кГц stereo");
        }
        final int total = pcm.frames;
        if (total < 1024) throw new IOException("Слишком короткий трек");

        final int nChunks = Math.max(1, (total + stride - 1) / stride);
        float[] window = new float[N];
        for (int i = 0; i < N; i++) {
            if (i < overlap) window[i] = (float) i / overlap;
            else if (i >= N - overlap) window[i] = (float) (N - 1 - i) / overlap;
            else window[i] = 1f;
        }

        // Off-heap accumulators: 4 stems × 2 channels × total frames × 4 bytes.
        FloatBuffer[][] acc = new FloatBuffer[4][2];
        int chunkFloats = 4 * 2 * N;
        float[] outChunk = new float[chunkFloats];
        float[] mixChunk = new float[2 * N];
        float[] weight = new float[total];
        for (int s = 0; s < 4; s++) {
            for (int c = 0; c < 2; c++) {
                acc[s][c] = ByteBuffer.allocateDirect(total * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
            }
        }

        OrtEnvironment env = OrtEnvironment.getEnvironment();
        int threads = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors()));
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setIntraOpNumThreads(threads);
        opts.setInterOpNumThreads(1);
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        // HTDemucs ONNX contains huge constant-expression subgraphs. With ConstantFolding enabled,
        // ORT materializes them while creating the session: native heap grows past 4 GB on arm64
        // phones and Android's LMK kills the process on 8 GB devices. Disabling only ConstantFolding
        // keeps all other graph optimizations, finishes init at ~630 MB PSS and holds ~2.0-2.2 GB
        // during inference (measured on Galaxy S20 Ultra, 8 GB RAM).
        try {
            opts.addConfigEntry("optimization.disable_specified_optimizers", "ConstantFolding");
        } catch (Exception e) {
            android.util.Log.w("F4CDemucs", "could not disable ConstantFolding: " + e.getMessage());
        }
        android.util.Log.i("F4CDemucs", "threads=" + threads + " quality=" + (pro ? "pro" : "standard") + " overlap=" + overlap + " chunks=" + nChunks + " opt=ALL_OPT ConstantFolding=off");

        if (progress != null) progress.onProgress(0.0, "Загрузка модели HTDemucs в память…");
        logPss("before createSession");
        // Also keep the graph optimization itself from stacking on top of the audio buffers.
        System.gc();
        OrtSession session = env.createSession(modelFile.getAbsolutePath(), opts);
        logPss("session created");
        try {
            if (progress != null) progress.onProgress(0.02, "Модель HTDemucs готова");
            for (int chunkIdx = 0; chunkIdx < nChunks; chunkIdx++) {
                final int start = chunkIdx * stride;
                final int clen = Math.min(N, total - start);
                // Build channel-major [1, 2, N] input.
                final short[] pcmShorts = pcm.samples;
                for (int i = 0; i < N; i++) {
                    int idx = start + i;
                    if (idx < total) {
                        short l = pcmShorts[idx * 2];
                        short r = pcmShorts[idx * 2 + 1];
                        mixChunk[i] = l / 32768f;
                        mixChunk[N + i] = r / 32768f;
                    } else {
                        mixChunk[i] = 0f;
                        mixChunk[N + i] = 0f;
                    }
                }
                OnnxTensor input = OnnxTensor.createTensor(env, FloatBuffer.wrap(mixChunk), new long[]{1, 2, N});
                try (OrtSession.Result result = session.run(Collections.singletonMap("mix", input))) {
                    OnnxTensor output = (OnnxTensor) result.get(0);
                    FloatBuffer fb = output.getFloatBuffer();
                    fb.rewind();
                    fb.get(outChunk, 0, chunkFloats);
                } finally {
                    input.close();
                }
                for (int s = 0; s < 4; s++) {
                    for (int c = 0; c < 2; c++) {
                        FloatBuffer dst = acc[s][c];
                        int base = (s * 2 + c) * N;
                        for (int i = 0; i < clen; i++) {
                            float w = window[i];
                            if (w == 0f) continue;
                            int pos = start + i;
                            dst.put(pos, dst.get(pos) + outChunk[base + i] * w);
                        }
                    }
                }
                for (int i = 0; i < clen; i++) weight[start + i] += window[i];
                if (progress != null) {
                    progress.onProgress((chunkIdx + 1) / (double) nChunks, "Разделение на стемы… " + (chunkIdx + 1) + " / " + nChunks);
                }
                logPss("chunk " + (chunkIdx + 1) + "/" + nChunks + " done");
            }
        } finally {
            try { session.close(); } catch (Exception ignored) {}
            try { opts.close(); } catch (Exception ignored) {}
        }

        pcm.samples = null;
        stemsDir.mkdirs();
        writeStems(stemsDir, acc, weight, total);
        // Help GC release native buffers promptly.
        for (int s = 0; s < 4; s++) for (int c = 0; c < 2; c++) acc[s][c] = null;
        System.gc();
    }

    private static void writeStems(File stemsDir, FloatBuffer[][] acc, float[] weight, int total) throws IOException {
        BufferedOutputStream[] outs = new BufferedOutputStream[4];
        try {
            for (int s = 0; s < 4; s++) {
                File f = new File(stemsDir, FILE_NAMES[s] + ".wav");
                FileOutputStream fos = new FileOutputStream(f);
                WavIO.writeHeader(fos, (long) total * 4L, SAMPLE_RATE, 2);
                outs[s] = new BufferedOutputStream(fos, 1 << 16);
            }
            final int block = 32768;
            byte[][] bufs = new byte[4][block * 4];
            int frame = 0;
            while (frame < total) {
                int n = Math.min(block, total - frame);
                for (int s = 0; s < 4; s++) {
                    FloatBuffer l = acc[s][0];
                    FloatBuffer r = acc[s][1];
                    byte[] buf = bufs[s];
                    l.position(frame);
                    r.position(frame);
                    for (int i = 0; i < n; i++) {
                        float w = weight[frame + i];
                        float lv = w > 1e-6f ? l.get() / w : 0f;
                        float rv = w > 1e-6f ? r.get() / w : 0f;
                        if (lv > 1f) lv = 1f; else if (lv < -1f) lv = -1f;
                        if (rv > 1f) rv = 1f; else if (rv < -1f) rv = -1f;
                        short ls = (short) Math.round(lv * 32767f);
                        short rs = (short) Math.round(rv * 32767f);
                        buf[i * 4] = (byte) (ls & 0xff);
                        buf[i * 4 + 1] = (byte) ((ls >> 8) & 0xff);
                        buf[i * 4 + 2] = (byte) (rs & 0xff);
                        buf[i * 4 + 3] = (byte) ((rs >> 8) & 0xff);
                    }
                    outs[s].write(buf, 0, n * 4);
                }
                frame += n;
            }
        } finally {
            for (BufferedOutputStream o : outs) {
                if (o != null) try { o.close(); } catch (IOException ignored) {}
            }
        }
    }
}
