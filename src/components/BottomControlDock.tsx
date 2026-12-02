import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  FastForward,
  HelpCircle,
  Navigation,
  Orbit,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { CameraMode, SimState } from '../types/universe';

export interface BottomControlDockProps {
  simState: SimState;
  onTogglePlay: () => void;
  onSetTimeScale: (scale: number) => void;
  onToggleOrbits: () => void;
  onToggleLabels: () => void;
  onSetCameraMode: (mode: CameraMode) => void;
  onToggleTour: () => void;
  onNextTourStop: () => void;
  onPrevTourStop: () => void;
  onResetView: () => void;
}

const SPEED_PRESETS = [-100, -10, -1, 1, 10, 100, 1000];

/**
 * Signed logarithmic mapping between slider position [-300, 300] and timeScale [-1000, 1000].
 * Positive values map [1..1000], negative values map [-1..-1000], center snaps cleanly to 1x.
 */
function sliderToTimeScale(val: number): number {
  const abs = Math.abs(val);
  if (abs < 18) return val < 0 ? -1 : 1;
  const sign = val < 0 ? -1 : 1;
  const norm = (abs - 18) / (300 - 18); // 0..1
  const mag = Math.pow(10, norm * 3); // 1..1000
  if (mag < 2) return sign * Math.round(mag * 10) / 10;
  if (mag < 20) return sign * Math.round(mag);
  if (mag < 200) return sign * Math.round(mag / 5) * 5;
  return sign * Math.round(mag / 50) * 50;
}

function timeScaleToSlider(scale: number): number {
  if (scale === 0) return 0;
  const sign = scale < 0 ? -1 : 1;
  const mag = Math.max(1, Math.min(1000, Math.abs(scale)));
  const norm = Math.log10(mag) / 3; // 0..1
  return Math.round(sign * (18 + norm * (300 - 18)));
}

function formatEpochDate(date: Date): { dateStr: string; timeStr: string } {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return {
    dateStr: `${y}.${m}.${d}`,
    timeStr: `${hh}:${mm} UTC`,
  };
}

function formatSpeed(scale: number): string {
  const sign = scale < 0 ? '-' : '';
  const abs = Math.abs(scale);
  if (abs >= 100) return `${sign}${Math.round(abs)}x`;
  if (abs >= 10) return `${sign}${Math.round(abs)}x`;
  if (Number.isInteger(abs)) return `${sign}${abs}x`;
  return `${sign}${abs.toFixed(1)}x`;
}

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: '左键拖拽', desc: '环绕旋转视角' },
  { keys: '滚轮缩放', desc: '跨尺度平滑推进' },
  { keys: '右键拖拽', desc: '平移相机焦点' },
  { keys: 'W A S D / Q E', desc: '自由视角飞行推进' },
  { keys: 'Space', desc: '暂停 / 恢复宇宙演化' },
  { keys: 'T', desc: '开启 / 停止自动漫游' },
  { keys: '1 – 5', desc: '宇宙 / 银河 / 太阳系 / 行星 / 地表' },
  { keys: 'O / L', desc: '开关轨道线 / 空间标签' },
  { keys: 'H', desc: '影院模式（隐藏 HUD）' },
  { keys: 'R / Esc', desc: '重置全景 / 取消选择' },
];

const BottomControlDockBase: React.FC<BottomControlDockProps> = ({
  simState,
  onTogglePlay,
  onSetTimeScale,
  onToggleOrbits,
  onToggleLabels,
  onSetCameraMode,
  onToggleTour,
  onNextTourStop,
  onPrevTourStop,
  onResetView,
}) => {
  const [showPresets, setShowPresets] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const presetsWrapRef = useRef<HTMLDivElement | null>(null);
  const helpWrapRef = useRef<HTMLDivElement | null>(null);
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (presetsWrapRef.current && !presetsWrapRef.current.contains(targetNode)) {
        setShowPresets(false);
      }
      if (
        showHelp &&
        helpWrapRef.current &&
        !helpWrapRef.current.contains(targetNode) &&
        helpBtnRef.current &&
        !helpBtnRef.current.contains(targetNode)
      ) {
        setShowHelp(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPresets(false);
        setShowHelp(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showHelp]);

  const { dateStr, timeStr } = formatEpochDate(simState.simDate);
  const sliderVal = timeScaleToSlider(simState.timeScale);
  const speedText = formatSpeed(simState.timeScale);
  const isReverse = simState.timeScale < 0;

  return (
    <div className="bottom-dock-layer" aria-label="深空时间与视角控制台">
      {/* Help Shortcuts Popover */}
      {showHelp && (
        <div
          ref={helpWrapRef}
          className="glass-panel-elevated hud-corners help-popover"
          role="dialog"
          aria-label="交互操作与快捷键帮助"
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span className="panel-title-cn">操控指南与快捷键</span>
              <span className="panel-kicker">CONTROLS &amp; HOTKEYS</span>
            </div>
            <button
              type="button"
              className="panel-icon-btn"
              onClick={() => setShowHelp(false)}
              aria-label="关闭帮助"
            >
              <X size={14} />
            </button>
          </div>
          <div className="shortcut-grid">
            {SHORTCUTS.map((item) => (
              <div key={item.keys} className="shortcut-row">
                <span>{item.desc}</span>
                <span className="kbd-badge">{item.keys}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Floating Spatial Glass Dock */}
      <div className="glass-panel bottom-dock">
        {/* 1. Epoch Clock */}
        <div className="epoch-display" title="宇宙模拟纪元时间 (UTC)">
          <span className="epoch-date tabular-nums">{dateStr}</span>
          <span className="epoch-sub tabular-nums">
            <span>{timeStr}</span>
            <span
              style={{
                color: !simState.playing
                  ? 'var(--text-muted)'
                  : isReverse
                    ? 'var(--accent-violet)'
                    : 'var(--accent-blue)',
              }}
            >
              · {simState.playing ? speedText : 'PAUSED'}
            </span>
          </span>
        </div>

        <div className="dock-divider" aria-hidden="true" />

        {/* 2. Time Warp Controls (Reverse, Play/Pause, Fast-Forward, Slider, Presets) */}
        <div className="dock-group">
          <button
            type="button"
            className={`dock-btn is-icon-only ${simState.timeScale <= -10 ? 'is-active' : ''}`}
            onClick={() => onSetTimeScale(-100)}
            title="时间倒流 (-100x)"
            aria-label="时间倒流 -100x"
          >
            <Rewind size={14} />
          </button>

          <button
            type="button"
            className="dock-btn is-play-btn"
            onClick={onTogglePlay}
            title={simState.playing ? '暂停时间演化 (Space)' : '继续时间演化 (Space)'}
            aria-label={simState.playing ? '暂停' : '播放'}
          >
            {simState.playing ? <Pause size={15} /> : <Play size={15} style={{ marginLeft: 2 }} />}
          </button>

          <button
            type="button"
            className={`dock-btn is-icon-only ${simState.timeScale >= 100 ? 'is-active' : ''}`}
            onClick={() => onSetTimeScale(100)}
            title="快进演化 (100x)"
            aria-label="快进 100x"
          >
            <FastForward size={14} />
          </button>

          <div ref={presetsWrapRef} className="speed-control-wrap">
            <div className="cosmic-slider-wrap" title="拖动平滑调节时间流逝速率（左为倒流，右为加速）">
              <span className="cosmic-slider-center-tick" aria-hidden="true" />
              <input
                type="range"
                className="cosmic-slider"
                min={-300}
                max={300}
                step={1}
                value={sliderVal}
                onChange={(e) => onSetTimeScale(sliderToTimeScale(Number(e.target.value)))}
                aria-label="时间流速调节"
              />
            </div>

            <button
              type="button"
              className={`dock-btn font-mono ${showPresets ? 'is-active' : ''}`}
              onClick={() => setShowPresets((v) => !v)}
              style={{ minWidth: 54, padding: '0 8px', fontSize: 11 }}
              title="选择时间流速预设 (-100x ~ 1000x)"
            >
              {speedText}
            </button>

            {showPresets && (
              <div className="glass-panel-elevated speed-presets-popover" role="menu">
                {SPEED_PRESETS.map((preset) => {
                  const active = Math.abs(simState.timeScale - preset) < 0.01;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={`speed-preset-chip ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        onSetTimeScale(preset);
                        setShowPresets(false);
                      }}
                    >
                      {formatSpeed(preset)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="dock-divider" aria-hidden="true" />

        {/* 3. Camera Mode Switcher (Orbit / Free Flight) */}
        <div className="segmented-mini" role="group" aria-label="相机模式">
          <button
            type="button"
            className={`segmented-mini-btn ${simState.cameraMode === 'orbit' ? 'is-active' : ''}`}
            onClick={() => onSetCameraMode('orbit')}
            title="轨道环绕相机模式"
          >
            <Compass size={12} />
            <span>环绕</span>
          </button>
          <button
            type="button"
            className={`segmented-mini-btn ${simState.cameraMode === 'free' ? 'is-active' : ''}`}
            onClick={() => onSetCameraMode('free')}
            title="自由飞船视角 (WASD / QE)"
          >
            <Navigation size={12} />
            <span>自由视角</span>
          </button>
        </div>

        <div className="dock-divider" aria-hidden="true" />

        {/* 4. Auto-Tour Autopilot Control */}
        <div className="dock-group">
          {simState.tourActive && (
            <button
              type="button"
              className="dock-btn is-icon-only"
              onClick={onPrevTourStop}
              title="上一漫游站点"
              aria-label="上一漫游站点"
            >
              <ChevronLeft size={15} />
            </button>
          )}

          <button
            type="button"
            className={`dock-btn is-tour ${simState.tourActive ? 'is-active' : ''}`}
            aria-pressed={simState.tourActive}
            onClick={onToggleTour}
            title="开启 / 停止电影级宇宙自动漫游 (T)"
          >
            <Sparkles size={13} />
            <span>自动漫游</span>
          </button>

          {simState.tourActive && (
            <button
              type="button"
              className="dock-btn is-icon-only"
              onClick={onNextTourStop}
              title="下一漫游站点"
              aria-label="下一漫游站点"
            >
              <ChevronRight size={15} />
            </button>
          )}
        </div>

        <div className="dock-divider" aria-hidden="true" />

        {/* 5. Visual Aids & Utilities */}
        <div className="dock-group">
          <button
            type="button"
            className={`dock-btn ${simState.showOrbits ? 'is-active' : ''}`}
            aria-pressed={simState.showOrbits}
            onClick={onToggleOrbits}
            title="显示 / 隐藏行星轨道线 (O)"
          >
            <Orbit size={13} />
            <span>轨道线</span>
          </button>

          <button
            type="button"
            className={`dock-btn ${simState.showLabels ? 'is-active' : ''}`}
            aria-pressed={simState.showLabels}
            onClick={onToggleLabels}
            title="显示 / 隐藏 3D 空间天体标签 (L)"
          >
            <Tag size={13} />
            <span>标签</span>
          </button>

          <button
            type="button"
            className="dock-btn is-icon-only"
            onClick={onResetView}
            title="重置默认深空视角 (R)"
            aria-label="重置视角"
          >
            <RotateCcw size={14} />
          </button>

          <button
            ref={helpBtnRef}
            type="button"
            className={`dock-btn is-icon-only ${showHelp ? 'is-active' : ''}`}
            aria-expanded={showHelp}
            onClick={() => setShowHelp((v) => !v)}
            title="操作与快捷键帮助"
            aria-label="操作与快捷键帮助"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};

export const BottomControlDock = React.memo(BottomControlDockBase, (prev, next) => {
  return (
    prev.simState.playing === next.simState.playing &&
    prev.simState.timeScale === next.simState.timeScale &&
    prev.simState.simDate.getTime() === next.simState.simDate.getTime() &&
    prev.simState.cameraMode === next.simState.cameraMode &&
    prev.simState.showOrbits === next.simState.showOrbits &&
    prev.simState.showLabels === next.simState.showLabels &&
    prev.simState.tourActive === next.simState.tourActive &&
    prev.onTogglePlay === next.onTogglePlay &&
    prev.onSetTimeScale === next.onSetTimeScale &&
    prev.onToggleOrbits === next.onToggleOrbits &&
    prev.onToggleLabels === next.onToggleLabels &&
    prev.onSetCameraMode === next.onSetCameraMode &&
    prev.onToggleTour === next.onToggleTour &&
    prev.onNextTourStop === next.onNextTourStop &&
    prev.onPrevTourStop === next.onPrevTourStop &&
    prev.onResetView === next.onResetView
  );
});
