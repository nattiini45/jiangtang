import type { EquipmentStatus, FaultImpact, RoomStatus } from "~/generated/prisma/client";
import { t } from "~/i18n";
import type { Locale } from "~/i18n/locales";
import { statusToken, type StatusTone } from "~/lib/status";

export type Severity = "DOWN" | "LIMITED";

type NamedFault = {
  equipmentId: string | null;
  functionId: string | null;
  impact: FaultImpact | null;
};

export function faultImpact(fault: Omit<NamedFault, "equipmentId">): Severity {
  return fault.impact ?? (fault.functionId ? "LIMITED" : "DOWN");
}

export function deviceImpact(faults: NamedFault[], equipmentId: string): Severity | null {
  const impacts = faults.filter((fault) => fault.equipmentId === equipmentId).map(faultImpact);
  if (!impacts.length) return null;
  return impacts.includes("DOWN") ? "DOWN" : "LIMITED";
}

export function shownDeviceState(status: EquipmentStatus, impact: Severity | null) {
  return status === "OPERATIONAL" && impact ? impact : status;
}

type HallFunction = {
  name: string;
  plural: boolean;
  state: "WORKS" | "LIMITED" | "DOWN" | "NO_KNOWN_FAULT" | "MISSING";
  since: Date | null;
  faults: { id: string }[];
};

export function hallSummary({
  status,
  functions,
  faultIds,
}: {
  status: RoomStatus;
  functions: HallFunction[];
  faultIds: string[];
}) {
  const broken = functions
    .filter((row) => row.state === "DOWN" || row.state === "LIMITED")
    .sort(
      (a, b) =>
        Number(b.state === "DOWN") - Number(a.state === "DOWN") ||
        (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0),
    );
  const named = new Set(broken.flatMap((row) => row.faults.map((fault) => fault.id)));
  const otherFaults = faultIds.filter((id) => !named.has(id)).length;
  const closed = status === "OUT_OF_SERVICE";
  const worst = closed ? null : (broken[0] ?? null);
  const rest = worst ? broken.slice(1) : [];
  const openFaults = closed ? faultIds.length : otherFaults;
  return {
    stored: status === "ALL_GOOD" && (worst || openFaults) ? null : status,
    worst: worst
      ? { name: worst.name, plural: worst.plural, state: worst.state as Severity }
      : null,
    moreDown: rest.filter((row) => row.state === "DOWN").length,
    moreLimited: rest.filter((row) => row.state === "LIMITED").length,
    openFaults,
  };
}

export type HallSummary = ReturnType<typeof hallSummary>;
export type ShownRoomState = HallSummary & { label: string };

export function hallBadges(locale: Locale, summary: HallSummary) {
  const badges: { tone: StatusTone; label: string }[] = [];
  if (summary.stored) badges.push(statusToken(locale, "room", summary.stored));
  const { worst, moreDown, moreLimited, openFaults } = summary;
  if (worst)
    badges.push({
      tone: worst.state === "DOWN" ? "fault" : "warning",
      label: t(
        locale,
        worst.state === "LIMITED"
          ? "functions.hall.limited"
          : worst.plural
            ? "functions.hall.downPlural"
            : "functions.hall.down",
        { name: worst.name },
      ),
    });
  if (moreDown)
    badges.push({
      tone: "fault",
      label: t(locale, moreDown === 1 ? "functions.hall.moreDown.one" : "functions.hall.moreDown", {
        count: moreDown,
      }),
    });
  if (moreLimited)
    badges.push({
      tone: "warning",
      label: t(locale, "functions.hall.moreLimited", { count: moreLimited }),
    });
  if (openFaults) {
    const key = worst
      ? openFaults === 1
        ? "functions.hall.moreFaults.one"
        : "functions.hall.moreFaults"
      : openFaults === 1
        ? "functions.hall.openFaults.one"
        : "functions.hall.openFaults";
    badges.push({
      tone: summary.stored === "OUT_OF_SERVICE" ? "neutral" : "warning",
      label: t(locale, key, { count: openFaults }),
    });
  }
  return badges.map(({ tone, label }) => ({ tone, label }));
}
