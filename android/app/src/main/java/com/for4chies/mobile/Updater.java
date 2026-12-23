package com.for4chies.mobile;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Checks GitHub Releases for a newer Android APK, downloads it and launches the installer. */
public final class Updater {
    public interface Callback {
        void onStatus(JSONObject status);
    }

    private static final String API_URL = "https://api.github.com/repos/tim05062012/For4chies/releases/latest";
    private static final String USER_AGENT = "For4chies-Android/" + BuildConfig.VERSION_NAME;
    private static Updater instance;

    private final Context context;
    private JSONObject status;
    private boolean inFlight = false;
    private File apkFile;
    private String remoteVersion;

    private Updater(Context context) {
        this.context = context.getApplicationContext();
        status = new JSONObject();
        try {
            status.put("state", "idle");
            status.put("version", BuildConfig.VERSION_NAME);
        } catch (Exception ignored) {}
    }

    public static synchronized Updater get(Context ctx) {
        if (instance == null) instance = new Updater(ctx);
        return instance;
    }

    public synchronized JSONObject getStatus() {
        return status;
    }

    private synchronized void setStatus(JSONObject next, Callback cb) {
        status = next;
        if (cb != null) cb.onStatus(next);
    }

    private JSONObject make(String state, String version, double percent, String message, boolean manual) {
        JSONObject o = new JSONObject();
        try {
            o.put("state", state);
            o.put("version", version == null ? BuildConfig.VERSION_NAME : version);
            o.put("percent", percent);
            o.put("manual", manual);
            if (message != null) o.put("message", message);
        } catch (Exception ignored) {}
        return o;
    }

    private void emit(String state, String version, double percent, String message, boolean manual, Callback cb) {
        setStatus(make(state, version, percent, message, manual), cb);
    }

    public void checkForUpdates(boolean manual, Callback cb) {
        synchronized (this) {
            if (inFlight) return;
            inFlight = true;
        }
        new Thread(() -> {
            try {
                emit("checking", remoteVersion, 0, null, manual, cb);
                HttpURLConnection conn = (HttpURLConnection) new URL(API_URL).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                int code = conn.getResponseCode();
                if (code != 200) throw new RuntimeException("GitHub API HTTP " + code);
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject release = new JSONObject(sb.toString());
                String tag = release.optString("tag_name", "").trim();
                String remote = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
                remoteVersion = remote;
                if (compareVersions(remote, BuildConfig.VERSION_NAME) <= 0) {
                    emit("not-available", BuildConfig.VERSION_NAME, 0, null, manual, cb);
                    return;
                }
                JSONArray assets = release.optJSONArray("assets");
                String apkUrl = null;
                String apkName = null;
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.getJSONObject(i);
                        String name = a.optString("name", "");
                        if (name.toLowerCase().endsWith(".apk")) {
                            apkUrl = a.optString("browser_download_url", "");
                            apkName = name;
                            break;
                        }
                    }
                }
                if (apkUrl == null || apkUrl.isEmpty()) {
                    if (manual) emit("error", BuildConfig.VERSION_NAME, 0, "В последнем релизе пока нет APK для Android", true, cb);
                    else emit("idle", BuildConfig.VERSION_NAME, 0, null, false, cb);
                    return;
                }
                emit("available", remote, 0, null, manual, cb);
                File dir = new File(context.getCacheDir(), "updates");
                dir.mkdirs();
                File out = new File(dir, apkName);
                File part = new File(dir, apkName + ".part");
                download(apkUrl, part, out, remote, manual, cb);
                apkFile = out;
                emit("downloaded", remote, 100, null, manual, cb);
            } catch (Exception e) {
                if (manual) emit("error", BuildConfig.VERSION_NAME, 0, e.getMessage() == null ? e.toString() : e.getMessage(), true, cb);
                else emit("idle", BuildConfig.VERSION_NAME, 0, null, false, cb);
            } finally {
                synchronized (this) { inFlight = false; }
            }
        }, "f4c-updater").start();
    }

    private void download(String urlStr, File part, File out, String version, boolean manual, Callback cb) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent", USER_AGENT);
        int code = conn.getResponseCode();
        if (code != 200) throw new RuntimeException("Не удалось скачать APK: HTTP " + code);
        long total = conn.getContentLengthLong();
        long done = 0;
        long lastPercent = -1;
        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(part)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                done += n;
                if (total > 0) {
                    long pct = done * 100 / total;
                    if (pct != lastPercent && (pct % 2 == 0 || pct == 100)) {
                        lastPercent = pct;
                        emit("downloading", version, pct, null, manual, cb);
                    }
                }
            }
        }
        if (part.length() < 1024 * 1024) throw new RuntimeException("Скачанный APK повреждён");
        if (out.exists()) out.delete();
        if (!part.renameTo(out)) throw new RuntimeException("Не удалось сохранить APK");
    }

    public boolean installDownloaded(Activity activity) {
        File f = apkFile;
        if (f == null || !f.exists()) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + BuildConfig.APPLICATION_ID));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(settings);
            } catch (Exception ignored) {}
            setStatus(make("error", remoteVersion, 100, "Разрешите установку приложений из этого источника и нажмите «Перезапустить и обновить» ещё раз", true), null);
            return false;
        }
        try {
            Uri uri = FileProvider.getUriForFile(context, BuildConfig.APPLICATION_ID + ".fileprovider", f);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static int compareVersions(String a, String b) {
        String[] pa = a.split("[^0-9]+");
        String[] pb = b.split("[^0-9]+");
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int va = 0, vb = 0;
            try { if (i < pa.length && !pa[i].isEmpty()) va = Integer.parseInt(pa[i]); } catch (Exception ignored) {}
            try { if (i < pb.length && !pb[i].isEmpty()) vb = Integer.parseInt(pb[i]); } catch (Exception ignored) {}
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }
}
