package com.for4chies.mobile;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.provider.OpenableColumns;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;
import java.util.regex.Pattern;

/** Decodes any Android-supported audio URI into a 44.1 kHz stereo PCM16 WAV. */
public final class AudioDecoder {
    private AudioDecoder() {}

    public static class Imported {
        public String title;
        public String artist;
        public String ext;
        public int frames;
    }

    private static class ShortList {
        short[] data;
        int size;
        ShortList(int cap) { data = new short[Math.max(4096, cap)]; }
        void add(short v) {
            if (size == data.length) {
                int n = data.length + (data.length >> 1) + 1024;
                short[] nd = new short[n];
                System.arraycopy(data, 0, nd, 0, size);
                data = nd;
            }
            data[size++] = v;
        }
        void addAll(ShortBuffer sb) {
            int n = sb.remaining();
            if (size + n > data.length) {
                int cap = Math.max(size + n, data.length + (data.length >> 1) + 1024);
                short[] nd = new short[cap];
                System.arraycopy(data, 0, nd, 0, size);
                data = nd;
            }
            sb.get(data, size, n);
            size += n;
        }
    }

    public static String queryDisplayName(Context ctx, Uri uri) {
        String name = null;
        try (android.database.Cursor c = ctx.getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {}
        if (name == null) name = uri.getLastPathSegment();
        if (name == null) name = "track.audio";
        return name;
    }

    public static Imported decodeToWav(Context ctx, Uri uri, File outWav) throws Exception {
        String displayName = queryDisplayName(ctx, uri);
        String ext = "";
        int dot = displayName.lastIndexOf('.');
        if (dot >= 0) ext = displayName.substring(dot + 1).toLowerCase();

        String title = null;
        String artist = null;
        long durationMs = 0;
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(ctx, uri);
            title = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
            artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
            String d = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (d != null) durationMs = Long.parseLong(d);
        } catch (Exception ignored) {
        } finally {
            try { mmr.release(); } catch (Exception ignored) {}
        }
        if (durationMs > 15 * 60 * 1000L) {
            throw new IOException("Трек слишком длинный для обработки на телефоне (максимум 15 минут)");
        }

        MediaExtractor extractor = new MediaExtractor();
        MediaCodec decoder = null;
        ShortList pcm = new ShortList(1024 * 64);
        int srcRate = 44100;
        int srcChannels = 2;
        try {
            extractor.setDataSource(ctx, uri, null);
            int trackIndex = -1;
            MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    trackIndex = i;
                    format = f;
                    break;
                }
            }
            if (trackIndex < 0 || format == null) throw new IOException("В файле не найден аудиопоток");
            extractor.selectTrack(trackIndex);
            srcRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE, 44100);
            srcChannels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT, 2);
            long durUs = format.getLong(MediaFormat.KEY_DURATION, durationMs * 1000L);
            int estimatedShorts = (int) Math.min(300L * 1024 * 1024 / 2L,
                    Math.max(44100L * 2L, durUs * srcRate / 1000000L * Math.max(1, srcChannels)) + 8192L);
            pcm = new ShortList(estimatedShorts);

            String mime = format.getString(MediaFormat.KEY_MIME);
            decoder = MediaCodec.createDecoderByType(mime);
            decoder.configure(format, null, null, 0);
            decoder.start();

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inputDone = false;
            boolean outputDone = false;
            int pcmEncoding = 2; // PCM_16BIT
            while (!outputDone) {
                if (!inputDone) {
                    int inIdx = decoder.dequeueInputBuffer(10000);
                    if (inIdx >= 0) {
                        ByteBuffer ib = decoder.getInputBuffer(inIdx);
                        int sampleSize = ib == null ? -1 : extractor.readSampleData(ib, 0);
                        if (sampleSize < 0) {
                            decoder.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            decoder.queueInputBuffer(inIdx, 0, sampleSize, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }
                int outIdx = decoder.dequeueOutputBuffer(info, 10000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = decoder.getOutputFormat();
                    srcRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE, srcRate);
                    srcChannels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT, srcChannels);
                    pcmEncoding = of.getInteger(MediaFormat.KEY_PCM_ENCODING, 2);
                } else if (outIdx >= 0) {
                    ByteBuffer ob = decoder.getOutputBuffer(outIdx);
                    if (ob != null && info.size > 0) {
                        ob.position(info.offset);
                        ob.limit(info.offset + info.size);
                        if (pcmEncoding == 4) { // ENCODING_PCM_FLOAT
                            FloatBuffer fb = ob.order(ByteOrder.nativeOrder()).asFloatBuffer();
                            while (fb.hasRemaining()) {
                                float v = fb.get();
                                if (v > 1f) v = 1f;
                                if (v < -1f) v = -1f;
                                pcm.add((short) Math.round(v * 32767f));
                            }
                        } else {
                            ShortBuffer sb = ob.order(ByteOrder.nativeOrder()).asShortBuffer();
                            pcm.addAll(sb);
                        }
                    }
                    decoder.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;
                }
            }
        } finally {
            if (decoder != null) {
                try { decoder.stop(); } catch (Exception ignored) {}
                try { decoder.release(); } catch (Exception ignored) {}
            }
            try { extractor.release(); } catch (Exception ignored) {}
        }

        if (srcChannels <= 0) srcChannels = 2;
        int srcFrames = pcm.size / srcChannels;
        if (srcFrames < 8000) throw new IOException("Слишком короткий или пустой аудиофайл");
        if (srcFrames > (int) (12L * 60L * 48000L)) {
            throw new IOException("Трек слишком длинный для обработки на телефоне (максимум 12 минут)");
        }

        short[] out;
        int outFrames;
        if (srcRate == 44100 && srcChannels == 2) {
            outFrames = srcFrames;
            out = new short[outFrames * 2];
            System.arraycopy(pcm.data, 0, out, 0, outFrames * 2);
        } else {
            out = resampleToStereo(pcm.data, srcFrames, srcChannels, srcRate, 44100);
            outFrames = out.length / 2;
        }
        pcm.data = null;

        writeWav(outWav, out, outFrames);
        Imported result = new Imported();
        result.ext = ext;
        result.frames = outFrames;
        String clean = cleanName(displayName);
        if (artist == null || artist.trim().isEmpty()) {
            if (clean.contains(" - ")) {
                String[] parts = clean.split(" - ", 2);
                artist = parts[0].trim();
                if (title == null || title.trim().isEmpty()) title = parts[1].trim();
            }
        }
        if (title == null || title.trim().isEmpty()) title = clean;
        else title = cleanName(title.trim());
        if (artist == null || artist.trim().isEmpty()) artist = "Неизвестный исполнитель";
        result.title = title.trim();
        result.artist = artist.trim();
        return result;
    }

    private static void writeWav(File outWav, short[] samples, int frames) throws IOException {
        File parent = outWav.getParentFile();
        if (parent != null) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(outWav); BufferedOutputStream out = new BufferedOutputStream(fos, 1 << 16)) {
            WavIO.writeHeader(fos, (long) frames * 4L, 44100, 2);
            byte[] buf = new byte[1 << 16];
            int shortsPerChunk = buf.length / 2;
            int pos = 0;
            int total = frames * 2;
            while (pos < total) {
                int n = Math.min(shortsPerChunk, total - pos);
                for (int i = 0; i < n; i++) {
                    short s = samples[pos + i];
                    buf[i * 2] = (byte) (s & 0xff);
                    buf[i * 2 + 1] = (byte) ((s >> 8) & 0xff);
                }
                out.write(buf, 0, n * 2);
                pos += n;
            }
        }
    }

    private static final Pattern TRACK_PREFIX = Pattern.compile("^\\s*\\d{1,3}\\s*[-._)]\\s*");
    private static final Pattern TRACK_PREFIX_DOT = Pattern.compile("^\\s*\\d{1,3}\\.\\s*");

    static String cleanName(String filename) {
        String base = filename;
        int dot = base.lastIndexOf('.');
        if (dot > 0) base = base.substring(0, dot);
        base = TRACK_PREFIX.matcher(base).replaceFirst("");
        base = TRACK_PREFIX_DOT.matcher(base).replaceFirst("");
        base = base.replace('_', ' ').trim();
        base = base.replaceAll("\\s+", " ");
        return base.isEmpty() ? "Без названия" : base;
    }

    /**
     * Resample arbitrary channel count / sample rate to 44.1 kHz stereo PCM16 using
     * Catmull-Rom cubic interpolation (good enough for music while staying fast).
     */
    public static short[] resampleToStereo(short[] src, int srcFrames, int srcCh, int srcRate, int dstRate) {
        int dstFrames = (int) Math.round(srcFrames * (double) dstRate / srcRate);
        short[] out = new short[dstFrames * 2];
        if (srcRate == dstRate && srcCh == 1) {
            for (int i = 0; i < Math.min(srcFrames, dstFrames); i++) {
                short v = src[i];
                out[i * 2] = v;
                out[i * 2 + 1] = v;
            }
            return out;
        }
        // Build temporary stereo float arrays (memory is released immediately after).
        float[] left = new float[srcFrames];
        float[] right = new float[srcFrames];
        for (int i = 0; i < srcFrames; i++) {
            int base = i * srcCh;
            if (srcCh == 1) {
                left[i] = right[i] = src[base] / 32768f;
            } else {
                float l = src[base] / 32768f;
                float r = src[base + 1] / 32768f;
                if (srcCh > 2) {
                    float c = 0f;
                    for (int ch = 2; ch < srcCh; ch++) c += src[base + ch] / 32768f;
                    c *= 0.35f;
                    l += c;
                    r += c;
                }
                left[i] = l;
                right[i] = r;
            }
        }
        double step = (double) srcRate / dstRate;
        for (int i = 0; i < dstFrames; i++) {
            double pos = i * step;
            int i1 = (int) pos;
            double f = pos - i1;
            float l = cubic(left, i1, f);
            float r = cubic(right, i1, f);
            out[i * 2] = toShort(l);
            out[i * 2 + 1] = toShort(r);
        }
        return out;
    }

    private static float cubic(float[] a, int i1, double f) {
        int n = a.length;
        float y0 = a[Math.max(0, Math.min(n - 1, i1 - 1))];
        float y1 = a[Math.max(0, Math.min(n - 1, i1))];
        float y2 = a[Math.max(0, Math.min(n - 1, i1 + 1))];
        float y3 = a[Math.max(0, Math.min(n - 1, i1 + 2))];
        double a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
        double a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
        double a2 = -0.5 * y0 + 0.5 * y2;
        double a3 = y1;
        return (float) (((a0 * f + a1) * f + a2) * f + a3);
    }

    private static short toShort(float v) {
        if (v > 1f) v = 1f;
        if (v < -1f) v = -1f;
        return (short) Math.round(v * 32767f);
    }

    /** Mono float PCM at the requested sample rate (keeps all channels averaged). */
    public static float[] monoFloat(short[] samples, int frames, int channels, int srcRate, int dstRate) {
        int dstFrames = (int) Math.round(frames * (double) dstRate / srcRate);
        float[] mono = new float[frames];
        for (int i = 0; i < frames; i++) {
            float sum = 0f;
            for (int c = 0; c < channels; c++) sum += samples[i * channels + c] / 32768f;
            mono[i] = sum / channels;
        }
        if (srcRate == dstRate) return mono;
        float[] out = new float[dstFrames];
        double step = (double) srcRate / dstRate;
        for (int i = 0; i < dstFrames; i++) {
            double pos = i * step;
            int i1 = (int) pos;
            out[i] = cubic(mono, i1, pos - i1);
        }
        return out;
    }
}
