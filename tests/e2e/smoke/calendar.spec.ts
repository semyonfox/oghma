import { expect, test } from "../fixtures";

test.describe("calendar responsive smoke", () => {
  test("provides calendar views on phone and desktop", async ({
    loggedInPage: page,
  }) => {
    const today = new Date();
    const dateKey = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const dueAt = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 16).toISOString();
    const startsAt = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 10).toISOString();
    const endsAt = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 11).toISOString();
    await page.route("**/api/assignments**", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ status: 200, json: [{
          id: "assignment-1", canvas_course_id: null, title: "Calendar smoke task",
          description: null, course_name: "Testing", course_color: "#6366f1",
          due_at: dueAt, status: "upcoming", estimated_hours: 1, logged_hours: 0,
          source: "manual", submitted_at: null, score: null, points_possible: null,
          created_at: dueAt, updated_at: dueAt,
        }] });
        return;
      }
      await route.continue();
    });
    await page.route("**/api/time-blocks**", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ status: 200, json: [{
          id: "block-1", assignment_id: null, title: "Revision block",
          starts_at: startsAt, ends_at: endsAt, pomodoro_count: 0, completed: false,
        }] });
        return;
      }
      await route.continue();
    });
    await page.route("**/api/quiz/review-dates**", async (route) => {
      await route.fulfill({ status: 200, json: { dates: [] } });
    });

    await page.goto("/calendar");
    await expect(page.getByRole("main", { name: "Calendar" })).toBeVisible();

    const width = page.viewportSize()?.width ?? 1280;
    const choose = async (name: string) => {
      await page.getByRole("button", { name: "Calendar options" }).click();
      await page.getByRole("menuitem", { name }).click();
    };
    const calendarApp = "Use these dates in your own calendar app";
    if (width < 1024) await choose(calendarApp);
    else await page.getByRole("button", { name: calendarApp }).click();
    const subscription = page.getByRole("dialog", { name: "Calendar Subscription" });
    await expect(subscription.getByRole("button", { name: "Add to Google Calendar" })).toBeEnabled();
    await subscription.getByRole("button", { name: "Close" }).click();
    await expect(subscription).toBeHidden();

    if (width < 1024) {
      await choose("Tasks");
      const tasksDrawer = page.getByRole("dialog").first();
      await expect(tasksDrawer.getByText("All Courses")).toBeVisible();
      await tasksDrawer.getByRole("button", { name: "New Task" }).first().click();

      const taskDialog = page.getByRole("dialog").last();
      await expect(taskDialog.getByRole("heading", { name: "New Task" })).toBeVisible();
      const box = await taskDialog.getByTestId("calendar-dialog-panel").boundingBox();
      if (box) {
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(
          page.viewportSize()?.height ?? 1000,
        );
      }
      await taskDialog.getByRole("button", { name: "Close" }).click();
      await tasksDrawer.getByRole("button", { name: "Close" }).click();
    } else {
      await expect(page.getByText("All Courses")).toBeVisible();
      await expect(page.getByRole("button", { name: "Tasks" })).not.toBeVisible();
    }

    if (width < 1024) {
      const agenda = page.getByRole("main", { name: "Calendar" });
      await expect(agenda.getByText("Calendar smoke task")).toBeVisible();
      await expect(agenda.getByText("Revision block")).toBeVisible();
      const listToggle = page.getByRole("button", { name: "List", exact: true });
      await expect(listToggle).toHaveAttribute("aria-pressed", "true");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.getByRole("button", { name: "Previous period" }).click();
      await choose("Today");
      await page.getByRole("button", { name: "Month", exact: true }).click();
      const monthView = page.locator("#mobile-calendar-month");
      await expect(monthView).toBeVisible();
      await expect(monthView.getByRole("button")).toHaveCount(42);
      await expect(monthView.getByRole("button", { pressed: true })).toHaveCount(1);
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(monthView).not.toBeVisible();
      await expect(page.getByLabel("Week view")).toBeVisible();
      await listToggle.click();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByRole("menuitem", { name: "Task" }).click();
      const taskDialog = page.getByRole("dialog").last();
      await expect(taskDialog.getByRole("heading", { name: "New Task" })).toBeVisible();
      await expect(taskDialog.locator('input[type="datetime-local"]')).toHaveValue(
        `${dateKey}T09:00`,
      );
    } else {
      await page.setViewportSize({ width, height: 1400 });
      await expect(page.getByLabel("Week view")).toBeVisible();
      await page.getByRole("button", { name: "Month", exact: true }).click();
      await expect(page.getByLabel("Month view")).toBeVisible();
      const weekToggle = page.getByRole("button", { name: "Week", exact: true });
      await weekToggle.click();
      await expect(weekToggle).toHaveAttribute("aria-pressed", "true");
      const weekView = page.getByLabel("Week view");
      await expect(weekView).toBeVisible();
      await expect(weekView.getByText("Calendar smoke task")).toBeVisible();
      await expect.poll(() => weekView.evaluate((element) =>
        element.scrollHeight === element.clientHeight && element.scrollTop === 0,
      )).toBe(true);
      const firstHour = await weekView.getByText("06:00").boundingBox();
      const weekBox = await weekView.boundingBox();
      expect(firstHour?.y).toBeGreaterThanOrEqual(weekBox?.y ?? 0);
    }
  });
});
