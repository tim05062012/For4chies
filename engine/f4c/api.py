"""FastAPI application exposing the local engine to the desktop UI."""

from __future__ import annotations

import os
import shutil
import time
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from .audio import (compute_peaks, convert_to_wav, ffmpeg_works, probe_metadata,
                    wav_stats)
from .config import AppConfig, STEM_ORDER
from .export import export_song
from .pipeline import Pipeline
from .store import COVER_COLORS, SongStore
from .util import clamp, now_ts, sanitize_filename


class SongPatch(BaseModel):
    title: Optional[str] = None
    artist: Optional[str] = None


class ReprocessRequest(BaseModel):
    lyrics: Optional[bool] = None
    whisper_model: Optional[str] = None
    language: Optional[str] = None
    separation_quality: Optional[str] = None
    chord_source: Optional[str] = None


class LyricsRequest(BaseModel):
    model: Optional[str] = None
    language: Optional[str] = None


class ExportStem(BaseModel):
    id: str
    volume: float = 1.0


class ExportRequest(BaseModel):
    format: str = "wav"
    mode: str = "mix"
    stems: List[ExportStem] = []


def _find_worklet(cfg: AppConfig) -> Optional[Path]:
    candidates = []
    if cfg.web_dir:
        candidates.append(cfg.web_dir / "soundtouch-processor.js")
    here = Path(__file__).resolve()
    # engine/f4c/api.py -> project root
    candidates += [
        here.parents[2] / "public" / "soundtouch-processor.js",
        cfg.engine_dir.parent / "public" / "soundtouch-processor.js",
        cfg.engine_dir / "static" / "soundtouch-processor.js",
    ]
    for project_root in (here.parents[2], cfg.engine_dir.parent, cfg.engine_dir):
        nm = project_root / "node_modules" / "@soundtouchjs" / "audio-worklet"
        if nm.exists():
            for pattern in ("**/soundtouch-processor.js", "**/processor*.js"):
                for hit in nm.glob(pattern):
                    candidates.append(hit)
    for c in candidates:
        if c.exists() and c.is_file():
            return c
    return None


def create_app(cfg: AppConfig, store: SongStore, pipeline: Pipeline) -> FastAPI:
    app = FastAPI(title="For4chies Engine", version=cfg.version, docs_url=None, redoc_url=None)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def token_guard(request: Request, call_next):
        path = request.url.path
        # CORS preflight requests never carry custom auth headers; let the CORS
        # middleware below answer them.
        if request.method != "OPTIONS" and cfg.token and (path.startswith("/api/")):
            token = request.headers.get("x-f4c-token") or request.query_params.get("token")
            if token != cfg.token:
                return JSONResponse({"detail": "Unauthorized"}, status_code=401)
        return await call_next(request)

    def summary_with_job(meta: dict) -> dict:
        s = store.summary(meta)
        s["job"] = pipeline.jobs.active_for_song(meta["id"])
        return s

    def detail_with_job(meta: dict) -> dict:
        d = store.detail(meta)
        d["job"] = pipeline.jobs.active_for_song(meta["id"])
        return d

    def require_song(song_id: str) -> dict:
        meta = store.get(song_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Трек не найден")
        return meta

    # ------------------------------------------------------------------ health
    @app.get("/api/health")
    def health():
        return {
            "status": "ok",
            "app": "For4chies",
            "version": cfg.version,
            "device": cfg.device,
            "ffmpeg_ok": ffmpeg_works(),
            "data_dir": str(cfg.data_dir),
            "models": store.model_status(),
            "settings": store.get_settings(),
            "free": True,
            "license": "MIT",
            "time": now_ts(),
        }

    # ------------------------------------------------------------------ settings
    @app.get("/api/settings")
    def get_settings():
        return store.get_settings()

    @app.patch("/api/settings")
    def patch_settings(payload: dict):
        return store.update_settings(payload or {})

    # ------------------------------------------------------------------ library
    @app.get("/api/songs")
    def list_songs():
        return {"songs": [summary_with_job(m) for m in
                          [store.get(s["id"]) for s in store.list_songs()] if m is not None]}

    @app.post("/api/songs", status_code=201)
    async def upload_song(file: UploadFile = File(...)):
        filename = file.filename or "audio"
        ext = (Path(filename).suffix.lstrip(".") or "audio").lower()[:8]
        song_id = uuid.uuid4().hex[:12]
        tmp_path = cfg.tmp_dir / f"{song_id}.{ext}"
        size = 0
        try:
            with open(tmp_path, "wb") as f:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    size += len(chunk)
        finally:
            await file.close()
        if size == 0:
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Файл пустой")

        meta_info = await run_in_threadpool(probe_metadata, tmp_path, filename)
        song_dir = cfg.songs_dir / song_id
        wav_path = song_dir / "original.wav"
        try:
            await run_in_threadpool(convert_to_wav, tmp_path, wav_path)
        except Exception as exc:  # noqa: BLE001
            shutil.rmtree(song_dir, ignore_errors=True)
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400,
                                detail="Не удалось декодировать аудиофайл. Поддерживаются MP3, WAV, FLAC, M4A, OGG, OPUS и другие форматы.") from exc
        finally:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass

        try:
            stats = await run_in_threadpool(wav_stats, wav_path)
            duration = float(stats["duration"])
            if duration < 1.0:
                raise ValueError("Слишком короткий аудиофайл (минимум 1 секунда)")
            peaks = await run_in_threadpool(compute_peaks, wav_path)
        except Exception as exc:  # noqa: BLE001
            shutil.rmtree(song_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        color = COVER_COLORS[(int(song_id[:4], 16) if all(c in "0123456789abcdef" for c in song_id[:4]) else 0) % len(COVER_COLORS)]
        meta = {
            "id": song_id,
            "title": meta_info["title"],
            "artist": meta_info["artist"],
            "album": meta_info["album"],
            "duration": round(duration, 3),
            "status": "processing",
            "created_at": now_ts(),
            "updated_at": now_ts(),
            "color": color,
            "source_ext": ext,
            "source_size": size,
            "error": None,
            "warnings": [],
            "stems": [],
            "stem_stats": {},
            "peaks": {"original": peaks},
            "analysis": None,
            "lyrics": None,
            "stage": None,
            "original_filename": Path(filename).name[:200],
        }
        store.create(meta)
        job = pipeline.submit_process(song_id)
        return {"song": detail_with_job(store.get(song_id) or meta), "job": job}

    @app.get("/api/songs/{song_id}")
    def get_song(song_id: str):
        return detail_with_job(require_song(song_id))

    @app.patch("/api/songs/{song_id}")
    def patch_song(song_id: str, patch: SongPatch):
        require_song(song_id)
        fields = {}
        if patch.title is not None:
            title = patch.title.strip()[:160]
            if title:
                fields["title"] = title
        if patch.artist is not None:
            fields["artist"] = patch.artist.strip()[:160] or "Неизвестный исполнитель"
        if not fields:
            return detail_with_job(store.get(song_id))
        meta = store.update_fields(song_id, **fields)
        return detail_with_job(meta)

    @app.delete("/api/songs/{song_id}")
    def delete_song(song_id: str):
        require_song(song_id)
        if pipeline.jobs.has_active_job(song_id):
            raise HTTPException(status_code=409, detail="Дождитесь окончания обработки трека")
        store.delete(song_id)
        return {"ok": True}

    # ------------------------------------------------------------------ jobs
    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str):
        job = pipeline.jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Задача не найдена")
        pos = pipeline.jobs.queue_position(job_id) if job["status"] == "queued" else 0
        job["queue_position"] = pos
        return job

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel_job(job_id: str):
        ok = pipeline.jobs.cancel(job_id)
        return {"ok": ok, "job": pipeline.jobs.get(job_id)}

    @app.post("/api/songs/{song_id}/lyrics")
    def start_lyrics(song_id: str, req: LyricsRequest):
        require_song(song_id)
        if pipeline.jobs.has_active_job(song_id):
            raise HTTPException(status_code=409, detail="Этот трек уже обрабатывается")
        job = pipeline.submit_lyrics(song_id, model=req.model, language=req.language)
        return {"job": job}

    @app.post("/api/songs/{song_id}/reprocess")
    def reprocess_song(song_id: str, req: ReprocessRequest):
        require_song(song_id)
        if pipeline.jobs.has_active_job(song_id):
            raise HTTPException(status_code=409, detail="Этот трек уже обрабатывается")
        options = req.model_dump(exclude_none=True) if hasattr(req, "model_dump") else req.dict(exclude_none=True)
        job = pipeline.submit_process(song_id, options)
        return {"job": job, "song": detail_with_job(store.get(song_id))}

    # ------------------------------------------------------------------ audio
    @app.get("/api/songs/{song_id}/audio/{stem}")
    def get_audio(song_id: str, stem: str, request: Request):
        meta = store.get(song_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Трек не найден")
        path = store.audio_path(song_id, stem)
        if path is None:
            raise HTTPException(status_code=404, detail="Дорожка не найдена")
        # FileResponse in current Starlette supports Range requests (needed for seeking).
        return FileResponse(path, media_type="audio/wav", filename=f"{song_id}-{stem}.wav",
                            headers={"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600"})

    # ------------------------------------------------------------------ export
    @app.post("/api/songs/{song_id}/export")
    async def export_route(song_id: str, req: ExportRequest):
        meta = store.get(song_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="Трек не найден")
        if not meta.get("stems"):
            raise HTTPException(status_code=409, detail="Стемы ещё не готовы")
        stems = [{"id": s.id, "volume": s.volume} for s in req.stems]
        try:
            result = await run_in_threadpool(export_song, meta, req.format, req.mode, stems, cfg)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=f"Ошибка экспорта: {exc}") from exc
        return result

    @app.get("/api/exports/{filename}")
    def download_export(filename: str):
        safe = sanitize_filename(filename, fallback="export")
        if safe != filename or "." not in safe:
            raise HTTPException(status_code=404, detail="Файл не найден")
        path = cfg.exports_dir / filename
        if not path.exists():
            raise HTTPException(status_code=404, detail="Файл не найден")
        return FileResponse(path, filename=filename)

    # ------------------------------------------------------------------ worklet / static
    @app.get("/static/soundtouch-processor.js")
    def soundtouch_processor():
        path = _find_worklet(cfg)
        if path is None:
            raise HTTPException(status_code=404, detail="Audio worklet not found")
        return FileResponse(path, media_type="application/javascript",
                            headers={"Cache-Control": "public, max-age=3600"})

    # ------------------------------------------------------------------ errors
    @app.exception_handler(RuntimeError)
    async def runtime_error_handler(_request: Request, exc: RuntimeError):
        return JSONResponse({"detail": str(exc)}, status_code=409)

    # ------------------------------------------------------------------ web UI
    if cfg.web_dir and (cfg.web_dir / "index.html").exists():
        assets = cfg.web_dir / "assets"
        if assets.exists():
            app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")
        app.mount("/", StaticFiles(directory=str(cfg.web_dir), html=True), name="web")
    else:
        @app.get("/")
        def root_info():
            return {
                "app": "For4chies Engine",
                "version": cfg.version,
                "message": "API сервер запущен. Интерфейс доступен в dev-режиме через Vite.",
                "health": "/api/health",
            }

    return app
