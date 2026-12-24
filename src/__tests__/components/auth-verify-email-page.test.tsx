// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import VerifyEmailPage from "@/app/verify-email/page";
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams({ token: "synthetic-verification" }),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  default: () => ({ t: (text: string) => text }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("requires an explicit owner password instead of verifying on navigation", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: "Choose a strong password" }, { status: 400 }),
    );
  vi.stubGlobal("fetch", fetch);
  render(<VerifyEmailPage />);
  const password = await screen.findByLabelText("New password");
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(password, { target: { value: "MailboxOwner123" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
  await screen.findByText("Choose a strong password");
  expect(fetch).toHaveBeenCalledWith(
    "/api/auth/verify-email",
    expect.objectContaining({
      body: '{"token":"synthetic-verification","password":"MailboxOwner123"}',
    }),
  );
});

it("names the unmet password rule before calling the server", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<VerifyEmailPage />);
  fireEvent.change(await screen.findByLabelText("New password"), {
    target: { value: "nouppercase1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
  await screen.findByText("Password must contain at least one uppercase letter");
  expect(fetch).not.toHaveBeenCalled();
});

it("lets the owner of an expired link ask for a new one", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: "Invalid or expired verification token" }, { status: 400 }),
    )
    .mockResolvedValueOnce(Response.json({ message: "ok" }));
  vi.stubGlobal("fetch", fetch);
  render(<VerifyEmailPage />);
  fireEvent.change(await screen.findByLabelText("New password"), {
    target: { value: "MailboxOwner123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
  fireEvent.change(await screen.findByLabelText("Email address"), {
    target: { value: "owner@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
  await screen.findByRole("status");
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/auth/resend-verification",
    expect.objectContaining({ body: '{"email":"owner@example.test"}' }),
  );
});
