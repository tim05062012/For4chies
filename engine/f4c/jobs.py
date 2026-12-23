"""Single-worker background job queue with progress reporting."""

from __future__ import annotations

import queue
import threading
import time
import traceback
import uuid
from typing import Callable, Dict, Optional

from .util import now_ts


class JobCancelled(Exception):
    pass


class JobReporter:
    def __init__(self, manager: "JobManager", job: dict):
        self.manager = manager
        self.job = job

    def update(self, progress: float, stage_key: str, stage_label: str,
               message: Optional[str] = None) -> None:
        self.check_cancelled()
        self.manager._update(
            self.job["id"],
            progress=max(0.0, min(100.0, float(progress))),
            stage_key=stage_key,
            stage_label=stage_label,
            message=message,
        )

    def check_cancelled(self) -> None:
        with self.manager.lock:
            live = self.manager.jobs.get(self.job["id"])
            cancelled = bool(live and live.get("cancel_requested"))
        if cancelled:
            raise JobCancelled()


class JobManager:
    def __init__(self, handler: Callable[[dict, JobReporter], None]):
        self.handler = handler
        self.queue: "queue.Queue[str]" = queue.Queue()
        self.jobs: Dict[str, dict] = {}
        self.lock = threading.RLock()
        self._stop = threading.Event()
        self.worker = threading.Thread(target=self._run, name="f4c-job-worker", daemon=True)
        self.worker.start()

    def submit(self, song_id: str, kind: str, options: Optional[dict] = None) -> dict:
        job = {
            "id": "job_" + uuid.uuid4().hex[:12],
            "song_id": song_id,
            "kind": kind,
            "status": "queued",
            "stage_key": "queued",
            "stage_label": "В очереди",
            "progress": 0.0,
            "message": None,
            "error": None,
            "cancel_requested": False,
            "options": options or {},
            "created_at": now_ts(),
            "updated_at": now_ts(),
            "started_at": None,
            "finished_at": None,
        }
        with self.lock:
            self.jobs[job["id"]] = job
            self.queue.put(job["id"])
        return self.snapshot(job)

    def _update(self, job_id: str, **fields) -> None:
        with self.lock:
            job = self.jobs.get(job_id)
            if job is None:
                return
            job.update(fields)
            job["updated_at"] = now_ts()

    def snapshot(self, job: Optional[dict]) -> Optional[dict]:
        if job is None:
            return None
        with self.lock:
            return {
                "id": job["id"],
                "song_id": job["song_id"],
                "kind": job["kind"],
                "status": job["status"],
                "stage_key": job["stage_key"],
                "stage_label": job["stage_label"],
                "progress": round(float(job["progress"]), 1),
                "message": job["message"],
                "error": job["error"],
                "created_at": job["created_at"],
                "updated_at": job["updated_at"],
                "started_at": job["started_at"],
                "finished_at": job["finished_at"],
            }

    def get(self, job_id: str) -> Optional[dict]:
        with self.lock:
            return self.snapshot(self.jobs.get(job_id))

    def all_jobs(self) -> list:
        with self.lock:
            return [self.snapshot(j) for j in self.jobs.values()]

    def active_for_song(self, song_id: str) -> Optional[dict]:
        with self.lock:
            jobs = [j for j in self.jobs.values()
                    if j["song_id"] == song_id and j["status"] in ("queued", "running")]
            if not jobs:
                return None
            jobs.sort(key=lambda j: j["created_at"])
            return self.snapshot(jobs[0])

    def has_active_job(self, song_id: str) -> bool:
        return self.active_for_song(song_id) is not None

    def queue_position(self, job_id: str) -> int:
        with self.lock:
            queued = [j["id"] for j in sorted(self.jobs.values(), key=lambda x: x["created_at"])
                      if j["status"] == "queued"]
        try:
            return queued.index(job_id) + 1
        except ValueError:
            return 0

    def cancel(self, job_id: str) -> bool:
        with self.lock:
            job = self.jobs.get(job_id)
            if job is None:
                return False
            if job["status"] in ("done", "error", "cancelled"):
                return False
            job["cancel_requested"] = True
            if job["status"] == "queued":
                job["status"] = "cancelled"
                job["stage_label"] = "Отменено"
                job["finished_at"] = now_ts()
                job["updated_at"] = now_ts()
            return True

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                job_id = self.queue.get(timeout=0.5)
            except queue.Empty:
                continue
            with self.lock:
                job = self.jobs.get(job_id)
                if job is None:
                    continue
                if job.get("cancel_requested") or job["status"] == "cancelled":
                    continue
                job["status"] = "running"
                job["started_at"] = now_ts()
                job["updated_at"] = now_ts()
                job["stage_key"] = "starting"
                job["stage_label"] = "Подготовка"
                work_copy = dict(job)
            reporter = JobReporter(self, work_copy)
            try:
                self.handler(work_copy, reporter)
                with self.lock:
                    live = self.jobs.get(job_id)
                    if live is not None:
                        live["status"] = "done"
                        live["progress"] = 100.0
                        live["stage_key"] = "done"
                        live["stage_label"] = "Готово"
                        live["message"] = None
                        live["finished_at"] = now_ts()
                        live["updated_at"] = now_ts()
            except JobCancelled:
                with self.lock:
                    live = self.jobs.get(job_id)
                    if live is not None:
                        live["status"] = "cancelled"
                        live["stage_label"] = "Отменено"
                        live["finished_at"] = now_ts()
                        live["updated_at"] = now_ts()
            except Exception as exc:  # noqa: BLE001
                traceback.print_exc()
                with self.lock:
                    live = self.jobs.get(job_id)
                    if live is not None:
                        live["status"] = "error"
                        live["error"] = str(exc) or exc.__class__.__name__
                        live["stage_label"] = "Ошибка обработки"
                        live["finished_at"] = now_ts()
                        live["updated_at"] = now_ts()
            finally:
                self.queue.task_done()

    def prune(self, max_age_seconds: float = 24 * 3600) -> None:
        cutoff = time.time() - max_age_seconds
        with self.lock:
            for jid in [j["id"] for j in self.jobs.values()
                        if j["status"] in ("done", "error", "cancelled")
                        and (j.get("finished_at") or 0) < cutoff]:
                self.jobs.pop(jid, None)
