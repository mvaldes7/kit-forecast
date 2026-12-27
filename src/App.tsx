import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { buildForecast } from "./engine/forecast";
import { runMonteCarloSimulation } from "./engine/simulation";
import fictionalStudyRaw from "./study/fictionalStudy.json";
import { parseStudy } from "./study/parseStudy";
import type { EnrollmentParams, LossAssumptions, StudyPlan } from "./study/types";
import { ControlsDrawer } from "./ui/ControlsDrawer";
import { DestinationTable } from "./ui/DestinationTable";
import { FlowDiagram } from "./ui/FlowDiagram";
import { Header } from "./ui/Header";
import { InspectorPanel } from "./ui/InspectorPanel";
import { KpiStrip } from "./ui/KpiStrip";
import { PlaybackBar } from "./ui/PlaybackBar";
import { StudyEditorModal } from "./ui/StudyEditorModal";
import { WeeklyTimeline, type TimelineGroupMode } from "./ui/WeeklyTimeline";

function loadBundledStudy(): StudyPlan {
  const res = parseStudy(fictionalStudyRaw);
  if (!res.ok) {
    throw new Error(`Bundled study failed validation: ${res.errors[0]?.message ?? "unknown"}`);
  }
  return res.study;
}

const BUNDLED_STUDY = loadBundledStudy();

export function App() {
  const [study, setStudy] = useState<StudyPlan>(BUNDLED_STUDY);
  const [enrollment, setEnrollment] = useState<EnrollmentParams>(BUNDLED_STUDY.defaultEnrollment);
  const [assumptions, setAssumptions] = useState<LossAssumptions>(BUNDLED_STUDY.defaultAssumptions);

  const [groupMode, setGroupMode] = useState<TimelineGroupMode>("tube");
  const [selectedSite, setSelectedSite] = useState<string>("all");
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(null);
  const [currentWeekIndex, setCurrentWeekIndex] = useState<number>(0);
  const [cumulativeMode, setCumulativeMode] = useState<boolean>(true);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(false);

  // Defer heavy simulation inputs slightly so numeric inputs and sliders remain responsive
  const deferredEnrollment = useDeferredValue(enrollment);
  const deferredAssumptions = useDeferredValue(assumptions);

  const forecastResult = useMemo(
    () => buildForecast(study, deferredEnrollment),
    [study, deferredEnrollment]
  );

  const simulation = useMemo(() => {
    if (!forecastResult.ok) return null;
    return runMonteCarloSimulation(study, forecastResult, deferredAssumptions);
  }, [study, forecastResult, deferredAssumptions]);

  const totalWeeks = forecastResult.ok ? forecastResult.totalWeeks : 1;
  const clampedWeekIndex = Math.min(currentWeekIndex, Math.max(0, totalWeeks - 1));

  // Playback loop using requestAnimationFrame only while playing (starts paused)
  const rafRef = useRef<number | null>(null);
  const lastStepTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!isPlaying || totalWeeks <= 1) return;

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
  }, [isPlaying, totalWeeks]);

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

  const handleApplyStudy = useCallback((nextStudy: StudyPlan) => {
    setStudy(nextStudy);
    setEnrollment(nextStudy.defaultEnrollment);
    setAssumptions(nextStudy.defaultAssumptions);
    setSelectedSite("all");
    setSelectedDestinationId(null);
    setCurrentWeekIndex(0);
    setIsPlaying(false);
  }, []);

  const handleResetDefaults = useCallback(() => {
    handleApplyStudy(BUNDLED_STUDY);
  }, [handleApplyStudy]);

  const handleChangeEnrollment = useCallback((patch: Partial<EnrollmentParams>) => {
    setEnrollment((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleChangeAssumptions = useCallback((patch: Partial<LossAssumptions>) => {
    setAssumptions((prev) => ({ ...prev, ...patch }));
  }, []);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <Header
        study={study}
        onOpenEditor={() => setEditorOpen(true)}
        onToggleControls={() => setControlsOpen((prev) => !prev)}
        controlsOpen={controlsOpen}
        onResetDefaults={handleResetDefaults}
      />

      <div className="workspace-layout">
        <main id="main-content" className="main-column">
          {!forecastResult.ok ? (
            <section className="card error-card" role="alert">
              <h2 className="card-title">Forecast limit reached</h2>
              <p className="card-subtitle">{forecastResult.message}</p>
            </section>
          ) : simulation ? (
            <>
              <KpiStrip forecast={forecastResult} simulation={simulation} />

              <PlaybackBar
                weekly={forecastResult.weekly}
                currentWeekIndex={clampedWeekIndex}
                isPlaying={isPlaying}
                cumulativeMode={cumulativeMode}
                onPlayToggle={handlePlayToggle}
                onSelectWeek={handleSelectWeek}
                onToggleCumulative={setCumulativeMode}
              />

              <FlowDiagram
                study={study}
                trace={simulation.representativeTrace}
                currentWeekIndex={clampedWeekIndex}
                cumulativeMode={cumulativeMode}
                selectedDestinationId={selectedDestinationId}
                onSelectDestination={setSelectedDestinationId}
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

              <DestinationTable study={study} simulation={simulation} totalWeeks={forecastResult.totalWeeks} />
            </>
          ) : null}
        </main>

        <ControlsDrawer
          enrollment={enrollment}
          assumptions={assumptions}
          forecast={forecastResult.ok ? forecastResult : null}
          open={controlsOpen}
          onChangeEnrollment={handleChangeEnrollment}
          onChangeAssumptions={handleChangeAssumptions}
        />
      </div>

      <StudyEditorModal
        open={editorOpen}
        currentStudy={study}
        onClose={() => setEditorOpen(false)}
        onApplyStudy={handleApplyStudy}
        onResetBundled={handleResetDefaults}
      />
    </div>
  );
}
