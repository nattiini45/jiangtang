import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "~/lib/db.server";
import { txWithAudit } from "~/lib/audit.server";
import { loader as loadRooms } from "~/routes/_desktop.rooms._index/route";
import { createTicket, transitionTicket } from "~/domains/tickets/tickets.mutations.server";
import { ticketCreateSchema } from "~/domains/tickets/tickets.schema";
import { createEquipment, setSubstitution } from "~/domains/inventory/inventory.mutations.server";
import { equipmentCreateSchema } from "~/domains/inventory/inventory.schema";
import { getRoomDashboard } from "~/domains/rooms/rooms.dashboard.server";
import { reconcileFunctionsInTx } from "../functions.library.server";
import { getFunctionStates } from "../functions.queries.server";
import { setFunctionState } from "../rounds.mutations.server";
import {
  getHallSummaries,
  hallLabel,
  listRoomFaultRows,
  withShownDeviceState,
} from "../hall-faults.server";

vi.mock("~/lib/auth.server", async (original) => ({
  ...(await original<typeof import("~/lib/auth.server")>()),
  requireUser: vi.fn(async () => ({ id: "synthetic-member", role: "MEMBER" })),
}));

const actor = { name: "Synthetic hall technician", role: "ADMIN" };
const run = `hall-status-${Date.now().toString(36)}`;
const roomIds: string[] = [];
const equipmentIds: string[] = [];
let picture: string;
let pictureName: string;

beforeAll(async () => {
  await txWithAudit(actor, reconcileFunctionsInTx);
  const definition = await db.roomFunction.findUniqueOrThrow({ where: { systemKey: "picture" } });
  picture = definition.id;
  pictureName = definition.name;
});
afterAll(async () => {
  await db.ticket.deleteMany({
    where: { OR: [{ roomId: { in: roomIds } }, { equipmentId: { in: equipmentIds } }] },
  });
  await db.functionOverride.deleteMany({ where: { roomId: { in: roomIds } } });
  await db.equipment.updateMany({
    where: { id: { in: equipmentIds } },
    data: { substitutingForId: null },
  });
  await db.equipment.deleteMany({ where: { id: { in: equipmentIds } } });
  await db.room.deleteMany({ where: { id: { in: roomIds } } });
  await db.$disconnect();
});

async function hall(status: "ALL_GOOD" | "TECH_DEFECT" | "OUT_OF_SERVICE" = "ALL_GOOD") {
  const name = `${run}-${roomIds.length}`;
  const room = await db.room.create({ data: { name, slug: name, status } });
  roomIds.push(room.id);
  return room;
}

async function projector(roomId: string | null) {
  const device = await createEquipment(
    actor,
    equipmentCreateSchema.parse({
      name: `${run}-projector-${equipmentIds.length}`,
      category: "PROJECTOR",
      roomId: roomId ?? "",
      mobility: roomId ? "FIXED" : "POOLED",
    }),
  );
  equipmentIds.push(device.id);
  return device;
}

const report = (input: Record<string, unknown>) =>
  createTicket(actor, ticketCreateSchema.parse({ title: "Synthetic fault", ...input }));
const resolve = (id: string) =>
  transitionTicket(actor, id, { status: "RESOLVED", resolution: "Synthetic repair" });

async function shown(roomId: string) {
  const summary = (await getHallSummaries([roomId])).get(roomId)!;
  const state = (await getFunctionStates({ roomIds: [roomId] })).find(
    (row) => row.functionId === picture,
  )?.state;
  return { label: hallLabel("en", summary), state };
}

async function deviceState(id: string) {
  const device = await db.equipment.findUniqueOrThrow({ where: { id } });
  return (await withShownDeviceState([device]))[0].shownState;
}

async function listed(roomId: string) {
  return (await listRoomFaultRows(await getFunctionStates())).filter(
    (row) => row.roomId === roomId,
  );
}

async function listedAsAllGood() {
  const data = await loadRooms({
    request: new Request("http://localhost/rooms?status=ALL_GOOD"),
    params: {},
  } as never);
  return data.rooms.map((room) => room.id).filter((id) => roomIds.includes(id));
}

describe("what a hall shows from reporting to resolving", () => {
  it("names the broken function, marks the device and goes back once resolved", async () => {
    const room = await hall();
    const device = await projector(room.id);
    expect(await listedAsAllGood()).toContain(room.id);

    const fault = await report({
      roomId: room.id,
      functionId: picture,
      equipmentId: device.id,
      impact: "DOWN",
    });
    expect(await shown(room.id)).toEqual({ label: `${pictureName} doesn't work`, state: "DOWN" });
    expect(await deviceState(device.id)).toBe("DOWN");
    expect(await listedAsAllGood()).not.toContain(room.id);
    expect((await db.room.findUniqueOrThrow({ where: { id: room.id } })).status).toBe("ALL_GOOD");
    expect((await db.equipment.findUniqueOrThrow({ where: { id: device.id } })).status).toBe(
      "OPERATIONAL",
    );

    await resolve(fault.id);
    expect(await shown(room.id)).toEqual({ label: "All good", state: "NO_KNOWN_FAULT" });
    expect(await deviceState(device.id)).toBe("OPERATIONAL");
    expect(await listedAsAllGood()).toContain(room.id);
  });

  it("honours Limited for a fault that names only the device", async () => {
    const room = await hall();
    const device = await projector(room.id);
    await report({ roomId: room.id, equipmentId: device.id, impact: "LIMITED" });
    expect(await shown(room.id)).toEqual({ label: `${pictureName} limited`, state: "LIMITED" });
    expect(await deviceState(device.id)).toBe("LIMITED");
  });

  it("counts a fault without function or device and lists it as the room's", async () => {
    const room = await hall();
    const fault = await report({ roomId: room.id });
    expect((await shown(room.id)).label).toBe("1 open fault");
    expect(await listedAsAllGood()).not.toContain(room.id);
    expect(await listed(room.id)).toMatchObject([
      { anchor: `room-fault-${fault.id}`, functionId: null },
    ]);
    await resolve(fault.id);
    expect((await shown(room.id)).label).toBe("All good");
    expect(await listed(room.id)).toEqual([]);
  });

  it("keeps a working function but an open fault while a spare is in place", async () => {
    const room = await hall();
    const device = await projector(room.id);
    const spare = await projector(null);
    await setSubstitution(actor, { spareId: spare.id, faultyId: device.id });
    const fault = await report({ roomId: room.id, equipmentId: device.id, impact: "DOWN" });
    expect(await shown(room.id)).toEqual({ label: "1 open fault", state: "NO_KNOWN_FAULT" });
    expect(await deviceState(device.id)).toBe("DOWN");
    expect(await listed(room.id)).toMatchObject([
      {
        name: device.name,
        state: "DOWN",
        anchor: `function-${picture}`,
        faults: [{ id: fault.id }],
      },
    ]);
    await resolve(fault.id);
    expect(await listed(room.id)).toEqual([]);
  });

  it("lets a newer state set by hand win for the function but still counts the fault", async () => {
    const room = await hall();
    const device = await projector(room.id);
    await report({ roomId: room.id, functionId: picture, equipmentId: device.id, impact: "DOWN" });
    await setFunctionState(actor, {
      roomId: room.id,
      functionId: picture,
      state: "WORKS",
      reason: "Synthetic workaround",
    });
    expect(await shown(room.id)).toEqual({ label: "1 open fault", state: "WORKS" });
    expect(await deviceState(device.id)).toBe("DOWN");
    expect(await listed(room.id)).toMatchObject([
      { name: device.name, state: "DOWN", anchor: `function-${picture}` },
    ]);
  });

  it("keeps a status somebody set after the fault is resolved", async () => {
    const room = await hall("TECH_DEFECT");
    await projector(room.id);
    const fault = await report({ roomId: room.id, functionId: picture, impact: "DOWN" });
    expect((await shown(room.id)).label).toBe(`Technical fault · ${pictureName} doesn't work`);
    await resolve(fault.id);
    expect((await shown(room.id)).label).toBe("Technical fault");
  });

  it("leads with the status of a hall closed by hand", async () => {
    const room = await hall("OUT_OF_SERVICE");
    await projector(room.id);
    await report({ roomId: room.id, functionId: picture, impact: "DOWN" });
    expect((await shown(room.id)).label).toBe("Out of service · 1 open fault");
  });

  it("lists a ticket that names only a device among the hall's tickets", async () => {
    const room = await hall();
    const device = await projector(room.id);
    const fault = await report({ equipmentId: device.id, impact: "DOWN" });
    expect(fault.roomId).toBeNull();
    expect((await shown(room.id)).state).toBe("DOWN");
    const dashboard = await getRoomDashboard(room.slug);
    expect(dashboard!.openTickets.map((ticket) => ticket.id)).toEqual([fault.id]);
  });
});
