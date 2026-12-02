import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Radio,
  Sparkles,
  Square,
} from 'lucide-react';
import type {
  BodyType,
  CoordinatesInfo,
  HoverInfo,
  ScaleLevel,
  ScreenLabel,
  SimState,
} from '../types/universe';
import { BODY_TYPE_LABEL_CN, CelestialGlyph } from './celestialMeta';

export interface SpatialOverlayProps {
  labels: ScreenLabel[];
  hoverInfo: HoverInfo | null;
  coordinates: CoordinatesInfo;
  simState: SimState;
  leftNavOpen: boolean;
  onSelectBody: (id: string) => void;
  onFocusBody: (id: string) => void;
  onNextTourStop: () => void;
  onPrevTourStop: () => void;
  onStopTour: () => void;
  onShowHud: () => void;
}

const TYPE_PRIORITY: Record<BodyType, number> = {
  universe: 105,
  galaxy_group: 96,
  galaxy: 90,
  blackhole: 88,
  star: 85,
  nebula: 80,
  planet: 74,
  dwarf_planet: 66,
  pulsar: 64,
  asteroid_belt: 50,
  moon: 46,
};

const SCALE_CN_MAP: Record<ScaleLevel, string> = {
  universe: '宇宙尺度',
  galaxy: '银河系尺度',
  system: '太阳系尺度',
  planet: '行星尺度',
  surface: '地表尺度',
};

const SpatialOverlayBase: React.FC<SpatialOverlayProps> = ({
  labels,
  hoverInfo,
  coordinates,
  simState,
  leftNavOpen,
  onSelectBody,
  onFocusBody,
  onNextTourStop,
  onPrevTourStop,
  onStopTour,
  onShowHud,
}) => {
  // Subtle fade-out intro veil on initial load
  const [veilFading, setVeilFading] = useState(false);
  const [veilMounted, setVeilMounted] = useState(true);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setVeilFading(true), 260);
    const removeTimer = window.setTimeout(() => setVeilMounted(false), 1150);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Anti-overlap & HUD-panel-aware filtering for projected 3D landmark labels
  const visibleLabels = useMemo(() => {
    if (!simState.showLabels || !simState.showHud || labels.length === 0) {
      return [];
    }

    const vw = viewport.width;
    const vh = viewport.height;
    const rightInfoOpen = Boolean(simState.selectedBodyId);

    const leftSafeX = leftNavOpen ? (vw <= 1320 ? 276 : 300) : 52;
    const rightSafeX = rightInfoOpen ? (vw <= 1320 ? vw - 356 : vw - 388) : vw - 136;
    const topSafeY = 74;
    const bottomSafeY = simState.tourActive ? vh - 196 : vh - 94;

    const candidates = labels.filter((l) => {
      if (!l.visible) return false;
      if (l.y < topSafeY || l.y > bottomSafeY) return false;
      if (l.x < leftSafeX || l.x > rightSafeX) return false;
      // Avoid overlapping the bottom-left coordinates telemetry card even when left nav is collapsed
      if (!leftNavOpen && l.x < 300 && l.y > vh - 168) return false;
      return true;
    });

    candidates.sort((a, b) => {
      if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
      if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
      const pDiff = (TYPE_PRIORITY[b.type] ?? 50) - (TYPE_PRIORITY[a.type] ?? 50);
      if (pDiff !== 0) return pDiff;
      return a.distance - b.distance;
    });

    const accepted: ScreenLabel[] = [];
    const minDx = 132;
    const minDy = 30;

    for (const item of candidates) {
      // Skip hovered body because targeting reticle card already labels it
      if (hoverInfo && hoverInfo.body.id === item.id && !item.isSelected) {
        continue;
      }

      const overlaps = accepted.some(
        (existing) =>
          Math.abs(existing.x - item.x) < minDx && Math.abs(existing.y - item.y) < minDy
      );
      if (!overlaps || item.isSelected) {
        accepted.push(item);
      }
      if (accepted.length >= 12) break;
    }

    return accepted;
  }, [
    labels,
    simState.showLabels,
    simState.showHud,
    simState.selectedBodyId,
    simState.tourActive,
    leftNavOpen,
    viewport.width,
    viewport.height,
    hoverInfo,
  ]);

  const flipHoverCardLeft = hoverInfo ? hoverInfo.screenX > viewport.width - 250 : false;

  const totalStops = Math.max(simState.tourTotalStops || 1, 1);
  const currentStopNum = Math.min(simState.tourStopIndex + 1, totalStops);

  return (
    <div className="spatial-overlay-layer">
      {/* 1. Projected 3D Spatial Landmark Labels */}
      {visibleLabels.map((label) => {
        const showEnglish =
          label.isSelected ||
          label.type === 'universe' ||
          label.type === 'galaxy_group' ||
          label.type === 'galaxy' ||
          label.type === 'blackhole' ||
          label.type === 'star';

        return (
          <button
            key={label.id}
            type="button"
            className={`spatial-label ${label.isSelected ? 'is-selected' : ''}`}
            style={{
              transform: `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0) translate(-6px, -50%)`,
              color: label.color || '#60a5fa',
            }}
            onClick={(e) => {
              e.stopPropagation();
              onFocusBody(label.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              onSelectBody(label.id);
            }}
            title={`点击飞跃至 ${label.name} (${label.englishName})`}
          >
            <span
              className="spatial-label-dot"
              style={{ backgroundColor: label.color || '#60a5fa' }}
            />
            <span className="spatial-label-stem" aria-hidden="true" />
            <span className="spatial-label-tag">
              <span className="spatial-label-cn">{label.name}</span>
              {showEnglish && (
                <span className="spatial-label-en">{label.englishName}</span>
              )}
            </span>
          </button>
        );
      })}

      {/* 2. Hover Targeting Reticle & Micro Telemetry Card */}
      {hoverInfo && simState.showHud && (
        <div
          className="hover-reticle"
          style={{
            transform: `translate3d(${hoverInfo.screenX.toFixed(1)}px, ${hoverInfo.screenY.toFixed(1)}px, 0)`,
          }}
        >
          <div className="reticle-ring" aria-hidden="true">
            <span className="reticle-corner tl" />
            <span className="reticle-corner tr" />
            <span className="reticle-corner bl" />
            <span className="reticle-corner br" />
          </div>

          <div
            className="glass-panel-elevated hover-floating-card"
            style={
              flipHoverCardLeft
                ? { left: 'auto', right: 30 }
                : { left: 30, right: 'auto' }
            }
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <CelestialGlyph body={hoverInfo.body} size={14} />
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  whiteSpace: 'nowrap',
                }}
              >
                {hoverInfo.body.name}
              </span>
              <span className="tree-type-tag" style={{ marginLeft: 'auto' }}>
                {BODY_TYPE_LABEL_CN[hoverInfo.body.type]}
              </span>
            </div>

            <div
              className="font-mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 10,
                color: 'var(--text-muted)',
              }}
            >
              <span>{hoverInfo.body.englishName}</span>
              <span style={{ color: 'var(--accent-blue)' }}>{hoverInfo.distanceLabel}</span>
            </div>
          </div>
        </div>
      )}

      {/* 3. Live Cosmic Coordinates Telemetry Card (Bottom-Left) */}
      {simState.showHud && (
        <div className="glass-panel coords-telemetry-card" aria-label="深空坐标遥测">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span
              className="font-mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 9.5,
                letterSpacing: '0.08em',
                color: 'var(--accent-blue)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
              title={coordinates.sector}
            >
              <Compass size={11} style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {coordinates.sector}
              </span>
            </span>
            <span
              style={{
                fontSize: 9.5,
                color: 'var(--text-muted)',
                padding: '1px 6px',
                borderRadius: 99,
                background: 'rgba(255,255,255,0.05)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {SCALE_CN_MAP[coordinates.scaleLevel] ?? SCALE_CN_MAP[simState.scaleLevel]}
            </span>
          </div>

          <div className="coords-row tabular-nums">
            <span className="coords-kv">
              <span className="coords-k">RA</span>
              <span className="coords-v">{coordinates.ra}</span>
            </span>
            <span className="coords-kv">
              <span className="coords-k">DEC</span>
              <span className="coords-v">{coordinates.dec}</span>
            </span>
          </div>

          <div className="coords-row tabular-nums">
            <span className="coords-kv">
              <span className="coords-k">DIST</span>
              <span className="coords-v">{coordinates.distanceToTarget}</span>
            </span>
            <span className="coords-kv">
              <span className="coords-k">VEL</span>
              <span className="coords-v">{coordinates.speedLabel}</span>
            </span>
          </div>
        </div>
      )}

      {/* 4. Auto-Tour Cinematic Subtitle Card */}
      {simState.tourActive && (simState.tourCaption || simState.tourBodyName) && (
        <div
          className={`glass-panel-elevated hud-corners tour-subtitle-card ${
            !simState.showHud ? 'is-cinema' : ''
          }`}
          role="region"
          aria-label="自动漫游导览解说"
          aria-live="polite"
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles size={13} style={{ color: 'var(--accent-gold)' }} />
              <span
                className="font-mono"
                style={{
                  fontSize: 10,
                  letterSpacing: '0.14em',
                  color: '#f0c987',
                }}
              >
                AUTOPILOT // STOP {String(currentStopNum).padStart(2, '0')} /{' '}
                {String(totalStops).padStart(2, '0')}
              </span>
              {simState.tourBodyName && (
                <>
                  <span style={{ opacity: 0.35 }}>·</span>
                  <span
                    className="font-display"
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                    }}
                  >
                    {simState.tourBodyName}
                  </span>
                </>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="panel-icon-btn"
                onClick={onPrevTourStop}
                title="上一站"
                aria-label="上一站"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="panel-icon-btn"
                onClick={onNextTourStop}
                title="下一站"
                aria-label="下一站"
              >
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="panel-icon-btn"
                onClick={onStopTour}
                title="退出自动漫游 (T / Esc)"
                aria-label="退出自动漫游"
                style={{ color: '#f0c987' }}
              >
                <Square size={11} fill="currentColor" />
              </button>
            </div>
          </div>

          {simState.tourCaption && (
            <p
              style={{
                margin: 0,
                fontSize: 13.5,
                lineHeight: 1.62,
                color: 'var(--text-primary)',
                letterSpacing: '0.02em',
              }}
            >
              {simState.tourCaption}
            </p>
          )}

          <div className="tour-progress-bar" aria-hidden="true">
            {Array.from({ length: totalStops }).map((_, idx) => (
              <span
                key={idx}
                className={`tour-progress-seg ${
                  idx < simState.tourStopIndex
                    ? 'is-done'
                    : idx === simState.tourStopIndex
                      ? 'is-current'
                      : ''
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* 5. Cinema Mode Subtle Restore Pill */}
      {!simState.showHud && (
        <button
          type="button"
          className="glass-pill hud-restore-pill"
          onClick={onShowHud}
          title="恢复显示空间界面 (H)"
        >
          <Eye size={14} style={{ color: 'var(--accent-blue)' }} />
          <span>显示 HUD (H)</span>
        </button>
      )}

      {/* 6. Ultra-Clean Fade-Out Intro Boot Veil */}
      {veilMounted && (
        <div className={`intro-veil ${veilFading ? 'is-hidden' : ''}`} aria-hidden="true">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Radio size={16} style={{ color: 'var(--accent-blue)' }} />
            <span
              className="font-display"
              style={{
                fontSize: 18,
                fontWeight: 600,
                letterSpacing: '0.32em',
                color: 'var(--text-primary)',
              }}
            >
              AETHER
            </span>
          </div>
          <span
            className="font-mono"
            style={{
              fontSize: 10.5,
              letterSpacing: '0.2em',
              color: 'var(--text-muted)',
            }}
          >
            INITIALIZING DEEP SPACE TELEMETRY
          </span>
        </div>
      )}
    </div>
  );
};

export const SpatialOverlay = React.memo(SpatialOverlayBase);
