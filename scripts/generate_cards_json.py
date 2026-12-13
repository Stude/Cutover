#!/usr/bin/env python3
"""Script to generate app/data/cards.json with localized titles, descriptions,
categories, and image metadata for all cards from cards.csv.
"""
import argparse
import csv
import json
import os


def _detect_languages(fieldnames):
    langs = []
    seen = set()
    for col in fieldnames or []:
        if col.startswith("Title_") and len(col) > len("Title_"):
            code = col[len("Title_"):].strip().lower()
            if code and code not in seen:
                seen.add(code)
                langs.append(code)
    return langs


def _build_card_from_row(row, languages, images_dir, img_ext):
    cid = int(row['ID'])
    category_raw = (row.get('Category') or '').strip()
    prompt = (row.get('Image_Prompt') or '').strip()

    category_name = {}
    title = {}
    description = {}
    for lang in languages:
        suffix = lang.upper()
        cat_val = (row.get(f'Category_{suffix}') or category_raw).strip()
        title_val = (row.get(f'Title_{suffix}') or '').strip()
        desc_val = (row.get(f'Description_{suffix}') or '').strip()
        if not title_val:
            raise ValueError(f"Missing '{lang}' title for card ID {cid}")
        if not desc_val:
            raise ValueError(f"Missing '{lang}' description for card ID {cid}")
        category_name[lang] = cat_val
        title[lang] = title_val
        description[lang] = desc_val

    canonical_cat = category_raw or next(iter(category_name.values()), '')
    if img_ext == "auto":
        webp_name = f"card_{cid:03d}.webp"
        card_ext = "webp" if os.path.isfile(os.path.join(images_dir, webp_name)) else "png"
    else:
        card_ext = img_ext
    image_rel_path = f"/card_assets/images/card_{cid:03d}.{card_ext}"

    return {
        "id": cid,
        "category": canonical_cat,
        "category_name": category_name,
        "title": title,
        "description": description,
        "image_prompt": prompt,
        "image_url": image_rel_path,
    }


def generate_cards_json(csv_path=None, out_path=None, img_ext="auto"):
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    images_dir = os.path.join(base_dir, 'card_assets', 'images')
    if csv_path is None:
        csv_path = os.path.join(base_dir, 'cards.csv')
    if out_path is None:
        out_dir = os.path.join(base_dir, 'app', 'data')
        os.makedirs(out_dir, exist_ok=True)
        out_path = os.path.join(out_dir, 'cards.json')
    else:
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)

    cards = []
    seen_ids = set()
    with open(csv_path, 'r', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        languages = _detect_languages(reader.fieldnames)
        if not languages:
            raise ValueError("No Title_<LANG> columns detected in CSV")
        for row in reader:
            card = _build_card_from_row(row, languages, images_dir, img_ext)
            if card["id"] in seen_ids:
                raise ValueError(f"Duplicate card ID {card['id']}")
            seen_ids.add(card["id"])
            cards.append(card)

    cards.sort(key=lambda c: c["id"])

    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(cards, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print(f"Successfully generated {out_path} with {len(cards)} cards.")
    return cards


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description="Compile app/data/cards.json from cards.csv.")
    parser.add_argument("--format", choices=("auto", "png", "webp"), default="auto", dest="img_ext")
    args = parser.parse_args()
    generate_cards_json(img_ext=args.img_ext)
