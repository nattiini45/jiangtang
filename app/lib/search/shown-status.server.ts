import { db } from "~/lib/db.server";
import { t } from "~/i18n";
import { workspaceLocale } from "~/i18n/locale.server";
import { statusLabel } from "~/lib/status";
import { shownDeviceState } from "~/domains/functions/hall-faults";
import {
  getHallSummaries,
  hallLabel,
  withFaultImpact,
} from "~/domains/functions/hall-faults.server";

type Hit = { sourceType: string; sourceId: string };

/** Per device or room hit, the indexed status line and the line to show instead. */
export async function shownStatusLines(hits: Hit[]) {
  const ids = (type: string) =>
    hits.filter((hit) => hit.sourceType === type).map((hit) => hit.sourceId);
  const roomIds = ids("ROOM");
  const equipmentIds = ids("EQUIPMENT");
  const locale = workspaceLocale();
  const line = (label: string) => `${t(locale, "search.meta.status")}: ${label}`;
  const lines = new Map<string, { stored: string; shown: string }>();

  if (roomIds.length) {
    const [rooms, summaries] = await Promise.all([
      db.room.findMany({ where: { id: { in: roomIds } }, select: { id: true, status: true } }),
      getHallSummaries(roomIds),
    ]);
    for (const room of rooms)
      lines.set(`ROOM:${room.id}`, {
        stored: line(statusLabel(locale, "room", room.status)),
        shown: line(hallLabel(locale, summaries.get(room.id)!)),
      });
  }
  if (equipmentIds.length) {
    const devices = await db.equipment.findMany({
      where: { id: { in: equipmentIds } },
      select: { id: true, status: true },
    });
    for (const device of await withFaultImpact(devices)) {
      const shown = shownDeviceState(device.status, device.faultImpact);
      if (shown !== "DOWN" && shown !== "LIMITED") continue;
      lines.set(`EQUIPMENT:${device.id}`, {
        stored: line(statusLabel(locale, "equipment", device.status)),
        shown: line(t(locale, `functions.state.${shown}`)),
      });
    }
  }
  return lines;
}
