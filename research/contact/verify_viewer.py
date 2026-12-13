from playwright.sync_api import sync_playwright
import pathlib, subprocess

with sync_playwright() as pw:
    exe = subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            "import c from '@sparticuz/chromium';console.log(await c.executablePath())",
        ],
        text=True,
    ).strip()
    b = pw.chromium.launch(executable_path=exe, args=["--disable-gpu"])
    t = b.new_page(viewport={"width": 1570, "height": 900})
    t.on("pageerror", lambda e: print(e, flush=True))
    t.goto(pathlib.Path("out/HorizonAO-Contact.html").resolve().as_uri())

    def ready():
        t.wait_for_function("document.body.dataset.ready==='1'", timeout=10000)

    def click(label):
        t.get_by_role("button", name=label, exact=True).click()
        ready()

    def save(name):
        t.screenshot(path=f"out/{name}.png", full_page=True)

    ready()
    save("Contact")
    click("Error map")
    save("Errors")
    click("Error map")
    click("View 2")
    click("Methods")
    save("Methods")
    click("Ablations")
    click("Geometry")
    click("Wipe")
    t.locator("select").first.select_option("cortao")
    ready()
    t.locator("input").press("ArrowLeft")
    assert "49%" in t.locator("#wipe").get_attribute("style")
    t.set_viewport_size({"width": 390, "height": 844})
    click("Overview")
    assert t.evaluate("document.documentElement.scrollWidth") == 390
    b.close()
