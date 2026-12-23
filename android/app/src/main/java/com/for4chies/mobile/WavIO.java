package com.for4chies.mobile;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;

/** WAV PCM16 helpers and waveform peaks. */
public final class WavIO {
    private WavIO() {}

    public static class Pcm16 {
        public short[] samples; // interleaved L,R,L,R...
        public int sampleRate;
        public int channels;
        public int frames;

        public Pcm16(short[] samples, int sampleRate, int channels, int frames) {
            this.samples = samples;
            this.sampleRate = sampleRate;
            this.channels = channels;
            this.frames = frames;
        }
    }

    public static Pcm16 readPcm16(File file) throws IOException {
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            byte[] header = new byte[12];
            raf.readFully(header);
            if (header[0] != 'R' || header[1] != 'I' || header[2] != 'F' || header[3] != 'F') {
                throw new IOException("Not a RIFF/WAV file");
            }
            int channels = 2;
            int sampleRate = 44100;
            int bits = 16;
            long dataOffset = -1;
            long dataSize = 0;
            long length = raf.length();
            while (raf.getFilePointer() + 8 <= length) {
                byte[] ch = new byte[4];
                raf.readFully(ch);
                int size = Integer.reverseBytes(raf.readInt());
                String id = new String(ch, "US-ASCII");
                if ("fmt ".equals(id)) {
                    int audioFormat = Short.reverseBytes(raf.readShort()) & 0xffff;
                    channels = Short.reverseBytes(raf.readShort()) & 0xffff;
                    sampleRate = Integer.reverseBytes(raf.readInt());
                    raf.skipBytes(6);
                    bits = Short.reverseBytes(raf.readShort()) & 0xffff;
                    if (audioFormat != 1 || bits != 16) {
                        throw new IOException("Only PCM16 WAV is supported");
                    }
                    if (size > 16) raf.skipBytes(size - 16);
                } else if ("data".equals(id)) {
                    dataOffset = raf.getFilePointer();
                    dataSize = size;
                    break;
                } else {
                    raf.seek(raf.getFilePointer() + size + (size & 1));
                }
            }
            if (dataOffset < 0) throw new IOException("WAV data chunk not found");
            int bytes = (int) Math.min(dataSize, length - dataOffset);
            bytes = (bytes / (2 * channels)) * (2 * channels);
            byte[] raw = new byte[bytes];
            raf.seek(dataOffset);
            raf.readFully(raw);
            short[] samples = new short[bytes / 2];
            ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples);
            int frames = samples.length / channels;
            return new Pcm16(samples, sampleRate, channels, frames);
        }
    }

    public static void writeHeader(FileOutputStream out, long dataBytes, int sampleRate, int channels) throws IOException {
        ByteBuffer b = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes("US-ASCII"));
        b.putInt((int) (36 + dataBytes));
        b.put("WAVE".getBytes("US-ASCII"));
        b.put("fmt ".getBytes("US-ASCII"));
        b.putInt(16);
        b.putShort((short) 1);
        b.putShort((short) channels);
        b.putInt(sampleRate);
        b.putInt(sampleRate * channels * 2);
        b.putShort((short) (channels * 2));
        b.putShort((short) 16);
        b.put("data".getBytes("US-ASCII"));
        b.putInt((int) dataBytes);
        out.write(b.array());
    }

    public static void writePcm16(File file, short[] samples, int frames, int sampleRate) throws IOException {
        File parent = file.getParentFile();
        if (parent != null) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(file); BufferedOutputStream out = new BufferedOutputStream(fos, 1 << 16)) {
            int channels = 2;
            writeHeader(fos, (long) frames * channels * 2, sampleRate, channels);
            out.write(shortsToBytes(samples, 0, frames * channels));
        }
    }

    public static void writeInterleaved(File file, short[] samples, int sampleCount) throws IOException {
        File parent = file.getParentFile();
        if (parent != null) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(file); BufferedOutputStream out = new BufferedOutputStream(fos, 1 << 16)) {
            writeHeader(fos, (long) sampleCount * 2, 44100, 2);
            byte[] buf = new byte[Math.min(sampleCount, 1 << 16) * 2];
            int pos = 0;
            while (pos < sampleCount) {
                int n = Math.min(1 << 16, sampleCount - pos);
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

    private static byte[] shortsToBytes(short[] samples, int offset, int count) {
        byte[] out = new byte[count * 2];
        for (int i = 0; i < count; i++) {
            short s = samples[offset + i];
            out[i * 2] = (byte) (s & 0xff);
            out[i * 2 + 1] = (byte) ((s >> 8) & 0xff);
        }
        return out;
    }

    /** 1400 normalized waveform peak buckets for display. */
    public static org.json.JSONArray computePeaks(short[] samples, int frames, int channels, int buckets) throws org.json.JSONException {
        float[] mono = new float[frames];
        for (int i = 0; i < frames; i++) {
            int v = 0;
            for (int c = 0; c < channels; c++) {
                int s = samples[i * channels + c];
                v = Math.max(v, Math.abs(s));
            }
            mono[i] = v / 32768f;
        }
        float[] peaks = new float[buckets];
        float max = 0f;
        for (int b = 0; b < buckets; b++) {
            int a = (int) ((long) b * frames / buckets);
            int e = (int) ((long) (b + 1) * frames / buckets);
            if (e <= a) e = Math.min(frames, a + 1);
            float m = 0f;
            for (int i = a; i < e; i++) if (mono[i] > m) m = mono[i];
            peaks[b] = m;
            if (m > max) max = m;
        }
        org.json.JSONArray arr = new org.json.JSONArray();
        for (int b = 0; b < buckets; b++) {
            double v = max > 1e-6f ? Math.pow(Math.min(1.0, peaks[b] / max), 0.85) : 0.0;
            arr.put(Math.round(v * 1000.0) / 1000.0);
        }
        return arr;
    }
}
