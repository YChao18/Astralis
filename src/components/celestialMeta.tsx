import React from 'react';
import type { BodyType, CelestialBody, ScaleLevel } from '../types/universe';

export const BODY_TYPE_LABEL_CN: Record<BodyType, string> = {
  universe: '宇宙',
  galaxy_group: '星系群',
  galaxy: '星系',
  blackhole: '黑洞',
  star: '恒星',
  planet: '行星',
  dwarf_planet: '矮行星',
  moon: '卫星',
  nebula: '星云',
  asteroid_belt: '小行星带',
  pulsar: '脉冲星',
};

export const BODY_TYPE_LABEL_EN: Record<BodyType, string> = {
  universe: 'COSMOS',
  galaxy_group: 'GROUP',
  galaxy: 'GALAXY',
  blackhole: 'SINGULARITY',
  star: 'STAR',
  planet: 'PLANET',
  dwarf_planet: 'DWARF',
  moon: 'MOON',
  nebula: 'NEBULA',
  asteroid_belt: 'BELT',
  pulsar: 'PULSAR',
};

export const SCALE_LABELS: { id: ScaleLevel; cn: string; en: string; keyHint: string }[] = [
  { id: 'universe', cn: '宇宙', en: 'UNIVERSE', keyHint: '1' },
  { id: 'galaxy', cn: '银河系', en: 'GALAXY', keyHint: '2' },
  { id: 'system', cn: '太阳系', en: 'SOLAR SYSTEM', keyHint: '3' },
  { id: 'planet', cn: '行星', en: 'PLANET', keyHint: '4' },
  { id: 'surface', cn: '地表', en: 'SURFACE', keyHint: '5' },
];

export function matchesBodyQuery(body: CelestialBody, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const cnType = BODY_TYPE_LABEL_CN[body.type].toLowerCase();
  const enType = BODY_TYPE_LABEL_EN[body.type].toLowerCase();
  return (
    body.name.toLowerCase().includes(q) ||
    body.englishName.toLowerCase().includes(q) ||
    body.designation.toLowerCase().includes(q) ||
    body.type.toLowerCase().includes(q) ||
    cnType.includes(q) ||
    enType.includes(q)
  );
}

interface CelestialGlyphProps {
  body: Pick<CelestialBody, 'type' | 'color' | 'secondaryColor' | 'hasRings'>;
  size?: number;
}

export const CelestialGlyph: React.FC<CelestialGlyphProps> = ({ body, size = 16 }) => {
  const color = body.color || '#60a5fa';
  const secondary = body.secondaryColor || '#f0f6ff';

  switch (body.type) {
    case 'universe':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r="8.2"
            stroke={color}
            strokeWidth="1"
            strokeOpacity="0.48"
            strokeDasharray="2.2 2"
          />
          <line x1="6.2" y1="7" x2="13.8" y2="8.2" stroke={color} strokeWidth="0.95" strokeOpacity="0.72" />
          <line x1="6.2" y1="7" x2="9.4" y2="14.2" stroke={secondary} strokeWidth="0.95" strokeOpacity="0.65" />
          <line x1="13.8" y1="8.2" x2="9.4" y2="14.2" stroke={color} strokeWidth="0.95" strokeOpacity="0.68" />
          <circle cx="6.2" cy="7" r="1.7" fill={secondary} />
          <circle cx="13.8" cy="8.2" r="1.9" fill={color} />
          <circle cx="9.4" cy="14.2" r="1.5" fill="#f0f6ff" />
        </svg>
      );

    case 'galaxy_group':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="7.8" stroke={color} strokeWidth="0.95" strokeOpacity="0.38" />
          <ellipse
            cx="7.4"
            cy="9.2"
            rx="2.6"
            ry="1.2"
            transform="rotate(-22 7.4 9.2)"
            fill={color}
          />
          <ellipse
            cx="13.2"
            cy="8"
            rx="2.2"
            ry="1.05"
            transform="rotate(18 13.2 8)"
            fill={secondary}
          />
          <circle cx="10.8" cy="13.4" r="1.35" fill="#f0f6ff" fillOpacity="0.88" />
        </svg>
      );

    case 'star':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" fill={color} fillOpacity="0.18" />
          <circle cx="10" cy="10" r="4.2" fill={color} />
          <circle cx="10" cy="10" r="2.1" fill={secondary} />
        </svg>
      );

    case 'blackhole':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <ellipse
            cx="10"
            cy="10"
            rx="8.2"
            ry="2.8"
            transform="rotate(-16 10 10)"
            stroke={color}
            strokeWidth="1.4"
            strokeOpacity="0.9"
          />
          <circle cx="10" cy="10" r="4.2" fill="#03050a" stroke={secondary} strokeWidth="1.1" />
        </svg>
      );

    case 'galaxy':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <ellipse
            cx="10"
            cy="10"
            rx="7.8"
            ry="3.6"
            transform="rotate(-24 10 10)"
            stroke={color}
            strokeWidth="1.2"
            strokeOpacity="0.8"
          />
          <ellipse
            cx="10"
            cy="10"
            rx="5.2"
            ry="2.2"
            transform="rotate(-24 10 10)"
            stroke={secondary}
            strokeWidth="1"
            strokeOpacity="0.65"
          />
          <circle cx="10" cy="10" r="2.2" fill={secondary} />
        </svg>
      );

    case 'nebula':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="8" cy="10" r="5" fill={color} fillOpacity="0.45" />
          <circle cx="12.2" cy="9.2" r="4.2" fill={secondary} fillOpacity="0.45" />
          <circle cx="10" cy="10" r="2" fill="#f0f6ff" fillOpacity="0.85" />
        </svg>
      );

    case 'pulsar':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <line x1="4" y1="16" x2="16" y2="4" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="10" cy="10" r="4.5" stroke={secondary} strokeWidth="1" strokeOpacity="0.65" />
          <circle cx="10" cy="10" r="2.3" fill={color} />
        </svg>
      );

    case 'asteroid_belt':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <ellipse
            cx="10"
            cy="10"
            rx="7.2"
            ry="4.2"
            stroke={color}
            strokeWidth="1.3"
            strokeDasharray="2 2.4"
          />
          <circle cx="10" cy="10" r="1.4" fill={color} fillOpacity="0.65" />
        </svg>
      );

    case 'dwarf_planet':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <ellipse
            cx="10"
            cy="10"
            rx="7.8"
            ry="3.1"
            transform="rotate(-28 10 10)"
            stroke={secondary}
            strokeWidth="1"
            strokeOpacity="0.58"
            strokeDasharray="2 2"
          />
          <circle cx="10" cy="10" r="3.8" fill={color} />
          <circle cx="8.8" cy="8.9" r="1.3" fill={secondary} fillOpacity="0.55" />
        </svg>
      );

    case 'moon':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="4.2" fill={color} fillOpacity="0.88" />
          <circle cx="11.6" cy="9.1" r="3.4" fill="#070c18" fillOpacity="0.48" />
        </svg>
      );

    case 'planet':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="4.8" fill={color} />
          <circle cx="8.5" cy="8.5" r="2" fill={secondary} fillOpacity="0.35" />
          {body.hasRings && (
            <ellipse
              cx="10"
              cy="10"
              rx="8.4"
              ry="2.6"
              transform="rotate(-18 10 10)"
              stroke={secondary}
              strokeWidth="1.2"
              strokeOpacity="0.85"
            />
          )}
        </svg>
      );
  }
};
