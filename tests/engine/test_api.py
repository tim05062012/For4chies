import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from f4c.api import create_app
from f4c.config import AppConfig, resolve_ffmpeg, set_config
from f4c.models import demucs_installed
from f4c.pipeline import Pipeline
from f4c.store import SongStore


def _wait_song(client: TestClient, song_id: str, headers: dict, timeout: float = 180.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        r = client.get(f"/api/songs/{song_id}", headers=headers)
        assert r.status_code == 200
        last = r.json()
        job = last.get("job")
        if not job and last.get("status") in ("ready", "error"):
            return last
        if job and job.get("status") == "error":
            return client.get(f"/api/songs/{song_id}", headers=headers).json()
        time.sleep(0.7)
    raise AssertionError(f"Song processing timed out: {last}")


@pytest.fixture()
def client(tmp_path, project_root):
    engine_dir = project_root / "engine"
    cfg = AppConfig(
        data_dir=tmp_path / "data",
        engine_dir=engine_dir,
        version="test",
        token="testtoken",
        web_dir=None,
        ffmpeg=resolve_ffmpeg(engine_dir),
        dev=True,
    )
    if not demucs_installed(cfg):
        pytest.skip("Bundled Demucs weights are missing; run scripts/fetch_models.py first")
    set_config(cfg)
    store = SongStore(cfg)
    pipeline = Pipeline(cfg, store)
    app = create_app(cfg, store, pipeline)
    with TestClient(app) as c:
        yield c


def test_health_and_auth(client: TestClient):
    r = client.get("/api/health")
    assert r.status_code == 401
    r = client.get("/api/health", headers={"X-F4C-Token": "testtoken"})
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "ok" and data["free"] is True
    assert data["models"]["demucs"]["installed"] is True
    assert data["ffmpeg_ok"] is True

    r = client.get("/api/songs?token=testtoken")
    assert r.status_code == 200 and r.json() == {"songs": []}

    headers = {"X-F4C-Token": "testtoken"}
    r = client.get("/api/settings", headers=headers)
    assert r.status_code == 200
    s = r.json()
    assert s["separation_quality"] == "standard" and s["chord_source"] == "mix"

    r = client.patch(
        "/api/settings",
        json={"separation_quality": "pro", "chord_source": "bass"},
        headers=headers,
    )
    assert r.status_code == 200
    s = r.json()
    assert s["separation_quality"] == "pro" and s["chord_source"] == "bass"

    # Invalid values are ignored, keeping the previous valid settings.
    r = client.patch(
        "/api/settings",
        json={"separation_quality": "ultra", "chord_source": "drums"},
        headers=headers,
    )
    assert r.status_code == 200
    s = r.json()
    assert s["separation_quality"] == "pro" and s["chord_source"] == "bass"

    r = client.patch(
        "/api/settings",
        json={"separation_quality": "standard", "chord_source": "mix"},
        headers=headers,
    )
    assert r.status_code == 200
    s = r.json()
    assert s["separation_quality"] == "standard" and s["chord_source"] == "mix"


def test_full_pipeline_upload_export_delete(client: TestClient, synthetic_wav: Path, tmp_path: Path):
    headers = {"X-F4C-Token": "testtoken"}
    with open(synthetic_wav, "rb") as f:
        r = client.post("/api/songs", files={"file": ("Test Artist - Synth Pop.wav", f, "audio/wav")}, headers=headers)
    assert r.status_code == 201, r.text
    body = r.json()
    song_id = body["song"]["id"]
    assert body["song"]["title"] == "Synth Pop"
    assert body["song"]["artist"] == "Test Artist"
    assert body["song"]["status"] == "processing"

    detail = _wait_song(client, song_id, headers)
    assert detail["status"] == "ready", detail.get("error")
    assert detail["error"] is None
    assert detail["stems"] == ["vocals", "drums", "bass", "other"]

    analysis = detail["analysis"]
    assert analysis["bpm"] == 120
    assert analysis["chord_source"] == "mix"
    assert analysis["key"] in ("C", "Am", "G", "Em", "F", "Dm")
    chords = [c["chord"] for c in analysis["chords"]]
    assert chords[:4] == ["C", "G", "Am", "F"]
    assert len(analysis["beats"]) >= 8

    # Instrumental synthetic audio -> no vocals detected, no hallucinated lyrics.
    assert detail["lyrics"]["instrumental"] is True
    assert detail["lyrics"]["lines"] == []

    # All four stems are served with range support.
    for stem in detail["stems"]:
        r = client.get(f"/api/songs/{song_id}/audio/{stem}", headers={**headers, "Range": "bytes=0-2047"})
        assert r.status_code == 206
        assert len(r.content) == 2048
        assert r.headers["content-range"].startswith("bytes 0-2047/")

    # Export an MP3 mix and a ZIP of stems.
    r = client.post(
        f"/api/songs/{song_id}/export",
        json={"format": "mp3", "mode": "mix", "stems": [
            {"id": "drums", "volume": 1.0}, {"id": "bass", "volume": 0.8}, {"id": "other", "volume": 0.9},
        ]},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    mix = r.json()
    assert mix["filename"].endswith(".mp3")
    assert Path(mix["path"]).exists() and mix["size"] > 20_000

    r = client.post(
        f"/api/songs/{song_id}/export",
        json={"format": "wav", "mode": "stems", "stems": [{"id": "vocals", "volume": 1.0}, {"id": "drums", "volume": 1.0}]},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    z = r.json()
    assert z["filename"].endswith(".zip") and Path(z["path"]).exists()

    # Rename via PATCH.
    r = client.patch(f"/api/songs/{song_id}", json={"title": "New Title"}, headers=headers)
    assert r.status_code == 200 and r.json()["title"] == "New Title"

    # Delete and verify it is gone.
    r = client.delete(f"/api/songs/{song_id}", headers=headers)
    assert r.status_code == 200
    r = client.get(f"/api/songs/{song_id}", headers=headers)
    assert r.status_code == 404


def test_reprocess_pro_stems_and_chord_source(client: TestClient, synthetic_wav: Path):
    headers = {"X-F4C-Token": "testtoken"}
    with open(synthetic_wav, "rb") as f:
        r = client.post("/api/songs", files={"file": ("Synth Pop.wav", f, "audio/wav")}, headers=headers)
    assert r.status_code == 201, r.text
    song_id = r.json()["song"]["id"]
    detail = _wait_song(client, song_id, headers)
    assert detail["status"] == "ready", detail.get("error")
    assert detail["analysis"]["chord_source"] == "mix"

    r = client.post(
        f"/api/songs/{song_id}/reprocess",
        json={"lyrics": False, "separation_quality": "pro", "chord_source": "other"},
        headers=headers,
    )
    assert r.status_code in (200, 202), r.text
    detail = _wait_song(client, song_id, headers)
    assert detail["status"] == "ready", detail.get("error")
    assert detail["stems"] == ["vocals", "drums", "bass", "other"]
    assert detail["analysis"]["chord_source"] == "other"
    assert len(detail["analysis"]["chords"]) > 0
    assert len(detail["analysis"]["beats"]) >= 8


def test_upload_rejects_garbage(client: TestClient):
    headers = {"X-F4C-Token": "testtoken"}
    r = client.post("/api/songs", files={"file": ("bad.mp3", b"not really audio data", "audio/mpeg")}, headers=headers)
    assert r.status_code == 400
    assert "декодировать" in r.json()["detail"]
    assert client.get("/api/songs", headers=headers).json() == {"songs": []}
