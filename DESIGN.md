---
name: 瑞顶科研仪器 CRM
description: 内部销售作战台。浅色分栏、密度优先，找人比装饰重要。
colors:
  paper: "#f4f6f9"
  raised: "#ffffff"
  ink: "#172033"
  ink-soft: "#4c5870"
  muted: "#667085"
  line: "#dde3ec"
  void: "#f1f4f8"
  rail: "#f8fafc"
  accent: "#1769e0"
  accent-strong: "#0d54bf"
  accent-soft: "#eaf2ff"
  alert: "#f53f3f"
  watch: "#ff7d00"
  success: "#00b42a"
typography:
  body:
    fontFamily: "PingFang SC, Microsoft YaHei UI, Noto Sans SC, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  heading:
    fontFamily: "PingFang SC, Microsoft YaHei UI, Noto Sans SC, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  data:
    fontFamily: "Cascadia Mono, SFMono-Regular, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "normal"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
spacing:
  sm: "8px"
  md: "12px"
  lg: "16px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.accent-strong}"
    textColor: "#ffffff"
  nav-active:
    backgroundColor: "#e8f3ff"
    textColor: "{colors.accent}"
    rounded: "{rounded.md}"
---

# Design

## Overview

Operate surface for a four-person instrument agency. Visual world is a light control plane: Feishu familiarity, Cloudflare density, Attio split cleanliness. Presentation may change only when it makes finding a person or taking the next action faster. The homepage follows the same shell, metric-strip, continuous-work-surface and restrained-color rules; its business information structure stays intact. Element Plus and the phone nav drawer stay.

Redesign mode is targeted evolution. Current calibration is `DESIGN_VARIANCE: 5`, `MOTION_INTENSITY: 4`, `VISUAL_DENSITY: 7`: offset enough to avoid a generic admin template, restrained motion for hierarchy and state changes, and dense enough for daily sales scanning. The visual system uses the existing Element Plus foundation rather than introducing a second component library.

## Colors

Cool gray canvas `{colors.paper}`, white work surface `{colors.raised}`, near-black ink. Cobalt `{colors.accent}` is reserved for the current nav item and primary buttons. Semantic red/orange/green are for state only. Do not reintroduce terracotta, graphite dark rails, or purple neon.

## Typography

One Chinese system grotesque. Headings 18px/600, body 14px, captions 11–12px in `{colors.muted}`. Tabular numbers on money and counts. No display serif, no IBM Plex as the UI voice.

## Layout

Desktop: 208px light rail, 60px header with the search field as the primary find-person control, content as tree|inspector or table|detail. The route title lives in the page body rather than being repeated in the global header. Customer map keeps org tree on the left and identity plus related records on the right; related records stack as dense rows, not a card grid. Mobile: hide the rail, keep the drawer, search full width under the header.

## Elevation & Depth

Hairline borders `{colors.line}` do the grouping. Shadows are small and offset (`0 1px 2px`), never a colored glow. No glass header.

## Shapes

6px controls, 8px panels. No 14px super-round cards. Active nav is a filled tint, not a thick accent bar.

## Components

Keep Element Plus. Primary buttons are flat cobalt, no drop shadow. Tables use 8px cell padding and a `#f7f8fa` header. Filters sit in a one-line bar. Related KPIs form a single divided strip rather than a wall of independent cards. Dialogs remain Element Plus dialogs. Empty states are text-led and quiet.

## Do's and Don'ts

- Do keep search, tree, and inspector on one screen so opening a customer does not replace the directory.
- Do use cobalt sparsely.
- Don't add nested metric cards, eyebrows, gradient text, or a second component library.
- Don't change routes, permissions, or business rules to make a layout look newer.
