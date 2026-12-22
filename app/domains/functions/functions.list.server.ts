import { listCampuses, listBuildings } from "~/domains/rooms/rooms.queries.server";
import {
  compareByAge,
  getFunctionStates,
  listNotWorking,
  listRoomFunctions,
} from "./functions.queries.server";
import { listRoomFaultRows } from "./hall-faults.server";

export async function getFunctionList(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state");
  const filters = {
    functionId: params.get("functionId") || "",
    campusId: params.get("campusId") || "",
    buildingId: params.get("buildingId") || "",
    state: state === "DOWN" || state === "LIMITED" ? state : "",
    unassigned: params.get("unassigned") === "true",
    newestFirst: params.get("sort") === "newest",
  } as const;
  const states = await getFunctionStates();
  const [broken, roomFaults, functions, campuses, buildings] = await Promise.all([
    listNotWorking({ ...filters, state: filters.state || undefined }, states),
    filters.functionId ? [] : listRoomFaultRows(states),
    listRoomFunctions(),
    listCampuses(),
    listBuildings(),
  ]);
  const rows = [
    ...broken.map((row) => ({ ...row, anchor: `function-${row.functionId}` })),
    ...roomFaults.filter(
      (row) =>
        (!filters.campusId || row.campusId === filters.campusId) &&
        (!filters.buildingId || row.buildingId === filters.buildingId) &&
        (!filters.state || row.state === filters.state) &&
        (!filters.unassigned || row.faults.every((fault) => !fault.assignees.length)),
    ),
  ].sort((a, b) => compareByAge(a, b, filters.newestFirst) || a.roomName.localeCompare(b.roomName));
  return { rows, functions, campuses, buildings, filters, now: new Date() };
}
