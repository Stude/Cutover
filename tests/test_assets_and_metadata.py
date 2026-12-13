"""Binary card/avatar image assets and release metadata tests."""
import os
import re
import struct
import unittest
import zlib


class TestAssetsAndMetadata(unittest.TestCase):
    """Verification for binary image assets, deck image references, and package metadata."""

    def _assert_webp_has_transparent_corner(self, filepath, filename):
        """Verifies WebP header alpha flag (VP8L/VP8X) and corner transparency when Pillow is installed."""
        with open(filepath, "rb") as f:
            hdr = f.read(25)
        self.assertGreaterEqual(len(hdr), 21, f"{filename} is truncated")
        self.assertEqual(hdr[:4], b"RIFF", f"{filename} is not a valid RIFF/WebP")
        self.assertEqual(hdr[8:12], b"WEBP", f"{filename} is not a valid WebP")
        chunk = hdr[12:16]
        if chunk == b"VP8L":
            self.assertEqual(hdr[20], 0x2F, f"{filename} invalid VP8L signature")
            alpha_bit = (int.from_bytes(hdr[21:25], "little") >> 28) & 1
            self.assertEqual(alpha_bit, 1, f"{filename} VP8L must have alpha_is_used=1")
        elif chunk == b"VP8X":
            self.assertNotEqual(hdr[20] & 0x10, 0, f"{filename} VP8X must have alpha flag set")
        else:
            self.fail(f"{filename} WebP chunk {chunk!r} does not declare alpha")

        try:
            from PIL import Image
            with Image.open(filepath) as im:
                corner_alpha = im.convert("RGBA").getpixel((0, 0))[3]
            self.assertEqual(
                corner_alpha,
                0,
                f"{filename} corner must be transparent (alpha=0), found alpha={corner_alpha}",
            )
        except ImportError:
            pass

    def test_card_illustrations_transparent_alpha_background(self):
        """Verifies card PNG/WebP illustrations exist and use transparent alpha corner pixels."""
        images_dir = "card_assets/images"
        self.assertTrue(os.path.isdir(images_dir))

        from app.cards import get_all_cards
        card_imgs = sorted(
            f for f in os.listdir(images_dir)
            if f.startswith("card_") and not f.startswith("card_back.") and f.endswith((".webp", ".png"))
        )
        core_cards = get_all_cards()
        self.assertGreater(len(core_cards), 0)
        self.assertGreaterEqual(len(card_imgs), len(core_cards))

        card_back_path = os.path.join(images_dir, "card_back.webp")
        self.assertTrue(os.path.isfile(card_back_path), "Missing card_back.webp")
        with open(card_back_path, "rb") as f:
            back_hdr = f.read(12)
        self.assertEqual(back_hdr[:4], b"RIFF", "card_back.webp is not a valid RIFF/WebP")
        self.assertEqual(back_hdr[8:12], b"WEBP", "card_back.webp is not a valid WebP")

        sample_step = max(1, len(card_imgs) // 12)
        sample_cards = card_imgs[::sample_step]
        if card_imgs[0] not in sample_cards:
            sample_cards.append(card_imgs[0])
        if card_imgs[-1] not in sample_cards:
            sample_cards.append(card_imgs[-1])

        for filename in sample_cards:
            filepath = os.path.join(images_dir, filename)
            if filename.endswith(".webp"):
                self._assert_webp_has_transparent_corner(filepath, filename)
                continue
            with open(filepath, "rb") as f:
                header = f.read(8)
                self.assertEqual(header, b"\x89PNG\r\n\x1a\n", f"{filename} is not a valid PNG")
                chunk_len, chunk_type = struct.unpack(">I4s", f.read(8))
                self.assertEqual(chunk_type, b"IHDR")
                ihdr_data = f.read(chunk_len)
                f.read(4)
                _, _, bit_depth, color_type = struct.unpack(">IIBB", ihdr_data[:10])
                self.assertIn(color_type, (3, 6), f"{filename} must support alpha (color_type 3 or 6)")
                self.assertEqual(bit_depth, 8, f"{filename} must be 8-bit depth")

                trns_data = None
                idat_bytes = bytearray()
                while True:
                    ch_hdr = f.read(8)
                    if len(ch_hdr) < 8:
                        break
                    c_len, c_type = struct.unpack(">I4s", ch_hdr)
                    c_data = f.read(c_len)
                    f.read(4)
                    if c_type == b"tRNS":
                        trns_data = c_data
                    elif c_type == b"IDAT":
                        idat_bytes.extend(c_data)
                    elif c_type == b"IEND":
                        break

                decompressed = zlib.decompress(bytes(idat_bytes))
                if color_type == 6:
                    corner_alpha = decompressed[4]
                else:
                    self.assertIsNotNone(trns_data, f"{filename} palette must include tRNS chunk for alpha")
                    corner_idx = decompressed[1]
                    corner_alpha = trns_data[corner_idx] if corner_idx < len(trns_data) else 255
                self.assertEqual(
                    corner_alpha,
                    0,
                    f"{filename} corner must be transparent (alpha=0), found alpha={corner_alpha}",
                )

    def test_avatar_webp_assets_match_catalog(self):
        """Verifies every avatar in avatars.json has a valid WebP medallion image under app/static/avatars."""
        import json

        with open("app/data/avatars.json", "r", encoding="utf-8") as f:
            avatars = json.load(f)

        self.assertEqual(len(avatars), 10)
        avatars_dir = os.path.join("app", "static", "avatars")
        self.assertTrue(os.path.isdir(avatars_dir))

        for av in avatars:
            av_id = av["id"]
            self.assertIn("description", av)
            for lang in ("fi", "en", "la"):
                self.assertTrue(av["description"].get(lang, "").strip(), f"Missing description.{lang} for {av_id}")
            filepath = os.path.join(avatars_dir, f"{av_id}.webp")
            self.assertTrue(os.path.isfile(filepath), f"Missing avatar WebP asset: {filepath}")
            with open(filepath, "rb") as f:
                header = f.read(12)
            self.assertEqual(header[:4], b"RIFF", f"{filepath} is not a valid RIFF/WebP file")
            self.assertEqual(header[8:12], b"WEBP", f"{filepath} is not a valid WebP file")

    def test_version_consistency_across_metadata(self):
        """Verifies app.__version__ == pyproject.toml version == package.json version."""
        import json
        import app

        app_ver = app.__version__
        self.assertEqual(app_ver, "1.0.0")

        with open("pyproject.toml", "r", encoding="utf-8") as f:
            m_pyproject = re.search(r'version\s*=\s*"([^"]+)"', f.read())
        self.assertIsNotNone(m_pyproject, "Version not found in pyproject.toml")
        self.assertEqual(m_pyproject.group(1), app_ver)

        with open("package.json", "r", encoding="utf-8") as f:
            pkg = json.load(f)
        self.assertEqual(pkg.get("version"), app_ver)

    def test_all_deck_image_urls_exist_on_disk(self):
        """Verifies every card image_url in built-in decks and examples exists on disk."""
        import csv
        import glob
        import json

        urls = []
        json_sources = [
            "app/data/cards.json",
            "app/data/sandbox_demo.json",
            "examples/custom_deck_template.json",
            *sorted(glob.glob("app/data/presets/*.json")),
        ]
        for path in json_sources:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            cards = data if isinstance(data, list) else data.get("cards", [])
            for card in cards:
                if isinstance(card, dict) and card.get("image_url"):
                    urls.append((path, card["image_url"]))

        with open("examples/custom_deck_template.csv", "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if row.get("image_url"):
                    urls.append(("examples/custom_deck_template.csv", row["image_url"]))

        self.assertGreater(len(urls), 0)
        missing = []
        for source, url in urls:
            rel_path = url.lstrip("/")
            if not os.path.isfile(rel_path):
                missing.append(f"{source}: {url}")
        self.assertEqual(missing, [], f"Missing deck image files on disk: {missing[:10]}")


if __name__ == "__main__":
    unittest.main()
