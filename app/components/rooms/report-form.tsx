import { useEffect, useRef, useState } from "react";
import { useRevalidator, useRouteLoaderData } from "react-router";
import {
  PhotosSignedOutNotice,
  UnsentFaultNotice,
  useCaptureSubmit,
} from "~/components/mobile/capture-form";
import { MobilePhotoCapture } from "~/components/mobile/mobile-photo-capture";
import { uploadTicketPhotos } from "~/components/tickets/upload-photos";
import { KnownFixes } from "~/components/rooms/room-functions";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { Select } from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import type { RoomFunctionState } from "~/domains/functions/functions.queries.server";
import { useDraftHold } from "~/lib/realtime/draft-hold";
import { useT } from "~/i18n/use-t";

const CHOICE =
  "has-checked:bg-selected bg-card flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm shadow-[inset_0_0_0_1px_var(--input)]";

/** A save in flight, or a saved fault still waiting for its photos. */
export type ReportBusy = "saving" | "held" | null;

/** Moves the focus, unless the user has moved it out of the report themselves. */
export function focusFromReport(target: HTMLElement | null | undefined) {
  const active = document.activeElement;
  if (!active || active === document.body || active.closest("[data-report-panel]")) target?.focus();
}

/**
 * Reports a fault from the hall page. It posts to the phone's report action, so
 * both surfaces create the ticket the same way.
 */
export function ReportForm({
  functions,
  roomId,
  preselected,
  onCancel,
  onSaved,
  onBusy,
}: {
  functions: RoomFunctionState[];
  roomId: string;
  preselected?: string;
  onCancel: () => void;
  onSaved: (functionId: string) => void;
  onBusy: (busy: ReportBusy) => void;
}) {
  const t = useT();
  const revalidator = useRevalidator();
  const usable = functions.filter((row) => row.hasCarrier);
  const [functionId, setFunctionId] = useState(preselected ?? "");
  const [impact, setImpact] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [attempted, setAttempted] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const layout = useRouteLoaderData<{ user: { id: string } }>("routes/_desktop");
  // Who the form was opened by: another tab can sign someone else in while it is open.
  const [owner] = useState(layout?.user.id);
  const { state, error, submit } = useCaptureSubmit("/m/tickets/new", owner);
  useDraftHold(state === "sending" || uploading);
  const selected = usable.find((row) => row.functionId === functionId);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (savedId) focusFromReport(uploading ? statusRef.current : retryRef.current);
  }, [savedId, uploading]);

  useEffect(() => {
    if (state === "unsent" || state === "unsentSignin" || state === "refused")
      focusFromReport(submitRef.current);
  }, [state]);

  // Reloading waits for the photos: offline or signed out, it would replace this form.
  const finish = () => {
    if (navigator.onLine) void revalidator.revalidate();
    onSaved(functionId);
  };

  const upload = async (id: string) => {
    onBusy("saving");
    setUploading(true);
    setSignedOut(false);
    setAttempted(photos.length);
    const failed = await uploadTicketPhotos(id, photos, `/tickets/${id}`, owner, () =>
      setSignedOut(true),
    );
    setUploading(false);
    setPhotos(failed);
    if (failed.length) return onBusy("held");
    finish();
  };

  if (savedId)
    return (
      <div data-report-panel className="flex flex-col items-start gap-3 text-sm">
        {uploading ? (
          <p role="status" ref={statusRef} tabIndex={-1}>
            {t("mobile.entry.uploading")}
          </p>
        ) : (
          <>
            <p role="alert" className="text-destructive">
              {t("mobile.entry.uploadFailed", { failed: photos.length, total: attempted })}
            </p>
            {signedOut ? <PhotosSignedOutNotice /> : null}
            <div className="flex flex-wrap gap-2">
              <Button ref={retryRef} type="button" onClick={() => void upload(savedId)}>
                {t("mobile.entry.retry")}
              </Button>
              <Button type="button" variant="tertiary" onClick={finish}>
                {t("functions.close")}
              </Button>
            </div>
          </>
        )}
      </div>
    );

  return (
    <form
      data-report-panel
      className="grid min-w-0 gap-4 lg:grid-cols-2 lg:gap-x-6"
      aria-label={
        selected && preselected
          ? t("functions.reportFor", { name: selected.name })
          : t("functions.report")
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (offline) return;
        onBusy("saving");
        const result = await submit(event.currentTarget, { queue: false, freshOnEdit: true });
        if (result?.state !== "sent" || !result.id) return onBusy(null);
        if (!photos.length) return finish();
        setSavedId(result.id);
        void upload(result.id);
      }}
    >
      <input type="hidden" name="roomId" value={roomId} />
      <input type="hidden" name="channel" value="DESKTOP" />
      {preselected ? <input type="hidden" name="functionId" value={preselected} /> : null}
      <div className="flex min-w-0 flex-col gap-4">
        {preselected ? null : (
          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-semibold">{t("functions.choose")}</legend>
            {usable.length ? (
              <div className="grid grid-cols-2 gap-2">
                {usable.map((row) => (
                  <label key={row.functionId} className={CHOICE}>
                    <input
                      type="radio"
                      name="functionId"
                      value={row.functionId}
                      checked={functionId === row.functionId}
                      onChange={() => setFunctionId(row.functionId)}
                      required
                      className="accent-(--fluid-accent)"
                    />
                    <span className="min-w-0 break-words">{row.name}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">{t("functions.empty")}</p>
            )}
          </fieldset>
        )}
        {selected && !preselected ? <KnownFixes fixes={selected.knownFixes} /> : null}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t("functions.impact")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["DOWN", "LIMITED"] as const).map((value) => (
              <label key={value} className={CHOICE}>
                <input
                  type="radio"
                  name="impact"
                  value={value}
                  checked={impact === value}
                  onChange={() => setImpact(value)}
                  required
                  className="accent-(--fluid-accent)"
                />
                {t(`functions.state.${value}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <Label className="flex min-w-0 flex-col gap-1.5">
          <span>{t("mobile.entry.equipment")}</span>
          <Select key={functionId} name="equipmentId" defaultValue="">
            <option value="">{t("tickets.form.noEquipment")}</option>
            {selected?.devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
          </Select>
        </Label>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Label className="flex flex-col gap-1.5">
          <span>{t("functions.note")}</span>
          <Textarea name="description" rows={3} />
        </Label>
        <MobilePhotoCapture
          camera={false}
          onCapture={(file) => setPhotos((current) => [...current, file])}
          existingCount={0}
        />
      </div>
      <UnsentFaultNotice offline={offline} state={state} className="text-sm lg:col-span-2" />
      {error ? (
        <p role="alert" className="text-destructive text-sm lg:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 lg:col-span-2">
        <Button type="button" variant="tertiary" onClick={onCancel} disabled={state === "sending"}>
          {t("common.cancel")}
        </Button>
        <Button
          ref={submitRef}
          type="submit"
          disabled={offline || state === "sending" || !selected || !impact}
        >
          {state === "sending" ? t("mobile.entry.submitting") : t("mobile.entry.submit")}
        </Button>
      </div>
    </form>
  );
}
