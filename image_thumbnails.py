"""Versioned display-only derivatives. Never substitute these for originals."""
from io import BytesIO

from PIL import Image, ImageOps

from dispatch_manager import DispatchError
from dispatch_storage import (MAX_IMAGE_PIXELS, asset_bytes, validate_image,
                              nas_original_bytes)

THUMB_VERSION = 1
THUMB_SIDE = 640
THUMB_BYTES = 128 * 1024


def _reduce_large(opened, side):
    """Decode PNG once; bound application-level EXIF and output conversions.

    Pillow may allocate mode-specific resize buffers internally.
    """
    if opened.width * opened.height <= MAX_IMAGE_PIXELS:
        return
    if opened.format == "JPEG":
        opened.draft("RGB", (side, side))
    # Reduce before the application's exif_transpose and output-mode conversion.
    opened.thumbnail((side, side), Image.Resampling.LANCZOS)


def display_bytes(data, *, nas_original=False):
    """Bound large display rasters; storage/download bytes stay original."""
    with Image.open(BytesIO(data)) as opened:
        if opened.width * opened.height <= MAX_IMAGE_PIXELS:
            return data
        fmt = opened.format
        validator = validate_image
        if nas_original:
            from dispatch_storage import validate_nas_original
            validator = validate_nas_original
        validator(data, "display-original")
        _reduce_large(opened, 1600)
        im = ImageOps.exif_transpose(opened)
        out = BytesIO()
        if fmt == "PNG":
            im.save(out, format="PNG")
        else:
            im.convert("RGB").save(out, format="JPEG", quality=90)
        return out.getvalue()


def check_thumbnail(asset):
    raw = asset_bytes(asset)
    if len(raw) > THUMB_BYTES or asset["mime"] != "image/webp":
        raise DispatchError("縮圖格式或大小不符")
    with Image.open(BytesIO(raw)) as im:
        if max(im.size) > THUMB_SIDE or getattr(im, "is_animated", False):
            raise DispatchError("縮圖尺寸不符")
    return asset


def make_thumbnail(asset, *, nas_original=False):
    decode = nas_original_bytes if nas_original else asset_bytes
    validator = validate_image
    if nas_original:
        from dispatch_storage import validate_nas_original
        validator = validate_nas_original
    clean = validator(decode(asset), asset["name"])
    with Image.open(BytesIO(decode(clean))) as opened:
        _reduce_large(opened, THUMB_SIDE)
        im = ImageOps.exif_transpose(opened).convert("RGBA")
        im.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.Resampling.LANCZOS)
        canvas = Image.new("RGB", im.size, "white")
        canvas.paste(im, mask=im.getchannel("A"))
        for side, quality in ((640, 72), (640, 50), (480, 45), (320, 40)):
            canvas.thumbnail((side, side), Image.Resampling.LANCZOS)
            out = BytesIO()
            canvas.save(out, format="WEBP", quality=quality, method=4)
            if len(out.getvalue()) <= THUMB_BYTES:
                return check_thumbnail(validate_image(out.getvalue(), clean["name"]))
    raise DispatchError("縮圖無法在大小限制內建立；原檔不變")
