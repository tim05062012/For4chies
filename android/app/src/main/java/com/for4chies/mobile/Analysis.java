package com.for4chies.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * On-device music analysis: tempo/beats, key and chord progression.
 * Uses a chroma-based Viterbi chord decoder (24 major/minor chords) and an
 * autocorrelation beat tracker. Lightweight replacement for Beat This! and
 * lv-chordia on phones (accurate for typical pop/rock harmony, much faster).
 */
public final class Analysis {
    private Analysis() {}

    private static final int SR = 22050;
    private static final int NFFT = 4096;
    private static final int HOP = 2048;
    private static final double FPS = (double) SR / HOP;
    private static final String[] PC_NAMES = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    private static final String[] KEY_RU = {
            "До", "До-диез", "Ре", "Ре-диез", "Ми", "Фа", "Фа-диез", "Соль", "Соль-диез", "Ля", "Ля-диез", "Си"
    };
    private static final double[] MAJOR = {6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88};
    private static final double[] MINOR = {6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17};

    private static final class Fft {
        final int n;
        final int[] rev;
        final float[] cos;
        final float[] sin;

        Fft(int n) {
            this.n = n;
            rev = new int[n];
            int bits = Integer.numberOfTrailingZeros(n);
            for (int i = 0; i < n; i++) rev[i] = Integer.reverse(i) >>> (32 - bits);
            cos = new float[n / 2];
            sin = new float[n / 2];
            for (int i = 0; i < n / 2; i++) {
                double a = -2.0 * Math.PI * i / n;
                cos[i] = (float) Math.cos(a);
                sin[i] = (float) Math.sin(a);
            }
        }

        void transform(float[] re, float[] im) {
            for (int i = 0; i < n; i++) {
                int j = rev[i];
                if (j > i) {
                    float t = re[i]; re[i] = re[j]; re[j] = t;
                    t = im[i]; im[i] = im[j]; im[j] = t;
                }
            }
            for (int size = 2; size <= n; size <<= 1) {
                int half = size >> 1;
                int step = n / size;
                for (int i = 0; i < n; i += size) {
                    int k = 0;
                    for (int j = i; j < i + half; j++) {
                        float c = cos[k], s = sin[k];
                        int j2 = j + half;
                        float tr = re[j2] * c - im[j2] * s;
                        float ti = re[j2] * s + im[j2] * c;
                        float ur = re[j], ui = im[j];
                        re[j] = ur + tr; im[j] = ui + ti;
                        re[j2] = ur - tr; im[j2] = ui - ti;
                        k += step;
                    }
                }
            }
        }
    }

    private static float cosine(float[] a, float[] b) {
        float dot = 0, na = 0, nb = 0;
        for (int i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            na += a[i] * a[i];
            nb += b[i] * b[i];
        }
        if (na < 1e-9f || nb < 1e-9f) return 0f;
        return dot / (float) Math.sqrt(na * nb);
    }

    public static JSONObject analyze(File originalWav, double duration) throws Exception {
        return analyze(originalWav, duration, "mix");
    }

    public static JSONObject analyze(File originalWav, double duration, String chordSource) throws Exception {
        String source = chordSource == null ? "mix" : chordSource;
        WavIO.Pcm16 pcm = WavIO.readPcm16(originalWav);
        float[] mono = AudioDecoder.monoFloat(pcm.samples, pcm.frames, pcm.channels, pcm.sampleRate, SR);
        pcm.samples = null;
        if (mono.length < NFFT) {
            float[] padded = new float[NFFT];
            System.arraycopy(mono, 0, padded, 0, mono.length);
            mono = padded;
        }
        final int nFrames = Math.max(1, 1 + (mono.length - NFFT) / HOP);
        final Fft fft = new Fft(NFFT);
        final float[] hann = new float[NFFT];
        for (int i = 0; i < NFFT; i++) hann[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (NFFT - 1)));

        final int maxBin = NFFT / 2;
        final int[] binPc = new int[maxBin + 1];
        final float[] binWeight = new float[maxBin + 1];
        final boolean[] isBass = new boolean[maxBin + 1];
        for (int k = 1; k <= maxBin; k++) {
            binPc[k] = -1;
            double f = (double) k * SR / NFFT;
            if (f >= 68 && f <= 2600) {
                double midi = 69 + 12 * Math.log(f / 440.0) / Math.log(2);
                int pc = ((int) Math.round(midi)) % 12;
                if (pc < 0) pc += 12;
                binPc[k] = pc;
                // Slight tilt toward mid frequencies; low-mid dominates harmony.
                binWeight[k] = (float) (1.0 / (1.0 + Math.pow(f / 1200.0, 1.3)));
                isBass[k] = f >= 45 && f <= 230;
            }
        }

        float[][] chroma = new float[nFrames][12];
        float[][] bassChroma = new float[nFrames][12];
        float[] flux = new float[nFrames];
        float[] rms = new float[nFrames];
        float[] prevMag = new float[maxBin + 1];
        float[] re = new float[NFFT];
        float[] im = new float[NFFT];
        float[] mag = new float[maxBin + 1];

        for (int t = 0; t < nFrames; t++) {
            int off = t * HOP;
            double energy = 0;
            for (int i = 0; i < NFFT; i++) {
                float s = off + i < mono.length ? mono[off + i] : 0f;
                re[i] = s * hann[i];
                im[i] = 0f;
                energy += re[i] * re[i];
            }
            rms[t] = (float) Math.sqrt(energy / NFFT);
            fft.transform(re, im);
            float fl = 0f;
            float[] chromaT = chroma[t];
            float[] bassT = bassChroma[t];
            for (int k = 1; k <= maxBin; k++) {
                float m = (float) Math.sqrt(re[k] * re[k] + im[k] * im[k]);
                mag[k] = m;
                // Spectral flux (log-compressed to reduce loudness sensitivity).
                float lm = (float) Math.log1p(m * 20f);
                float pm = (float) Math.log1p(prevMag[k] * 20f);
                float d = lm - pm;
                if (d > 0) fl += d;
                int pc = binPc[k];
                if (pc >= 0) {
                    float v = (float) Math.pow(m, 0.72) * binWeight[k];
                    chromaT[pc] += v;
                    if (isBass[k]) bassT[pc] += v;
                }
            }
            flux[t] = fl;
            float[] tmp = mag; mag = prevMag; prevMag = tmp;
            normalizeL2(chromaT);
            normalizeL2(bassT);
        }
        mono = null;

        // Smooth chroma over a small time window (median-like moving average).
        float[][] smooth = new float[nFrames][12];
        for (int t = 0; t < nFrames; t++) {
            float[] acc = new float[12];
            int count = 0;
            for (int d = -2; d <= 2; d++) {
                int tt = t + d;
                if (tt < 0 || tt >= nFrames) continue;
                for (int p = 0; p < 12; p++) acc[p] += chroma[t][p];
                count++;
            }
            for (int p = 0; p < 12; p++) acc[p] /= count;
            normalizeL2(acc);
            smooth[t] = acc;
        }

        // ------------------------------------------------------------ tempo
        double bpmExact = estimateBpm(flux);
        int bpm = (int) Math.round(bpmExact);
        double fpsRefined = FPS * 8.0;
        double[] env4 = upsample(flux, 8);
        double[] beatsSec = buildBeats(env4, fpsRefined, bpmExact, duration);
        double[] downbeatsSec = new double[(beatsSec.length + 3) / 4];
        for (int i = 0; i < downbeatsSec.length; i++) downbeatsSec[i] = beatsSec[i * 4];

        // ------------------------------------------------------------ key
        float[] mean = new float[12];
        for (int t = 0; t < nFrames; t++) for (int p = 0; p < 12; p++) mean[p] += smooth[t][p];
        normalizeL2(mean);
        int bestRoot = 0;
        boolean bestMinor = false;
        double bestScore = -2, secondScore = -2;
        for (int root = 0; root < 12; root++) {
            for (int mode = 0; mode < 2; mode++) {
                double[] profile = mode == 0 ? MAJOR : MINOR;
                double[] rotated = new double[12];
                for (int i = 0; i < 12; i++) rotated[(i + root) % 12] = profile[i];
                double c = pearson(mean, rotated);
                if (c > bestScore) { secondScore = bestScore; bestScore = c; bestRoot = root; bestMinor = mode == 1; }
                else if (c > secondScore) secondScore = c;
            }
        }
        double conf = Math.max(0, Math.min(1, 0.5 * Math.max(bestScore, 0) + 0.5 * Math.max(bestScore - secondScore, 0) * 2.5));
        String key = PC_NAMES[bestRoot] + (bestMinor ? "m" : "");
        String keyNameRu = KEY_RU[bestRoot] + (bestMinor ? " минор" : " мажор");

        // ------------------------------------------------------------ chords (Viterbi)
        List<ChordSeg> chords = decodeChords(smooth, bassChroma, rms, duration);

        // ------------------------------------------------------------ JSON
        JSONObject analysis = new JSONObject();
        analysis.put("bpm", bpm > 0 ? bpm : JSONObject.NULL);
        analysis.put("bpm_exact", bpmExact > 0 ? Math.round(bpmExact * 100.0) / 100.0 : JSONObject.NULL);
        analysis.put("time_signature", 4);
        analysis.put("key", key);
        analysis.put("key_root", PC_NAMES[bestRoot]);
        analysis.put("key_mode", bestMinor ? "minor" : "major");
        analysis.put("key_name_ru", keyNameRu);
        analysis.put("key_confidence", Math.round(conf * 1000.0) / 1000.0);
        JSONArray beats = new JSONArray();
        for (double b : beatsSec) beats.put(Math.round(b * 1000.0) / 1000.0);
        JSONArray downbeats = new JSONArray();
        for (double b : downbeatsSec) downbeats.put(Math.round(b * 1000.0) / 1000.0);
        analysis.put("beats", beats);
        analysis.put("downbeats", downbeats);
        JSONArray arr = new JSONArray();
        for (ChordSeg c : chords) {
            JSONObject o = new JSONObject();
            o.put("start", Math.round(c.start * 1000.0) / 1000.0);
            o.put("end", Math.round(c.end * 1000.0) / 1000.0);
            o.put("chord", c.label);
            arr.put(o);
        }
        analysis.put("chords", arr);
        analysis.put("chord_count", chords.size());
        analysis.put("chord_model", "For4chies Mobile DSP · chroma + Viterbi");
        analysis.put("chord_fallback", false);
        analysis.put("chord_source", source);
        analysis.put("analyzed_at", System.currentTimeMillis() / 1000.0);
        return analysis;
    }

    private static void normalizeL2(float[] v) {
        float n = 0;
        for (float x : v) n += x * x;
        n = (float) Math.sqrt(n);
        if (n > 1e-9f) for (int i = 0; i < v.length; i++) v[i] /= n;
    }

    private static double pearson(float[] a, double[] b) {
        double ma = 0, mb = 0;
        for (int i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
        ma /= 12; mb /= 12;
        double num = 0, da = 0, db = 0;
        for (int i = 0; i < 12; i++) {
            double x = a[i] - ma, y = b[i] - mb;
            num += x * y; da += x * x; db += y * y;
        }
        if (da < 1e-12 || db < 1e-12) return 0;
        return num / Math.sqrt(da * db);
    }

    private static double[] upsample(float[] in, int factor) {
        double[] out = new double[(in.length - 1) * factor + 1];
        for (int i = 0; i < in.length - 1; i++) {
            for (int k = 0; k < factor; k++) {
                double f = k / (double) factor;
                out[i * factor + k] = in[i] * (1 - f) + in[i + 1] * f;
            }
        }
        out[out.length - 1] = in[in.length - 1];
        return out;
    }

    private static double estimateBpm(float[] flux) {
        final int factor = 8;
        double[] env = upsample(flux, factor);
        final double fps = FPS * factor;
        // Remove local mean (moving average ~1s).
        int w = Math.max(1, (int) Math.round(fps));
        double[] mean = new double[env.length];
        double[] prefix = new double[env.length + 1];
        for (int i = 0; i < env.length; i++) prefix[i + 1] = prefix[i] + env[i];
        double[] e = new double[env.length];
        for (int i = 0; i < env.length; i++) {
            int a = Math.max(0, i - w), b = Math.min(env.length - 1, i + w);
            mean[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1);
            e[i] = Math.max(0, env[i] - mean[i]);
        }
        final int minLag = (int) Math.floor(fps * 60.0 / 200.0);
        final int maxLag = (int) Math.ceil(fps * 60.0 / 55.0);
        double[] acf = new double[maxLag * 3 + 2];
        for (int lag = minLag - 2; lag <= maxLag * 2 && lag < e.length; lag++) {
            if (lag < 1) continue;
            double s = 0;
            int n = e.length - lag;
            for (int i = 0; i < n; i++) s += e[i] * e[i + lag];
            acf[lag] = s / Math.max(1, n);
        }
        double bestScore = -1;
        int bestLag = minLag;
        double[] comb = new double[maxLag + 2];
        for (int lag = minLag; lag <= maxLag && lag < acf.length; lag++) {
            if (lag * 3 >= acf.length) break;
            // Harmonic comb: a true beat period has energy at lag and its multiples.
            double score = acf[lag] + 0.55 * acf[lag * 2] + 0.30 * acf[lag * 3];
            // Mild prior toward 70–150 BPM to resolve octave ambiguity.
            double bpm = 60.0 * fps / lag;
            double prior = 1.0 + 0.12 * Math.exp(-Math.pow(Math.log(bpm / 110.0) / 0.45, 2));
            score *= prior;
            comb[lag] = score;
            if (score > bestScore) { bestScore = score; bestLag = lag; }
        }
        // Parabolic refinement on the comb score around the best integer lag.
        double refinedLag = bestLag;
        if (bestLag > minLag && bestLag + 1 < comb.length) {
            double y0 = comb[bestLag - 1], y1 = comb[bestLag], y2 = comb[bestLag + 1];
            double denom = (y0 - 2 * y1 + y2);
            if (Math.abs(denom) > 1e-9) refinedLag += 0.5 * (y0 - y2) / denom;
        }
        double bpm = 60.0 * fps / refinedLag;
        // Fold half-time estimates into a practical practice tempo.
        if (bpm < 68) bpm *= 2;
        if (bpm > 215) bpm /= 2;
        return bpm;
    }

    private static double[] buildBeats(double[] env4, double fps4, double bpm, double duration) {
        if (!(bpm > 30)) bpm = 120;
        double period = 60.0 * fps4 / bpm;
        if (period < 2) period = 2;
        double bestPhase = 0, bestScore = -1;
        int steps = (int) Math.ceil(period);
        for (int ph = 0; ph < steps; ph++) {
            double s = 0;
            for (double pos = ph; pos < env4.length; pos += period) {
                int i = (int) Math.round(pos);
                if (i >= 0 && i < env4.length) s += env4[i];
            }
            if (s > bestScore) { bestScore = s; bestPhase = ph; }
        }
        double periodSec = 60.0 / bpm;
        double start = bestPhase / fps4;
        while (start - periodSec >= 0) start -= periodSec;
        List<Double> times = new ArrayList<>();
        for (double t = start; t <= duration + 0.01; t += periodSec) {
            if (t >= 0) times.add(Math.min(duration, t));
        }
        double[] out = new double[times.size()];
        for (int i = 0; i < out.length; i++) out[i] = times.get(i);
        return out;
    }

    private static class ChordSeg {
        double start, end;
        String label;
        ChordSeg(double s, double e, String l) { start = s; end = e; label = l; }
    }

    private static List<ChordSeg> decodeChords(float[][] chroma, float[][] bassChroma, float[] rms, double duration) {
        final int n = chroma.length;
        final int S = 25; // 0 = N, 1..12 major, 13..24 minor
        float[][] templates = new float[24][12];
        for (int root = 0; root < 12; root++) {
            for (int mode = 0; mode < 2; mode++) {
                float[] t = templates[root + mode * 12];
                int third = mode == 0 ? 4 : 3;
                t[root] = 1.0f;
                t[(root + third) % 12] = 0.9f;
                t[(root + 7) % 12] = 0.85f;
                normalizeL2(t);
            }
        }
        // Silence threshold relative to track loudness.
        float avgRms = 0;
        for (float r : rms) avgRms += r;
        avgRms /= Math.max(1, n);
        float silence = Math.max(0.0045f, avgRms * 0.22f);

        float[][] dp = new float[n][S];
        byte[][] back = new byte[n][S];
        for (int t = 0; t < n; t++) {
            float[] emit = new float[S];
            boolean quiet = rms[t] < silence;
            float[] c = chroma[t];
            int bassTop = 0;
            float bassMax = 0;
            for (int p = 0; p < 12; p++) if (bassChroma[t][p] > bassMax) { bassMax = bassChroma[t][p]; bassTop = p; }
            emit[0] = quiet ? 0.62f : 0.16f;
            for (int root = 0; root < 12; root++) {
                for (int mode = 0; mode < 2; mode++) {
                    int state = 1 + root + mode * 12;
                    float sim = cosine(c, templates[root + mode * 12]);
                    if (bassMax > 0.05f && bassTop == root) sim += 0.07f;
                    if (quiet) sim *= 0.55f;
                    emit[state] = sim;
                }
            }
            if (t == 0) {
                for (int s = 0; s < S; s++) { dp[0][s] = emit[s]; back[0][s] = (byte) s; }
                continue;
            }
            for (int s = 0; s < S; s++) {
                float best = -1e9f;
                int bestPrev = 0;
                for (int p = 0; p < S; p++) {
                    float penalty = p == s ? 0f : 0.085f;
                    // Switching between silence and a chord is cheaper than chord-to-chord.
                    if ((p == 0) != (s == 0)) penalty = 0.04f;
                    float v = dp[t - 1][p] - penalty;
                    if (v > best) { best = v; bestPrev = p; }
                }
                dp[t][s] = best + emit[s];
                back[t][s] = (byte) bestPrev;
            }
        }
        int[] states = new int[n];
        int cur = 0;
        float bestLast = -1e9f;
        for (int s = 0; s < S; s++) if (dp[n - 1][s] > bestLast) { bestLast = dp[n - 1][s]; cur = s; }
        for (int t = n - 1; t >= 0; t--) {
            states[t] = cur;
            cur = back[t][cur] & 0xff;
        }
        // Collapse frames into segments.
        List<ChordSeg> segs = new ArrayList<>();
        int i = 0;
        while (i < n) {
            int j = i;
            while (j + 1 < n && states[j + 1] == states[i]) j++;
            double start = i * HOP / (double) SR;
            double end = Math.min(duration, (j + 1) * HOP / (double) SR + (NFFT - HOP) / (double) SR * 0.5);
            if (states[i] != 0) {
                int st = states[i] - 1;
                int root = st % 12;
                boolean minor = st >= 12;
                segs.add(new ChordSeg(Math.max(0, Math.min(duration, start)), Math.max(0, Math.min(duration, end)),
                        PC_NAMES[root] + (minor ? "m" : "")));
            }
            i = j + 1;
        }
        // Merge repeats separated by short gaps and drop tiny blips.
        List<ChordSeg> merged = new ArrayList<>();
        for (ChordSeg s : segs) {
            if (merged.isEmpty()) { merged.add(s); continue; }
            ChordSeg prev = merged.get(merged.size() - 1);
            if (prev.label.equals(s.label) && s.start - prev.end <= 0.45) {
                prev.end = Math.max(prev.end, s.end);
            } else if (s.start - prev.end <= 0.35) {
                s.start = prev.end;
                merged.add(s);
            } else {
                merged.add(s);
            }
        }
        List<ChordSeg> out = new ArrayList<>();
        for (ChordSeg s : merged) {
            if (s.end - s.start < 0.16) {
                if (!out.isEmpty()) out.get(out.size() - 1).end = Math.max(out.get(out.size() - 1).end, s.end);
                continue;
            }
            if (s.end - s.start < 0.45 && !out.isEmpty()) {
                out.get(out.size() - 1).end = s.end; // absorb momentary passing chord
                continue;
            }
            out.add(s);
        }
        return out;
    }
}
