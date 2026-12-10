#!/usr/bin/env node
/*
 * Bounded persistent Playwright host for one KGG visual interaction loop.
 *
 * The Python MCP boundary owns authorization, leases and evidence binding.
 * This helper owns one ephemeral page only until close.  It accepts a tiny
 * JSONL protocol (init, observe, act, close), never arbitrary JavaScript or
 * selectors, and keeps screenshots in memory.
 */

const readline = require("readline");
const crypto = require("crypto");
const { chromium } = require("playwright");
const { navigate } = require("./browser_navigation");

const MAX_TEXT = 200;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const SAFE_LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,199}$/;
const SAFE_RUN = /^[a-z0-9][a-z0-9-]{5,128}$/;
const ATTRIBUTE_RE = /^data-[a-z0-9-]{1,63}$/;
const NAMESPACE_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const DEFAULT_POLICY = {
  allowed_https_hosts: ["kayus24.github.io"],
  allowed_https_path_prefixes: ["/kgg", "/kgg-patient-preview"],
  state_attribute: "data-kgg-state",
  action_attribute: "data-kgg-action",
  input_attribute: "data-kgg-input",
  language_toggle_id: "kggLangSwitch",
  evidence_namespace: "kgg-ui-lab",
};

function normalizePolicy(value) {
  const policy = value && typeof value === "object" ? value : DEFAULT_POLICY;
  const hosts = Array.isArray(policy.allowed_https_hosts) ? policy.allowed_https_hosts : [];
  const prefixes = Array.isArray(policy.allowed_https_path_prefixes) ? policy.allowed_https_path_prefixes : [];
  const attributes = [policy.state_attribute, policy.action_attribute, policy.input_attribute];
  if (!hosts.every(host => typeof host === "string" && host.length > 0 && !host.includes("/")) ||
      !prefixes.every(prefix => typeof prefix === "string" && prefix.startsWith("/")) ||
      !attributes.every(attribute => typeof attribute === "string" && ATTRIBUTE_RE.test(attribute)) ||
      (policy.language_toggle_id !== null && (typeof policy.language_toggle_id !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(policy.language_toggle_id))) ||
      typeof policy.evidence_namespace !== "string" || !NAMESPACE_RE.test(policy.evidence_namespace)) {
    fail("browser_policy_invalid");
  }
  return {
    allowed_https_hosts: hosts,
    allowed_https_path_prefixes: prefixes,
    state_attribute: policy.state_attribute,
    action_attribute: policy.action_attribute,
    input_attribute: policy.input_attribute,
    language_toggle_id: policy.language_toggle_id,
    evidence_namespace: policy.evidence_namespace,
  };
}

function allowedPath(pathname, prefixes) {
  return prefixes.some(prefix => {
    const normalized = prefix.replace(/\/+$/, "") || "/";
    return pathname === normalized || pathname.startsWith(`${normalized}/`);
  });
}

function allowedPageUrl(value, policy = DEFAULT_POLICY) {
  let parsed;
  try { parsed = new URL(value); } catch { return false; }
  const localHttp = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  const https = parsed.protocol === "https:" && policy.allowed_https_hosts.includes(parsed.hostname) && allowedPath(parsed.pathname, policy.allowed_https_path_prefixes);
  return (localHttp || https) && !parsed.username && !parsed.password && !parsed.hash;
}

function fail(code, detail = "") {
  const error = new Error(detail ? `${code}: ${detail}` : code);
  error.code = code;
  throw error;
}

function safeText(value, label) {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_TEXT || !SAFE_LABEL.test(value)) {
    fail(`${label}_invalid`);
  }
  const lowered = value.toLowerCase();
  for (const token of ["token", "secret", "password", "api_key", "patient_data", "raw_qr", "base64"]) {
    if (lowered.includes(token)) fail("sensitive_field", label);
  }
  return value;
}

function safeUrl(value, policy) {
  let parsed;
  try { parsed = new URL(value); } catch { fail("app_url_invalid"); }
  const localHttp = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (!allowedPageUrl(value, policy) || (!localHttp && parsed.protocol !== "https:") || parsed.username || parsed.password || parsed.hash) fail("app_url_invalid");
  return parsed.toString();
}

function safeViewport(value) {
  if (!value || !Number.isInteger(value.width) || !Number.isInteger(value.height) ||
      value.width < 240 || value.width > 10000 || value.height < 240 || value.height > 10000 ||
      typeof value.device_scale_factor !== "number" || value.device_scale_factor < 0.5 || value.device_scale_factor > 4) {
    fail("viewport_invalid");
  }
  return { width: value.width, height: value.height, deviceScaleFactor: value.device_scale_factor };
}

function safeCoordinates(value) {
  if (value === undefined) return undefined;
  if (!value || !Number.isInteger(value.x) || !Number.isInteger(value.y) || value.x < 0 || value.y < 0) {
    fail("coordinates_invalid");
  }
  return { x: value.x, y: value.y };
}

function safeSwipePoint(value, label, viewport) {
  const point = safeCoordinates(value);
  if (!point) fail(`${label}_invalid`);
  if (point.x >= viewport.width || point.y >= viewport.height) fail("swipe_bounds_invalid");
  return point;
}

function safeStep(step, viewport) {
  if (!step || typeof step !== "object" || typeof step.operation !== "string") fail("step_invalid");
  if (!["click", "tap", "type", "scroll", "wait", "swipe", "back", "reload"].includes(step.operation)) fail("step_operation_invalid");
  const result = { operation: step.operation, label: safeText(step.label || step.operation, "step_label") };
  result.coordinates = safeCoordinates(step.coordinates);
  if (step.operation === "type") {
    if (typeof step.text !== "string" || step.text.length > MAX_TEXT) fail("type_text_invalid");
    result.text = step.text;
  }
  if (step.operation === "scroll") {
    const delta = step.delta_y === undefined ? 500 : step.delta_y;
    if (!Number.isInteger(delta) || delta < -10000 || delta > 10000) fail("scroll_delta_invalid");
    result.delta_y = delta;
  }
  if (step.operation === "wait") {
    const timeout = step.timeout_ms === undefined ? 1000 : step.timeout_ms;
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 5000) fail("wait_timeout_invalid");
    result.timeout_ms = timeout;
  }
  if (step.operation === "swipe") {
    result.start = safeSwipePoint(step.start, "swipe_start", viewport);
    result.end = safeSwipePoint(step.end, "swipe_end", viewport);
    if (result.start.x === result.end.x && result.start.y === result.end.y) fail("swipe_unchanged");
    const duration = step.duration_ms === undefined ? 300 : step.duration_ms;
    if (!Number.isInteger(duration) || duration < 50 || duration > 5000) fail("swipe_duration_invalid");
    result.duration_ms = duration;
  }
  return result;
}

function hashBytes(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function artifact(runId, sequence, buffer, policy) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_IMAGE_BYTES) fail("screenshot_too_large");
  return {
    id: `${policy.evidence_namespace}-visual-${runId.slice(-12)}-${String(sequence).padStart(2, "0")}`,
    kind: "screenshot",
    ref: `memory://${policy.evidence_namespace}/${runId}/visual-${sequence}.png`,
    sha256: hashBytes(buffer),
    content_type: "image/png",
    data_base64: buffer.toString("base64"),
  };
}

async function stateSnapshot(page, policy) {
  assertSafePage();
  const marker = await page.evaluate(config => {
    const node = document.querySelector(`[${config.state_attribute}]`);
    const explicit = node?.getAttribute(config.state_attribute) || document.body?.getAttribute(config.state_attribute);
    if (explicit) return { kind: "explicit", value: explicit };
    // Native KGG pages have no test markers. Report only fixed UI states,
    // never exercise names, form values or plan contents. Generic hosts keep
    // their own contract; hidden modal DOM must not attest an open modal.
    if (config.evidence_namespace === "kgg-ui-lab") {
      const visible = element => !!element && element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== "hidden";
      // Bounded semantic dimensions for explicit same-state transitions: counts
      // and fixed control labels only, never names, text or values.
      const therapistDimensions = () => {
        const labelOf = element => {
          for (const [label, selector] of Object.entries(config.native_controls || {})) {
            if (element.matches(selector)) return label;
          }
          const action = element.closest("#kggTherapyCockpitRoot") && element.getAttribute("data-tc-action");
          return action && /^[a-z][a-z-]{0,40}$/.test(action) ? "cockpit-" + action : null;
        };
        const rows = [...document.querySelectorAll("#planList > .planCard")].filter(visible).length;
        const expanded = [...document.querySelectorAll('[aria-expanded="true"]')]
          .map(labelOf).filter(Boolean).sort().slice(0, 12);
        const active = document.activeElement && document.activeElement !== document.body ? labelOf(document.activeElement) : null;
        return { plan_items: Math.min(rows, 99), expanded: [...new Set(expanded)], focus: active || null };
      };
      if (document.querySelector("#plan #list") && document.querySelector("#pad .padBox")) {
        const nativeState = visible(document.querySelector("#pad:not(.hide) .padBox")) ? "patient-numpad" :
          visible(document.querySelector("#plan #list .ex.kggOpen")) ? "patient-card-open" :
          visible(document.querySelector("#plan #list")) ? "patient-plan" : null;
        if (nativeState) {
          const toggle = config.language_toggle_id && document.getElementById(config.language_toggle_id);
          let language;
          if (toggle) {
            try { language = localStorage.getItem("kggPatientLang") === "en" ? "lang-en" : "lang-de"; } catch {}
          }
          return { value: nativeState, language };
        }
      }
      if (document.querySelector("#planList") && document.querySelector("#editorModal .editorSheet")) {
        const therapistState = value => ({ value, dimensions: therapistDimensions() });
        if (visible(document.querySelector("#editorModal.open .editorSheet"))) return therapistState("therapist-editor");
        // Precedence follows stacking: an open dialog covers menu and cockpit,
        // an open side menu covers the cockpit. Only fixed app-owned semantics
        // (aria-modal/role=dialog, aria-hidden/aria-expanded, app body flags)
        // are read, never text or values.
        const inViewport = element => {
          if (!visible(element)) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
        };
        const dialogs = [...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]')]
          .filter(element => element.getAttribute("aria-hidden") !== "true" && !element.closest("#editorModal") && inViewport(element));
        if (dialogs.length) return therapistState("therapist-dialog");
        const sideMenu = document.getElementById("tabletSideMenu");
        const phoneMenuButton = document.getElementById("kggPhoneAdminMenuBtn");
        if ((sideMenu && sideMenu.getAttribute("aria-hidden") === "false" && inViewport(sideMenu)) ||
            (phoneMenuButton && phoneMenuButton.getAttribute("aria-expanded") === "true" && inViewport(document.getElementById("kggPhoneAdminMenuPanel")))) {
          return therapistState("therapist-menu");
        }
        if (document.body.classList.contains("kggTherapyCockpitOpen") && inViewport(document.getElementById("kggTherapyCockpitRoot"))) {
          return therapistState("therapist-cockpit");
        }
        if (visible(document.querySelector("#planList")) || visible(document.querySelector("#bankContent"))) return therapistState("therapist-plan");
      }
    }
    // Some supported synthetic patient previews expose a bounded language
    // toggle but no data-kgg-state marker. Expose only that non-sensitive
    // state, never page text, values, or storage contents.
    const languageToggle = (config.language_toggle_id && document.getElementById(config.language_toggle_id)) || document.querySelector(`[${config.action_attribute}="language-toggle"]`);
    if (languageToggle) {
      let language = "de";
      try { language = localStorage.getItem("kggPatientLang") === "en" ? "en" : "de"; } catch {}
      return { kind: "bounded-language", value: `lang-${language}` };
    }
    return { kind: "unknown", value: "unknown" };
  }, { ...policy, native_controls: NATIVE_THERAPIST_CONTROLS });
  const state = safeText(String(marker.value), "state");
  const dimensions = safeDimensions(marker.dimensions);
  return { state, ...(dimensions ? { dimensions } : {}), ...(marker.language === "lang-de" || marker.language === "lang-en" ? { language: marker.language } : {}) };
}

function safeDimensions(value) {
  if (!value || typeof value !== "object") return null;
  const label = item => typeof item === "string" && /^[a-z][a-z0-9._-]{0,63}$/.test(item);
  if (!Number.isInteger(value.plan_items) || value.plan_items < 0 || value.plan_items > 99 ||
      !Array.isArray(value.expanded) || value.expanded.length > 12 || !value.expanded.every(label) ||
      !(value.focus === null || label(value.focus))) fail("state_dimensions_invalid");
  return { plan_items: value.plan_items, expanded: [...value.expanded], focus: value.focus };
}

async function stateValue(page, policy) {
  return (await stateSnapshot(page, policy)).state;
}

// Native KGG therapist pages carry no data-kgg-action markers. A bounded table
// maps fixed, app-owned element IDs to stable action labels so menu and cockpit
// controls are discoverable and clickable by label. Never DOM text or values.
const NATIVE_THERAPIST_CONTROLS = Object.freeze({
  "menu-toggle": "#tabletMenuBtn",
  "menu-close": "#tabletMenuClose",
  "phone-admin-menu": "#kggPhoneAdminMenuBtn",
  "cockpit-entry": "#kggTherapyCockpitButton",
  "cockpit-close": '#kggTherapyCockpitRoot [data-tc-action="normal"]',
});

// Cockpit buttons already carry app-owned data-tc-action IDs; expose them as
// "cockpit-<action>" instead of listing each one here.
const COCKPIT_ACTION_RE = /^cockpit-([a-z][a-z-]{0,40})$/;

function nativeControlSelector(label, policy) {
  if (policy.evidence_namespace !== "kgg-ui-lab") return null;
  if (Object.prototype.hasOwnProperty.call(NATIVE_THERAPIST_CONTROLS, label)) return NATIVE_THERAPIST_CONTROLS[label];
  const cockpit = COCKPIT_ACTION_RE.exec(label);
  return cockpit && cockpit[1] !== "normal" ? '#kggTherapyCockpitRoot [data-tc-action="' + cockpit[1] + '"]' : null;
}

// Expose only stable app-owned action IDs, never DOM text or patient values.
async function discoverControls(page, policy) {
  assertSafePage();
  return page.evaluate(([config, nativeControls]) => {
    const candidates = [...document.querySelectorAll("[" + config.action_attribute + "]")];
    const language = config.language_toggle_id ? document.getElementById(config.language_toggle_id) : null;
    if (language && !candidates.includes(language)) candidates.push(language);
    const nativeLabels = new Map();
    const therapist = config.evidence_namespace === "kgg-ui-lab" &&
      document.querySelector("#planList") && document.querySelector("#editorModal .editorSheet");
    if (therapist) {
      for (const [label, selector] of Object.entries(nativeControls)) {
        for (const element of document.querySelectorAll(selector)) {
          if (element.hasAttribute(config.action_attribute)) continue;
          nativeLabels.set(element, label);
          if (!candidates.includes(element)) candidates.push(element);
        }
      }
      for (const element of document.querySelectorAll("#kggTherapyCockpitRoot [data-tc-action]")) {
        const action = element.getAttribute("data-tc-action");
        if (nativeLabels.has(element) || action === "normal" || !/^[a-z][a-z-]{0,40}$/.test(action || "")) continue;
        nativeLabels.set(element, "cockpit-" + action);
        if (!candidates.includes(element)) candidates.push(element);
      }
    }
    // Never declare a label unique when later DOM candidates were not checked.
    if (candidates.length > 80) return [];
    const counts = new Map();
    for (const element of candidates) {
      if (!element.matches('button,input[type="button"],input[type="submit"],[role="button"]')) continue;
      const label = element === language ? "language-toggle" : (nativeLabels.get(element) || element.getAttribute(config.action_attribute));
      if (!/^[a-z][a-z0-9._-]{0,63}$/.test(label || "")) continue;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const visible = rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
        rect.left < innerWidth && rect.top < innerHeight && style.visibility === "visible" &&
        style.display !== "none" && Number(style.opacity) > 0 &&
        !element.closest('[hidden],[inert],[aria-hidden="true"]');
      const enabled = !element.matches(":disabled") && element.getAttribute("aria-disabled") !== "true";
      const item = counts.get(label) || { count: 0, actionable: false };
      item.count++;
      item.actionable = visible && enabled;
      counts.set(label, item);
    }
    return [...counts.entries()]
      .filter(([, item]) => item.count === 1 && item.actionable)
      .map(([label]) => ({ role: "button", label }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .slice(0, 24);
  }, [policy, NATIVE_THERAPIST_CONTROLS]);
}

async function locateAction(page, label, policy) {
  // A matching ID and action marker may refer to the same DOM node; CSS union
  // deduplicates it. A second match must never be silently chosen via .first().
  const marker = "[" + policy.action_attribute + '="' + label + '"]';
  const toggle = label === "language-toggle" && policy.language_toggle_id ?
    ',[id="' + policy.language_toggle_id + '"]' : "";
  const native = nativeControlSelector(label, policy);
  let target = page.locator(marker + toggle + (native ? "," + native : ""));
  if (!(await target.count())) target = page.getByRole("button", { name: label, exact: true });
  const count = await target.count();
  if (!count) fail("action_target_not_found");
  if (count !== 1) fail("action_target_ambiguous");
  if (!(await target.isVisible()) || await target.evaluate(element => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 ||
      rect.left >= innerWidth || rect.top >= innerHeight || Number(style.opacity) <= 0 ||
      !!element.closest('[hidden],[inert],[aria-hidden="true"]');
  })) fail("action_target_not_visible");
  if (!(await target.isEnabled()) || await target.evaluate(element =>
    element.matches(":disabled") || element.getAttribute("aria-disabled") === "true"
  )) fail("action_target_disabled");
  return target;
}

async function measureScrollTarget(page) {
  assertSafePage();
  return page.evaluate(() => {
    const isolated = document.querySelector("html.kggD5Root main");
    const target = isolated || document.scrollingElement || document.documentElement;
    const rect = target
      ? target.getBoundingClientRect()
      : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const visibleWidth = Math.max(1, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(1, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
    const cx = Math.max(0, Math.min(innerWidth - 1, Math.round(Math.max(rect.left, 0) + visibleWidth / 2)));
    const cy = Math.max(0, Math.min(innerHeight - 1, Math.round(Math.max(rect.top, 0) + visibleHeight / 2)));
    const y = target ? Math.max(0, Math.round(target.scrollTop || 0)) : Math.max(0, Math.round(window.scrollY || 0));
    return { y, cx, cy };
  });
}

async function performAction(page, step, policy) {
  const before = await stateSnapshot(page, policy);
  let navigationCompleted = false;
  let scrollDelta = null;
  if (step.operation === "click" || step.operation === "tap") {
    if (step.coordinates) {
      await page.mouse.click(step.coordinates.x, step.coordinates.y, { timeout: 5000 });
    } else {
      await (await locateAction(page, step.label, policy)).click({ timeout: 5000 });
    }
  } else if (step.operation === "type") {
    const input = page.locator(`[${policy.input_attribute}="${step.label.replace(/"/g, "")}"]`).first();
    if (!(await input.count())) fail("input_target_not_found");
    await input.fill(step.text);
  } else if (step.operation === "scroll") {
    const beforeScroll = await measureScrollTarget(page);
    await page.mouse.move(beforeScroll.cx, beforeScroll.cy);
    await page.mouse.wheel(0, step.delta_y);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const afterScroll = await measureScrollTarget(page);
    scrollDelta = { scroll_y_before: beforeScroll.y, scroll_y_after: afterScroll.y };
  } else if (step.operation === "wait") {
    await page.waitForTimeout(step.timeout_ms);
  } else if (step.operation === "swipe") {
    const moveSteps = Math.max(2, Math.ceil(step.duration_ms / 16));
    const delay = Math.max(1, Math.floor(step.duration_ms / moveSteps));
    await page.mouse.move(step.start.x, step.start.y);
    await page.mouse.down();
    try {
      for (let index = 1; index <= moveSteps; index += 1) {
        const progress = index / moveSteps;
        const x = Math.round(step.start.x + (step.end.x - step.start.x) * progress);
        const y = Math.round(step.start.y + (step.end.y - step.start.y) * progress);
        await page.mouse.move(x, y);
        if (index < moveSteps) await page.waitForTimeout(delay);
      }
    } finally {
      await page.mouse.up().catch(() => {});
    }
  } else if (step.operation === "reload" || step.operation === "back") {
    navigationCompleted = await navigate(page, step.operation, url => allowedPageUrl(url, policy), fail);
  } else {
    fail("step_operation_invalid");
  }
  const after = await stateSnapshot(page, policy);
  const result = { expected: step.label, actual: navigationCompleted ? `${step.operation} completed` : "action completed", status: "pass", before_state: before.state, after_state: after.state };
  if (before.language) result.before_language = before.language;
  if (after.language) result.after_language = after.language;
  if (navigationCompleted) result.navigation_completed = true;
  if (scrollDelta) {
    result.scroll_y_before = scrollDelta.scroll_y_before;
    result.scroll_y_after = scrollDelta.scroll_y_after;
  }
  return result;
}

async function screenshot(page, runId, sequence, policy) {
  assertSafePage();
  const image = await page.screenshot({ type: "png", animations: "disabled" });
  return { artifact: artifact(runId, sequence, image, policy), ...(await stateSnapshot(page, policy)) };
}

const session = { browser: null, context: null, page: null, runId: null, screenshotNumber: 0, originViolation: false, policy: DEFAULT_POLICY, viewport: null };

async function dismissBootAdminSecretsModal(page, policy) {
  if (policy.evidence_namespace !== "kgg-ui-lab") return;
  const hasModal = await page.evaluate(() =>
    Boolean(
      document.querySelector("#planList")
      && document.querySelector("#editorModal .editorSheet")
      && document.getElementById("adminSecretsModal")
    )
  );
  if (!hasModal) return;
  // Native therapist admin.html auto-opens #adminSecretsModal ~700ms after boot
  // in a fresh key-free context. Dismiss it via its real close button during init
  // so it never pops up mid-session during agent think time and steals clicks.
  try {
    await page.waitForSelector("#adminSecretsModal.open", { timeout: 1200 });
    const closeBtn = page.locator("#closeAdminSecrets");
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click({ timeout: 1000 });
    } else {
      await page.evaluate(() => {
        const modal = document.getElementById("adminSecretsModal");
        if (modal) modal.classList.remove("open");
      });
    }
  } catch {}
}

function assertSafePage() {
  if (!session.page || session.originViolation || !allowedPageUrl(session.page.url(), session.policy)) fail("origin_escape");
}

async function handle(request) {
  if (!request || typeof request.command !== "string") fail("host_request_invalid");
  if (request.command === "init") {
    if (session.page) fail("visual_session_exists");
    if (!SAFE_RUN.test(String(request.run_id || ""))) fail("host_request_invalid");
    const policy = normalizePolicy(request.policy);
    const url = safeUrl(request.url, policy);
    const viewport = safeViewport(request.viewport);
    session.browser = await chromium.launch({ headless: true });
    session.context = await session.browser.newContext({ viewport, deviceScaleFactor: viewport.deviceScaleFactor });
    session.page = await session.context.newPage();
    session.originViolation = false;
    session.policy = policy;
    session.viewport = viewport;
    await session.page.route("**/*", route => {
      const request = route.request();
      if (request.isNavigationRequest() && request.frame() === session.page.mainFrame() && !allowedPageUrl(request.url(), policy)) {
        session.originViolation = true;
        return route.abort();
      }
      return route.continue();
    });
    session.page.on("framenavigated", frame => {
      if (frame === session.page.mainFrame() && !allowedPageUrl(frame.url(), session.policy)) session.originViolation = true;
    });
    session.runId = String(request.run_id);
    session.screenshotNumber = 0;
    await session.page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 });
    assertSafePage();
    await dismissBootAdminSecretsModal(session.page, session.policy);
    assertSafePage();
    return { status: "PASS", error_class: "", state: await stateValue(session.page, session.policy) };
  }
  if (!session.page) fail("visual_session_not_initialized");
  if (request.command === "observe") {
    assertSafePage();
    session.screenshotNumber += 1;
    const observed = await screenshot(session.page, session.runId, session.screenshotNumber, session.policy);
    const controls = await discoverControls(session.page, session.policy);
    return { status: "PASS", error_class: "", state: observed.state, artifacts: [observed.artifact], controls,
      ...(observed.dimensions ? { dimensions: observed.dimensions } : {}),
      ...(observed.language ? { language: observed.language } : {}) };
  }
  if (request.command === "act") {
    assertSafePage();
    const step = safeStep(request.step, session.viewport);
    return { status: "PASS", error_class: "", action: await performAction(session.page, step, session.policy) };
  }
  if (request.command === "close") {
    await session.context?.close().catch(() => {});
    await session.browser?.close().catch(() => {});
    session.browser = null;
    session.context = null;
    session.page = null;
    session.viewport = null;
    session.policy = DEFAULT_POLICY;
    return { status: "PASS", error_class: "", state: "closed" };
  }
  fail("host_command_invalid");
}

async function closeSession() {
  await session.context?.close().catch(() => {});
  await session.browser?.close().catch(() => {});
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        process.stdout.write(JSON.stringify(await handle(JSON.parse(line))) + "\n");
      } catch (error) {
        process.stdout.write(JSON.stringify({ status: "FAIL", error_class: error.code || "REAL_BROWSER_HOST_FAILED", state: "unknown", artifacts: [] }) + "\n");
      }
    }
  } finally {
    await closeSession();
  }
}

main();
