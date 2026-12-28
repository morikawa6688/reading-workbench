"""Convert book.ico into macOS AppIcon.icns using Pillow and iconutil."""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from PIL import Image


def main():
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} <input.ico> <output.icns>", file=sys.stderr)
        sys.exit(1)

    ico_path = Path(sys.argv[1]).resolve()
    icns_path = Path(sys.argv[2]).resolve()

    img = Image.open(ico_path).convert("RGBA")
    # Pick the largest embedded image if available
    largest_size = max(img.info.get("sizes", [img.size]), key=lambda s: s[0] * s[1])
    img.size  # ensure loaded
    try:
        img = Image.open(ico_path)
        img.load()
        if hasattr(img, "ico"):
            img = img.ico.getimage(largest_size).convert("RGBA")
        else:
            img = img.convert("RGBA")
    except Exception:
        img = Image.open(ico_path).convert("RGBA")

    iconset_specs = [
        ("icon_16x16.png", 16),
        ("icon_16x16@2x.png", 32),
        ("icon_32x32.png", 32),
        ("icon_32x32@2x.png", 64),
        ("icon_128x128.png", 128),
        ("icon_128x128@2x.png", 256),
        ("icon_256x256.png", 256),
        ("icon_256x256@2x.png", 512),
        ("icon_512x512.png", 512),
        ("icon_512x512@2x.png", 1024),
    ]

    with tempfile.TemporaryDirectory() as tmp:
        iconset_dir = Path(tmp) / "AppIcon.iconset"
        iconset_dir.mkdir(parents=True, exist_ok=True)
        for filename, px in iconset_specs:
            resized = img.resize((px, px), Image.Resampling.LANCZOS)
            resized.save(iconset_dir / filename, format="PNG")
        icns_path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_path)], check=True)
    print(f"Generated {icns_path} from {ico_path}")


if __name__ == "__main__":
    main()
