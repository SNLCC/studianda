#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Routine legal check for the bundled Studianda font binaries.

Read-only. Verifies, against the actual WOFF2 binaries:
  * exactly the 9 declared UI/export woff2 files exist and match the build manifest;
  * each binary is a WOFF2 Modified Version whose visible primary names are
    Studianda * and do not use any upstream Reserved Font Name;
  * nameID 0 equals legal/fonts.json's copyright exactly, contains the same
    copyright text as legal/font-licenses/README.md (with newlines), and appears in
    legal/THIRD-PARTY.md after the generator folds newlines to single spaces;
  * nameID 13/14 still carry the SIL OFL 1.1 license description and URL;
  * upstream source identity/hash fields are complete and local license originals
    match their recorded official SHA-256.

The orphaned StudiandaWatermark.ttf was removed on 2026-12-22 and must not reappear
in the manifest, fonts.json or tracked font assets.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONTS_JSON = ROOT / "legal" / "fonts.json"
THIRD_PARTY = ROOT / "legal" / "THIRD-PARTY.md"
FONT_README = ROOT / "legal" / "font-licenses" / "README.md"
MANIFEST_JSON = ROOT / "packages" / "ui" / "src" / "styles" / "assets" / "fonts" / "fonts.manifest.json"

errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def name_values(font: TTFont, name_id: int) -> list[str]:
    values: list[str] = []
    for record in font["name"].names:
        if record.nameID != name_id:
            continue
        try:
            value = record.toUnicode()
        except Exception:
            value = repr(record.string)
        if value not in values:
            values.append(value)
    return values


def main() -> int:
    if not FONTS_JSON.exists():
        print("missing legal/fonts.json", file=sys.stderr)
        return 1
    fonts = json.loads(FONTS_JSON.read_text(encoding="utf-8")).get("fonts", [])
    manifest = json.loads(MANIFEST_JSON.read_text(encoding="utf-8"))
    manifest_by_file = {item["file"]: item for item in manifest}
    readme = FONT_README.read_text(encoding="utf-8")
    third_party = THIRD_PARTY.read_text(encoding="utf-8")
    third_party_folded = " ".join(third_party.split())

    tracked_font_files = [
        *sorted((ROOT / "packages" / "ui" / "src" / "styles" / "assets" / "fonts").glob("*.woff2")),
        *sorted((ROOT / "packages" / "core" / "assets").rglob("*.ttf")),
    ]
    orphan_watermark = ROOT / "packages" / "core" / "assets" / "fonts" / "StudiandaWatermark.ttf"
    if orphan_watermark.exists():
        fail("orphan watermark font still exists: packages/core/assets/fonts/StudiandaWatermark.ttf")
    if any("watermark" in path.name.lower() for path in tracked_font_files):
        fail("watermark font still present under packages/*/assets")
    if any(item.get("file") == "StudiandaWatermark.ttf" or item.get("tier") == "watermark" for item in manifest):
        fail("fonts.manifest.json still registers watermark tier/TTF")

    declared_files: list[str] = []
    for font in fonts:
        label = font.get("id") or font.get("name") or "?"
        if font.get("modified") is not True:
            fail(f"{label}: modified must be true (OFL Modified Version)")
        if not re.fullmatch(r"[0-9A-Fa-f]{64}", str(font.get("sourceSha256", ""))):
            fail(f"{label}: sourceSha256 is missing/malformed")
        if not re.match(r"^https://", str(font.get("upstream", ""))):
            fail(f"{label}: upstream URL is missing")
        if len(font.get("files", [])) == 0:
            fail(f"{label}: files[] is empty")
            continue
        expected_copyright = font.get("copyright", "")
        expected_alias = font.get("alias", "")
        reserved = [
            token.strip()
            for token in str(font.get("reservedFontName") or "").split("/")
            if token.strip()
        ]
        license_file = ROOT / str(font.get("licenseFile", ""))
        if not license_file.exists():
            fail(f"{label}: licenseFile missing")
        else:
            official = str(font.get("licenseOfficialSha256", "")).lower()
            actual_license = sha256_file(license_file)
            if not official or actual_license != official:
                fail(f"{label}: local license original hash differs from licenseOfficialSha256")
        if expected_copyright and expected_copyright not in readme:
            fail(f"{label}: font-licenses/README.md does not contain the exact nameID 0 text")
        if expected_copyright and " ".join(expected_copyright.split()) not in third_party_folded:
            fail(f"{label}: THIRD-PARTY.md does not contain the folded-equivalent nameID 0 text")

        for relative in font.get("files", []):
            declared_files.append(relative)
            full = ROOT / relative
            if not full.exists():
                fail(f"{label}: declared font file missing: {relative}")
                continue
            base = full.name
            item = manifest_by_file.get(base)
            if not item:
                fail(f"{label}: no fonts.manifest.json entry for {base}")
                continue
            actual_digest = sha256_file(full).upper()
            if item.get("bytes") != full.stat().st_size or str(item.get("sha256", "")).upper() != actual_digest:
                fail(f"{label}: manifest bytes/sha256 mismatch for {base}")
            if item.get("renamed") is not True:
                fail(f"{label}: manifest renamed must be true for {base}")
            if not base.lower().endswith(".woff2"):
                fail(f"{label}: unexpected non-woff2 asset {relative}")
            try:
                font_binary = TTFont(full, lazy=True)
            except Exception as exc:  # noqa: BLE001 - report as a check failure
                fail(f"{label}: cannot parse font binary {base}: {exc}")
                continue
            try:
                if font_binary.flavor != "woff2":
                    fail(f"{label}: {base} is not WOFF2 (flavor={font_binary.flavor!r})")
                id0 = name_values(font_binary, 0)
                if not id0 or any(value != expected_copyright for value in id0):
                    fail(f"{label}: nameID 0 does not exactly equal legal/fonts.json copyright ({base})")
                id13 = name_values(font_binary, 13)
                id14 = name_values(font_binary, 14)
                if not id13 or not any("Open Font License" in value for value in id13):
                    fail(f"{label}: nameID 13 lost SIL Open Font License description ({base})")
                if not id14 or not any(
                    ("openfontlicense.org" in value or "scripts.sil.org/OFL" in value)
                    for value in id14
                ):
                    fail(f"{label}: nameID 14 lost OFL URL ({base})")
                for nid in (1, 4, 6, 16):
                    for value in name_values(font_binary, nid):
                        if not value.startswith("Studianda"):
                            fail(f"{label}: nameID {nid} is not Studianda primary name ({base}): {value!r}")
                        for token in reserved:
                            if token and token in value:
                                fail(f"{label}: nameID {nid} uses Reserved Font Name {token!r} ({base})")
                if expected_alias and expected_alias not in name_values(font_binary, 1):
                    fail(f"{label}: nameID 1 does not match declared alias ({base})")
            finally:
                font_binary.close()

    if len(declared_files) != 9:
        fail(f"expected exactly 9 declared woff2 files, got {len(declared_files)}")
    if len(set(declared_files)) != len(declared_files):
        fail("fonts.json declares duplicate files")
    if sorted(p.name for p in tracked_font_files) != sorted(Path(relative).name for relative in declared_files):
        fail("tracked woff2 assets and fonts.json files[] differ")
    if len(manifest) != 9:
        fail(f"fonts.manifest.json should have 9 entries, got {len(manifest)}")

    if errors:
        print(f"[audit-fonts] FAILED ({len(errors)} issue(s))", file=sys.stderr)
        for item in errors:
            print(f"  - {item}", file=sys.stderr)
        return 1
    print(
        "[audit-fonts] OK: 9 woff2 WOFF2 Modified Versions; nameID 0/13/14, "
        "manifest hashes, copyright copies and OFL originals verified"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
