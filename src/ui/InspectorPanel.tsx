import { useMemo, useState } from "react";
import {
  LOSS_STAGE_LABELS,
  type RepresentativeTrace,
  type TracedPrimaryTube,
  type TracedShipment,
} from "../engine/simulation";
import type { StudyPlanV2 } from "../study/schemaV2";
import { STORAGE_LABELS, type StudyPlan } from "../study/types";
import { formatFullUtcDate, formatHours, formatInt } from "./format";

interface InspectorPanelProps {
  study: StudyPlan | StudyPlanV2;
  trace: RepresentativeTrace;
  currentWeekIndex: number;
  selectedDestinationId: string | null;
}

export function InspectorPanel({
  study,
  trace,
  currentWeekIndex,
  selectedDestinationId,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<"samples" | "shipments">("samples");
  const [lossesOnly, setLossesOnly] = useState(false);
  const [selectedTubeId, setSelectedTubeId] = useState<string | null>(null);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);

  const destNameMap = useMemo(
    () => new Map(study.destinations.map((d) => [d.id, d.shortName])),
    [study.destinations]
  );

  // Primary tubes in selected week matching optional destination filter (before lossesOnly)
  const weekTubesForDestination = useMemo(() => {
    return trace.tubes.filter((t) => {
      if (t.weekIndex !== currentWeekIndex) return false;
      if (selectedDestinationId) {
        return t.childItems.some((c) => c.destinationId === selectedDestinationId);
      }
      return true;
    });
  }, [trace.tubes, currentWeekIndex, selectedDestinationId]);

  const weekTubes = useMemo(() => {
    if (!lossesOnly) return weekTubesForDestination;
    return weekTubesForDestination.filter((t) => t.status !== "usable");
  }, [weekTubesForDestination, lossesOnly]);

  // Include both outbound/direct shipments to selectedDestinationId AND inbound shipments carrying tubes for it
  const weekShipments = useMemo(() => {
    const relevantInboundIds = selectedDestinationId
      ? new Set(weekTubesForDestination.map((t) => t.inboundShipmentId))
      : null;

    return trace.shipments.filter((s) => {
      if (s.weekIndex !== currentWeekIndex) return false;
      if (s.dispatchedItems === 0) return false;
      if (selectedDestinationId) {
        const matchesDirectOrOutbound = s.destinationId === selectedDestinationId;
        const matchesInbound = relevantInboundIds?.has(s.id) ?? false;
        if (!matchesDirectOrOutbound && !matchesInbound) {
          return false;
        }
      }
      if (lossesOnly && !s.lostInTransit) return false;
      return true;
    });
  }, [
    trace.shipments,
    currentWeekIndex,
    selectedDestinationId,
    weekTubesForDestination,
    lossesOnly,
  ]);

  const activeTube: TracedPrimaryTube | null =
    weekTubes.find((t) => t.id === selectedTubeId) ?? weekTubes[0] ?? null;

  const activeShipment: TracedShipment | null =
    weekShipments.find((s) => s.id === selectedShipmentId) ?? weekShipments[0] ?? null;

  return (
    <section className="card" aria-labelledby="inspector-heading">
      <div className="card-header inspector-header">
        <div>
          <h2 id="inspector-heading" className="card-title">
            Sample and shipment inspector
          </h2>
          <p className="card-subtitle">
            Week {currentWeekIndex + 1} · Representative run #{trace.iterationIndex + 1}
            {selectedDestinationId
              ? ` · Filtered to ${destNameMap.get(selectedDestinationId) ?? selectedDestinationId} (includes inbound shipments)`
              : ""}
          </p>
        </div>

        <div className="inspector-toolbar">
          <div className="segmented-control" role="group" aria-label="Inspector view">
            <button
              type="button"
              className={`seg-btn ${tab === "samples" ? "is-active" : ""}`}
              aria-pressed={tab === "samples"}
              onClick={() => setTab("samples")}
            >
              Samples ({formatInt(weekTubes.length)})
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "shipments" ? "is-active" : ""}`}
              aria-pressed={tab === "shipments"}
              onClick={() => setTab("shipments")}
            >
              Shipments ({formatInt(weekShipments.length)})
            </button>
          </div>

          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={lossesOnly}
              onChange={(e) => setLossesOnly(e.target.checked)}
            />
            <span>Losses only</span>
          </label>
        </div>
      </div>

      {tab === "samples" ? (
        weekTubes.length === 0 ? (
          <p className="empty-state">
            No samples match the current week and filter. Scrub to another week or turn off "Losses only".
          </p>
        ) : (
          <div className="inspector-split">
            <div className="inspector-list" role="listbox" aria-label="Primary tubes in selected week">
              {weekTubes.slice(0, 60).map((tube) => {
                const isSelected = activeTube?.id === tube.id;
                return (
                  <button
                    key={tube.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`inspector-row ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setSelectedTubeId(tube.id)}
                  >
                    <div className="inspector-row-top">
                      <span className="mono-id" translate="no">
                        {tube.id}
                      </span>
                      <span
                        className={`status-chip ${
                          tube.status === "usable"
                            ? "status-usable"
                            : tube.status === "partial_aliquot_loss"
                              ? "status-warn"
                              : "status-lost"
                        }`}
                      >
                        {tube.status === "usable"
                          ? "Usable"
                          : tube.status === "partial_aliquot_loss"
                            ? "Partial loss"
                            : tube.routingMode === "direct"
                              ? "Lost (direct)"
                              : "Lost pre-split"}
                      </span>
                    </div>
                    <div className="inspector-row-sub">
                      <span translate="no">{tube.tubeCode}</span> · {tube.siteId} · {tube.visitName}
                    </div>
                  </button>
                );
              })}
              {weekTubes.length > 60 ? (
                <p className="list-cap-note">
                  Showing first 60 of {formatInt(weekTubes.length)} tubes in Week {currentWeekIndex + 1}.
                </p>
              ) : null}
            </div>

            {activeTube ? (
              <div className="inspector-detail">
                <div className="detail-header">
                  <div>
                    <div className="detail-eyebrow">Original primary tube</div>
                    <h3 className="detail-title mono-id" translate="no">
                      {activeTube.id}
                    </h3>
                  </div>
                  <span
                    className={`status-chip ${
                      activeTube.status === "usable"
                        ? "status-usable"
                        : activeTube.status === "partial_aliquot_loss"
                          ? "status-warn"
                          : "status-lost"
                    }`}
                  >
                    {activeTube.status === "usable"
                      ? "All downstream usable"
                      : activeTube.status === "partial_aliquot_loss"
                        ? "Post-split aliquot loss"
                        : activeTube.routingMode === "direct"
                          ? "Direct whole-tube loss"
                          : "Pre-split cascade loss"}
                  </span>
                </div>

                <dl className="detail-meta-grid">
                  <div>
                    <dt>Tube code</dt>
                    <dd translate="no">{activeTube.tubeCode}</dd>
                  </div>
                  <div>
                    <dt>Visit &amp; date (UTC)</dt>
                    <dd>
                      {activeTube.visitName} · {formatFullUtcDate(activeTube.collectionDate)}
                    </dd>
                  </div>
                  <div>
                    <dt>Site &amp; shipment</dt>
                    <dd>
                      {activeTube.siteId} · <span className="mono-id">{activeTube.inboundShipmentId}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Storage &amp; stability</dt>
                    <dd>
                      {STORAGE_LABELS[activeTube.storageCondition]} · {activeTube.stabilityHours} h
                    </dd>
                  </div>
                  {activeTube.inboundDwellHours !== null ? (
                    <div>
                      <dt>Inbound dwell</dt>
                      <dd className="tabular-nums">
                        {formatHours(activeTube.inboundDwellHours)} of {activeTube.stabilityHours} h
                        window
                      </dd>
                    </div>
                  ) : null}
                </dl>

                {activeTube.preSplitLossStage ? (
                  <div className="loss-callout" role="note">
                    <strong>
                      {activeTube.routingMode === "direct" ? "Direct tube failure:" : "Pre-split failure:"}
                    </strong>{" "}
                    {LOSS_STAGE_LABELS[activeTube.preSplitLossStage]}.
                    {activeTube.routingMode === "split"
                      ? ` Because this occurred before aliquoting, all ${activeTube.childItems.length} downstream aliquots failed.`
                      : " This whole tube was routed directly without splitting."}
                  </div>
                ) : null}

                <div className="lineage-section">
                  <h4 className="lineage-heading">
                    {activeTube.routingMode === "split"
                      ? `Downstream aliquots (${activeTube.childItems.length})`
                      : "Direct whole-tube route"}
                  </h4>
                  <ul className="lineage-list">
                    {activeTube.childItems.map((child) => (
                      <li key={child.id} className="lineage-item">
                        <div className="lineage-item-top">
                          <span className="mono-id" translate="no">
                            {child.id}
                          </span>
                          <span
                            className={`status-chip ${
                              child.status === "usable" ? "status-usable" : "status-lost"
                            }`}
                          >
                            {child.status === "usable"
                              ? "Usable"
                              : child.status === "lost_pre_split_cascade"
                                ? activeTube.routingMode === "direct"
                                  ? "Lost"
                                  : "Cascade loss"
                                : "Post-split loss"}
                          </span>
                        </div>
                        <div className="lineage-item-body">
                          <strong>{child.label}</strong> →{" "}
                          {destNameMap.get(child.destinationId) ?? child.destinationId}
                        </div>
                        <div className="lineage-item-meta">
                          {STORAGE_LABELS[child.storageCondition]} · {child.stabilityHours} h
                          {child.receiptDwellHours !== null ? (
                            <>
                              {" "}
                              · Dwell{" "}
                              <span className="tabular-nums">{formatHours(child.receiptDwellHours)}</span>
                            </>
                          ) : null}
                          {child.outboundShipmentId ? (
                            <>
                              {" "}
                              · Outbound <span className="mono-id">{child.outboundShipmentId}</span>
                            </>
                          ) : null}
                        </div>
                        {child.lossStage ? (
                          <div className="lineage-loss-reason">
                            Reason: {LOSS_STAGE_LABELS[child.lossStage]}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </div>
        )
      ) : weekShipments.length === 0 ? (
        <p className="empty-state">
          No shipments match the current week and filter. Scrub to another week or turn off "Losses only".
        </p>
      ) : (
        <div className="inspector-split">
          <div className="inspector-list" role="listbox" aria-label="Shipments in selected week">
            {weekShipments.map((shp) => {
              const isSelected = activeShipment?.id === shp.id;
              return (
                <button
                  key={shp.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`inspector-row ${isSelected ? "is-selected" : ""}`}
                  onClick={() => setSelectedShipmentId(shp.id)}
                >
                  <div className="inspector-row-top">
                    <span className="mono-id" translate="no">
                      {shp.id}
                    </span>
                    <span
                      className={`status-chip ${shp.lostInTransit ? "status-lost" : "status-usable"}`}
                    >
                      {shp.lostInTransit ? "Lost in transit" : "Delivered"}
                    </span>
                  </div>
                  <div className="inspector-row-sub">
                    {shp.originLabel} → {shp.destinationLabel} · {formatInt(shp.dispatchedItems)}{" "}
                    item{shp.dispatchedItems === 1 ? "" : "s"}
                  </div>
                </button>
              );
            })}
          </div>

          {activeShipment ? (
            <div className="inspector-detail">
              <div className="detail-header">
                <div>
                  <div className="detail-eyebrow">
                    {activeShipment.direction === "inbound"
                      ? "Inbound shipment to central lab"
                      : activeShipment.direction === "direct"
                        ? "Direct whole-tube shipment"
                        : "Outbound aliquot shipment"}
                  </div>
                  <h3 className="detail-title mono-id" translate="no">
                    {activeShipment.id}
                  </h3>
                </div>
                <span
                  className={`status-chip ${
                    activeShipment.lostInTransit ? "status-lost" : "status-usable"
                  }`}
                >
                  {activeShipment.lostInTransit ? "Lost in transit" : "Delivered intact"}
                </span>
              </div>

              <dl className="detail-meta-grid">
                <div>
                  <dt>Route</dt>
                  <dd>
                    {activeShipment.originLabel} → {activeShipment.destinationLabel}
                  </dd>
                </div>
                <div>
                  <dt>Week (UTC)</dt>
                  <dd>
                    Week {activeShipment.weekIndex + 1} ·{" "}
                    {formatFullUtcDate(activeShipment.weekStartDate)}
                  </dd>
                </div>
                <div>
                  <dt>Dispatched / delivered</dt>
                  <dd className="tabular-nums">
                    {formatInt(activeShipment.dispatchedItems)} dispatched ·{" "}
                    {formatInt(activeShipment.deliveredItems)} delivered (of{" "}
                    {formatInt(activeShipment.plannedItems)} planned)
                  </dd>
                </div>
                <div>
                  <dt>Storage conditions</dt>
                  <dd>
                    {activeShipment.storageConditions.map((s) => STORAGE_LABELS[s]).join(", ")}
                  </dd>
                </div>
              </dl>

              {activeShipment.lostInTransit ? (
                <div className="loss-callout" role="note">
                  <strong>Shipment-level transit loss:</strong> All{" "}
                  {formatInt(activeShipment.dispatchedItems)} dispatched items in this batch were
                  lost together in transit.
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
