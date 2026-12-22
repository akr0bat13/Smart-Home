# LifeSmart: local connection plan for the Smart Station LS082WH (research and plan, nothing installed or changed)

Date: 2026-12-22. Tags: **Подтверждено** / **Вероятно** / **Требует проверки** / **Не поддерживается**.
Sources read for this plan: the source code and READMEs of `iKaew/hass-lifesmart-addon` (manifest 1.2.3) and `MapleEve/lifesmart-for-homeassistant` (v2026.05.4), cloned and read, **not run**; earlier notes in `LIFESMART-ALTERNATIVES.md`, `LIFESMART-CAMERAS.md`, `LIFESMART-HOME-CHECKLIST.md`; Notion Device Inventory (hub model LS082WH, IP seen on the router, firmware and local control unknown).

## 1. Answers
| Question | Finding |
|---|---|
| Does the hub support a local connection? | Both integrations ship a **local TCP client** (port `8888`, user `admin`, a "local password", discovery by LAN broadcast with manual IP fallback). That the integrations have it is **Подтверждено**. That **our LS082WH with its firmware** answers on 8888 is **Требует проверки** (never tested). |
| What credentials are needed? | Local mode needs **no App Key/Token and no cloud account**: only the hub's LAN address, port and the local password. The README says the default password is `admin`; whether our hub still uses it, or whether the app shows/sets one, is **Требует проверки**. We do **not** try passwords on the hub. |
| Is the current firmware supported? | Not known: the firmware version is missing in Notion. Neither project lists supported firmware versions or the LS082WH by name. **Требует проверки** (the owner reads it in the app, checklist A2). |
| Does local mode depend on Open Platform? | **No** (Подтверждено by the code: the local client does not use the Open API). The optional "OpenDev" battery reading needs a station-side activation profile from LifeSmart: **not needed**, off by default. |
| What works locally? | Per iKaew's README: device control and live updates for supported devices, scenes stored on the hub, hub status. Experimental: sending saved infrared commands. **Not local:** online IR profiles and profile-based A/C control (cloud only), hub restart. So **SPOT air conditioners are the weakest part locally**. |
| Real models | Door sensors, switches, lights and the siren are listed as supported device families (`SL_SC_G`/`SL_SC_BG` door sensors, `SL_SW_*`/`SL_OL_*` switches, `SL_ALM` siren, `SL_SPOT` IR). The exact models at home are **not known**: the owner must read them from the app (checklist B5). README support is not proof for our units: only single models (`SL_SW_MJ1/2`, `SL_LK_LS`) are stated as tested on real hardware. |
| Can the existing HA be used? | Technically yes (a HACS-style custom component baked into the HA image like Xiaomi and TCL), **but the HA container runs on Railway and cannot reach a LAN address** such as the hub. Both integrations declare `iot_class: cloud_push` in their manifests even though local mode exists: **Требует проверки** whether the local client keeps a persistent TCP connection (it does in the code: a background task holds it), which matters for tunnels. |
| Does the hub allow several clients? | Not documented. A second local client next to the LifeSmart app is **Требует проверки**; the app itself normally talks through the cloud. |

## 2. Getting from Railway to the home network (no ports opened, no MikroTik change, no purchase in this plan)
Railway cannot see 192.168.1.x. The hub must never be exposed to the internet. Options:

| Option | New software | New hardware | Railway | Verdict |
|---|---|---|---|---|
| A. A second HA (or a tiny relay) **at home**, on an always-on machine; it opens an **outbound** connection to our backend | Yes, at home | Only if no always-on machine exists | No new service | **Recommended to evaluate first** (checklist D12). The relay pushes sensor/switch states to the backend; commands come back over the same outbound link. Hub traffic stays on the LAN. |
| B. Tailscale: client inside the HA container on Railway + a **subnet router** at home | Yes, both ends (image change of the existing HA service, no new service) | Needs an always-on device for the router | No new service | Works in principle. Tailscale on the router itself is **Требует проверки**: hAP ax lite is a small unit; containers/extra packages there are unlikely and would be a router change (not allowed without approval). |
| C. MikroTik as a tunnel client | RouterOS config | No | No | **Не в этом плане**: router changes only with separate approval; feasibility **Требует проверки** (version read-only). |
| D. Cloud mode via Open Platform | No | No | No | Blocked: Review Failed. |

Everything here needs the owner's decision before anything is installed. Costs: A and B cost 0 ฿ if an always-on machine already exists; a small home gateway (≈2 000–6 000 ฿, an estimate, not a quote) only with explicit approval.

## 3. Step-by-step plan
**Step 0 (owner, read-only, no changes):** checklist A–D in `LIFESMART-HOME-CHECKLIST.md`: hub firmware and whether the app mentions a local/LAN/developer option or a local password; exact device models; whether an always-on machine exists; RouterOS version (view only).
**Step 1 (me, after Step 0):** decide A or B in a one-page proposal with cost and risk; the owner approves.
**Step 2 (needs approval):** install the chosen link, **read-only**: connect to the hub, list devices. No command is sent. Result table per device.
**Step 3:** map to the existing adapter and UI, read only, in this order: Smart Station status → door sensors → switches and lights → other discovered devices → SPOT and the air conditioners behind it (state shown as **assumed**, never "confirmed", because IR is one-way).
**Step 4 (control, separate approval):** one switch chosen by the owner → other lighting → SPOT commands. Same rules as TCL: allowlist, RBAC, owner switch off by default, state confirmed from the device, global lock.
**Not in this plan:** cameras (separate privacy decision, see `LIFESMART-CAMERAS.md`: status only in the integrations, no video), siren and arming (separate approval), any reset, re-pairing or router change.

## 4. What the owner must do (nothing is changed on any device)
1. Open the hub page in the LifeSmart app: write down the exact model, **firmware version**, and whether a local/LAN/developer option or a local password is shown. Do not change it.
2. List exact models of the door sensors, switches, lights, the siren and SPOT Mini.
3. Tell me whether an always-on computer, NAS or small server exists at home (no purchase needed to answer).
4. Read the RouterOS version of the MikroTik (System → Resources, view only).
5. Decide between options A and B after my proposal.

## 5. Risks
- Default local password `admin` in the README: if the hub still uses it, any device on the LAN can control the hub. A password change is a device setting and needs the owner's approval; not done here.
- Unknown firmware compatibility; community integrations, no vendor support.
- Local SPOT/IR is experimental and one-way: state is a guess.
- A tunnel to the home LAN widens the attack surface: allow only the hub's address and port, nothing else.

## Обновление 21.12: нет постоянно включённого устройства дома

Условия: HA остаётся на Railway, железо не покупаем, второй HA не создаём, порты не открываем, MikroTik не меняем.

### Проверка с MacBook (только чтение, временная)
Скрипт: `scripts/lifesmart-probe.py`. Отправляет **только** запросы чтения, команд устройствам нет.
1. Шаг 1 (без пароля): `python3 scripts/lifesmart-probe.py 192.168.1.107` — отвечает ли хаб по TCP :8888. Ничего не меняет.
2. Шаг 2 (опционально, только с твоего явного «да»): `git clone https://github.com/MapleEve/lifesmart-for-homeassistant /tmp/ls` затем
   `python3 scripts/lifesmart-probe.py 192.168.1.107 --login --lib /tmp/ls/custom_components/lifesmart` —
   ОДНА попытка входа (без повторов и перебора), пароль берётся из скрытого ввода/переменной `LS_LOCAL_PASSWORD`, нигде не печатается;
   затем один запрос списка устройств. Пароль локального API — тот, что задан/показан в приложении LifeSmart; если его нет — останавливаемся.
3. Результат (число и типы устройств) присылай мне; пароль и MAC/серийники не присылать.
Проверено: шаг 1 на локальном тестовом сокете. Шаг 2 на реальном хабе не проверялся (зависит от прошивки LS082WH).

### Архитектуры без постоянного устройства дома
| Вариант | Затраты | Работает без дома-сервера | Риск |
|---|---|---|---|
| A. HA на Railway + исходящий канал из дома | 0 THB железа | Нет: нужен постоянно включённый клиент канала в LAN (MikroTik hAP ax lite контейнеры/туннель не поддерживает штатно — требуется проверка версии RouterOS, только чтение) | не делаем без согласования |
| B. Лёгкий локальный шлюз | покупка/ПК | Нет | нужен always-on |
| C. HA дома | сервер (отложен) | Нет | после покупки сервера |
| D. Позже перенос HA с Railway домой | сервер | — | интеграции Xiaomi/Tuya/TCL переносятся конфигом |
| Официальный Open Platform (облако) | 0 | Да | приложение «Review Failed», ждём/правим заявку |

Вывод: постоянный локальный LifeSmart без always-on устройства в LAN невозможен (Railway не видит LAN). Пока серверa нет — параллельно идём через Open Platform; MacBook-проба только подтверждает техническую возможность. Окончательная схема — после твоего согласования; ничего временного, что придётся переделывать, не строим: при покупке сервера HA переезжает домой и подключает LifeSmart локально без изменений в Smart Home.

## Результат проверки 22.12 (MacBook, только чтение)
- Подтверждено: хаб принимает локальный TCP :8888 из домашней LAN; вход по ЛОКАЛЬНОМУ паролю хаба (не пароль облачного аккаунта) работает; список устройств читается (одна попытка входа, команд не отправлялось).
- Читаются 13 устройств: 8 датчиков двери/окна (SL_SC_BG_V1), сирена (SL_SW_MJ1_V1), умный выключатель света (SL_SW_CP3_V3), SPOT Mini ИК (SL_P_IR_V2), 2 виртуальных (V_SI_V1, V_IND_S). Камер в списке нет (как и ожидалось, отдельный этап).
- Следствие: локальный режим технически возможен без Open Platform. Постоянно работать он сможет только с always-on устройством в LAN (HA на Railway хаб не видит).
- Не проверено: push-обновления состояний, чтение текущих значений датчиков, ИК-отправка (не отправлялась).

## Разбор протокола библиотеки (по исходникам, закреплён commit 4e650ac586fafa95bc937368c292c7e169707e40)
| Вопрос | Что в коде | Статус |
|---|---|---|
| Авторизация | TCP :8888, пакет Login (uid=admin + локальный пароль хаба) → в ответе node/agt; неверный пароль = ответ без `ret` | Подтверждено на хабе |
| Список устройств | запрос `enum:91` по `<node>/me/ep` → `eps` (имя, `cls`, каналы `_chd.m._chd`) | Подтверждено (13 шт.) |
| Текущие состояния | значения каналов в том же ответе (`val`, `type`) | Вероятно, проверяет `--mode state` |
| События | push-пакеты `_schg` с путём `agt/me/ep/<dev>/m/<канал>` и `chg{val,type}`; без polling | Вероятно, проверяет `--mode listen` при физическом открытии |
| Удаление устройства | пакет `_sdel` → библиотека перезагружает список | По коду |
| Heartbeat | после 65 с тишины шлёт `getconfig`; если запись не удалась — переподключение | По коду |
| Потеря связи | цикл переподключения в библиотеке (у нашего probe переподключения нет) | По коду |
| Параллельно с приложением | не проверено (хаб принял второго клиента на время probe, приложение не пострадало по словам владельца не уточнено) | Требует проверки |
| Датчик SL_SC_BG_V1 | канал `G`: по коду `val==0` = «открыто», `BAT`/`V`: батарея/напряжение, `AXS`: вибрация | Требует физической проверки |
| Выключатель SL_SW_CP3_V3 | 3 канала в названии модели (L1–L3), команда `rfSetA` | Требует проверки, только чтение |
| Сирена SL_SW_MJ1_V1 | в библиотеке — одноканальный выключатель; не управляем | Только чтение |
| SPOT Mini SL_P_IR_V2 | ИК-отправка локально экспериментальна, профили A/C только в облаке | По документации библиотеки |

Запуск (Python 3.9+ ок), пароль вводится скрыто:
```
cd $(mktemp -d) && git clone -q -b feature/lifesmart-local https://github.com/akr0bat13/Smart-Home.git sh && git clone -q https://github.com/MapleEve/lifesmart-for-homeassistant.git ls && git -C ls checkout -q 4e650ac586fafa95bc937368c292c7e169707e40 && python3 sh/scripts/lifesmart-probe.py 192.168.1.107 --mode listen --seconds 120 --report ~/lifesmart-report.json --lib ls/custom_components/lifesmart
```
Режимы: `check`, `list`, `state`, `listen`. Отчёт без пароля, node хаба и идентификаторов устройств (dev1, dev2…). Проверено на локальном фейковом хабе (логин, список, состояния, событие, закрытие соединения), на реальном хабе режимы state/listen ещё не запускались.

## Update 22.12 (v1): home agent + ingest (variant A, approved)

Flow: hub (LAN, :8888) → `scripts/lifesmart-agent.py` on the MacBook → HTTPS `POST /api/agent/lifesmart` → PostgreSQL (`lifesmart_sensors`, `sensor_events`, 90 days) → live snapshot / SSE → Security, Rooms, Home.

- Agent is read-only: it only logs in, reads the config and listens to pushes. The hub password never leaves the MacBook; the agent token (`lsa_…`) can only submit sensor data and is rejected by every other API.
- Heartbeat every 60 s; full snapshot on start/reconnect (and every 6 h or when polled state differs from the last sent); otherwise only G-channel changes. Events carry a per-session `seq`; the server drops repeats, so a resend after a network error cannot duplicate history.
- Agent silent for 150 s or hub down → devices stay with their last known state but are shown offline/stale. Hub availability is not proof of each sensor's physical state; "last change" and "last sync" are shown separately.
- Limits: body ≤ 64 KB, 30 req/min, ≤ 50 devices and ≤ 100 events per request, strict schema.

Run (MacBook, Python 3.9+; library clone as in the probe instructions):
1. App → Settings → Integrations → LifeSmart → «Создать токен» (shown once).
2. `caffeinate -i python3 scripts/lifesmart-agent.py --hub 192.168.1.107 --server https://<app-host> --lib <path>/custom_components/lifesmart`
   — asks the token and the local hub password (hidden). Stop: Ctrl+C. Revoke/replace the token in the app at any time.
3. Android check: open/close a door → Security updates within seconds and History shows it; stop the agent → after ~2.5 min the sensors become offline with the last known state; start again → fresh snapshot.
