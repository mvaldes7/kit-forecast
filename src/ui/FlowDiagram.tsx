import { useMemo } from "react";
import type { RepresentativeTrace } from "../engine/simulation";
import type { StudyPlan } from "../study/types";
import { formatInt } from "./format";
import { LOSS_COLOR, USABLE_COLOR, seriesColorForIndex } from "./palette";

interface FlowDiagramProps {
  study: StudyPlan;
  trace: RepresentativeTrace;
  currentWeekIndex: number;
  cumulativeMode: boolean;
  selectedDestinationId: string | null;
  expanded?: boolean;
  onSelectDestination: (destId: string | null) => void;
}

export function FlowDiagram({
  study,
  trace,
  currentWeekIndex,
  cumulativeMode,
  selectedDestinationId,
  expanded = false,
  onSelectDestination,
}: FlowDiagramProps) {
  const stats = useMemo(() => {
    const startIdx = cumulativeMode ? 0 : currentWeekIndex;
    const endIdx = currentWeekIndex;

    let plannedTubes = 0;
    let collectedTubes = 0;
    let preSplitLostTubes = 0;
    let preSplitSplitTubesLost = 0;
    let preSplitDirectTubesLost = 0;
    let inboundShipments = 0;
    let inboundLost = 0;
    let aliquotsCreated = 0;
    let directUsableTotal = 0;
    let splitTubesEnteringCentral = 0;
    let outboundShipments = 0;
    let outboundLost = 0;
    let preSplitCascadeItems = 0;
    let postSplitLostItems = 0;
    let usableItems = 0;

    const usableByDest: Record<string, number> = {};
    const directUsableByDest: Record<string, number> = {};
    const aliquotUsableByDest: Record<string, number> = {};
    const lostByDest: Record<string, number> = {};
    for (const d of study.destinations) {
      usableByDest[d.id] = 0;
      directUsableByDest[d.id] = 0;
      aliquotUsableByDest[d.id] = 0;
      lostByDest[d.id] = 0;
    }

    for (let i = startIdx; i <= endIdx; i++) {
      const w = trace.weeklySummary[i];
      if (!w) continue;
      plannedTubes += w.plannedTubes;
      collectedTubes += w.collectedTubes;
      preSplitLostTubes += w.preSplitLostTubes;
      inboundShipments += w.inboundShipmentsDispatched;
      inboundLost += w.inboundShipmentsLost;
      aliquotsCreated += w.aliquotsCreated;
      outboundShipments += w.outboundShipmentsDispatched;
      outboundLost += w.outboundShipmentsLost;
      preSplitCascadeItems += w.preSplitCascadeLostItems;
      postSplitLostItems += w.postSplitLostAliquots;
      usableItems += w.usableItems;
      for (const d of study.destinations) {
        usableByDest[d.id] += w.usableByDestination[d.id] ?? 0;
        lostByDest[d.id] += w.lostByDestination[d.id] ?? 0;
      }
    }

    // Separate direct whole-tube counts vs split-tube counts directly from traced tubes
    for (const tube of trace.tubes) {
      if (tube.weekIndex < startIdx || tube.weekIndex > endIdx) continue;
      if (tube.routingMode === "direct") {
        if (tube.status === "lost_pre_split") {
          preSplitDirectTubesLost++;
        } else {
          directUsableTotal++;
          const destId = tube.childItems[0]?.destinationId;
          if (destId && destId in directUsableByDest) {
            directUsableByDest[destId]++;
          }
        }
      } else {
        if (tube.status === "lost_pre_split") {
          preSplitSplitTubesLost++;
        } else {
          splitTubesEnteringCentral++;
          for (const child of tube.childItems) {
            if (child.status === "usable" && child.destinationId in aliquotUsableByDest) {
              aliquotUsableByDest[child.destinationId]++;
            }
          }
        }
      }
    }

    return {
      plannedTubes,
      collectedTubes,
      preSplitLostTubes,
      preSplitSplitTubesLost,
      preSplitDirectTubesLost,
      inboundShipments,
      inboundLost,
      aliquotsCreated,
      directUsableTotal,
      splitTubesEnteringCentral,
      outboundShipments,
      outboundLost,
      preSplitCascadeItems,
      postSplitLostItems,
      usableItems,
      usableByDest,
      directUsableByDest,
      aliquotUsableByDest,
      lostByDest,
    };
  }, [study.destinations, trace.weeklySummary, trace.tubes, currentWeekIndex, cumulativeMode]);

  const destCount = study.destinations.length;
  const boxH = 58; // >= 44px rendered height even when scaled inside mobile scroll container
  const gap = 12;
  const totalDestH = destCount * boxH + (destCount - 1) * gap;
  const svgHeight = Math.max(366, totalDestH + 88);
  const midY = 166;
  const bypassY = 44;
  const destStartY = Math.max(36, (svgHeight - totalDestH) / 2);

  const scaleStroke = (val: number, maxVal: number) => {
    if (val <= 0) return 2;
    const ratio = maxVal > 0 ? val / maxVal : 0;
    return Math.max(3, Math.min(18, Math.round(3 + ratio * 15)));
  };

  const maxFlow = Math.max(
    1,
    stats.plannedTubes,
    stats.usableItems + stats.preSplitCascadeItems + stats.postSplitLostItems
  );

  const lossBranchSubtext =
    stats.preSplitSplitTubesLost > 0 && stats.preSplitDirectTubesLost > 0
      ? `${formatInt(stats.preSplitSplitTubesLost)} split (cascade) · ${formatInt(stats.preSplitDirectTubesLost)} direct`
      : stats.preSplitSplitTubesLost > 0
        ? `Cascades to ${formatInt(stats.preSplitCascadeItems)} downstream items`
        : `${formatInt(stats.preSplitDirectTubesLost)} direct whole tubes (no split)`;

  return (
    <section className={`card flow-card${expanded ? " is-expanded" : ""}`} aria-labelledby="flow-heading">
      <div className="card-header">
        <div>
          <h2 id="flow-heading" className="card-title">
            Sample journey flow
          </h2>
          <p className="card-subtitle">
            {cumulativeMode
              ? `Cumulative through Week ${currentWeekIndex + 1} (representative run #${trace.iterationIndex + 1}).`
              : `Week ${currentWeekIndex + 1} activity (representative run #${trace.iterationIndex + 1}).`}{" "}
            {expanded
              ? "Click a destination lab to highlight it. Exit expand view to inspect samples."
              : "Click a destination lab to filter the inspector."}
          </p>
        </div>
        {selectedDestinationId ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onSelectDestination(null)}
          >
            Clear lab filter
          </button>
        ) : null}
      </div>

      <p className="mobile-scroll-hint">
        Scroll horizontally to view all stages and destination labs.
      </p>

      <div className="diagram-scroll">
        <svg
          className="flow-svg"
          viewBox={`0 0 880 ${svgHeight}`}
          role="img"
          aria-label="Sample flow from clinical sites through inbound shipments, direct whole-tube bypass or central lab aliquoting, to destination labs"
        >
          {/* Site -> Inbound & direct */}
          <path
            d={`M 164 ${midY} C 194 ${midY}, 200 ${midY}, 230 ${midY}`}
            fill="none"
            stroke="#0072B2"
            strokeOpacity="0.35"
            strokeWidth={scaleStroke(stats.collectedTubes, maxFlow)}
          />

          {/* Split-tube route: Inbound -> Central lab split */}
          {stats.splitTubesEnteringCentral > 0 || stats.aliquotsCreated > 0 ? (
            <path
              d={`M 384 ${midY} C 414 ${midY}, 420 ${midY}, 450 ${midY}`}
              fill="none"
              stroke="#0F766E"
              strokeOpacity="0.35"
              strokeWidth={scaleStroke(stats.splitTubesEnteringCentral, maxFlow)}
            />
          ) : null}

          {/* Direct whole-tube bypass lane (bypasses Central lab split) */}
          {stats.directUsableTotal > 0 ? (
            <g>
              <path
                d={`M 307 ${midY - 38} C 307 ${bypassY}, 340 ${bypassY}, 450 ${bypassY} L 620 ${bypassY}`}
                fill="none"
                stroke="#0072B2"
                strokeOpacity="0.45"
                strokeWidth={scaleStroke(stats.directUsableTotal, maxFlow)}
                strokeDasharray="6 4"
              />
              <rect
                x="418"
                y={bypassY - 14}
                width="202"
                height="26"
                rx="13"
                fill="#EEF6FB"
                stroke="#0072B2"
                strokeOpacity="0.4"
                strokeWidth="1"
              />
              <text x="519" y={bypassY + 3} textAnchor="middle" className="flow-bypass-label">
                Direct whole tubes: {formatInt(stats.directUsableTotal)} (no split)
              </text>
            </g>
          ) : null}

          {/* Pre-split & direct loss branch */}
          {stats.preSplitLostTubes > 0 ? (
            <g>
              <path
                d={`M 307 ${midY + 38} L 307 ${midY + 94}`}
                fill="none"
                stroke={LOSS_COLOR}
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
              <rect
                x="184"
                y={midY + 94}
                width="240"
                height="46"
                rx="8"
                fill="#FFF7ED"
                stroke={LOSS_COLOR}
                strokeWidth="1"
              />
              <text x="196" y={midY + 113} className="flow-loss-title">
                Pre-split &amp; direct loss: {formatInt(stats.preSplitLostTubes)} tubes
              </text>
              <text x="196" y={midY + 129} className="flow-loss-sub">
                {lossBranchSubtext}
              </text>
            </g>
          ) : null}

          {/* Post-split loss branch */}
          {stats.postSplitLostItems > 0 ? (
            <g>
              <path
                d={`M 527 ${midY + 38} L 527 ${midY + 94}`}
                fill="none"
                stroke={LOSS_COLOR}
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
              <rect
                x="436"
                y={midY + 94}
                width="224"
                height="46"
                rx="8"
                fill="#FFF7ED"
                stroke={LOSS_COLOR}
                strokeWidth="1"
              />
              <text x="448" y={midY + 113} className="flow-loss-title">
                Post-split loss: {formatInt(stats.postSplitLostItems)} aliquots
              </text>
              <text x="448" y={midY + 129} className="flow-loss-sub">
                Isolated to affected aliquots only
              </text>
            </g>
          ) : null}

          {/* Outbound curves to each destination (split aliquots from Central Lab + direct whole tubes from bypass lane) */}
          {study.destinations.map((dest, idx) => {
            const y = destStartY + idx * (boxH + gap);
            const targetY = y + boxH / 2;
            const usable = stats.usableByDest[dest.id] ?? 0;
            const directCount = stats.directUsableByDest[dest.id] ?? 0;
            const aliquotCount = stats.aliquotUsableByDest[dest.id] ?? 0;
            const lost = stats.lostByDest[dest.id] ?? 0;
            const color = seriesColorForIndex(idx);
            const isSelected = selectedDestinationId === dest.id;
            const dim = selectedDestinationId && !isSelected;

            return (
              <g key={dest.id}>
                {aliquotCount > 0 ? (
                  <path
                    d={`M 604 ${midY} C 646 ${midY}, 648 ${targetY}, 684 ${targetY}`}
                    fill="none"
                    stroke={color}
                    strokeOpacity={dim ? 0.14 : 0.48}
                    strokeWidth={scaleStroke(aliquotCount, maxFlow)}
                  />
                ) : null}

                {directCount > 0 ? (
                  <path
                    d={`M 620 ${bypassY} C 656 ${bypassY}, 654 ${targetY - 10}, 684 ${targetY - 10}`}
                    fill="none"
                    stroke={color}
                    strokeOpacity={dim ? 0.14 : 0.5}
                    strokeWidth={scaleStroke(directCount, maxFlow)}
                    strokeDasharray="6 4"
                  />
                ) : null}

                <g
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`${dest.name}: ${formatInt(usable)} usable items, ${formatInt(lost)} lost`}
                  className="flow-dest-node"
                  onClick={() => onSelectDestination(isSelected ? null : dest.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectDestination(isSelected ? null : dest.id);
                    }
                  }}
                >
                  <rect
                    x="684"
                    y={y}
                    width="184"
                    height={boxH}
                    rx="10"
                    fill={isSelected ? "#EEF6FB" : "#FFFFFF"}
                    stroke={isSelected ? color : "#CBD5E1"}
                    strokeWidth={isSelected ? "2" : "1"}
                  />
                  <rect x="684" y={y} width="5" height={boxH} rx="2" fill={color} />
                  <text x="698" y={y + 23} className="flow-node-title">
                    {dest.shortName}
                  </text>
                  <text x="698" y={y + 43} className="flow-node-metric" fill={USABLE_COLOR}>
                    {formatInt(usable)} usable
                    {lost > 0 ? ` · ${formatInt(lost)} lost` : ""}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Node 1: Clinical Sites Collection */}
          <g>
            <rect
              x="12"
              y={midY - 38}
              width="152"
              height="76"
              rx="10"
              fill="#FFFFFF"
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            <text x="24" y={midY - 16} className="flow-stage-eyebrow">
              1. Clinical sites
            </text>
            <text x="24" y={midY + 4} className="flow-node-big">
              {formatInt(stats.collectedTubes)} tubes
            </text>
            <text x="24" y={midY + 22} className="flow-node-sub">
              of {formatInt(stats.plannedTubes)} planned
            </text>
          </g>

          {/* Node 2: Inbound & Direct Shipments */}
          <g>
            <rect
              x="230"
              y={midY - 38}
              width="154"
              height="76"
              rx="10"
              fill="#FFFFFF"
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            <text x="242" y={midY - 16} className="flow-stage-eyebrow">
              2. Inbound &amp; direct
            </text>
            <text x="242" y={midY + 4} className="flow-node-big">
              {formatInt(stats.inboundShipments)} ships
            </text>
            <text
              x="242"
              y={midY + 22}
              className="flow-node-sub"
              fill={stats.inboundLost > 0 ? LOSS_COLOR : undefined}
            >
              {stats.inboundLost > 0
                ? `${formatInt(stats.inboundLost)} lost in transit`
                : "0 transit losses"}
            </text>
          </g>

          {/* Node 3: Central Lab Aliquoting & Outbound */}
          <g>
            <rect
              x="450"
              y={midY - 38}
              width="154"
              height="76"
              rx="10"
              fill="#FFFFFF"
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            <text x="462" y={midY - 16} className="flow-stage-eyebrow">
              3. Central lab split
            </text>
            <text x="462" y={midY + 4} className="flow-node-big">
              {formatInt(stats.aliquotsCreated)} aliquots
            </text>
            <text
              x="462"
              y={midY + 22}
              className="flow-node-sub"
              fill={stats.outboundLost > 0 ? LOSS_COLOR : undefined}
            >
              {formatInt(stats.outboundShipments)} outbound
              {stats.outboundLost > 0 ? ` (${stats.outboundLost} lost)` : ""}
            </text>
          </g>
        </svg>
      </div>
    </section>
  );
}
