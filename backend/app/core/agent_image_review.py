"""Technical checks on stored local renders. Artistic approval stays with the user."""

from pathlib import Path

from PIL import Image
from pydantic import BaseModel

from app.core.workers import run_blocking
from app.storage.asset_store import asset_store


class ImageReview(BaseModel):
    readable: bool
    findings: list[str]


def inspect_pixels(root: Path, path: Path, ratio: str) -> ImageReview:
    invalid = ImageReview(readable=False, findings=["Image missing, unreadable or too large to verify."])
    try:
        path = path.resolve()
        if not path.is_relative_to(root.resolve()):
            return invalid
        with Image.open(path) as image:
            width, height = image.size
            if width * height > 32_000_000:
                return invalid
            image.load()
            findings = []
            x, y = map(int, ratio.split(":"))
            if abs(width * y - height * x) > height * x * 0.03:
                findings.append(f"Expected {ratio}, received {width} × {height}.")
            image.thumbnail((256, 256))
            extrema = image.convert("RGBA").getextrema()
            if not extrema[3][1] or all(lo == hi for lo, hi in extrema):
                findings.append("Image appears blank or entirely transparent.")
            return ImageReview(readable=True, findings=findings)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return invalid


async def review_image(asset_id: str, project: str | None, ratio: str) -> ImageReview:
    asset = await asset_store.get_asset(asset_id)
    if not asset or asset.media_type != "image" or asset.project_id not in (None, project):
        return ImageReview(readable=False, findings=["Image unavailable for this project."])
    return await run_blocking(inspect_pixels, asset_store.assets_dir, asset_store.get_absolute_path(asset), ratio)
