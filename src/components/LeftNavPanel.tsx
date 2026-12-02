import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Compass, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { CelestialBody } from '../types/universe';
import { BODY_TYPE_LABEL_CN, CelestialGlyph, matchesBodyQuery } from './celestialMeta';

export interface LeftNavPanelProps {
  bodies: CelestialBody[];
  selectedBodyId: string | null;
  hoveredBodyId: string | null;
  searchQuery: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectBody: (id: string) => void;
  onFocusBody: (id: string) => void;
}

interface TreeNode {
  body: CelestialBody;
  children: TreeNode[];
}

const LeftNavPanelBase: React.FC<LeftNavPanelProps> = ({
  bodies,
  selectedBodyId,
  hoveredBodyId,
  searchQuery,
  collapsed,
  onToggleCollapse,
  onSelectBody,
  onFocusBody,
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(['observable-universe', 'local-group', 'milky-way', 'sun', 'earth'])
  );

  // Build hierarchical tree preserving catalog order
  const { roots, parentLookup } = useMemo(() => {
    const map = new Map<string, TreeNode>();
    const pLookup = new Map<string, string | null>();
    for (const body of bodies) {
      map.set(body.id, { body, children: [] });
      pLookup.set(body.id, body.parentId);
    }

    const rootNodes: TreeNode[] = [];
    for (const body of bodies) {
      const node = map.get(body.id)!;
      if (body.parentId && map.has(body.parentId)) {
        map.get(body.parentId)!.children.push(node);
      } else {
        rootNodes.push(node);
      }
    }
    return { roots: rootNodes, parentLookup: pLookup };
  }, [bodies]);

  // Auto-expand ancestor chain whenever a nested body is selected
  useEffect(() => {
    if (!selectedBodyId) return;
    const ancestors: string[] = [];
    let current = parentLookup.get(selectedBodyId) ?? null;
    while (current) {
      ancestors.push(current);
      current = parentLookup.get(current) ?? null;
    }
    if (ancestors.length > 0) {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const id of ancestors) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [selectedBodyId, parentLookup]);

  const query = searchQuery.trim();

  // Filter tree while keeping parent chains of matched descendants
  const filteredRoots = useMemo(() => {
    if (!query) return roots;
    const filterNode = (node: TreeNode): TreeNode | null => {
      const matchedChildren = node.children
        .map(filterNode)
        .filter((n): n is TreeNode => n !== null);
      if (matchesBodyQuery(node.body, query) || matchedChildren.length > 0) {
        return { body: node.body, children: matchedChildren };
      }
      return null;
    };
    return roots.map(filterNode).filter((n): n is TreeNode => n !== null);
  }, [roots, query]);

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const { body, children } = node;
    const hasChildren = children.length > 0;
    const isExpanded = query ? true : expandedIds.has(body.id);
    const isSelected = selectedBodyId === body.id;
    const isHovered = hoveredBodyId === body.id;

    return (
      <div key={body.id}>
        <div
          role="treeitem"
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isExpanded : undefined}
          tabIndex={0}
          className={`tree-row ${isSelected ? 'is-selected' : ''} ${
            isHovered ? 'is-hovered' : ''
          }`}
          style={{ paddingLeft: `${6 + Math.min(depth, 5) * 10}px` }}
          onClick={() => onFocusBody(body.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onFocusBody(body.id);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onSelectBody(body.id);
          }}
          title={`${body.name} (${body.englishName}) — 点击飞跃聚焦`}
        >
          {hasChildren ? (
            <button
              type="button"
              className="tree-chevron-btn"
              onClick={(e) => toggleExpand(body.id, e)}
              aria-label={isExpanded ? '折叠子天体' : '展开子天体'}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span style={{ width: 18, flexShrink: 0 }} aria-hidden="true" />
          )}

          <span className="tree-dot-wrap">
            <CelestialGlyph body={body} size={depth === 0 ? 16 : 15} />
          </span>

          <span className="tree-text">
            <span className="tree-name-cn">{body.name}</span>
            <span className="tree-name-en">{body.englishName}</span>
          </span>

          <span className="tree-type-tag">{BODY_TYPE_LABEL_CN[body.type]}</span>
        </div>

        {hasChildren && isExpanded && (
          <div role="group">
            {children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {collapsed && (
        <button
          type="button"
          className="glass-pill left-nav-reopen-btn"
          onClick={onToggleCollapse}
          title="展开天体目录"
        >
          <PanelLeftOpen size={14} style={{ color: 'var(--accent-blue)' }} />
          <span>天体目录</span>
          <span
            className="font-mono"
            style={{ fontSize: 10, color: 'var(--text-muted)' }}
          >
            {bodies.length}
          </span>
        </button>
      )}

      <aside className="left-nav-wrapper" aria-label="天体星图目录">
        <div
          className={`glass-panel hud-corners left-nav-panel ${
            collapsed ? 'is-collapsed' : ''
          }`}
        >
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Compass size={14} style={{ color: 'var(--accent-blue)' }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span className="panel-title-cn">天体目录</span>
                <span className="panel-kicker">CELESTIAL CATALOG · {bodies.length}</span>
              </div>
            </div>

            <button
              type="button"
              className="panel-icon-btn"
              onClick={onToggleCollapse}
              title="收起天体目录"
              aria-label="收起天体目录"
            >
              <PanelLeftClose size={15} />
            </button>
          </div>

          <div className="tree-body cosmic-scroll" role="tree">
            {filteredRoots.length === 0 ? (
              <div
                style={{
                  padding: '20px 12px',
                  textAlign: 'center',
                  fontSize: 12,
                  color: 'var(--text-muted)',
                }}
              >
                无匹配天体
              </div>
            ) : (
              filteredRoots.map((root) => renderNode(root, 0))
            )}
          </div>
        </div>
      </aside>
    </>
  );
};

export const LeftNavPanel = React.memo(LeftNavPanelBase);
