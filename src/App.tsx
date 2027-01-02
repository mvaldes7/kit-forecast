import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { buildForecast } from "./engine/forecast";
import { runMonteCarloSimulation } from "./engine/simulation";
import type { StudyExtractionResult } from "./study/extraction";
import fictionalStudyRaw from "./study/fictionalStudy.json";
import { asStudyPlanV1, parseStudy } from "./study/parseStudy";
import type { StudyPlanV2 } from "./study/schemaV2";
import type { EnrollmentParams, LossAssumptions, StudyPlan } from "./study/types";
import { ControlsDrawer } from "./ui/ControlsDrawer";
import { DestinationTable } from "./ui/DestinationTable";
import { ExtractionReviewPanel } from "./ui/ExtractionReviewPanel";
import { FlowDiagram } from "./ui/FlowDiagram";
import { Header } from "./ui/Header";
import { InspectorPanel } from "./ui/InspectorPanel";
import { KpiStrip } from "./ui/KpiStrip";
import { PlaybackBar } from "./ui/PlaybackBar";
import { PopulationBreakdown } from "./ui/PopulationBreakdown";
import { DEFAULT_POPULATION_SCOPE, type PopulationScope } from "./ui/populationFilter";
import { SetupScreen } from "./ui/SetupScreen";
import { StudyEditorModal } from "./ui/StudyEditorModal";
import { TubeCodeYield } from "./ui/TubeCodeYield";
import {
  COLLAPSE_VIEW_STATUS,
  EXPAND_VIEW_STATUS,
  TIME_LAPSE_STAGE_ID,
  appShellClassName,
  timeLapseStageClassName,
} from "./ui/timeLapseExpand";
import { WeeklyTimeline, type TimelineGroupMode } from "./ui/WeeklyTimeline";

function loadBundledStudy(): StudyPlan {
  const res = asStudyPlanV1(parseStudy(fictionalStudyRaw));
  if (!res.ok) {
    throw new Error(`Bundled study failed validation: ${res.errors[0]?.message ?? "unknown"}`);
  }
  return res.study;
}

const BUNDLED_STUDY = loadBundledStudy();

type AppStage = "setup" | "review" | "simulate";

export function App() {
  const [stage, setStage] = useState<AppStage>("setup");
  const [pendingExtraction, setPendingExtraction] = useState<StudyExtractionResult | null>(null);
  const [editedFieldPaths, setEditedFieldPaths] = useState<string[]>([]);

  const [study, setStudy] = useState<StudyPlan | StudyPlanV2>(BUNDLED_STUDY);
  const [enrollment, setEnrollment] = useState<EnrollmentParams>(BUNDLED_STUDY.defaultEnrollment);
  const [assumptions, setAssumptions] = useState<LossAssumptions>(BUNDLED_STUDY.defaultAssumptions);

  const [groupMode, setGroupMode] = useState<TimelineGroupMode>("tube");
  const [selectedSite, setSelectedSite] = useState<string>("all");
  const [populationScope, setPopulationScope] = useState<PopulationScope>(DEFAULT_POPULATION_SCOPE);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(null);
  const [currentWeekIndex, setCurrentWeekIndex] = useState<number>(0);
  const [cumulativeMode, setCumulativeMode] = useState<boolean>(true);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(false);
  const [timeLapseExpanded, setTimeLapseExpanded] = useState<boolean>(false);
  const [expandStatus, setExpandStatus] = useState<string>("");

  const deferredEnrollment = useDeferredValue(enrollment);
  const deferredAssumptions = useDeferredValue(assumptions);

  const forecastResult = useMemo(() => {
    if (stage !== "simulate") return null;
    return buildForecast(study, deferredEnrollment);
  }, [stage, study, deferredEnrollment]);

  const simulation = useMemo(() => {
    if (!forecastResult || !forecastResult.ok) return null;
    return runMonteCarloSimulation(study, forecastResult, deferredAssumptions);
  }, [study, forecastResult, deferredAssumptions]);

  const totalWeeks = forecastResult && forecastResult.ok ? forecastResult.totalWeeks : 1;
  const clampedWeekIndex = Math.min(currentWeekIndex, Math.max(0, totalWeeks - 1));

  const rafRef = useRef<number | null>(null);
  const simMainRef = useRef<HTMLElement | null>(null);
  const prevStageRef = useRef<AppStage>(stage);

  useEffect(() => {
    if (prevStageRef.current !== stage) {
      if (stage === "simulate") {
        simMainRef.current?.focus({ preventScroll: true });
      }
      window.scrollTo(0, 0);
    }
    prevStageRef.current = stage;
  }, [stage]);
  const lastStepTimeRef = useRef<number>(0);

  useEffect(() => {
    if (stage !== "simulate" || !isPlaying || totalWeeks <= 1) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stepMs = prefersReducedMotion ? 950 : 650;

    const tick = (now: number) => {
      if (lastStepTimeRef.current === 0) {
        lastStepTimeRef.current = now;
      }
      if (now - lastStepTimeRef.current >= stepMs) {
        lastStepTimeRef.current = now;
        setCurrentWeekIndex((prev) => {
          if (prev >= totalWeeks - 1) {
            setIsPlaying(false);
            return totalWeeks - 1;
          }
          return prev + 1;
        });
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    lastStepTimeRef.current = 0;
    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [stage, isPlaying, totalWeeks]);

  const handlePlayToggle = useCallback(() => {
    if (totalWeeks <= 1) {
      setIsPlaying(false);
      return;
    }
    setIsPlaying((prev) => {
      if (!prev && clampedWeekIndex >= totalWeeks - 1) {
        setCurrentWeekIndex(0);
      }
      return !prev;
    });
  }, [clampedWeekIndex, totalWeeks]);

  const handleSelectWeek = useCallback((idx: number) => {
    setIsPlaying(false);
    setCurrentWeekIndex(idx);
  }, []);

  const handleToggleTimeLapseExpand = useCallback(() => {
    if (timeLapseExpanded) {
      setTimeLapseExpanded(false);
      setExpandStatus(COLLAPSE_VIEW_STATUS);
      return;
    }
    setTimeLapseExpanded(true);
    setExpandStatus(EXPAND_VIEW_STATUS);
    setControlsOpen(false);
  }, [timeLapseExpanded]);

  useEffect(() => {
    if (!timeLapseExpanded || editorOpen || stage !== "simulate") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setTimeLapseExpanded(false);
      setExpandStatus(COLLAPSE_VIEW_STATUS);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [timeLapseExpanded, editorOpen, stage]);

  useEffect(() => {
    if (!timeLapseExpanded) return;
    window.scrollTo(0, 0);
  }, [timeLapseExpanded]);

  const enterSimulator = useCallback(
    (
      nextStudy: StudyPlan | StudyPlanV2,
      keepCurrentEnrollment: boolean,
      nextEditedPaths: string[] = []
    ) => {
      setStudy(nextStudy);
      setEditedFieldPaths(nextEditedPaths);
      if (!keepCurrentEnrollment) {
        setEnrollment(nextStudy.defaultEnrollment);
      }
      setAssumptions(nextStudy.defaultAssumptions);
      setSelectedSite("all");
      setPopulationScope(DEFAULT_POPULATION_SCOPE);
      setSelectedDestinationId(null);
      setCurrentWeekIndex(0);
      setIsPlaying(false);
      setTimeLapseExpanded(false);
      setExpandStatus("");
      setPendingExtraction(null);
      setStage("simulate");
    },
    []
  );

  const handleApplyStudyFromModal = useCallback(
    (nextStudy: StudyPlan | StudyPlanV2) => {
      enterSimulator(nextStudy, false);
    },
    [enterSimulator]
  );

  const handleResetDefaults = useCallback(() => {
    enterSimulator(BUNDLED_STUDY, false);
  }, [enterSimulator]);

  const handleChangeEnrollment = useCallback((patch: Partial<EnrollmentParams>) => {
    setEnrollment((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleChangeAssumptions = useCallback((patch: Partial<LossAssumptions>) => {
    setAssumptions((prev) => ({ ...prev, ...patch }));
  }, []);

  return (
    <div className={appShellClassName(stage === "simulate" && timeLapseExpanded)}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <div className="sr-only" aria-live="polite">
        {expandStatus}
      </div>

      <Header
        stage={stage}
        study={study}
        editedFieldPaths={editedFieldPaths}
        onGoToSetup={() => {
          setIsPlaying(false);
          setTimeLapseExpanded(false);
          setExpandStatus("");
          setStage("setup");
        }}
        onOpenEditor={() => setEditorOpen(true)}
        onToggleControls={() => setControlsOpen((prev) => !prev)}
        controlsOpen={controlsOpen}
        onResetDefaults={handleResetDefaults}
        timeLapseExpanded={stage === "simulate" && timeLapseExpanded}
      />

      {stage === "setup" ? (
        <main id="main-content">
          <SetupScreen
            enrollment={enrollment}
            onChangeEnrollment={handleChangeEnrollment}
            onStartFictionalStudy={() => enterSimulator(BUNDLED_STUDY, true)}
            onLoadJsonStudy={(loaded) => enterSimulator(loaded, false)}
            onExtractionReady={(res) => {
              setPendingExtraction(res);
              setStage("review");
            }}
          />
        </main>
      ) : stage === "review" && pendingExtraction ? (
        <main id="main-content">
          <ExtractionReviewPanel
            extraction={pendingExtraction}
            enrollment={enrollment}
            onBackToSetup={() => setStage("setup")}
            onApproveStudy={(approved, paths) => enterSimulator(approved, false, paths)}
          />
        </main>
      ) : (
        <div className="workspace-layout">
          <main id="main-content" ref={simMainRef} tabIndex={-1} className="main-column">
            {forecastResult && !forecastResult.ok ? (
              <section className="card error-card" role="alert">
                <h2 className="card-title">Forecast limit reached</h2>
                <p className="card-subtitle">{forecastResult.message}</p>
              </section>
            ) : forecastResult && forecastResult.ok && simulation ? (
              <>
                <div hidden={timeLapseExpanded}>
                  <KpiStrip forecast={forecastResult} simulation={simulation} />
                </div>

                <div
                  id={TIME_LAPSE_STAGE_ID}
                  className={timeLapseStageClassName(timeLapseExpanded)}
                >
                  <PlaybackBar
                    weekly={forecastResult.weekly}
                    currentWeekIndex={clampedWeekIndex}
                    isPlaying={isPlaying}
                    cumulativeMode={cumulativeMode}
                    expanded={timeLapseExpanded}
                    onPlayToggle={handlePlayToggle}
                    onSelectWeek={handleSelectWeek}
                    onToggleCumulative={setCumulativeMode}
                    onToggleExpand={handleToggleTimeLapseExpand}
                  />

                  <FlowDiagram
                    study={study}
                    trace={simulation.representativeTrace}
                    currentWeekIndex={clampedWeekIndex}
                    cumulativeMode={cumulativeMode}
                    selectedDestinationId={selectedDestinationId}
                    arms={forecastResult.arms}
                    populationScope={populationScope}
                    expanded={timeLapseExpanded}
                    onSelectDestination={setSelectedDestinationId}
                  />
                </div>

                <div className="sim-secondary-stack" hidden={timeLapseExpanded}>
                  <PopulationBreakdown
                    forecast={forecastResult}
                    simulation={simulation}
                    scope={populationScope}
                    onChangeScope={setPopulationScope}
                  />

                  <WeeklyTimeline
                    study={study}
                    forecast={forecastResult}
                    groupMode={groupMode}
                    selectedSite={
                      selectedSite === "all" || forecastResult.sites.includes(selectedSite)
                        ? selectedSite
                        : "all"
                    }
                    populationScope={populationScope}
                    currentWeekIndex={clampedWeekIndex}
                    onChangeGroupMode={setGroupMode}
                    onChangeSite={setSelectedSite}
                    onSelectWeek={handleSelectWeek}
                  />

                  <InspectorPanel
                    study={study}
                    trace={simulation.representativeTrace}
                    currentWeekIndex={clampedWeekIndex}
                    selectedDestinationId={selectedDestinationId}
                  />

                  <DestinationTable
                    study={study}
                    simulation={simulation}
                    totalWeeks={forecastResult.totalWeeks}
                  />

                  <TubeCodeYield
                    study={study}
                    simulation={simulation}
                    totalWeeks={forecastResult.totalWeeks}
                  />
                </div>
              </>
            ) : null}
          </main>

          <ControlsDrawer
            enrollment={enrollment}
            assumptions={assumptions}
            tubeTypes={study.tubeTypes}
            forecast={forecastResult && forecastResult.ok ? forecastResult : null}
            open={controlsOpen && !timeLapseExpanded}
            onChangeEnrollment={handleChangeEnrollment}
            onChangeAssumptions={handleChangeAssumptions}
          />
        </div>
      )}

      <StudyEditorModal
        open={editorOpen}
        currentStudy={study}
        onClose={() => setEditorOpen(false)}
        onApplyStudy={handleApplyStudyFromModal}
        onResetBundled={handleResetDefaults}
      />
    </div>
  );
}
