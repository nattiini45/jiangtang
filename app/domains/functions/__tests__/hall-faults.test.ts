import { describe, expect, it } from "vitest";
import { deriveFunctionState } from "../functions.state";
import { deviceImpact, hallBadges, hallSummary, shownDeviceState } from "../hall-faults";

const at = (day: number) => new Date(Date.UTC(2040, 0, day));
const fn = (
  name: string,
  state: "WORKS" | "LIMITED" | "DOWN" | "NO_KNOWN_FAULT" | "MISSING",
  faults: string[] = [],
  since = at(5),
  plural = false,
) => ({ name, plural, state, since, faults: faults.map((id) => ({ id })) });
const labels = (input: Parameters<typeof hallSummary>[0], locale: "de" | "en" = "en") =>
  hallBadges(locale, hallSummary(input)).map((badge) => badge.label);

describe("what is shown beside a hall's name", () => {
  it.each([
    ["nothing is wrong", "ALL_GOOD", [fn("Projection", "WORKS")], [], ["All good"]],
    [
      "a broken function replaces All good",
      "ALL_GOOD",
      [fn("Projection", "DOWN", ["a"])],
      ["a"],
      ["Projection doesn't work"],
    ],
    [
      "a limited function",
      "ALL_GOOD",
      [fn("Projection", "LIMITED", ["a"])],
      ["a"],
      ["Projection limited"],
    ],
    [
      "the worst is named and the rest counted",
      "ALL_GOOD",
      [fn("Sound", "LIMITED", ["b"], at(1)), fn("Projection", "DOWN", ["a"])],
      ["a", "b"],
      ["Projection doesn't work", "1 limited"],
    ],
    [
      "the oldest of several broken functions is named",
      "ALL_GOOD",
      [fn("Control", "DOWN", ["b"], at(9)), fn("Projection", "DOWN", ["a"], at(2))],
      ["a", "b"],
      ["Projection doesn't work", "1 more doesn't work"],
    ],
    [
      "a fault without function or device",
      "ALL_GOOD",
      [fn("Projection", "WORKS")],
      ["door"],
      ["1 open fault"],
    ],
    [
      "a broken function and a room fault",
      "ALL_GOOD",
      [fn("Projection", "DOWN", ["a"])],
      ["a", "door"],
      ["Projection doesn't work", "1 more fault"],
    ],
    [
      "a hand-set Works leaves the fault counted",
      "ALL_GOOD",
      [fn("Projection", "WORKS", ["a"])],
      ["a"],
      ["1 open fault"],
    ],
    [
      "a hand-set state without a fault is named",
      "ALL_GOOD",
      [fn("Projection", "DOWN")],
      [],
      ["Projection doesn't work"],
    ],
    [
      "a spare in place leaves a working function and an open fault",
      "ALL_GOOD",
      [fn("Projection", "NO_KNOWN_FAULT")],
      ["a"],
      ["1 open fault"],
    ],
    ["a gap is not a fault", "ALL_GOOD", [fn("Lighting", "MISSING")], [], ["All good"]],
    ["resolved again", "ALL_GOOD", [fn("Projection", "NO_KNOWN_FAULT")], [], ["All good"]],
    [
      "a closed hall leads with its status and counts faults",
      "OUT_OF_SERVICE",
      [fn("Projection", "DOWN", ["a"])],
      ["a"],
      ["Out of service", "1 open fault"],
    ],
    ["a closed hall without faults", "OUT_OF_SERVICE", [], [], ["Out of service"]],
    [
      "a status set by a person stays beside what is broken",
      "TECH_DEFECT",
      [fn("Projection", "DOWN", ["a"])],
      ["a"],
      ["Technical fault", "Projection doesn't work"],
    ],
    [
      "a status set by a person stays after the fault is gone",
      "MAINTENANCE_NEEDED",
      [fn("Projection", "NO_KNOWN_FAULT")],
      [],
      ["Maintenance needed"],
    ],
  ] as const)("%s", (_case, status, functions, faultIds, expected) => {
    expect(labels({ status, functions: [...functions], faultIds: [...faultIds] })).toEqual(
      expected,
    );
  });

  it("agrees the verb with a plural function name in both languages", () => {
    const input = {
      status: "ALL_GOOD" as const,
      functions: [fn("Ton und Mikrofone", "DOWN", ["a"], at(1), true)],
      faultIds: ["a"],
    };
    expect(labels(input, "de")).toEqual(["Ton und Mikrofone gehen nicht"]);
    expect(labels(input)).toEqual(["Ton und Mikrofone don't work"]);
  });
});

describe("what is shown at a device", () => {
  const fault = (impact: "DOWN" | "LIMITED" | null, functionId: string | null = null) => ({
    equipmentId: "a",
    functionId,
    impact,
  });
  it.each([
    ["no fault", "OPERATIONAL", [], "OPERATIONAL"],
    ["a fault takes the device down", "OPERATIONAL", [fault("DOWN")], "DOWN"],
    ["limited stays limited", "OPERATIONAL", [fault("LIMITED")], "LIMITED"],
    ["the worst fault wins", "OPERATIONAL", [fault("LIMITED"), fault("DOWN")], "DOWN"],
    ["an untriaged fault on a function", "OPERATIONAL", [fault(null, "picture")], "LIMITED"],
    ["an untriaged fault on the device alone", "OPERATIONAL", [fault(null)], "DOWN"],
    ["a status set by a person stays", "MAINTENANCE", [fault("DOWN")], "MAINTENANCE"],
    ["retired stays", "RETIRED", [fault("DOWN")], "RETIRED"],
  ] as const)("%s", (_case, status, faults, expected) => {
    expect(shownDeviceState(status, deviceImpact([...faults], "a"))).toBe(expected);
  });
});

describe("a fault that names a device but no function", () => {
  const device = {
    id: "a",
    role: "CARRIER" as const,
    status: "OPERATIONAL" as const,
    statusSince: at(1),
    substitutedBy: null,
  };
  const fault = (impact: "DOWN" | "LIMITED" | null) => ({
    id: "fault",
    equipmentId: "a",
    functionId: null,
    impact,
    occurredAt: at(2),
  });
  it.each([
    ["DOWN", "DOWN"],
    ["LIMITED", "LIMITED"],
    [null, "DOWN"],
  ] as const)("with impact %s leaves the function %s", (impact, state) => {
    const derived = deriveFunctionState([device], [fault(impact)]);
    expect(derived.state).toBe(state);
    expect(derived.causes).toMatchObject([{ deviceId: "a", ticketId: "fault", since: at(2) }]);
  });
  it("leaves the function alone while a spare is in place", () => {
    const spared = { ...device, substitutedBy: { status: "OPERATIONAL" as const } };
    expect(deriveFunctionState([spared], [fault("LIMITED")]).state).toBe("NO_KNOWN_FAULT");
  });
});
