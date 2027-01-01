"""Exercise the built Desktop frontend in Chrome with local services offline."""
from __future__ import annotations

import argparse
import asyncio
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import Page, Route, async_playwright


async def offline(route: Route) -> None:
    url = urlsplit(route.request.url)
    if url.netloc != "127.0.0.1:4186":
        await route.abort()
    elif url.path.startswith(("/api/", "/health", "/ws")):
        await route.fulfill(status=503, json={"detail": "Offline review"})
    else:
        await route.continue_()


async def review(page: Page, captures: Path | None) -> None:
    async def go(name: str) -> None:
        await page.locator(f'nav [aria-label="{name}"]').click()

    async def capture(name: str) -> None:
        if captures:
            await page.screenshot(path=captures / f"{name}.png")

    errors: list[str] = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    await page.route("**/*", offline)
    await page.goto("http://127.0.0.1:4186/#/home")
    await page.get_by_text("Could not load Home", exact=False).wait_for()
    await capture("home")
    await go("Agent")
    await page.get_by_label("Task brief").fill("Amber campaign")
    await go("Templates")
    await page.get_by_role("textbox").fill("lighthouse")
    await capture("templates")
    await page.get_by_text("Open draft in Chat").first.click()
    draft = page.get_by_role("textbox", name="Creative brief")
    assert "lighthouse" in await draft.input_value()
    await go("Agent")
    assert await page.get_by_label("Task brief").input_value() == "Amber campaign"
    await capture("agent")
    await go("Settings")
    await page.get_by_role("searchbox").fill("backup")
    await page.get_by_text("Backup & restore", exact=True).first.click()
    await page.get_by_text("Export preferences").wait_for()
    await capture("backup")
    await page.get_by_role("searchbox").fill("about")
    await page.get_by_text("About", exact=True).first.click()
    link = page.get_by_text("Created by BerryUIKI")
    assert await link.get_attribute("href") == "https://berryuiki.com/"
    await go("Models")
    await page.get_by_role("heading", name="Model Hub", exact=True).wait_for()
    assert not errors, errors


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--captures", type=Path)
    args = parser.parse_args()
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="chrome")
        for width, theme in [(1360, "light"), (960, "dark")]:
            page = await browser.new_page(
                viewport={"width": width, "height": 860}, color_scheme=theme
            )
            await review(page, args.captures / theme if args.captures else None)
            await page.close()
            print(f"Passed {width}px {theme}")
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
