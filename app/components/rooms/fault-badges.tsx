import { Badge } from "~/components/ui/badge";
import { StatusBadge } from "~/components/ui/status-badge";
import {
  hallBadges,
  shownDeviceState,
  type HallSummary,
  type Severity,
} from "~/domains/functions/hall-faults";
import { useLocale, useT } from "~/i18n/use-t";
import { toneClassName, toneDotClassName, type StatusTone } from "~/lib/status";
import { cn } from "~/lib/utils";
import type { EquipmentStatus } from "~/generated/prisma/client";

export function ToneBadge({
  tone,
  label,
  truncate = false,
}: {
  tone: StatusTone;
  label: string;
  truncate?: boolean;
}) {
  return (
    <Badge
      className={cn(toneClassName(tone), truncate && "max-w-full min-w-0 shrink")}
      title={label}
    >
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", toneDotClassName(tone))} />
      {truncate ? <span className="truncate">{label}</span> : label}
    </Badge>
  );
}

export function HallBadges({ summary, limit }: { summary: HallSummary; limit?: number }) {
  const locale = useLocale();
  const badges = hallBadges(locale, summary);
  const shown = badges.slice(0, limit);
  return (
    <>
      {shown.map((badge) => (
        <ToneBadge key={badge.label} {...badge} truncate />
      ))}
      {badges.length > shown.length ? (
        <span className="nums shrink-0 text-xs" title={badges.map((b) => b.label).join(" · ")}>
          +{badges.length - shown.length}
        </span>
      ) : null}
    </>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const t = useT();
  return (
    <ToneBadge
      tone={severity === "DOWN" ? "fault" : "warning"}
      label={t(`functions.state.${severity}`)}
    />
  );
}

export function DeviceStateBadge({
  status,
  impact,
}: {
  status: EquipmentStatus;
  impact: Severity | null;
}) {
  const shown = shownDeviceState(status, impact);
  return shown === "DOWN" || shown === "LIMITED" ? (
    <SeverityBadge severity={shown} />
  ) : (
    <StatusBadge kind="equipment" value={shown} />
  );
}
