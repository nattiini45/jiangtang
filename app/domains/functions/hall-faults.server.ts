import { db } from "~/lib/db.server";
import { currentLocale } from "~/i18n/request-locale.server";
import { t } from "~/i18n";
import type { Locale } from "~/i18n/locales";
import { getFunctionStates, type RoomFunctionState } from "./functions.queries.server";
import {
  deviceImpact,
  faultImpact,
  hallBadges,
  hallSummary,
  shownDeviceState,
  type HallSummary,
} from "./hall-faults";

const OPEN_INCIDENT = {
  type: "INCIDENT" as const,
  status: { in: ["OPEN" as const, "IN_PROGRESS" as const] },
};

const faultSelect = {
  id: true,
  title: true,
  roomId: true,
  equipmentId: true,
  functionId: true,
  impact: true,
  occurredAt: true,
  assignees: { select: { id: true, name: true } },
};

/** A fault belongs to its own room, or to the device's room when it has none. */
export async function listOpenHallFaults(roomIds?: string[]) {
  const rooms = roomIds ? { in: roomIds } : { not: null };
  const faults = await db.ticket.findMany({
    where: {
      ...OPEN_INCIDENT,
      OR: [{ roomId: rooms }, { roomId: null, equipment: { roomId: rooms } }],
    },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: { ...faultSelect, equipment: { select: { roomId: true } } },
  });
  return faults.map(({ equipment, ...fault }) => ({
    ...fault,
    hallId: (fault.roomId ?? equipment?.roomId)!,
  }));
}

type HallFault = Awaited<ReturnType<typeof listOpenHallFaults>>[number];

export function faultsWithoutFunction(faults: HallFault[], states: RoomFunctionState[]) {
  const listed = new Set(
    states.flatMap((row) => row.faults.map((fault) => `${row.roomId}:${fault.id}`)),
  );
  return faults.filter((fault) => !listed.has(`${fault.hallId}:${fault.id}`));
}

export async function getHallSummaries(roomIds?: string[]) {
  const [rooms, states, faults] = await Promise.all([
    db.room.findMany({
      where: { id: roomIds ? { in: roomIds } : undefined },
      select: { id: true, status: true },
    }),
    getFunctionStates({ roomIds }),
    listOpenHallFaults(roomIds),
  ]);
  return new Map(
    rooms.map((room) => [
      room.id,
      hallSummary({
        status: room.status,
        functions: states.filter((row) => row.roomId === room.id),
        faultIds: faults.filter((fault) => fault.hallId === room.id).map((fault) => fault.id),
      }),
    ]),
  );
}

export function hallLabel(locale: Locale, summary: HallSummary) {
  return hallBadges(locale, summary)
    .map((badge) => badge.label)
    .join(" · ");
}

export async function withShownRoomState<T extends { id: string }>(rooms: T[]) {
  const summaries = await getHallSummaries(rooms.map((room) => room.id));
  const locale = currentLocale();
  return rooms.map((room) => {
    const summary = summaries.get(room.id)!;
    return { ...room, shownState: { ...summary, label: hallLabel(locale, summary) } };
  });
}

export async function listOpenDeviceFaults(equipmentIds: string[]) {
  return db.ticket.findMany({
    where: { ...OPEN_INCIDENT, equipmentId: { in: equipmentIds } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: faultSelect,
  });
}

export async function withFaultImpact<T extends { id: string }>(devices: T[]) {
  const faults = await listOpenDeviceFaults(devices.map((device) => device.id));
  return devices.map((device) => ({ ...device, faultImpact: deviceImpact(faults, device.id) }));
}

export async function withShownDeviceState<
  T extends { id: string; status: Parameters<typeof shownDeviceState>[0] },
>(devices: T[]) {
  return (await withFaultImpact(devices)).map(({ faultImpact, ...device }) => ({
    ...(device as unknown as T),
    shownState: shownDeviceState(device.status as T["status"], faultImpact),
  }));
}

/**
 * Faults no broken function row carries, shaped like a function row for the two fault lists.
 * A fault a spare or a hand-set state keeps out of the function's state still needs a repair.
 */
export async function listRoomFaultRows(states: RoomFunctionState[]) {
  const broken = states.filter((row) => row.state === "DOWN" || row.state === "LIMITED");
  const faults = faultsWithoutFunction(await listOpenHallFaults(), broken);
  const rooms = await db.room.findMany({
    where: { id: { in: faults.map((fault) => fault.hallId) } },
    select: {
      id: true,
      slug: true,
      name: true,
      roomNumber: true,
      campusId: true,
      buildingId: true,
      campus: { select: { name: true } },
      building: { select: { name: true } },
    },
  });
  const locale = currentLocale();
  return faults.map((fault) => {
    const room = rooms.find((room) => room.id === fault.hallId)!;
    const carrier = states.find(
      (row) => row.roomId === fault.hallId && row.faults.some((entry) => entry.id === fault.id),
    );
    const device = carrier?.devices.find((device) => device.id === fault.equipmentId);
    return {
      anchor: carrier ? `function-${carrier.functionId}` : `room-fault-${fault.id}`,
      functionId: null,
      name: carrier
        ? (device?.name ?? t(locale, "functions.openFault"))
        : t(locale, "functions.roomFault"),
      state: faultImpact(fault),
      since: fault.occurredAt,
      roomId: room.id,
      roomSlug: room.slug,
      roomName: room.name,
      roomNumber: room.roomNumber,
      campusId: room.campusId,
      buildingId: room.buildingId,
      campusName: room.campus?.name ?? null,
      buildingName: room.building?.name ?? null,
      faults: [fault],
      causes: [],
      devices: [],
      knownFixes: [],
      manualReason: null,
    };
  });
}
