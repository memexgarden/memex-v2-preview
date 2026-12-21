"""Deterministic UI-route replay through the OpenHands browser runtime.

Healthy routes never invoke an LLM.  The same executor is also registered as an
OpenHands tool so an agent can deliberately use it while discovering or repairing
a route.  Browser ownership, Chromium launch, and CDP access remain inside
OpenHands' ``BrowserToolExecutor``.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from urllib.parse import urlsplit
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, ClassVar, Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

os.environ.setdefault("OPENHANDS_SUPPRESS_BANNER", "1")


def _comparable_content_url(url: str) -> str:
    parsed = urlsplit(url)
    if parsed.hostname not in {"youtube.com", "www.youtube.com"}:
        return url.rstrip("/")
    query = urlencode(
        [
            (key, value)
            for key, value in parse_qsl(parsed.query, keep_blank_values=True)
            if not (key == "cbrd" and value == "1")
        ]
    )
    return urlunsplit(
        (parsed.scheme, parsed.netloc, parsed.path.rstrip("/"), query, parsed.fragment)
    )

from openhands.sdk import (
    Action,
    ImageContent,
    Observation,
    TextContent,
    ToolDefinition,
)
from openhands.sdk.tool import ToolAnnotations, ToolExecutor, register_tool
from openhands.tools.browser_use.definition import BrowserToolSet
from openhands.tools.browser_use.impl import BrowserToolExecutor
from browser_use.browser.watchdogs.local_browser_watchdog import LocalBrowserWatchdog
from pydantic import BaseModel, ConfigDict, Field, model_validator


ROUTE_SCHEMA_VERSION = "ui-e2e.openhands-route/v1"
RESULT_SCHEMA_VERSION = "ui-e2e.openhands-route-result/v1"
PLACEHOLDER_PATTERN = re.compile(r"\$\{([A-Za-z][A-Za-z0-9_]*)\}")
INSTALLED_EXTENSION_IDS: set[str] = set()
BOOT_DIAGNOSTIC_SESSION_IDS: set[str] = set()
PROVIDER_EXECUTION_CAPTURES: dict[int, dict[str, Any]] = {}
BROWSER_STARTUP_TIMEOUT_SECONDS = 95
VIDEO_FINALIZATION_TIMEOUT_SECONDS = 30
VIDEO_DEMO_QUALITY_FINALIZATION_TIMEOUT_SECONDS = 120
VIDEO_QUICK_WIDTH = 1280
VIDEO_QUICK_HEIGHT = 720
VIDEO_QUICK_FRAMES_PER_SECOND = 10
VIDEO_DEMO_MODE_FRAMES_PER_SECOND = 30
VIDEO_DEMO_QUALITY_WIDTH = 1920
VIDEO_DEMO_QUALITY_HEIGHT = 1080
VIDEO_DEMO_QUALITY_FRAMES_PER_SECOND = 60
VIDEO_QUICK_JPEG_QUALITY = 75
VIDEO_DEMO_JPEG_QUALITY = 90
VIDEO_QUICK_CRF = 23
VIDEO_DEMO_CRF = 18
ACTION_SETTLE_MS_DEFAULT = 100
VIDEO_DEMO_ACTION_PAUSE_MS_DEFAULT = 800
VISIBLE_BROWSER_ACTION_TYPES = {
    "navigate",
    "reset_browser_state",
    "install_extension",
    "hover",
    "click",
    "click_text",
    "ensure_visible_by_clicking",
    "click_if_visible",
    "click_text_if_visible",
    "ensure_pressed",
    "fill",
    "upload_file",
    "press",
    "press_chord",
    "reload",
}


def _browser_video_enabled_by_default() -> bool:
    return os.environ.get("UI_E2E_RECORD_BROWSER_VIDEO", "true").lower() not in {
        "0",
        "false",
        "no",
    }


def _browser_video_demo_enabled_by_default() -> bool:
    return os.environ.get("UI_E2E_VIDEO_DEMO_MODE", "false").lower() in {
        "1",
        "true",
        "yes",
    }


def _parse_video_quality(raw_value: str) -> Literal["quick", "demo"]:
    normalized = raw_value.strip().lower()
    if normalized == "quick":
        return "quick"
    if normalized == "demo":
        return "demo"
    raise ValueError("UI_E2E_VIDEO_QUALITY must be either quick or demo")


def _browser_video_quality_by_default() -> Literal["quick", "demo"]:
    return _parse_video_quality(os.environ.get("UI_E2E_VIDEO_QUALITY", "quick"))


def _parse_video_demo_action_pause_ms(raw_value: str) -> int:
    try:
        pause_ms = int(raw_value)
    except ValueError as error:
        raise ValueError(
            "UI_E2E_VIDEO_DEMO_ACTION_PAUSE_MS must be an integer"
        ) from error
    if not 0 <= pause_ms <= 10_000:
        raise ValueError(
            "UI_E2E_VIDEO_DEMO_ACTION_PAUSE_MS must be between 0 and 10000"
        )
    return pause_ms


def _browser_video_demo_action_pause_ms_by_default() -> int:
    return _parse_video_demo_action_pause_ms(
        os.environ.get(
            "UI_E2E_VIDEO_DEMO_ACTION_PAUSE_MS",
            str(VIDEO_DEMO_ACTION_PAUSE_MS_DEFAULT),
        )
    )


class TransientModuleLoadFailure(Exception):
    """The app shell loaded but a hashed JavaScript module did not."""


class RouteStep(BaseModel):
    """One bounded deterministic browser operation."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    type: Literal[
        "navigate",
        "reset_browser_state",
        "install_extension",
        "wait_for",
        "wait_for_any",
        "wait_for_absent",
        "hover",
        "click",
        "click_text",
        "ensure_visible_by_clicking",
        "click_if_visible",
        "click_text_if_visible",
        "ensure_pressed",
        "fill",
        "upload_file",
        "press",
        "press_chord",
        "start_network_observer",
        "start_provider_execution_observer",
        "capture_provider_execution",
        "wait_for_request",
        "reload",
        "wait_for_extension_content_entity",
        "wait_for_extension_tag_persistence",
        "wait_for_text",
        "assert_text_absent",
        "assert_url_excludes",
        "assert_no_page_errors",
        "wait_for_target_url",
        "wait_for_target_url_any",
        "wait_for_target_transition",
        "wait_for_url",
        "checkpoint",
    ]
    selector: str | None = None
    value: str | None = None
    url: str | None = None
    url_contains: str | None = None
    body_contains: str | None = None
    response_body_contains: str | None = None
    text_container_selector: str | None = None
    expected_status: int | None = None
    require_saved_state: bool = False
    when_input: str | None = None
    when_value: str | None = None
    timeout_ms: int = Field(default=5_000, ge=100, le=180_000)
    screenshot: Literal["never", "always", "on_failure"] = "on_failure"

    @model_validator(mode="after")
    def validate_operation_fields(self) -> "RouteStep":
        required: dict[str, tuple[str, ...]] = {
            "navigate": ("url",),
            "reset_browser_state": ("url",),
            "install_extension": ("value", "url_contains"),
            "wait_for": ("selector",),
            "wait_for_any": ("selector",),
            "wait_for_absent": ("selector",),
            "hover": ("selector",),
            "click": ("selector",),
            "click_text": ("selector", "value"),
            "ensure_visible_by_clicking": ("selector", "value"),
            "click_if_visible": ("selector",),
            "click_text_if_visible": ("value",),
            "ensure_pressed": ("selector",),
            "fill": ("selector", "value"),
            "upload_file": ("selector", "value"),
            "press": ("selector", "value"),
            "press_chord": ("value",),
            "start_network_observer": ("url_contains",),
            "wait_for_request": ("url_contains",),
            "wait_for_extension_content_entity": (),
            "wait_for_extension_tag_persistence": ("value",),
            "wait_for_text": ("value",),
            "assert_text_absent": ("value",),
            "assert_url_excludes": ("value",),
            "wait_for_target_url": ("url_contains",),
            "wait_for_target_url_any": ("value",),
            "wait_for_target_transition": ("url_contains",),
            "wait_for_url": ("url_contains",),
        }
        for field_name in required.get(self.type, ()):
            if getattr(self, field_name) is None:
                raise ValueError(f"{self.type} step requires {field_name}")
        if (
            self.type == "wait_for_extension_content_entity"
            and self.value is None
            and self.url is None
        ):
            raise ValueError(
                "wait_for_extension_content_entity requires value or url"
            )
        if (self.when_input is None) != (self.when_value is None):
            raise ValueError("Conditional route steps require when_input and when_value")
        return self


class PersistentMutation(BaseModel):
    """A persistent UI action paired with its required proof."""

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(alias="actionId", min_length=1)
    visual_assertion_step_id: str = Field(
        alias="visualAssertionStepId", min_length=1
    )
    storage_verification: Literal[
        "agent_chat",
        "auth_user",
        "browser_session",
        "content_entity",
        "content_tag",
        "screenshot_note",
    ] = Field(alias="storageVerification")


class BrowserRoute(BaseModel):
    """Versioned route that can be replayed without model reasoning."""

    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[ROUTE_SCHEMA_VERSION] = Field(alias="schemaVersion")
    id: str = Field(min_length=1)
    revision: int = Field(ge=1)
    required_inputs: list[str] = Field(alias="requiredInputs", default_factory=list)
    persistent_mutations: list[PersistentMutation] = Field(
        alias="persistentMutations"
    )
    steps: list[RouteStep] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_unique_steps(self) -> "BrowserRoute":
        step_ids = [step.id for step in self.steps]
        if len(step_ids) != len(set(step_ids)):
            raise ValueError("Route step IDs must be unique")
        step_index = {step.id: index for index, step in enumerate(self.steps)}
        visual_step_types = {
            "ensure_pressed",
            "ensure_visible_by_clicking",
            "wait_for",
            "wait_for_any",
            "wait_for_absent",
            "wait_for_text",
            "wait_for_url",
            "wait_for_target_transition",
            "wait_for_target_url",
            "wait_for_target_url_any",
        }
        for mutation in self.persistent_mutations:
            action_index = step_index.get(mutation.action_id)
            visual_index = step_index.get(mutation.visual_assertion_step_id)
            if action_index is None:
                raise ValueError(
                    f"Persistent mutation references missing action step {mutation.action_id}"
                )
            if visual_index is None:
                raise ValueError(
                    "Persistent mutation references missing visual assertion step "
                    f"{mutation.visual_assertion_step_id}"
                )
            visual_step = self.steps[visual_index]
            if visual_step.type not in visual_step_types:
                raise ValueError(
                    "Persistent mutation visual assertion must inspect visible UI state: "
                    f"{mutation.visual_assertion_step_id}"
                )
            if visual_index < action_index:
                raise ValueError(
                    "Persistent mutation visual assertion must not precede its action: "
                    f"{mutation.action_id}"
                )
            if visual_index == action_index and visual_step.type not in {
                "ensure_pressed",
                "ensure_visible_by_clicking",
            }:
                raise ValueError(
                    "Persistent mutation visual assertion must follow its action unless "
                    f"the action itself verifies visible state: {mutation.action_id}"
                )
            if mutation.storage_verification == "browser_session" and not any(
                step.type == "reload"
                for step in self.steps[action_index + 1 : visual_index]
            ):
                raise ValueError(
                    "Browser-session mutation must prove persistence after a reload: "
                    f"{mutation.action_id}"
                )
        return self


class BrowserRouteCase(BaseModel):
    """One named route invocation inside a shared browser session."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    route_file: str = Field(min_length=1)
    inputs: dict[str, str] = Field(default_factory=dict)


class BrowserRouteAction(Action):
    """Replay a reviewed route in the current OpenHands browser."""

    route_file: str | None = Field(
        default=None,
        description="Absolute path to a reviewed route JSON file in the workspace.",
    )
    inputs: dict[str, str] = Field(
        default_factory=dict,
        description="Named values substituted into ${name} route placeholders.",
    )
    artifact_dir: str = Field(
        min_length=1,
        description="Absolute directory for compact traces and conditional screenshots.",
    )
    record_video: bool = Field(
        default_factory=_browser_video_enabled_by_default,
        description="Record the focused OpenHands browser page to recording.mp4.",
    )
    video_demo_mode: bool = Field(
        default_factory=_browser_video_demo_enabled_by_default,
        description=(
            "When recording, capture interaction keyframes and pause between visible "
            "actions so the resulting video is easy to follow."
        ),
    )
    video_quality: Literal["quick", "demo"] = Field(
        default_factory=_browser_video_quality_by_default,
        description=(
            "Recording fidelity preset: quick produces lightweight 720p output; "
            "demo produces high-quality 1080p60 output."
        ),
    )
    video_demo_action_pause_ms: int = Field(
        default_factory=_browser_video_demo_action_pause_ms_by_default,
        ge=0,
        le=10_000,
        description="Demo-mode dwell time after each visible browser interaction.",
    )
    cases: list[BrowserRouteCase] = Field(
        default_factory=list,
        description=(
            "Named routes replayed sequentially through one shared OpenHands browser "
            "session. Use this for suites that must preserve browser and extension state."
        ),
    )

    @model_validator(mode="after")
    def validate_single_route_or_cases(self) -> "BrowserRouteAction":
        if (self.route_file is None) == (len(self.cases) == 0):
            raise ValueError("Provide either route_file or one or more cases")
        if self.route_file is None and self.inputs:
            raise ValueError("Top-level inputs are only valid with route_file")
        return self


class BrowserRouteObservation(Observation):
    """Compact deterministic route result and optional repair packet."""

    result: dict[str, Any]

    @property
    def to_llm_content(self) -> Sequence[TextContent | ImageContent]:
        return [TextContent(text=json.dumps(self.result, ensure_ascii=False))]


def _render_value(value: str, inputs: Mapping[str, str]) -> str:
    missing: set[str] = set()

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in inputs:
            missing.add(name)
            return match.group(0)
        return inputs[name]

    rendered = PLACEHOLDER_PATTERN.sub(replace, value)
    if missing:
        raise ValueError(f"Missing route inputs: {', '.join(sorted(missing))}")
    return rendered


def _render_route(route: BrowserRoute, inputs: Mapping[str, str]) -> BrowserRoute:
    missing = sorted(set(route.required_inputs) - set(inputs))
    if missing:
        raise ValueError(f"Missing required route inputs: {', '.join(missing)}")
    payload = route.model_dump(by_alias=True)

    def render(value: Any) -> Any:
        if isinstance(value, str):
            return _render_value(value, inputs)
        if isinstance(value, list):
            return [render(item) for item in value]
        if isinstance(value, dict):
            return {key: render(item) for key, item in value.items()}
        return value

    rendered = render(payload)
    rendered["steps"] = [
        step
        for step in rendered["steps"]
        if step.get("when_input") is None
        or inputs.get(step["when_input"]) == step["when_value"]
    ]
    active_step_ids = {step["id"] for step in rendered["steps"]}
    rendered["persistentMutations"] = [
        mutation
        for mutation in rendered["persistentMutations"]
        if mutation["actionId"] in active_step_ids
    ]
    return BrowserRoute.model_validate(rendered)


def load_route(route_file: Path, inputs: Mapping[str, str]) -> BrowserRoute:
    route = BrowserRoute.model_validate_json(route_file.read_text(encoding="utf8"))
    return _render_route(route, inputs)


async def _evaluate(
    browser_executor: BrowserToolExecutor,
    expression: str,
) -> Any:
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    try:
        evaluated = await asyncio.wait_for(
            cdp_session.cdp_client.send.Runtime.evaluate(
                params={
                    "expression": expression,
                    "returnByValue": True,
                    "awaitPromise": True,
                },
                session_id=cdp_session.session_id,
            ),
            timeout=5,
        )
    except TimeoutError as error:
        raise RuntimeError(
            "Page evaluation did not complete within 5 seconds"
        ) from error
    if evaluated.get("exceptionDetails"):
        details = evaluated["exceptionDetails"]
        description = (
            details.get("exception", {}).get("description")
            or details.get("text")
            or "page evaluation failed"
        )
        raise RuntimeError(str(description))
    return evaluated.get("result", {}).get("value")


async def _configure_fresh_app_loading(
    browser_executor: BrowserToolExecutor,
) -> None:
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    await cdp_session.cdp_client.send.Network.enable(
        params={},
        session_id=cdp_session.session_id,
    )
    await cdp_session.cdp_client.send.Network.setCacheDisabled(
        params={"cacheDisabled": False},
        session_id=cdp_session.session_id,
    )
    await cdp_session.cdp_client.send.Network.setBypassServiceWorker(
        params={"bypass": True},
        session_id=cdp_session.session_id,
    )


async def _install_diagnostics(browser_executor: BrowserToolExecutor) -> None:
    await _evaluate(
        browser_executor,
        r"""(() => {
            if (!window.__uiE2eRouteDiagnostics) {
                window.__uiE2eRouteDiagnostics = {
                    pageErrors: [],
                    requests: [],
                    requestFilter: null,
                };
            }
            if (!window.__uiE2eRouteDiagnosticsInstalled) {
                const diagnostic = (value) => {
                    if (value instanceof Error) {
                        return { message: value.message, stack: value.stack || null };
                    }
                    return { message: String(value), stack: null };
                };
                window.addEventListener('error', (event) => {
                    const state = window.__uiE2eRouteDiagnostics;
                    if (!state) return;
                    state.pageErrors.push({
                        kind: 'error',
                        message: String(event.message || event.error || 'page error'),
                        filename: event.filename || null,
                        line: event.lineno || null,
                        column: event.colno || null,
                        stack: event.error?.stack || null,
                        timestamp: Date.now(),
                    });
                });
                window.addEventListener('unhandledrejection', (event) => {
                    const state = window.__uiE2eRouteDiagnostics;
                    if (!state) return;
                    state.pageErrors.push({
                        kind: 'unhandledrejection',
                        ...diagnostic(event.reason || 'unhandled rejection'),
                        timestamp: Date.now(),
                    });
                });
                const originalFetch = window.fetch.bind(window);
                const redactSensitive = (value) => {
                    if (Array.isArray(value)) return value.map(redactSensitive);
                    if (!value || typeof value !== 'object') return value;
                    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
                        key,
                        /^(?:password|access_token|refresh_token|token)$/i.test(key)
                            ? '[REDACTED]'
                            : redactSensitive(item),
                    ]));
                };
                window.fetch = async (input, init) => {
                    const state = window.__uiE2eRouteDiagnostics;
                    const url = typeof input === 'string'
                        ? input
                        : input instanceof URL ? input.href : input.url;
                    const matches = state?.requestFilter && url.includes(state.requestFilter);
                    let requestEvent = null;
                    if (matches) {
                        let rawBody = typeof init?.body === 'string' ? init.body : null;
                        if (rawBody === null && input instanceof Request) {
                            try { rawBody = await input.clone().text(); } catch {}
                        }
                        let body = rawBody;
                        if (rawBody) { try { body = JSON.parse(rawBody); } catch {} }
                        body = redactSensitive(body);
                        requestEvent = {
                            url,
                            method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
                            body,
                            startedAt: Date.now(),
                        };
                        state.requests.push(requestEvent);
                    }
                    try {
                        const response = await originalFetch(input, init);
                        if (requestEvent) {
                            requestEvent.status = response.status;
                            requestEvent.ok = response.ok;
                            try {
                                const responseText = await response.clone().text();
                                try {
                                    requestEvent.response = redactSensitive(JSON.parse(responseText));
                                } catch {
                                    requestEvent.response = responseText.slice(0, 4000);
                                }
                            } catch {}
                            requestEvent.finishedAt = Date.now();
                        }
                        return response;
                    } catch (error) {
                        if (requestEvent) {
                            requestEvent.error = error instanceof Error ? error.message : String(error);
                            requestEvent.finishedAt = Date.now();
                        }
                        throw error;
                    }
                };
                window.__uiE2eRouteDiagnosticsInstalled = true;
            }
            return true;
        })()""",
    )


async def _install_boot_diagnostics(browser_executor: BrowserToolExecutor) -> None:
    """Capture application errors emitted before a navigation finishes."""

    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    if cdp_session.session_id in BOOT_DIAGNOSTIC_SESSION_IDS:
        return
    await cdp_session.cdp_client.send.Page.addScriptToEvaluateOnNewDocument(
        params={
            "source": r"""(() => {
                window.__uiE2eRouteDiagnostics = {
                    pageErrors: [],
                    requests: [],
                    requestFilter: null,
                };
                const safeUrl = (value) => {
                    try {
                        const url = new URL(value, location.href);
                        url.search = '';
                        url.hash = '';
                        return url.href;
                    } catch {
                        return String(value).split(/[?#]/, 1)[0];
                    }
                };
                const recordRequest = (url, method) => {
                    const request = {
                        url: safeUrl(url),
                        method,
                        startedAt: Date.now(),
                    };
                    window.__uiE2eRouteDiagnostics.requests.push(request);
                    return request;
                };
                const diagnostic = (value) => value instanceof Error
                    ? { message: value.message, stack: value.stack || null }
                    : { message: String(value), stack: null };
                window.addEventListener('error', (event) => {
                    window.__uiE2eRouteDiagnostics.pageErrors.push({
                        kind: 'error',
                        message: String(event.message || event.error || 'page error'),
                        filename: event.filename || null,
                        line: event.lineno || null,
                        column: event.colno || null,
                        stack: event.error?.stack || null,
                        timestamp: Date.now(),
                    });
                });
                window.addEventListener('unhandledrejection', (event) => {
                    window.__uiE2eRouteDiagnostics.pageErrors.push({
                        kind: 'unhandledrejection',
                        ...diagnostic(event.reason || 'unhandled rejection'),
                        timestamp: Date.now(),
                    });
                });
                const originalFetch = window.fetch.bind(window);
                window.fetch = async (input, init) => {
                    const rawUrl = typeof input === 'string'
                        ? input
                        : input instanceof URL ? input.href : input.url;
                    const request = recordRequest(
                        rawUrl,
                        init?.method ?? (input instanceof Request ? input.method : 'GET'),
                    );
                    try {
                        const response = await originalFetch(input, init);
                        request.status = response.status;
                        request.ok = response.ok;
                        request.finishedAt = Date.now();
                        if (request.url.includes('/stream-search')) {
                            // Headers can arrive before streamed results. A UI
                            // retry must not cancel a search still reading its body.
                            response.clone().text().then(
                                (body) => {
                                    for (const line of body.split('\n')) {
                                        try {
                                            const event = JSON.parse(line);
                                            if (event.type === 'results' && Array.isArray(event.results)) {
                                                request.searchResultCount = event.results.length;
                                                request.searchResultIdentities = event.results.map((result) => [
                                                    result.title,
                                                    result.author_name,
                                                    result.author_handle ? '@' + result.author_handle : null,
                                                    result.name,
                                                    typeof result.text === 'string' ? result.text.slice(0, 500) : null,
                                                ].filter((value) => typeof value === 'string').join(' '));
                                            }
                                        } catch {}
                                    }
                                    request.bodyFinishedAt = Date.now();
                                },
                                () => { request.bodyFinishedAt = Date.now(); },
                            );
                        }
                        return response;
                    } catch (error) {
                        request.error = error instanceof Error ? error.message : String(error);
                        request.finishedAt = Date.now();
                        throw error;
                    }
                };
                const originalOpen = XMLHttpRequest.prototype.open;
                const originalSend = XMLHttpRequest.prototype.send;
                XMLHttpRequest.prototype.open = function(method, url, ...rest) {
                    this.__uiE2eRequest = { method, url };
                    return originalOpen.call(this, method, url, ...rest);
                };
                XMLHttpRequest.prototype.send = function(...args) {
                    const metadata = this.__uiE2eRequest || {};
                    const request = recordRequest(
                        metadata.url || location.href,
                        metadata.method || 'GET',
                    );
                    this.addEventListener('loadend', () => {
                        request.status = this.status;
                        request.ok = this.status >= 200 && this.status < 400;
                        request.finishedAt = Date.now();
                    }, { once: true });
                    this.addEventListener('error', () => {
                        request.error = 'XMLHttpRequest failed';
                        request.finishedAt = Date.now();
                    }, { once: true });
                    return originalSend.apply(this, args);
                };
            })()""",
        },
        session_id=cdp_session.session_id,
    )
    BOOT_DIAGNOSTIC_SESSION_IDS.add(cdp_session.session_id)


async def _reload_after_transient_module_failure(
    browser_executor: BrowserToolExecutor,
    *,
    timeout_ms: int,
) -> None:
    """Reload once after an explicit dynamic-module transport failure."""

    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    frame_tree_before = await cdp_session.cdp_client.send.Page.getFrameTree(
        params={},
        session_id=cdp_session.session_id,
    )
    loader_id_before = (
        frame_tree_before.get("frameTree", {}).get("frame", {}).get("loaderId")
    )
    await cdp_session.cdp_client.send.Page.reload(
        params={"ignoreCache": False},
        session_id=cdp_session.session_id,
    )

    async def document_loader_changed() -> dict[str, Any]:
        frame_tree = await cdp_session.cdp_client.send.Page.getFrameTree(
            params={},
            session_id=cdp_session.session_id,
        )
        loader_id = (
            frame_tree.get("frameTree", {}).get("frame", {}).get("loaderId")
        )
        return {
            "ok": bool(loader_id and loader_id != loader_id_before),
            "loaderId": loader_id,
        }

    await _wait_until(
        document_loader_changed,
        timeout_ms=min(timeout_ms, 15_000),
        description="page reload after a transient dynamic-module failure",
    )
    await asyncio.sleep(0.25)


async def _page_summary(browser_executor: BrowserToolExecutor) -> dict[str, Any]:
    value = await _evaluate(
        browser_executor,
        r"""(() => {
            const queryAllDeep = (selector) => {
                const matches = [];
                const visit = (root) => {
                    matches.push(...root.querySelectorAll(selector));
                    for (const element of root.querySelectorAll('*')) {
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }
                };
                visit(document);
                return matches;
            };
            return ({
            url: location.href,
            title: document.title,
            readyState: document.readyState,
            bodyText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 2000),
            rootHtml: (
                queryAllDeep('[data-testid="search-results-inner-container"]')
                    .map((element) => element.outerHTML).join('\n') ||
                document.querySelector('#root')?.innerHTML || ''
            ).slice(0, 12000),
            viteError: document.querySelector('vite-error-overlay')?.shadowRoot?.textContent
                ?.replace(/\s+/g, ' ').trim().slice(0, 4000) || null,
            runtimeId: globalThis.chrome?.runtime?.id || null,
            extensionMarkerPresent: [
                'memex-installed',
                'memex-in-page-ui-host',
                'memex-in-page-ui-container',
            ].some((id) => document.getElementById(id) != null),
            resourceFailures: performance.getEntriesByType('resource')
                .filter((entry) => entry.duration === 0)
                .slice(-50)
                .map((entry) => entry.name),
            dashboardBenchmark: window.__memexDashboardLoadBenchmark?.snapshot?.() || null,
            interactiveElements: queryAllDeep(
                'input, textarea, button, [contenteditable="true"], [role]'
            ).slice(0, 100).map((element) => ({
                tag: element.tagName.toLowerCase(),
                type: element.getAttribute('type'),
                role: element.getAttribute('role'),
                ariaLabel: element.getAttribute('aria-label'),
                placeholder: element.getAttribute('placeholder'),
                contentEditable: element.getAttribute('contenteditable'),
                testId: element.getAttribute('data-testid'),
                editorId: element.closest('[data-editor-id]')?.getAttribute('data-editor-id') || null,
                text: (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
            })),
            pageErrors: window.__uiE2eRouteDiagnostics?.pageErrors || [],
            requests: window.__uiE2eRouteDiagnostics?.requests || [],
        }); })()""",
    )
    return value if isinstance(value, dict) else {}


async def _activate_current_page_target(
    browser_executor: BrowserToolExecutor,
) -> str:
    """Keep Chrome's active tab aligned with OpenHands' attached page."""
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()

    target_id: str | None = None
    try:
        current = await cdp_session.cdp_client.send.Target.getTargetInfo(
            params={},
            session_id=cdp_session.session_id,
        )
        target_id = current.get("targetInfo", {}).get("targetId")
    except Exception:
        summary = await _page_summary(browser_executor)
        current_url = str(summary.get("url") or "")
        targets = await cdp_session.cdp_client.send.Target.getTargets(params={})
        matching = [
            target
            for target in targets.get("targetInfos", [])
            if target.get("type") == "page"
            and str(target.get("url") or "") == current_url
        ]
        if matching:
            target_id = matching[-1].get("targetId")

    if not target_id:
        raise RuntimeError("Could not resolve the OpenHands page target to activate")
    await cdp_session.cdp_client.send.Target.activateTarget(
        params={"targetId": target_id}
    )
    return target_id


async def _capture_screenshot(
    browser_executor: BrowserToolExecutor,
    destination: Path,
) -> str:
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    captured = await cdp_session.cdp_client.send.Page.captureScreenshot(
        params={"format": "png", "captureBeyondViewport": False},
        session_id=cdp_session.session_id,
    )
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(base64.b64decode(captured["data"]))
    return str(destination)


class BrowserVideoRecorder:
    """Record the OpenHands-owned browser focus as a timestamped MP4."""

    def __init__(
        self,
        browser_executor: BrowserToolExecutor,
        destination: Path,
        *,
        demo_mode: bool,
        video_quality: Literal["quick", "demo"],
        demo_action_pause_ms: int,
    ) -> None:
        self._browser_executor = browser_executor
        self._destination = destination
        self._frame_dir = destination.parent / ".recording-frames"
        self._frames: list[tuple[Path, float]] = []
        self._started_at = time.monotonic()
        self._last_frame_at = 0.0
        self._active_target_id: str | None = None
        self._active_session_id: str | None = None
        self._cdp_client: Any = None
        self._monitor_task: asyncio.Task[None] | None = None
        self._demo_mode = demo_mode
        self._video_quality = video_quality
        self._demo_action_pause_ms = demo_action_pause_ms
        if video_quality == "demo":
            self._width = VIDEO_DEMO_QUALITY_WIDTH
            self._height = VIDEO_DEMO_QUALITY_HEIGHT
            self._frames_per_second = VIDEO_DEMO_QUALITY_FRAMES_PER_SECOND
            self._jpeg_quality = VIDEO_DEMO_JPEG_QUALITY
            self._crf = VIDEO_DEMO_CRF
            self._finalization_timeout_seconds = (
                VIDEO_DEMO_QUALITY_FINALIZATION_TIMEOUT_SECONDS
            )
        else:
            self._width = VIDEO_QUICK_WIDTH
            self._height = VIDEO_QUICK_HEIGHT
            self._frames_per_second = (
                VIDEO_DEMO_MODE_FRAMES_PER_SECOND
                if demo_mode
                else VIDEO_QUICK_FRAMES_PER_SECOND
            )
            self._jpeg_quality = VIDEO_QUICK_JPEG_QUALITY
            self._crf = VIDEO_QUICK_CRF
            self._finalization_timeout_seconds = VIDEO_FINALIZATION_TIMEOUT_SECONDS
        self._frame_interval_seconds = 1 / self._frames_per_second

    async def start(self) -> None:
        _resolve_ffmpeg()
        self._destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.rmtree(self._frame_dir, ignore_errors=True)
        self._frame_dir.mkdir(parents=True, exist_ok=True)
        await self._synchronize_focus()
        self._monitor_task = asyncio.create_task(self._monitor_focus())

    async def stop(self) -> dict[str, Any]:
        stopped_at = time.monotonic()
        if self._monitor_task is not None:
            self._monitor_task.cancel()
            try:
                await self._monitor_task
            except asyncio.CancelledError:
                pass
            self._monitor_task = None
        await self._stop_screencast()
        if self._cdp_client is not None:
            self._cdp_client._event_registry.unregister("Page.screencastFrame")
        if not self._frames:
            await self._capture_fallback_frame()
        duration_seconds = max(
            stopped_at - self._started_at,
            self._frame_interval_seconds,
        )
        try:
            await asyncio.wait_for(
                asyncio.to_thread(self._encode, stopped_at),
                timeout=self._finalization_timeout_seconds,
            )
        finally:
            shutil.rmtree(self._frame_dir, ignore_errors=True)
        return {
            "path": str(self._destination),
            "mimeType": "video/mp4",
            "frameCount": len(self._frames),
            "durationMs": round(duration_seconds * 1000),
            "demoMode": self._demo_mode,
            "quality": self._video_quality,
            "width": self._width,
            "height": self._height,
            "demoActionPauseMs": (
                self._demo_action_pause_ms if self._demo_mode else 0
            ),
            "framesPerSecond": self._frames_per_second,
        }

    async def capture_demo_keyframe(self) -> None:
        if not self._demo_mode:
            return
        await self._capture_frame()

    async def _monitor_focus(self) -> None:
        while True:
            await asyncio.sleep(0.1)
            try:
                await self._synchronize_focus()
            except (RuntimeError, TimeoutError, ValueError):
                # Targets can disappear briefly while Chromium replaces a page.
                # The next pass attaches recording to the recovered agent focus.
                continue

    async def _synchronize_focus(self) -> None:
        browser_session = self._browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        target_id = browser_session.agent_focus_target_id
        if not isinstance(target_id, str) or not target_id:
            raise RuntimeError("OpenHands browser has no focused page target")
        if target_id == self._active_target_id:
            return
        await self._stop_screencast()
        cdp_session = await browser_session.get_or_create_cdp_session(
            target_id,
            focus=False,
        )
        if cdp_session.cdp_client is not self._cdp_client:
            if self._cdp_client is not None:
                self._cdp_client._event_registry.unregister(
                    "Page.screencastFrame"
                )
            self._cdp_client = cdp_session.cdp_client
            self._cdp_client.register.Page.screencastFrame(self._receive_frame)
        self._active_target_id = target_id
        self._active_session_id = cdp_session.session_id
        self._last_frame_at = 0.0
        if self._video_quality == "demo":
            await cdp_session.cdp_client.send.Emulation.setDeviceMetricsOverride(
                params={
                    "width": self._width,
                    "height": self._height,
                    "deviceScaleFactor": 1,
                    "mobile": False,
                    "screenWidth": self._width,
                    "screenHeight": self._height,
                },
                session_id=cdp_session.session_id,
            )
        await cdp_session.cdp_client.send.Page.startScreencast(
            params={
                "format": "jpeg",
                "quality": self._jpeg_quality,
                "maxWidth": self._width,
                "maxHeight": self._height,
                "everyNthFrame": 1,
            },
            session_id=cdp_session.session_id,
        )

    async def _stop_screencast(self) -> None:
        if self._cdp_client is None or self._active_session_id is None:
            return
        try:
            await self._cdp_client.send.Page.stopScreencast(
                session_id=self._active_session_id,
            )
        except (RuntimeError, TimeoutError):
            pass
        if self._video_quality == "demo":
            try:
                await self._cdp_client.send.Emulation.clearDeviceMetricsOverride(
                    session_id=self._active_session_id,
                )
            except (RuntimeError, TimeoutError):
                pass
        self._active_target_id = None
        self._active_session_id = None

    def _receive_frame(
        self,
        event: Mapping[str, Any],
        session_id: str | None,
    ) -> None:
        frame_id = event.get("sessionId")
        if isinstance(frame_id, int) and self._cdp_client is not None:
            acknowledgement = asyncio.create_task(
                self._cdp_client.send.Page.screencastFrameAck(
                    params={"sessionId": frame_id},
                    session_id=session_id,
                )
            )
            acknowledgement.add_done_callback(_consume_task_error)
        if session_id != self._active_session_id:
            return
        now = time.monotonic()
        if now - self._last_frame_at < self._frame_interval_seconds:
            return
        encoded = event.get("data")
        if not isinstance(encoded, str) or not encoded:
            return
        frame_path = self._frame_dir / f"{len(self._frames):06d}.jpg"
        frame_path.write_bytes(base64.b64decode(encoded))
        self._frames.append((frame_path, now))
        self._last_frame_at = now

    async def _capture_fallback_frame(self) -> None:
        await self._capture_frame()

    async def _capture_frame(self) -> None:
        browser_session = self._browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        captured = await cdp_session.cdp_client.send.Page.captureScreenshot(
            params={
                "format": "jpeg",
                "quality": self._jpeg_quality,
                "captureBeyondViewport": False,
            },
            session_id=cdp_session.session_id,
        )
        frame_path = self._frame_dir / f"{len(self._frames):06d}.jpg"
        frame_path.write_bytes(base64.b64decode(captured["data"]))
        captured_at = time.monotonic()
        self._frames.append((frame_path, captured_at))
        self._last_frame_at = captured_at

    def _encode(self, stopped_at: float) -> None:
        manifest_path = self._frame_dir / "frames.ffconcat"
        manifest_lines = ["ffconcat version 1.0"]
        for index, (frame_path, captured_at) in enumerate(self._frames):
            next_timestamp = (
                self._frames[index + 1][1]
                if index + 1 < len(self._frames)
                else stopped_at
            )
            duration = max(
                next_timestamp - captured_at,
                self._frame_interval_seconds,
            )
            manifest_lines.extend(
                [
                    f"file '{frame_path.name}'",
                    f"duration {duration:.6f}",
                ]
            )
        manifest_lines.append(f"file '{self._frames[-1][0].name}'")
        manifest_path.write_text("\n".join(manifest_lines) + "\n", encoding="utf8")
        completed = subprocess.run(
            [
                _resolve_ffmpeg(),
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-filter_threads",
                "1",
                "-threads",
                "2",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                manifest_path.name,
                "-vf",
                (
                    f"fps={self._frames_per_second},scale={self._width}:{self._height}:"
                    "force_original_aspect_ratio=decrease,"
                    f"pad={self._width}:{self._height}:(ow-iw)/2:(oh-ih)/2:black,"
                    "setsar=1"
                ),
                "-an",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "veryfast",
                "-crf",
                str(self._crf),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(self._destination),
            ],
            cwd=self._frame_dir,
            capture_output=True,
            text=True,
            check=False,
        )
        if completed.returncode != 0:
            raise RuntimeError(
                "Browser video encoding failed: "
                + (completed.stderr.strip() or "ffmpeg returned no diagnostic")
            )


def _resolve_ffmpeg() -> str:
    candidates = [
        os.environ.get("UI_E2E_FFMPEG_PATH"),
        str(Path(__file__).resolve().parents[3] / "node_modules/ffmpeg-static/ffmpeg"),
        shutil.which("ffmpeg"),
    ]
    for candidate in candidates:
        if isinstance(candidate, str) and candidate and Path(candidate).is_file():
            return candidate
    raise RuntimeError(
        "Browser video recording requires ffmpeg; run pnpm install --frozen-lockfile or set UI_E2E_FFMPEG_PATH"
    )


def _consume_task_error(task: asyncio.Task[Any]) -> None:
    if task.cancelled():
        return
    try:
        task.exception()
    except asyncio.CancelledError:
        pass


async def _wait_until(
    predicate,
    *,
    timeout_ms: int,
    description: str,
) -> Any:
    deadline = time.monotonic() + timeout_ms / 1000
    last_value: Any = None
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            last_value = await predicate()
            last_error = None
        except (RuntimeError, TimeoutError) as error:
            # A host-page navigation can replace the JavaScript execution
            # context between deterministic polling attempts. Keep the
            # bounded wait alive so the same selector oracle can run in the
            # replacement document.
            last_error = error
            await asyncio.sleep(0.1)
            continue
        if isinstance(last_value, dict) and last_value.get("ok") is True:
            return last_value
        if last_value is True:
            return {"ok": True}
        await asyncio.sleep(0.1)
    detail = ""
    if isinstance(last_value, dict) and last_value.get("detail"):
        detail = f": {last_value['detail']}"
    elif last_error is not None:
        detail = f": last page evaluation failed: {last_error}"
    raise TimeoutError(f"Timed out waiting for {description}{detail}")


async def _reconcile_step_after_error(
    browser_executor: BrowserToolExecutor,
    step: RouteStep,
) -> dict[str, Any] | None:
    """Accept an interrupted idempotent step only when its UI postcondition holds."""

    if step.type == "fill":
        selector = json.dumps(step.selector)
        expected_value = json.dumps(step.value or "")
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const candidate of root.querySelectorAll('*')) {{
                        if (candidate.shadowRoot) visit(candidate.shadowRoot);
                    }}
                }};
                visit(document);
                const element = nodes.find((candidate) => {{
                    const style = getComputedStyle(candidate);
                    const rect = candidate.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                if (!element) return {{ ok: false }};
                const rendered = 'value' in element ? element.value : element.textContent;
                if (rendered !== {expected_value}) return {{ ok: false, rendered }};
                const prototype = element instanceof HTMLInputElement
                    ? HTMLInputElement.prototype
                    : element instanceof HTMLTextAreaElement
                      ? HTMLTextAreaElement.prototype
                      : null;
                const setter = prototype
                    ? Object.getOwnPropertyDescriptor(prototype, 'value')?.set
                    : null;
                if (setter) {{
                    setter.call(element, {expected_value});
                    element.dispatchEvent(new InputEvent('input', {{
                        bubbles: true,
                        inputType: 'insertText',
                        data: {expected_value},
                    }}));
                }}
                return {{ ok: true, length: String(rendered).length }};
            }})()""",
        )
        if isinstance(value, dict) and value.get("ok") is True:
            return {
                "recoveredAfterInterruptedOperation": True,
                "length": value.get("length"),
            }
        return None

    if step.type == "wait_for_text":
        expected_value = json.dumps(step.value or "")
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const text = document.body?.innerText || '';
                return {{ ok: text.includes({expected_value}), length: text.length }};
            }})()""",
        )
        if isinstance(value, dict) and value.get("ok") is True:
            return {
                "recoveredAfterInterruptedOperation": True,
                "bodyTextLength": value.get("length"),
            }
    return None


async def _matching_target(
    target_infos,
    url_contains: str,
    *,
    excluded_target_ids: set[str] | None = None,
) -> dict[str, Any]:
    targets = await target_infos()
    excluded_target_ids = excluded_target_ids or set()
    target = next(
        (
            item
            for item in targets
            if url_contains in str(item.get("url", ""))
            and item.get("targetId") not in excluded_target_ids
        ),
        None,
    )
    if target is None:
        return {"ok": False, "detail": "no matching browser target"}
    return {
        "ok": True,
        "targetId": target.get("targetId"),
        "type": target.get("type"),
        "url": target.get("url"),
        "title": target.get("title"),
    }


async def _extension_runtime_diagnostics(
    browser_executor: BrowserToolExecutor,
    *,
    include_persisted_content: bool = False,
    include_saved_state: bool = False,
) -> list[dict[str, Any]]:
    """Collect read-only extension diagnostics through OpenHands-owned CDP."""
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        return [{"error": "OpenHands browser session is not active"}]
    cdp_session = await browser_session.get_or_create_cdp_session()
    targets = await cdp_session.cdp_client.send.Target.getTargets(params={})
    extension_targets = [
        target
        for target in targets.get("targetInfos", [])
        if target.get("type") in {"page", "service_worker"}
        and str(target.get("url", "")).startswith("chrome-extension://")
    ]
    created_target_ids: set[str] = set()
    if not extension_targets:
        for extension_id in INSTALLED_EXTENSION_IDS:
            created = await cdp_session.cdp_client.send.Target.createTarget(
                params={
                    "url": f"chrome-extension://{extension_id}/options.html",
                    "background": True,
                }
            )
            created_target_id = created.get("targetId")
            if created_target_id:
                created_target_ids.add(created_target_id)
        if created_target_ids:
            await asyncio.sleep(0.5)
            targets = await cdp_session.cdp_client.send.Target.getTargets(params={})
            extension_targets = [
                target
                for target in targets.get("targetInfos", [])
                if target.get("targetId") in created_target_ids
                or (
                    target.get("type") == "service_worker"
                    and str(target.get("url", "")).startswith(
                        "chrome-extension://"
                    )
                )
            ]

    # An idle MV3 service worker is omitted from Target.getTargets(). Wake it
    # through an extension-owned page so diagnostics can distinguish extension
    # auth failures from content-script/UI failures without reading credentials.
    extension_pages = [
        target for target in extension_targets if target.get("type") == "page"
    ]
    if extension_pages and not any(
        target.get("type") == "service_worker" for target in extension_targets
    ):
        wake_session_id: str | None = None
        try:
            attached = await cdp_session.cdp_client.send.Target.attachToTarget(
                params={
                    "targetId": extension_pages[0]["targetId"],
                    "flatten": True,
                }
            )
            wake_session_id = attached.get("sessionId")
            if wake_session_id:
                await cdp_session.cdp_client.send.Runtime.evaluate(
                    params={
                        "expression": "chrome.runtime.sendMessage({type: 'UI_E2E_DIAGNOSTIC_WAKE'}).catch(() => null)",
                        "returnByValue": True,
                        "awaitPromise": True,
                    },
                    session_id=wake_session_id,
                )
        except Exception:
            pass
        finally:
            if wake_session_id:
                try:
                    await cdp_session.cdp_client.send.Target.detachFromTarget(
                        params={"sessionId": wake_session_id}
                    )
                except Exception:
                    pass

        await asyncio.sleep(0.5)
        refreshed_targets = await cdp_session.cdp_client.send.Target.getTargets(
            params={}
        )
        targets_by_id = {
            target.get("targetId"): target for target in extension_targets
        }
        for target in refreshed_targets.get("targetInfos", []):
            if target.get("type") != "service_worker" or not str(
                target.get("url", "")
            ).startswith("chrome-extension://"):
                continue
            targets_by_id[target.get("targetId")] = target
        extension_targets = list(targets_by_id.values())
    diagnostics: list[dict[str, Any]] = []
    for target in extension_targets:
        attached_session_id: str | None = None
        try:
            attached = await cdp_session.cdp_client.send.Target.attachToTarget(
                params={"targetId": target["targetId"], "flatten": True}
            )
            attached_session_id = attached.get("sessionId")
            if not attached_session_id:
                raise RuntimeError("CDP did not return an attached target session")
            diagnostic_expression = r"""(async () => {
                        let backgroundAuth = null;
                        if (typeof document === 'undefined') {
                            try {
                                const user = await globalThis.modules?.auth
                                    ?.getCurrentUser?.(false, { refreshIfStale: false });
                                const serviceUser = await globalThis.bgServices?.auth
                                    ?.getCurrentUser?.();
                                const storedAuthSessions = {};
                                const storedValues = await chrome.storage.local.get(null);
                                for (const [key, rawValue] of Object.entries(storedValues)) {
                                    if (!key.startsWith('memex-auth:')) continue;
                                    try {
                                        const parsed = typeof rawValue === 'string'
                                            ? JSON.parse(rawValue)
                                            : rawValue;
                                        storedAuthSessions[key] = {
                                            hasAccessToken:
                                                typeof parsed?.access_token === 'string',
                                            hasRefreshToken:
                                                typeof parsed?.refresh_token === 'string',
                                            expiresAt: parsed?.expires_at ?? null,
                                            userId: parsed?.user?.id ?? null,
                                        };
                                    } catch (error) {
                                        storedAuthSessions[key] = {
                                            parseError: error?.message || String(error),
                                        };
                                    }
                                }
                                backgroundAuth = {
                                    globalsReady: globalThis.modules != null,
                                    hasModuleUser: user?.id != null,
                                    hasServiceUser: serviceUser?.uid != null,
                                    isAnonymous: user?.isAnonymous ?? null,
                                    storedAuthSessions,
                                };
                            } catch (error) {
                                backgroundAuth = {
                                    error: error?.message || String(error),
                                    globalsReady: globalThis.modules != null,
                                };
                            }
                        }
                        const tabs = await chrome.tabs.query({});
                        const tab = tabs.find((candidate) =>
                            candidate.active && /^https?:/.test(candidate.url || '')
                        ) || tabs.find((candidate) =>
                            candidate.url?.startsWith('http://host.docker.internal:')
                        ) || tabs.find((candidate) => candidate.active) || null;
                        const registered = await chrome.scripting.getRegisteredContentScripts();
                        let isolatedWorldProbe = null;
                        if (tab?.id != null) {
                            try {
                                isolatedWorldProbe = await chrome.scripting.executeScript({
                                    target: { tabId: tab.id },
                                    world: 'ISOLATED',
                                    args: [{
                                        includePersistedContent:
                                            __INCLUDE_PERSISTED_CONTENT__,
                                        includeSavedState: __INCLUDE_SAVED_STATE__,
                                    }],
                                    func: async (probeOptions) => {
                                        const host = document.getElementById('memex-in-page-ui-host');
                                        const shadow = host?.shadowRoot || null;
                                        const container = shadow?.getElementById(
                                            'memex-in-page-ui-container'
                                        ) || null;
                                        const state = globalThis.globalLogic?.state || null;
                                        const currentContentEntityId =
                                            state?.currentContentEntity || null;
                                        const currentContentEntity = currentContentEntityId
                                            ? state?.contentEntities?.[currentContentEntityId] || null
                                            : null;
                                        let persistedCurrentContentEntity = null;
                                        let persistedUnsaved = null;
                                        if (probeOptions?.includeSavedState === true && currentContentEntity?.external_id) {
                                            const info = await globalThis.globalLogic.deps.bgModules.pageInteractions.getContentInfoByExternalId({
                                                externalId: currentContentEntity.external_id,
                                                normalizedUrl: location.href,
                                            });
                                            persistedUnsaved = info.unsaved;
                                        }
                                        if (
                                            probeOptions?.includePersistedContent === true &&
                                            currentContentEntityId
                                        ) {
                                            try {
                                                const [persistedEntity] = await globalThis.globalLogic
                                                    ?.deps?.bgModules?.pageInteractions
                                                    ?.getContentEntities?.({
                                                        contentIds: [currentContentEntityId],
                                                    }) || [];
                                                persistedCurrentContentEntity = persistedEntity
                                                    ? {
                                                          id: persistedEntity.id,
                                                          tagIds: persistedEntity.tag_ids || [],
                                                          imageDescriptions: (() => {
                                                              const collect = (value) => {
                                                                  if (Array.isArray(value)) return value.flatMap(collect);
                                                                  if (!value || typeof value !== 'object') return [];
                                                                  const direct = value.type === 'image' && typeof value.description === 'string'
                                                                      ? [value.description] : [];
                                                                  const analyses = value.image_analysis && typeof value.image_analysis === 'object'
                                                                      ? Object.values(value.image_analysis).flatMap((entry) =>
                                                                          typeof entry?.description === 'string' ? [entry.description] : [])
                                                                      : [];
                                                                  return [...direct, ...analyses, ...Object.values(value).flatMap(collect)];
                                                              };
                                                              return [...new Set(collect(persistedEntity))].filter((text) => text.trim());
                                                          })(),
                                                      }
                                                    : null;
                                            } catch (error) {
                                                persistedCurrentContentEntity = {
                                                    error: error?.message || String(error),
                                                };
                                            }
                                        }
                                        const sidebarTrigger = state?.settings?.settings?.inpageUi
                                            ?.find((item) => item.id === 'sidebarTrigger') || null;
                                        return {
                                            url: location.href,
                                            runtimeId: chrome.runtime?.id || null,
                                            running: globalThis.__memex_content_script_running === true,
                                            startupError:
                                                globalThis.__memex_content_script_startup_error || null,
                                            initialized: globalThis.globalLogic != null,
                                            uiState: state && {
                                                loadState: state.loadState,
                                                loadError: state.loadError || null,
                                                csLoadState: state.csLoadState,
                                                csLoadError: state.csLoadError || null,
                                                tabLoadState: state.tabLoadState,
                                                refreshState: state.refreshState,
                                                pageReadyForStorageOps:
                                                    state.pageReadyForStorageOps,
                                                extensionInvalidated:
                                                    state.extensionInvalidated,
                                                hasUser: state.user?.id != null,
                                                userId: state.user?.id || null,
                                                hasAuthSession:
                                                    state.hasAuthSession,
                                                isAnonymous: state.user?.isAnonymous ?? null,
                                                hasSettings:
                                                    state.settings?.settings != null,
                                                settingsLoadState:
                                                    state.settings?.settingsLoadState || null,
                                                aiProviderConnectionsLoadState:
                                                    state.settings?.aiProviderConnectionsLoadState || null,
                                                aiProviderConnections:
                                                    state.settings?.settings?.aiChat?.config
                                                        ?.aiProviderConnections?.map(
                                                            (connection) => ({
                                                                provider: connection.provider,
                                                                status: connection.status,
                                                            }),
                                                        ) || [],
                                                tagsLoadState:
                                                    state.tags?.loadState || null,
                                                tags: Object.values(
                                                    state.tags?.tagEntities || {},
                                                ).map((tag) => ({
                                                    id: tag?.id,
                                                    name: tag?.name,
                                                })).filter((tag) => tag.id && tag.name),
                                                tagNames: Object.values(
                                                    state.tags?.tagEntities || {},
                                                ).map((tag) => tag?.name).filter(Boolean),
                                                tagFolderCount: Object.keys(
                                                    state.tags?.tagFolders || {},
                                                ).length,
                                                sidebarTrigger,
                                                currentContentEntity:
                                                    currentContentEntity && {
                                                        id: currentContentEntity.id,
                                                        type: currentContentEntity.type,
                                                        title: currentContentEntity.title,
                                                        url: currentContentEntity.url,
                                                        externalId:
                                                            currentContentEntity.external_id,
                                                        unsaved:
                                                            currentContentEntity.unsaved,
                                                    },
                                                persistedCurrentContentEntity,
                                                persistedUnsaved,
                                            },
                                            hostPresent: host != null,
                                            containerPresent: container != null,
                                            shadowText: (shadow?.textContent || '')
                                                .replace(/\s+/g, ' ').trim().slice(0, 2000),
                                            shadowHtml: (shadow?.innerHTML || '').slice(0, 5000),
                                            interactiveElements: Array.from(
                                                shadow?.querySelectorAll(
                                                    'button, input, [role], [aria-label]'
                                                ) || []
                                            ).slice(0, 100).map((element) => ({
                                                tag: element.tagName.toLowerCase(),
                                                role: element.getAttribute('role'),
                                                ariaLabel: element.getAttribute('aria-label'),
                                                text: (element.textContent || '')
                                                    .replace(/\s+/g, ' ').trim().slice(0, 120),
                                            })),
                                        };
                                    },
                                });
                            } catch (error) {
                                isolatedWorldProbe = { error: String(error) };
                            }
                        }
                        return {
                            extensionId: chrome.runtime.id,
                            backgroundAuth,
                            manifest: chrome.runtime.getManifest(),
                            activeTab: tab && { id: tab.id, url: tab.url, status: tab.status },
                            registeredContentScripts: registered,
                            isolatedWorldProbe,
                        };
                    })()""".replace(
                "__INCLUDE_PERSISTED_CONTENT__",
                "true" if include_persisted_content else "false",
            ).replace(
                "__INCLUDE_SAVED_STATE__",
                "true" if include_saved_state else "false",
            )
            evaluated = await cdp_session.cdp_client.send.Runtime.evaluate(
                params={
                    "expression": diagnostic_expression,
                    "returnByValue": True,
                    "awaitPromise": True,
                },
                session_id=attached_session_id,
            )
            diagnostics.append(
                {
                    "target": {
                        "targetId": target.get("targetId"),
                        "type": target.get("type"),
                        "url": target.get("url"),
                    },
                    "runtime": evaluated.get("result", {}).get("value"),
                    "exception": evaluated.get("exceptionDetails"),
                }
            )
        except Exception as error:
            diagnostics.append(
                {
                    "target": {
                        "targetId": target.get("targetId"),
                        "url": target.get("url"),
                    },
                    "error": str(error),
                }
            )
        finally:
            if attached_session_id:
                try:
                    await cdp_session.cdp_client.send.Target.detachFromTarget(
                        params={"sessionId": attached_session_id}
                    )
                except Exception:
                    pass
            if target.get("targetId") in created_target_ids:
                try:
                    await cdp_session.cdp_client.send.Target.closeTarget(
                        params={"targetId": target["targetId"]}
                    )
                except Exception:
                    pass
    return diagnostics


async def _provider_execution_observer(
    browser_executor: BrowserToolExecutor, *, install: bool = False
) -> list[dict[str, Any]]:
    """Observe real provider requests without recording headers or credentials."""
    await browser_executor._ensure_initialized()
    browser_session = browser_executor._server.browser_session
    if browser_session is None:
        raise RuntimeError("OpenHands browser session is not active")
    cdp_session = await browser_session.get_or_create_cdp_session()
    capture_key = id(browser_executor)
    if not install:
        capture = PROVIDER_EXECUTION_CAPTURES.get(capture_key)
        if capture is None:
            raise RuntimeError("The provider request observer is unavailable")
        return [{"installed": True, "requests": capture["requests"]}]
    capture = {"requests": [], "sessionIds": set()}
    PROVIDER_EXECUTION_CAPTURES[capture_key] = capture

    def record_network(phase: str, url: str, status: int | None = None) -> None:
        parsed = urlsplit(url)
        if parsed.hostname != "memex.garden":
            return
        if not parsed.path.startswith(("/api/provider/", "/api/v1/functions/")):
            return
        artifact_root = os.environ.get("UI_E2E_RUN_ARTIFACT_ROOT")
        if artifact_root:
            with (Path(artifact_root) / "provider-network-events.jsonl").open("a") as events_file:
                events_file.write(json.dumps({"phase": phase, "path": parsed.path, "status": status}) + "\n")

    def on_request(event: dict[str, Any], session_id: str | None) -> None:
        if session_id not in capture["sessionIds"]:
            return
        request = event.get("request", {})
        record_network("request", request.get("url", ""))
        if request.get("method") != "POST" or not str(
            request.get("url", "")
        ).endswith("/executions"):
            return
        try:
            payload = json.loads(request.get("postData", ""))
        except (ValueError, TypeError):
            return
        if not isinstance(payload, dict) or payload.get("taskKind") != "chat" or not isinstance(
            payload.get("sourcePackets"), list
        ):
            return
        captured = {
            "capturedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "executionId": payload.get("executionId"),
            "threadId": payload.get("metadata", {}).get("memexThreadId"),
            "sourcePackets": payload["sourcePackets"],
        }
        capture["requests"].append(captured)
        artifact_root = os.environ.get("UI_E2E_RUN_ARTIFACT_ROOT")
        if artifact_root:
            with (Path(artifact_root) / "provider-execution-payloads.jsonl").open("a") as payload_file:
                payload_file.write(json.dumps(captured, ensure_ascii=False) + "\n")

    def on_response(event: dict[str, Any], session_id: str | None) -> None:
        if session_id in capture["sessionIds"]:
            response = event.get("response", {})
            record_network("response", response.get("url", ""), response.get("status"))

    cdp_session.cdp_client.register.Network.requestWillBeSent(on_request)
    cdp_session.cdp_client.register.Network.responseReceived(on_response)
    targets = await cdp_session.cdp_client.send.Target.getTargets(params={"filter": [{}]})
    for target in targets.get("targetInfos", []):
        if target.get("type") not in {"page", "service_worker"}:
            continue
        try:
            attached = await cdp_session.cdp_client.send.Target.attachToTarget(
                params={"targetId": target["targetId"], "flatten": True}
            )
        except Exception as error:
            # Chrome may remove a target between enumeration and attachment.
            if "No target with given id found" in str(error):
                continue
            raise
        session_id = attached.get("sessionId")
        if not session_id:
            raise RuntimeError("Could not attach the provider request observer")
        capture["sessionIds"].add(session_id)
        await cdp_session.cdp_client.send.Network.enable(
            params={"maxPostDataSize": 10_000_000}, session_id=session_id
        )
    if not capture["sessionIds"]:
        raise RuntimeError("The extension provider request observer is unavailable")
    return [{"installed": True, "requests": capture["requests"]}]


async def _execute_step(
    browser_executor: BrowserToolExecutor,
    step: RouteStep,
) -> dict[str, Any]:
    if step.type == "install_extension":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()

        async def target_infos() -> list[dict[str, Any]]:
            response = await cdp_session.cdp_client.send.Target.getTargets(params={})
            return response.get("targetInfos", [])

        async def extension_login_status(extension_id: str) -> dict[str, Any]:
            return await _evaluate(
                browser_executor,
                """(async () => {
                    if (!globalThis.chrome?.runtime?.sendMessage) {
                        return { ok: false, detail: 'external messaging unavailable' };
                    }
                    const result = await Promise.race([
                        new Promise((resolve) => {
                            try {
                                chrome.runtime.sendMessage(
                                    __EXTENSION_ID__,
                                    { type: 'CHECK_LOGIN' },
                                    {},
                                    (response) => resolve({
                                        status: response?.status ?? null,
                                        error: chrome.runtime.lastError?.message ?? null,
                                    }),
                                );
                            } catch (error) {
                                resolve({
                                    status: null,
                                    error: error?.message || String(error),
                                });
                            }
                        }),
                        new Promise((resolve) => setTimeout(
                            () => resolve({ status: null, error: 'timeout' }),
                            1000,
                        )),
                    ]);
                    return {
                        ok: result.status === 'logged-in',
                        detail: result.error || result.status || 'no response',
                        status: result.status,
                    };
                })()""".replace("__EXTENSION_ID__", json.dumps(extension_id)),
            )

        targets_before_install = await target_infos()
        active_page_before_install = await _page_summary(browser_executor)
        existing_extension_ids = set(INSTALLED_EXTENSION_IDS)
        manifest_extension_id: str | None = None
        try:
            manifest = json.loads(
                (Path(step.value or "") / "manifest.json").read_text(
                    encoding="utf-8"
                )
            )
            manifest_key = manifest.get("key")
            if isinstance(manifest_key, str) and manifest_key:
                digest = hashlib.sha256(base64.b64decode(manifest_key)).digest()[:16]
                manifest_extension_id = "".join(
                    chr(ord("a") + nibble)
                    for byte in digest
                    for nibble in (byte >> 4, byte & 0x0F)
                )
                existing_extension_ids.add(manifest_extension_id)
        except (OSError, ValueError, json.JSONDecodeError):
            pass
        for target in targets_before_install:
            match = re.match(
                r"^chrome-extension://([a-p]{32})(?:/|$)",
                str(target.get("url") or ""),
            )
            if match:
                existing_extension_ids.add(match.group(1))

        for existing_extension_id in sorted(existing_extension_ids):
            login_status = await extension_login_status(existing_extension_id)
            if isinstance(login_status, dict) and login_status.get("ok") is True:
                INSTALLED_EXTENSION_IDS.add(existing_extension_id)
                return {
                    "extensionId": existing_extension_id,
                    "openedTarget": None,
                    "authTransition": {
                        "ok": True,
                        "transition": "already-installed-and-authenticated",
                    },
                    "authTargetRuntime": None,
                    "extensionRuntime": [],
                }

        if manifest_extension_id is None:
            raise RuntimeError(
                "Extension startup verification requires a manifest key"
            )
        extension_id = manifest_extension_id
        INSTALLED_EXTENSION_IDS.add(extension_id)

        # The authenticated app page may have completed its one-time extension
        # handshake check before the unpacked extension finished loading. Reload
        # it before waiting for the extension auth state, so the existing browser
        # session can perform the normal external auth handoff.
        active_url = str(active_page_before_install.get("url") or "")
        auth_url = step.url_contains or ""
        app_origin_prefix = auth_url.removesuffix("/auth")
        if active_url and app_origin_prefix and active_url.startswith(
            app_origin_prefix
        ):
            reload_marker = f"__memex_e2e_auth_reload_{time.time_ns()}"
            scheduled = await _evaluate(
                browser_executor,
                f"""(() => {{
                    window.__memexE2EAuthReloadMarker = {json.dumps(reload_marker)};
                    setTimeout(() => location.reload(), 0);
                    return {{ ok: true, url: location.href }};
                }})()""",
            )
            if not isinstance(scheduled, dict) or scheduled.get("ok") is not True:
                raise RuntimeError(
                    f"Could not schedule authenticated app reload: {scheduled}"
                )
            await asyncio.sleep(0.1)
            await _wait_until(
                lambda: _evaluate(
                    browser_executor,
                    f"""(() => ({{
                        ok: window.__memexE2EAuthReloadMarker !== {json.dumps(reload_marker)} &&
                            document.readyState !== 'loading',
                        detail: document.readyState,
                    }}))()""",
                ),
                timeout_ms=step.timeout_ms,
                description="authenticated app reload for extension handoff",
            )

        last_installation_outcome: dict[str, Any] | None = None

        async def installation_outcome() -> dict[str, Any]:
            nonlocal last_installation_outcome
            auth_target = await _matching_target(
                target_infos,
                step.url_contains or "",
            )
            if auth_target.get("ok") is True:
                last_installation_outcome = {
                    **auth_target,
                    "outcome": "auth-target",
                }
                return last_installation_outcome

            login_status = await extension_login_status(extension_id)
            if isinstance(login_status, dict) and login_status.get("ok") is True:
                last_installation_outcome = {
                    "ok": True,
                    "outcome": "already-authenticated",
                    "status": "logged-in",
                }
                return last_installation_outcome
            detail = (
                login_status.get("detail")
                if isinstance(login_status, dict)
                else "extension login status unavailable"
            )
            last_installation_outcome = {
                "ok": False,
                "detail": detail,
                "loginStatus": login_status,
            }
            return last_installation_outcome

        try:
            initial = await _wait_until(
                installation_outcome,
                timeout_ms=step.timeout_ms,
                description=(
                    "startup-loaded extension to open an auth target or expose an "
                    "already-authenticated runtime"
                ),
            )
        except TimeoutError as error:
            active_page = await _page_summary(browser_executor)
            targets = await target_infos()
            launch_args = browser_session.browser_profile.get_args()
            try:
                browser_command_line = await cdp_session.cdp_client.send.Browser.getBrowserCommandLine(
                    params={}
                )
            except Exception as command_line_error:
                browser_command_line = {
                    "error": str(command_line_error),
                }
            raise TimeoutError(
                f"{error}; final extension auth outcome: "
                f"{last_installation_outcome}; active page: {active_page}; "
                f"browser targets: {targets}; configured launch args: "
                f"{launch_args}; browser command line: {browser_command_line}"
            ) from error
        if initial.get("outcome") == "already-authenticated":
            return {
                "extensionId": extension_id,
                "openedTarget": None,
                "authTransition": {
                    "ok": True,
                    "transition": "already-authenticated",
                },
                "authTargetRuntime": None,
                "extensionRuntime": [],
            }

        target_id = initial["targetId"]

        async def target_diagnostics(
            diagnostic_target_id: str,
        ) -> dict[str, Any]:
            attached_session_id: str | None = None
            try:
                attached = await cdp_session.cdp_client.send.Target.attachToTarget(
                    params={"targetId": diagnostic_target_id, "flatten": True}
                )
                attached_session_id = attached.get("sessionId")
                if not attached_session_id:
                    return {"error": "CDP did not return an attached target session"}

                diagnostic_expression = """(async () => {
                            const hasDocument = typeof document !== 'undefined';
                            let checkLogin = null;
                            if (hasDocument) {
                                checkLogin = await Promise.race([
                                    new Promise((resolve) => {
                                    try {
                                        chrome.runtime.sendMessage(
                                            __EXTENSION_ID__,
                                            { type: 'CHECK_LOGIN' },
                                            {},
                                            (response) => resolve({
                                                response: response == null
                                                    ? null
                                                    : {
                                                          status: response.status ?? null,
                                                          message: response.message ?? null,
                                                          hasSession:
                                                              response.session != null,
                                                      },
                                                error: chrome.runtime.lastError?.message ?? null,
                                            }),
                                        );
                                    } catch (error) {
                                        resolve({
                                            response: null,
                                            error: error?.message || String(error),
                                        });
                                    }
                                    }),
                                    new Promise((resolve) => setTimeout(
                                        () => resolve({
                                            response: null,
                                            error: 'CHECK_LOGIN callback timed out',
                                        }),
                                        2000,
                                    )),
                                ]);
                            }
                            return {
                                url: globalThis.location?.href || null,
                                title: hasDocument ? document.title : null,
                                readyState: hasDocument ? document.readyState : null,
                                bodyText: hasDocument
                                    ? (document.body?.innerText || '')
                                          .replace(/\\s+/g, ' ')
                                          .trim()
                                          .slice(0, 2000)
                                    : null,
                                extensionMarkerPresent: hasDocument
                                    ? [
                                          'memex-installed',
                                          'memex-in-page-ui-host',
                                          'memex-in-page-ui-container',
                                      ].some((id) => document.getElementById(id) != null)
                                    : null,
                                extensionId: globalThis.chrome?.runtime?.id || null,
                                checkLogin,
                                externalMessageListenerReady:
                                    globalThis.chrome?.runtime?.onMessageExternal
                                        ?.hasListeners?.() ?? null,
                                runtimeMessageListenerReady:
                                    globalThis.chrome?.runtime?.onMessage
                                        ?.hasListeners?.() ?? null,
                            };
                        })()""".replace(
                    "__EXTENSION_ID__", json.dumps(extension_id)
                )
                evaluated = await cdp_session.cdp_client.send.Runtime.evaluate(
                    params={
                        "expression": diagnostic_expression,
                        "returnByValue": True,
                        "awaitPromise": True,
                    },
                    session_id=attached_session_id,
                )
                return evaluated.get("result", {}).get("value", {})
            except Exception as error:
                return {"error": str(error)}
            finally:
                if attached_session_id:
                    try:
                        await cdp_session.cdp_client.send.Target.detachFromTarget(
                            params={"sessionId": attached_session_id}
                        )
                    except Exception:
                        pass

        initial_extension_targets = []
        for target in await target_infos():
            if target.get("type") != "service_worker":
                continue
            diagnostic_target_id = target.get("targetId")
            if not diagnostic_target_id:
                continue
            initial_extension_targets.append(
                {
                    "targetId": diagnostic_target_id,
                    "type": target.get("type"),
                    "url": target.get("url"),
                    "title": target.get("title"),
                }
            )

        async def transitioned_target() -> dict[str, Any]:
            login_status = await extension_login_status(extension_id)
            if isinstance(login_status, dict) and login_status.get("ok") is True:
                return {
                    "ok": True,
                    "targetId": target_id,
                    "transition": "authenticated-while-auth-target-open",
                }

            targets = await target_infos()
            target = next(
                (item for item in targets if item.get("targetId") == target_id),
                None,
            )
            if target is None:
                return {
                    "ok": True,
                    "targetId": target_id,
                    "transition": "closed",
                }
            url = str(target.get("url", ""))
            return {
                "ok": step.url_contains not in url,
                "targetId": target_id,
                "transition": "navigated",
                "url": url,
                "title": target.get("title"),
            }

        try:
            transition = await _wait_until(
                transitioned_target,
                timeout_ms=min(step.timeout_ms, 10_000),
                description=f"extension-opened target to leave {step.url_contains}",
            )
        except TimeoutError as error:
            active_page = await _page_summary(browser_executor)
            targets = await target_infos()
            diagnostics = []
            for target in targets:
                if target.get("type") not in {"page", "service_worker"}:
                    continue
                target_id_for_diagnostics = target.get("targetId")
                if not target_id_for_diagnostics:
                    continue
                diagnostics.append(
                    {
                        "target": {
                            "targetId": target_id_for_diagnostics,
                            "type": target.get("type"),
                            "url": target.get("url"),
                            "title": target.get("title"),
                        },
                        "runtime": await target_diagnostics(
                            target_id_for_diagnostics
                        ),
                    }
                )
            raise TimeoutError(
                f"{error}; active page: {active_page}; "
                f"initial extension targets: {initial_extension_targets}; "
                f"browser target diagnostics: {diagnostics}"
            ) from error
        return {
            "extensionId": extension_id,
            "openedTarget": initial,
            "authTransition": transition,
            "authTargetRuntime": None,
            "extensionRuntime": [],
        }

    if step.type == "upload_file":
        file_path = Path(step.value or "").resolve(strict=True)
        if not file_path.is_file():
            raise RuntimeError(f"Upload path is not a file: {file_path}")
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        selector = step.selector or 'input[type="file"]'
        evaluated = await cdp_session.cdp_client.send.Runtime.evaluate(
            params={
                "expression": f"document.querySelector({json.dumps(selector)})",
                "objectGroup": "openhands-browser-route-upload",
                "returnByValue": False,
                "awaitPromise": True,
            },
            session_id=cdp_session.session_id,
        )
        remote_object = evaluated.get("result", {})
        object_id = remote_object.get("objectId")
        if not object_id or remote_object.get("subtype") == "null":
            raise RuntimeError(f"No file input matches selector {selector}")
        await cdp_session.cdp_client.send.DOM.setFileInputFiles(
            params={"files": [str(file_path)], "objectId": object_id},
            session_id=cdp_session.session_id,
        )
        return {"selector": selector, "file": file_path.name}

    if step.type == "reset_browser_state":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        origin = str(step.url or "").rstrip("/")
        if not re.fullmatch(r"https?://[^/]+", origin):
            raise RuntimeError(
                f"reset_browser_state requires an HTTP(S) origin, received {origin!r}"
            )
        await cdp_session.cdp_client.send.Network.enable(
            params={},
            session_id=cdp_session.session_id,
        )
        await cdp_session.cdp_client.send.Network.clearBrowserCookies(
            params={},
            session_id=cdp_session.session_id,
        )
        await cdp_session.cdp_client.send.Storage.clearDataForOrigin(
            params={"origin": origin, "storageTypes": "all"},
            session_id=cdp_session.session_id,
        )
        return {"origin": origin, "cleared": True}

    if step.type == "navigate":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        await _configure_fresh_app_loading(browser_executor)
        await _install_boot_diagnostics(browser_executor)
        frame_tree_before = await cdp_session.cdp_client.send.Page.getFrameTree(
            params={},
            session_id=cdp_session.session_id,
        )
        loader_id_before = (
            frame_tree_before.get("frameTree", {}).get("frame", {}).get("loaderId")
        )
        destination = step.url or ""
        scheduled = await _evaluate(
            browser_executor,
            f"""(() => {{
                setTimeout(() => location.assign({json.dumps(destination)}), 0);
                return {{ ok: true, url: location.href }};
            }})()""",
        )
        if not isinstance(scheduled, dict) or scheduled.get("ok") is not True:
            raise RuntimeError(f"Could not schedule page navigation: {scheduled}")

        async def document_loader_changed() -> dict[str, Any]:
            frame_tree = await cdp_session.cdp_client.send.Page.getFrameTree(
                params={},
                session_id=cdp_session.session_id,
            )
            loader_id = (
                frame_tree.get("frameTree", {}).get("frame", {}).get("loaderId")
            )
            return {
                "ok": bool(loader_id and loader_id != loader_id_before),
                "detail": f"loaderId={loader_id or 'unavailable'}",
                "loaderId": loader_id,
            }

        await asyncio.sleep(0.25)
        await _wait_until(
            document_loader_changed,
            timeout_ms=step.timeout_ms,
            description="page navigation",
        )
        activated_target_id = await _activate_current_page_target(browser_executor)
        await asyncio.sleep(0.25)
        return {
            "navigation": f"Navigated to: {destination}",
            "activatedTargetId": activated_target_id,
        }

    if step.type == "reload":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        await _configure_fresh_app_loading(browser_executor)
        await _install_boot_diagnostics(browser_executor)
        current_location = await _evaluate(
            browser_executor,
            "(() => ({ ok: true, url: location.href }))()",
        )
        current_url = (
            current_location.get("url")
            if isinstance(current_location, dict)
            else None
        )
        if not isinstance(current_url, str) or not current_url:
            raise RuntimeError("Could not resolve the current URL for reload")
        frame_tree_before = await cdp_session.cdp_client.send.Page.getFrameTree(
            params={},
            session_id=cdp_session.session_id,
        )
        loader_id_before = (
            frame_tree_before.get("frameTree", {}).get("frame", {}).get("loaderId")
        )
        if not loader_id_before:
            raise RuntimeError("Could not resolve the current document loader")
        scheduled = await _evaluate(
            browser_executor,
            """(() => {
                setTimeout(() => location.reload(), 0);
                return { ok: true, url: location.href };
            })()""",
        )
        if not isinstance(scheduled, dict) or scheduled.get("ok") is not True:
            raise RuntimeError(f"Could not schedule page reload: {scheduled}")

        async def document_loader_changed() -> dict[str, Any]:
            frame_tree = await cdp_session.cdp_client.send.Page.getFrameTree(
                params={},
                session_id=cdp_session.session_id,
            )
            loader_id = (
                frame_tree.get("frameTree", {}).get("frame", {}).get("loaderId")
            )
            return {
                "ok": bool(loader_id and loader_id != loader_id_before),
                "detail": f"loaderId={loader_id or 'unavailable'}",
                "loaderId": loader_id,
            }

        # Runtime evaluation can remain pending while a document execution
        # context is being replaced. Prove the reload through the page loader
        # identity instead, then let the following route oracle decide when
        # the new document is ready for interaction.
        await asyncio.sleep(0.25)
        await _wait_until(
            document_loader_changed,
            timeout_ms=step.timeout_ms,
            description="page reload",
        )
        await asyncio.sleep(0.25)
        return {"reloaded": True, "url": current_url}

    if step.type in {"wait_for", "wait_for_any"}:
        selector = json.dumps(step.selector)
        require_exactly_one = step.type == "wait_for"

        async def find_visible_target() -> dict[str, Any]:
            value = await _evaluate(
                browser_executor,
                f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                const transientModuleLoadFailure = (
                    window.__uiE2eRouteDiagnostics?.pageErrors || []
                ).some((error) => String(error?.message || '').includes(
                    'Failed to fetch dynamically imported module'
                ));
                return {{
                    ok: visible.length {'===' if require_exactly_one else '>='} 1,
                    detail: `matched ${{visible.length}} visible of ${{nodes.length}} total`,
                    transientModuleLoadFailure,
                }};
                }})()""",
            )
            if (
                isinstance(value, dict)
                and value.get("transientModuleLoadFailure") is True
            ):
                raise TransientModuleLoadFailure
            return value if isinstance(value, dict) else {"ok": False}

        try:
            value = await _wait_until(
                find_visible_target,
                timeout_ms=step.timeout_ms,
                description=(
                    f"one visible element matching {step.selector}"
                    if require_exactly_one
                    else f"one or more visible elements matching {step.selector}"
                ),
            )
        except TransientModuleLoadFailure:
            await _reload_after_transient_module_failure(
                browser_executor,
                timeout_ms=step.timeout_ms,
            )
            value = await _wait_until(
                find_visible_target,
                timeout_ms=step.timeout_ms,
                description=(
                    f"one visible element matching {step.selector} after module reload"
                    if require_exactly_one
                    else (
                        "one or more visible elements matching "
                        f"{step.selector} after module reload"
                    )
                ),
            )
        except TimeoutError as error:
            try:
                extension_diagnostics = await asyncio.wait_for(
                    _extension_runtime_diagnostics(browser_executor),
                    timeout=5,
                )
            except Exception as diagnostics_error:
                extension_diagnostics = [
                    {
                        "diagnosticsError": str(diagnostics_error)
                        or type(diagnostics_error).__name__
                    }
                ]
            raise TimeoutError(
                f"{error}; extension runtime diagnostics: {extension_diagnostics}"
            ) from error
        return {"matched": value.get("detail")}

    if step.type == "wait_for_absent":
        selector = json.dumps(step.selector)
        value = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                return {{ ok: visible.length === 0, detail: `matched ${{visible.length}} visible` }};
                }})()""",
            ),
            timeout_ms=step.timeout_ms,
            description=f"no visible element matching {step.selector}",
        )
        return {"absent": step.selector, "detail": value.get("detail")}

    if step.type == "hover":
        selector = json.dumps(step.selector)
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                const element = visible[0];
                element.scrollIntoView({{ block: 'center', inline: 'center' }});
                const rect = element.getBoundingClientRect();
                const eventInit = {{
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    clientX: rect.left + rect.width / 2,
                    clientY: rect.top + rect.height / 2,
                }};
                element.dispatchEvent(new MouseEvent('mouseover', eventInit));
                element.dispatchEvent(new MouseEvent('mousemove', eventInit));
                return {{ ok: true, tag: element.tagName.toLowerCase() }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Expected one enabled visible element matching {step.selector}, found {count}"
            )
        return {"tag": value.get("tag")}

    if step.type == "click":
        # Activating a target can dispatch focus/blur events that move or close
        # transient UI. Do it before resolving the element's coordinates so the
        # subsequent mouse event cannot target stale geometry.
        await _activate_current_page_target(browser_executor)
        selector = json.dumps(step.selector)
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                const element = visible[0];
                element.scrollIntoView({{ block: 'center', inline: 'center' }});
                const rect = element.getBoundingClientRect();
                return {{
                    ok: true,
                    tag: element.tagName.toLowerCase(),
                    x: rect.left + rect.width / 2,
                    y: rect.top + rect.height / 2,
                }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Expected one enabled visible element matching {step.selector}, found {count}"
            )
        x = value.get("x")
        y = value.get("y")
        if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
            raise RuntimeError(f"Could not resolve click coordinates for {step.selector}")

        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        for params in (
            {"type": "mouseMoved", "x": x, "y": y},
            {
                "type": "mousePressed",
                "x": x,
                "y": y,
                "button": "left",
                "buttons": 1,
                "clickCount": 1,
            },
            {
                "type": "mouseReleased",
                "x": x,
                "y": y,
                "button": "left",
                "buttons": 0,
                "clickCount": 1,
            },
        ):
            await cdp_session.cdp_client.send.Input.dispatchMouseEvent(
                params=params,
                session_id=cdp_session.session_id,
            )
        return {"tag": value.get("tag")}

    if step.type == "click_text":
        selector = json.dumps(step.selector)
        expected_text = json.dumps(step.value)

        async def find_exact_text_target() -> dict[str, Any]:
            return await _evaluate(
                browser_executor,
                f"""(() => {{
                    const normalize = (value) => (value || '').replace(/\\s+/g, ' ').trim();
                    const nodes = [];
                    const visit = (root) => {{
                        nodes.push(...root.querySelectorAll({selector}));
                        for (const element of root.querySelectorAll('*')) {{
                            if (element.shadowRoot) visit(element.shadowRoot);
                        }}
                    }};
                    visit(document);
                    const visible = nodes.filter((element) => {{
                        const style = getComputedStyle(element);
                        const rect = element.getBoundingClientRect();
                        return !element.disabled &&
                            normalize(element.innerText || element.textContent) === normalize({expected_text}) &&
                            style.display !== 'none' && style.visibility !== 'hidden' &&
                            Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                    }});
                    return {{ ok: visible.length === 1, count: visible.length }};
                }})()""",
            )

        found = await _wait_until(
            find_exact_text_target,
            timeout_ms=step.timeout_ms,
            description=f"one visible {step.selector!r} with text {step.value!r}",
        )
        if found.get("count") != 1:
            raise RuntimeError(
                f"Expected one visible {step.selector!r} with text {step.value!r}, "
                f"found {found.get('count', 'unknown')}"
            )
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const normalize = (value) => (value || '').replace(/\\s+/g, ' ').trim();
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled &&
                        normalize(element.innerText || element.textContent) === normalize({expected_text}) &&
                        style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                visible[0].scrollIntoView({{ block: 'center', inline: 'center' }});
                visible[0].click();
                return {{ ok: true, tag: visible[0].tagName.toLowerCase() }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Text target {step.value!r} changed before click; found {count}"
            )
        return {"tag": value.get("tag"), "text": step.value}

    if step.type == "ensure_visible_by_clicking":
        trigger_selector = json.dumps(step.selector)
        target_selector = json.dumps(step.value)
        value = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"""(() => {{
                    const visible = (selector) => {{
                        const nodes = [];
                        const visit = (root) => {{
                            nodes.push(...root.querySelectorAll(selector));
                            for (const element of root.querySelectorAll('*')) {{
                                if (element.shadowRoot) visit(element.shadowRoot);
                            }}
                        }};
                        visit(document);
                        return nodes.filter((element) => {{
                            const style = getComputedStyle(element);
                            const rect = element.getBoundingClientRect();
                            return !element.disabled && style.display !== 'none' &&
                                style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                                rect.width > 0 && rect.height > 0;
                        }});
                    }};
                    const targets = visible({target_selector});
                    if (targets.length === 1) {{
                        return {{ ok: true, detail: 'target visible' }};
                    }}
                    const triggers = visible({trigger_selector});
                    if (triggers.length === 1) {{
                        const now = Date.now();
                        const lastClick = Number(globalThis.__uiE2eEnsureVisibleLastClick || 0);
                        if (now - lastClick >= 500) {{
                            globalThis.__uiE2eEnsureVisibleLastClick = now;
                            triggers[0].scrollIntoView({{ block: 'center', inline: 'center' }});
                            triggers[0].click();
                        }}
                    }}
                    return {{
                        ok: false,
                        detail: `target ${{targets.length}}, trigger ${{triggers.length}}`,
                    }};
                }})()""",
            ),
            timeout_ms=step.timeout_ms,
            description=f"{step.value} after clicking {step.selector}",
        )
        return {"matched": value.get("detail")}

    if step.type == "click_if_visible":
        if step.url_contains:
            current_location = await _evaluate(
                browser_executor,
                "(() => ({ url: location.href }))()",
            )
            current_url = (
                current_location.get("url", "")
                if isinstance(current_location, dict)
                else ""
            )
            if step.url_contains not in current_url:
                return {
                    "clicked": False,
                    "matched": 0,
                    "skippedForUrl": current_url,
                }
        selector = json.dumps(step.selector)

        async def find_visible() -> dict[str, Any]:
            return await _evaluate(
                browser_executor,
                f"""(() => {{
                    const nodes = [];
                    const visit = (root) => {{
                        nodes.push(...root.querySelectorAll({selector}));
                        for (const element of root.querySelectorAll('*')) {{
                            if (element.shadowRoot) visit(element.shadowRoot);
                        }}
                    }};
                    visit(document);
                    const visible = nodes.filter((element) => {{
                        const style = getComputedStyle(element);
                        const rect = element.getBoundingClientRect();
                        return !element.disabled && style.display !== 'none' &&
                            style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                            rect.width > 0 && rect.height > 0;
                    }});
                    return {{ ok: visible.length > 0, count: visible.length }};
                }})()""",
            )

        try:
            found = await _wait_until(
                find_visible,
                timeout_ms=step.timeout_ms,
                description=f"an optional visible element matching {step.selector}",
            )
        except TimeoutError:
            return {"clicked": False, "matched": 0}

        if found.get("count") != 1:
            raise RuntimeError(
                f"Expected at most one enabled visible element matching {step.selector}, "
                f"found {found.get('count', 'unknown')}"
            )

        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                visible[0].scrollIntoView({{ block: 'center', inline: 'center' }});
                const tag = visible[0].tagName.toLowerCase();
                const element = visible[0];
                setTimeout(() => element.click(), 0);
                return {{ ok: true, tag }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            return {"clicked": False, "matched": count, "changedBeforeClick": True}
        return {"clicked": True, "matched": 1, "tag": value.get("tag")}

    if step.type == "click_text_if_visible":
        if step.url_contains:
            for attempt in range(3):
                try:
                    current_location = await _evaluate(
                        browser_executor,
                        "(() => ({ url: location.href }))()",
                    )
                    break
                except Exception as error:
                    if attempt == 2 or "Inspected target navigated or closed" not in str(error):
                        raise
                    await asyncio.sleep(0.2)
            current_url = (
                current_location.get("url", "")
                if isinstance(current_location, dict)
                else ""
            )
            if step.url_contains not in current_url:
                return {
                    "clicked": False,
                    "matched": 0,
                    "skippedForUrl": current_url,
                }
        expected_text = json.dumps(step.value)

        async def find_text_button() -> dict[str, Any]:
            return await _evaluate(
                browser_executor,
                f"""(() => {{
                    const normalize = (value) => (value || '').replace(/\\s+/g, ' ').trim();
                    const nodes = [];
                    const visit = (root) => {{
                        nodes.push(...root.querySelectorAll('button, [role="button"]'));
                        for (const element of root.querySelectorAll('*')) {{
                            if (element.shadowRoot) visit(element.shadowRoot);
                        }}
                    }};
                    visit(document);
                    const visible = nodes.filter((element) => {{
                        const style = getComputedStyle(element);
                        const rect = element.getBoundingClientRect();
                        return !element.disabled &&
                            normalize(element.innerText || element.textContent) === normalize({expected_text}) &&
                            style.display !== 'none' && style.visibility !== 'hidden' &&
                            Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                    }});
                    return {{ ok: visible.length > 0, count: visible.length }};
                }})()""",
            )

        try:
            found = await _wait_until(
                find_text_button,
                timeout_ms=step.timeout_ms,
                description=f"an optional visible button with text {step.value!r}",
            )
        except TimeoutError:
            return {"clicked": False, "matched": 0}

        if found.get("count") != 1:
            raise RuntimeError(
                f"Expected at most one enabled visible button with text {step.value!r}, "
                f"found {found.get('count', 'unknown')}"
            )

        value = await _evaluate(
            browser_executor,
            f"""(async () => {{
                const normalize = (value) => (value || '').replace(/\\s+/g, ' ').trim();
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll('button, [role="button"]'));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled &&
                        normalize(element.innerText || element.textContent) === normalize({expected_text}) &&
                        style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                visible[0].scrollIntoView({{ block: 'center', inline: 'center' }});
                const tag = visible[0].tagName.toLowerCase();
                const element = visible[0];
                setTimeout(() => element.click(), 0);
                return {{ ok: true, tag }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Optional button with text {step.value!r} changed before click; found {count}"
            )
        return {"clicked": True, "matched": 1, "tag": value.get("tag")}

    if step.type == "ensure_pressed":
        selector = json.dumps(step.selector)
        value = await _evaluate(
            browser_executor,
            f"""(async () => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                const element = visible[0];
                if (element.getAttribute('aria-pressed') === 'true') {{
                    return {{ ok: true, changed: false, tag: element.tagName.toLowerCase() }};
                }}
                element.scrollIntoView({{ block: 'center', inline: 'center' }});
                element.click();
                return {{ ok: true, changed: true, tag: element.tagName.toLowerCase() }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Expected one enabled visible element matching {step.selector}, found {count}"
            )
        pressed = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"""(() => {{
                    const nodes = [];
                    const visit = (root) => {{
                        nodes.push(...root.querySelectorAll({selector}));
                        for (const element of root.querySelectorAll('*')) {{
                            if (element.shadowRoot) visit(element.shadowRoot);
                        }}
                    }};
                    visit(document);
                    const pressed = nodes.filter((element) =>
                        element.getAttribute('aria-pressed') === 'true'
                    );
                    return {{ ok: pressed.length === 1, detail: `pressed ${{pressed.length}} of ${{nodes.length}} total` }};
                }})()""",
            ),
            timeout_ms=step.timeout_ms,
            description=f"one pressed element matching {step.selector}",
        )
        return {
            "tag": value.get("tag"),
            "changed": value.get("changed"),
            "pressed": pressed.get("detail"),
        }

    if step.type == "wait_for_target_url":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()

        async def matching_targets() -> dict[str, Any]:
            response = await cdp_session.cdp_client.send.Target.getTargets(
                params={},
                session_id=cdp_session.session_id,
            )
            targets = [
                {
                    "targetId": target.get("targetId"),
                    "type": target.get("type"),
                    "url": target.get("url"),
                    "title": target.get("title"),
                }
                for target in response.get("targetInfos", [])
                if step.url_contains in str(target.get("url", ""))
            ]
            return {
                "ok": len(targets) > 0,
                "detail": f"matched {len(targets)} browser targets",
                "targets": targets,
            }

        value = await _wait_until(
            matching_targets,
            timeout_ms=step.timeout_ms,
            description=f"browser target URL containing {step.url_contains}",
        )
        return {"targets": value.get("targets", [])}

    if step.type == "wait_for_target_url_any":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        allowed_urls = [
            value.strip() for value in (step.value or "").split(",") if value.strip()
        ]
        if not allowed_urls:
            raise RuntimeError("wait_for_target_url_any requires allowed URL values")

        async def matching_targets() -> dict[str, Any]:
            response = await cdp_session.cdp_client.send.Target.getTargets(
                params={},
                session_id=cdp_session.session_id,
            )
            targets = [
                {
                    "targetId": target.get("targetId"),
                    "type": target.get("type"),
                    "url": target.get("url"),
                    "title": target.get("title"),
                }
                for target in response.get("targetInfos", [])
                if any(
                    allowed in str(target.get("url", "")) for allowed in allowed_urls
                )
            ]
            return {
                "ok": len(targets) > 0,
                "detail": f"matched {len(targets)} browser targets",
                "targets": targets,
            }

        value = await _wait_until(
            matching_targets,
            timeout_ms=step.timeout_ms,
            description=f"browser target URL containing one of {allowed_urls}",
        )
        return {"targets": value.get("targets", [])}

    if step.type == "wait_for_target_transition":
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()

        async def target_infos() -> list[dict[str, Any]]:
            response = await cdp_session.cdp_client.send.Target.getTargets(
                params={},
                session_id=cdp_session.session_id,
            )
            return response.get("targetInfos", [])

        initial = await _wait_until(
            lambda: _matching_target(target_infos, step.url_contains or ""),
            timeout_ms=step.timeout_ms,
            description=f"browser target URL containing {step.url_contains}",
        )
        target_id = initial["targetId"]

        async def transitioned_target() -> dict[str, Any]:
            targets = await target_infos()
            target = next(
                (item for item in targets if item.get("targetId") == target_id),
                None,
            )
            if target is None:
                return {
                    "ok": True,
                    "targetId": target_id,
                    "transition": "closed",
                }
            url = str(target.get("url", ""))
            return {
                "ok": step.url_contains not in url,
                "targetId": target_id,
                "transition": "navigated",
                "url": url,
                "title": target.get("title"),
            }

        value = await _wait_until(
            transitioned_target,
            timeout_ms=step.timeout_ms,
            description=f"browser target to leave {step.url_contains}",
        )
        return value

    if step.type == "wait_for_url":
        expected = json.dumps(step.url_contains)
        value = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"(() => ({{ ok: location.href.includes({expected}), url: location.href }}))()",
            ),
            timeout_ms=step.timeout_ms,
            description=f"current URL containing {step.url_contains}",
        )
        return {"url": value.get("url")}

    if step.type == "fill":
        selector = json.dumps(step.selector)
        input_value = step.value or ""
        await _activate_current_page_target(browser_executor)
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                const element = visible[0];
                element.focus();
                if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {{
                    element.select();
                }} else if (element.isContentEditable) {{
                    const selection = getSelection();
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    selection?.removeAllRanges();
                    selection?.addRange(range);
                }} else {{
                    return {{ ok: false, error: 'element is not editable' }};
                }}
                return {{ ok: true }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            detail = value if isinstance(value, dict) else {"value": value}
            raise RuntimeError(f"Could not fill {step.selector}: {detail}")
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()
        if input_value:
            # Insert the complete value in one browser operation. The native
            # setter and bubbling input event below synchronize controlled
            # React fields without paying one CDP round trip per character.
            await cdp_session.cdp_client.send.Input.insertText(
                params={"text": input_value},
                session_id=cdp_session.session_id,
            )
        else:
            backspace = {
                "key": "Backspace",
                "code": "Backspace",
                "windowsVirtualKeyCode": 8,
                "nativeVirtualKeyCode": 8,
            }
            await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
                params={"type": "rawKeyDown", **backspace},
                session_id=cdp_session.session_id,
            )
            await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
                params={"type": "keyUp", **backspace},
                session_id=cdp_session.session_id,
            )
        await asyncio.sleep(0.1)
        rendered_value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const element of root.querySelectorAll('*')) {{
                        if (element.shadowRoot) visit(element.shadowRoot);
                    }}
                }};
                visit(document);
                const element = nodes.find((candidate) => {{
                    const style = getComputedStyle(candidate);
                    const rect = candidate.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                if (!element) return null;
                return 'value' in element ? element.value : element.textContent;
            }})()""",
        )
        if rendered_value != input_value:
            rendered_value = await _evaluate(
                browser_executor,
                f"""(() => {{
                    const nodes = [];
                    const visit = (root) => {{
                        nodes.push(...root.querySelectorAll({selector}));
                        for (const candidate of root.querySelectorAll('*')) {{
                            if (candidate.shadowRoot) visit(candidate.shadowRoot);
                        }}
                    }};
                    visit(document);
                    const element = nodes.find((candidate) => {{
                        const style = getComputedStyle(candidate);
                        const rect = candidate.getBoundingClientRect();
                        return style.display !== 'none' && style.visibility !== 'hidden' &&
                            Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                    }});
                    const prototype = element instanceof HTMLInputElement
                        ? HTMLInputElement.prototype
                        : element instanceof HTMLTextAreaElement
                          ? HTMLTextAreaElement.prototype
                          : null;
                    const setter = prototype
                        ? Object.getOwnPropertyDescriptor(prototype, 'value')?.set
                        : null;
                    if (!element || !setter) return null;
                    setter.call(element, {json.dumps(input_value)});
                    element.dispatchEvent(new InputEvent('input', {{
                        bubbles: true,
                        inputType: 'insertText',
                        data: {json.dumps(input_value)},
                    }}));
                    element.dispatchEvent(new Event('change', {{ bubbles: true }}));
                    return element.value;
                }})()""",
            )
            await asyncio.sleep(0.1)
        if rendered_value != input_value:
            raise RuntimeError(
                f"Could not fill {step.selector}: expected {len(input_value)} characters, "
                f"rendered {len(rendered_value) if isinstance(rendered_value, str) else 'none'}"
            )
        # React-controlled native inputs keep an internal value tracker. CDP
        # character insertion can update the rendered value without advancing
        # the component's draft state, so notify it through the native setter
        # and a bubbling input event. Textareas/contenteditable fields already
        # receive the required browser events from the character dispatch.
        await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const candidate of root.querySelectorAll('*')) {{
                        if (candidate.shadowRoot) visit(candidate.shadowRoot);
                    }}
                }};
                visit(document);
                const element = nodes.find((candidate) => {{
                    const style = getComputedStyle(candidate);
                    const rect = candidate.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                const prototype = element instanceof HTMLInputElement
                    ? HTMLInputElement.prototype
                    : element instanceof HTMLTextAreaElement
                      ? HTMLTextAreaElement.prototype
                      : null;
                if (!prototype) return false;
                const setter = Object.getOwnPropertyDescriptor(
                    prototype,
                    'value',
                )?.set;
                if (!setter) return false;
                setter.call(element, {json.dumps(input_value)});
                element.dispatchEvent(new InputEvent('input', {{
                    bubbles: true,
                    inputType: 'insertText',
                    data: {json.dumps(input_value)},
                }}));
                return true;
            }})()""",
        )
        await asyncio.sleep(0.1)
        controlled_value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = [];
                const visit = (root) => {{
                    nodes.push(...root.querySelectorAll({selector}));
                    for (const candidate of root.querySelectorAll('*')) {{
                        if (candidate.shadowRoot) visit(candidate.shadowRoot);
                    }}
                }};
                visit(document);
                const element = nodes.find((candidate) => {{
                    const style = getComputedStyle(candidate);
                    const rect = candidate.getBoundingClientRect();
                    return style.display !== 'none' && style.visibility !== 'hidden' &&
                        Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
                }});
                if (!element) return null;
                const reactPropsKey = Object.keys(element).find((key) => key.startsWith('__reactProps$'));
                return reactPropsKey ? element[reactPropsKey]?.value ?? null : null;
            }})()""",
        )
        return {"length": len(input_value), "controlledValue": controlled_value}

    if step.type == "assert_text_absent":
        expected_text = step.value or ""
        text_container_selector = json.dumps(step.text_container_selector)
        value = await _evaluate(
            browser_executor,
            fr"""(() => {{
                const expected = {json.dumps(expected_text)};
                const roots = [document];
                for (let index = 0; index < roots.length; index += 1) {{
                    for (const element of roots[index].querySelectorAll('*')) {{
                        if (element.shadowRoot) roots.push(element.shadowRoot);
                    }}
                }}
                const textContainerSelector = {text_container_selector};
                const textRoots = textContainerSelector
                    ? roots.flatMap((root) => Array.from(root.querySelectorAll(textContainerSelector)))
                    : roots;
                if (textRoots.length === 0) {{
                    return {{ ok: false, expected, detail: `no text containers matching ${{textContainerSelector}}` }};
                }}
                const textChunks = [];
                for (const root of textRoots) {{
                    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                    while (walker.nextNode()) {{
                        const parent = walker.currentNode.parentElement;
                        if (!parent) continue;
                        const style = getComputedStyle(parent);
                        const rect = parent.getBoundingClientRect();
                        if (
                            style.display !== 'none' &&
                            style.visibility !== 'hidden' &&
                            Number(style.opacity) > 0 &&
                            rect.width > 0 &&
                            rect.height > 0
                        ) {{
                            textChunks.push(walker.currentNode.textContent || '');
                        }}
                    }}
                }}
                const text = textChunks.join(' ').replace(/\s+/g, ' ');
                return {{ ok: !text.includes(expected), expected, detail: `visible text length ${{text.length}}` }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            detail = value.get("detail") if isinstance(value, dict) else ""
            raise RuntimeError(f"Unexpected visible text: {expected_text}; {detail}")
        return {"absent": expected_text}

    if step.type == "press_chord":
        chord = step.value or ""
        parts = [part.strip() for part in chord.split("+") if part.strip()]
        if not parts:
            raise RuntimeError("Keyboard chord cannot be empty")

        modifier_aliases = {
            "alt": ("Alt", "AltLeft", 18, 1),
            "option": ("Alt", "AltLeft", 18, 1),
            "ctrl": ("Control", "ControlLeft", 17, 2),
            "control": ("Control", "ControlLeft", 17, 2),
            "cmd": ("Meta", "MetaLeft", 91, 4),
            "command": ("Meta", "MetaLeft", 91, 4),
            "meta": ("Meta", "MetaLeft", 91, 4),
            "shift": ("Shift", "ShiftLeft", 16, 8),
        }
        modifier_parts = []
        primary_parts = []
        for part in parts:
            modifier = modifier_aliases.get(part.lower())
            if modifier is None:
                primary_parts.append(part)
            else:
                modifier_parts.append(modifier)
        if len(primary_parts) != 1:
            raise RuntimeError(
                f"Keyboard chord must contain exactly one non-modifier key, received {chord!r}"
            )

        primary_name = primary_parts[0]
        named_keys = {
            "enter": ("Enter", "Enter", 13),
            "escape": ("Escape", "Escape", 27),
            "esc": ("Escape", "Escape", 27),
            "space": (" ", "Space", 32),
            "tab": ("Tab", "Tab", 9),
            "backspace": ("Backspace", "Backspace", 8),
            "delete": ("Delete", "Delete", 46),
            "arrowup": ("ArrowUp", "ArrowUp", 38),
            "arrowdown": ("ArrowDown", "ArrowDown", 40),
            "arrowleft": ("ArrowLeft", "ArrowLeft", 37),
            "arrowright": ("ArrowRight", "ArrowRight", 39),
        }
        named_key = named_keys.get(primary_name.lower())
        if named_key is not None:
            primary_key, primary_code, virtual_key = named_key
        elif len(primary_name) == 1 and primary_name.isalpha():
            primary_key = (
                primary_name.upper()
                if any(modifier[0] == "Shift" for modifier in modifier_parts)
                else primary_name.lower()
            )
            primary_code = f"Key{primary_name.upper()}"
            virtual_key = ord(primary_name.upper())
        elif len(primary_name) == 1 and primary_name.isdigit():
            primary_key = primary_name
            primary_code = f"Digit{primary_name}"
            virtual_key = ord(primary_name)
        else:
            raise RuntimeError(f"Unsupported keyboard chord key {primary_name!r}")

        await _evaluate(
            browser_executor,
            """(() => {
                if (window.__uiE2eKeyEventCapture) {
                    window.removeEventListener('keydown', window.__uiE2eKeyEventCapture, true);
                    window.removeEventListener('keyup', window.__uiE2eKeyEventCapture, true);
                }
                window.__uiE2eLastKeyEvents = [];
                window.__uiE2eKeyEventCapture = (event) => window.__uiE2eLastKeyEvents.push({
                    type: event.type,
                    key: event.key || null,
                    code: event.code || null,
                    altKey: event.altKey,
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                    shiftKey: event.shiftKey,
                    defaultPrevented: event.defaultPrevented,
                });
                window.addEventListener('keydown', window.__uiE2eKeyEventCapture, true);
                window.addEventListener('keyup', window.__uiE2eKeyEventCapture, true);
                return true;
            })()""",
        )
        await browser_executor._ensure_initialized()
        browser_session = browser_executor._server.browser_session
        if browser_session is None:
            raise RuntimeError("OpenHands browser session is not active")
        cdp_session = await browser_session.get_or_create_cdp_session()

        active_modifiers = 0
        for key_name, key_code, key_virtual, modifier_bit in modifier_parts:
            active_modifiers |= modifier_bit
            await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
                params={
                    "type": "rawKeyDown",
                    "key": key_name,
                    "code": key_code,
                    "windowsVirtualKeyCode": key_virtual,
                    "nativeVirtualKeyCode": key_virtual,
                    "modifiers": active_modifiers,
                },
                session_id=cdp_session.session_id,
            )
        primary = {
            "key": primary_key,
            "code": primary_code,
            "windowsVirtualKeyCode": virtual_key,
            "nativeVirtualKeyCode": virtual_key,
            "modifiers": active_modifiers,
        }
        await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
            params={"type": "rawKeyDown", **primary},
            session_id=cdp_session.session_id,
        )
        await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
            params={"type": "keyUp", **primary},
            session_id=cdp_session.session_id,
        )
        for key_name, key_code, key_virtual, modifier_bit in reversed(modifier_parts):
            active_modifiers &= ~modifier_bit
            await cdp_session.cdp_client.send.Input.dispatchKeyEvent(
                params={
                    "type": "keyUp",
                    "key": key_name,
                    "code": key_code,
                    "windowsVirtualKeyCode": key_virtual,
                    "nativeVirtualKeyCode": key_virtual,
                    "modifiers": active_modifiers,
                },
                session_id=cdp_session.session_id,
            )
        await asyncio.sleep(0.1)
        key_events = await _evaluate(
            browser_executor,
            """(() => {
                const events = window.__uiE2eLastKeyEvents || [];
                if (window.__uiE2eKeyEventCapture) {
                    window.removeEventListener('keydown', window.__uiE2eKeyEventCapture, true);
                    window.removeEventListener('keyup', window.__uiE2eKeyEventCapture, true);
                    delete window.__uiE2eKeyEventCapture;
                }
                return events;
            })()""",
        )
        return {
            "chord": chord,
            "key": primary_key,
            "code": primary_code,
            "modifiers": [modifier[0] for modifier in modifier_parts],
            "events": key_events,
        }

    if step.type == "press":
        selector = json.dumps(step.selector)
        pressed_key = step.value or ""
        value = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = Array.from(document.querySelectorAll({selector}));
                const visible = nodes.filter((element) => {{
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();
                    return !element.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (visible.length !== 1) return {{ ok: false, count: visible.length }};
                const element = visible[0];
                element.focus();
                window.__uiE2eLastKeyEvents = [];
                for (const type of ['keydown', 'keypress', 'beforeinput', 'input', 'keyup']) {{
                    element.addEventListener(type, (event) => {{
                        window.__uiE2eLastKeyEvents.push({{
                            type: event.type,
                            key: event.key || null,
                            code: event.code || null,
                            inputType: event.inputType || null,
                            defaultPrevented: event.defaultPrevented,
                            value: 'value' in element ? element.value : element.textContent,
                        }});
                    }}, {{ capture: true, once: true }});
                }}
                return {{ ok: true }};
            }})()""",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            count = value.get("count") if isinstance(value, dict) else "unknown"
            raise RuntimeError(
                f"Expected one enabled visible element matching {step.selector}, found {count}"
            )
        key = json.dumps(pressed_key)
        code = json.dumps("Enter" if pressed_key == "Enter" else pressed_key)
        dispatch_result = await _evaluate(
            browser_executor,
            f"""(() => {{
                const nodes = Array.from(document.querySelectorAll({selector}));
                const element = nodes.find((candidate) => {{
                    const style = getComputedStyle(candidate);
                    const rect = candidate.getBoundingClientRect();
                    return !candidate.disabled && style.display !== 'none' &&
                        style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                        rect.width > 0 && rect.height > 0;
                }});
                if (!element) return false;
                const down = new KeyboardEvent('keydown', {{
                    key: {key}, code: {code}, bubbles: true, cancelable: true,
                }});
                const downAccepted = element.dispatchEvent(down);
                const up = new KeyboardEvent('keyup', {{
                    key: {key}, code: {code}, bubbles: true, cancelable: true,
                }});
                const upAccepted = element.dispatchEvent(up);
                return {{
                    downAccepted,
                    downDefaultPrevented: down.defaultPrevented,
                    upAccepted,
                    upDefaultPrevented: up.defaultPrevented,
                }};
            }})()""",
        )
        await asyncio.sleep(0.1)
        key_events = await _evaluate(
            browser_executor,
            "window.__uiE2eLastKeyEvents || []",
        )
        return {
            "key": pressed_key,
            "events": key_events,
            "dispatch": dispatch_result,
        }

    if step.type == "start_provider_execution_observer":
        # MV3 omits an idle worker from Target.getTargets. Use the existing
        # extension-owned diagnostic wake before attaching the observer.
        await _extension_runtime_diagnostics(browser_executor)
        await _provider_execution_observer(browser_executor, install=True)
        return {"installed": True}

    if step.type == "capture_provider_execution":
        observations = await _provider_execution_observer(browser_executor)
        requests = [request for item in observations for request in item["requests"]]
        if not requests:
            raise RuntimeError("No real provider chat request was observed")
        artifact_root = os.environ.get("UI_E2E_RUN_ARTIFACT_ROOT")
        if not artifact_root:
            raise RuntimeError("UI_E2E_RUN_ARTIFACT_ROOT is required")
        payload_path = Path(artifact_root) / "provider-execution-payloads.jsonl"
        if not payload_path.exists():
            raise RuntimeError("The provider request capture artifact was not written")
        diagnostics = await _extension_runtime_diagnostics(
            browser_executor, include_persisted_content=True
        )
        stored_entities = []
        for diagnostic in diagnostics:
            runtime = diagnostic.get("runtime") or {}
            probes = runtime.get("isolatedWorldProbe") or []
            if not isinstance(probes, list):
                continue
            for probe in probes:
                entity = ((probe.get("result") or {}).get("uiState") or {}).get(
                    "persistedCurrentContentEntity"
                )
                if isinstance(entity, dict) and entity.get("id"):
                    stored_entities.append({
                        "capturedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                        "contentEntityId": entity["id"],
                        "descriptions": entity.get("imageDescriptions", []),
                    })
        if not stored_entities:
            raise RuntimeError("The extension did not return its persisted source")
        with (Path(artifact_root) / "provider-persisted-image-descriptions.jsonl").open("a") as stored_file:
            for entity in stored_entities:
                stored_file.write(json.dumps(entity, ensure_ascii=False) + "\n")
        return {"capturedExecutionCount": len(requests)}

    if step.type == "start_network_observer":
        await _install_diagnostics(browser_executor)
        url_contains = json.dumps(step.url_contains)
        await _evaluate(
            browser_executor,
            f"""(() => {{
                window.__uiE2eRouteDiagnostics.requestFilter = {url_contains};
                window.__uiE2eRouteDiagnostics.requests = [];
                window.__uiE2eRouteDiagnostics.pageErrors = [];
                performance.clearResourceTimings();
                return true;
            }})()""",
        )
        return {"urlContains": step.url_contains}

    if step.type == "wait_for_request":
        url_contains = json.dumps(step.url_contains)
        body_contains = json.dumps(step.body_contains)
        expected_response_body_contains = step.response_body_contains
        response_body_contains = json.dumps(expected_response_body_contains)
        expected_status = step.expected_status
        value = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"""(() => {{
                    const requests = window.__uiE2eRouteDiagnostics?.requests || [];
                    const matchingRequests = [...requests].reverse().filter((item) =>
                        item.url.includes({url_contains}) &&
                        (!{body_contains} || JSON.stringify(item.body ?? '').includes({body_contains}))
                    );
                    const request = matchingRequests.find((item) =>
                        !{response_body_contains} ||
                        JSON.stringify(item.response ?? '').includes({response_body_contains})
                    );
                    if (!request) return {{ ok: false, detail: 'no matching request yet' }};
                    if (!request.finishedAt) return {{ ok: false, detail: 'matching request is still pending' }};
                    return {{ ok: true, request }};
                }})()""",
            ),
            timeout_ms=step.timeout_ms,
            description=f"request containing {step.url_contains}",
        )
        request = value.get("request", {})
        if expected_status is not None and request.get("status") != expected_status:
            raise RuntimeError(
                f"Request {step.url_contains} returned {request.get('status')}, expected {expected_status}: "
                f"{str(request.get('response') or request.get('error') or '')[:1000]}"
            )
        if expected_response_body_contains is not None:
            observed_response = request.get("response", "")
            response_body = (
                observed_response
                if isinstance(observed_response, str)
                else json.dumps(
                    observed_response,
                    ensure_ascii=False,
                    separators=(",", ":"),
                )
            )
            if expected_response_body_contains not in response_body:
                raise RuntimeError(
                    f"Request {step.url_contains} response did not contain "
                    f"{expected_response_body_contains!r}: "
                    f"{response_body[:1000]}"
                )
        return {"request": request}

    if step.type == "wait_for_extension_content_entity":
        expected_title = (step.value or "").casefold()
        expected_url = step.url

        async def find_extracted_content_entity() -> dict[str, Any]:
            diagnostics = await _extension_runtime_diagnostics(
                browser_executor, include_saved_state=step.require_saved_state
            )
            observed: list[dict[str, Any]] = []
            for diagnostic in diagnostics:
                runtime = diagnostic.get("runtime")
                if not isinstance(runtime, dict):
                    observed.append(
                        {
                            "diagnosticError": diagnostic.get("error"),
                            "exception": diagnostic.get("exception"),
                            "target": diagnostic.get("target"),
                            "backgroundAuth": (
                                runtime.get("backgroundAuth")
                                if isinstance(runtime, dict)
                                else None
                            ),
                        }
                    )
                    continue
                injected_results = runtime.get("isolatedWorldProbe")
                if not isinstance(injected_results, list):
                    observed.append(
                        {
                            "probeError": (
                                injected_results.get("error")
                                if isinstance(injected_results, dict)
                                else None
                            ),
                            "probeType": type(injected_results).__name__,
                            "target": diagnostic.get("target"),
                            "backgroundAuth": runtime.get("backgroundAuth"),
                            "exception": diagnostic.get("exception"),
                        }
                    )
                    continue
                for injected_result in injected_results:
                    if not isinstance(injected_result, dict):
                        continue
                    probe = injected_result.get("result")
                    if not isinstance(probe, dict):
                        continue
                    ui_state = probe.get("uiState")
                    if not isinstance(ui_state, dict):
                        continue
                    entity = ui_state.get("currentContentEntity")
                    summary = {
                        "target": diagnostic.get("target"),
                        "backgroundAuth": runtime.get("backgroundAuth"),
                        "url": probe.get("url"),
                        "running": probe.get("running"),
                        "startupError": probe.get("startupError"),
                        "initialized": probe.get("initialized"),
                        "loadState": ui_state.get("loadState"),
                        "loadError": ui_state.get("loadError"),
                        "csLoadState": ui_state.get("csLoadState"),
                        "csLoadError": ui_state.get("csLoadError"),
                        "tabLoadState": ui_state.get("tabLoadState"),
                        "refreshState": ui_state.get("refreshState"),
                        "pageReadyForStorageOps": ui_state.get(
                            "pageReadyForStorageOps"
                        ),
                        "extensionInvalidated": ui_state.get(
                            "extensionInvalidated"
                        ),
                        "hasUser": ui_state.get("hasUser"),
                        "hasAuthSession": ui_state.get("hasAuthSession"),
                        "isAnonymous": ui_state.get("isAnonymous"),
                        "hasSettings": ui_state.get("hasSettings"),
                        "tagsLoadState": ui_state.get("tagsLoadState"),
                        "tagNames": ui_state.get("tagNames"),
                        "tagFolderCount": ui_state.get("tagFolderCount"),
                        "sidebarTrigger": ui_state.get("sidebarTrigger"),
                        "entity": entity,
                        "persistedUnsaved": ui_state.get("persistedUnsaved"),
                    }
                    observed.append(summary)
                    if not isinstance(entity, dict):
                        continue
                    title = str(entity.get("title") or "")
                    entity_url = str(entity.get("url") or probe.get("url") or "")
                    title_matches = not expected_title or expected_title in title.casefold()
                    url_matches = expected_url is None or (
                        _comparable_content_url(entity_url)
                        == _comparable_content_url(expected_url)
                    )
                    saved_state_matches = not step.require_saved_state or (
                        isinstance(ui_state.get("persistedUnsaved"), bool)
                        and entity.get("unsaved") is ui_state["persistedUnsaved"]
                    )
                    if (
                        ui_state.get("pageReadyForStorageOps") is True
                        and title_matches
                        and url_matches
                        and saved_state_matches
                    ):
                        return {
                            "ok": True,
                            "detail": (
                                f"Memex extracted {title!r} from {entity_url!r}"
                            ),
                            "entity": entity,
                        }
            return {
                "ok": False,
                "detail": (
                    (
                        f"expected Memex content entity title containing {step.value!r}"
                        if step.value
                        else "expected Memex content entity"
                    )
                    + (f" at {expected_url!r}" if expected_url else "")
                    + f"; observed {observed[-3:]}"
                ),
            }

        value = await _wait_until(
            find_extracted_content_entity,
            timeout_ms=step.timeout_ms,
            description=(
                f"Memex-extracted content entity {step.value!r}"
                if step.value
                else "Memex-extracted content entity"
            ),
        )
        return {
            "matched": value.get("detail"),
            "entity": value.get("entity"),
        }

    if step.type == "wait_for_extension_tag_persistence":
        expected_tag_name = step.value or ""

        async def find_persisted_tag() -> dict[str, Any]:
            diagnostics = await _extension_runtime_diagnostics(
                browser_executor,
                include_persisted_content=True,
            )
            observed: list[dict[str, Any]] = []
            for diagnostic in diagnostics:
                runtime = diagnostic.get("runtime")
                injected_results = (
                    runtime.get("isolatedWorldProbe")
                    if isinstance(runtime, dict)
                    else None
                )
                if not isinstance(injected_results, list):
                    observed.append(
                        {
                            "target": diagnostic.get("target"),
                            "probe": injected_results,
                            "error": diagnostic.get("error"),
                        }
                    )
                    continue
                for injected_result in injected_results:
                    probe = (
                        injected_result.get("result")
                        if isinstance(injected_result, dict)
                        else None
                    )
                    ui_state = (
                        probe.get("uiState") if isinstance(probe, dict) else None
                    )
                    if not isinstance(ui_state, dict):
                        continue
                    tags = ui_state.get("tags")
                    tag = next(
                        (
                            candidate
                            for candidate in tags
                            if isinstance(candidate, dict)
                            and candidate.get("name") == expected_tag_name
                        ),
                        None,
                    ) if isinstance(tags, list) else None
                    persisted_entity = ui_state.get(
                        "persistedCurrentContentEntity"
                    )
                    content_id = (
                        persisted_entity.get("id")
                        if isinstance(persisted_entity, dict)
                        else None
                    )
                    tag_ids = (
                        persisted_entity.get("tagIds")
                        if isinstance(persisted_entity, dict)
                        else None
                    )
                    tag_id = tag.get("id") if isinstance(tag, dict) else None
                    persisted = (
                        isinstance(tag_id, str)
                        and isinstance(tag_ids, list)
                        and tag_id in tag_ids
                    )
                    observed.append(
                        {
                            "contentId": content_id,
                            "tagId": tag_id,
                            "persistedTagIds": tag_ids,
                            "persistenceError": (
                                persisted_entity.get("error")
                                if isinstance(persisted_entity, dict)
                                else None
                            ),
                        }
                    )
                    if persisted:
                        return {
                            "ok": True,
                            "detail": f"tag {tag_id} persisted for {content_id}",
                            "contentId": content_id,
                            "tagId": tag_id,
                        }
            return {
                "ok": False,
                "detail": f"persisted tag not observed; {observed[-3:]}",
            }

        value = await _wait_until(
            find_persisted_tag,
            timeout_ms=step.timeout_ms,
            description=(
                f"tag {expected_tag_name!r} to persist for the current content entity"
            ),
        )
        return {
            "matched": value.get("detail"),
            "contentId": value.get("contentId"),
            "tagId": value.get("tagId"),
        }

    if step.type == "wait_for_text":
        expected = json.dumps(step.value)
        retry_selector = json.dumps(step.selector)
        text_container_selector = json.dumps(step.text_container_selector)
        value = await _wait_until(
            lambda: _evaluate(
                browser_executor,
                f"""(() => {{
                    const expected = {expected}.toLocaleLowerCase();
                    const roots = [document];
                    for (let index = 0; index < roots.length; index += 1) {{
                        for (const element of roots[index].querySelectorAll('*')) {{
                            if (element.shadowRoot) roots.push(element.shadowRoot);
                        }}
                    }}
                    const textContainerSelector = {text_container_selector};
                    const textRoots = textContainerSelector
                        ? roots.flatMap((root) => Array.from(root.querySelectorAll(textContainerSelector)))
                        : roots;
                    if (textRoots.length === 0) {{
                        return {{
                            ok: false,
                            detail: `no text containers matching ${{textContainerSelector}}`,
                        }};
                    }}
                    const textChunks = [];
                    for (const root of textRoots) {{
                        const walker = document.createTreeWalker(
                            root,
                            NodeFilter.SHOW_TEXT,
                        );
                        while (walker.nextNode()) {{
                            const parent = walker.currentNode.parentElement;
                            if (!parent) continue;
                            const style = getComputedStyle(parent);
                            const rect = parent.getBoundingClientRect();
                            if (
                                style.display !== 'none' &&
                                style.visibility !== 'hidden' &&
                                Number(style.opacity) > 0 &&
                                rect.width > 0 &&
                                rect.height > 0
                            ) {{
                                textChunks.push(walker.currentNode.textContent || '');
                            }}
                        }}
                    }}
                    const text = textChunks.join(' ').replace(/\\s+/g, ' ').trim();
                    if (text.toLocaleLowerCase().includes(expected)) {{
                        return {{
                            ok: true,
                            detail: `visible text length ${{text.length}} in ${{textRoots.length}} container(s)`,
                        }};
                    }}
                    const retrySelector = {retry_selector};
                    const now = performance.now();
                    const searches = (window.__uiE2eRouteDiagnostics?.requests || [])
                        .filter((request) => request.url.includes('/stream-search'));
                    const searchPending = searches.some((request) =>
                        !request.error && !request.bodyFinishedAt);
                    const searchLoading = roots.some((root) =>
                        Array.from(root.querySelectorAll(
                            '[data-testid="search-results-loading-skeleton"]',
                        )).some((element) => {{
                            const rect = element.getBoundingClientRect();
                            return rect.width > 0 && rect.height > 0 &&
                                getComputedStyle(element).visibility !== 'hidden';
                        }}));
                    const searchResults = roots.flatMap((root) => Array.from(
                        root.querySelectorAll('[data-testid="search-results-inner-container"]'),
                    ));
                    const resultCardsPending = searchResults.length > 0 &&
                        !searchResults.some((element) => (element.innerText || '').trim());
                    const latestSearchFinishedAt = searches.reduce((latest, request) =>
                        Math.max(latest, request.bodyFinishedAt || request.finishedAt || 0), 0);
                    const latestSearch = searches.at(-1);
                    const expectedResultReturned = latestSearch?.searchResultIdentities?.some(
                        (identity) => identity.toLocaleLowerCase().includes(expected),
                    );
                    if (searchPending || searchLoading || resultCardsPending) {{
                        return {{
                            ok: false,
                            detail: 'search response or result cards are still loading',
                        }};
                    }}
                    if (
                        retrySelector &&
                        !expectedResultReturned &&
                        Date.now() - latestSearchFinishedAt >= 1000 &&
                        now - (window.__uiE2eLastSearchRetryAt || 0) >= 1000
                    ) {{
                        const retryElement = roots.flatMap((root) =>
                            Array.from(root.querySelectorAll(retrySelector)),
                        ).find((candidate) => {{
                            const style = getComputedStyle(candidate);
                            const rect = candidate.getBoundingClientRect();
                            return !candidate.disabled && style.display !== 'none' &&
                                style.visibility !== 'hidden' && Number(style.opacity) > 0 &&
                                rect.width > 0 && rect.height > 0;
                        }});
                        if (retryElement) {{
                            window.__uiE2eLastSearchRetryAt = now;
                            retryElement.dispatchEvent(new KeyboardEvent('keydown', {{
                                key: 'Enter', code: 'Enter', bubbles: true, cancelable: true,
                            }}));
                            retryElement.dispatchEvent(new KeyboardEvent('keyup', {{
                                key: 'Enter', code: 'Enter', bubbles: true, cancelable: true,
                            }}));
                        }}
                    }}
                    const candidates = [
                        document.scrollingElement,
                        ...roots.flatMap((root) =>
                            Array.from(root.querySelectorAll('*')),
                        ),
                    ].filter((element, index, all) =>
                        element && all.indexOf(element) === index &&
                        element.scrollHeight > element.clientHeight + 2
                    );
                    let advanced = 0;
                    for (const element of candidates) {{
                        const before = element.scrollTop;
                        const remaining = element.scrollHeight - element.clientHeight - before;
                        if (remaining <= 1) continue;
                        element.scrollTop = Math.min(
                            element.scrollHeight - element.clientHeight,
                            before + 160,
                        );
                        if (element.scrollTop > before) advanced += 1;
                    }}
                    return {{
                        ok: false,
                        detail: `visible text length ${{text.length}} in ${{textRoots.length}} container(s); advanced ${{advanced}} scroll containers`,
                    }};
                }})()""",
            ),
            timeout_ms=step.timeout_ms,
            description=f"visible text {step.value!r}",
        )
        return {"matched": value.get("detail")}

    if step.type == "assert_url_excludes":
        excluded = json.dumps(step.value)
        value = await _evaluate(
            browser_executor,
            f"(() => ({{ ok: !location.href.includes({excluded}), url: location.href }}))()",
        )
        if not isinstance(value, dict) or value.get("ok") is not True:
            raise RuntimeError(f"Unexpected URL {value.get('url') if isinstance(value, dict) else value}")
        return {"url": value.get("url")}

    if step.type == "assert_no_page_errors":
        value = await _evaluate(
            browser_executor,
            "(() => ({ errors: window.__uiE2eRouteDiagnostics?.pageErrors || [] }))()",
        )
        errors = value.get("errors", []) if isinstance(value, dict) else []
        if errors:
            raise RuntimeError(
                "Page emitted runtime errors: "
                + json.dumps(errors, ensure_ascii=False)[:4_000]
            )
        return {"pageErrors": 0}

    if step.type == "checkpoint":
        return {"page": await _page_summary(browser_executor)}

    raise RuntimeError(f"Unsupported route step type {step.type}")


async def replay_route(
    browser_executor: BrowserToolExecutor,
    route: BrowserRoute,
    artifact_dir: Path,
    record_video: bool = True,
    video_demo_mode: bool = False,
    video_quality: Literal["quick", "demo"] = "quick",
    video_demo_action_pause_ms: int = VIDEO_DEMO_ACTION_PAUSE_MS_DEFAULT,
) -> dict[str, Any]:
    started_at = time.time()
    trace: list[dict[str, Any]] = []
    artifact_dir.mkdir(parents=True, exist_ok=True)

    # BrowserToolSet starts its shared executor asynchronously when the
    # conversation is created.  A route normally begins with a short (5 s)
    # reset step, which can otherwise race a cold Chromium launch.  Wait for
    # the OpenHands-provided readiness primitive before applying route-step
    # timeouts so those timeouts cover the operation being tested, not browser
    # process startup.
    try:
        await asyncio.wait_for(
            browser_executor._ensure_initialized(),
            timeout=BROWSER_STARTUP_TIMEOUT_SECONDS,
        )
    except Exception as error:
        detail = str(error) or type(error).__name__
        result = {
            "schemaVersion": RESULT_SCHEMA_VERSION,
            "routeId": route.id,
            "routeRevision": route.revision,
            "status": "failed",
            "durationMs": round((time.time() - started_at) * 1000),
            "failedStep": {
                "id": "browser-startup",
                "type": "browser_startup",
                "status": "failed",
                "error": f"OpenHands browser startup failed: {detail}",
            },
            "error": f"OpenHands browser startup failed: {detail}",
            "errorType": type(error).__name__,
            "steps": [],
        }
        (artifact_dir / "result.json").write_text(
            json.dumps(result, indent=2, ensure_ascii=False) + "\n",
            encoding="utf8",
        )
        return result
    recorder = (
        BrowserVideoRecorder(
            browser_executor,
            artifact_dir / "recording.mp4",
            demo_mode=video_demo_mode,
            video_quality=video_quality,
            demo_action_pause_ms=video_demo_action_pause_ms,
        )
        if record_video
        else None
    )
    if recorder is not None:
        await recorder.start()

    async def finalize(result: dict[str, Any]) -> dict[str, Any]:
        if recorder is not None:
            try:
                result["video"] = await recorder.stop()
            except Exception as error:
                result["videoError"] = str(error)
                if result.get("status") == "passed":
                    result["status"] = "failed"
                    result["error"] = "Browser video recording failed"
                    result["repairPacket"] = {
                        "failedStep": {
                            "id": "record-browser-video",
                            "type": "artifact_capture",
                            "status": "failed",
                            "error": str(error),
                        }
                    }
        (artifact_dir / "result.json").write_text(
            json.dumps(result, indent=2, ensure_ascii=False) + "\n",
            encoding="utf8",
        )
        return result

    def write_progress() -> None:
        completed_steps = [
            {
                "index": item["index"],
                "id": item["id"],
                "type": item["type"],
                "status": item["status"],
                **(
                    {"durationMs": item["durationMs"]}
                    if "durationMs" in item
                    else {}
                ),
            }
            for item in trace
        ]
        (artifact_dir / "progress.json").write_text(
            json.dumps(
                {
                    "schemaVersion": RESULT_SCHEMA_VERSION,
                    "routeId": route.id,
                    "status": (
                        "running"
                        if not completed_steps
                        or completed_steps[-1]["status"] == "running"
                        else completed_steps[-1]["status"]
                    ),
                    "steps": completed_steps,
                },
                indent=2,
                ensure_ascii=False,
            )
            + "\n",
            encoding="utf8",
        )

    async def settle_after_visible_action(step: RouteStep) -> None:
        if step.type not in VISIBLE_BROWSER_ACTION_TYPES:
            return

        capture_demo_state = recorder is not None and video_demo_mode
        if capture_demo_state:
            await recorder.capture_demo_keyframe()

        pause_ms = max(
            ACTION_SETTLE_MS_DEFAULT,
            video_demo_action_pause_ms if capture_demo_state else 0,
        )
        await asyncio.sleep(pause_ms / 1000)

        if capture_demo_state:
            await recorder.capture_demo_keyframe()

    for index, step in enumerate(route.steps):
        step_started = time.monotonic()
        record: dict[str, Any] = {
            "index": index,
            "id": step.id,
            "type": step.type,
            "status": "running",
        }
        trace.append(record)
        write_progress()
        try:
            detail = await asyncio.wait_for(
                _execute_step(browser_executor, step),
                # Some deterministic steps perform a bounded follow-up (for
                # example, reloading the authenticated app before waiting for
                # a freshly loaded MV3 worker). Allow that setup to finish
                # without cancelling the step at the exact moment its own
                # diagnostic timeout would report the actionable failure.
                timeout=step.timeout_ms / 1000 + 10,
            )
            step_duration_ms = round((time.monotonic() - step_started) * 1000)
            await settle_after_visible_action(step)
            record.update(
                status="passed",
                durationMs=step_duration_ms,
                detail=detail,
            )
            if step.screenshot == "always":
                record["screenshot"] = await asyncio.wait_for(
                    _capture_screenshot(
                        browser_executor,
                        artifact_dir / f"{index:02d}-{step.id}.png",
                    ),
                    timeout=10,
                )
            write_progress()
        except Exception as error:
            try:
                reconciled_detail = await asyncio.wait_for(
                    _reconcile_step_after_error(browser_executor, step),
                    timeout=7,
                )
            except Exception:
                reconciled_detail = None
            if reconciled_detail is not None:
                step_duration_ms = round(
                    (time.monotonic() - step_started) * 1000
                )
                await settle_after_visible_action(step)
                record.update(
                    status="passed",
                    durationMs=step_duration_ms,
                    detail=reconciled_detail,
                )
                write_progress()
                continue
            record.update(
                status="failed",
                durationMs=round((time.monotonic() - step_started) * 1000),
                error=str(error),
            )
            screenshot_path: str | None = None
            if step.screenshot in {"always", "on_failure"}:
                try:
                    screenshot_path = await asyncio.wait_for(
                        _capture_screenshot(
                            browser_executor,
                            artifact_dir / f"{index:02d}-{step.id}-failure.png",
                        ),
                        timeout=10,
                    )
                    record["screenshot"] = screenshot_path
                except Exception as screenshot_error:
                    record["screenshotError"] = str(screenshot_error)
            try:
                page = await asyncio.wait_for(
                    _page_summary(browser_executor), timeout=5
                )
            except Exception as summary_error:
                page = {
                    "summaryError": str(summary_error)
                    or type(summary_error).__name__
                }
            write_progress()
            result = {
                "schemaVersion": RESULT_SCHEMA_VERSION,
                "routeId": route.id,
                "routeRevision": route.revision,
                "status": "failed",
                "durationMs": round((time.time() - started_at) * 1000),
                "steps": trace,
                "repairPacket": {
                    "failedStep": record,
                    "page": page,
                    "screenshot": screenshot_path,
                },
            }
            return await finalize(result)

    result = {
        "schemaVersion": RESULT_SCHEMA_VERSION,
        "routeId": route.id,
        "routeRevision": route.revision,
        "status": "passed",
        "durationMs": round((time.time() - started_at) * 1000),
        "steps": trace,
    }
    return await finalize(result)


def _route_execution_timeout_seconds(
    route: BrowserRoute,
    *,
    record_video: bool,
    video_demo_mode: bool,
    video_quality: Literal["quick", "demo"],
    video_demo_action_pause_ms: int,
) -> float:
    timeout_seconds = sum(step.timeout_ms + 2_000 for step in route.steps) / 1000
    if record_video:
        timeout_seconds += (
            VIDEO_DEMO_QUALITY_FINALIZATION_TIMEOUT_SECONDS
            if video_quality == "demo"
            else VIDEO_FINALIZATION_TIMEOUT_SECONDS
        )
    if record_video and video_demo_mode:
        demo_action_count = sum(
            step.type in VISIBLE_BROWSER_ACTION_TYPES for step in route.steps
        )
        timeout_seconds += demo_action_count * (
            video_demo_action_pause_ms / 1000 + 2
        )
    return timeout_seconds


class BrowserRouteExecutor(ToolExecutor[BrowserRouteAction, BrowserRouteObservation]):
    """Replay a route through OpenHands' shared browser executor."""

    def __call__(
        self,
        action: BrowserRouteAction,
        conversation=None,
    ) -> BrowserRouteObservation:
        browser_executor = BrowserToolSet._shared_executor
        if browser_executor is None:
            return BrowserRouteObservation(
                result={
                    "schemaVersion": RESULT_SCHEMA_VERSION,
                    "status": "failed",
                    "error": "OpenHands browser_tool_set has no shared executor",
                }
            )
        try:
            artifact_dir = _workspace_path(
                action.artifact_dir,
                conversation,
                "artifact directory",
                must_exist=False,
            )
            if action.route_file is not None:
                route_file = _workspace_path(
                    action.route_file, conversation, "route file"
                )
                route = load_route(route_file, action.inputs)
                result = browser_executor._async_executor.run_async(
                    replay_route,
                    browser_executor,
                    route,
                    artifact_dir,
                    action.record_video,
                    action.video_demo_mode,
                    action.video_quality,
                    action.video_demo_action_pause_ms,
                    timeout=_route_execution_timeout_seconds(
                        route,
                        record_video=action.record_video,
                        video_demo_mode=action.video_demo_mode,
                        video_quality=action.video_quality,
                        video_demo_action_pause_ms=(
                            action.video_demo_action_pause_ms
                        ),
                    ),
                )
                return BrowserRouteObservation(result=result)

            started_at = time.time()
            case_results: list[dict[str, Any]] = []
            for route_case in action.cases:
                route_file = _workspace_path(
                    route_case.route_file,
                    conversation,
                    f"route file for {route_case.id}",
                )
                route = load_route(route_file, route_case.inputs)
                case_result = browser_executor._async_executor.run_async(
                    replay_route,
                    browser_executor,
                    route,
                    artifact_dir / route_case.id,
                    action.record_video,
                    action.video_demo_mode,
                    action.video_quality,
                    action.video_demo_action_pause_ms,
                    timeout=_route_execution_timeout_seconds(
                        route,
                        record_video=action.record_video,
                        video_demo_mode=action.video_demo_mode,
                        video_quality=action.video_quality,
                        video_demo_action_pause_ms=(
                            action.video_demo_action_pause_ms
                        ),
                    ),
                )
                case_results.append({"id": route_case.id, "result": case_result})
                if case_result.get("status") != "passed":
                    break
            passed = (
                len(case_results) == len(action.cases)
                and all(
                    case["result"].get("status") == "passed"
                    for case in case_results
                )
            )
            result = {
                "schemaVersion": "ui-e2e.openhands-route-suite-result/v1",
                "status": "passed" if passed else "failed",
                "durationMs": round((time.time() - started_at) * 1000),
                "cases": case_results,
            }
            artifact_dir.mkdir(parents=True, exist_ok=True)
            (artifact_dir / "result.json").write_text(
                json.dumps(result, indent=2, ensure_ascii=False) + "\n",
                encoding="utf8",
            )
            return BrowserRouteObservation(result=result)
        except Exception as error:
            return BrowserRouteObservation(
                result={
                    "schemaVersion": RESULT_SCHEMA_VERSION,
                    "status": "failed",
                    "error": str(error),
                }
            )


def _workspace_path(
    raw_path: str,
    conversation: Any,
    label: str,
    *,
    must_exist: bool = True,
) -> Path:
    workspace = getattr(conversation, "workspace", None)
    working_dir = getattr(workspace, "working_dir", None)
    if not isinstance(working_dir, str) or not working_dir:
        raise ValueError("OpenHands conversation has no local workspace root")
    root = Path(working_dir).resolve()
    path = Path(raw_path).resolve()
    if not path.is_relative_to(root):
        raise ValueError(f"{label} must be inside the OpenHands workspace {root}")
    if must_exist and not path.is_file():
        raise ValueError(f"{label} does not exist: {path}")
    return path


class BrowserRouteTool(
    ToolDefinition[BrowserRouteAction, BrowserRouteObservation]
):
    """OpenHands-native deterministic route replay."""

    name: ClassVar[str] = "browser_replay_route"

    @classmethod
    def create(cls, conv_state, **params) -> Sequence[ToolDefinition]:  # noqa: ARG003
        return [
            cls(
                description=(
                    "Replay a reviewed deterministic browser route without asking the "
                    "model to choose individual clicks. Use this for known-good paths; "
                    "inspect its repairPacket only when a step fails."
                ),
                action_type=BrowserRouteAction,
                observation_type=BrowserRouteObservation,
                annotations=ToolAnnotations(
                    title="browser_replay_route",
                    readOnlyHint=False,
                    destructiveHint=False,
                    idempotentHint=False,
                    openWorldHint=True,
                ),
                executor=BrowserRouteExecutor(),
            )
        ]


register_tool("browser_replay_route", BrowserRouteTool)


def _parse_inputs(raw_inputs: Sequence[str]) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_input in raw_inputs:
        if "=" not in raw_input:
            raise ValueError(f"Route input must be name=value: {raw_input}")
        name, value = raw_input.split("=", 1)
        if not name:
            raise ValueError(f"Route input name is empty: {raw_input}")
        values[name] = value
    return values


def _parse_environment_inputs(raw_inputs: Sequence[str]) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_input in raw_inputs:
        if "=" not in raw_input:
            raise ValueError(
                f"Environment route input must be name=ENVIRONMENT_VARIABLE: {raw_input}"
            )
        name, environment_name = raw_input.split("=", 1)
        if not name or not environment_name:
            raise ValueError(f"Environment route input is invalid: {raw_input}")
        if environment_name not in os.environ:
            raise ValueError(
                f"Environment route input {name} references an unset variable"
            )
        values[name] = os.environ[environment_name]
    return values


def _build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", required=True)
    parser.add_argument("--browser-profile", required=True)
    parser.add_argument("--artifact-dir", required=True)
    parser.add_argument("--browser-executable")
    parser.add_argument("--input", action="append", default=[])
    parser.add_argument("--input-env", action="append", default=[])
    parser.add_argument("--browser-arg", action="append", default=[])
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--headed", action="store_true")
    parser.add_argument(
        "--record-video",
        action=argparse.BooleanOptionalAction,
        default=_browser_video_enabled_by_default(),
    )
    parser.add_argument(
        "--video-demo-mode",
        action=argparse.BooleanOptionalAction,
        default=_browser_video_demo_enabled_by_default(),
    )
    parser.add_argument(
        "--video-quality",
        type=_parse_video_quality,
        choices=("quick", "demo"),
        default=_browser_video_quality_by_default(),
    )
    parser.add_argument(
        "--video-demo-action-pause-ms",
        type=_parse_video_demo_action_pause_ms,
        default=_browser_video_demo_action_pause_ms_by_default(),
    )
    parser.add_argument(
        "--host-resolver-rule",
        default="MAP host.docker.internal 127.0.0.1",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _build_argument_parser().parse_args(argv)
    route_file = Path(args.route).resolve(strict=True)
    browser_profile = Path(args.browser_profile).resolve()
    artifact_dir = Path(args.artifact_dir).resolve()
    inputs = _parse_inputs(args.input)
    environment_inputs = _parse_environment_inputs(args.input_env)
    duplicates = set(inputs).intersection(environment_inputs)
    if duplicates:
        raise ValueError(
            f"Route inputs cannot be supplied twice: {', '.join(sorted(duplicates))}"
        )
    inputs.update(environment_inputs)
    extension_id = inputs.get("extensionId")
    if isinstance(extension_id, str) and re.fullmatch(r"[a-p]{32}", extension_id):
        INSTALLED_EXTENSION_IDS.add(extension_id)
    route = load_route(route_file, inputs)
    if args.validate_only:
        print(
            json.dumps(
                {
                    "valid": True,
                    "routeId": route.id,
                    "routeRevision": route.revision,
                    "steps": len(route.steps),
                }
            )
        )
        return 0

    if os.environ.get("UI_E2E_CONTAINER_RUNTIME") != "1" or sys.platform != "linux":
        raise RuntimeError(
            "OpenHands UI execution requires the shared Linux container runtime; "
            "host browser execution is disabled"
        )
    browser_executable = args.browser_executable or "/usr/bin/chromium"
    diagnostic_launcher = (
        Path(__file__).resolve().parents[1]
        / "scripts/openhands-chrome-for-testing-launcher.sh"
    )
    if Path(browser_executable).absolute() not in {
        Path("/usr/bin/chromium"),
        diagnostic_launcher,
    }:
        raise RuntimeError("Browser execution must use the shared container Chromium")

    browser_profile.mkdir(parents=True, exist_ok=True)
    browser_profile.chmod(0o700)
    artifact_dir.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault(
        "TIMEOUT_BrowserStartEvent",
        str(BROWSER_STARTUP_TIMEOUT_SECONDS),
    )
    os.environ.setdefault(
        "TIMEOUT_BrowserLaunchEvent",
        str(BROWSER_STARTUP_TIMEOUT_SECONDS),
    )
    _extend_local_browser_startup_timeout()
    executor = BrowserToolExecutor(
        headless=not args.headed,
        # Railway blocks the user namespaces Chromium's sandbox requires.
        # UI execution already requires the isolated, non-root Linux container.
        chromium_sandbox=False,
        session_timeout_minutes=60,
        init_timeout_seconds=30,
        action_timeout_seconds=180,
        full_output_save_dir=str(artifact_dir),
        user_data_dir=str(browser_profile),
        storage_state=str(browser_profile / "storage-state.json"),
        executable_path=browser_executable,
        args=[
            f"--host-resolver-rules={args.host_resolver_rule}",
            *args.browser_arg,
        ],
        enable_default_extensions=False,
        minimum_wait_page_load_time=0.05,
        wait_for_network_idle_page_load_time=0.25,
        wait_between_actions=ACTION_SETTLE_MS_DEFAULT / 1000,
        keep_alive=False,
    )
    BrowserToolSet._shared_executor = executor
    try:
        result = executor._async_executor.run_async(
            replay_route,
            executor,
            route,
            artifact_dir,
            args.record_video,
            args.video_demo_mode,
            args.video_quality,
            args.video_demo_action_pause_ms,
            timeout=_route_execution_timeout_seconds(
                route,
                record_video=args.record_video,
                video_demo_mode=args.video_demo_mode,
                video_quality=args.video_quality,
                video_demo_action_pause_ms=args.video_demo_action_pause_ms,
            ),
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0 if result.get("status") == "passed" else 2
    finally:
        active_browser_profile = _active_browser_profile(executor)
        executor.close()
        _synchronize_browser_profile(active_browser_profile, browser_profile)
        _remove_volatile_chromium_files(browser_profile)


def _extend_local_browser_startup_timeout() -> None:
    """Keep OpenHands' Chrome-ready poll aligned with route startup time."""
    if getattr(LocalBrowserWatchdog, "_memex_e2e_timeout_extended", False):
        return
    original_wait_for_cdp_url = LocalBrowserWatchdog._wait_for_cdp_url

    async def wait_for_cdp_url(port: int, timeout: float = 30) -> str:
        return await original_wait_for_cdp_url(
            port,
            timeout=max(timeout, BROWSER_STARTUP_TIMEOUT_SECONDS),
        )

    LocalBrowserWatchdog._wait_for_cdp_url = staticmethod(wait_for_cdp_url)
    LocalBrowserWatchdog._memex_e2e_timeout_extended = True


def _active_browser_profile(executor: BrowserToolExecutor) -> Path | None:
    browser_session = executor._server.browser_session
    browser_profile = getattr(browser_session, "browser_profile", None)
    active_path = getattr(browser_profile, "user_data_dir", None)
    if active_path is None:
        return None
    return Path(active_path).resolve()


def _synchronize_browser_profile(
    active_browser_profile: Path | None,
    requested_browser_profile: Path,
) -> None:
    """Persist browser-use's temporary Chromium profile for the next route."""
    if (
        active_browser_profile is None
        or active_browser_profile == requested_browser_profile
        or not active_browser_profile.exists()
    ):
        return
    _remove_volatile_chromium_files(requested_browser_profile)
    shutil.copytree(
        active_browser_profile,
        requested_browser_profile,
        dirs_exist_ok=True,
        # These live Chromium coordination files are not session state and can
        # be sockets or dangling symlinks while Browser Use tears down its
        # temporary profile. Copying them is both unsupported on macOS and
        # prevents the persisted auth profile from being written.
        ignore=shutil.ignore_patterns(
            "SingletonCookie",
            "SingletonLock",
            "SingletonSocket",
            "RunningChromeVersion",
        ),
    )


def _remove_volatile_chromium_files(browser_profile: Path) -> None:
    """Discard Chromium process coordination files, never persisted session state."""
    for file_name in (
        "SingletonCookie",
        "SingletonLock",
        "SingletonSocket",
        "RunningChromeVersion",
    ):
        try:
            (browser_profile / file_name).unlink(missing_ok=True)
        except OSError:
            # A stale lock must not prevent the next route from starting. The
            # browser profile remains usable without Chromium's live files.
            pass


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(
            json.dumps(
                {
                    "schemaVersion": RESULT_SCHEMA_VERSION,
                    "status": "failed",
                    "error": str(error) or type(error).__name__,
                    "errorType": type(error).__name__,
                },
                ensure_ascii=False,
            ),
            file=sys.stderr,
        )
        raise SystemExit(1) from error
