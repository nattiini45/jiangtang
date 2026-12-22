import { Link } from "react-router";
import { DateCell, StatusCell, type ColumnDef } from "~/components/data-grid";
import type { RoomListRow } from "~/domains/rooms/rooms.queries.server";
import { hallBadges, type ShownRoomState } from "~/domains/functions/hall-faults";
import { HallBadges } from "~/components/rooms/fault-badges";
import type { Translate } from "~/i18n";

const dash = <span className="text-muted-foreground">—</span>;

type Row = RoomListRow & { shownState?: ShownRoomState };

export function roomColumns<T extends Row = Row>(
  t: Translate,
  namesFaults = false,
): ColumnDef<T>[] {
  return [
    {
      accessorKey: "roomNumber",
      meta: { sizing: "short" },
      header: t("rooms.col.roomNumber"),
      cell: ({ row }) =>
        row.original.roomNumber ? <span className="nums">{row.original.roomNumber}</span> : dash,
    },
    {
      accessorKey: "name",
      meta: { minWidth: namesFaults ? 142 : undefined },
      header: t("rooms.col.name"),
      cell: ({ row }) => (
        <Link
          to={`/rooms/${row.original.slug}`}
          className="truncate hover:underline"
          title={row.original.name}
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      accessorKey: "campusName",
      meta: { sizing: "short" },
      header: t("rooms.col.campus"),
      cell: ({ row }) => (
        <span className="truncate text-sm" title={row.original.campusName ?? undefined}>
          {row.original.campusName ?? "—"}
        </span>
      ),
    },
    {
      id: "status",
      accessorFn: (row) => row.shownState?.label ?? t(`status.room.${row.status}`),
      meta: {
        sizing: "short",
        searchText: (row) => row.shownState?.label ?? t(`status.room.${row.status}`),
        // A named fault has to be readable, so the column is as wide as its pill and count.
        maxWidth: namesFaults ? 320 : undefined,
        rowWidth: namesFaults
          ? (row, locale, textWidth) => {
              const [first, ...rest] = row.shownState ? hallBadges(locale, row.shownState) : [];
              return first ? textWidth(first.label) + 52 + (rest.length ? 20 : 0) : 0;
            }
          : undefined,
      },
      header: t("rooms.col.status"),
      cell: ({ row }) =>
        row.original.shownState ? (
          <span className="flex min-w-0 items-center gap-1">
            <HallBadges summary={row.original.shownState} limit={1} />
          </span>
        ) : (
          <StatusCell kind="room" value={row.original.status} />
        ),
    },
    {
      accessorKey: "capacity",
      meta: { sizing: "short" },
      header: t("rooms.col.capacity"),
      cell: ({ row }) =>
        row.original.capacity != null ? (
          <span className="nums">{row.original.capacity}</span>
        ) : (
          dash
        ),
    },
    {
      accessorKey: "equipmentCount",
      meta: { sizing: "short" },
      header: t("rooms.col.equipment"),
      cell: ({ row }) => <span className="nums">{row.original.equipmentCount}</span>,
    },
    {
      accessorFn: (row) => row.knownIssues ?? "",
      id: "knownIssues",
      meta: namesFaults ? { minWidth: 64, givesWay: true } : undefined,
      header: t("rooms.knownIssues"),
      cell: ({ row }) =>
        row.original.knownIssues ? (
          <span className="truncate" title={row.original.knownIssues}>
            {row.original.knownIssues}
          </span>
        ) : (
          dash
        ),
    },
    {
      accessorFn: (row) => row.lastCheckedAt?.getTime(),
      id: "lastCheckedAt",
      meta: { sizing: "short" },
      enableGlobalFilter: false,
      header: t("rooms.lastChecked"),
      sortUndefined: "last",
      sortingFn: "basic",
      cell: ({ row }) => <DateCell value={row.original.lastCheckedAt} withTime={false} />,
    },
  ];
}
