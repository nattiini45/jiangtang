import { afterEach, describe, expect, it, vi } from "vitest";
import { action as uploadAction } from "~/routes/attachments.upload/route";
import { uploadTicketPhotos } from "../upload-photos";

vi.mock("~/lib/auth.server", async (original) => ({
  ...(await original<typeof import("~/lib/auth.server")>()),
  requireUser: vi.fn(async () => ({ id: "synthetic-other", name: "Synthetic", role: "MEMBER" })),
}));

const photo = new File(["x"], "fault.png", { type: "image/png" });
const answer = (path: string) =>
  ({ ok: true, url: `http://localhost${path}` }) as unknown as Response;

afterEach(() => vi.unstubAllGlobals());

describe("photos of a reported fault", () => {
  it("counts a photo answered by the sign-in page as not arrived", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer("/login?next=%2Fattachments%2Fupload")),
    );
    expect(await uploadTicketPhotos("synthetic", [photo], "/tickets/synthetic")).toEqual([photo]);
  });

  it("is refused for an account other than the one that reported", async () => {
    const request = new Request("http://localhost/attachments/upload", {
      method: "POST",
      headers: { "x-jiangtang-capture-owner": "synthetic-owner" },
      body: new FormData(),
    });
    await expect(uploadAction({ request, params: {} } as never)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("says who reported, so another account cannot add the photo", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => answer("/tickets/synthetic"));
    vi.stubGlobal("fetch", fetch);
    expect(
      await uploadTicketPhotos("synthetic", [photo], "/tickets/synthetic", "synthetic-owner"),
    ).toEqual([]);
    expect(new Headers(fetch.mock.calls[0][1].headers).get("x-jiangtang-capture-owner")).toBe(
      "synthetic-owner",
    );
  });
});
