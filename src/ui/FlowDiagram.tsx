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
  onSelectDestination: (destId: string | null) => void;
}

export function FlowDiagram({
  study,
  trace,
  currentWeekIndex,
  cumulativeMode,
  selectedDestinationId,
  onSelectDestination,
}: FlowDiagramProps) {
  const stats = useMemo(() => {
    const startIdx = cumulativeMode ? 0 : currentWeekIndex;
    const endIdx = currentWeekIndex;

    let plannedTubes = 0;
    let collectedTubes = 0;
    let preSplitLostTubes = 0;
    let inboundShipments = 0;
    let inboundLost = 0;
    let aliquotsCreated = 0;
    let outboundShipments = 0;
    let outboundLost = 0;
    let preSplitCascadeItems = 0;
    let postSplitLostItems = 0;
    let usableItems = 0;

    const usableByDest: Record<string, number> = {};
    const lostByDest: Record<string, number> = {};
    for (const d of study.destinations) {
      usableByDest[d.id] = 0;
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

    return {
      plannedTubes,
      collectedTubes,
      preSplitLostTubes,
      inboundShipments,
      inboundLost,
      aliquotsCreated,
      outboundShipments,
      outboundLost,
      preSplitCascadeItems,
      postSplitLostItems,
      usableItems,
      usableByDest,
      lostByDest,
    };
  }, [study.destinations, trace.weeklySummary, currentWeekIndex, cumulativeMode]);

  const destCount = study.destinations.length;
  const svgHeight = Math.max(336, destCount * 66 + 86);
  const midY = 122;

  const scaleStroke = (val: number, maxVal: number) => {
    if (val <= 0) return 2;
    const ratio = maxVal > 0 ? val / maxVal : 0;
    return Math.max(3, Math.min(20, Math.round(3 + ratio * 17)));
  };

  const maxFlow = Math.max(1, stats.plannedTubes, stats.usableItems + stats.preSplitCascadeItems + stats.postSplitLostItems);

  return (
    <section className="card" aria-labelledby="flow-heading">
      <div className="card-header">
        <div>
          <h2 id="flow-heading" className="card-title">
            Sample journey flow
          </h2>
          <p className="card-subtitle">
            {cumulativeMode
              ? `Cumulative through Week ${currentWeekIndex + 1} (representative run #${trace.iterationIndex + 1}). Click a destination lab to filter the inspector.`
              : `Week ${currentWeekIndex + 1} activity (representative run #${trace.iterationIndex + 1}). Click a destination lab to filter the inspector.`}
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

      <div className="diagram-scroll">
        <svg
          className="flow-svg"
          viewBox={`0 0 880 ${svgHeight}`}
          role="img"
          aria-label="Sample flow from clinical sites through central lab aliquoting and shipments to destination labs"
        >
          {/* Main horizontal connectors */}
          <path
            d={`M 164 ${midY} C 194 ${midY}, 200 ${midY}, 230 ${midY}`}
            fill="none"
            stroke="#0072B2"
            strokeOpacity="0.35"
            strokeWidth={scaleStroke(stats.collectedTubes, maxFlow)}
          />
          <path
            d={`M 384 ${midY} C 414 ${midY}, 420 ${midY}, 450 ${midY}`}
            fill="none"
            stroke="#0F766E"
            strokeOpacity="0.35"
            strokeWidth={scaleStroke(stats.aliquotsCreated || stats.collectedTubes, maxFlow)}
          />

          {/* Pre-split loss branch */}
          {stats.preSplitLostTubes > 0 ? (
            <g>
              <path
                d={`M 307 ${midY + 38} L 307 ${midY + 88}`}
                fill="none"
                stroke={LOSS_COLOR}
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
              <rect
                x="196"
                y={midY + 88}
                width="222"
                height="44"
                rx="8"
                fill="#FFF7ED"
                stroke={LOSS_COLOR}
                strokeWidth="1"
              />
              <text x="208" y={midY + 106} className="flow-loss-title">
                Pre-split loss: {formatInt(stats.preSplitLostTubes)} tubes
              </text>
              <text x="208" y={midY + 122} className="flow-loss-sub">
                Cascades to {formatInt(stats.preSplitCascadeItems)} downstream items
              </text>
            </g>
          ) : null}

          {/* Post-split loss branch */}
          {stats.postSplitLostItems > 0 ? (
            <g>
              <path
                d={`M 527 ${midY + 38} L 527 ${midY + 88}`}
                fill="none"
                stroke={LOSS_COLOR}
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
              <rect
                x="434"
                y={midY + 88}
                width="222"
                height="44"
                rx="8"
                fill="#FFF7ED"
                stroke={LOSS_COLOR}
                strokeWidth="1"
              />
              <text x="446" y={midY + 106} className="flow-loss-title">
                Post-split loss: {formatInt(stats.postSplitLostItems)} aliquots
              </text>
              <text x="446" y={midY + 122} className="flow-loss-sub">
                Isolated to affected aliquots only
              </text>
            </g>
          ) : null}

          {/* Outbound curves to each destination */}
          {study.destinations.map((dest, idx) => {
            const boxH = 52;
            const gap = 12;
            const totalDestH = destCount * boxH + (destCount - 1) * gap;
            const startY = (svgHeight - totalDestH) / 2;
            const y = startY + idx * (boxH + gap);
            const targetY = y + boxH / 2;
            const usable = stats.usableByDest[dest.id] ?? 0;
            const lost = stats.lostByDest[dest.id] ?? 0;
            const color = seriesColorForIndex(idx);
            const isSelected = selectedDestinationId === dest.id;

            return (
              <g key={dest.id}>
                <path
                  d={`M 604 ${midY} C 646 ${midY}, 648 ${targetY}, 684 ${targetY}`}
                  fill="none"
                  stroke={color}
                  strokeOpacity={selectedDestinationId && !isSelected ? 0.16 : 0.45}
                  strokeWidth={scaleStroke(usable, maxFlow)}
                />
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
                  <text x="698" y={y + 20} className="flow-node-title">
                    {dest.shortName}
                  </text>
                  <text x="698" y={y + 38} className="flow-node-metric" fill={USABLE_COLOR}>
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
