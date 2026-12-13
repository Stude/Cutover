#!/usr/bin/env python3
"""
Card Illustration Generator for Cutover.
Generates cohesive, space-fitted (3:2 landscape, 330x210px @3x for 110x70px card frames)
transparent-background illustrations matching card descriptions and the app's theme.

Supports Nano Banana Pro via Google Cloud Vertex AI (e.g. gemini-3-pro-image)
with automatic fallback to crisp high-DPI Pillow vector rendering when offline.
"""
import argparse
import base64
from collections import deque
import functools
import html
import http.client
import io
import json
import logging
import math
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
from PIL import Image, ImageDraw

logger = logging.getLogger(__name__)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CARDS_JSON_PATH = os.path.join(BASE_DIR, "app", "data", "cards.json")
CATEGORY_META_PATH = os.path.join(BASE_DIR, "app", "data", "category_meta.json")
OUTPUT_DIR = os.path.join(BASE_DIR, "card_assets", "images")
PREVIEW_PATH = os.path.join(BASE_DIR, "card_assets", "preview.html")

DEFAULT_IMAGE_MODEL = os.environ.get("GEMINI_IMAGE_MODEL", "gemini-3-pro-image")
DEFAULT_VERTEX_LOCATION = os.environ.get("VERTEX_AI_LOCATION", "global")
TARGET_WIDTH = 330   # 3x retina for .card-art-frame (max-width: 110px)
TARGET_HEIGHT = 210  # 3x retina for .card-art-frame (height: 70px)
SUPPORTED_FORMATS = ("webp", "png")

# Category color palettes: (Primary, Secondary, Accent)
CATEGORY_THEMES = {
    "Migration & Cutover Chaos": {
        "primary": (56, 189, 248),    # Sky blue
        "secondary": (14, 165, 233),  # Deep sky
        "accent": (244, 63, 94),      # Coral red (alert)
    },
    "Change Management & Adoption": {
        "primary": (251, 146, 60),    # Orange
        "secondary": (234, 88, 12),   # Deep orange
        "accent": (250, 204, 21),     # Amber
    },
    "Deep AI & Autonomy": {
        "primary": (168, 85, 247),    # Purple
        "secondary": (126, 34, 206),  # Deep purple
        "accent": (236, 72, 153),     # Pink
    },
    "AI Governance & IP": {
        "primary": (129, 140, 248),   # Indigo
        "secondary": (79, 70, 229),   # Deep indigo
        "accent": (56, 189, 248),     # Cyan
    },
    "EU Regulation & Sovereignty": {
        "primary": (234, 179, 8),     # Yellow / Gold
        "secondary": (202, 138, 4),   # Dark gold
        "accent": (59, 130, 246),     # EU Blue
    },
    "Security, Identity & IAM": {
        "primary": (16, 185, 129),    # Emerald
        "secondary": (5, 150, 105),   # Deep emerald
        "accent": (239, 68, 68),      # Warning crimson
    },
    "Ecosystem & Integrations": {
        "primary": (6, 182, 212),     # Cyan
        "secondary": (8, 145, 178),   # Teal
        "accent": (168, 85, 247),     # Violet
    },
    "Finance, Scale & Lock-in": {
        "primary": (245, 158, 11),    # Amber gold
        "secondary": (217, 119, 6),   # Bronze
        "accent": (239, 68, 68),      # Alert red
    },
    "Operations & 24/7 Resilience": {
        "primary": (239, 68, 68),     # Rose / Red
        "secondary": (185, 28, 28),   # Dark crimson
        "accent": (249, 115, 22),     # Orange
    },
    "Vendor Governance & Lifecycle": {
        "primary": (100, 116, 139),   # Slate
        "secondary": (71, 85, 105),   # Deep slate
        "accent": (56, 189, 248),     # Sky blue
    },
}

DEFAULT_THEME = {
    "primary": (56, 189, 248),
    "secondary": (14, 165, 233),
    "accent": (245, 158, 11),
}


def _hex_to_rgb(hex_color: str, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
    cleaned = (hex_color or "").strip().lstrip("#")
    if len(cleaned) == 6:
        try:
            return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))
        except ValueError:
            pass
    return fallback


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return "#{:02X}{:02X}{:02X}".format(rgb[0], rgb[1], rgb[2])


_ALERT_ACCENT_BY_COLOR = {
    "#E11D48": (217, 119, 6),    # #D97706 warm amber (Dark 5.55:1, Light 3.19:1)
    "#CC79A7": (217, 119, 6),    # #D97706 warm amber
    "#E69F00": (2, 132, 199),    # #0284C7 sky blue (Dark 4.32:1, Light 4.10:1)
    "#D55E00": (2, 132, 199),    # #0284C7 sky blue
}
_DEFAULT_ALERT_ACCENT = (244, 63, 94)  # #F43F5E coral-red (Dark 4.82:1, Light 3.67:1)


@functools.lru_cache(maxsize=1)
def load_category_themes() -> dict[str, dict[str, tuple[int, int, int]]]:
    """Loads category themes with app/data/category_meta.json (Okabe-Ito) as primary source."""
    themes = dict(CATEGORY_THEMES)
    if os.path.isfile(CATEGORY_META_PATH):
        try:
            with open(CATEGORY_META_PATH, "r", encoding="utf-8") as f:
                meta = json.load(f)
            for cat_name, entry in meta.items():
                if isinstance(entry, dict):
                    primary = _hex_to_rgb(entry.get("textDark", ""), DEFAULT_THEME["primary"])
                    secondary = _hex_to_rgb(entry.get("color", ""), DEFAULT_THEME["secondary"])
                    color_key = str(entry.get("color", "")).strip().upper()
                    accent = _ALERT_ACCENT_BY_COLOR.get(color_key, _DEFAULT_ALERT_ACCENT)
                    themes[cat_name] = {
                        "primary": primary,
                        "secondary": secondary,
                        "accent": accent,
                    }
        except (OSError, ValueError) as exc:
            logger.debug("Failed to load category_meta.json: %s", exc)
    return themes


_DOTENV_KEYS = (
    "GOOGLE_CLOUD_PROJECT",
    "GCP_PROJECT_ID",
    "VERTEX_AI_PROJECT",
    "VERTEX_AI_LOCATION",
    "GEMINI_IMAGE_MODEL",
    "GOOGLE_CLOUD_ACCESS_TOKEN",
)


def _strip_dotenv_value(raw_val: str) -> str:
    val = raw_val.strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
        return val[1:-1]
    return val.split("#", 1)[0].strip()


def _load_dotenv_if_needed():
    """Loads Vertex AI / GCP image generation settings from .env if unset."""
    env_path = os.path.join(BASE_DIR, ".env")
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                if key in _DOTENV_KEYS and key not in os.environ:
                    os.environ[key] = _strip_dotenv_value(val)
    except OSError as exc:
        logger.debug("Failed to read .env file: %s", exc)


def get_default_image_model() -> str:
    """Returns configured image model after loading .env."""
    _load_dotenv_if_needed()
    return (os.environ.get("GEMINI_IMAGE_MODEL") or DEFAULT_IMAGE_MODEL).strip() or DEFAULT_IMAGE_MODEL


def _run_gcloud(args: list[str]) -> str:
    """Runs a gcloud subcommand safely and returns stripped stdout, or '' on failure."""
    gcloud_bin = shutil.which("gcloud")
    if not gcloud_bin:
        return ""
    try:
        proc = subprocess.run(
            [gcloud_bin, *args],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode == 0:
            val = proc.stdout.strip()
            return "" if val == "(unset)" else val
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("gcloud command failed (%s): %s", args[0] if args else "", exc)
    return ""


def get_vertex_ai_config() -> tuple[str, str]:
    """Returns (project_id, location) for Vertex AI from env/.env or gcloud config."""
    _load_dotenv_if_needed()
    project = (
        os.environ.get("GOOGLE_CLOUD_PROJECT")
        or os.environ.get("GCP_PROJECT_ID")
        or os.environ.get("VERTEX_AI_PROJECT")
        or ""
    ).strip()
    if not project:
        project = _run_gcloud(["config", "get-value", "project"])
    location = (os.environ.get("VERTEX_AI_LOCATION") or DEFAULT_VERTEX_LOCATION).strip() or DEFAULT_VERTEX_LOCATION
    return project, location


def get_gcp_access_token() -> str:
    """Obtains a GCP OAuth2 access token from env, google-auth ADC, or gcloud CLI."""
    _load_dotenv_if_needed()
    token = os.environ.get("GOOGLE_CLOUD_ACCESS_TOKEN", "").strip()
    if token:
        return token

    try:
        import google.auth
        from google.auth.transport.requests import Request

        creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        creds.refresh(Request())
        if creds.token:
            return creds.token
    except (ImportError, OSError, RuntimeError, ValueError) as exc:
        logger.debug("google-auth ADC unavailable, falling back to gcloud: %s", exc)

    token = _run_gcloud(["auth", "application-default", "print-access-token"])
    if token:
        return token
    return _run_gcloud(["auth", "print-access-token"])


def _build_illustration_context_line(description: str) -> str:
    visual_context = (description or "").strip()
    if not visual_context:
        return ""
    return f"Scene Context (visualize conceptually without any text): {visual_context}\n"


def build_illustration_prompt(
    category: str,
    title: str,
    description: str,
    image_prompt: str,
    theme: dict[str, tuple[int, int, int]],
) -> str:
    """Builds a pure visual Nano Banana prompt with chroma-key green background and zero text/frames."""
    primary_hex = _rgb_to_hex(theme["primary"])
    secondary_hex = _rgb_to_hex(theme["secondary"])
    accent_hex = _rgb_to_hex(theme["accent"])
    concept = (image_prompt or title or category or "cybersecurity architecture").strip()
    context_line = _build_illustration_context_line(description)
    return (
        f"Create a single isolated, modern isometric/flat-vector hybrid tech illustration.\n"
        f"Visual Subject: {concept}\n"
        f"{context_line}\n"
        f"Visual Style & Theme Requirements:\n"
        f"- Crisp, bold silhouettes and clean vector-like geometry designed to stay sharp at 110x70px.\n"
        f"- Color palette: primary {primary_hex}, secondary {secondary_hex}, alert accent {accent_hex}, "
        f"off-white #F8FAFC highlights, and mid-slate #64748B structural outlines so the icon reads "
        f"clearly on both dark (#161821) and light (#FFFFFF) UI backgrounds; avoid very dark "
        f"(#0F172A/#1E293B) shadows or dark outlines that blend into dark themes.\n"
        f"- Composition: Wide 3:2 landscape layout, single centered floating object/scene with ~12% empty "
        f"margin around all four sides so nothing is clipped.\n"
        f"- Background: Strictly flat, unlit, uniform solid chroma-key pure green (#00FF00) background "
        f"across 100% of the backdrop with NO gradients, NO floor shadow, NO ground line, NO glow/halo.\n"
        f"- Strictly NO text, NO words, NO letters, NO numbers, NO punctuation marks (?, !), "
        f"NO floating symbols or glyphs, NO labels, NO card border, NO outer frame, NO rounded box, NO watermarks."
    )


def _validate_vertex_params(model: str, project: str, location: str, access_token: str) -> None:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", model or "") or ".." in (model or ""):
        raise ValueError(f"Invalid model name: {model!r}")
    if not project or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.:_-]*", project) or ".." in project:
        raise ValueError(f"Invalid or missing GCP project ID: {project!r}")
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", location or ""):
        raise ValueError(f"Invalid Vertex AI location: {location!r}")
    if not access_token:
        raise RuntimeError(
            "GCP access token not found. Run 'gcloud auth application-default login' "
            "or set GOOGLE_CLOUD_ACCESS_TOKEN."
        )


def _extract_inline_image(raw: bytes) -> Image.Image:
    data = json.loads(raw.decode("utf-8"))
    for cand in data.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                img_bytes = base64.b64decode(inline["data"])
                return Image.open(io.BytesIO(img_bytes)).convert("RGBA")
    raise RuntimeError("Vertex AI response did not contain image data.")


def _send_vertex_request(host: str, endpoint: str, payload: bytes, headers: dict[str, str]) -> tuple[int, bytes]:
    conn = http.client.HTTPSConnection(host, timeout=180)
    try:
        conn.request("POST", endpoint, body=payload, headers=headers)
        resp = conn.getresponse()
        return resp.status, resp.read(32 * 1024 * 1024)
    finally:
        conn.close()


def _try_refresh_auth_header(
    headers: dict[str, str],
    token_holder: dict | None,
) -> bool:
    if os.environ.get("GOOGLE_CLOUD_ACCESS_TOKEN", "").strip():
        return False
    fresh = get_gcp_access_token().strip()
    if not fresh:
        return False
    headers["Authorization"] = f"Bearer {fresh}"
    if token_holder is not None:
        token_holder["token"] = fresh
        token_holder["fetched_at"] = time.monotonic()
    return True


def _send_with_retry_step(
    host: str,
    endpoint: str,
    payload: bytes,
    headers: dict[str, str],
    attempt: int,
    max_retries: int,
) -> tuple[int, bytes]:
    try:
        return _send_vertex_request(host, endpoint, payload, headers)
    except (TimeoutError, OSError, http.client.HTTPException) as exc:
        err = RuntimeError(f"Vertex AI request failed ({type(exc).__name__}): {exc}")
        if attempt < max_retries:
            time.sleep(2 ** attempt)
            return -1, b""
        raise err from exc


def _handle_vertex_http_status(
    status: int,
    raw: bytes,
    headers: dict[str, str],
    token_holder: dict | None,
    refreshed_401: bool,
    can_retry: bool,
) -> tuple[Image.Image | None, bool]:
    if status == 200:
        return _extract_inline_image(raw), refreshed_401
    if status == 401 and can_retry and not refreshed_401 and _try_refresh_auth_header(headers, token_holder):
        return None, True
    if status in (429, 500, 502, 503, 504) and can_retry:
        return None, refreshed_401
    raise RuntimeError(f"Vertex AI API error HTTP {status}: {raw.decode('utf-8', errors='replace')[:300]}")


def _build_vertex_request_context(
    prompt: str,
    project: str | None,
    location: str | None,
    access_token: str | None,
    model: str,
    aspect_ratio: str,
) -> tuple[str, str, bytes, dict[str, str]]:
    cfg_project, cfg_location = get_vertex_ai_config()
    resolved_project = (project or cfg_project).strip()
    resolved_location = (location or cfg_location).strip() or DEFAULT_VERTEX_LOCATION
    resolved_token = (access_token or get_gcp_access_token()).strip()
    _validate_vertex_params(model, resolved_project, resolved_location, resolved_token)

    payload = json.dumps({
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseModalities": ["IMAGE"],
            "imageConfig": {"aspectRatio": aspect_ratio},
        },
    }).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {resolved_token}",
        "x-goog-user-project": resolved_project,
    }
    host = (
        "aiplatform.googleapis.com"
        if resolved_location == "global"
        else f"{resolved_location}-aiplatform.googleapis.com"
    )
    endpoint = (
        f"/v1/projects/{resolved_project}/locations/{resolved_location}"
        f"/publishers/google/models/{model}:generateContent"
    )
    return host, endpoint, payload, headers


def call_nano_banana(
    prompt: str,
    project: str | None = None,
    location: str | None = None,
    access_token: str | None = None,
    model: str = DEFAULT_IMAGE_MODEL,
    aspect_ratio: str = "3:2",
    max_retries: int = 3,
    token_holder: dict | None = None,
) -> Image.Image:
    """Calls the Vertex AI Gemini API (generateContent) and returns a PIL Image."""
    host, endpoint, payload, headers = _build_vertex_request_context(
        prompt, project, location, access_token, model, aspect_ratio
    )
    refreshed_401 = False
    for attempt in range(1, max_retries + 1):
        status, raw = _send_with_retry_step(host, endpoint, payload, headers, attempt, max_retries)
        if status == -1:
            continue
        img, next_refreshed = _handle_vertex_http_status(
            status, raw, headers, token_holder, refreshed_401, attempt < max_retries
        )
        if img is not None:
            return img
        if not next_refreshed or refreshed_401:
            time.sleep(2 ** attempt)
        refreshed_401 = next_refreshed

    raise RuntimeError("Vertex AI API request failed.")


def _sample_corner_bg(pixels, w: int, h: int) -> tuple[int, int, int]:
    corners = [pixels[0, 0], pixels[w - 1, 0], pixels[0, h - 1], pixels[w - 1, h - 1]]
    return (
        int(statistics.median(c[0] for c in corners)),
        int(statistics.median(c[1] for c in corners)),
        int(statistics.median(c[2] for c in corners)),
    )


def _is_chroma_green_bg(bg_r: int, bg_g: int, bg_b: int) -> bool:
    return bg_g - max(bg_r, bg_b) > 80


def _px_dist(px: tuple[int, int, int, int], bg_rgb: tuple[int, int, int]) -> int:
    return max(abs(px[0] - bg_rgb[0]), abs(px[1] - bg_rgb[1]), abs(px[2] - bg_rgb[2]))


def _seed_border_queue(pixels, w: int, h: int, bg_rgb: tuple[int, int, int], tolerance: int) -> tuple[bytearray, deque]:
    visited = bytearray(w * h)
    queue: deque[tuple[int, int]] = deque()
    border_coords = [(x, 0) for x in range(w)] + [(x, h - 1) for x in range(w)] + \
                    [(0, y) for y in range(h)] + [(w - 1, y) for y in range(h)]
    for x, y in border_coords:
        idx = y * w + x
        if not visited[idx] and _px_dist(pixels[x, y], bg_rgb) <= tolerance:
            visited[idx] = 1
            queue.append((x, y))
    return visited, queue


def _visit_neighbor_pixel(
    pixels,
    visited: bytearray,
    queue: deque,
    nx: int,
    ny: int,
    w: int,
    bg_rgb: tuple[int, int, int],
    tolerance: int,
    feather: int,
) -> None:
    nidx = ny * w + nx
    if visited[nidx]:
        return
    d = _px_dist(pixels[nx, ny], bg_rgb)
    if d <= tolerance:
        visited[nidx] = 1
        queue.append((nx, ny))
    elif d <= tolerance + feather:
        visited[nidx] = 1
        nr, ng, nb, na = pixels[nx, ny]
        soft_alpha = int(na * (d - tolerance) / max(1, feather))
        pixels[nx, ny] = (nr, ng, nb, min(na, soft_alpha))


def _floodfill_exterior(rgba: Image.Image, bg_rgb: tuple[int, int, int], tolerance: int, feather: int) -> None:
    w, h = rgba.size
    pixels = rgba.load()
    visited, queue = _seed_border_queue(pixels, w, h, bg_rgb, tolerance)
    while queue:
        cx, cy = queue.popleft()
        pixels[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                _visit_neighbor_pixel(pixels, visited, queue, nx, ny, w, bg_rgb, tolerance, feather)


def _despill_pixel(r: int, g: int, b: int, a: int) -> tuple[int, int, int, int]:
    excess = g - max(r, b)
    if g > 180 and excess > 115:
        return (0, 0, 0, 0)
    if g > 160 and excess > 85:
        soft = int(a * (115 - excess) / 30)
        return (r, min(g, max(r, b)), b, min(a, max(0, soft)))
    if a < 255 and g > max(r, b):
        return (r, max(r, b), b, a)
    return (r, g, b, a)


def _despill_edge_pixel(r: int, g: int, b: int, a: int) -> tuple[int, int, int, int]:
    if a == 0:
        return (0, 0, 0, 0)
    if a < 245 and g > max(r, b):
        return (r, max(r, b), b, a)
    return (r, g, b, a)


def _despill_semi_edges(rgba: Image.Image) -> None:
    """Zeroes RGB on fully transparent pixels and removes green tint on semi-transparent edges."""
    w, h = rgba.size
    pixels = rgba.load()
    for y in range(h):
        for x in range(w):
            pixels[x, y] = _despill_edge_pixel(*pixels[x, y])


def _clear_chroma_holes_and_despill(rgba: Image.Image) -> None:
    """Removes enclosed chroma-green holes and despills green halo on semi-transparent edges."""
    w, h = rgba.size
    pixels = rgba.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = pixels[x, y]
            if a != 0:
                pixels[x, y] = _despill_pixel(r, g, b, a)


def _remove_solid_background(
    img: Image.Image,
    tolerance: int | None = None,
    feather: int | None = None,
) -> Image.Image:
    """Removes solid background via edge-seeded floodfill, clearing enclosed chroma holes if green."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w == 0 or h == 0:
        return rgba

    bg_rgb = _sample_corner_bg(rgba.load(), w, h)
    is_green = _is_chroma_green_bg(*bg_rgb)
    tol = (36 if is_green else 22) if tolerance is None else tolerance
    fth = (16 if is_green else 10) if feather is None else feather

    _floodfill_exterior(rgba, bg_rgb, tol, fth)
    if is_green:
        _clear_chroma_holes_and_despill(rgba)
    return rgba


def _fit_to_card_frame(
    img: Image.Image,
    target_w: int = TARGET_WIDTH,
    target_h: int = TARGET_HEIGHT,
    pad_ratio: float = 0.05,
) -> Image.Image:
    """Trims transparent borders (ignoring alpha <= 16 specks) and scales to target_w x target_h."""
    rgba = img.convert("RGBA")
    alpha_mask = rgba.getchannel("A").point(lambda a: 255 if a > 16 else 0)
    bbox = alpha_mask.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)

    inner_w = max(1, int(target_w * (1.0 - 2.0 * pad_ratio)))
    inner_h = max(1, int(target_h * (1.0 - 2.0 * pad_ratio)))
    src_w, src_h = rgba.size
    if src_w > 0 and src_h > 0:
        scale = min(inner_w / src_w, inner_h / src_h)
        new_w = max(1, int(round(src_w * scale)))
        new_h = max(1, int(round(src_h * scale)))
        resized = rgba.resize((new_w, new_h), Image.Resampling.LANCZOS)
    else:
        resized = rgba

    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    offset_x = (target_w - resized.width) // 2
    offset_y = (target_h - resized.height) // 2
    canvas.paste(resized, (offset_x, offset_y), resized)
    return canvas


def _validate_transparent_illustration(img: Image.Image) -> tuple[bool, str]:
    """Validates transparent corners, alpha coverage, and absence of opaque outer frame boxes."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w == 0 or h == 0:
        return False, "empty image"
    pixels = rgba.load()
    corners = (pixels[0, 0], pixels[w - 1, 0], pixels[0, h - 1], pixels[w - 1, h - 1])
    if any(c[3] != 0 for c in corners):
        return False, "corner pixel is not transparent"

    alpha_bytes = rgba.getchannel("A").tobytes()
    total = len(alpha_bytes)
    transp_ratio = alpha_bytes.count(0) / total
    if transp_ratio < 0.15 or transp_ratio > 0.96:
        return False, f"unexpected transparent ratio ({transp_ratio:.2%})"

    dx, dy = max(1, int(w * 0.08)), max(1, int(h * 0.08))
    insets = [pixels[dx, dy], pixels[w - 1 - dx, dy], pixels[dx, h - 1 - dy], pixels[w - 1 - dx, h - 1 - dy]]
    opaque_insets = [p for p in insets if p[3] >= 240]
    if len(opaque_insets) >= 3:
        ref = opaque_insets[0]
        if all(_px_dist(p, ref[:3]) <= 15 for p in opaque_insets[1:]):
            return False, "detected solid opaque outer frame/background box"
    return True, "ok"


def save_optimized_png(img: Image.Image, filepath: str, colors: int = 256) -> None:
    """Saves an RGBA image as an alpha-preserving 8-bit palette PNG (FASTOCTREE)."""
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    quantized = img.convert("RGBA").quantize(
        colors=colors,
        method=Image.Quantize.FASTOCTREE,
        dither=Image.Dither.NONE,
    )
    quantized.save(filepath, format="PNG", optimize=True)


def save_optimized_image(img: Image.Image, filepath: str, colors: int = 256) -> None:
    """Saves an RGBA illustration as 256-color lossless VP8L WebP or 256-color palette PNG."""
    if filepath.lower().endswith(".webp"):
        os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
        quantized_rgba = img.convert("RGBA").quantize(
            colors=colors,
            method=Image.Quantize.FASTOCTREE,
            dither=Image.Dither.NONE,
        ).convert("RGBA")
        quantized_rgba.save(filepath, format="WEBP", lossless=True, method=6)
    else:
        save_optimized_png(img, filepath, colors=colors)


# ---------------- Offline Vector Fallback Motifs ----------------

def _draw_split_rails(draw, cx, cy, radius, p_solid, s_solid, a_solid, w_solid, bg_hole):
    w = radius * 0.7
    draw.line([cx - w, cy - 80, cx - 40, cy - 80, cx + w, cy - 160], fill=p_solid, width=28)
    draw.line([cx - w, cy + 80, cx - 40, cy + 80, cx + w, cy + 160], fill=s_solid, width=28)
    draw.line([cx - 40, cy - 80, cx + 40, cy + 80], fill=a_solid, width=24)
    draw.ellipse([cx - w, cy - 80 - 24, cx - w + 48, cy - 80 + 24], fill=w_solid)
    draw.ellipse([cx + w - 48, cy - 160 - 24, cx + w, cy - 160 + 24], fill=p_solid)
    draw.ellipse([cx + w - 48, cy + 160 - 24, cx + w, cy + 160 + 24], fill=s_solid)
    draw.polygon([(cx, cy - 50), (cx + 45, cy + 30), (cx - 45, cy + 30)], fill=a_solid)
    draw.ellipse([cx - 4, cy + 15, cx + 4, cy + 23], fill=bg_hole)
    draw.line([cx, cy - 25, cx, cy + 5], fill=bg_hole, width=8)


def _draw_progress_bar(draw, cx, cy, radius, p_solid, a_solid, w_solid, bg_hole):
    bx, by, bw, bh = cx - radius * 0.7, cy - 50, radius * 1.4, 100
    draw.rounded_rectangle([bx, by, bx + bw, by + bh], radius=24, outline=p_solid, width=12, fill=bg_hole)
    draw.rounded_rectangle([bx + 8, by + 8, bx + bw * 0.65, by + bh - 8], radius=16, fill=p_solid)
    draw.line([bx + bw * 0.65 - 30, by - 20, bx + bw * 0.65 + 30, by + bh + 20], fill=a_solid, width=18)
    draw.ellipse([cx, cy - 180, cx + 120, cy - 60], fill=a_solid)
    draw.line([cx + 60, cy - 165, cx + 60, cy - 130], fill=w_solid, width=10)
    draw.ellipse([cx + 56, cy - 115, cx + 64, cy - 105], fill=w_solid)


def _draw_cyber_shield(draw, cx, cy, radius, p_solid, p_low, a_solid, w_solid, bg_hole):
    sw = radius * 0.75
    pts = [
        (cx, cy - radius * 0.8),
        (cx + sw, cy - radius * 0.5),
        (cx + sw * 0.85, cy + radius * 0.3),
        (cx, cy + radius * 0.9),
        (cx - sw * 0.85, cy + radius * 0.3),
        (cx - sw, cy - radius * 0.5),
    ]
    draw.polygon(pts, outline=p_solid, fill=bg_hole)
    pts_in = [(cx + (x - cx) * 0.75, cy + (y - cy) * 0.75) for x, y in pts]
    draw.polygon(pts_in, fill=p_low)
    draw.line([cx - sw, cy + radius * 0.1, cx + sw, cy - radius * 0.4], fill=a_solid, width=22)
    draw.ellipse([cx - 36, cy - 36, cx + 36, cy + 36], fill=w_solid)
    draw.ellipse([cx - 20, cy - 20, cx + 20, cy + 20], fill=p_solid)


def _draw_neural_mesh(draw, cx, cy, p_solid, p_low, s_solid, a_solid, w_solid, bg_hole):
    draw.ellipse([cx - 110, cy - 110, cx + 110, cy + 110], outline=p_solid, width=16, fill=bg_hole)
    draw.arc([cx - 200, cy - 200, cx + 200, cy + 200], start=30, end=150, fill=s_solid, width=14)
    draw.arc([cx - 200, cy - 200, cx + 200, cy + 200], start=210, end=330, fill=s_solid, width=14)
    for ang in [0, 60, 120, 180, 240, 300]:
        rad = math.radians(ang)
        nx = cx + math.cos(rad) * 220
        ny = cy + math.sin(rad) * 220
        draw.line([cx, cy, nx, ny], fill=p_low, width=8)
        draw.ellipse([nx - 24, ny - 24, nx + 24, ny + 24], fill=p_solid)
        draw.ellipse([nx - 10, ny - 10, nx + 10, ny + 10], fill=w_solid)
    draw.ellipse([cx - 45, cy - 45, cx + 45, cy + 45], fill=a_solid)
    draw.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=w_solid)


def _draw_padlock(draw, cx, cy, p_solid, s_solid, a_solid, bg_hole):
    bx, by, bw, bh = cx - 110, cy - 40, 220, 200
    draw.arc([cx - 85, cy - 180, cx + 85, cy + 10], start=180, end=0, fill=p_solid, width=32)
    draw.rounded_rectangle([bx, by, bx + bw, by + bh], radius=32, fill=s_solid, outline=p_solid, width=12)
    draw.ellipse([cx - 24, cy + 20, cx + 24, cy + 68], fill=bg_hole)
    draw.polygon([(cx - 14, cy + 50), (cx + 14, cy + 50), (cx + 24, cy + 110), (cx - 24, cy + 110)], fill=bg_hole)
    draw.line([cx - 140, cy + 140, cx + 140, cy - 100], fill=a_solid, width=20)


def _draw_server_stack(draw, cx, cy, p_solid, s_solid, a_solid, w_solid, bg_hole):
    for i in range(3):
        sy = cy - 130 + i * 110
        draw.rounded_rectangle([cx - 180, sy, cx + 180, sy + 75], radius=18, fill=bg_hole, outline=p_solid, width=12)
        draw.ellipse([cx + 110, sy + 25, cx + 135, sy + 50], fill=a_solid if i == 1 else p_solid)
        draw.ellipse([cx + 60, sy + 25, cx + 85, sy + 50], fill=w_solid)
        draw.line([cx - 150, sy + 38, cx + 20, sy + 38], fill=s_solid, width=10)
    draw.line([cx, cy - 160, cx, cy + 180], fill=a_solid, width=16)


def _draw_currency_token(draw, cx, cy, p_solid, s_solid, a_solid, bg_hole):
    draw.ellipse([cx - 140, cy - 140, cx + 140, cy + 140], fill=bg_hole, outline=p_solid, width=16)
    draw.ellipse([cx - 105, cy - 105, cx + 105, cy + 105], outline=s_solid, width=8)
    draw.line([cx, cy - 100, cx, cy + 100], fill=p_solid, width=18)
    draw.arc([cx - 60, cy - 80, cx + 60, cy], start=90, end=300, fill=p_solid, width=18)
    draw.arc([cx - 60, cy - 10, cx + 60, cy + 70], start=270, end=120, fill=p_solid, width=18)
    draw.polygon([(cx + 110, cy + 140), (cx + 170, cy + 140), (cx + 140, cy + 195)], fill=a_solid)


def _draw_default_gear(draw, cx, cy, p_solid, s_solid, a_solid, w_solid, bg_hole):
    draw.ellipse([cx - 130, cy - 130, cx + 130, cy + 130], outline=p_solid, width=16, fill=bg_hole)
    draw.line([cx - 190, cy, cx + 190, cy], fill=s_solid, width=22)
    draw.line([cx - 120, cy + 120, cx + 120, cy - 120], fill=a_solid, width=20)
    draw.ellipse([cx - 40, cy - 40, cx + 40, cy + 40], fill=w_solid)
    draw.ellipse([cx - 20, cy - 20, cx + 20, cy + 20], fill=p_solid)


def _get_threat_motif(prompt_l: str, title_l: str) -> str:
    if "pipe" in prompt_l or "split" in prompt_l or "parallel" in title_l or "bridge" in prompt_l:
        return "split"
    if any(k in prompt_l for k in ("loading", "bar", "calendar", "clock", "time")):
        return "progress"
    if any(k in prompt_l for k in ("shield", "security", "firewall", "attack")):
        return "shield"
    if any(k in prompt_l for k in ("robot", "ai", "brain", "model", "token", "agent")):
        return "neural"
    if any(k in prompt_l for k in ("lock", "key", "door", "credential")):
        return "lock"
    if any(k in prompt_l for k in ("database", "server", "cloud", "data", "file")):
        return "server"
    if any(k in prompt_l for k in ("coin", "cost", "money", "scale", "bill")):
        return "coin"
    return "default"


def draw_threat_glyph(draw, cx, cy, radius, title, prompt, theme):
    """Draws a tailored vector icon based on the threat concept."""
    p_solid = theme["primary"] + (255,)
    p_low = theme["primary"] + (60,)
    s_solid = theme["secondary"] + (255,)
    a_solid = theme["accent"] + (255,)
    w_solid = (248, 250, 252, 255)
    bg_hole = (0, 0, 0, 0)

    motif = _get_threat_motif(prompt.lower(), title.lower())
    if motif == "split":
        _draw_split_rails(draw, cx, cy, radius, p_solid, s_solid, a_solid, w_solid, bg_hole)
    elif motif == "progress":
        _draw_progress_bar(draw, cx, cy, radius, p_solid, a_solid, w_solid, bg_hole)
    elif motif == "shield":
        _draw_cyber_shield(draw, cx, cy, radius, p_solid, p_low, a_solid, w_solid, bg_hole)
    elif motif == "neural":
        _draw_neural_mesh(draw, cx, cy, p_solid, p_low, s_solid, a_solid, w_solid, bg_hole)
    elif motif == "lock":
        _draw_padlock(draw, cx, cy, p_solid, s_solid, a_solid, bg_hole)
    elif motif == "server":
        _draw_server_stack(draw, cx, cy, p_solid, s_solid, a_solid, w_solid, bg_hole)
    elif motif == "coin":
        _draw_currency_token(draw, cx, cy, p_solid, s_solid, a_solid, bg_hole)
    else:
        _draw_default_gear(draw, cx, cy, p_solid, s_solid, a_solid, w_solid, bg_hole)


def _render_vector_canvas(theme, title, prompt) -> Image.Image:
    """Renders a 3:2 landscape vector fallback illustration fitted to TARGET_WIDTH x TARGET_HEIGHT."""
    scale = 4
    w = TARGET_WIDTH * scale
    h = TARGET_HEIGHT * scale
    cx = w // 2
    cy = h // 2

    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    p_faint = theme["primary"] + (65,)
    s_faint = theme["secondary"] + (75,)

    # Landscape hex frame + orbital guides sized for 3:2 frame
    hex_rx = int(w * 0.42)
    hex_ry = int(h * 0.44)
    hex_pts = []
    for i in range(6):
        ang = math.radians(60 * i)
        hex_pts.append((cx + hex_rx * math.cos(ang), cy + hex_ry * math.sin(ang)))
    draw.polygon(hex_pts, outline=p_faint, width=3 * scale)

    for rx_r, ry_r in ((0.36, 0.40), (0.27, 0.31)):
        rx, ry = int(w * rx_r), int(h * ry_r)
        draw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], outline=s_faint, width=2 * scale)

    draw.line([int(w * 0.06), cy, int(w * 0.94), cy], fill=p_faint, width=2 * scale)
    draw.line([cx, int(h * 0.08), cx, int(h * 0.92)], fill=p_faint, width=2 * scale)

    radius = int(h * 0.34)
    draw_threat_glyph(draw, cx, cy, radius, title, prompt, theme)

    return img.resize((TARGET_WIDTH, TARGET_HEIGHT), Image.Resampling.LANCZOS)


def resolve_vertex_credentials(mode: str, dry_run: bool = False) -> tuple[bool, str, str, str]:
    """Resolves Vertex AI (use_ai, project, location, access_token) for the given mode."""
    if mode == "vector":
        return False, "", "", ""

    ai_requested = mode in ("vertex", "nano-banana")
    project, location = get_vertex_ai_config()
    token = get_gcp_access_token() if project else ""

    if ai_requested:
        if not dry_run and not project:
            raise RuntimeError(
                "GCP project ID is required for Vertex AI "
                "(set GOOGLE_CLOUD_PROJECT / GCP_PROJECT_ID or run 'gcloud config set project <ID>')."
            )
        if not dry_run and not token:
            raise RuntimeError(
                "GCP access token is required for Vertex AI "
                "(run 'gcloud auth application-default login' or set GOOGLE_CLOUD_ACCESS_TOKEN)."
            )
        return True, project, location, token

    use_ai = bool(project and token)
    return use_ai, project, location, token


def _generate_ai_illustration_with_qc(
    name: str,
    full_prompt: str,
    project: str,
    location: str,
    token_holder: dict | None,
    access_token: str | None,
    model: str,
) -> Image.Image:
    last_reason = "unknown"
    for attempt in range(2):
        active_token = (token_holder or {}).get("token") or access_token
        raw_img = call_nano_banana(
            full_prompt,
            project=project,
            location=location,
            access_token=active_token,
            model=model,
            aspect_ratio="3:2",
            token_holder=token_holder,
        )
        clean_img = _remove_solid_background(raw_img)
        fitted = _fit_to_card_frame(clean_img, TARGET_WIDTH, TARGET_HEIGHT)
        _despill_semi_edges(fitted)
        ok, reason = _validate_transparent_illustration(fitted)
        if ok:
            return fitted
        last_reason = reason
        if attempt == 0:
            print(f"    [QC retry] {name}: {reason}; regenerating once...", flush=True)
    raise RuntimeError(f"Illustration quality check failed for {name}: {last_reason}")


def _resolve_ill_mode(
    mode: str,
    dry_run: bool,
    project: str | None,
    location: str | None,
    access_token: str | None,
) -> tuple[bool, str, str, str]:
    if project is not None and access_token is not None and mode != "vector":
        return True, project, (location or DEFAULT_VERTEX_LOCATION), access_token
    return resolve_vertex_credentials(mode, dry_run=dry_run)


def _produce_vector_or_dry_run(
    name: str,
    fmt: str,
    theme: dict[str, tuple[int, int, int]],
    title: str,
    prompt: str,
    dry_run: bool,
) -> Image.Image | None:
    if dry_run:
        print(f"[DRY-RUN] {name}.{fmt} -> offline vector fallback ({TARGET_WIDTH}x{TARGET_HEIGHT})")
        return None
    return _render_vector_canvas(theme, title, prompt)


def _validate_named_output(name: str, img_format: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name or ""):
        raise ValueError(f"Invalid illustration filename stem: {name!r}")
    fmt = (img_format or "webp").lower()
    if fmt not in SUPPORTED_FORMATS:
        raise ValueError(f"Unsupported image format: {img_format!r}")
    return fmt


def generate_named_illustration(
    name: str,
    category: str,
    title: str,
    prompt: str,
    description: str = "",
    mode: str = "auto",
    model: str | None = None,
    dry_run: bool = False,
    project: str | None = None,
    location: str | None = None,
    access_token: str | None = None,
    img_format: str = "webp",
    token_holder: dict | None = None,
) -> str:
    """Generates a 330x210 transparent WebP/PNG illustration for a card or preset deck."""
    fmt = _validate_named_output(name, img_format)
    resolved_model = model or get_default_image_model()
    theme = load_category_themes().get(category, DEFAULT_THEME)
    filepath = os.path.join(OUTPUT_DIR, f"{name}.{fmt}")
    use_ai, project, cfg_loc, access_token = _resolve_ill_mode(mode, dry_run, project, location, access_token)

    if use_ai:
        full_prompt = build_illustration_prompt(category, title, description, prompt, theme)
        if dry_run:
            print(
                f"[DRY-RUN] {name}.{fmt} -> vertex({project}/{cfg_loc}) "
                f"model={resolved_model}\n{full_prompt}\n{'-' * 60}"
            )
            return filepath
        final_img = _generate_ai_illustration_with_qc(
            name, full_prompt, project, cfg_loc, token_holder, access_token, resolved_model
        )
    else:
        final_img = _produce_vector_or_dry_run(name, fmt, theme, title, prompt, dry_run)
        if final_img is None:
            return filepath

    save_optimized_image(final_img, filepath)
    return filepath


def generate_card_illustration(
    card_id,
    category: str,
    title: str,
    prompt: str,
    description: str = "",
    mode: str = "auto",
    model: str | None = None,
    dry_run: bool = False,
    project: str | None = None,
    location: str | None = None,
    access_token: str | None = None,
    img_format: str = "webp",
    token_holder: dict | None = None,
) -> str:
    """Generates an individual 330x210 transparent illustration for card_<ID>.<fmt>."""
    name = f"card_{int(card_id):03d}"
    return generate_named_illustration(
        name=name,
        category=category,
        title=title,
        prompt=prompt,
        description=description,
        mode=mode,
        model=model,
        dry_run=dry_run,
        project=project,
        location=location,
        access_token=access_token,
        img_format=img_format,
        token_holder=token_holder,
    )


_PRESET_SPECS = (
    (
        "preset_owasp_llm",
        "Deep AI & Autonomy",
        "OWASP LLM AI Security",
        "glowing neural mesh brain with prompt injection shield",
        "Large language model security risks, prompt injection, and autonomous AI guardrails.",
    ),
    (
        "preset_owasp_sec",
        "Security, Identity & IAM",
        "OWASP Application Security",
        "cyber security shield protecting web APIs and access control",
        "Application and API security vulnerabilities, broken access control, and cryptographic failures.",
    ),
    (
        "preset_dora_risk",
        "Vendor Governance & Lifecycle",
        "DORA ICT Third-Party Risk",
        "interconnected cloud servers and vendor supply chain nodes with audit lock",
        "Financial sector ICT third-party risk management, concentration risk, and vendor oversight.",
    ),
    (
        "preset_dora_resilience",
        "Operations & 24/7 Resilience",
        "DORA Operational Resilience",
        "resilient circular recovery gauge and redundant data center heartbeat",
        "Digital operational resilience testing, incident reporting, and rapid business continuity recovery.",
    ),
    (
        "preset_nis2_gov",
        "EU Regulation & Sovereignty",
        "NIS2 Governance & Compliance",
        "sovereign European regulatory shield with structured compliance nodes",
        "EU NIS2 cybersecurity directive governance, risk management, and executive accountability.",
    ),
    (
        "preset_nis2_continuity",
        "Operations & 24/7 Resilience",
        "NIS2 Infrastructure Continuity",
        "split parallel infrastructure pipelines with failover circuit",
        "Critical infrastructure resilience, supply chain security, and crisis continuity.",
    ),
)


def _refresh_token_if_aged(token_holder: dict | None, use_ai: bool, dry_run: bool) -> None:
    if not (use_ai and not dry_run and token_holder):
        return
    if os.environ.get("GOOGLE_CLOUD_ACCESS_TOKEN", "").strip():
        return
    if time.monotonic() - token_holder.get("fetched_at", 0.0) > 2700:
        fresh = get_gcp_access_token().strip()
        if fresh:
            token_holder["token"] = fresh
            token_holder["fetched_at"] = time.monotonic()


def _sleep_if_needed(use_ai: bool, dry_run: bool, delay: float, has_more: bool) -> None:
    if use_ai and not dry_run and delay > 0 and has_more:
        time.sleep(delay)


def generate_preset_illustrations(
    mode: str = "auto",
    model: str | None = None,
    dry_run: bool = False,
    project: str | None = None,
    location: str | None = None,
    access_token: str | None = None,
    skip_existing: bool = False,
    delay: float = 0.0,
    img_format: str = "webp",
    token_holder: dict | None = None,
) -> tuple[int, int, list[str]]:
    """Generates themed illustrations for preset decks; returns (generated, skipped, failed_names)."""
    fmt = (img_format or "webp").lower()
    use_ai = bool(project and access_token and mode != "vector")
    generated, failed = 0, []
    pending = [
        spec for spec in _PRESET_SPECS
        if not (skip_existing and os.path.isfile(os.path.join(OUTPUT_DIR, f"{spec[0]}.{fmt}")))
    ]
    skipped = len(_PRESET_SPECS) - len(pending)

    for idx, (filename, category, title, prompt, desc) in enumerate(pending, 1):
        _refresh_token_if_aged(token_holder, use_ai, dry_run)
        t0 = time.monotonic()
        print(f"  [preset {idx}/{len(pending)}] Generating {filename}.{fmt}...", flush=True)
        try:
            generate_named_illustration(
                filename,
                category,
                title,
                prompt,
                description=desc,
                mode=mode,
                model=model,
                dry_run=dry_run,
                project=project,
                location=location,
                access_token=(token_holder or {}).get("token") or access_token,
                img_format=fmt,
                token_holder=token_holder,
            )
            generated += 1
            print(
                f"  [preset {idx}/{len(pending)}] Done {filename}.{fmt} ({time.monotonic() - t0:.1f}s) "
                f"— done: {idx}, remaining: {len(pending) - idx}",
                flush=True,
            )
        except (RuntimeError, OSError, ValueError) as exc:
            failed.append(f"{filename}.{fmt}")
            print(f"  [FAIL] {filename}.{fmt}: {exc}", flush=True)
        _sleep_if_needed(use_ai, dry_run, delay, idx < len(pending))

    print(f"Presets summary: generated={generated}, skipped={skipped}, failed={len(failed)}")
    return generated, skipped, failed


def _parse_id_token(part: str) -> list[int]:
    if "-" in part:
        start_s, end_s = part.split("-", 1)
        start_i, end_i = int(start_s), int(end_s)
        if start_i <= 0 or end_i < start_i:
            raise ValueError(f"Invalid ID range: {part!r}")
        return list(range(start_i, end_i + 1))
    val = int(part)
    if val <= 0:
        raise ValueError(f"Invalid card ID: {part!r}")
    return [val]


def _parse_id_filter(ids_arg: str) -> set[int] | None:
    if not ids_arg:
        return None
    selected: set[int] = set()
    for raw in ids_arg.split(","):
        part = raw.strip()
        if part:
            selected.update(_parse_id_token(part))
    return selected


def _get_localized_field(card: dict, field: str) -> str:
    """Returns localized text from a card JSON field (dict of lang->str or plain str)."""
    if not isinstance(card, dict):
        return ""
    val = card.get(field)
    if isinstance(val, str):
        return val.strip()
    if not isinstance(val, dict):
        return ""
    default_lang = ""
    try:
        from app.config import Config
        default_lang = (Config.DEFAULT_LANGUAGE or "").strip().lower()
    except (ImportError, ValueError):
        default_lang = ""
    if default_lang:
        preferred = val.get(default_lang)
        if isinstance(preferred, str) and preferred.strip():
            return preferred.strip()
    for candidate in val.values():
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
    return ""


def _write_preview_gallery(cards: list[dict], img_format: str = "webp") -> str:
    fmt = (img_format or "webp").lower()
    if fmt not in SUPPORTED_FORMATS:
        raise ValueError(f"Unsupported image format: {img_format!r}")
    back_file = f"card_back.{fmt}" if os.path.isfile(os.path.join(OUTPUT_DIR, f"card_back.{fmt}")) else "card_back.webp"
    html_parts = [
        f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Cutover – Card Illustrations Preview ({len(cards)} cards)</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {{
      margin: 0; padding: 2rem; background: #0b0c10; color: #f5f5f7;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }}
    h1 {{ margin-top: 0; font-size: 1.5rem; }}
    .subtitle {{ color: #a1a1aa; margin-bottom: 1.5rem; }}
    .gallery-grid {{
      display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 1rem;
    }}
    .card-preview {{
      background: #161821; border: 1px solid #2d3345; border-radius: 12px;
      padding: 0.75rem; display: flex; flex-direction: column; align-items: center; text-align: center;
    }}
    .theme-pair {{ display: flex; gap: 0.5rem; }}
    .card-art-frame {{
      width: 110px; height: 70px; display: flex; align-items: center; justify-content: center;
      overflow: hidden; border-radius: 8px;
    }}
    .theme-dark {{ background: #161821; border: 1px solid #2d3345; }}
    .theme-light {{ background: #ffffff; border: 1px solid #cbd5e1; }}
    .card-art-frame img {{ max-height: 100%; max-width: 100%; object-fit: contain; }}
    .card-num {{ margin-top: 0.5rem; font-size: 0.8rem; font-weight: 700; color: #38bdf8; }}
    .card-name {{ font-size: 0.75rem; color: #e2e8f0; margin-top: 0.2rem; line-height: 1.3; }}
  </style>
</head>
<body>
  <h1>Cutover: Card Illustrations Preview ({len(cards)} cards + presets + back)</h1>
  <div class="subtitle">Side-by-side Dark (#161821) &amp; Light (#ffffff) 110x70px frames
    ({TARGET_WIDTH}x{TARGET_HEIGHT} {fmt.upper()}).</div>
  <div class="gallery-grid">
"""
    ]
    for c in cards:
        cid = int(c.get("id", 1))
        safe_title = html.escape(_get_localized_field(c, "title"))
        src = f"images/card_{cid:03d}.{fmt}"
        html_parts.append(
            f'    <div class="card-preview"><div class="theme-pair">'
            f'<div class="card-art-frame theme-dark"><img src="{src}" alt="Card #{cid}" loading="lazy"></div>'
            f'<div class="card-art-frame theme-light"><img src="{src}" alt="Card #{cid}" loading="lazy"></div>'
            f'</div><div class="card-num">#{cid:03d}</div><div class="card-name">{safe_title}</div></div>\n'
        )
    for preset_name, _, preset_title, _, _ in _PRESET_SPECS:
        src = f"images/{preset_name}.{fmt}"
        safe_title = html.escape(preset_title)
        html_parts.append(
            f'    <div class="card-preview"><div class="theme-pair">'
            f'<div class="card-art-frame theme-dark"><img src="{src}" alt="{safe_title}" loading="lazy"></div>'
            f'<div class="card-art-frame theme-light"><img src="{src}" alt="{safe_title}" loading="lazy"></div>'
            f'</div><div class="card-num">{html.escape(preset_name)}</div>'
            f'<div class="card-name">{safe_title}</div></div>\n'
        )
    html_parts.append(
        '    <div class="card-preview"><div class="theme-pair">'
        f'<div class="card-art-frame theme-dark"><img src="images/{back_file}" alt="Card Back" loading="lazy"></div>'
        f'<div class="card-art-frame theme-light"><img src="images/{back_file}" alt="Card Back" loading="lazy"></div>'
        f'</div><div class="card-num">{back_file}</div><div class="card-name">Playing Card Back</div></div>\n'
        "  </div>\n</body>\n</html>\n"
    )
    os.makedirs(os.path.dirname(PREVIEW_PATH), exist_ok=True)
    with open(PREVIEW_PATH, "w", encoding="utf-8") as f:
        f.write("".join(html_parts))
    print(f"Gallery written to {os.path.relpath(PREVIEW_PATH, BASE_DIR)} (--preview)")
    return PREVIEW_PATH


def _build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Generate Cutover card illustrations.")
    parser.add_argument(
        "--cards-json",
        default=DEFAULT_CARDS_JSON_PATH,
        help="Path to cards JSON file (default: app/data/cards.json)",
    )
    parser.add_argument("--mode", choices=("auto", "vertex", "nano-banana", "vector"), default="auto")
    parser.add_argument("--model", default=None)
    parser.add_argument("--format", choices=SUPPORTED_FORMATS, default="webp", dest="img_format")
    parser.add_argument("--ids", default="", help="Comma/range filter, e.g. 1,2,5-10")
    parser.add_argument("--skip-existing", action="store_true")
    parser.add_argument("--presets-only", action="store_true")
    parser.add_argument("--skip-presets", action="store_true")
    parser.add_argument("--delay", type=float, default=2.0, help="Delay in seconds between API calls")
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    return parser


def _load_cards_json(json_path: str = DEFAULT_CARDS_JSON_PATH) -> list[dict]:
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        raise ValueError(f"Cards JSON must be a list of card objects: {json_path}")
    return data


def _partition_pending_cards(
    cards: list[dict],
    selected_ids: set[int] | None,
    skip_existing: bool,
    img_format: str,
) -> tuple[list[tuple[int, dict]], list[tuple[int, dict]], int]:
    selected: list[tuple[int, dict]] = []
    pending: list[tuple[int, dict]] = []
    skipped = 0
    for idx, card in enumerate(cards, 1):
        cid = int(card.get("id", idx))
        if selected_ids is not None and cid not in selected_ids:
            continue
        selected.append((cid, card))
        out_path = os.path.join(OUTPUT_DIR, f"card_{cid:03d}.{img_format}")
        if skip_existing and os.path.isfile(out_path):
            skipped += 1
            continue
        pending.append((cid, card))
    return selected, pending, skipped


def _generate_single_batch_card(
    pos: int,
    total_todo: int,
    cid: int,
    card: dict,
    args: argparse.Namespace,
    ctx: dict,
) -> bool:
    use_ai = ctx["use_ai"]
    token_holder = ctx["token_holder"]
    _refresh_token_if_aged(token_holder, use_ai, args.dry_run)
    title = _get_localized_field(card, "title")
    category = (card.get("category") or "").strip() or _get_localized_field(card, "category_name") or "General"
    image_prompt = (card.get("image_prompt") or "").strip()
    description = _get_localized_field(card, "description")
    t0 = time.monotonic()
    print(f"  [{pos}/{total_todo}] Generating card_{cid:03d}.{args.img_format} ({title})...", flush=True)
    try:
        generate_card_illustration(
            cid,
            category,
            title,
            image_prompt,
            description=description,
            mode=args.mode,
            model=ctx["model"],
            dry_run=args.dry_run,
            project=ctx["project"] if use_ai else None,
            location=ctx["location"] if use_ai else None,
            access_token=token_holder["token"] if use_ai else None,
            img_format=args.img_format,
            token_holder=token_holder if use_ai else None,
        )
        print(
            f"  [{pos}/{total_todo}] Done card_{cid:03d}.{args.img_format} ({time.monotonic() - t0:.1f}s) "
            f"— done: {pos}, remaining: {total_todo - pos}",
            flush=True,
        )
        return True
    except (RuntimeError, OSError, ValueError) as exc:
        print(f"  [FAIL] card_{cid:03d}.{args.img_format}: {exc}", flush=True)
        return False


def _run_card_batch(
    cards: list[dict],
    selected_ids: set[int] | None,
    args: argparse.Namespace,
    ctx: dict,
) -> tuple[int, int, list[str]]:
    selected, pending, skipped = _partition_pending_cards(cards, selected_ids, args.skip_existing, args.img_format)
    total_todo = len(pending)
    print(
        f"Cards queued: {total_todo} to generate, {skipped} skipped "
        f"(selected: {len(selected)}/{len(cards)})",
        flush=True,
    )
    generated, failed = 0, []
    for pos, (cid, card) in enumerate(pending, 1):
        if _generate_single_batch_card(pos, total_todo, cid, card, args, ctx):
            generated += 1
        else:
            failed.append(f"card_{cid:03d}.{args.img_format}")
        _sleep_if_needed(ctx["use_ai"], args.dry_run, args.delay, pos < total_todo)
    return generated, skipped, failed


def _parse_cli_args(argv) -> tuple[argparse.Namespace, set[int] | None]:
    parser = _build_arg_parser()
    args = parser.parse_args(argv)
    if not math.isfinite(args.delay) or args.delay < 0:
        parser.error("--delay must be >= 0")
    try:
        return args, _parse_id_filter(args.ids)
    except ValueError as exc:
        parser.error(str(exc))


def _run_presets_batch(args: argparse.Namespace, ctx: dict) -> tuple[int, int, list[str]]:
    use_ai = ctx["use_ai"]
    return generate_preset_illustrations(
        mode=args.mode,
        model=ctx["model"],
        dry_run=args.dry_run,
        project=ctx["project"] if use_ai else None,
        location=ctx["location"] if use_ai else None,
        access_token=ctx["token_holder"]["token"] if use_ai else None,
        skip_existing=args.skip_existing,
        delay=args.delay,
        img_format=args.img_format,
        token_holder=ctx["token_holder"] if use_ai else None,
    )


def main(argv=None):
    args, selected_ids = _parse_cli_args(argv)
    cards = _load_cards_json(args.cards_json)
    model = args.model or get_default_image_model()
    use_ai, project, location, access_token = resolve_vertex_credentials(args.mode, dry_run=args.dry_run)
    print(
        f"Illustration mode: {'vertex' if use_ai else 'vector'} "
        f"(model={model}, format={args.img_format}, project={project or '-'}, "
        f"location={location or '-'}, frame={TARGET_WIDTH}x{TARGET_HEIGHT})"
    )

    ctx = {
        "use_ai": use_ai,
        "model": model,
        "project": project,
        "location": location,
        "token_holder": {"token": access_token, "fetched_at": time.monotonic()},
    }
    total_gen, total_skip, all_failed = (
        (0, 0, []) if args.presets_only else _run_card_batch(cards, selected_ids, args, ctx)
    )

    if not args.skip_presets and selected_ids is None:
        p_gen, p_skip, p_fail = _run_presets_batch(args, ctx)
        total_gen += p_gen
        total_skip += p_skip
        all_failed.extend(p_fail)

    if args.preview:
        _write_preview_gallery(cards, img_format=args.img_format)

    print(f"Summary: generated={total_gen}, skipped={total_skip}, failed={len(all_failed)} {all_failed}")
    if all_failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
