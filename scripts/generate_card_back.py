#!/usr/bin/env python3
"""
Generate an authentic, rotationally-symmetric playing card back for Cutover.
Creates card_assets/images/card_back.webp (384x538) via Google Cloud Vertex AI
(Gemini image generation using ADC / gcloud OAuth2) when configured, with an
offline high-precision Pillow geometric fallback.
"""
import argparse
import math
import os
import sys
from PIL import Image, ImageDraw, ImageOps

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_BASE_DIR = os.path.dirname(_SCRIPT_DIR)
if _BASE_DIR not in sys.path:
    sys.path.insert(0, _BASE_DIR)

from scripts.generate_card_illustrations import (  # noqa: E402
    SUPPORTED_FORMATS,
    _floodfill_exterior,
    call_nano_banana,
    get_default_image_model,
    resolve_vertex_credentials,
    save_optimized_image,
)

OUTPUT_PATH = os.path.join(_BASE_DIR, "card_assets", "images", "card_back.webp")
TARGET_W = 384
TARGET_H = 538


def build_card_back_prompt() -> str:
    """Builds a Nano Banana prompt for Cutover's symmetric playing card back."""
    return (
        "Design a luxurious, rotationally-symmetric (180-degree) vertical playing card back "
        "for an enterprise cybersecurity & cloud migration strategy card game called Cutover.\n"
        "Theme & Color Palette:\n"
        "- Deep midnight navy-slate background (#0F172A and #161821) matching a modern dark UI.\n"
        "- Crisp sky-blue (#38BDF8), deep ocean blue (#0284C7), and subtle indigo (#8B89FF) geometric accents.\n"
        "Composition & Details:\n"
        "- Fine double-lined rounded outer border with symmetric corner node ornaments.\n"
        "- Subtle repeating geometric diamond and circuit-trace lattice across the background.\n"
        "- Centered symmetric circular medallion containing a sleek dark-slate & sky-blue cyber shield "
        "bisected by a glowing diagonal cutover laser beam.\n"
        "- Edge-to-edge full-bleed rectangular artwork filling 100% of the canvas to all four sharp corners.\n"
        "- Strictly NO white background, NO white corners, NO outer drop shadow, NO rounded card cutout.\n"
        "- Strictly NO text, NO words, NO letters, NO numbers, NO watermarks."
    )


def _generate_card_back_vector(step: int = 36) -> Image.Image:
    """Offline Pillow fallback rendering Cutover's geometric symmetric card back."""
    width = 750
    height = 1050
    im = Image.new("RGBA", (width, height), (15, 23, 42, 255))  # #0f172a
    draw = ImageDraw.Draw(im)

    margin = 32
    inner_margin = 48
    draw.rounded_rectangle(
        [margin, margin, width - margin, height - margin],
        radius=28,
        outline=(56, 189, 248, 200),
        width=4,
    )
    draw.rounded_rectangle(
        [inner_margin, inner_margin, width - inner_margin, height - inner_margin],
        radius=20,
        outline=(148, 163, 184, 120),
        width=2,
    )

    pattern_box = [inner_margin + 12, inner_margin + 12, width - inner_margin - 12, height - inner_margin - 12]
    for x in range(pattern_box[0], pattern_box[2] + step, step):
        for y in range(pattern_box[1], pattern_box[3] + step, step):
            d = 12
            draw.polygon(
                [(x, y - d), (x + d, y), (x, y + d), (x - d, y)],
                outline=(30, 58, 138, 140),
                fill=(17, 24, 39, 180),
            )
            draw.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(56, 189, 248, 100))

    corner_inset = 72
    corners = [
        (corner_inset, corner_inset),
        (width - corner_inset, corner_inset),
        (corner_inset, height - corner_inset),
        (width - corner_inset, height - corner_inset),
    ]
    for cx, cy in corners:
        draw.ellipse([cx - 16, cy - 16, cx + 16, cy + 16], outline=(56, 189, 248, 220), width=2)
        draw.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(14, 165, 233, 200))

    center_x = width // 2
    center_y = height // 2

    num_rays = 32
    for i in range(num_rays):
        angle = (i * 2 * math.pi) / num_rays
        x1 = center_x + 120 * math.cos(angle)
        y1 = center_y + 120 * math.sin(angle)
        x2 = center_x + 145 * math.cos(angle)
        y2 = center_y + 145 * math.sin(angle)
        draw.line([(x1, y1), (x2, y2)], fill=(56, 189, 248, 160), width=2)

    draw.ellipse(
        [center_x - 110, center_y - 110, center_x + 110, center_y + 110],
        fill=(15, 23, 42, 255),
        outline=(56, 189, 248, 255),
        width=4,
    )
    draw.ellipse([center_x - 96, center_y - 96, center_x + 96, center_y + 96], outline=(148, 163, 184, 180), width=2)

    shield_pts = [
        (center_x, center_y - 65),
        (center_x + 48, center_y - 45),
        (center_x + 40, center_y + 25),
        (center_x, center_y + 65),
        (center_x - 40, center_y + 25),
        (center_x - 48, center_y - 45),
    ]
    draw.polygon(shield_pts, fill=(30, 41, 59, 255), outline=(51, 65, 85, 255), width=3)

    right_wing = [
        (center_x, center_y - 56),
        (center_x + 40, center_y - 38),
        (center_x + 32, center_y + 20),
        (center_x, center_y + 54),
    ]
    draw.polygon(right_wing, fill=(2, 132, 199, 255))
    draw.line([center_x - 38, center_y + 35, center_x + 38, center_y - 35], fill=(56, 189, 248, 255), width=7)
    draw.ellipse([center_x - 10, center_y - 10, center_x + 10, center_y + 10], fill=(248, 250, 252, 255))
    draw.ellipse([center_x - 5, center_y - 5, center_x + 5, center_y + 5], fill=(2, 132, 199, 255))

    for y_ribbon in (center_y - 220, center_y + 220):
        box_w, box_h = 260, 44
        bx1, by1 = center_x - box_w // 2, y_ribbon - box_h // 2
        bx2, by2 = center_x + box_w // 2, y_ribbon + box_h // 2
        draw.rounded_rectangle(
            [bx1, by1, bx2, by2],
            radius=10,
            fill=(15, 23, 42, 240),
            outline=(56, 189, 248, 200),
            width=2,
        )
        draw.line([bx1 + 24, y_ribbon, bx2 - 24, y_ribbon], fill=(56, 189, 248, 180), width=3)
        for dx in (-70, 0, 70):
            draw.ellipse([center_x + dx - 5, y_ribbon - 5, center_x + dx + 5, y_ribbon + 5], fill=(248, 250, 252, 230))

    return im.resize((TARGET_W, TARGET_H), Image.Resampling.LANCZOS)


def _clean_white_corners(img: Image.Image) -> Image.Image:
    """Clears near-white corner triangles if an AI-generated card back has rounded cutout corners."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w == 0 or h == 0:
        return rgba
    pixels = rgba.load()
    corners = (pixels[0, 0], pixels[w - 1, 0], pixels[0, h - 1], pixels[w - 1, h - 1])
    if any(min(c[0], c[1], c[2]) > 210 for c in corners):
        _floodfill_exterior(rgba, (255, 255, 255), tolerance=45, feather=18)
    return rgba


def _resolve_output_path(img_format: str | None) -> tuple[str, str]:
    """Resolves output path and normalized format ('webp' or 'png') for card back generation."""
    if img_format is None:
        ext = os.path.splitext(OUTPUT_PATH)[1].lstrip(".").lower()
        fmt = ext if ext in SUPPORTED_FORMATS else "png"
        return OUTPUT_PATH, fmt
    fmt = img_format.lower()
    if fmt not in SUPPORTED_FORMATS:
        raise ValueError(f"Unsupported image format: {img_format!r} (expected one of {SUPPORTED_FORMATS})")
    stem = os.path.splitext(OUTPUT_PATH)[0]
    return f"{stem}.{fmt}", fmt


def generate_card_back(
    step: int = 36,
    mode: str = "auto",
    model: str | None = None,
    dry_run: bool = False,
    img_format: str | None = None,
) -> str:
    """Generates card_assets/images/card_back.{webp,png} (384x538) via Vertex AI or Pillow fallback."""
    out_path, fmt = _resolve_output_path(img_format)
    out_name = os.path.basename(out_path)
    resolved_model = model or get_default_image_model()
    use_ai, project, location, access_token = resolve_vertex_credentials(mode, dry_run=dry_run)

    if use_ai:
        prompt = build_card_back_prompt()
        if dry_run:
            print(f"[DRY-RUN] {out_name} -> vertex({project}/{location}) model={resolved_model}\n{prompt}")
            return out_path
        raw_img = call_nano_banana(
            prompt,
            project=project,
            location=location,
            access_token=access_token,
            model=resolved_model,
            aspect_ratio="3:4",
        )
        fitted = ImageOps.fit(raw_img, (TARGET_W, TARGET_H), method=Image.Resampling.LANCZOS)
        im_final = _clean_white_corners(fitted)
    else:
        if dry_run:
            print(f"[DRY-RUN] {out_name} -> offline vector fallback ({TARGET_W}x{TARGET_H}, format={fmt})")
            return out_path
        im_final = _generate_card_back_vector(step=step)

    save_optimized_image(im_final, out_path, colors=256)
    print(f"Card back generated successfully at {out_path} ({TARGET_W}x{TARGET_H}, format={fmt})")
    return out_path


def main(argv=None):
    parser = argparse.ArgumentParser(description="Generate Cutover playing card back.")
    parser.add_argument("--mode", choices=("auto", "vertex", "nano-banana", "vector"), default="auto")
    parser.add_argument("--model", default=None)
    parser.add_argument("--format", choices=SUPPORTED_FORMATS, default="webp", dest="img_format")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    generate_card_back(mode=args.mode, model=args.model, dry_run=args.dry_run, img_format=args.img_format)


if __name__ == "__main__":
    main()
