import { db } from "~/lib/db.server";
import { listRoomTypes } from "./room-types.queries.server";
import {
  getFunctionStates,
  listRoomFunctions,
  type RoomFunctionState,
} from "~/domains/functions/functions.queries.server";
import {
  faultsWithoutFunction,
  listOpenHallFaults,
  withFaultImpact,
} from "~/domains/functions/hall-faults.server";
import { hallSummary, type HallSummary, type Severity } from "~/domains/functions/hall-faults";
import { withFieldValues } from "~/lib/custom-fields/display.server";
import type { FilledField } from "~/lib/custom-fields/fields";
import {
  kindSelect,
  withEquipmentKinds,
  type EquipmentKindSummary,
} from "~/lib/equipment-kinds/kinds.server";
import {
  listAttachments,
  type AttachmentRow,
} from "~/domains/attachments/attachments.queries.server";
import {
  ENTITY_TYPE,
  listEntityHistory,
  type ActivityEntry,
} from "~/domains/tickets/tickets.history.server";
import type {
  EquipmentCategory,
  Equipment,
  EquipmentStatus,
  RoomStatus,
  TicketStatus,
  TicketType,
} from "~/generated/prisma/client";

/**
 * Per-room dashboard data: the room with its campus, building and equipment,
 * plus the room's tickets, attachments and activity history.
 *
 * Tickets are read with `db.ticket` directly instead of through
 * `tickets.queries.server.ts`: the dashboard needs exactly `TicketSummary` and a
 * hard 50-row cap, and `listTickets()` offers neither (it returns a richer row
 * shape with no limit). This is a read-only projection — ticket writes stay in
 * the tickets domain's audited mutations.
 */

export interface TicketSummary {
  id: string;
  type: TicketType;
  status: TicketStatus;
  title: string;
  occurredAt: Date;
  resolvedAt: Date | null;
}

export interface DashboardEquipment extends Pick<
  Equipment,
  | "serial"
  | "hostname"
  | "ipAddress"
  | "macAddress"
  | "dellServiceTag"
  | "dellExpressTag"
  | "micKind"
  | "band"
  | "channelLabel"
  | "lampType"
  | "lastLampChangeAt"
  | "color"
> {
  id: string;
  name: string | null;
  category: EquipmentCategory;
  kind: EquipmentKindSummary;
  status: EquipmentStatus;
  assetTag: string | null;
  modelName: string | null;
  frequencyMhz: number | null;
  fields: FilledField[];
  faultImpact: Severity | null;
}

export interface DashboardRoom {
  roomTypeName?: string | null;
  fields: FilledField[];
  id: string;
  slug: string;
  name: string;
  roomNumber: string | null;
  status: RoomStatus;
  capacity: number | null;
  owner: string | null;
  campus: { name: string } | null;
  building: { name: string } | null;
  hasProjector: boolean;
  hasMicrophony: boolean;
  hasBlackboard: boolean;
  hasWebConference: boolean;
  hasAutoRecording: boolean;
  mediaKeyRequired: boolean;
  videoInputs: string[];
  audioOutputs: string[];
  bookingUrl: string | null;
  manualUrl: string | null;
  virtualTourUrl: string | null;
  tipsNotes: string | null;
  knownIssues: string | null;
  renewalStatus: string | null;
  lastCheckedAt: Date | null;
}

export interface RoomDashboardData {
  fixFunctions: { id: string; name: string }[];
  functions: RoomFunctionState[];
  hall: HallSummary;
  roomFaults: Awaited<ReturnType<typeof listOpenHallFaults>>;
  room: DashboardRoom;
  equipment: DashboardEquipment[];
  openTickets: TicketSummary[];
  recentTickets: TicketSummary[];
  attachments: AttachmentRow[];
  history: ActivityEntry[];
}

export async function getRoomDashboard(slug: string): Promise<RoomDashboardData | null> {
  const room = await db.room.findUnique({
    where: { slug },
    include: {
      campus: { select: { name: true } },
      building: { select: { name: true } },
      equipment: {
        orderBy: [{ category: "asc" }, { name: "asc" }],
        include: { kind: { select: kindSelect }, model: { select: { name: true } } },
      },
    },
  });
  if (!room) return null;

  const tickets = await db.ticket.findMany({
    where: { OR: [{ roomId: room.id }, { roomId: null, equipment: { roomId: room.id } }] },
    orderBy: { occurredAt: "desc" },
    take: 50,
    select: { id: true, type: true, status: true, title: true, occurredAt: true, resolvedAt: true },
  });

  const attachments = await listAttachments({ roomId: room.id });
  const history = await listEntityHistory(ENTITY_TYPE.room, room.id, 20);

  const equipment: DashboardEquipment[] = (
    await withFaultImpact(
      await withFieldValues("EQUIPMENT", await withEquipmentKinds(room.equipment)),
    )
  ).map((e) => ({
    faultImpact: e.faultImpact,
    fields: e.fields,
    id: e.id,
    name: e.name,
    category: e.category,
    kind: e.kind,
    status: e.status,
    assetTag: e.assetTag,
    modelName: e.model?.name ?? null,
    serial: e.serial,
    hostname: e.hostname,
    ipAddress: e.ipAddress,
    macAddress: e.macAddress,
    dellServiceTag: e.dellServiceTag,
    dellExpressTag: e.dellExpressTag,
    micKind: e.micKind,
    frequencyMhz: e.frequencyMhz?.toNumber() ?? null,
    band: e.band,
    channelLabel: e.channelLabel,
    lampType: e.lampType,
    lastLampChangeAt: e.lastLampChangeAt,
    color: e.color,
  }));

  const dashboardRoom: DashboardRoom = {
    roomTypeName: (await listRoomTypes()).find((type) => type.id === room.roomTypeId)?.name ?? null,
    fields: (await withFieldValues("ROOM", [room]))[0].fields,
    id: room.id,
    slug: room.slug,
    name: room.name,
    roomNumber: room.roomNumber,
    status: room.status,
    capacity: room.capacity,
    owner: room.owner,
    campus: room.campus,
    building: room.building,
    hasProjector: room.hasProjector,
    hasMicrophony: room.hasMicrophony,
    hasBlackboard: room.hasBlackboard,
    hasWebConference: room.hasWebConference,
    hasAutoRecording: room.hasAutoRecording,
    mediaKeyRequired: room.mediaKeyRequired,
    videoInputs: room.videoInputs,
    audioOutputs: room.audioOutputs,
    bookingUrl: room.bookingUrl,
    manualUrl: room.manualUrl,
    virtualTourUrl: room.virtualTourUrl,
    tipsNotes: room.tipsNotes,
    knownIssues: room.knownIssues,
    renewalStatus: room.renewalStatus,
    lastCheckedAt: room.lastCheckedAt,
  };

  const functions = await getFunctionStates({ roomIds: [room.id] });
  const faults = await listOpenHallFaults([room.id]);

  return {
    fixFunctions: (await listRoomFunctions()).map(({ id, name }) => ({ id, name })),
    functions,
    hall: hallSummary({ status: room.status, functions, faultIds: faults.map((f) => f.id) }),
    roomFaults: faultsWithoutFunction(faults, functions),
    room: dashboardRoom,
    equipment,
    openTickets: tickets.filter((t) => t.status === "OPEN" || t.status === "IN_PROGRESS"),
    recentTickets: tickets.slice(0, 8),
    attachments,
    history,
  };
}
