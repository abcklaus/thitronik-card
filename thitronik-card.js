/**
 * Zwei Home-Assistant-Karten für eine Thitronik WiPro III:
 *   thitronik-card          Fahrzeugstatus, reine Anzeige
 *   thitronik-control-card  Schieber zum Verriegeln und Schärfen
 */

/* ------------------------------------------------------------------ Teile */

export const STATUS = {
  locked: { name: "Verriegelung", on: "verriegelt", off: "entriegelt" },
  armed: { name: "Alarmanlage", on: "scharf", off: "unscharf" },
  ignition: { name: "Zündung", on: "ein", off: "aus" },
  alarm: { name: "Alarm", on: "aktiv", off: "nicht aktiv" },
};

export const DOORS = {
  driver: "Fahrertür",
  passenger: "Beifahrertür",
  sliding: "Schiebetür",
  rear: "Hecktür",
};

export const WINDOWS = {
  left_front: "Fenster links vorn",
  left_middle: "Fenster links Mitte (klein)",
  left_rear: "Fenster links hinten",
  right_front: "Fenster rechts vorn (Schiebetür)",
  right_rear: "Fenster rechts hinten",
  rear_left: "Heckfenster links (von hinten gesehen)",
  rear_right: "Heckfenster rechts (von hinten gesehen)",
  roof_front: "Dachluke vorn",
  roof_rear: "Dachluke hinten",
};

const STATE_TEXT = {
  open: "offen",
  closed: "geschlossen",
  possible: "möglicherweise offen",
  unknown: "unbekannt",
};

/* ---------------------------------------------------------- Zustandslogik */

/** "on" | "off" | null. Alles andere (unknown, unavailable, fehlt) ist null. */
export function readState(states, entityId) {
  const state = entityId ? states?.[entityId]?.state : undefined;
  return state === "on" || state === "off" ? state : null;
}

/**
 * Die Anlage meldet nur "irgendeine Tür offen" (door_any). Eigene Sensoren haben
 * Vorrang; aus der Sammelmeldung wird nur abgeleitet, was sie wirklich hergibt.
 */
export function resolveDoors(config, states) {
  const ids = Object.keys(DOORS);
  const own = Object.fromEntries(ids.map((id) => [id, readState(states, config.doors?.[id])]));
  const any = readState(states, config.door_any);
  const explained = ids.some((id) => own[id] === "on");
  const contradiction = any === "on" && ids.every((id) => own[id] === "off");

  const resolve = (id) => {
    if (contradiction) return "possible";
    if (own[id]) return own[id] === "on" ? "open" : "closed";
    if (any === "off") return "closed";
    if (any === "on" && !explained) return "possible";
    return "unknown";
  };
  return Object.fromEntries(ids.map((id) => [id, resolve(id)]));
}

/**
 * Die Anlage meldet Alarm und Gasalarm getrennt. Ein gemeldeter Alarm gewinnt immer;
 * "kein Alarm" gilt nur, wenn alle eingetragenen Sensoren es bestätigen.
 */
export function resolveAlarm(config, states) {
  const { name, on, off } = STATUS.alarm;
  const alarm = readState(states, config.alarm);
  const gas = readState(states, config.gas_alarm);
  const result = (state, entity, text) => ({ state, entity: entity || null, label: `${name}: ${text}` });

  if (alarm === "on") return result("on", config.alarm, gas === "on" ? `${on}, auch Gasalarm` : on);
  if (gas === "on") return result("on", config.gas_alarm, "Gasalarm");
  const configured = [[config.alarm, alarm], [config.gas_alarm, gas]].filter(([entity]) => entity);
  const quiet = configured.length > 0 && configured.every(([, value]) => value === "off");
  return result(quiet ? "off" : "unknown", config.alarm || config.gas_alarm, quiet ? off : STATE_TEXT.unknown);
}

/** Teil -> { state, entity, label } für alles, was die Karte zeigt. */
export function computeModel(config, states) {
  const model = {};
  for (const [id, text] of Object.entries(STATUS)) {
    const value = readState(states, config[id]);
    model[id] = {
      state: value ?? "unknown",
      entity: config[id] || null,
      label: `${text.name}: ${value ? text[value] : STATE_TEXT.unknown}`,
    };
  }
  model.alarm = resolveAlarm(config, states);
  for (const [id, state] of Object.entries(resolveDoors(config, states))) {
    model[`doors.${id}`] = {
      state,
      entity: config.doors?.[id] || config.door_any || null,
      label: `${DOORS[id]}: ${STATE_TEXT[state]}`,
    };
  }
  for (const [id, name] of Object.entries(WINDOWS)) {
    const value = readState(states, config.windows?.[id]);
    const state = value === null ? "unknown" : value === "on" ? "open" : "closed";
    model[`windows.${id}`] = {
      state,
      entity: config.windows?.[id] || null,
      label: `${name}: ${STATE_TEXT[state]}`,
    };
    // Batteriesensor (device_class battery): "on" heißt niedrig.
    const battery = readState(states, config.batteries?.[id]);
    model[`batteries.${id}`] = {
      state: battery === null ? "unknown" : battery === "on" ? "low" : "ok",
      entity: config.batteries?.[id] || null,
      label: `Batterie ${name}: ${battery === null ? STATE_TEXT.unknown : battery === "on" ? "niedrig" : "normal"}`,
    };
  }
  return model;
}

function validateConfig(config) {
  if (!config || typeof config !== "object") throw new Error("Ungültige Konfiguration");
  const check = (value, path) => {
    if (value != null && typeof value !== "string") throw new Error(`${path}: Entitäts-ID erwartet`);
  };
  for (const key of [...Object.keys(STATUS), "gas_alarm", "door_any"]) check(config[key], key);
  for (const [group, known] of [["doors", DOORS], ["windows", WINDOWS], ["batteries", WINDOWS]]) {
    const value = config[group];
    if (value == null) continue;
    if (typeof value !== "object" || Array.isArray(value)) throw new Error(`${group}: Zuordnung erwartet`);
    for (const [key, entity] of Object.entries(value)) {
      if (entity == null || entity === "") continue;
      if (!(key in known)) {
        throw new Error(`${group}.${key} ist unbekannt. Möglich: ${Object.keys(known).join(", ")}`);
      }
      check(entity, `${group}.${key}`);
    }
  }
}

/* -------------------------------------------------------------- Zeichnung */
// Maße nach Fotos des Fahrzeugs. Aufbau jeder Öffnung:
//   .part[data-part][data-state] > .opening   (Loch, nur bei "offen")
//                                > .leaf      (Tür/Fenster, bewegt sich beim Öffnen)
//                                    > .target (anklickbar) > … .outline

const rect = (x, y, w, h, r, cls, extra = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="${cls}" ${extra}/>`;

/** Rote Batterie, nur bei "niedrig" sichtbar. x/y ist die Mitte des Symbols. */
const battery = (id, x, y) => `
  <g class="part battery" data-part="batteries.${id}" transform="translate(${x} ${y})"><g class="target" data-target="batteries.${id}">
    <title></title>
    ${rect(-20, -11, 40, 24, 4, "hit")}
    ${rect(-18, -10, 36, 20, 5, "bat-bg")}
    ${rect(-13, -6, 23, 12, 2.5, "bat-line")}
    ${rect(11, -3, 3.5, 6, 1, "bat-fill")}${rect(-10, -3, 5, 6, 0.5, "bat-fill")}
  </g></g>`;

/** Ausstellfenster, oben angeschlagen. */
function win(id, x, y, w, h, { blind = false, r = 7 } = {}) {
  const low = y + h * 0.62;
  const slats = blind
    ? Array.from({ length: 6 }, (_, i) => {
        const ly = y + 9 + (i * (h - 18)) / 5;
        return `<path d="M${x + 7} ${ly}H${x + w - 7}" class="slat"/>`;
      }).join("")
    : `<path d="M${x + w * 0.2} ${y + h - 6}L${x + w * 0.45} ${y + 6}" class="shine"/>`;
  return `
  <g class="part window" data-part="windows.${id}"><g class="leaf"><g class="target" data-target="windows.${id}">
    <title></title>
    ${rect(x - 7, y - 7, w + 14, h + 14, 4, "hit")}
    <g class="when-closed">${rect(x, y, w, h, r, "frame")}${rect(x + 3, y + 3, w - 6, h - 6, r - 2, "glass")}${slats}</g>
    <g class="when-open">
      ${rect(x, y, w, h, r, "hole")}
      <path d="M${x + 5} ${y + h - 4}L${x - 3} ${low}M${x + w - 5} ${y + h - 4}L${x + w + 3} ${low}" class="strut"/>
      <path d="M${x + 2} ${y}H${x + w - 2}L${x + w + 5} ${low}H${x - 5}Z" class="pane"/>
    </g>
    ${rect(x, y, w, h, r, "outline")}
  </g></g></g>
  ${battery(id, x + w / 2, y + h + 12)}`;
}

const wheel = (cx) => {
  const spokes = [0, 60, 120, 180, 240, 300]
    .map((a) => `<path d="M0 -4L-5 -20M0 -4L5 -20" transform="rotate(${a})"/>`)
    .join("");
  return `<g transform="translate(${cx} 221)"><circle r="38" class="tyre"/><circle r="24" class="rim"/><g class="spokes">${spokes}</g><circle r="4" class="hub"/></g>`;
};

const BODY =
  "M27 219L14 198Q10 188 12 178L20 158Q24 142 37 134L61 118Q84 88 112 64Q142 36 178 22Q192 17 208 16L566 15Q581 15 586 24Q598 62 603 112L606 175L610 177V196L602 219Q600 222 594 222H34Q29 222 27 219Z";
const CAB_DOOR =
  "M71 168V137Q71 131 75 125L112 70Q123 54 138 53H176Q181 53 180 59L174 157L165 210Q164 216 158 217H112Q108 182 71 168Z";
const CAB_GLASS = "M90 129Q86 129 89 123L122 71Q127 63 136 62H163Q170 62 169 70L157 117Q154 129 143 129Z";

// Karosserie einer Seite, Front links. Für rechts wird sie gespiegelt.
const shell = `
  <ellipse cx="310" cy="258" rx="290" ry="5" class="shadow"/>
  <path d="${BODY}" class="body"/>
  <path d="M96 85Q136 38 186 24L200 24L186 46Q150 50 118 62Z" class="crease-fill"/>
  <path d="M184 50H596M184 151H603M182 22L186 214" class="crease"/>
  <path d="M21 156Q26 141 39 134L57 126Q55 146 34 158Z" class="lamp"/>
  <path d="M416 221Q418 175 465 175Q490 175 504 176H606L610 178V196L602 219Q600 222 594 222Z" class="plastic"/>
  <path d="M596 118L603 114L606 174H598Z" class="tail"/>
  <path d="M597 119L603 116L604 130H598Z" class="tail-red"/>
  <path d="M22 212Q24 174 68 174Q112 174 114 222H26Z" class="plastic"/>
  ${wheel(68)}${wheel(465)}`;

/** Fahrer- oder Beifahrertür, vorn angeschlagen (Koordinaten der linken Seite). */
const cabDoor = (id) => `
  <g class="part door" data-part="doors.${id}">
    <path d="${CAB_DOOR}" class="opening"/>
    <g class="leaf" style="--open:translate(71px,0) skewY(9deg) scaleX(.5) translate(-71px,0)">
      <g class="target" data-target="doors.${id}">
        <title></title>
        <path d="${CAB_DOOR}" class="panel"/>
        <path d="M171 60H180L175 123H158Z" class="decor"/>
        <path d="M112 197H168L165 212H118Z" class="plastic"/>
        <path d="${CAB_GLASS}" class="cab-glass"/>
        <path d="M118 128L132 63" class="cab-post"/>
        ${rect(155, 129, 12, 22, 4, "plastic")}
        <path d="${CAB_DOOR}" class="outline"/>
      </g>
    </g>
  </g>
  <path d="M62 101Q62 96 68 96H77Q83 97 84 104V130Q84 136 77 136H69Q62 136 62 130Z" class="plastic mirror"/>`;

const LEFT = `
<svg class="view left" viewBox="0 -4 620 270" role="group" aria-label="Linke Seite">
  ${shell}
  <path d="M190 28H495V32H190ZM186 136H577V140H186ZM187 59H359L330 108V117H345L382 57H571L569 64H397L366 123H187Z" class="decor"/>
  <path d="M187 212V197H412L406 212Z" class="plastic"/>
  <path d="M328 18V218" class="crease"/>
  ${rect(210, 169, 12, 16, 2, "plastic")}${rect(276, 167, 24, 15, 2, "plastic")}
  ${rect(360, 161, 39, 36, 3, "hatch")}${rect(373, 171, 13, 19, 2, "body")}
  ${rect(520, 196, 11, 3, 1, "marker")}${rect(372, 203, 9, 3, 1, "marker")}
  ${win("left_front", 201, 69, 93, 46)}
  ${win("left_middle", 367, 68, 28, 46)}
  ${win("left_rear", 432, 68, 96, 46, { blind: true })}
  ${cabDoor("driver")}
</svg>`;

const SLIDING = "M301 21H432Q438 21 438 27V214Q438 219 432 219H301Q298 219 298 216V24Q298 21 301 21Z";

const RIGHT = `
<svg class="view right" viewBox="0 -4 620 270" role="group" aria-label="Rechte Seite">
  <g transform="translate(620 0) scale(-1 1)">${shell}</g>
  <path d="M127 27H296V32H127ZM49 138H296V142H49ZM48 58H246L282 119H258L227 66H51ZM266 59H296V110Z" class="decor"/>
  <path d="M215 198H296V214H221Z" class="plastic"/>
  ${rect(256, 204, 10, 3, 1, "marker")}${rect(89, 196, 11, 3, 1, "marker")}
  <circle cx="101" cy="150" r="6" class="plastic"/>
  ${rect(138, 121, 160, 6, 2, "rail")}
  ${rect(368, 222, 64, 9, 2, "plastic")}
  ${win("right_rear", 64, 70, 86, 47, { blind: true })}
  <g class="part door" data-part="doors.sliding">
    <path d="${SLIDING}" class="opening"/>
    <g class="leaf" style="--open:translate(-98px,0)">
      <g class="target" data-target="doors.sliding">
        <title></title>
        <path d="${SLIDING}" class="panel"/>
        <path d="M298 27H437V32H298ZM298 138H438V142H298ZM298 60H438V125H298Z" class="decor"/>
        <path d="M298 50H438M298 151H438" class="crease"/>
        ${rect(298, 198, 140, 16, 0, "plastic")}
        ${rect(418, 131, 13, 22, 4, "plastic")}
        <path d="${SLIDING}" class="outline"/>
      </g>
      ${win("right_front", 318, 70, 101, 47)}
    </g>
  </g>
  <g transform="translate(620 0) scale(-1 1)">${cabDoor("passenger")}</g>
  ${rect(41, 3, 411, 15, 5, "awning")}
  <path d="M48 7H445" class="awning-line"/>
</svg>`;

const LEAF_L = "M66 21H146V209H64Q61 209 61 205L63 24Q63 21 66 21Z";
const LEAF_R = "M226 21H146V209H228Q231 209 231 205L229 24Q229 21 226 21Z";

const REAR = `
<svg class="view rear" viewBox="0 -4 292 254" role="group" aria-label="Heck">
  <ellipse cx="146" cy="243" rx="108" ry="5" class="shadow"/>
  ${rect(56, 205, 24, 38, 5, "tyre")}${rect(212, 205, 24, 38, 5, "tyre")}
  <path d="M62 19Q63 14 70 13Q146 5 222 13Q229 14 230 19Q242 66 246 112L247 178V214Q246 223 238 223H54Q46 223 45 214V178L46 112Q50 66 62 19Z" class="body"/>
  <path d="M45 176H61V210H231V176H247V214Q246 224 238 224H54Q46 224 45 214Z" class="plastic"/>
  <path d="M47 113H60V173H46ZM245 113H232V173H246Z" class="tail"/>
  <path d="M49 118H59V122H53V130L58 142V170H55V143L49 132ZM243 118H233V122H239V130L234 142V170H237V143L243 132Z" class="tail-red"/>
  ${rect(50, 202, 6, 6, 1, "tail-red")}${rect(236, 202, 6, 6, 1, "tail-red")}
  <path d="M138 224H154V232H138Z" class="plastic"/><circle cx="146" cy="234" r="4" class="plastic"/>
  ${rect(217, 4, 17, 12, 4, "awning")}
  <g class="part door" data-part="doors.rear">
    <path d="M66 21H226Q229 21 229 24L231 205Q231 209 228 209H64Q61 209 61 205L63 24Q63 21 66 21Z" class="opening"/>
    <g class="leaf" style="--open:translate(62px,0) skewY(-9deg) scaleX(-.62) translate(-62px,0)">
      <g class="target" data-target="doors.rear">
        <title></title>
        <path d="${LEAF_L}" class="panel"/>
        ${rect(64, 56, 81, 69, 3, "tint")}
        <path d="M63 47H146M62 142H146" class="crease"/>
        ${rect(68, 156, 70, 5, 1, "plastic")}${rect(76, 165, 53, 13, 2, "plate")}
        <path d="M62 193H145V209H64Q61 209 61 205Z" class="plastic"/>
        <path d="${LEAF_L}" class="outline"/>
      </g>
      ${win("rear_left", 82, 67, 45, 47, { blind: true })}
    </g>
    <g class="leaf" style="--open:translate(230px,0) skewY(9deg) scaleX(-.62) translate(-230px,0)">
      <g class="target" data-target="doors.rear" aria-hidden="true">
        <path d="${LEAF_R}" class="panel"/>
        ${rect(147, 56, 81, 69, 3, "tint")}
        <path d="M146 47H229M146 142H230" class="crease"/>
        ${rect(158, 129, 14, 22, 5, "plastic")}
        <path d="M147 193H230L231 205Q231 209 228 209H147Z" class="plastic"/>
        <path d="${LEAF_R}" class="outline"/>
      </g>
      ${win("rear_right", 165, 67, 45, 47, { blind: true })}
    </g>
  </g>
  ${rect(130, 9, 32, 10, 4, "plastic")}
</svg>`;

// Draufsicht, Front oben.
const solar = (y) => `
  ${rect(42, y, 59, 34, 1, "solar")}
  <path d="M${[1, 2, 3, 4, 5, 6, 7].map((i) => `${42 + i * 7.375} ${y}v34`).join("M")}M${[1, 2, 3, 4].map((i) => `42 ${y + i * 6.8}h59`).join("M")}" class="solar-grid"/>`;
const railing = (x) =>
  rect(x, 115, 5, 163, 1.5, "rail") + [115, 199, 270].map((y, i) => rect(x, y, 5, i === 1 ? 17 : 8, 1, "plastic")).join("");

const ROOF = `
<svg class="view roof" viewBox="0 -2 150 306" role="group" aria-label="Dach">
  <path d="M28 61L15 60Q10 61 11 66L14 71L28 70ZM122 61L135 60Q140 61 139 66L136 71L122 70Z" class="plastic"/>
  <path d="M34 292H116V299Q75 303 34 299Z" class="plastic"/>
  <path d="M31 294H47V298L36 299Q31 298 31 294ZM119 294H103V298L114 299Q119 298 119 294Z" class="tail-red"/>
  <path d="M26 66Q26 30 33 19Q44 4 75 3Q106 4 117 19Q124 30 124 66V286Q124 296 115 296H35Q26 296 26 286Z" class="body"/>
  <path d="M34 34Q32 24 38 19L50 12L51 15L39 27ZM116 34Q118 24 112 19L100 12L99 15L111 27Z" class="lamp"/>
  <path d="M53 28Q75 22 97 28L94 31Q75 27 56 31Z" class="plastic"/>
  <path d="M34 41Q36 32 47 31Q75 27 103 31Q114 32 116 41L117 72Q117 79 110 77Q75 72 40 77Q33 79 33 72Z" class="cab-glass"/>
  <path d="M35 52Q75 43 115 52" class="wiper"/>
  <path d="M36 83Q75 78 114 83V288Q114 291 111 291H39Q36 291 36 288Z" class="crease-fill"/>
  <path d="M46 86V288M57 84V288M69 83V288M81 83V288M93 84V288M104 86V288" class="ridge"/>
  ${railing(27)}${railing(118)}
  ${solar(156)}${solar(197)}
  ${rect(50, 88, 50, 56, 6, "body")}${rect(59.5, 246.5, 30, 29, 5, "body")}
  ${win("roof_front", 54, 92, 42, 48, { r: 4 })}
  ${win("roof_rear", 62, 249, 25, 24, { r: 3 })}
</svg>`;

// Zündschloss von vorn: Zylinder (Mitte 24/29) mit ausgespartem Schlüsselloch.
const BARREL = "M24 12a17 17 0 0 1 0 34a17 17 0 0 1 0 -34ZM24 18a5.5 5.5 0 0 0 -3 10.1L19 39H29L27 28.1A5.5 5.5 0 0 0 24 18Z";

// Sirene: Kuppel mit Lichtreflex auf einem Sockel.
const SIREN = `<path d="M13 33V25a11 11 0 0 1 22 0V33Z" class="fill"/><path d="M19 26a5 5 0 0 1 5 -5" class="cut-line"/>${rect(9, 36, 30, 7, 2.5, "fill")}`;

const ICONS = {
  locked: `
    <g class="i-on"><path d="M15 22V15a9 9 0 0 1 18 0v7" class="line"/>${rect(10, 21, 28, 21, 4, "fill")}<circle cx="24" cy="31" r="3" class="cut"/></g>
    <g class="i-off"><path d="M15 22V13a9 9 0 0 1 17.5 -3" class="line"/>${rect(10, 21, 28, 21, 4, "fill")}<circle cx="24" cy="31" r="3" class="cut"/></g>`,
  armed: `
    <g class="i-on"><path d="M24 5L40 11V23Q40 37 24 43Q8 37 8 23V11Z" class="fill"/><path d="M16 24L22 30L33 18" class="cut-line"/></g>
    <g class="i-off"><path d="M24 6L39 12V23Q39 36 24 42Q9 36 9 23V12Z" class="line"/><path d="M8 42L40 6" class="line"/></g>`,
  ignition: `
    <g class="i-on"><path d="${BARREL}" class="fill" fill-rule="evenodd" transform="rotate(60 24 29)"/>
      <path d="M43.9 17.5L45.6 16.5" class="line"/><path d="M24 6V4M4.1 17.5L2.4 16.5" class="line dim"/></g>
    <g class="i-off"><path d="${BARREL}" class="fill" fill-rule="evenodd"/>
      <path d="M24 6V4" class="line"/><path d="M43.9 17.5L45.6 16.5M4.1 17.5L2.4 16.5" class="line dim"/></g>`,
  alarm: `
    <g class="i-on">${SIREN}<path d="M24 8V4M11.8 12.8L9 10M36.2 12.8L39 10M7 25H3M41 25H45" class="line"/></g>
    <g class="i-off"><g transform="translate(-4.8 -10.2) scale(1.2)">${SIREN}</g></g>`,
};

const statusIcon = (id) => `
  <div class="status part" data-part="${id}"><div class="target" data-target="${id}">
    <svg viewBox="0 0 48 48" aria-hidden="true">${ICONS[id]}</svg><span class="q" aria-hidden="true">?</span>
  </div></div>`;

// Farben und Symbole, für beide Karten gleich.
const SHARED_CSS = `
:host {
  display: block;
  --c-open: var(--error-color, #db4437);
  --c-maybe: var(--warning-color, #ffa600);
  --c-ok: var(--success-color, #43a047);
  --c-none: var(--secondary-text-color, #727272);
  --c-ign: var(--amber-color, #ffc107);
}
.i-on, .i-off { display: none; }
[data-state=on] .i-on, [data-state=off] .i-off, [data-state=unknown] .i-off { display: inline; }
.q { display: none; position: absolute; inset: 0; text-align: center; font: 700 38px/64px sans-serif; }
[data-state=unknown] .q { display: block; }
.line { fill: none; stroke: currentColor; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
.fill { fill: currentColor; } .dim { opacity: .4; }
.cut { fill: var(--card-background-color, #fff); }
.cut-line { fill: none; stroke: var(--card-background-color, #fff); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
`;

const CSS = `${SHARED_CSS}
ha-card { overflow: hidden; }
.box { container-type: inline-size; }
.grid {
  display: grid; gap: 12px 8px; padding: 14px 12px;
  grid-template-columns: 1.25fr 1fr;
  grid-template-areas: "status status" "left left" "right right" "rear roof";
  max-width: 1160px; margin: 0 auto; align-items: center;
}
.bar { grid-area: status; display: flex; justify-content: space-evenly; }
.view { width: 100%; display: block; overflow: visible; }
.left { grid-area: left; } .right { grid-area: right; }
.rear { grid-area: rear; max-height: 190px; } .roof { grid-area: roof; max-height: 190px; }
@container (min-width: 640px) {
  .grid { grid-template-columns: 1fr 1fr; gap: 16px 28px; padding: 18px 20px;
    grid-template-areas: "status status" "left right" "rear roof"; }
  .rear, .roof { max-height: 230px; }
}

/* Kopfzeile */
.status .target { position: relative; width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center;
  color: var(--c); background: color-mix(in srgb, var(--c) 16%, transparent); transition: color .3s, background .3s; }
.status svg { width: 40px; height: 40px; }
.status { --c: var(--c-none); }
.status[data-part=locked][data-state=on], .status[data-part=armed][data-state=on] { --c: var(--c-open); }
.status[data-part=locked][data-state=off], .status[data-part=armed][data-state=off] { --c: var(--c-ok); }
.status[data-part=ignition][data-state=on] { --c: var(--c-ign); }
.status[data-part=alarm][data-state=on] { --c: var(--c-open); }
.status[data-state=unknown] svg { opacity: .22; }
.status[data-state=unknown] .target { background: none; box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--c) 35%, transparent); }

/* Fahrzeug */
.body, .panel { fill: #f4f5f6; stroke: #8b9095; stroke-width: 1.2; }
.crease { fill: none; stroke: #c3c7ca; stroke-width: 1; }
.crease-fill { fill: #e4e7e9; }
.decor { fill: #7d736c; }
.plastic { fill: #26282b; stroke: #686d72; stroke-width: .8; }
.hatch { fill: #f4f5f6; stroke: #26282b; stroke-width: 4; }
.awning { fill: #2b2e31; stroke: #7b8186; } .awning-line { stroke: #5b6065; stroke-width: 1.5; }
.rail { fill: #a9adb1; stroke: #63686c; stroke-width: .8; }
.tyre { fill: #1c1d1f; stroke: #7b8186; } .rim { fill: #101113; stroke: #55595e; stroke-width: 1.5; }
.spokes path { stroke: #5a5e63; stroke-width: 3; stroke-linecap: round; } .hub { fill: #7a7e83; }
.lamp { fill: #cfd8df; stroke: #7b8288; } .marker { fill: #ff9e2c; }
.tail { fill: #2a1416; } .tail-red { fill: #d5262c; }
.plate { fill: #fff; stroke: #26282b; stroke-width: 1.5; }
.solar { fill: #1d2540; stroke: #c9ced2; stroke-width: 1.2; } .solar-grid { fill: none; stroke: #56648c; stroke-width: .6; }
.ridge { fill: none; stroke: #f7f8f9; stroke-width: 3.5; } .wiper { fill: none; stroke: #1b1d1f; stroke-width: 2; }
.tint { fill: #2c2733; } .cab-glass { fill: #39444a; stroke: #1b1d1f; stroke-width: 2; } .cab-post { stroke: #1b1d1f; stroke-width: 4; }
.shadow { fill: #000; opacity: .16; }
.frame { fill: #17181a; } .glass { fill: #46525a; } .slat { stroke: #8d979d; stroke-width: 2.5; } .shine { stroke: #7f8d96; stroke-width: 4; stroke-linecap: round; opacity: .6; }

/* Öffnungen */
.hit { fill: transparent; }
.opening { fill: #17181a; stroke: var(--c-open); stroke-width: 4; opacity: 0; pointer-events: none; }
.part[data-state=open] > .opening { opacity: 1; }
.door > .leaf { transition: transform .45s ease; }
.door[data-state=open] > .leaf { transform: var(--open); }
.when-open { display: none; }
.window[data-state=open] > .leaf > .target > .when-open { display: inline; }
.window[data-state=open] > .leaf > .target > .when-closed { display: none; }
.hole { fill: color-mix(in srgb, var(--c-open) 30%, #17181a); }
.strut { stroke: #a9b1b6; stroke-width: 1.5; }
.pane { fill: #46525a; stroke: var(--c-open); stroke-width: 1.5; stroke-linejoin: round; }
.outline { fill: none; stroke: none; stroke-width: 4; stroke-linejoin: round; pointer-events: none; }
.part[data-state=open] > .leaf > .target > .outline { stroke: var(--c-open); }
.window[data-state=open] > .leaf > .target > .outline { stroke-width: 1.5; }
.part[data-state=possible] > .leaf > .target > .outline { stroke: var(--c-maybe); stroke-width: 6; stroke-dasharray: 13 7;
  fill: color-mix(in srgb, var(--c-maybe) 22%, transparent); }
.part[data-state=unknown] > .leaf > .target > .outline { stroke: #868c91; stroke-width: 3.5; stroke-dasharray: .1 7; stroke-linecap: round;
  fill: rgb(244 245 246 / .62); }

.target { outline: none; }
.target[tabindex] { cursor: pointer; }
.status .target:focus-visible { box-shadow: 0 0 0 3px var(--primary-color, #03a9f4); }
.target:focus-visible > .outline { stroke: var(--primary-color, #03a9f4) !important; stroke-width: 6 !important; }
.battery { display: none; }
.battery[data-state=low] { display: inline; }
.bat-bg { fill: #fff; stroke: #8b9095; stroke-width: 1; }
.bat-line { fill: none; stroke: var(--c-open); stroke-width: 2.5; }
.bat-fill { fill: var(--c-open); }
.target:focus-visible > .bat-bg { stroke: var(--primary-color, #03a9f4); stroke-width: 4; }
@media (prefers-reduced-motion: reduce) { .door > .leaf, .status .target { transition: none; } }
`;

const TEMPLATE = `<style>${CSS}</style>
<ha-card><div class="box"><div class="grid">
  <div class="bar">${Object.keys(STATUS).map(statusIcon).join("")}</div>
  ${LEFT}${RIGHT}${REAR}${ROOF}
</div></div></ha-card>`;

/* ------------------------------------------------------------------ Karte */

/** Abonniert einen Kontext des HA-Frontends. Gibt die Funktion zum Abmelden zurück. */
function requestContext(element, name, onValue) {
  let stop;
  const request = new Event("context-request", { bubbles: true, composed: true, cancelable: true });
  request.context = name;
  request.subscribe = true;
  request.callback = (value, unsubscribe) => {
    stop = unsubscribe;
    onValue(value);
  };
  element.dispatchEvent(request);
  return () => stop?.();
}

const suggest = (hass, domain, key) =>
  SUGGESTIONS[key].map((s) => `${domain}.thitronik_${s}`).find((id) => hass?.states?.[id]);

const SUGGESTIONS = {
  locked: ["verriegelt"],
  armed: ["scharf"],
  ignition: ["zundung", "zuendung"],
  alarm: ["alarm"],
  gas_alarm: ["gasalarm"],
  door_any: ["tur", "tuer"],
};

// Kurze Beschriftungen für den Editor: [Fenster, zugehörige Batterie]
const WINDOW_FIELDS = {
  left_front: ["Links vorn", "links vorn"],
  left_middle: ["Links Mitte (klein)", "links Mitte"],
  left_rear: ["Links hinten", "links hinten"],
  right_front: ["Rechts vorn (Schiebetür)", "rechts vorn"],
  right_rear: ["Rechts hinten", "rechts hinten"],
  rear_left: ["Heck links", "Heck links"],
  rear_right: ["Heck rechts", "Heck rechts"],
  roof_front: ["Dachluke vorn", "Dachluke vorn"],
  roof_rear: ["Dachluke hinten", "Dachluke hinten"],
};

class ThitronikCard extends HTMLElement {
  constructor() {
    super();
    this._config = {};
    this._shown = {};
    this.attachShadow({ mode: "open" }).innerHTML = TEMPLATE;
    this._parts = new Map();
    for (const part of this.shadowRoot.querySelectorAll("[data-part]")) {
      const id = part.dataset.part;
      this._parts.set(id, { part, targets: this.shadowRoot.querySelectorAll(`[data-target="${id}"]`) });
    }
    this.shadowRoot.addEventListener("click", (ev) => this._activate(ev));
    this.shadowRoot.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      this._activate(ev);
    });
  }

  setConfig(config) {
    validateConfig(config);
    this._config = config;
    this._update();
  }

  // Home Assistant stellt die Zustände über den Kontext "states" bereit …
  connectedCallback() {
    this._unsubscribe = requestContext(this, "states", (states) => {
      this._fromContext = true;
      this._states = states;
      this._update();
    });
    this._update();
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = undefined;
    this._fromContext = false;
  }

  // … ältere Versionen nur über "hass".
  set hass(hass) {
    if (this._fromContext || hass?.states === this._states) return;
    this._states = hass?.states;
    this._update();
  }

  _update() {
    this._model = computeModel(this._config, this._states);
    for (const [id, item] of Object.entries(this._model)) {
      const key = `${item.state}|${item.entity}|${item.label}`;
      if (this._shown[id] === key) continue;
      this._shown[id] = key;
      const { part, targets } = this._parts.get(id);
      part.dataset.state = item.state;
      targets.forEach((target) => this._label(target, item));
    }
  }

  _label(target, { entity, label }) {
    if (target.getAttribute("aria-hidden") === "true") return;
    const title = target.querySelector(":scope > title");
    if (title) title.textContent = label;
    else target.title = label;
    target.setAttribute("aria-label", label);
    target.setAttribute("role", entity ? "button" : "img");
    if (entity) target.setAttribute("tabindex", "0");
    else target.removeAttribute("tabindex");
  }

  _activate(ev) {
    const target = ev.target.closest?.("[data-target]");
    const entityId = target && this._model[target.dataset.target]?.entity;
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
  }

  getCardSize() {
    return 11;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  static getStubConfig(hass) {
    const config = {};
    for (const key of Object.keys(SUGGESTIONS)) {
      const entity = suggest(hass, "binary_sensor", key);
      if (entity) config[key] = entity;
    }
    return config;
  }

  static getConfigForm() {
    const field = (name, label) => ({ name, label, selector: { entity: { filter: { domain: "binary_sensor" } } } });
    // Gruppen ohne Namen ordnen nur an, "windows" und "batteries" bestimmen den Platz in der Konfiguration.
    const windowRow = ([id, [window, battery]]) => ({
      type: "grid",
      name: "",
      schema: [
        { type: "grid", name: "windows", schema: [field(id, window)] },
        { type: "grid", name: "batteries", schema: [field(id, `Batterie ${battery}`)] },
      ],
    });
    return {
      schema: [
        field("locked", "Verriegelt"),
        field("armed", "Scharf"),
        field("ignition", "Zündung"),
        field("alarm", "Alarm"),
        field("gas_alarm", "Gasalarm"),
        field("door_any", "Tür (Sammelmeldung der Anlage)"),
        { type: "expandable", name: "doors", title: "Türen", schema: Object.entries(DOORS).map((d) => field(...d)) },
        { type: "expandable", name: "", title: "Fenster", schema: Object.entries(WINDOW_FIELDS).map(windowRow) },
      ],
      computeLabel: (schema) => schema.label,
      computeHelper: (schema) => {
        if (schema.name === "door_any") {
          return "Meldet nur, dass irgendeine Tür offen ist. Eigene Türsensoren haben Vorrang.";
        }
        return schema.title === "Fenster" ? "Heckfenster: links und rechts von hinten gesehen." : undefined;
      },
      assertConfig: validateConfig,
    };
  }
}

/* ------------------------------------------------------------ Bedienkarte */

const SLIDERS = {
  locked: {
    switchLabel: "Schalter zum Verriegeln",
    action: { on: "Verriegeln", off: "Entriegeln" },
    busy: { on: "Wird verriegelt …", off: "Wird entriegelt …" },
  },
  armed: {
    switchLabel: "Schalter zum Schärfen",
    action: { on: "Schärfen", off: "Entschärfen" },
    busy: { on: "Wird geschärft …", off: "Wird entschärft …" },
  },
};

const TRIGGER_AT = 0.9; // Anteil des Wegs, ab dem Loslassen auslöst

const CONTROL_CSS = `${SHARED_CSS}
.sliders { display: grid; gap: 12px; padding: 14px 12px; max-width: 560px; margin: 0 auto; }
.empty { margin: 0; text-align: center; color: var(--secondary-text-color, #727272); }
.slider { --c: var(--c-none); --knob: 64px; padding: 4px; border-radius: 36px;
  background: color-mix(in srgb, var(--c) 18%, transparent); transition: background .3s; }
.slider[data-state=on] { --c: var(--c-open); }
.slider[data-state=off] { --c: var(--c-ok); }
.slider[hidden], .empty[hidden] { display: none; }
.rail { position: relative; height: var(--knob); }
.text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center;
  font-size: 16px; line-height: 1.2; font-weight: 500; color: var(--primary-text-color, #212121); user-select: none; -webkit-user-select: none; }
.text span { flex: 1; }
[data-side=left] .text { padding-left: var(--knob); }
[data-side=right] .text { padding-right: var(--knob); }
[data-side=middle] .text { gap: var(--knob); }
[data-phase=drag] .text { opacity: var(--fade); }
.knob { position: absolute; top: 0; left: calc(var(--pos) * (100% - var(--knob))); width: var(--knob); height: var(--knob);
  border-radius: 50%; display: grid; place-items: center; color: #fff; background: var(--c); box-shadow: 0 1px 4px #0006;
  cursor: grab; touch-action: pan-y; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  outline: none; transition: left .25s ease, background .3s; }
.knob svg { width: 40px; height: 40px; }
.knob .cut { fill: var(--c); } .knob .cut-line { stroke: var(--c); }
.knob[aria-disabled=true] { cursor: default; }
.knob:focus-visible { box-shadow: 0 0 0 3px var(--card-background-color, #fff), 0 0 0 6px var(--primary-color, #03a9f4); }
[data-state=unknown] .knob svg { opacity: .3; }
[data-phase=drag] .knob { cursor: grabbing; transition: none; }
[data-phase=pending] .knob { animation: pulse 1.1s ease-in-out infinite alternate; }
@keyframes pulse { to { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .slider, .knob { transition: none; } [data-phase=pending] .knob { animation: none; opacity: .6; } }
`;

const CONTROL_TEMPLATE = `<style>${CONTROL_CSS}</style>
<ha-card><div class="sliders">
  <p class="empty">Kein Schieber ausgewählt</p>
  ${Object.keys(SLIDERS).map((id) => `
  <div class="slider" data-slider="${id}"><div class="rail">
    <div class="text" role="status"></div>
    <div class="knob" role="switch"><svg viewBox="0 0 48 48" aria-hidden="true">${ICONS[id]}</svg><span class="q" aria-hidden="true">?</span></div>
  </div></div>`).join("")}
</div></ha-card>`;

/**
 * Ein Schieber. Die Ruhelage ist der bestätigte Zustand: rechts ein, links aus.
 * Phasen: idle    ruht
 *         drag    wird gezogen
 *         ready   per Pfeiltaste vorgelegt, Enter löst aus
 *         pending Kommando gesendet, Bestätigung steht aus
 *         failed  nicht bestätigt, Meldung sichtbar
 */
class Slider {
  constructor(id, root, send) {
    this.id = id;
    this.root = root;
    this.send = send;
    this.rail = root.querySelector(".rail");
    this.text = root.querySelector(".text");
    this.knob = root.querySelector(".knob");
    this.state = null;
    this.hasSwitch = false;
    this.phase = "idle";

    this.knob.addEventListener("pointerdown", (ev) => this._start(ev));
    this.knob.addEventListener("pointermove", (ev) => this._move(ev));
    this.knob.addEventListener("pointerup", (ev) => this._end(ev));
    for (const type of ["pointercancel", "lostpointercapture"]) {
      this.knob.addEventListener(type, (ev) => ev.pointerId === this._drag?.pointer && this.reset());
    }
    this.knob.addEventListener("keydown", (ev) => this._key(ev));
    this.knob.addEventListener("blur", () => this.phase === "ready" && this.reset());
    this.render();
  }

  get target() {
    return this.state === "on" ? "off" : "on";
  }

  get enabled() {
    return this.state !== null && this.hasSwitch && this.phase !== "pending";
  }

  /** Neuer bestätigter Zustand. Jeder Wechsel beendet, was gerade läuft. */
  update(state, hasSwitch) {
    if (state === this.state && hasSwitch === this.hasSwitch) return;
    this.state = state;
    this.hasSwitch = hasSwitch;
    this.reset();
  }

  reset() {
    this._enter("idle");
  }

  _enter(phase) {
    clearTimeout(this._timer);
    this._drag = null;
    this.phase = phase;
    this.render();
  }

  _start(ev) {
    if (!this.enabled || !ev.isPrimary || ev.button !== 0) return;
    this._enter("drag");
    this._drag = { pointer: ev.pointerId, x: ev.clientX, share: 0 };
    this.render();
    this.knob.setPointerCapture(ev.pointerId);
  }

  _move(ev) {
    if (ev.pointerId !== this._drag?.pointer) return;
    const way = this.rail.clientWidth - this.knob.offsetWidth;
    const moved = (ev.clientX - this._drag.x) * (this.target === "on" ? 1 : -1);
    this._drag.share = way > 0 ? Math.min(1, Math.max(0, moved / way)) : 0;
    this.render();
  }

  _end(ev) {
    if (ev.pointerId !== this._drag?.pointer) return;
    this._move(ev);
    if (this._drag.share >= TRIGGER_AT) this._fire();
    else this.reset();
  }

  _key(ev) {
    if (!this.enabled || this.phase === "drag" || ev.repeat) return;
    if (ev.key === (this.target === "on" ? "ArrowRight" : "ArrowLeft")) this._enter("ready");
    else if (this.phase !== "ready") return;
    else if (ev.key === "Enter" || ev.key === " ") this._fire();
    else if (["Escape", "ArrowLeft", "ArrowRight"].includes(ev.key)) this.reset();
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  async _fire() {
    this._enter("pending");
    const timer = (this._timer = setTimeout(() => this._fail(), ThitronikControlCard.CONFIRM_MS));
    try {
      await this.send(this.target);
    } catch {
      // Nur melden, wenn noch dasselbe Kommando läuft.
      if (this.phase === "pending" && this._timer === timer) this._fail();
    }
  }

  _fail() {
    this._enter("failed");
    this._timer = setTimeout(() => this.reset(), ThitronikControlCard.NOTICE_MS);
  }

  render() {
    const { id, state, phase, target } = this;
    const rest = state === null ? 0.5 : state === "on" ? 1 : 0;
    const share = phase === "drag" ? this._drag?.share ?? 0 : phase === "pending" || phase === "ready" ? 1 : 0;
    const pos = state === null ? rest : rest + share * (target === "on" ? 1 : -1);
    this.root.dataset.state = state ?? "unknown";
    this.root.dataset.phase = phase;
    // Beim Ziehen bleibt der Text stehen und verblasst, sonst steht er neben dem Griff.
    this.root.dataset.side = state === null ? "middle" : (phase === "drag" ? rest : pos) === 1 ? "right" : "left";
    this.root.style.setProperty("--pos", pos);
    this.root.style.setProperty("--fade", 1 - share);

    const html = this._text();
    if (html !== this._shownText) this.text.innerHTML = this._shownText = html;
    const name = STATUS[id];
    this.knob.setAttribute("aria-checked", String(state === "on"));
    this.knob.setAttribute("aria-label", `${name.name}: ${state ? name[state] : STATE_TEXT.unknown}`);
    this.knob.setAttribute("aria-disabled", String(!this.enabled));
    this.knob.setAttribute("tabindex", "0");
  }

  _text() {
    const action = SLIDERS[this.id].action[this.target];
    if (this.state === null) return "<span>Zustand</span> <span>unbekannt</span>";
    if (!this.hasSwitch) return "Kein Schalter zugeordnet";
    if (this.phase === "pending") return SLIDERS[this.id].busy[this.target];
    if (this.phase === "failed") return "Nicht bestätigt";
    if (this.phase === "ready") return `${action}: Enter drücken`;
    return this.target === "on" ? `${action} ›` : `‹ ${action}`;
  }
}

class ThitronikControlCard extends HTMLElement {
  static CONFIRM_MS = 10000; // Die Firmware versucht es bis zu 8 s lang.
  static NOTICE_MS = 5000;

  constructor() {
    super();
    this._config = {};
    this.attachShadow({ mode: "open" }).innerHTML = CONTROL_TEMPLATE;
    this._sliders = Object.keys(SLIDERS).map(
      (id) => new Slider(id, this.shadowRoot.querySelector(`[data-slider="${id}"]`), (target) => this._send(id, target))
    );
  }

  setConfig(config) {
    validateControlConfig(config);
    this._config = config;
    for (const slider of this._sliders) {
      slider.root.hidden = config[`show_${slider.id}`] !== true;
      slider.reset();
    }
    this.shadowRoot.querySelector(".empty").hidden = this._sliders.some((slider) => !slider.root.hidden);
    this._update();
  }

  connectedCallback() {
    this._unsubscribe = [
      requestContext(this, "states", (states) => {
        this._fromContext = true;
        this._states = states;
        this._update();
      }),
      requestContext(this, "hassApi", (api) => (this._api = api)),
    ];
  }

  disconnectedCallback() {
    this._unsubscribe?.forEach((stop) => stop());
    this._unsubscribe = undefined;
    this._fromContext = false;
    this._api = undefined;
    this._sliders.forEach((slider) => slider.reset());
  }

  // Für Versionen ohne Kontext.
  set hass(hass) {
    this._hass = hass;
    if (this._fromContext || hass?.states === this._states) return;
    this._states = hass?.states;
    this._update();
  }

  /** Angezeigt wird nur der Binärsensor: Der Schalter zeigt schon vor der Bestätigung den Zielzustand. */
  _update() {
    for (const slider of this._sliders) {
      slider.update(readState(this._states, this._config[slider.id]), Boolean(this._config[`${slider.id}_switch`]));
    }
  }

  async _send(id, target) {
    const api = this._api ?? this._hass;
    await api.callService("switch", `turn_${target}`, { entity_id: this._config[`${id}_switch`] });
  }

  getCardSize() {
    return 2 * Math.max(1, this._sliders.filter((slider) => !slider.root.hidden).length);
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  static getStubConfig(hass) {
    const config = { show_locked: true, show_armed: true };
    for (const id of Object.keys(SLIDERS)) {
      const sensor = suggest(hass, "binary_sensor", id);
      const control = suggest(hass, "switch", id);
      if (sensor) config[id] = sensor;
      if (control) config[`${id}_switch`] = control;
    }
    return config;
  }

  static getConfigForm() {
    const entity = (name, label, domain) => ({ name, label, selector: { entity: { filter: { domain } } } });
    return {
      schema: Object.entries(SLIDERS).flatMap(([id, { action, switchLabel }]) => [
        { name: `show_${id}`, label: `Schieber ${action.on}/${action.off} anzeigen`, selector: { boolean: {} } },
        {
          type: "grid",
          name: "",
          schema: [
            entity(id, `Sensor ${STATUS[id].name}`, "binary_sensor"),
            entity(`${id}_switch`, switchLabel, "switch"),
          ],
        },
      ]),
      computeLabel: (schema) => schema.label,
      assertConfig: validateControlConfig,
    };
  }
}

function validateControlConfig(config) {
  if (!config || typeof config !== "object") throw new Error("Ungültige Konfiguration");
  for (const id of Object.keys(SLIDERS)) {
    for (const key of [id, `${id}_switch`]) {
      if (config[key] != null && typeof config[key] !== "string") throw new Error(`${key}: Entitäts-ID erwartet`);
    }
    const show = config[`show_${id}`];
    if (show != null && typeof show !== "boolean") throw new Error(`show_${id}: true oder false erwartet`);
  }
}

if (!customElements.get("thitronik-card")) {
  customElements.define("thitronik-card", ThitronikCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "thitronik-card",
    name: "Thitronik Fahrzeugkarte",
    description: "Verriegelung, Alarmanlage, Zündung, Alarm, Türen und Fenster am gezeichneten Fahrzeug",
    preview: true,
  });
}

if (!customElements.get("thitronik-control-card")) {
  customElements.define("thitronik-control-card", ThitronikControlCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "thitronik-control-card",
    name: "Thitronik Bedienkarte",
    description: "Verriegeln und Schärfen per Schieber, geschützt vor versehentlichem Antippen",
    preview: true,
  });
}
