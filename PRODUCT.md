# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are a four-person scientific instrument agency team (sales plus after-sales) at 瑞顶. They work from desks and phones between campus visits. The daily job is: decide who to contact today, log the follow-up, move the sales opportunity, then close the loop through contract, payment, shipment, installed equipment, warranty, and service.

There is no customer portal and no public registration. Other audiences (admin, auditor) exist only as internal roles.

## Product Purpose

Internal CRM for selling imported ecological / scientific instruments to Chinese universities and research institutes. Success is operational: today's next contact is obvious, follow-ups get written, opportunities move, money and equipment stay traceable. It is not a marketing site, quoting system, inventory system, or general ledger.

## Positioning

A company-wide sales combat console for a tiny agency: module permission means you can see the whole company's data (owner fields are attribution, not isolation). The spine is customer 360 plus a single sales opportunity object that runs from first contact through contract, payment, shipment, asset, warranty, and service. Neighboring CRMs cannot truthfully claim this exact closed loop sized for four people who visit labs, not enterprise sales orgs.

## Operating Context

Used daily on desktop in the office and on phones between institute visits. Real-world materials include campus directories, lab contacts, tender/procurement dates, imported-instrument serial numbers, waybills, warranty dates, and in-app notifications only (no email/WeChat push). Copy for business users stays in Chinese; internal jargon (Pipeline, IDs as UI, English enum values) stays out of the interface.

## Capabilities and Constraints

Confirmed in this redesign:

- Do not change actual functionality, routes, permissions, APIs, or business rules.
- Keep Element Plus as the component library; do not swap it.
- Keep the mobile sidebar as a drawer.
- V1 covers sales + contract/payment + after-sales. No quoting versions, inventory, general ledger, approvals, file uploads for contracts, or AI writes to data.
- Amounts are integer cents; optimistic locking; server-side RBAC; archive rather than silent delete.
- All list fields tend to be optional with system defaults.

Open / out of scope for this visual pass: production deploy, UAT, later P1 features (quote register, tender nodes, next-payment dates).

## Brand Commitments

- Product name: 瑞顶科研仪器 CRM / 瑞顶.
- Voice: business Chinese for operators; no developer or architecture vocabulary in the UI.
- Binding for this redesign (user 2026-08-26): keep functionality, Element Plus, and the phone drawer. Color, type, layout atmosphere, and presentation form (how pages compose information, hierarchy, and navigation chrome) may be replaced. Do not add/remove features or change business rules. Previous warm-gray / graphite / terracotta direction is not binding.
- Homepage (`/` 首页) is included in the shared visual-system pass while its business information structure remains unchanged.
- Do not use purple neon. Do not introduce a second component library.

## Evidence on Hand

- Live Preview: https://preview.crm.reading.trade (fictional / desensitized seed data only).
- Design and architecture docs under `docs/`.
- Incumbent UI in `web/src` (Vue 3 + Element Plus). Do not treat that look as the new visual authority.
- No customer testimonials, press, or real client data may be fabricated or shown in design artifacts.

## Product Principles

1. Today's next action outranks decoration.
2. One sales opportunity is the spine; surrounding objects exist to move it.
3. Company-wide visibility with module permission; do not design as if records were privately siloed.
4. Operator language stays Chinese and concrete.
5. Visual invention may be bold only when it makes finding a person or taking the next action faster; if it costs clicks or scan time, cut it.
6. Craft bar for this pass: Cloudflare Dashboard density, 飞书 office familiarity, Attio list/split-pane cleanliness. Not copies — the finish and speed those products earn.

## Accessibility & Inclusion

No product-specific WCAG target was contracted. Preserve visible focus, readable contrast, and keyboard access already expected of Element Plus. The interface must remain usable on a phone during campus visits.
