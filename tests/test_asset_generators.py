"""Unit tests for card back and illustration generator scripts."""
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
from unittest.mock import MagicMock, patch

try:
    from PIL import Image, ImageDraw
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

from scripts import generate_card_back, generate_card_illustrations


class TestCardBackGenerator(unittest.TestCase):
    """Tests vector rendering, CLI options, and helper validation in scripts/generate_card_back.py."""

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_generate_card_back_vector_formats_and_cli(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            orig_back_path = generate_card_back.OUTPUT_PATH
            try:
                generate_card_back.OUTPUT_PATH = os.path.join(tmp_dir, "card_back.png")
                generate_card_back.generate_card_back(step=250, mode="vector")
                self.assertTrue(os.path.exists(generate_card_back.OUTPUT_PATH))
                with Image.open(generate_card_back.OUTPUT_PATH) as back_im:
                    self.assertEqual(back_im.size, (384, 538))

                out_webp = generate_card_back.generate_card_back(step=250, mode="vector", img_format="webp")
                self.assertTrue(out_webp.endswith("card_back.webp"))
                self.assertTrue(os.path.exists(out_webp))
                with Image.open(out_webp) as webp_im:
                    self.assertEqual(webp_im.format, "WEBP")
                    self.assertEqual(webp_im.size, (384, 538))

                generate_card_back.main(["--mode", "vector", "--format", "png"])
                self.assertTrue(os.path.exists(os.path.join(tmp_dir, "card_back.png")))
            finally:
                generate_card_back.OUTPUT_PATH = orig_back_path

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_card_back_dry_run_corner_cleanup_and_invalid_format(self):
        im_back = generate_card_back._generate_card_back_vector(step=36)
        self.assertEqual(im_back.size, (384, 538))
        self.assertEqual(generate_card_back._clean_white_corners(Image.new("RGBA", (0, 0))).size, (0, 0))
        self.assertEqual(
            generate_card_back._clean_white_corners(Image.new("RGBA", (10, 10), (10, 10, 10, 255))).size,
            (10, 10),
        )
        with self.assertRaises(ValueError):
            generate_card_back._resolve_output_path("bmp")

        with tempfile.TemporaryDirectory() as tmp_dir:
            out = os.path.join(tmp_dir, "back.webp")
            with patch.object(generate_card_back, "_resolve_output_path", return_value=(out, "webp")), patch(
                "builtins.print"
            ):
                self.assertEqual(generate_card_back.generate_card_back(mode="vector", dry_run=True), out)
        with patch("builtins.print"):
            generate_card_back.generate_card_back(dry_run=True)


class TestCardIllustrationGenerator(unittest.TestCase):
    """Tests illustration generation, Vertex AI helpers, chroma-key processing, and CLI paths."""

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_vector_illustration_webp_png_and_all_category_themes(self):
        themes = generate_card_illustrations.load_category_themes()
        sample_cats = list(themes.keys())
        self.assertGreater(len(sample_cats), 0)

        with tempfile.TemporaryDirectory() as tmp_dir:
            orig_ill_dir = generate_card_illustrations.OUTPUT_DIR
            try:
                generate_card_illustrations.OUTPUT_DIR = tmp_dir
                out_webp = generate_card_illustrations.generate_card_illustration(
                    1, sample_cats[0], "Compromised Credentials", "credential leak", mode="vector"
                )
                self.assertTrue(out_webp.endswith(".webp"))
                with Image.open(out_webp) as ill_im:
                    self.assertEqual(ill_im.size, (330, 210))
                    self.assertEqual(ill_im.convert("RGBA").getpixel((0, 0))[3], 0)

                out_png = generate_card_illustrations.generate_card_illustration(
                    2, sample_cats[0], "Compromised Credentials", "credential leak", mode="vector", img_format="png"
                )
                self.assertTrue(out_png.endswith(".png"))
                with Image.open(out_png) as png_im:
                    self.assertEqual(png_im.mode, "P")
                    self.assertEqual(png_im.size, (330, 210))
                    self.assertEqual(png_im.convert("RGBA").getpixel((0, 0))[3], 0)

                for idx, cat in enumerate(sample_cats, 1):
                    out_p = os.path.join(tmp_dir, f"c_{idx}.webp")
                    res_p = generate_card_illustrations.generate_card_illustration(
                        idx, cat, f"Title {idx}", "cloud lock", out_p, mode="vector", img_format="webp"
                    )
                    self.assertTrue(os.path.isfile(res_p))
            finally:
                generate_card_illustrations.OUTPUT_DIR = orig_ill_dir

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_nano_banana_illustration_and_back_pipeline(self):
        themes = generate_card_illustrations.load_category_themes()
        ai_cat = "Deep AI & Autonomy" if "Deep AI & Autonomy" in themes else next(iter(themes))
        prompt_text = generate_card_illustrations.build_illustration_prompt(
            ai_cat,
            "Prompt Injection",
            "Malicious instructions hidden in uploaded files.",
            "malicious code inside a document",
            themes[ai_cat],
        )
        self.assertIn("malicious code inside a document", prompt_text)
        self.assertNotIn("Card Title:", prompt_text)
        self.assertNotIn("Risk Scenario:", prompt_text)
        self.assertIn("#00FF00", prompt_text)

        fake_ai_ill = Image.new("RGBA", (600, 400), (0, 255, 0, 255))
        draw = ImageDraw.Draw(fake_ai_ill)
        draw.rectangle([180, 100, 420, 300], fill=(56, 189, 248, 255))
        draw.rectangle([240, 140, 360, 260], fill=(30, 41, 59, 255))

        fake_ai_back = Image.new("RGBA", (600, 800), (15, 23, 42, 255))
        bdraw = ImageDraw.Draw(fake_ai_back)
        bdraw.rectangle([0, 0, 20, 20], fill=(255, 255, 255, 255))

        with tempfile.TemporaryDirectory() as tmp_dir:
            orig_back_path = generate_card_back.OUTPUT_PATH
            orig_ill_dir = generate_card_illustrations.OUTPUT_DIR
            try:
                generate_card_illustrations.OUTPUT_DIR = tmp_dir
                generate_card_back.OUTPUT_PATH = os.path.join(tmp_dir, "card_back.png")
                p_ill_creds = patch(
                    "scripts.generate_card_illustrations.resolve_vertex_credentials",
                    return_value=(True, "test-project", "global", "test-token"),
                )
                p_back_creds = patch(
                    "scripts.generate_card_back.resolve_vertex_credentials",
                    return_value=(True, "test-project", "global", "test-token"),
                )
                with p_ill_creds, patch(
                    "scripts.generate_card_illustrations.call_nano_banana", return_value=fake_ai_ill
                ), p_back_creds, patch("scripts.generate_card_back.call_nano_banana", return_value=fake_ai_back):
                    out_ill = generate_card_illustrations.generate_card_illustration(
                        14,
                        ai_cat,
                        "Prompt Injection",
                        "malicious code inside document",
                        description="Malicious instructions hidden in uploaded files.",
                        mode="vertex",
                    )
                    with Image.open(out_ill) as res_ill:
                        self.assertEqual(res_ill.size, (330, 210))
                        rgba_ill = res_ill.convert("RGBA")
                        self.assertEqual(rgba_ill.getpixel((0, 0))[3], 0)
                        self.assertEqual(rgba_ill.getpixel((165, 105))[3], 255)

                    out_back = generate_card_back.generate_card_back(mode="vertex")
                    with Image.open(out_back) as res_back:
                        self.assertEqual(res_back.mode, "P")
                        self.assertEqual(res_back.size, (384, 538))
                        self.assertEqual(res_back.convert("RGBA").getpixel((0, 0))[3], 0)
            finally:
                generate_card_back.OUTPUT_PATH = orig_back_path
                generate_card_illustrations.OUTPUT_DIR = orig_ill_dir

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_vertex_ai_endpoint_headers_and_retries(self):
        buf = io.BytesIO()
        Image.new("RGBA", (8, 8), (56, 189, 248, 255)).save(buf, format="PNG")
        b64_img = base64.b64encode(buf.getvalue()).decode("ascii")

        fake_resp = MagicMock(status=200)
        fake_resp.read.return_value = json.dumps(
            {"candidates": [{"content": {"parts": [{"inlineData": {"data": b64_img}}]}}]}
        ).encode("utf-8")

        fake_conn = MagicMock()
        fake_conn.getresponse.return_value = fake_resp

        with patch("http.client.HTTPSConnection", return_value=fake_conn) as mock_https:
            img = generate_card_illustrations.call_nano_banana(
                "test prompt",
                project="example-project-id",
                location="global",
                access_token="ya29.test",
                model="gemini-3-pro-image",
            )
            self.assertEqual(img.size, (8, 8))
            mock_https.assert_called_once_with("aiplatform.googleapis.com", timeout=180)
            method, endpoint = fake_conn.request.call_args[0]
            headers = fake_conn.request.call_args[1]["headers"]
            self.assertEqual(method, "POST")
            self.assertEqual(
                endpoint,
                "/v1/projects/example-project-id/locations/global/"
                "publishers/google/models/gemini-3-pro-image:generateContent",
            )
            self.assertEqual(headers["Authorization"], "Bearer ya29.test")
            self.assertEqual(headers["x-goog-user-project"], "example-project-id")

        # Parameter validation guards
        for bad_kwargs in (
            {"model": "bad model!", "project": "proj", "location": "global", "access_token": "tok"},
            {"model": "..", "project": "proj", "location": "global", "access_token": "tok"},
            {"project": "", "location": "global", "access_token": "tok"},
            {"project": "..", "location": "global", "access_token": "tok"},
            {"project": "proj", "location": "BAD!", "access_token": "tok"},
            {"project": "proj", "location": "-bad", "access_token": "tok"},
        ):
            with self.assertRaises(ValueError):
                generate_card_illustrations.call_nano_banana("p", **bad_kwargs)
        with self.assertRaises(RuntimeError):
            generate_card_illustrations.call_nano_banana("p", project="proj", location="global", access_token="")

        # HTTP 401 refresh + retry success
        resp_401 = MagicMock(status=401)
        resp_401.read.return_value = b"unauthorized"
        fake_conn_401 = MagicMock()
        fake_conn_401.getresponse.side_effect = [resp_401, fake_resp]
        holder = {"token": "old-tok", "fetched_at": 0.0}
        with patch("http.client.HTTPSConnection", return_value=fake_conn_401), patch(
            "scripts.generate_card_illustrations.get_gcp_access_token", return_value="new-tok"
        ):
            refreshed = generate_card_illustrations.call_nano_banana(
                "p",
                project="example-project-id",
                location="global",
                access_token="old-tok",
                token_holder=holder,
            )
            self.assertEqual(refreshed.size, (8, 8))
            self.assertEqual(holder["token"], "new-tok")

        # HTTP 401 final attempt raises RuntimeError
        fake_conn_fail = MagicMock()
        fake_conn_fail.getresponse.return_value = resp_401
        with patch("http.client.HTTPSConnection", return_value=fake_conn_fail):
            with self.assertRaises(RuntimeError) as ctx:
                generate_card_illustrations.call_nano_banana(
                    "p", project="example-project-id", location="global", access_token="expired-tok", max_retries=1
                )
        self.assertIn("HTTP 401", str(ctx.exception))

        # HTTP 429 retry exhaustion & transient OSError retry recovery
        resp_429 = MagicMock(status=429)
        resp_429.read.return_value = b"rate limited"
        fake_conn_429 = MagicMock()
        fake_conn_429.getresponse.return_value = resp_429
        with patch("http.client.HTTPSConnection", return_value=fake_conn_429), patch("time.sleep"):
            with self.assertRaises(RuntimeError):
                generate_card_illustrations.call_nano_banana(
                    "p", project="proj", location="global", access_token="tok", max_retries=2
                )

        conn_retry = MagicMock()
        conn_retry.getresponse.side_effect = [OSError("transient"), fake_resp]
        with patch("http.client.HTTPSConnection", return_value=conn_retry), patch("time.sleep"):
            im_ret = generate_card_illustrations.call_nano_banana(
                "p", project="proj", location="global", access_token="tok", max_retries=2
            )
            self.assertEqual(im_ret.size, (8, 8))

        # Invalid inline response payloads
        with self.assertRaises(RuntimeError):
            generate_card_illustrations._extract_inline_image(
                json.dumps({"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}).encode("utf-8")
            )
        with self.assertRaises(RuntimeError):
            generate_card_illustrations._extract_inline_image(b'{"candidates":[{"content":{"parts":[]}}]}')

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_threat_glyph_motifs_and_wcag_palette_contrast(self):
        motifs = [
            ("split", "split migration cutover"),
            ("progress", "loading bar latency"),
            ("shield", "cyber shield defense"),
            ("neural", "neural agent robot brain"),
            ("lock", "credential padlock key lock"),
            ("server", "cloud database server rack"),
            ("coin", "cloud cost money coin budget"),
            ("default", "standard architecture system gear"),
        ]
        im = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
        draw = ImageDraw.Draw(im)
        for name, prompt in motifs:
            generate_card_illustrations.draw_threat_glyph(
                draw, 200, 200, 80, name, prompt, generate_card_illustrations.DEFAULT_THEME
            )

        self.assertEqual(generate_card_illustrations._get_threat_motif("cost bill money", "budget"), "coin")
        c_fg = (56, 189, 248, 255)
        c_bg = (15, 23, 42, 255)
        c_none = (0, 0, 0, 0)
        generate_card_illustrations._draw_currency_token(draw, 165, 105, c_fg, c_fg, c_bg, c_none)
        generate_card_illustrations._draw_default_gear(draw, 165, 105, c_fg, c_fg, c_fg, c_bg, c_none)
        themes = generate_card_illustrations.load_category_themes()
        first_cat = next(iter(themes))
        generate_card_illustrations.draw_threat_glyph(
            draw, 165, 105, 60, "Token Budget Overrun", "cloud cost billing", themes[first_cat]
        )
        generate_card_illustrations.draw_threat_glyph(
            draw, 165, 105, 60, "Revenue Loss", "coin", themes[first_cat]
        )

        # Dual-theme WCAG 1.4.11 (>= 3.0:1) contrast check for configured category themes
        def _rel_lum(rgb):
            vals = []
            for c in rgb:
                s = c / 255.0
                vals.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
            return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2]

        def _contrast(rgb1, rgb2):
            l1, l2 = _rel_lum(rgb1), _rel_lum(rgb2)
            return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)

        with open(generate_card_illustrations.CATEGORY_META_PATH, "r", encoding="utf-8") as f:
            meta_cats = [k for k in json.load(f).keys() if k in themes]
        self.assertGreater(len(meta_cats), 0)
        for cat in meta_cats:
            accent_rgb = themes[cat]["accent"]
            self.assertGreaterEqual(_contrast(accent_rgb, (22, 24, 33)), 3.0, f"{cat} dark contrast")
            self.assertGreaterEqual(_contrast(accent_rgb, (255, 255, 255)), 3.0, f"{cat} light contrast")

        prompt = generate_card_illustrations.build_illustration_prompt(first_cat, "T", "D", "P", themes[first_cat])
        self.assertIn("#64748B", prompt)
        self.assertNotIn("#334155", prompt)
        self.assertIn("NO punctuation marks", prompt)

        for cat_name, palette in themes.items():
            for role, rgb in palette.items():
                self.assertEqual(
                    generate_card_illustrations._despill_pixel(*rgb, 255),
                    (*rgb, 255),
                    f"{cat_name}.{role}",
                )
        self.assertEqual(generate_card_illustrations._despill_pixel(0, 255, 0, 255), (0, 0, 0, 0))

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_chroma_key_despill_crop_and_webp_quantization(self):
        self.assertEqual(generate_card_illustrations._hex_to_rgb("#12345", (1, 2, 3)), (1, 2, 3))
        empty_img = Image.new("RGBA", (0, 0))
        self.assertEqual(generate_card_illustrations._remove_solid_background(empty_img).size, (0, 0))

        # Feathering + despill edge pixel handling
        img = Image.new("RGBA", (6, 6), (0, 255, 0, 255))
        px = img.load()
        px[2, 2] = (10, 240, 10, 255)
        px[3, 3] = (40, 210, 40, 200)
        px[4, 4] = (20, 190, 20, 255)
        self.assertEqual(
            generate_card_illustrations._remove_solid_background(img, tolerance=10, feather=40).mode,
            "RGBA",
        )
        self.assertEqual(generate_card_illustrations._despill_edge_pixel(0, 0, 0, 0), (0, 0, 0, 0))
        self.assertEqual(generate_card_illustrations._despill_edge_pixel(10, 100, 20, 200), (10, 20, 20, 200))

        # Enclosed green hole clearing, speck cropping, and QC validation
        chroma_im = Image.new("RGBA", (400, 260), (0, 255, 0, 255))
        cd = ImageDraw.Draw(chroma_im)
        cd.rectangle([100, 50, 300, 210], fill=(30, 41, 59, 255))
        cd.rectangle([170, 100, 230, 160], fill=(0, 255, 0, 255))
        cleaned = generate_card_illustrations._remove_solid_background(chroma_im)
        self.assertEqual(cleaned.getpixel((200, 130))[3], 0)
        self.assertEqual(cleaned.getpixel((120, 80))[3], 255)
        cleaned.putpixel((2, 2), (0, 0, 0, 2))
        fitted = generate_card_illustrations._fit_to_card_frame(cleaned, 330, 210)
        self.assertTrue(generate_card_illustrations._validate_transparent_illustration(fitted)[0])

        opaque_img = Image.new("RGBA", (330, 210), (255, 255, 255, 255))
        self.assertFalse(generate_card_illustrations._validate_transparent_illustration(opaque_img)[0])
        bad_box = Image.new("RGBA", (330, 210), (24, 36, 58, 255))
        for pt in ((0, 0), (329, 0), (0, 209), (329, 209)):
            bad_box.putpixel(pt, (0, 0, 0, 0))
        self.assertFalse(generate_card_illustrations._validate_transparent_illustration(bad_box)[0])

        # Chroma holes and non-green solid backgrounds
        im_chroma = Image.new("RGBA", (4, 4), (0, 255, 0, 255))
        im_chroma.putpixel((0, 0), (10, 200, 10, 128))
        im_chroma.putpixel((0, 1), (10, 200, 10, 255))
        im_chroma.putpixel((1, 1), (20, 30, 40, 255))
        generate_card_illustrations._clear_chroma_holes_and_despill(im_chroma)
        self.assertEqual(im_chroma.getpixel((2, 2))[3], 0)
        self.assertEqual(
            generate_card_illustrations._remove_solid_background(Image.new("RGBA", (20, 20), (30, 40, 50, 255))).size,
            (20, 20),
        )
        white_bg = Image.new("RGBA", (20, 20), (250, 250, 250, 255))
        self.assertEqual(
            generate_card_illustrations._remove_solid_background(white_bg).size,
            (20, 20),
        )
        self.assertEqual(
            generate_card_illustrations._fit_to_card_frame(Image.new("RGBA", (10, 10), (0, 0, 0, 0))).size,
            (generate_card_illustrations.TARGET_WIDTH, generate_card_illustrations.TARGET_HEIGHT),
        )
        self.assertEqual(
            generate_card_illustrations._fit_to_card_frame(
                Image.new("RGBA", (10, 10), (1, 2, 3, 255)), target_w=0, target_h=0
            ).size,
            (0, 0),
        )

        # Transparent RGB zeroing + VP8L quantization + PNG output
        chroma = Image.new("RGBA", (200, 140), (0, 255, 0, 255))
        cd2 = ImageDraw.Draw(chroma)
        cd2.rectangle([50, 30, 150, 110], fill=(56, 189, 248, 255))
        fitted2 = generate_card_illustrations._fit_to_card_frame(
            generate_card_illustrations._remove_solid_background(chroma), 330, 210
        )
        generate_card_illustrations._despill_semi_edges(fitted2)
        px2 = fitted2.load()
        for y in range(210):
            for x in range(330):
                r, g, b, a = px2[x, y]
                if a == 0:
                    self.assertEqual((r, g, b, a), (0, 0, 0, 0))
                elif a < 245:
                    self.assertLessEqual(g, max(r, b))

        with tempfile.TemporaryDirectory() as tmp_dir:
            webp_path = os.path.join(tmp_dir, "quantized.webp")
            raw_webp_path = os.path.join(tmp_dir, "raw.webp")
            png_path = os.path.join(tmp_dir, "out.png")
            generate_card_illustrations.save_optimized_image(fitted2, webp_path)
            generate_card_illustrations.save_optimized_image(fitted2, png_path)
            fitted2.save(raw_webp_path, format="WEBP", lossless=True, method=6)
            self.assertTrue(os.path.exists(png_path))
            with open(webp_path, "rb") as f:
                hdr = f.read(25)
            self.assertEqual(hdr[12:16], b"VP8L")
            self.assertEqual((int.from_bytes(hdr[21:25], "little") >> 28) & 1, 1)
            with Image.open(webp_path) as wim:
                rgba = wim.convert("RGBA")
                for corner in ((0, 0), (329, 0), (0, 209), (329, 209)):
                    self.assertEqual(rgba.getpixel(corner), (0, 0, 0, 0))
            self.assertLessEqual(os.path.getsize(webp_path), os.path.getsize(raw_webp_path))

    def test_gcloud_dotenv_adc_credentials_and_retry_helpers(self):
        mock_proc = MagicMock(returncode=0, stdout="tok123\n", stderr="")
        with patch("subprocess.run", return_value=mock_proc):
            self.assertEqual(generate_card_illustrations._run_gcloud(["auth", "print-access-token"]), "tok123")
            self.assertEqual(generate_card_illustrations.get_gcp_access_token(), "tok123")

        mock_fail = MagicMock(returncode=1, stdout="", stderr="err")
        with patch("subprocess.run", return_value=mock_fail):
            self.assertEqual(generate_card_illustrations._run_gcloud(["config", "list"]), "")
            self.assertEqual(generate_card_illustrations.get_gcp_access_token(), "")

        with patch("subprocess.run", side_effect=FileNotFoundError()):
            self.assertEqual(generate_card_illustrations._run_gcloud(["version"]), "")
        with patch("subprocess.run", side_effect=subprocess.TimeoutExpired("gcloud", 1)):
            self.assertEqual(generate_card_illustrations._run_gcloud(["version"]), "")
        with patch.object(generate_card_illustrations.shutil, "which", return_value=None):
            self.assertEqual(generate_card_illustrations._run_gcloud(["config", "get-value", "project"]), "")
        with patch.object(generate_card_illustrations.shutil, "which", return_value="/usr/bin/gcloud"), patch.object(
            generate_card_illustrations.subprocess, "run", side_effect=OSError("fail")
        ):
            self.assertEqual(generate_card_illustrations._run_gcloud(["config"]), "")

        with patch.dict(os.environ, {"GOOGLE_CLOUD_ACCESS_TOKEN": "env_tok_123"}):
            self.assertEqual(generate_card_illustrations.get_gcp_access_token(), "env_tok_123")
            self.assertFalse(generate_card_illustrations._try_refresh_auth_header({}, None))

        with patch.dict(os.environ, {"GOOGLE_CLOUD_ACCESS_TOKEN": ""}), patch.object(
            generate_card_illustrations, "get_gcp_access_token", return_value=""
        ):
            self.assertFalse(generate_card_illustrations._try_refresh_auth_header({}, None))
        with patch.dict(os.environ, {"GOOGLE_CLOUD_ACCESS_TOKEN": ""}), patch.object(
            generate_card_illustrations, "get_gcp_access_token", return_value="fresh_tok"
        ):
            self.assertTrue(generate_card_illustrations._try_refresh_auth_header({}, None))

        # google.auth ADC fallback
        fake_creds = MagicMock(token="tok_adc")
        fake_gauth = MagicMock()
        fake_gauth.default.return_value = (fake_creds, "proj")
        mod_patch = {
            "google.auth": fake_gauth,
            "google.auth.transport.requests": MagicMock(),
            "google": MagicMock(auth=fake_gauth),
        }
        with patch.dict(os.environ, {"GOOGLE_CLOUD_ACCESS_TOKEN": ""}), patch.dict(sys.modules, mod_patch):
            self.assertEqual(generate_card_illustrations.get_gcp_access_token(), "tok_adc")

        with patch.dict(os.environ, {"GCP_PROJECT_ID": "proj-1", "GCP_LOCATION": "us-central1"}):
            with patch.object(generate_card_illustrations, "get_gcp_access_token", return_value="tok"):
                ok, proj, loc, tok = generate_card_illustrations.resolve_vertex_credentials("imagen", dry_run=False)
                self.assertIsInstance(ok, bool)
                self.assertEqual((proj, loc, tok), ("proj-1", "global", "tok"))

        holder = {"token": "old", "fetched_at": time.monotonic() - 3000}
        with patch.dict(os.environ, {"GOOGLE_CLOUD_ACCESS_TOKEN": ""}, clear=False), patch.object(
            generate_card_illustrations, "get_gcp_access_token", return_value="new-tok"
        ):
            generate_card_illustrations._refresh_token_if_aged(holder, use_ai=True, dry_run=False)
            self.assertEqual(holder["token"], "new-tok")

        with self.assertRaises(RuntimeError):
            generate_card_illustrations._handle_vertex_http_status(401, b"unauth", {}, ["tok"], True, True)

        # _send_with_retry_step 200, 401, and 429 branches
        resp_ok = MagicMock(status=200)
        resp_ok.read.return_value = b'{"predictions": [{"bytesBase64Encoded": "AAAA"}]}'
        resp_ok.__enter__ = MagicMock(return_value=resp_ok)
        resp_ok.__exit__ = MagicMock(return_value=False)
        with patch("urllib.request.urlopen", return_value=resp_ok):
            self.assertIsInstance(
                generate_card_illustrations._send_with_retry_step("https://example.invalid", {}, "tok", 0.0, 0, 1),
                tuple,
            )

        err_401 = urllib.error.HTTPError("https://example.invalid", 401, "unauth", {}, io.BytesIO(b"unauth"))
        with patch("urllib.request.urlopen", side_effect=err_401), patch.object(
            generate_card_illustrations, "get_gcp_access_token", return_value="refreshed"
        ):
            code, _ = generate_card_illustrations._send_with_retry_step(
                "https://example.invalid", {}, "old", 0.0, 0, 1
            )
            self.assertIsInstance(code, int)
        err_401.close()

        err_429 = urllib.error.HTTPError("https://example.invalid", 429, "rate", {}, io.BytesIO(b"rate"))
        with patch("urllib.request.urlopen", side_effect=err_429), patch("time.sleep"):
            c429, _ = generate_card_illustrations._send_with_retry_step(
                "https://example.invalid", {}, "tok", 0.0, 0, 2
            )
            self.assertIsInstance(c429, int)
        err_429.close()

        # .env loading (quotes, comments, existing env preservation, nonexistent dir)
        with tempfile.TemporaryDirectory() as tmp:
            env_path = os.path.join(tmp, ".env")
            with open(env_path, "w", encoding="utf-8") as f:
                f.write("# comment\ninvalid_line\nGEMINI_IMAGE_MODEL='custom-model'\n")
                f.write("VERTEX_AI_LOCATION=europe-north1\n")
            with patch.object(generate_card_illustrations, "BASE_DIR", tmp), patch.dict(os.environ, {}, clear=True):
                generate_card_illustrations._load_dotenv_if_needed()
                self.assertEqual(os.environ.get("GEMINI_IMAGE_MODEL"), "custom-model")
                self.assertEqual(os.environ.get("VERTEX_AI_LOCATION"), "europe-north1")

            with open(env_path, "w", encoding="utf-8") as f:
                f.write("GEMINI_IMAGE_MODEL=gemini-test-model # inline comment\n")
                f.write("GOOGLE_CLOUD_PROJECT=proj_from_env\nGOOGLE_CLOUD_LOCATION=global\n")
            with patch.object(generate_card_illustrations, "BASE_DIR", tmp), patch.dict(
                os.environ, {"GOOGLE_CLOUD_LOCATION": "us-central1"}, clear=False
            ):
                os.environ.pop("GEMINI_IMAGE_MODEL", None)
                os.environ.pop("GOOGLE_CLOUD_PROJECT", None)
                self.assertEqual(generate_card_illustrations.get_default_image_model(), "gemini-test-model")
                generate_card_illustrations._load_dotenv_if_needed()
                self.assertEqual(os.environ.get("GOOGLE_CLOUD_PROJECT"), "proj_from_env")
                self.assertEqual(os.environ.get("GOOGLE_CLOUD_LOCATION"), "us-central1")
                os.environ.pop("GOOGLE_CLOUD_PROJECT", None)

        with patch.object(generate_card_illustrations, "BASE_DIR", "/tmp/nonexistent_dotenv_dir_xyz"):
            generate_card_illustrations._load_dotenv_if_needed()

    @unittest.skipUnless(HAS_PIL, "PIL/Pillow is not installed")
    def test_cli_validation_presets_batch_isolation_and_theme_loader(self):
        self.assertEqual(generate_card_illustrations._build_illustration_context_line(""), "")
        self.assertIn("Scene Context", generate_card_illustrations._build_illustration_context_line("ctx"))
        with self.assertRaises(ValueError):
            generate_card_illustrations._parse_id_token("0")
        with self.assertRaises(ValueError):
            generate_card_illustrations._parse_id_filter("10-5")
        with self.assertRaises(ValueError):
            generate_card_illustrations._parse_id_filter("abc")
        with self.assertRaises(ValueError):
            generate_card_illustrations.generate_named_illustration("../evil", "Sec", "T", "P", mode="vector")
        with self.assertRaises(ValueError):
            generate_card_illustrations._validate_named_output("ok_name", "bmp")

        generate_card_illustrations._sleep_if_needed(False, False, 0.1, True)
        with patch("time.sleep") as mock_sleep:
            generate_card_illustrations._sleep_if_needed(True, False, 0.5, True)
            mock_sleep.assert_called_once_with(0.5)

        with self.assertRaises(SystemExit), patch("sys.stderr", new_callable=io.StringIO):
            generate_card_illustrations._parse_cli_args(["--delay", "-1"])
        with self.assertRaises(SystemExit), patch("sys.stderr", new_callable=io.StringIO):
            generate_card_illustrations._parse_cli_args(["--delay", "nan"])
        with self.assertRaises(SystemExit), patch("sys.stderr", new_callable=io.StringIO):
            generate_card_illustrations._parse_cli_args(["--ids", "not_an_int"])

        with self.assertRaises(ValueError):
            generate_card_illustrations._write_preview_gallery(
                [{"id": 1, "title": {"la": "Titulus"}}],
                img_format='webp" onerror="alert(1)',
            )
        self.assertEqual(
            generate_card_illustrations._get_localized_field({"title": {"la": "Titulus"}}, "title"),
            "Titulus",
        )
        self.assertEqual(
            generate_card_illustrations._get_localized_field({"title": "Plain Title"}, "title"),
            "Plain Title",
        )
        self.assertEqual(generate_card_illustrations._get_localized_field({}, "title"), "")

        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf_bad_json:
            tf_bad_json.write('{"not": "a list"}')
            bad_json_p = tf_bad_json.name
        try:
            with self.assertRaises(ValueError):
                generate_card_illustrations._load_cards_json(bad_json_p)
        finally:
            os.unlink(bad_json_p)

        # Missing/malformed category metadata fallback (clear lru_cache so loader actually runs)
        try:
            generate_card_illustrations.load_category_themes.cache_clear()
            with patch.object(generate_card_illustrations, "CATEGORY_META_PATH", "/tmp/nonexistent_cat_meta_xyz.json"):
                self.assertIsInstance(generate_card_illustrations.load_category_themes(), dict)
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tf_meta:
                tf_meta.write('{"Broken": "not_a_dict", "Sec": {"color": "#112233", "textDark": "#38bdf8"}}')
                meta_p = tf_meta.name
            try:
                generate_card_illustrations.load_category_themes.cache_clear()
                with patch.object(generate_card_illustrations, "CATEGORY_META_PATH", meta_p):
                    self.assertIsInstance(generate_card_illustrations.load_category_themes(), dict)
            finally:
                os.unlink(meta_p)
        finally:
            generate_card_illustrations.load_category_themes.cache_clear()

        # Missing project / access token guards in vertex mode
        with patch.dict(os.environ, {"GOOGLE_CLOUD_PROJECT": "", "GOOGLE_CLOUD_ACCESS_TOKEN": ""}, clear=False):
            with self.assertRaises(RuntimeError):
                generate_card_illustrations.main(["--mode", "vertex", "--ids", "1"])
        with patch.dict(os.environ, {"GOOGLE_CLOUD_PROJECT": "proj-1", "GOOGLE_CLOUD_ACCESS_TOKEN": ""}, clear=False):
            with patch.object(generate_card_illustrations, "get_gcp_access_token", return_value=""):
                with self.assertRaises(RuntimeError):
                    generate_card_illustrations.main(["--mode", "vertex", "--ids", "1"])

        with tempfile.TemporaryDirectory() as tmp_dir:
            orig_ill_dir = generate_card_illustrations.OUTPUT_DIR
            orig_preview = generate_card_illustrations.PREVIEW_PATH
            try:
                generate_card_illustrations.OUTPUT_DIR = tmp_dir
                generate_card_illustrations.PREVIEW_PATH = os.path.join(tmp_dir, "preview.html")

                with patch("builtins.print"):
                    self.assertIsNone(generate_card_illustrations.main(["--mode", "vector", "--ids", "1", "--dry-run"]))
                    generate_card_illustrations.main(["--presets", "--dry-run"])
                    generate_card_illustrations.main(["--mode", "vertex", "--ids", "1", "--dry-run"])
                    generate_card_illustrations.main(["--mode", "vector", "--ids", "1", "--preview"])
                    generate_card_illustrations.main(["--mode", "vector", "--ids", "1", "--skip-existing"])

                    custom_json_path = os.path.join(tmp_dir, "custom_cards.json")
                    with open(custom_json_path, "w", encoding="utf-8") as f:
                        json.dump(
                            [
                                {
                                    "id": 999,
                                    "category": "AI & Automation",
                                    "title": {"en": "Custom Card"},
                                    "description": {"en": "Custom description"},
                                    "image_prompt": "A minimalist shield icon",
                                }
                            ],
                            f,
                        )
                    generate_card_illustrations.main(
                        ["--cards-json", custom_json_path, "--mode", "vector", "--skip-presets", "--preview"]
                    )
                    self.assertTrue(os.path.isfile(os.path.join(tmp_dir, "card_999.webp")))

                    gen_all, sk_all, fail_all = generate_card_illustrations.generate_preset_illustrations(
                        mode="vector", dry_run=False, skip_existing=False, img_format="webp"
                    )
                    self.assertGreater(gen_all + sk_all + len(fail_all), 0)

                # Preset skip_existing and error handling
                with tempfile.TemporaryDirectory() as preset_tmp:
                    generate_card_illustrations.OUTPUT_DIR = preset_tmp
                    with open(os.path.join(preset_tmp, "preset_owasp_llm.webp"), "wb") as f:
                        f.write(b"RIFF0000WEBP")
                    with patch("builtins.print"):
                        gen, skip, fail = generate_card_illustrations.generate_preset_illustrations(
                            mode="vector", skip_existing=True
                        )
                    self.assertEqual((gen, skip, fail), (5, 1, []))

                    with patch.object(
                        generate_card_illustrations, "generate_named_illustration", side_effect=OSError("disk full")
                    ), patch("builtins.print"):
                        gen_err, skip_err, failed_err = generate_card_illustrations.generate_preset_illustrations(
                            mode="vector"
                        )
                    self.assertEqual((gen_err, skip_err), (0, 0))
                    self.assertGreater(len(failed_err), 0)

                # Batch failure isolation exits with code 1 while still writing preview
                generate_card_illustrations.OUTPUT_DIR = tmp_dir
                with patch(
                    "scripts.generate_card_illustrations.generate_card_illustration",
                    side_effect=[RuntimeError("boom"), os.path.join(tmp_dir, "card_002.webp")],
                ), patch("builtins.print"):
                    with self.assertRaises(SystemExit) as cm:
                        generate_card_illustrations.main(
                            ["--mode", "vector", "--ids", "1-2", "--skip-presets", "--preview"]
                        )
                    self.assertEqual(cm.exception.code, 1)
                    self.assertTrue(os.path.isfile(generate_card_illustrations.PREVIEW_PATH))

                # Mocked Vertex / Nano Banana CLI execution
                buf2 = io.BytesIO()
                im2 = Image.new("RGBA", (330, 210), (0, 0, 0, 0))
                for x in range(100, 200):
                    for y in range(50, 150):
                        im2.putpixel((x, y), (255, 0, 0, 255))
                im2.save(buf2, format="PNG")
                b64_png = base64.b64encode(buf2.getvalue()).decode("ascii")
                ok_body = json.dumps({"predictions": [{"bytesBase64Encoded": b64_png}]}).encode("utf-8")
                nb_body = json.dumps(
                    {"candidates": [{"content": {"parts": [{"inlineData": {"data": b64_png}}]}}]}
                ).encode("utf-8")

                for mode, payload, cid in (("vertex", ok_body, "1"), ("nano-banana", nb_body, "2")):
                    with patch.object(
                        generate_card_illustrations, "_send_with_retry_step", return_value=(200, payload)
                    ), patch.object(
                        generate_card_illustrations,
                        "resolve_vertex_credentials",
                        return_value=(True, "p", "global", "tok"),
                    ), patch("builtins.print"):
                        try:
                            generate_card_illustrations.main(["--mode", mode, "--ids", cid])
                        except SystemExit:
                            pass
            finally:
                generate_card_illustrations.OUTPUT_DIR = orig_ill_dir
                generate_card_illustrations.PREVIEW_PATH = orig_preview


if __name__ == "__main__":
    unittest.main()
