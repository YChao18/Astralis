import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, RotateCcw, Search, X } from 'lucide-react';
import type { CelestialBody, QualityLevel, ScaleLevel, SimState } from '../types/universe';
import {
  BODY_TYPE_LABEL_CN,
  CelestialGlyph,
  matchesBodyQuery,
  SCALE_LABELS,
} from './celestialMeta';

export interface TopBarProps {
  simState: SimState;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  bodies: CelestialBody[];
  onSelectBody: (id: string) => void;
  onScalePreset: (scale: ScaleLevel) => void;
  onSetQuality: (q: QualityLevel) => void;
  onToggleHud: () => void;
  onResetView: () => void;
}

const QUALITY_CYCLE: QualityLevel[] = ['auto', 'high', 'medium', 'low'];

const QUALITY_SHORT_LABEL: Record<QualityLevel, string> = {
  auto: 'AUTO',
  high: 'HIGH',
  medium: 'MED',
  low: 'LOW',
};

const RESOLVED_SHORT: Record<'high' | 'medium' | 'low', string> = {
  high: 'HI',
  medium: 'MD',
  low: 'LO',
};

const TopBarBase: React.FC<TopBarProps> = ({
  simState,
  searchQuery,
  onSearchChange,
  bodies,
  onSelectBody,
  onScalePreset,
  onSetQuality,
  onToggleHud,
  onResetView,
}) => {
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const filteredBodies = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      // Curated quick destinations when search is opened with empty input
      const featuredIds = [
        'earth',
        'sun',
        'moon',
        'saturn',
        'jupiter',
        'mars',
        'sagittarius-a',
        'milky-way',
        'andromeda-m31',
        'observable-universe',
      ];
      return featuredIds
        .map((id) => bodies.find((b) => b.id === id))
        .filter((b): b is CelestialBody => Boolean(b));
    }
    return bodies.filter((b) => matchesBodyQuery(b, q)).slice(0, 10);
  }, [bodies, searchQuery]);

  useEffect(() => {
    setActiveIndex(0);
  }, [searchQuery]);

  // Close dropdown on outside click
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (shellRef.current && !shellRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, []);

  // Press '/' to focus search quickly
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!isInput && e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const handleChoose = (body: CelestialBody) => {
    onSelectBody(body.id);
    onSearchChange('');
    setFocused(false);
    inputRef.current?.blur();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredBodies.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredBodies.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredBodies.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredBodies.length) % filteredBodies.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredBodies[activeIndex] ?? filteredBodies[0];
      if (target) {
        handleChoose(target);
      }
    } else if (e.key === 'Escape') {
      setFocused(false);
      inputRef.current?.blur();
    }
  };

  const handleCycleQuality = () => {
    const idx = QUALITY_CYCLE.indexOf(simState.quality);
    const next = QUALITY_CYCLE[(idx + 1) % QUALITY_CYCLE.length];
    onSetQuality(next);
  };

  const fpsColor =
    simState.fps >= 48 ? '#34d399' : simState.fps >= 28 ? '#d4a359' : '#f87171';

  const qualityLabel =
    simState.quality === 'auto'
      ? `AUTO·${RESOLVED_SHORT[simState.resolvedQuality]}`
      : QUALITY_SHORT_LABEL[simState.quality];

  return (
    <header className="topbar-layer" aria-label="深空探索导航栏">
      {/* Left: Mission Emblem & Brand */}
      <button
        type="button"
        className="glass-pill topbar-brand"
        onClick={onResetView}
        title="返回默认深空全景视角 (R)"
      >
        <span className="brand-emblem" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <ellipse
              cx="12"
              cy="12"
              rx="9.5"
              ry="4.2"
              transform="rotate(-24 12 12)"
              stroke="#93c5fd"
              strokeWidth="1.6"
            />
            <circle cx="12" cy="12" r="2.6" fill="#f0f6ff" />
            <circle cx="19.2" cy="8.8" r="1.4" fill="#d4a359" />
          </svg>
        </span>
        <span className="brand-title">AETHER</span>
        <span className="brand-divider" aria-hidden="true" />
        <span className="brand-subtitle">深空探索中心</span>
      </button>

      {/* Center: Celestial Search + Scale Preset Switcher */}
      <div className="topbar-center">
        <div
          ref={shellRef}
          className={`search-shell ${focused ? 'is-focused' : ''}`}
        >
          <div className="glass-pill search-input-pill">
            <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              ref={inputRef}
              type="text"
              className="search-input"
              value={searchQuery}
              onFocus={() => setFocused(true)}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setFocused(true);
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="搜索太阳、地球、土星、银河系..."
              aria-label="搜索天体"
              aria-expanded={focused}
              autoComplete="off"
              spellCheck={false}
            />
            {searchQuery ? (
              <button
                type="button"
                className="panel-icon-btn"
                onClick={() => {
                  onSearchChange('');
                  inputRef.current?.focus();
                }}
                aria-label="清空搜索"
                style={{ width: 22, height: 22 }}
              >
                <X size={13} />
              </button>
            ) : (
              <span className="search-kbd">/</span>
            )}
          </div>

          {focused && (
            <div className="glass-panel-elevated search-dropdown cosmic-scroll" role="listbox">
              <div className="search-dropdown-header">
                <span>{searchQuery.trim() ? '检索结果 / RESULTS' : '精选跃迁地标 / FEATURED'}</span>
                <span className="font-mono">{filteredBodies.length}</span>
              </div>

              {filteredBodies.length === 0 ? (
                <div
                  style={{
                    padding: '16px 12px',
                    textAlign: 'center',
                    fontSize: 12,
                    color: 'var(--text-muted)',
                  }}
                >
                  未在当前星域目录中找到匹配天体
                </div>
              ) : (
                filteredBodies.map((body, idx) => (
                  <button
                    key={body.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    className={`search-result-item ${idx === activeIndex ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      // Prevent blur before click completes
                      e.preventDefault();
                      handleChoose(body);
                    }}
                  >
                    <span className="tree-dot-wrap">
                      <CelestialGlyph body={body} size={16} />
                    </span>
                    <span className="tree-text">
                      <span className="tree-name-cn">{body.name}</span>
                      <span className="tree-name-en">
                        {body.englishName} · {body.designation.split('//')[0].trim()}
                      </span>
                    </span>
                    <span className="tree-type-tag">{BODY_TYPE_LABEL_CN[body.type]}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Scale Preset Switcher */}
        <nav className="glass-pill scale-switcher" aria-label="空间尺度预设">
          {SCALE_LABELS.map((item) => {
            const active = simState.scaleLevel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`scale-btn ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                onClick={() => onScalePreset(item.id)}
                title={`${item.cn}尺度 (${item.en}) · 快捷键 ${item.keyHint}`}
              >
                <span>{item.cn}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Right: Performance/Quality Pill + Cinema HUD Toggle + Reset */}
      <div className="topbar-right">
        <button
          type="button"
          className="glass-pill perf-pill"
          onClick={handleCycleQuality}
          title="点击切换渲染画质 (AUTO / HIGH / MED / LOW)"
        >
          <span
            className="fps-dot"
            style={{
              backgroundColor: fpsColor,
              boxShadow: `0 0 8px ${fpsColor}`,
            }}
          />
          <span className="fps-readout tabular-nums">{Math.round(simState.fps)} FPS</span>
          <span className="quality-tag">{qualityLabel}</span>
        </button>

        <button
          type="button"
          className="glass-pill icon-pill-btn"
          onClick={onResetView}
          title="重置默认视角 (R)"
          aria-label="重置默认视角"
        >
          <RotateCcw size={15} />
        </button>

        <button
          type="button"
          className="glass-pill icon-pill-btn"
          onClick={onToggleHud}
          title="影院模式 / 隐藏界面 (H)"
          aria-label="隐藏界面"
        >
          <EyeOff size={15} />
        </button>
      </div>
    </header>
  );
};

export const TopBar = React.memo(TopBarBase, (prev, next) => {
  return (
    prev.searchQuery === next.searchQuery &&
    prev.bodies === next.bodies &&
    prev.simState.scaleLevel === next.simState.scaleLevel &&
    prev.simState.quality === next.simState.quality &&
    prev.simState.resolvedQuality === next.simState.resolvedQuality &&
    prev.simState.fps === next.simState.fps &&
    prev.onSelectBody === next.onSelectBody &&
    prev.onScalePreset === next.onScalePreset &&
    prev.onSetQuality === next.onSetQuality &&
    prev.onToggleHud === next.onToggleHud &&
    prev.onResetView === next.onResetView &&
    prev.onSearchChange === next.onSearchChange
  );
});
