import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BODY_MAP, CELESTIAL_BODIES, TOUR_STOPS } from './data/universeData';
import { UniverseEngine } from './engine/UniverseEngine';
import type {
  CameraMode,
  CoordinatesInfo,
  HoverInfo,
  QualityLevel,
  ScaleLevel,
  ScreenLabel,
  SimState,
} from './types/universe';
import { TopBar } from './components/TopBar';
import { LeftNavPanel } from './components/LeftNavPanel';
import { RightInfoPanel } from './components/RightInfoPanel';
import { BottomControlDock } from './components/BottomControlDock';
import { SpatialOverlay } from './components/SpatialOverlay';

const INITIAL_SIM_STATE: SimState = {
  playing: true,
  timeScale: 1,
  simDate: new Date('2026-01-01T00:00:00Z'),
  selectedBodyId: null,
  cameraMode: 'orbit',
  scaleLevel: 'system',
  showOrbits: true,
  showLabels: true,
  showHud: true,
  quality: 'auto',
  resolvedQuality: 'high',
  fps: 60,
  tourActive: false,
  tourStopIndex: 0,
  tourTotalStops: TOUR_STOPS.length,
  tourCaption: null,
  tourBodyName: null,
};

const INITIAL_COORDS: CoordinatesInfo = {
  ra: '04h 12m 08s',
  dec: '+18° 24\'',
  sector: 'SOLAR SYSTEM // ORION ARM',
  distanceToTarget: '6.85 AU',
  speedLabel: '0.00 c',
  scaleLevel: 'system',
};

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<UniverseEngine | null>(null);

  const [simState, setSimState] = useState<SimState>(INITIAL_SIM_STATE);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [coordinates, setCoordinates] = useState<CoordinatesInfo>(INITIAL_COORDS);
  const [labels, setLabels] = useState<ScreenLabel[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [engineError, setEngineError] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let engine: UniverseEngine | null = null;
    try {
      engine = new UniverseEngine(el, {
        onSimStateChange: (nextState) => {
          setSimState(nextState);
        },
        onHoverChange: (hover) => {
          setHoverInfo(hover);
        },
        onCoordinatesChange: (coords) => {
          setCoordinates(coords);
        },
        onLabelsChange: (nextLabels) => {
          setLabels(nextLabels);
        },
      });
      engineRef.current = engine;
      setEngineError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebGL 初始化失败，请检查浏览器硬件加速设置。';
      setEngineError(msg);
    }

    return () => {
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setShowHud(hudVisible);
  }, [hudVisible]);

  const mergedSimState = useMemo(
    () => ({ ...simState, showHud: hudVisible }),
    [simState, hudVisible]
  );

  const selectedBody = useMemo(
    () => (simState.selectedBodyId ? BODY_MAP[simState.selectedBodyId] ?? null : null),
    [simState.selectedBodyId]
  );

  const parentBody = useMemo(
    () => (selectedBody?.parentId ? BODY_MAP[selectedBody.parentId] ?? null : null),
    [selectedBody]
  );

  const childBodies = useMemo(() => {
    if (!selectedBody) return [];
    return CELESTIAL_BODIES.filter((b) => b.parentId === selectedBody.id);
  }, [selectedBody]);

  // Callbacks wired to engine
  const handleSelectBody = useCallback((id: string) => {
    engineRef.current?.selectBody(id, false);
  }, []);

  const handleFocusBody = useCallback((id: string) => {
    engineRef.current?.focusBody(id);
  }, []);

  const handleCloseInfo = useCallback(() => {
    engineRef.current?.selectBody(null, false);
  }, []);

  const handleScalePreset = useCallback((scale: ScaleLevel) => {
    engineRef.current?.setScalePreset(scale);
  }, []);

  const handleSetQuality = useCallback((q: QualityLevel) => {
    engineRef.current?.setQuality(q);
  }, []);

  const handleToggleHud = useCallback(() => {
    setHudVisible((v) => !v);
  }, []);

  const handleShowHud = useCallback(() => {
    setHudVisible(true);
  }, []);

  const handleToggleNavCollapse = useCallback(() => {
    setNavCollapsed((c) => !c);
  }, []);

  const handleResetView = useCallback(() => {
    engineRef.current?.resetView();
  }, []);

  const handleTogglePlay = useCallback(() => {
    engineRef.current?.togglePlay();
  }, []);

  const handleSetTimeScale = useCallback((scale: number) => {
    engineRef.current?.setTimeScale(scale);
  }, []);

  const handleToggleOrbits = useCallback(() => {
    engineRef.current?.toggleOrbits();
  }, []);

  const handleToggleLabels = useCallback(() => {
    engineRef.current?.toggleLabels();
  }, []);

  const handleSetCameraMode = useCallback((mode: CameraMode) => {
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleToggleTour = useCallback(() => {
    engineRef.current?.toggleTour();
  }, []);

  const handleNextTourStop = useCallback(() => {
    engineRef.current?.nextTourStop();
  }, []);

  const handlePrevTourStop = useCallback(() => {
    engineRef.current?.prevTourStop();
  }, []);

  const handleStopTour = useCallback(() => {
    engineRef.current?.stopTour();
  }, []);

  // Global keyboard shortcuts (ignores modified combos like Ctrl+R / Cmd+L)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isInput) {
        if (e.key === 'Escape') {
          target.blur();
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current?.togglePlay();
      } else if (e.key === 'h' || e.key === 'H') {
        setHudVisible((v) => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        engineRef.current?.resetView();
      } else if (e.key === 'o' || e.key === 'O') {
        engineRef.current?.toggleOrbits();
      } else if (e.key === 'l' || e.key === 'L') {
        engineRef.current?.toggleLabels();
      } else if (e.key === 't' || e.key === 'T') {
        engineRef.current?.toggleTour();
      } else if (e.key === '1') {
        engineRef.current?.setScalePreset('universe');
      } else if (e.key === '2') {
        engineRef.current?.setScalePreset('galaxy');
      } else if (e.key === '3') {
        engineRef.current?.setScalePreset('system');
      } else if (e.key === '4') {
        engineRef.current?.setScalePreset('planet');
      } else if (e.key === '5') {
        engineRef.current?.setScalePreset('surface');
      } else if (e.key === 'Escape') {
        const engine = engineRef.current;
        if (!engine) return;
        setSimState((curr) => {
          if (curr.tourActive) {
            engine.stopTour();
          } else {
            engine.selectBody(null, false);
          }
          return curr;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="universe-root">
      {/* Full-viewport WebGL 3D Canvas */}
      <div ref={containerRef} className="universe-canvas-host" />

      {/* WebGL Initialization Error Fallback */}
      {engineError && (
        <div className="webgl-fallback-backdrop" role="alert">
          <div className="glass-panel-elevated hud-corners webgl-fallback-card">
            <span className="panel-kicker">RENDERER INIT ERROR</span>
            <h2 className="font-display" style={{ margin: '6px 0 8px', fontSize: 18 }}>
              3D 深空引擎未能启动
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              当前环境可能未启用 WebGL 硬件加速：{engineError}
            </p>
            <button
              type="button"
              className="dossier-action-btn is-primary"
              style={{ width: '100%', padding: '10px 14px', flexDirection: 'row' }}
              onClick={() => window.location.reload()}
            >
              重新加载页面
            </button>
          </div>
        </div>
      )}

      {/* Spatial 2D projected labels, reticle, hover tooltip, tour subtitle, coordinates */}
      <SpatialOverlay
        labels={labels}
        hoverInfo={hoverInfo}
        coordinates={coordinates}
        simState={mergedSimState}
        leftNavOpen={!navCollapsed}
        onSelectBody={handleSelectBody}
        onFocusBody={handleFocusBody}
        onNextTourStop={handleNextTourStop}
        onPrevTourStop={handlePrevTourStop}
        onStopTour={handleStopTour}
        onShowHud={handleShowHud}
      />

      {/* HUD Chrome (toggled via H or HUD button) */}
      {hudVisible && !engineError && (
        <>
          <TopBar
            simState={mergedSimState}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            bodies={CELESTIAL_BODIES}
            onSelectBody={handleFocusBody}
            onScalePreset={handleScalePreset}
            onSetQuality={handleSetQuality}
            onToggleHud={handleToggleHud}
            onResetView={handleResetView}
          />

          <LeftNavPanel
            bodies={CELESTIAL_BODIES}
            selectedBodyId={simState.selectedBodyId}
            hoveredBodyId={hoverInfo?.body.id ?? null}
            searchQuery={searchQuery}
            collapsed={navCollapsed}
            onToggleCollapse={handleToggleNavCollapse}
            onSelectBody={handleSelectBody}
            onFocusBody={handleFocusBody}
          />

          <RightInfoPanel
            body={selectedBody}
            childBodies={childBodies}
            parentBody={parentBody}
            onClose={handleCloseInfo}
            onFocusBody={handleFocusBody}
            onSelectBody={handleFocusBody}
            onScalePreset={handleScalePreset}
          />

          <BottomControlDock
            simState={mergedSimState}
            onTogglePlay={handleTogglePlay}
            onSetTimeScale={handleSetTimeScale}
            onToggleOrbits={handleToggleOrbits}
            onToggleLabels={handleToggleLabels}
            onSetCameraMode={handleSetCameraMode}
            onToggleTour={handleToggleTour}
            onNextTourStop={handleNextTourStop}
            onPrevTourStop={handlePrevTourStop}
            onResetView={handleResetView}
          />
        </>
      )}
    </div>
  );
};

export default App;
