from pathlib import Path

from PIL import Image

from app.core.agent_image_review import inspect_pixels


def test_check_pixels_and_dimensions(tmp_path: Path) -> None:
    path = tmp_path / "test.png"
    image = Image.new("RGBA", (160, 90), (0, 0, 0, 0))
    image.save(path)
    assert len(inspect_pixels(tmp_path, path, "1:1").findings) == 2
    image.putpixel((5, 5), (255, 0, 0, 255))
    image.save(path)
    assert not inspect_pixels(tmp_path, path, "16:9").findings
    assert not inspect_pixels(tmp_path / "elsewhere", path, "16:9").readable
    path.write_bytes(b"broken")
    assert not inspect_pixels(tmp_path, path, "16:9").readable
