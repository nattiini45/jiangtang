import { describe, expect, it, vi } from "vitest";
import { countAccessRequests, listAccessRequests } from "~/domains/auth/access-requests.server";
import { loader } from "~/routes/_desktop.admin.sign-up/route";

vi.mock("~/lib/auth.server", () => ({ requireRole: vi.fn() }));
vi.mock("~/domains/auth/account-mail.server", () => ({ accountMailReady: async () => true }));
vi.mock("~/domains/auth/signup-policy.server", () => ({
  getSignupPolicy: async () => ({}),
  saveSignupPolicy: vi.fn(),
}));
vi.mock("~/domains/auth/access-requests.server", () => ({
  countAccessRequests: vi.fn(),
  decideAccessRequest: vi.fn(),
  listAccessRequests: vi.fn(),
}));

describe("approval queue loader", () => {
  it("shows the new last page when a page empties between counting and reading", async () => {
    const row = {
      id: "a",
      email: "a@example.test",
      name: "A",
      note: null,
      verifiedAt: new Date(0),
    };
    vi.mocked(countAccessRequests).mockResolvedValueOnce(51).mockResolvedValue(50);
    vi.mocked(listAccessRequests).mockResolvedValueOnce([]).mockResolvedValue([row]);

    const result = await loader({
      request: new Request("http://localhost/admin/sign-up?page=2"),
    } as Parameters<typeof loader>[0]);

    expect(result.data).toMatchObject({ total: 50, page: 1, requests: [row] });
    expect(listAccessRequests).toHaveBeenLastCalledWith({ offset: 0, limit: 50 });
  });

  it("does not report a waiting request when the only one is decided mid-read", async () => {
    vi.mocked(countAccessRequests).mockResolvedValueOnce(1).mockResolvedValue(0);
    vi.mocked(listAccessRequests).mockResolvedValue([]);

    const result = await loader({
      request: new Request("http://localhost/admin/sign-up"),
    } as Parameters<typeof loader>[0]);

    expect(result.data).toMatchObject({ total: 0, page: 1, requests: [] });
  });
});
