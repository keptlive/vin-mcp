"""Read a bounded image from stdin. Return OCR lines only to the MCP process."""
import io
import json
import os
import subprocess
import sys

MAX_BYTES = 700 * 1024

def recognize():
    if os.name == "posix":
        import resource
        if os.getuid() == 0:
            import pwd
            account = pwd.getpwnam("nobody")
            os.setgroups([])
            os.setgid(account.pw_gid)
            os.setuid(account.pw_uid)
        resource.setrlimit(resource.RLIMIT_CPU, (8, 9))
        if sys.platform.startswith("linux"):
            resource.setrlimit(resource.RLIMIT_AS, (512 << 20, 512 << 20))
    from PIL import Image, ImageOps
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        return {"error": "image_too_large"}
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG", "PNG"]) as image:
            if image.width * image.height > 16_000_000 or max(image.size) > 16000:
                return {"error": "image_too_large", "hint": "Crop the image to the printed VIN."}
            if getattr(image, "n_frames", 1) != 1:
                return {"error": "expected_single_photo"}
            image.thumbnail((2400, 2400))
            gray = ImageOps.grayscale(ImageOps.exif_transpose(image))

    except (ValueError, OSError, Image.DecompressionBombError):
        return {"error": "invalid_image", "hint": "Send a single JPEG or PNG photo."}
    lines = []
    for frame in (gray, gray.resize((max(1, gray.width * 4 // 5), max(1, gray.height * 4 // 5)), Image.Resampling.LANCZOS)):
        raster = io.BytesIO()
        frame.save(raster, format="PPM")
        run = subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6"],
            input=raster.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"}, timeout=4, check=True,
        )
        lines.extend(run.stdout.decode("utf-8", errors="replace")[:16000].splitlines())
    return {"lines": lines}


if __name__ == "__main__":
    print(json.dumps(recognize()))
