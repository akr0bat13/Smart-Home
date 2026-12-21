# Mobile-first redesign: concept for approval (no large redesign started)

Mockups: `docs/mobile/mockups.html` (three variants, 390 px) and the PNG in `/mnt/project-files/smart-home-v0.7/mobile-concepts.png`. Current-state screenshots at 360/390/430 px are in the same folder (`automations-*`, `garden-*`).

## Audit of the current mobile web app
- Fixed in this iteration: horizontal overflow on 360 and 390 px (page header), invisible Cancel button, unnamed switches, double border in number fields.
- Still weak: long single column in Garden (the control card, weather, schedule, water, history stack to ~2800 px at 390 px); desktop-style `kv` rows wrap awkwardly; five-tab bottom bar hides Garden/Automations under "More"; schedule rows pack three controls into a narrow column; no safe-area testing on a real notch device; keyboard overlap on forms not verified.
- Needs a real phone: safe areas, on-screen keyboard, one-hand reach.

## Principles
One React + Vite codebase, Capacitor later; one design system (existing CSS variables); targets ≥ 44 px; no horizontal scroll; one primary action per screen; always show stale / offline.

## Navigation options
- **A. Five tabs** Главная · Сад · Техника · Автоматизации · Ещё (recommended: the two things you use most are one tap away).
- **B. Four tabs + central "+"** for quick actions and "create automation".
- **C. Room-first home** with status chips; tabs Дом · Комнаты · Автоматизации · Энергия · Ещё.

## Recommendation
Variant A navigation with C's status chips on Home. Garden screen: valve card first, then schedule summary, then water use; weather and history in collapsible sections; forms open as a full-height bottom sheet with sticky "Сохранить".

## Screens to design after approval
Home with quick actions; device cards; rooms; climate; irrigation; appliances; automations list and creator (Когда → Если → Выполнить); notifications; profile; members.

## Capacitor plan (after approval)
1. Add Capacitor Android to the monorepo (`apps/mobile` wrapper only, web code shared).
2. Point to the Railway URL (live) with secure cookies; handle status bar, safe areas, keyboard resize.
3. Build a debug APK for your phone; no store publishing.
