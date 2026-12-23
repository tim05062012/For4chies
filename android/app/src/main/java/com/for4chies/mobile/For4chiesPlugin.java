package com.for4chies.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.JSArray;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "For4chiesNative")
public class For4chiesPlugin extends Plugin {
    private static final int REQ_PICK_AUDIO = 41001;
    private MobileEngine engine;

    @Override
    public void load() {
        engine = MobileEngine.get(getContext());
    }

    private void resolveJson(PluginCall call, JSONObject obj) {
        try {
            call.resolve(new JSObject(obj.toString()));
        } catch (Exception e) {
            call.reject("JSON error: " + e.getMessage());
        }
    }

    private void reject(PluginCall call, Exception e) {
        call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
    }

    @PluginMethod
    public void getRuntimeInfo(PluginCall call) {
        try {
            JSONObject out = new JSONObject();
            out.put("filesDir", engine.getFilesDir().getAbsolutePath());
            out.put("version", BuildConfig.VERSION_NAME);
            out.put("versionCode", BuildConfig.VERSION_CODE);
            out.put("platform", "android");
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void health(PluginCall call) {
        try {
            resolveJson(call, engine.health());
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void getSettings(PluginCall call) {
        try {
            resolveJson(call, engine.getSettings());
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void updateSettings(PluginCall call) {
        try {
            JSObject patch = call.getData();
            resolveJson(call, engine.updateSettings(patch));
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void listSongs(PluginCall call) {
        try {
            JSONObject out = new JSONObject();
            out.put("songs", engine.listSongs());
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void getSong(PluginCall call) {
        try {
            String id = call.getString("id");
            JSONObject song = engine.getSongDetail(id);
            if (song == null) {
                call.reject("Трек не найден");
                return;
            }
            resolveJson(call, song);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void patchSong(PluginCall call) {
        try {
            String id = call.getString("id");
            String title = call.getString("title");
            String artist = call.getString("artist");
            resolveJson(call, engine.patchSong(id, title, artist));
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void deleteSong(PluginCall call) {
        try {
            String id = call.getString("id");
            engine.deleteSong(id);
            JSONObject out = new JSONObject();
            out.put("ok", true);
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void startLyrics(PluginCall call) {
        try {
            String id = call.getString("id");
            String model = call.getString("model");
            String language = call.getString("language");
            JSONObject out = new JSONObject();
            out.put("job", engine.submitLyrics(id, model, language));
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void reprocessSong(PluginCall call) {
        try {
            String id = call.getString("id");
            engine.submitProcess(id, call.getData());
            JSONObject out = new JSONObject();
            JSONObject song = engine.getSongDetail(id);
            out.put("song", song == null ? new JSONObject() : song);
            out.put("job", song == null ? new JSONObject() : song.optJSONObject("job"));
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void getJob(PluginCall call) {
        try {
            String id = call.getString("jobId");
            JSONObject job = engine.getJob(id);
            if (job == null) {
                call.reject("Задача не найдена");
                return;
            }
            resolveJson(call, job);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void cancelJob(PluginCall call) {
        try {
            JSONObject out = new JSONObject();
            out.put("ok", engine.cancelJob(call.getString("jobId")));
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void exportSong(PluginCall call) {
        try {
            String id = call.getString("id");
            JSObject payload = call.getData();
            JSONObject res = engine.exportSong(id, payload);
            resolveJson(call, res);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void saveExport(PluginCall call) {
        try {
            String source = call.getString("sourcePath");
            String name = call.getString("defaultName");
            JSONObject out = engine.saveExportToDownloads(source, name);
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void pickAudio(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "pickAudioResult");
    }

    @ActivityCallback
    private void pickAudioResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("cancelled");
            return;
        }
        final List<Uri> uris = new ArrayList<>();
        Intent data = result.getData();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                uris.add(data.getClipData().getItemAt(i).getUri());
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        if (uris.isEmpty()) {
            call.reject("cancelled");
            return;
        }
        final Activity activity = getActivity();
        new Thread(() -> {
            try {
                JSONArray songs = new JSONArray();
                for (Uri uri : uris) {
                    try {
                        JSONObject res = engine.importAudio(uri);
                        songs.put(res);
                    } catch (Exception e) {
                        JSONObject err = new JSONObject();
                        err.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                        songs.put(err);
                    }
                }
                JSONObject out = new JSONObject();
                out.put("songs", songs);
                activity.runOnUiThread(() -> resolveJson(call, out));
            } catch (Exception e) {
                activity.runOnUiThread(() -> reject(call, e));
            }
        }, "f4c-import").start();
    }

    /** Debug-only helper used by automated emulator tests to import a local file directly. */
    @PluginMethod
    public void debugImportPath(PluginCall call) {
        if (!BuildConfig.DEBUG) {
            call.reject("not available in release builds");
            return;
        }
        final String path = call.getString("path");
        final Activity activity = getActivity();
        new Thread(() -> {
            try {
                JSONObject res = engine.importAudio(Uri.fromFile(new java.io.File(path)));
                activity.runOnUiThread(() -> resolveJson(call, res));
            } catch (Exception e) {
                activity.runOnUiThread(() -> reject(call, e));
            }
        }, "f4c-debug-import").start();
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        try {
            String url = call.getString("url");
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSONObject out = new JSONObject();
            out.put("ok", true);
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void revealPath(PluginCall call) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
        } catch (Exception ignored) {}
        resolveJson(call, out);
    }

    @PluginMethod
    public void checkForUpdates(PluginCall call) {
        try {
            Updater.get(getContext()).checkForUpdates(true, status -> {
                try {
                    notifyListeners("updaterStatus", new JSObject(status.toString()), true);
                } catch (Exception ignored) {}
            });
            JSONObject out = new JSONObject();
            out.put("ok", true);
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        try {
            boolean ok = Updater.get(getContext()).installDownloaded(getActivity());
            JSONObject out = new JSONObject();
            out.put("ok", ok);
            resolveJson(call, out);
        } catch (Exception e) {
            reject(call, e);
        }
    }

    @PluginMethod
    public void getUpdaterStatus(PluginCall call) {
        try {
            resolveJson(call, Updater.get(getContext()).getStatus());
        } catch (Exception e) {
            reject(call, e);
        }
    }
}

