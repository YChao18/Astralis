import React from 'react';
import {
  ArrowUpRight,
  Compass,
  Focus,
  Globe2,
  Orbit,
  Sparkles,
  X,
} from 'lucide-react';
import type { BodyType, CelestialBody, ScaleLevel, TelemetryMetric } from '../types/universe';
import {
  BODY_TYPE_LABEL_CN,
  BODY_TYPE_LABEL_EN,
  CelestialGlyph,
} from './celestialMeta';

export interface RightInfoPanelProps {
  body: CelestialBody | null;
  childBodies: CelestialBody[];
  parentBody: CelestialBody | null;
  onClose: () => void;
  onFocusBody: (id: string) => void;
  onSelectBody: (id: string) => void;
  onScalePreset?: (scale: ScaleLevel) => void;
}

const TELEMETRY_SECTION_HEADER: Record<BodyType, { cn: string; en: string }> = {
  universe: { cn: '宇宙学参数', en: 'COSMOLOGY' },
  galaxy_group: { cn: '星系群动力学', en: 'GROUP DYNAMICS' },
  galaxy: { cn: '星系物理参数', en: 'GALACTIC METRICS' },
  blackhole: { cn: '相对论与视界参数', en: 'RELATIVISTIC' },
  star: { cn: '恒星天体物理', en: 'STELLAR PHYSICS' },
  nebula: { cn: '星云观测参数', en: 'NEBULA TELEMETRY' },
  asteroid_belt: { cn: '小行星带动力学', en: 'BELT DYNAMICS' },
  pulsar: { cn: '脉冲星参数', en: 'PULSAR METRICS' },
  planet: { cn: '行星与轨道参数', en: 'PLANETARY & ORBITAL' },
  dwarf_planet: { cn: '行星与轨道参数', en: 'PLANETARY & ORBITAL' },
  moon: { cn: '行星与轨道参数', en: 'PLANETARY & ORBITAL' },
};

const COMPOSITION_SECTION_FALLBACK: Record<BodyType, { cn: string; en: string }> = {
  universe: { cn: '质能构成', en: 'ENERGY-MATTER' },
  galaxy_group: { cn: '质量分布', en: 'MASS BUDGET' },
  galaxy: { cn: '星系结构组成', en: 'STRUCTURE' },
  blackhole: { cn: '吸积环境', en: 'ACCRETION' },
  star: { cn: '光球元素丰度', en: 'PHOTOSPHERE' },
  nebula: { cn: '星际介质光谱', en: 'ISM SPECTRUM' },
  asteroid_belt: { cn: '光谱分类占比', en: 'SPECTRAL TYPES' },
  pulsar: { cn: '磁层等离子体', en: 'MAGNETOSPHERE' },
  planet: { cn: '大气成分', en: 'ATMOSPHERE' },
  dwarf_planet: { cn: '表层与大气', en: 'SURFACE & ATMOSPHERE' },
  moon: { cn: '表层与外逸层', en: 'SURFACE & EXOSPHERE' },
};

interface QuickActionDef {
  key: string;
  label: string;
  title: string;
  icon: React.ReactNode;
  primary?: boolean;
  onClick: () => void;
}

const RightInfoPanelBase: React.FC<RightInfoPanelProps> = ({
  body,
  childBodies,
  parentBody,
  onClose,
  onFocusBody,
  onSelectBody,
  onScalePreset,
}) => {
  if (!body) return null;

  const { telemetry } = body;
  const telemetryHeader =
    TELEMETRY_SECTION_HEADER[body.type] ?? { cn: '物理参数', en: 'TELEMETRY' };
  const compFallback =
    COMPOSITION_SECTION_FALLBACK[body.type] ?? { cn: '大气与物质组成', en: 'COMPOSITION' };
  const compositionTitleCn = telemetry.compositionTitle || compFallback.cn;
  const compositionTitleEn = telemetry.compositionTitleEn || compFallback.en;

  const triggerScale = (scale: ScaleLevel) => {
    onScalePreset?.(scale);
  };

  // Prefer authentic per-BodyType telemetry.metrics; fallback gracefully if absent
  const metrics: TelemetryMetric[] =
    telemetry.metrics && telemetry.metrics.length > 0
      ? telemetry.metrics
      : [
          { label: '质量', labelEn: 'MASS', value: telemetry.mass },
          { label: '直径', labelEn: 'DIAMETER', value: telemetry.diameter },
          { label: '距离', labelEn: 'DISTANCE', value: telemetry.distance },
          { label: '温度', labelEn: 'TEMP', value: telemetry.temperature },
          telemetry.luminosity
            ? { label: '光度', labelEn: 'LUMINOSITY', value: telemetry.luminosity }
            : { label: '轨道周期', labelEn: 'ORBITAL', value: telemetry.orbitalPeriod },
          { label: '自转周期', labelEn: 'ROTATION', value: telemetry.rotationPeriod },
          { label: '表面重力', labelEn: 'GRAVITY', value: telemetry.gravity },
          {
            label: '轴倾角',
            labelEn: 'AXIAL TILT',
            value: `${((body.axialTilt * 180) / Math.PI).toFixed(1)}°`,
          },
        ];

  // Context-appropriate 3 quick action buttons per BodyType
  const getQuickActions = (): QuickActionDef[] => {
    switch (body.type) {
      case 'universe':
      case 'galaxy_group':
        return [
          {
            key: 'macro',
            label: '宏观全景',
            title: `聚焦观测 ${body.name} 宏观全景`,
            icon: <Sparkles size={15} />,
            primary: true,
            onClick: () => onFocusBody(body.id),
          },
          {
            key: 'galaxy',
            label: '银河系',
            title: '切换至银河系尺度全景 (快捷键 2)',
            icon: <Compass size={15} />,
            onClick: () => triggerScale('galaxy'),
          },
          {
            key: 'system',
            label: '太阳系',
            title: '跃迁返回太阳系全景 (快捷键 3)',
            icon: <Globe2 size={15} />,
            onClick: () => triggerScale('system'),
          },
        ];

      case 'galaxy':
        return [
          {
            key: 'galaxy-focus',
            label: '星系全景',
            title: `平滑环绕观测 ${body.name}`,
            icon: <Sparkles size={15} />,
            primary: true,
            onClick: () => onFocusBody(body.id),
          },
          {
            key: 'enter-solar',
            label: '进入太阳系',
            title: '深入猎户座旋臂进入太阳系 (快捷键 3)',
            icon: <Globe2 size={15} />,
            onClick: () => triggerScale('system'),
          },
          {
            key: 'universe',
            label: '可观测宇宙',
            title: '拉远俯瞰可观测宇宙网 (快捷键 1)',
            icon: <Compass size={15} />,
            onClick: () => triggerScale('universe'),
          },
        ];

      case 'blackhole':
      case 'nebula':
      case 'pulsar':
        return [
          {
            key: 'focus',
            label: '聚焦观测',
            title: `近距离聚焦观测 ${body.name}`,
            icon: <Focus size={15} />,
            primary: true,
            onClick: () => onFocusBody(body.id),
          },
          {
            key: 'galaxy',
            label: '银河系全景',
            title: '拉远俯瞰银河系全景 (快捷键 2)',
            icon: <Sparkles size={15} />,
            onClick: () => triggerScale('galaxy'),
          },
          {
            key: 'system',
            label: '太阳系',
            title: '返回太阳系全景 (快捷键 3)',
            icon: <Globe2 size={15} />,
            onClick: () => triggerScale('system'),
          },
        ];

      case 'star':
      case 'asteroid_belt':
        return [
          {
            key: 'orbit',
            label: '环绕观察',
            title: `平滑环绕观测 ${body.name}`,
            icon: <Orbit size={15} />,
            primary: true,
            onClick: () => onFocusBody(body.id),
          },
          {
            key: 'system',
            label: '太阳系全景',
            title: '拉远俯瞰太阳系全景 (快捷键 3)',
            icon: <Globe2 size={15} />,
            onClick: () => triggerScale('system'),
          },
          {
            key: 'galaxy',
            label: '银河系',
            title: '拉远俯瞰银河系旋臂 (快捷键 2)',
            icon: <Sparkles size={15} />,
            onClick: () => triggerScale('galaxy'),
          },
        ];

      case 'planet':
      case 'dwarf_planet':
      case 'moon':
      default:
        return [
          {
            key: 'orbit',
            label: '环绕观察',
            title: '平滑飞跃并环绕观察该天体',
            icon: <Orbit size={15} />,
            primary: true,
            onClick: () => onFocusBody(body.id),
          },
          {
            key: 'surface',
            label: '近景表面',
            title: '贴近地表/大气层近景特写 (快捷键 5)',
            icon: <Focus size={15} />,
            onClick: () => triggerScale('surface'),
          },
          {
            key: 'system',
            label: '太阳系全景',
            title: '拉远俯瞰太阳系全景 (快捷键 3)',
            icon: <Globe2 size={15} />,
            onClick: () => triggerScale('system'),
          },
        ];
    }
  };

  const quickActions = getQuickActions();

  const accentGradient = `linear-gradient(90deg, transparent, ${body.color}, ${
    body.secondaryColor || body.color
  }, transparent)`;

  return (
    <aside
      key={body.id}
      className="glass-panel hud-corners right-panel-wrapper"
      aria-label={`${body.name} 天体档案`}
    >
      {/* Header */}
      <div className="dossier-header">
        <div
          className="dossier-accent-bar"
          style={{ background: accentGradient }}
          aria-hidden="true"
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 8,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 9px 3px 6px',
              borderRadius: 99,
              fontSize: 10.5,
              fontWeight: 500,
              color: 'var(--text-primary)',
              background: 'rgba(255, 255, 255, 0.055)',
              border: '1px solid rgba(190, 215, 255, 0.14)',
            }}
          >
            <CelestialGlyph body={body} size={14} />
            <span>{BODY_TYPE_LABEL_CN[body.type]}</span>
            <span
              className="font-mono"
              style={{ fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.08em' }}
            >
              / {BODY_TYPE_LABEL_EN[body.type]}
            </span>
          </span>

          <button
            type="button"
            className="panel-icon-btn"
            onClick={onClose}
            title="关闭天体档案 (Esc)"
            aria-label="关闭天体档案"
          >
            <X size={15} />
          </button>
        </div>

        <h2
          className="font-display"
          style={{
            margin: 0,
            fontSize: 20,
            fontWeight: 600,
            letterSpacing: '0.02em',
            color: 'var(--text-primary)',
            lineHeight: 1.25,
          }}
        >
          {body.name}
        </h2>

        <div
          className="font-mono"
          style={{
            marginTop: 4,
            fontSize: 10.5,
            color: 'var(--text-muted)',
            letterSpacing: '0.06em',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--text-secondary)' }}>{body.englishName}</span>
          <span style={{ opacity: 0.4 }}>·</span>
          <span>{body.designation}</span>
        </div>
      </div>

      {/* Scrollable Telemetry & Description Body */}
      <div className="dossier-body cosmic-scroll">
        <p className="dossier-description">{body.description}</p>

        {/* Type-Specific Astronomical Telemetry Grid */}
        <section>
          <div className="section-label">
            <span>{telemetryHeader.cn}</span>
            <span className="section-label-en">{telemetryHeader.en}</span>
          </div>
          <div className="telemetry-grid">
            {metrics.map((item) => {
              const fullTooltip = item.unit
                ? `${item.label} (${item.labelEn}): ${item.value} ${item.unit}`
                : `${item.label} (${item.labelEn}): ${item.value}`;

              return (
                <div
                  key={`${item.labelEn}-${item.label}`}
                  className="glass-subcard telemetry-cell"
                  title={fullTooltip}
                >
                  <span className="telemetry-key" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {item.label}
                  </span>
                  <span className="telemetry-val tabular-nums">{item.value}</span>
                  {item.unit && (
                    <span
                      className="font-mono"
                      style={{
                        fontSize: 9.5,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        lineHeight: 1.2,
                      }}
                    >
                      {item.unit}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Type-Specific Composition / Structure / Energy-Matter Bars */}
        {telemetry.atmosphere && telemetry.atmosphere.length > 0 && (
          <section>
            <div className="section-label">
              <span>{compositionTitleCn}</span>
              <span className="section-label-en">{compositionTitleEn}</span>
            </div>

            <div
              className="glass-subcard"
              style={{ padding: '10px 11px', display: 'flex', flexDirection: 'column', gap: 9 }}
            >
              {/* Combined Spectrum Bar */}
              <div className="comp-bar-track" aria-hidden="true">
                {telemetry.atmosphere.map((entry) => (
                  <div
                    key={entry.gas}
                    style={{
                      width: `${Math.max(entry.percent, 2)}%`,
                      height: '100%',
                      background: entry.color || 'var(--accent-blue)',
                      borderRadius: 99,
                      boxShadow: `0 0 8px ${entry.color || 'rgba(96,165,250,0.5)'}`,
                    }}
                  />
                ))}
              </div>

              {/* Individual Component Rows */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {telemetry.atmosphere.map((entry) => (
                  <div key={entry.gas} className="comp-row">
                    <div className="comp-row-meta">
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          color: 'var(--text-secondary)',
                          fontSize: 11,
                        }}
                      >
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: entry.color || 'var(--accent-blue)',
                            flexShrink: 0,
                          }}
                        />
                        <span>{entry.gas}</span>
                      </span>
                      <span
                        className="font-mono tabular-nums"
                        style={{ fontSize: 10.5, color: 'var(--text-primary)' }}
                      >
                        {entry.percent.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Orbital / Cosmic Hierarchy Links */}
        {(parentBody || childBodies.length > 0) && (
          <section>
            <div className="section-label">
              <span>天体层级</span>
              <span className="section-label-en">HIERARCHY</span>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {parentBody && (
                <button
                  type="button"
                  className="chip-link"
                  onClick={() => onSelectBody(parentBody.id)}
                  title={`飞往母天体 ${parentBody.name}`}
                >
                  <Compass size={12} style={{ color: 'var(--text-muted)' }} />
                  <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>所属</span>
                  <span style={{ color: 'var(--text-primary)' }}>{parentBody.name}</span>
                  <ArrowUpRight size={11} style={{ color: 'var(--text-muted)' }} />
                </button>
              )}

              {childBodies.map((child) => (
                <button
                  key={child.id}
                  type="button"
                  className="chip-link"
                  onClick={() => onSelectBody(child.id)}
                  title={`飞往 ${child.name} (${child.englishName})`}
                >
                  <CelestialGlyph body={child} size={13} />
                  <span>{child.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Context-Appropriate 3 Quick Action Buttons */}
      <div className="dossier-footer">
        {quickActions.map((action) => (
          <button
            key={action.key}
            type="button"
            className={`dossier-action-btn ${action.primary ? 'is-primary' : ''}`}
            onClick={action.onClick}
            title={action.title}
          >
            {action.icon}
            <span>{action.label}</span>
          </button>
        ))}
      </div>
    </aside>
  );
};

export const RightInfoPanel = React.memo(RightInfoPanelBase);
