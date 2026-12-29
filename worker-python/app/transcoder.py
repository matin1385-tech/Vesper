import logging
import os
import secrets
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import boto3
from bson import ObjectId
from pymongo.database import Database

from . import config

logger = logging.getLogger("shafaq.transcoder")

MAX_PREVIEW_BYTES = 500_000  # Strict <500KB target for Screening Room muted teasers


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=config.MINIO_ENDPOINT_URL,
        aws_access_key_id=config.MINIO_ROOT_USER,
        aws_secret_access_key=config.MINIO_ROOT_PASSWORD,
        region_name="us-east-1",
    )


def _run_ffmpeg(cmd: list[str]):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg failed ({proc.returncode}): {proc.stderr[-500:]}")


def generate_5s_muted_preview(input_path: Path, output_path: Path) -> int:
    """Generates a compressed <500KB 5-second muted MP4 preview clip for the Screening Room."""
    for crf, width in ((32, 360), (36, 320), (40, 240)):
        _run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(input_path),
                "-t",
                "5",
                "-an",
                "-vf",
                f"scale={width}:-2,fps=20",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                str(crf),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(output_path),
            ]
        )
        size = output_path.stat().st_size
        if size < MAX_PREVIEW_BYTES:
            return size
    return output_path.stat().st_size


def generate_multi_bitrate_hls(
    input_path: Path,
    out_dir: Path,
    media_id: str,
    encrypt: bool = False,
) -> tuple[Path, str | None]:
    """Transcodes input video into multi-bitrate HLS (720p + 480p) + master.m3u8.
    When encrypt=True, applies AES-128 encryption with key URI served by Rust (/api/stream/key/{id}).
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    key_hex: str | None = None
    key_info_args: list[str] = []

    if encrypt:
        raw_key = secrets.token_bytes(16)
        key_hex = raw_key.hex()
        key_file = out_dir / "enc.key"
        key_file.write_bytes(raw_key)
        key_info = out_dir / "enc.keyinfo"
        key_info.write_text(
            f"/api/stream/key/{media_id}\n{key_file}\n{secrets.token_hex(16)}\n",
            encoding="utf-8",
        )
        key_info_args = ["-hls_key_info_file", str(key_info)]

    variants = [
        ("720p", "1280x720", "1800k", "128k"),
        ("480p", "854x480", "850k", "96k"),
    ]

    for label, res, v_bitrate, a_bitrate in variants:
        v_dir = out_dir / label
        v_dir.mkdir(parents=True, exist_ok=True)
        w, h = res.split("x")
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(input_path),
            "-vf",
            f"scale=w={w}:h={h}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-b:v",
            v_bitrate,
            "-c:a",
            "aac",
            "-b:a",
            a_bitrate,
            "-f",
            "hls",
            "-hls_time",
            "4",
            "-hls_playlist_type",
            "vod",
            *key_info_args,
            "-hls_segment_filename",
            str(v_dir / "seg_%03d.ts"),
            str(v_dir / "index.m3u8"),
        ]
        _run_ffmpeg(cmd)

    master_path = out_dir / "master.m3u8"
    master_content = "\n".join(
        [
            "#EXTM3U",
            "#EXT-X-VERSION:3",
            "#EXT-X-STREAM-INF:BANDWIDTH=1928000,RESOLUTION=1280x720",
            "720p/index.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=946000,RESOLUTION=854x480",
            "480p/index.m3u8",
            "",
        ]
    )
    master_path.write_text(master_content, encoding="utf-8")

    # Clean up key files before uploading directory to MinIO
    for tmp_name in ("enc.key", "enc.keyinfo"):
        p = out_dir / tmp_name
        if p.exists():
            p.unlink()

    return master_path, key_hex


def upload_hls_tree(s3, local_dir: Path, s3_prefix: str):
    for file_path in sorted(local_dir.rglob("*")):
        if not file_path.is_file():
            continue
        rel = file_path.relative_to(local_dir).as_posix()
        key = f"{s3_prefix.rstrip('/')}/{rel}"
        ctype = (
            "application/vnd.apple.mpegurl"
            if file_path.suffix == ".m3u8"
            else "video/mp2t"
            if file_path.suffix == ".ts"
            else "application/octet-stream"
        )
        s3.put_object(
            Bucket=config.MINIO_BUCKET_NAME,
            Key=key,
            Body=file_path.read_bytes(),
            ContentType=ctype,
        )


def process_transcode_job(db: Database, job: dict):
    """Idempotent transcode handler: Raw MinIO video -> multi-bitrate HLS + <500KB preview clip."""
    job_id = job["job_id"]
    target_kind = job.get("target_kind", "movie")
    target_id = job["target_id"]
    raw_video_key = job["raw_video_key"]
    request_id = job.get("request_id", "-")
    encrypt = bool(job.get("encrypt", True))

    col = db["episodes"] if target_kind == "episode" else db["movies"]
    oid = ObjectId(target_id)
    doc = col.find_one({"_id": oid})
    if not doc:
        logger.warning("Target %s/%s not found; skipping job %s", target_kind, target_id, job_id)
        return

    # Idempotency check: if this exact job already finished, skip reprocessing
    if doc.get("transcode_job_id") == job_id and doc.get("media_status") == "ready":
        logger.info("Job %s already completed for %s/%s (idempotent skip)", job_id, target_kind, target_id)
        return

    col.update_one(
        {"_id": oid},
        {"$set": {"media_status": "processing", "transcode_job_id": job_id}},
    )

    s3 = get_s3_client()
    try:
        with tempfile.TemporaryDirectory(prefix="shafaq_tx_") as tmp:
            tmp_dir = Path(tmp)
            raw_path = tmp_dir / "source.mp4"
            obj = s3.get_object(Bucket=config.MINIO_BUCKET_NAME, Key=raw_video_key)
            raw_path.write_bytes(obj["Body"].read())

            hls_dir = tmp_dir / "hls"
            _, key_hex = generate_multi_bitrate_hls(
                raw_path, hls_dir, media_id=target_id, encrypt=encrypt
            )
            hls_prefix = f"hls/{target_kind}s/{target_id}"
            upload_hls_tree(s3, hls_dir, hls_prefix)

            preview_path = tmp_dir / "preview.mp4"
            preview_size = generate_5s_muted_preview(raw_path, preview_path)
            preview_key = f"previews/{target_kind}s/{target_id}/teaser.mp4"
            s3.put_object(
                Bucket=config.MINIO_BUCKET_NAME,
                Key=preview_key,
                Body=preview_path.read_bytes(),
                ContentType="video/mp4",
            )

            col.update_one(
                {"_id": oid},
                {
                    "$set": {
                        "hls_master_key": f"{hls_prefix}/master.m3u8",
                        "hls_key_hex": key_hex,
                        "preview_clip_key": preview_key,
                        "media_status": "ready",
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
            db["activity_logs"].insert_one(
                {
                    "request_id": request_id,
                    "event_type": "TRANSCODE_READY",
                    "username": job.get("uploaded_by", "worker"),
                    "movie_id": target_id,
                    "details": f"HLS multi-bitrate ready + preview clip ({preview_size} bytes)",
                    "created_at": datetime.now(timezone.utc),
                }
            )
            logger.info(
                "Transcode job %s ready for %s/%s (preview=%dB)",
                job_id,
                target_kind,
                target_id,
                preview_size,
            )
    except Exception as exc:
        col.update_one(
            {"_id": oid},
            {"$set": {"media_status": "failed", "updated_at": datetime.now(timezone.utc)}},
        )
        db["activity_logs"].insert_one(
            {
                "request_id": request_id,
                "event_type": "TRANSCODE_FAILED",
                "username": job.get("uploaded_by", "worker"),
                "movie_id": target_id,
                "details": str(exc)[:300],
                "created_at": datetime.now(timezone.utc),
            }
        )
        raise
