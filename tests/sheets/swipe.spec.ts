import { test, expect, type Locator, type Page } from "@playwright/test";

async function drag(
  page: Page,
  handle: Locator,
  distance: number,
  release = true,
) {
  await handle.hover();
  const box = await handle.boundingBox();
  if (!box) throw new Error("Missing drag handle");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 6 });
  if (release) await page.mouse.up();
}

// step through the browser's own transition, headless WebKit can stall for longer than it lasts
async function slidePositions(page: Page, action: () => Promise<void>) {
  const slide = page.evaluate(() => new Promise<number[]>((resolve) => {
    const findPanel = () => document.querySelector('[id^="headlessui-dialog-panel-"]');
    const opening = !findPanel();
    let stopped = false;
    const onRun = (event: TransitionEvent) => {
      const panel = findPanel();
      if (event.target !== panel || event.propertyName !== "translate") return;
      const transition = panel?.getAnimations().find(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === "translate");
      const duration = Number(transition?.effect?.getComputedTiming().duration);
      if (!panel || !transition || !duration) return;
      transition.pause();
      const positions = [0, 0.25, 0.5, 0.75].map((progress) => {
        transition.currentTime = duration * progress;
        return panel.getBoundingClientRect().top;
      });
      transition.play();
      finish(positions);
    };
    const finish = (positions: number[]) => {
      stopped = true;
      document.removeEventListener("transitionrun", onRun);
      resolve(positions);
    };
    const checkSettled = () => {
      if (stopped) return;
      const panel = findPanel();
      if (opening ? panel && !panel.hasAttribute("data-transition") : !panel) finish([]);
      else requestAnimationFrame(checkSettled);
    };
    document.addEventListener("transitionrun", onRun);
    requestAnimationFrame(checkSettled);
  }));
  const [positions] = await Promise.all([slide, action()]);
  return positions;
}

function expectSteadySlide(positions: number[], direction: "up" | "down") {
  expect(positions).toHaveLength(4);
  for (let index = 1; index < positions.length; index++) {
    const moved = positions[index] - positions[index - 1];
    expect(direction === "up" ? -moved : moved).toBeGreaterThan(0);
  }
}

for (const name of ["Note options", "Drawer"]) {
  test(`${name} slides open and closed, with reduced motion respected`, async ({ page }) => {
    await page.goto("/");
    await page.evaluate(async () => { await document.fonts.ready; });
    const opener = page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog", { name, exact: true });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    expectSteadySlide(await slidePositions(page, () => opener.click()), "up");
    expectSteadySlide(await slidePositions(page, () => close.click()), "down");
    await expect(dialog).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await slidePositions(page, () => opener.click())).toEqual([]);
    expect(await slidePositions(page, () => close.click())).toEqual([]);
    await expect(dialog).toHaveCount(0);
  });
}

for (const name of ["Note options", "Calendar", "Drawer", "Study panel"]) {
  test(`${name} follows the drag and returns focus`, async ({ page }) => {
    await page.goto("/");
    const opener = page.getByRole("button", { name, exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    const handle = dialog.locator("[data-sheet-drag]").first();
    await expect(handle).toBeVisible();
    expect((await handle.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await drag(page, handle, 90, false);
    const panel = handle.locator("..");
    await expect(panel).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 0, 90\)/);
    await page.mouse.up();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}

for (const name of ["Action menu", "Course picker", "All courses"]) {
  test(`${name} closes by dragging its top bar`, async ({ page }) => {
    await page.goto("/");
    const opener = page.getByRole("button", { name, exact: true });
    await opener.click();
    const handle = page.locator("[data-sheet-drag]:visible");
    await drag(page, handle, 90);
    await expect(handle).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.click();
    await drag(page, page.locator("[data-sheet-drag]:visible"), 80, false);
    await expect(
      page.locator("[data-sheet-drag]:visible").locator(".."),
    ).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 0, 80\)/);
    await page.mouse.up();
    await expect(page.locator("[data-sheet-drag]:visible")).toHaveCount(0);
  });
}

test("content, scrolling, sliders and text fields cannot dismiss a sheet", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Note options", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Note options" });
  for (const target of [
    dialog.getByText("Made-up revision point 1", { exact: true }),
    dialog.getByRole("textbox"),
    dialog.getByRole("slider"),
    dialog.getByText("Study map", { exact: true }),
  ]) {
    await drag(page, target, 80);
    await expect(dialog).toHaveCount(1);
  }
  await dialog.getByRole("textbox").fill("Another made-up revision point");
  await expect(dialog.getByRole("textbox")).toHaveValue(
    "Another made-up revision point",
  );
  await dialog
    .getByText("Made-up revision point 20", { exact: true })
    .scrollIntoViewIfNeeded();
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("short drag springs back, a quick flick closes, and reduced motion removes the spring", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Calendar" });
  const handle = dialog.locator("[data-sheet-drag]").first();
  await drag(page, handle, 30, false);
  // a held pull is deliberately too old to count as a flick
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(dialog).toHaveCount(1);
  await expect(handle.locator("..")).toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await handle.locator("..").evaluate(node => parseFloat(getComputedStyle(node).transitionDuration))).toBeLessThan(0.001);
  const box = await handle.boundingBox();
  if (!box) throw new Error("Missing flick handle");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40);
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);
});

test("swipe, Close and Escape use the same unsaved-text decision", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Unsaved form", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Unsaved form" });
  await dialog.getByRole("textbox").fill("Keep this made-up draft");
  let questions = 0;
  page.on("dialog", async (question) => {
    questions++;
    await question.dismiss();
  });
  await drag(page, dialog.locator("[data-sheet-drag]").first(), 90);
  await expect(dialog.getByRole("textbox")).toHaveValue(
    "Keep this made-up draft",
  );
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.keyboard.press("Escape");
  expect(questions).toBe(3);
  page.removeAllListeners("dialog");
  page.once("dialog", (question) => question.accept());
  await drag(page, dialog.locator("[data-sheet-drag]").first(), 90);
  await expect(dialog).toHaveCount(0);
});

test("a required question stays open until it has an answer", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Required answer", exact: true })
    .click();
  const dialog = page.getByRole("alertdialog");
  await drag(page, dialog.locator("[data-sheet-drag]").first(), 90);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole("button", { name: "Keep plan" }).click();
  await expect(dialog).toHaveCount(0);
});

test("light and dark sheets retain their controls and keyboard focus", async ({
  page,
}) => {
  await page.goto("/");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => {
      document.documentElement.className = value;
    }, theme);
    const opener = page.getByRole("button", {
      name: "Note options",
      exact: true,
    });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Note options" });
    await expect(
      dialog.getByRole("button", { name: "Close", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((node) => node.contains(document.activeElement)),
    ).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${theme}.png`) });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

test("real touch flicks preserve the next tap in Chromium, 80 times", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "WebKit input is exercised above with trusted pointer drags",
  );
  test.setTimeout(120_000);
  await page.goto("/");
  const opener = page.getByRole("button", {
    name: "Note options",
    exact: true,
  });
  await opener.click();
  const session = await page.context().newCDPSession(page);
  const dialog = page.getByRole("dialog", { name: "Note options" });
  for (let attempt = 0; attempt < 80; attempt++) {
    const handle = dialog.locator("[data-sheet-drag]").first();
    await handle.hover();
    const box = await handle.boundingBox();
    if (!box) throw new Error("Missing touch handle");
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const timestamp = Date.now() / 1000;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      timestamp,
      touchPoints: [point],
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      timestamp: timestamp + 0.03,
      touchPoints: [{ ...point, y: point.y + 48 }],
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      timestamp: timestamp + 0.04,
      touchPoints: [],
    });
    await expect(dialog).toHaveCount(0);
    const button = await opener.boundingBox();
    if (!button) throw new Error("Missing opener");
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      timestamp: timestamp + 0.08,
      touchPoints: [
        { x: button.x + button.width / 2, y: button.y + button.height / 2 },
      ],
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      timestamp: timestamp + 0.09,
      touchPoints: [],
    });
    await expect(dialog).toHaveCount(1);
  }
  await session.detach();
});
