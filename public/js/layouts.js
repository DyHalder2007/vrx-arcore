// Multi-Window Workspace Layouts (Study, Coding, Movie) with localStorage persistence.
// Captures each open window's position relative to your current heading and restores them
// pinned in fixed room space (ctx.scene) wherever you are facing.
import * as THREE from 'three';
import { pinPanelInWorld } from './ui.js';

export const LAYOUT_PRESETS = ['Study', 'Coding', 'Movie'];
const STORAGE_KEY = 'neoview.layouts.v1';
const LAST_KEY = '_last';
const TRACKED_APPS = ['desktop', 'cinema', 'widgets', 'music', 'planets', 'display', 'environments', 'youtube', 'jarvis'];

const DEFAULT_LAYOUTS = {
  Study: {
    focusDim: false,
    panels: [
      { id: 'desktop', relYaw: 0, y: 0.06, dist: 1.55, scale: 1 },
      { id: 'widgets' },
    ],
  },
  Coding: {
    focusDim: false,
    panels: [
      { id: 'desktop', relYaw: 0, y: 0.06, dist: 1.42, scale: 1 },
      { id: 'music', relYaw: -0.68, y: -0.06, dist: 1.45, scale: 1 },
      { id: 'widgets' },
    ],
  },
  Movie: {
    focusDim: true,
    panels: [
      { id: 'cinema', relYaw: 0, y: 0.06, dist: 2.05, scale: 1 },
    ],
  },
};

function readStore() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch (_) {
    return {};
  }
}

function writeStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (_) { /* ignore quota */ }
}

const _camPos = new THREE.Vector3();
const _objPos = new THREE.Vector3();
const _fwd = new THREE.Vector3();

function headYaw(ctx) {
  ctx.camera.getWorldDirection(_fwd);
  if (Math.hypot(_fwd.x, _fwd.z) < 0.1) return 0;
  return Math.atan2(_fwd.x, _fwd.z);
}

function captureGroup(ctx, baseYaw, group) {
  ctx.camera.getWorldPosition(_camPos);
  group.getWorldPosition(_objPos);
  const dx = _objPos.x - _camPos.x;
  const dz = _objPos.z - _camPos.z;
  const dist = Math.max(0.55, Math.hypot(dx, _objPos.y - _camPos.y, dz));
  const yaw = Math.atan2(dx, dz);
  const relYaw = Math.atan2(Math.sin(yaw - baseYaw), Math.cos(yaw - baseYaw));
  return {
    relYaw: +relYaw.toFixed(4),
    y: +(_objPos.y - _camPos.y).toFixed(3),
    dist: +dist.toFixed(3),
    scale: +(group.scale.x || 1).toFixed(3),
  };
}

function applyGroupPose(ctx, baseYaw, group, pose) {
  if (!group || !pose) return;
  ctx.camera.getWorldPosition(_camPos);
  const a = baseYaw + (pose.relYaw || 0);
  const dist = pose.dist || 1.5;
  const y = pose.y || 0;
  const horiz = Math.sqrt(Math.max(0.04, dist * dist - y * y));
  pinPanelInWorld(ctx, group);
  group.position.set(
    _camPos.x + Math.sin(a) * horiz,
    _camPos.y + y,
    _camPos.z + Math.cos(a) * horiz,
  );
  group.rotation.set(0, Math.atan2(_camPos.x - group.position.x, _camPos.z - group.position.z), 0);
  if (pose.scale) group.scale.setScalar(pose.scale);
}

export function hasSavedLayout(name) {
  const store = readStore();
  return !!store[name];
}

export function saveLayout(ctx, name) {
  const baseYaw = headYaw(ctx);
  const panels = [];
  for (const id of TRACKED_APPS) {
    const app = ctx.apps && ctx.apps[id];
    if (!app || !app.isOpen) continue;
    if (id === 'widgets' && Array.isArray(app.groups)) {
      panels.push({
        id: 'widgets',
        items: app.groups.map((g) => (g.visible ? captureGroup(ctx, baseYaw, g) : null)),
      });
    } else if (app.group) {
      panels.push({ id, ...captureGroup(ctx, baseYaw, app.group) });
    } else {
      panels.push({ id });
    }
  }
  if (!panels.length) {
    ctx.toast('Open at least one panel before saving a layout', 2000);
    return false;
  }
  const store = readStore();
  store[name] = { focusDim: !!(ctx.focusDimOn && ctx.focusDimOn()), panels };
  writeStore(store);
  ctx.toast(`💾 Saved "${name}" (${panels.length} panel${panels.length > 1 ? 's' : ''})`, 2000);
  return true;
}

export function loadLayout(ctx, name) {
  const store = readStore();
  const preset = store[name] || DEFAULT_LAYOUTS[name];
  if (!preset) return false;

  // Close current panels cleanly before restoring preset
  for (const [id, app] of Object.entries(ctx.apps || {})) {
    if (id !== 'jarvis' && app && app.isOpen) {
      try { app.close(); } catch (_) { /* keep going */ }
    }
  }
  if (ctx.home && ctx.home.isOpen) ctx.home.close();

  const baseYaw = headYaw(ctx);
  if (ctx.setFocusDim && typeof preset.focusDim === 'boolean' && ctx.focusDimOn() !== preset.focusDim) {
    ctx.setFocusDim(preset.focusDim);
  }

  for (const p of preset.panels || []) {
    ctx.launch(p.id);
    const app = ctx.apps && ctx.apps[p.id];
    if (!app) continue;
    if (p.id === 'widgets' && Array.isArray(p.items) && Array.isArray(app.groups)) {
      p.items.forEach((pose, idx) => {
        if (pose && app.groups[idx]) applyGroupPose(ctx, baseYaw, app.groups[idx], pose);
      });
    } else if (app.group && p.dist) {
      applyGroupPose(ctx, baseYaw, app.group, p);
    }
  }
  if (name !== LAST_KEY) ctx.toast(`✨ Loaded "${name}" layout`, 1800);
  return true;
}

export function saveLastWorkspace(ctx) {
  const baseYaw = headYaw(ctx);
  const panels = [];
  for (const id of TRACKED_APPS) {
    const app = ctx.apps && ctx.apps[id];
    if (!app || !app.isOpen) continue;
    if (id === 'widgets' && Array.isArray(app.groups)) {
      panels.push({ id: 'widgets', items: app.groups.map((g) => (g.visible ? captureGroup(ctx, baseYaw, g) : null)) });
    } else if (app.group) {
      panels.push({ id, ...captureGroup(ctx, baseYaw, app.group) });
    } else {
      panels.push({ id });
    }
  }
  if (!panels.length) return false;
  const store = readStore();
  store[LAST_KEY] = { focusDim: !!(ctx.focusDimOn && ctx.focusDimOn()), panels };
  writeStore(store);
  return true;
}

export function restoreLastWorkspace(ctx) {
  const store = readStore();
  if (!store[LAST_KEY] || !store[LAST_KEY].panels || !store[LAST_KEY].panels.length) return false;
  const ok = loadLayout(ctx, LAST_KEY);
  if (ok) ctx.toast(`✨ Restored ${store[LAST_KEY].panels.length} workspace panel${store[LAST_KEY].panels.length > 1 ? 's' : ''}`, 2200);
  return ok;
}
