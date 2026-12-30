/**
 * The generated code index stays honest and reproducible.
 *
 * docs/CODE-INDEX.md is produced by scripts/generate-code-index.ts (`pnpm code-index`).
 * These checks read the filesystem only — no database, no application module — so the
 * index can be verified anywhere. They assert the builder sees the real project (known
 * routes, domains, models and tests are present) and that rendering is deterministic, so
 * regenerating over unchanged code writes a byte-identical file.
 */

import { describe, expect, it } from "vitest";
import { buildCodeIndex, renderMarkdown } from "../scripts/generate-code-index";

describe("code index", () => {
  const index = buildCodeIndex();

  it("lists the routes of both surfaces and the public routes", () => {
    expect(index.routes.desktop.length).toBeGreaterThan(0);
    expect(index.routes.mobile.length).toBeGreaterThan(0);
    expect(index.routes.other.length).toBeGreaterThan(0);
    expect(index.routes.desktop.some((r) => r.startsWith("_desktop.tasks"))).toBe(true);
    expect(index.routes.mobile).toContain("m._index");
    expect(index.routes.other).toContain("api.search");
  });

  it("summarises every domain module", () => {
    const names = index.domains.map((domain) => domain.name);
    expect(names).toContain("tasks");
    expect(names).toContain("rooms");
    expect(names).toContain("inventory");
    for (const domain of index.domains) {
      expect(domain.summary).toMatch(/\d+ file/);
    }
  });

  it("reads the schema models and enums, not relation fields named like them", () => {
    expect(index.models).toContain("Room");
    expect(index.models).toContain("EventRoomBooking");
    expect(index.models).toContain("Task");
    // Relation fields named `model` (of type EquipmentModel) must not be counted as
    // declarations: EquipmentModel is declared exactly once, at schema.prisma:337.
    expect(index.models.filter((m) => m === "EquipmentModel")).toHaveLength(1);
    expect(index.enums.length).toBeGreaterThan(0);
  });

  it("lists the cross-cutting, end-to-end and colocated tests", () => {
    expect(index.tests.suites).toContain("search-query.test.ts");
    expect(index.tests.suites).toContain("routes/route-auth-guard.test.ts");
    expect(index.tests.e2e.length).toBeGreaterThan(0);
    expect(index.tests.colocated).toContain("app/domains/tasks/__tests__");
    expect(index.tests.colocated).toContain("docs/__tests__");
  });

  it("renders deterministically", () => {
    const first = renderMarkdown(buildCodeIndex());
    const second = renderMarkdown(buildCodeIndex());
    expect(first).toBe(second);
    expect(first).toContain("# Code index");
    expect(first).toContain("## Routes");
    expect(first).toContain("## Domain modules");
    expect(first).toContain("## Schema");
    expect(first).toContain("## Tests");
  });
});
