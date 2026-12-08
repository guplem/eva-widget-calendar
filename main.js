// The Calendar widget. It talks to its host through fetch to relative paths, to the hosts of its
// manifest, Open-Meteo, and through the asks of contract 3 (postMessage to its parent). Inside Eva,
// eva/google-calendar/ answers with the person's calendar, eva/location.json with the last location
// and eva/state.json with the widget's own state. On GitHub Pages, these paths do not exist, so the
// mock files under example/ answer, the state stays in memory and no ask gets an answer. See the
// contract: https://github.com/guplem/eva/blob/main/docs/widgets.md
//
// calendar.js and forecast.js hold the logic. This file loads the data and draws it.
import {
  addDays,
  allDayLanes,
  allDayOn,
  chatText,
  clock,
  clockOf,
  dayName,
  dayOf,
  dayWindow,
  gridDays,
  hourHeight,
  hourRange,
  hoursOf,
  isWeekStart,
  layoutParts,
  menuEntries,
  menuPosition,
  moveExample,
  nextEvent,
  partsOn,
  rangeLabel,
  readCalendars,
  readEvents,
  readHiddenCalendars,
  readTasks,
  titleFilter,
  toggleCalendar,
  tasksCalendar,
  tasksCalendarId,
  tooltipPosition,
  untilText,
  visibleEvents,
  whenParts,
  withTasks,
} from "./calendar.js";
import {
  airQualityOf,
  airQualityUrl,
  chartLayers,
  chartScale,
  cloudCurtain,
  degrees,
  forecastUrl,
  geocodeUrl,
  heightOf,
  pointOf,
  readForecast,
  rainLevel,
  readPlace,
  sky,
  twilight,
  weatherAt,
  weatherBetween,
  weatherOfDays,
  townNames,
} from "./forecast.js";

const sizes = ["small", "medium", "large", "tall", "xlarge", "full", "header"];
/** The first day of the mock events: the demo moves it to today. */
const exampleAnchor = "2026-01-01";
const windowDays = 7;
const requestTimeoutMs = 15_000;
const locationTimeoutMs = 8000;
const calendarRefreshMs = 5 * 60_000;
const weatherRefreshMs = 30 * 60_000;
/** At most this many places of events get their own forecast, so a busy week asks little. */
const placesMax = 12;
const tickMs = 60_000;
/** How long the widget waits for Eva's answer to hello: outside Eva no answer comes. */
const helloWaitMs = 400;
const askWaitMs = 5000;
const svgSpace = "http://www.w3.org/2000/svg";
const noCalendar = "Your calendar did not load. The widget tries again in a few minutes.";

const root = document.querySelector(".widget");
const part = (role) => root.querySelector(`[data-role="${role}"]`);

const state = {
  size: "full",
  unit: "celsius",
  /** The firstDayOfWeek input: the day that starts a week, where the grid draws a stronger line. */
  firstDayOfWeek: "monday",
  /** The layers of the chart in each day's head that the inputs show: see chartLayers. */
  layers: chartLayers({}),
  /** loading, ready, off (Eva answers null) or error. */
  calendar: "loading",
  calendars: new Map(),
  events: [],
  /** The tasks with a due day, or null when Eva gives none: no input, no login, or Tasks off. */
  tasks: null,
  /** The events that show: none of a hidden calendar, and none with a title that hideTitles hides. */
  shown: [],
  /** The ids of the hidden calendars. */
  hidden: [],
  /** The widget's state of eva/state.json, or null outside Eva, where it stays in memory. */
  saved: null,
  /** The test of the hideTitles input, or null. */
  hideTitle: null,
  /** The asks that Eva approved, from her answer to hello: empty outside Eva. */
  asks: new Set(),
  /** none (no location), ready or failed. */
  weather: "none",
  forecast: null,
  airQuality: null,
  /** The forecast at the place of an event, by the place's text: `{ name, forecast }`. */
  places: new Map(),
  today: dayOf(new Date()),
};
let calendarTimer = 0;
let drawFrame = 0;
let saving = 0;
/** Counts the taps on the legend, so a read that started before a tap does not undo it. */
let stateChanges = 0;

// --- Loading -------------------------------------------------------------------------------------

/**
 * The answer at an address: `{ status, body }`, with the JSON body when the answer is ok. Status 0
 * when no answer came, such as when the network is down or the request took too long.
 */
async function request(address) {
  try {
    const response = await fetch(address, { cache: "no-store", signal: AbortSignal.timeout(requestTimeoutMs) });
    return { status: response.status, body: response.ok ? await response.json() : undefined };
  } catch {
    return { status: 0, body: undefined };
  }
}

/**
 * A path of Eva's calendar or tasks, or its mock file when the path does not exist, as on GitHub
 * Pages. Inside Eva the path always answers, so a mock event or task never shows there.
 */
async function readEvaPath(folder, name, query = "") {
  const eva = await request(`eva/${folder}/${name}${query}`);
  if (eva.status === 200) return { example: false, body: eva.body };
  if (eva.status !== 404) return { failed: true };
  const example = await request(`example/${folder}/${name}`);
  return example.status === 200 ? { example: true, body: example.body } : { failed: true };
}

const readCalendarPath = (name, query = "") => readEvaPath("google-calendar", name, query);

/**
 * The tasks with a due day in the window. A failure keeps the tasks that the widget shows: the
 * tasks never stop the calendar.
 */
async function loadTasks(query, today) {
  const [lists, tasks] = await Promise.all([
    readEvaPath("google-tasks", "lists.json"),
    readEvaPath("google-tasks", "tasks.json", query),
  ]);
  if (lists.failed === true || tasks.failed === true) return state.tasks;
  return readTasks(tasks.example ? moveExample(tasks.body, exampleAnchor, today) : tasks.body, lists.body);
}

async function loadCalendar() {
  const today = dayOf(new Date());
  const query = `?from=${today}&to=${addDays(today, windowDays - 1)}`;
  const [calendars, events, tasks] = await Promise.all([
    readCalendarPath("calendars.json"),
    readCalendarPath("events.json", query),
    loadTasks(query, today),
    loadState(),
  ]);
  state.tasks = tasks;
  // A new day starts here, also when the load fails, so the minute tick does not ask again each minute.
  state.today = today;
  clearTimeout(calendarTimer);
  calendarTimer = setTimeout(() => void loadCalendar().then(drawAgain), calendarRefreshMs);
  if (calendars.failed === true || events.failed === true) {
    // A failure keeps the events that the widget shows, and the next load tries again. Only a
    // widget with no events yet says so.
    if (state.calendar !== "ready") state.calendar = "error";
    return;
  }
  const list = readCalendars(calendars.body);
  const found = readEvents(events.example ? moveExample(events.body, exampleAnchor, today) : events.body);
  if (list === null || found === null) {
    state.calendar = "off";
    return;
  }
  state.calendars = new Map(list.map((calendar) => [calendar.id, calendar]));
  if (state.tasks !== null) state.calendars.set(tasksCalendar().id, tasksCalendar());
  state.events = withTasks(found, state.tasks ?? []);
  state.calendar = "ready";
}

/**
 * The widget's own state in Eva, which every device shares: the hidden calendars. Outside Eva the
 * path answers 404, and the state stays in memory. A save on its way wins over a read.
 */
async function loadState() {
  const changes = stateChanges;
  const answer = await request("eva/state.json");
  const body = answer.body;
  if (answer.status !== 200 || typeof body !== "object" || body === null || Array.isArray(body)) return;
  if (saving > 0 || changes !== stateChanges) return;
  state.saved = body;
  state.hidden = readHiddenCalendars(body);
}

/** Saves the hidden calendars in Eva, with the other keys of the state as they were. */
async function saveState() {
  if (state.saved === null) return;
  state.saved = { ...state.saved, hiddenCalendars: state.hidden };
  saving += 1;
  try {
    await fetch("eva/state.json", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(state.saved),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    // The choice stays in memory, and the next tap saves it again.
  } finally {
    saving -= 1;
  }
}

/** A tap on a calendar's name in the legend hides its events, or shows them again. */
function toggleHidden(calendarId) {
  state.hidden = toggleCalendar(state.hidden, calendarId);
  stateChanges += 1;
  draw();
  void saveState();
}

/** The number of the person's calendars that are hidden now. */
function hiddenCount() {
  return state.hidden.filter((id) => state.calendars.has(id)).length;
}

function hiddenText() {
  const count = hiddenCount();
  return count === 1 ? "1 calendar hidden" : `${String(count)} calendars hidden`;
}

// --- The asks to Eva (contract 3) ---------------------------------------------------------------

let askId = 0;
const pendingAsks = new Map();

/**
 * Sends an ask to Eva, the parent window, and resolves with her answer, or with null when no
 * answer comes within `wait` milliseconds, as outside Eva. The message leaves at once, so an ask
 * sent from a tap carries the tap.
 */
function ask(message, wait) {
  if (window.parent === window) return Promise.resolve(null);
  askId += 1;
  const id = askId;
  return new Promise((resolve) => {
    pendingAsks.set(id, resolve);
    window.parent.postMessage({ eva: "widget", id, ...message }, "*");
    setTimeout(() => {
      if (pendingAsks.delete(id)) resolve(null);
    }, wait);
  });
}

function watchAnswers() {
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (typeof data !== "object" || data === null || data.eva !== "widget" || typeof data.id !== "number") return;
    const resolve = pendingAsks.get(data.id);
    if (resolve === undefined) return;
    pendingAsks.delete(data.id);
    resolve(data);
  });
}

/** Asks Eva which asks the person approved. With no answer, the entries that need Eva hide. */
async function hello() {
  const answer = await ask({ ask: "hello" }, helloWaitMs);
  const approved = answer?.ok === true && Array.isArray(answer.asks) ? answer.asks : [];
  state.asks = new Set(approved.filter((type) => type === "chat" || type === "open"));
}

/**
 * The browser's location, or null when the visitor does not allow it. The widget also stops
 * waiting by itself, because the browser's timeout does not run while it asks the visitor.
 */
function browserLocation() {
  if (!("geolocation" in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    setTimeout(() => resolve(null), locationTimeoutMs);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      () => resolve(null),
      { timeout: locationTimeoutMs, maximumAge: 600000 },
    );
  });
}

/** Eva's location first, then the browser's, then the mock one, as the contract says. */
async function findLocation() {
  const eva = await request("eva/location.json");
  if (eva.status === 200) return pointOf(eva.body);
  if (eva.status !== 404) return null;
  return (await browserLocation()) ?? pointOf((await request("example/location.json")).body);
}

/** The forecast never blocks the calendar: with no location or no answer, the calendar shows alone. */
async function loadWeather() {
  const point = await findLocation();
  if (point === null) {
    state.weather = "none";
    return;
  }
  const [forecast, air] = await Promise.all([request(forecastUrl(point, state.unit)), request(airQualityUrl(point))]);
  const read = readForecast(forecast.body);
  if (read === null) {
    // Keep the forecast that the widget shows, if any.
    if (state.forecast === null) state.weather = "failed";
    return;
  }
  state.forecast = read;
  state.airQuality = airQualityOf(air.body);
  state.weather = "ready";
  // The forecasts at the events' places get new too.
  placeForecasts.clear();
}

/** The point of each town's name, or null when the search found none: a town does not move. */
const towns = new Map();
/** The forecast at each point, by its two decimals, until the next load of the weather. */
const placeForecasts = new Map();
let placesRun = 0;

/** The town of an event's place, `{ name, latitude, longitude }`, or null: its names one by one. */
async function findTown(place) {
  for (const name of townNames(place)) {
    if (!towns.has(name)) {
      const answer = await request(geocodeUrl(name));
      // A failed search asks again at the next load.
      if (answer.status !== 200) continue;
      towns.set(name, readPlace(answer.body));
    }
    const town = towns.get(name);
    if (town !== null) return town;
  }
  return null;
}

/** The forecast at a town, in the time zone of the device, or null. */
async function forecastAt(town) {
  const key = `${town.latitude.toFixed(2)},${town.longitude.toFixed(2)}`;
  if (!placeForecasts.has(key)) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const read = readForecast((await request(forecastUrl(town, state.unit, zone))).body);
    if (read === null) return null;
    placeForecasts.set(key, read);
  }
  return placeForecasts.get(key);
}

/**
 * The forecast at the place of each shown event inside the days of the forecast, one place after
 * the other. An event whose place has no town keeps the forecast of the person's location. With no
 * forecast of that location, the widget asks for no other: the weather is off.
 */
async function loadPlaces() {
  placesRun += 1;
  const run = placesRun;
  if (state.weather !== "ready") return;
  const days = [...state.forecast.days.keys()];
  const first = days[0];
  const last = days[days.length - 1];
  const inside = (event) =>
    event.start === undefined
      ? event.date <= last && event.endDate >= first
      : dayOf(event.start) <= last && dayOf(event.end) >= first;
  const shown = visibleEvents(state.events, state.hidden, state.hideTitle);
  const places = [
    ...new Set(shown.filter((event) => event.place !== null && inside(event)).map((event) => event.place)),
  ]
    .filter((place) => townNames(place).length > 0)
    .slice(0, placesMax);
  const found = new Map();
  for (const place of places) {
    const town = await findTown(place);
    const forecast = town === null ? null : await forecastAt(town);
    // A newer run took over.
    if (run !== placesRun) return;
    if (forecast !== null) found.set(place, { name: town.name, forecast });
  }
  state.places = found;
}

/** Loads the forecasts at the events' places, then draws them. */
function refreshPlaces() {
  void loadPlaces().then(scheduleDraw);
}

/**
 * The forecast of an event: `{ forecast, name }`, at its place's town when the widget found it,
 * else at the person's location with a null name. Null with no forecast.
 */
function forecastOf(event) {
  if (state.weather !== "ready") return null;
  return state.places.get(event.place) ?? { forecast: state.forecast, name: null };
}

// --- Drawing helpers -----------------------------------------------------------------------------

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className !== undefined && className !== "") node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(svgSpace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

const cloudPath = "M7 19h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.7A3.2 3.2 0 0 0 7 19z";
const sunRays = [0, 45, 90, 135, 180, 225, 270, 315];

/** A weather icon: clear, partly, cloud, fog, rain, snow or storm, as the weather widget draws it. */
function icon(kind, isDay = true) {
  const picture = svg("svg", { viewBox: "0 0 24 24", class: `icon icon-${kind}`, "aria-hidden": "true" });
  const sun = (x, y, radius) => {
    const group = svg("g", { class: "icon-sun" });
    group.append(svg("circle", { cx: x, cy: y, r: radius }));
    for (const angle of sunRays) {
      const rad = (angle * Math.PI) / 180;
      const near = radius + 1.6;
      const far = radius + 3.4;
      group.append(
        svg("line", {
          x1: x + near * Math.cos(rad),
          y1: y + near * Math.sin(rad),
          x2: x + far * Math.cos(rad),
          y2: y + far * Math.sin(rad),
        }),
      );
    }
    return group;
  };
  const moon = (x, y) =>
    svg("path", {
      class: "icon-moon",
      d: `M${String(x + 3)} ${String(y - 5.5)}a6 6 0 1 0 3.2 9.6A5 5 0 0 1 ${String(x + 3)} ${String(y - 5.5)}z`,
    });
  const cloud = (shift = 0) =>
    svg("path", { class: "icon-cloud", d: cloudPath, transform: `translate(0 ${String(shift)})` });
  if (kind === "clear") picture.append(isDay ? sun(12, 12, 4.5) : moon(10, 12));
  else if (kind === "partly") picture.append(isDay ? sun(8.5, 8, 3) : moon(7, 8), cloud(1.5));
  else if (kind === "cloud") picture.append(cloud());
  else if (kind === "fog") {
    for (const y of [8, 12, 16]) picture.append(svg("line", { class: "icon-fog", x1: 4, y1: y, x2: 20, y2: y }));
  } else {
    picture.append(cloud(-3));
    for (const x of [8.5, 12.5, 16.5]) {
      if (kind === "snow") picture.append(svg("circle", { class: "icon-snow", cx: x - 0.5, cy: 19.5, r: 1.1 }));
      else if (kind === "rain")
        picture.append(svg("line", { class: "icon-rain", x1: x, y1: 18, x2: x - 1.5, y2: 21.5 }));
    }
    if (kind === "storm") picture.append(svg("path", { class: "icon-bolt", d: "M13 15l-3 4h3l-2 4 5-5.5h-3l2-2.5z" }));
  }
  return picture;
}

const unknownCalendar = { name: "Calendar", color: null, pattern: "solid" };

/** Gives a node the colour of a calendar, and the pattern of its swatch in the legend and the menu. */
function paint(node, calendarId) {
  const calendar = state.calendars.get(calendarId) ?? unknownCalendar;
  node.classList.add(`pattern-${calendar.pattern}`);
  // The CSS object model is not an inline style: Eva's Content Security Policy allows it.
  if (calendar.color !== null) node.style.setProperty("--calendar-colour", calendar.color);
  return node;
}

function timeText(event) {
  return event.allDay ? "All day" : `${clockOf(event.start)}–${clockOf(event.end)}`;
}

/** The event of each drawn event node, for its details. */
const eventOf = new WeakMap();

/**
 * An event as a button that opens its menu. `place` names where it is drawn, such as a day, so a
 * redraw finds the same node again for its details and its menu. Each one takes the keyboard
 * focus, which shows its details.
 */
function eventNode(event, className, place) {
  const node = element("button", className);
  node.type = "button";
  node.setAttribute("aria-haspopup", "menu");
  node.setAttribute("aria-expanded", "false");
  node.dataset.key = `${event.id}|${place}`;
  eventOf.set(node, event);
  if (event.task !== undefined) {
    node.classList.add("is-task");
    if (event.task.completed) node.classList.add("is-done");
  }
  return paint(node, event.calendarId);
}

/** A small folder: the mark of a project. */
function folderIcon() {
  const picture = svg("svg", { viewBox: "0 0 16 16", class: "folder-icon", "aria-hidden": "true" });
  picture.append(
    svg("path", { d: "M1.75 4a1 1 0 0 1 1-1h3.4l1.5 1.6h5.6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" }),
  );
  return picture;
}

/** The strokes of each line icon of the details and the menu, on a 16 x 16 box. */
const lineIcons = {
  clock: [
    ["circle", { cx: 8, cy: 8, r: 6 }],
    ["path", { d: "M8 4.8V8l2.2 1.4" }],
  ],
  place: [
    ["path", { d: "M8 14.5s4.5-4.3 4.5-7.7a4.5 4.5 0 0 0-9 0c0 3.4 4.5 7.7 4.5 7.7z" }],
    ["circle", { cx: 8, cy: 6.8, r: 1.6 }],
  ],
  notes: [["path", { d: "M3 4h10M3 8h10M3 12h6" }]],
  rain: [["path", { d: "M8 2.2s4 4.4 4 7.3a4 4 0 0 1-8 0c0-2.9 4-7.3 4-7.3z" }]],
  chat: [["path", { d: "M2.5 3h11v7.5h-6.2L4.5 13v-2.5h-2z" }]],
  project: [
    ["path", { d: "M1.75 4a1 1 0 0 1 1-1h3.4l1.5 1.6h5.6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" }],
  ],
  maps: [
    ["path", { d: "M8 1.6 14.4 8 8 14.4 1.6 8z" }],
    ["path", { d: "M6.1 9.6V7.5h3.6M8.4 5.9l1.6 1.6-1.6 1.6" }],
  ],
  call: [
    ["rect", { x: 1.8, y: 4.3, width: 8.4, height: 7.4, rx: 1.5 }],
    ["path", { d: "M10.2 7.1l4-2.3v6.4l-4-2.3" }],
  ],
  task: [["rect", { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5 }]],
  taskDone: [
    ["rect", { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5 }],
    ["path", { d: "M5.2 8.2 7.2 10.2 10.9 5.9" }],
  ],
  close: [["path", { d: "M4 4l8 8M12 4l-8 8" }]],
  details: [["path", { d: "M9.5 2.5h4v4M13.5 2.5 9.3 6.7M6.5 13.5h-4v-4M2.5 13.5l4.2-4.2" }]],
  google: [
    ["rect", { x: 2.3, y: 3.2, width: 11.4, height: 10.5, rx: 1.5 }],
    ["path", { d: "M2.3 6.6h11.4M5.3 1.8v2.8M10.7 1.8v2.8" }],
  ],
};

/** A small line icon, in the colour of the text, for a line of the details or an entry of the menu. */
function lineIcon(kind) {
  const picture = svg("svg", { viewBox: "0 0 16 16", class: `line-icon line-icon-${kind}`, "aria-hidden": "true" });
  for (const [tag, attributes] of lineIcons[kind]) picture.append(svg(tag, attributes));
  return picture;
}

/** The mark of an event with a project, for the event's block. A screen reader reads "Project". */
function projectMark() {
  const mark = element("span", "project-mark");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", "Project");
  mark.append(folderIcon());
  return mark;
}

/** The box of a task before its title: ticked when the task is done. A screen reader reads it. */
function taskMark(completed) {
  const mark = element("span", "task-mark");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", completed ? "Done task" : "Task");
  mark.append(lineIcon(completed ? "taskDone" : "task"));
  return mark;
}

/** The title of an event, with the mark of its project before it when there is one and it fits. */
function titleNode(tag, className, event, fits = true) {
  const title = element(tag, className);
  if (event.task !== undefined) title.append(taskMark(event.task.completed));
  if (event.project !== null && fits) title.append(projectMark());
  title.append(event.title);
  return title;
}

function weatherDay(day) {
  return state.weather === "ready" ? (state.forecast.days.get(day) ?? null) : null;
}

function dayLabel(day) {
  const name = dayName(day, state.today);
  return `${name.weekday} ${String(name.date)}`;
}

// --- Small: the next event, and the temperature now -----------------------------------------------

function drawSmall(view) {
  const now = new Date();
  const next = nextEvent(state.shown, now);
  const box = element("div", "small");
  if (next === null) {
    const hidden = hiddenCount() > 0 ? ` ${hiddenText()}.` : "";
    box.append(element("p", "small-empty", `No events in the next ${String(windowDays)} days.${hidden}`));
  } else {
    const { event } = next;
    const card = eventNode(event, "small-next", "small");
    const when = next.now
      ? `Now · until ${clockOf(event.end)}`
      : `Next · ${untilText(event.start.getTime() - now.getTime())}`;
    const day = dayOf(event.start) === state.today ? "" : `${dayLabel(dayOf(event.start))}, `;
    card.append(
      element("span", "small-when", when),
      titleNode("b", "small-title", event),
      element("span", "small-time", `${day}${timeText(event)}${event.place === null ? "" : ` · ${event.place}`}`),
    );
    box.append(card);
  }
  const current = state.weather === "ready" ? state.forecast.now : null;
  if (current !== null) {
    const weather = element("p", "small-weather");
    const { text, icon: kind } = sky(current.code);
    weather.title = text;
    weather.append(icon(kind, current.isDay), element("span", "small-temperature", degrees(current.temperature)));
    box.append(weather);
  }
  view.replaceChildren(box);
}

// --- Medium and the list: events as rows ----------------------------------------------------------

/** The rows of one day: its all-day events, its events that did not end, and the line of now today. */
function agendaRows(day, now) {
  const rows = [];
  for (const event of allDayOn(state.shown, day)) {
    const row = element("li", "agenda-row");
    const box = eventNode(event, "agenda-event", `list-${day}`);
    box.append(titleNode("span", "agenda-title", event));
    row.append(element("span", "agenda-time", event.task === undefined ? "All day" : "Task"), box);
    rows.push(row);
  }
  const parts = partsOn(state.shown, day).filter((item) => item.event.end > now);
  let nowShown = day !== state.today;
  for (const { event, from } of parts) {
    if (!nowShown && event.start > now) {
      rows.push(nowRow(now));
      nowShown = true;
    }
    const row = element("li", "agenda-row");
    if (event.start <= now) row.classList.add("is-now");
    const box = eventNode(event, "agenda-event", `list-${day}`);
    box.append(titleNode("span", "agenda-title", event));
    if (event.place !== null) box.append(element("span", "agenda-place", event.place));
    row.append(element("span", "agenda-time", clock(from)), box);
    rows.push(row);
  }
  if (!nowShown && parts.length > 0) rows.push(nowRow(now));
  return rows;
}

function nowRow(now) {
  const row = element("li", "agenda-row now-row");
  row.setAttribute("aria-label", `Now, ${clockOf(now)}`);
  row.append(element("span", "agenda-time", clockOf(now)), element("span", "now-rule"));
  return row;
}

function weatherLine(day) {
  const forecast = weatherDay(day);
  if (forecast === null) return null;
  const line = element("span", "day-weather");
  const { text, icon: kind } = sky(forecast.code);
  line.title = text;
  const high = element("em", "", degrees(forecast.high));
  line.append(icon(kind), high, `/${degrees(forecast.low)}`);
  return line;
}

function drawMedium(view) {
  const now = new Date();
  const box = element("div", "medium");
  const current = state.weather === "ready" ? state.forecast.now : null;
  if (current !== null) {
    const { text, icon: kind } = sky(current.code);
    const line = element("p", "medium-weather");
    line.append(icon(kind, current.isDay), element("b", "", degrees(current.temperature)), text);
    box.append(line);
  }
  const today = element("section", "day-group");
  today.append(agendaList(agendaRows(state.today, now), "No more events today."));
  // Tomorrow fills the room that today leaves, such as in the evening.
  box.append(today, dayGroup(addDays(state.today, 1), now));
  view.replaceChildren(box);
  trimToFit(box);
}

function agendaList(rows, empty) {
  const list = element("ul", "agenda");
  if (rows.length === 0) list.append(element("li", "agenda-empty", empty));
  else list.append(...rows);
  return list;
}

/** A day of the list: its name and weather, then its rows. */
function dayGroup(day, now) {
  const group = element("section", "day-group");
  const head = element("h2", "day-group-head");
  const name = dayName(day, state.today);
  head.append(element("span", "day-group-name", name.relative ?? `${name.weekday} ${String(name.date)}`));
  const weather = weatherLine(day);
  if (weather !== null) head.append(weather);
  group.append(head, agendaList(agendaRows(day, now), "Nothing planned."));
  return group;
}

function drawList(view) {
  const now = new Date();
  const box = element("div", "day-list");
  box.append(...dayWindow(state.today, windowDays).map((day) => dayGroup(day, now)));
  view.replaceChildren(box);
  trimToFit(box);
}

/**
 * Keeps only the rows that fit the frame whole, in order, and the days that keep a row. A row cut in
 * half, or a day with only its name, says nothing.
 */
function trimToFit(box) {
  const bottom = box.getBoundingClientRect().bottom + 1;
  const rows = [...box.querySelectorAll(".agenda > li")];
  const first = rows.findIndex((row) => row.getBoundingClientRect().bottom > bottom);
  if (first < 0) return;
  for (const row of rows.slice(first)) row.remove();
  for (const group of [...box.querySelectorAll(".day-group")].slice(1)) {
    if (group.querySelector(".agenda > li") === null) group.remove();
  }
}

// --- The time grid --------------------------------------------------------------------------------

/** A count of the drawn charts, so the id of each gradient is unique in the page. */
let chartCount = 0;

/**
 * One day's chart, back to front: the night, the rain bars, the clouds, the temperature line on the
 * shared scale, and now.
 */
function dayChart(day, next, scale, now) {
  const chart = svg("svg", {
    class: "chart",
    viewBox: "0 0 24 100",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  const stops = state.layers.daylight ? twilight(day.sunrise, day.sunset) : [];
  if (stops.length > 0) {
    // The night fades smoothly through dawn and dusk. The day is the same fade turned over: a dark
    // theme lights the day instead of shading the night (style.css shows one of the two).
    chartCount += 1;
    const fade = (name) =>
      svg("linearGradient", {
        class: `chart-${name}-fade`,
        id: `${name}-${String(chartCount)}`,
        gradientUnits: "userSpaceOnUse",
        x1: 0,
        x2: 24,
      });
    const night = fade("night");
    const light = fade("day");
    for (const stop of stops) {
      const offset = String(stop.hour / 24);
      night.append(svg("stop", { offset, "stop-opacity": stop.night }));
      light.append(svg("stop", { offset, "stop-opacity": Math.round((1 - stop.night) * 1000) / 1000 }));
    }
    const defs = svg("defs");
    defs.append(night, light);
    chart.append(
      defs,
      svg("rect", { class: "chart-night", x: 0, y: 0, width: 24, height: 100, fill: `url(#${night.id})` }),
      svg("rect", { class: "chart-day", x: 0, y: 0, width: 24, height: 100, fill: `url(#${light.id})` }),
    );
  }
  for (const line of state.layers.temperature ? scale.lines : []) {
    const y = heightOf(scale, line);
    chart.append(svg("line", { class: "chart-line", x1: 0, x2: 24, y1: y, y2: y }));
  }
  chart.append(...weatherMarks(day, next, scale));
  if (now !== null) chart.append(svg("line", { class: "chart-now", x1: now, x2: now, y1: 0, y2: 100 }));
  chart.append(svg("line", { class: "chart-marker", x1: 0, x2: 0, y1: 0, y2: 100 }));
  return chart;
}

/**
 * The rain bars, the clouds and the temperature line of a day's chart, back to front. A bar is as
 * tall as the chance of rain, and as dark as its millimetres. The clouds hang from the top, as long
 * as the cloud cover, over the rain.
 */
function weatherMarks(day, next, scale) {
  const marks = [];
  const { rain, clouds: withClouds, temperature } = state.layers;
  day.hours.forEach((hour, index) => {
    if (!rain) return;
    if (typeof hour.rain !== "number" || hour.rain <= 0) return;
    const height = Math.min(100, hour.rain);
    marks.push(
      svg("rect", {
        class: `chart-rain is-${rainLevel(hour.precipitation)}`,
        x: index + 0.1,
        y: 100 - height,
        width: 0.8,
        height,
      }),
    );
  });
  const clouds = withClouds ? cloudCurtain(day.hours, next?.hours[0] ?? null) : null;
  if (clouds !== null) marks.push(svg("path", { class: "chart-clouds", d: clouds }));
  if (!temperature) return marks;
  const points = [];
  day.hours.forEach((hour, index) => {
    if (typeof hour.temperature === "number")
      points.push(`${String(index)},${String(heightOf(scale, hour.temperature))}`);
  });
  // The line runs on to the first hour of the next day, so it does not break between columns.
  const first = next?.hours[0]?.temperature;
  if (typeof first === "number" && points.length > 0) points.push(`24,${String(heightOf(scale, first))}`);
  if (points.length > 1) marks.push(svg("polyline", { class: "chart-temperature", points: points.join(" ") }));
  return marks;
}

/**
 * The legend: each calendar's name is a toggle button that hides its events or shows them again,
 * then the facts of today's weather and the credit to Open-Meteo.
 */
function legend(withWeather) {
  const foot = element("footer", "legend");
  const keys = element("span", "legend-calendars");
  keys.setAttribute("role", "group");
  keys.setAttribute("aria-label", "Show or hide a calendar");
  for (const calendar of state.calendars.values()) {
    const shown = !state.hidden.includes(calendar.id);
    const key = element("button", shown ? "legend-key" : "legend-key is-off");
    key.type = "button";
    key.dataset.calendar = calendar.id;
    key.setAttribute("aria-pressed", String(shown));
    const swatch = element("span", "legend-swatch");
    key.append(swatch, element("span", "legend-name", calendar.name));
    paint(key, calendar.id);
    if (calendar.id === tasksCalendarId) key.classList.add("is-tasks");
    key.addEventListener("click", () => toggleHidden(calendar.id));
    keys.append(key);
  }
  foot.append(keys);
  const facts = element("span", "legend-facts");
  if (state.weather === "ready") {
    const today = state.forecast.days.get(state.today);
    if (typeof today?.sunrise === "number") facts.append(fact("clear", "Sunrise", clock(today.sunrise)));
    if (typeof today?.sunset === "number") facts.append(fact("moon", "Sunset", clock(today.sunset)));
    if (typeof today?.uv === "number") facts.append(fact(null, "UV index", `UV ${String(Math.round(today.uv))}`));
    if (state.airQuality !== null)
      facts.append(fact(null, "European air quality index", `AQI ${String(state.airQuality)}`));
    const credit = element("a", "credit", "Open-Meteo");
    credit.href = "https://open-meteo.com/";
    credit.target = "_blank";
    credit.rel = "noopener";
    credit.title = "Weather data by Open-Meteo";
    facts.append(credit);
  } else if (withWeather) {
    facts.append(
      element(
        "span",
        "legend-note",
        state.weather === "failed" ? "The forecast did not load." : "Share your location with Eva to see the forecast.",
      ),
    );
  }
  foot.append(facts);
  return foot;
}

function fact(kind, name, text) {
  const node = element("span", "legend-fact");
  node.title = name;
  node.setAttribute("aria-label", `${name}: ${text}`);
  if (kind === "clear") node.append(icon("clear"));
  else if (kind === "moon") node.append(icon("clear", false));
  node.append(text);
  return node;
}

/**
 * The time grid: a column for each day, the events at their real time, the hourly forecast in each
 * day's head, and in the week view the legend. `viewKind` is "week" or "days".
 */
function drawGrid(view, viewKind) {
  const now = new Date();
  const nowHours = hoursOf(now);
  const width = root.clientWidth;
  const days = dayWindow(state.today, gridDays(viewKind, width));
  part("range").textContent = rangeLabel(days[0], days[days.length - 1]);
  const forecasts = days.map(weatherDay);
  const withWeather = forecasts.some((day) => day !== null);
  // The scale holds the forecasts at the events' places too, so the line during an event fits.
  const placeDays = [...state.places.values()].flatMap(({ forecast }) =>
    days.map((day) => forecast.days.get(day) ?? null),
  );
  const scale = withWeather
    ? chartScale(
        [...forecasts, ...placeDays].flatMap((day) => (day === null ? [] : day.hours.map((hour) => hour.temperature))),
        state.unit,
      )
    : null;
  const dayParts = days.map((day) => partsOn(state.shown, day));
  const range = hourRange(dayParts.flat(), viewKind === "week" ? { from: 7, to: 21 } : { from: 8, to: 20 });
  const hours = range.to - range.from;

  // With every layer of the chart off, each day keeps the line of its forecast, with no chart.
  const withChart = scale !== null && Object.values(state.layers).some(Boolean);

  const grid = element("div", `grid grid-${viewKind}`);
  grid.style.setProperty("--days", String(days.length));
  if (scale !== null) grid.classList.add("has-weather");

  const head = element("div", "grid-head");
  const corner = element("div", "corner");
  const readout = element("div", "readout");
  if (withChart) {
    const labels = element("div", "scale");
    for (const line of state.layers.temperature ? scale.lines : []) {
      const label = element("span", "scale-label", degrees(line));
      label.style.setProperty("top", `${String(heightOf(scale, line))}%`);
      labels.append(label);
    }
    corner.append(labels, readout);
  }
  head.append(corner);
  const charts = days.map(() => null);
  // The line before the first day of a week is stronger, except before the first day shown.
  const weekStarts = days.map((day, index) => index > 0 && isWeekStart(day, state.firstDayOfWeek));
  const heads = days.map((day, index) => {
    const cell = element("div", "day-head");
    if (day === state.today) cell.classList.add("is-today");
    if (weekStarts[index]) cell.classList.add("is-week-start");
    const name = element("span", "day-head-name", dayLabel(day));
    cell.append(name);
    const forecast = forecasts[index];
    if (forecast !== null && scale !== null) cell.append(weatherLine(day));
    if (forecast !== null && withChart) {
      charts[index] = dayChart(
        forecast,
        forecasts[index + 1] ?? weatherDay(addDays(day, 1)),
        scale,
        day === state.today ? nowHours : null,
      );
      cell.append(charts[index]);
    }
    head.append(cell);
    return cell;
  });
  grid.append(head);
  shownCharts = { days, charts, scale };

  // The all-day row: one bar for each event over its days, in lanes. The cells of the days draw
  // the lines between the days behind the bars.
  const allDay = allDayLanes(state.shown, days);
  if (allDay.bars.length > 0) {
    const row = element("div", "grid-all-day");
    row.style.setProperty("--lanes", String(allDay.lanes));
    row.append(element("span", "all-day-label", "All day"));
    days.forEach((day, index) => {
      const cell = element("div", "all-day-cell");
      if (day === state.today) cell.classList.add("is-today");
      if (weekStarts[index]) cell.classList.add("is-week-start");
      cell.style.setProperty("grid-column", String(index + 2));
      row.append(cell);
    });
    for (const bar of allDay.bars) {
      const node = eventNode(bar.event, "all-day-event", "all-day");
      node.style.setProperty("grid-column", `${String(bar.first + 2)} / ${String(bar.last + 3)}`);
      node.style.setProperty("grid-row", String(bar.lane + 1));
      if (bar.cutStart) node.classList.add("is-cut-start");
      if (bar.cutEnd) node.classList.add("is-cut-end");
      if (bar.event.endDate < state.today) node.classList.add("is-past");
      node.append(titleNode("b", "event-title", bar.event));
      row.append(node);
    }
    grid.append(row);
  }

  const scroll = element("div", "grid-scroll");
  const body = element("div", "grid-body");
  const axis = element("div", "axis");
  const columns = days.map((day, index) => {
    const column = element("div", "day-column");
    if (day === state.today) column.classList.add("is-today");
    if (weekStarts[index]) column.classList.add("is-week-start");
    return column;
  });
  const hoverLine = element("div", "hover-line");
  body.append(axis, ...columns, hoverLine);
  scroll.append(body);
  grid.append(scroll);
  if (viewKind === "week") grid.append(legend(true));
  view.replaceChildren(grid);

  // The hours fit the free height, so the grid needs no scroll bar where it can.
  // The padding at the top, and room for the half of the last hour label that hangs below the grid.
  const free = scroll.clientHeight - 16;
  const hourPx = hourHeight(free, hours, viewKind === "week" ? 16 : 14);
  grid.style.setProperty("--hour", `${String(hourPx)}px`);
  body.style.setProperty("height", `${String(hours * hourPx)}px`);
  const at = (value) => `${String((value - range.from) * hourPx)}px`;

  const every = hourPx < 22 ? 2 : 1;
  for (let hour = range.from; hour <= range.to; hour += 1) {
    if ((hour - range.from) % every !== 0) continue;
    const label = element("span", "axis-label", clock(hour));
    label.style.setProperty("top", at(hour));
    axis.append(label);
  }
  const nowInside = days[0] === state.today && nowHours >= range.from && nowHours <= range.to;
  if (nowInside) {
    const tag = element("span", "axis-label now-tag", clockOf(now));
    tag.style.setProperty("top", at(nowHours));
    axis.append(tag);
  }

  // The stack of overlapping events: a later event joins the group of the one that it overlaps
  // while that one's title still has no room above it, and sits on top of it, indented, after.
  const columnWidth = columns[0].clientWidth || 100;
  const stacking = {
    together: Math.min(1, Math.max(0.34, 18 / hourPx)),
    indent: Math.min(0.25, Math.max(0.12, 20 / columnWidth)),
    minWidth: 0.5,
  };
  dayParts.forEach((list, index) => {
    const column = columns[index];
    for (const item of layoutParts(list, stacking)) {
      const { event } = item;
      const from = Math.max(item.from, range.from);
      const to = Math.min(item.to, range.to);
      const height = (to - from) * hourPx - 2;
      const box = eventNode(event, "event", days[index]);
      if (event.end <= now) box.classList.add("is-past");
      if (item.depth > 0) box.classList.add("is-stacked");
      box.style.setProperty("z-index", String(1 + item.depth));
      if (height < 30) box.classList.add("is-short");
      if (height > 44) box.classList.add("is-tall");
      box.style.setProperty("top", at(from));
      box.style.setProperty("height", `${String(Math.max(12, height))}px`);
      box.style.setProperty("left", `calc(${String(item.left * 100)}% + 2px)`);
      box.style.setProperty("width", `calc(${String(item.width * 100)}% - 4px)`);
      // The mark of a project shows when the block has room for it beside some of the title.
      const fits = columnWidth * item.width - 4 >= 56;
      box.append(titleNode("b", "event-title", event, fits), element("small", "event-time", timeText(event)));
      if (event.place !== null && height > 58) box.append(element("small", "event-place", event.place));
      column.append(box);
    }
    if (index === 0 && nowInside) {
      const line = element("div", "now-line");
      line.style.setProperty("top", at(nowHours));
      column.append(line);
    }
  });
  if (nowInside && scroll.scrollHeight > scroll.clientHeight) {
    scroll.scrollTop = Math.max(0, (nowHours - range.from) * hourPx - scroll.clientHeight / 3);
  }

  if (withChart) watchHover({ grid, heads, charts, body, columns, hoverLine, readout, days, forecasts, range, hourPx });
}

/**
 * Hover, or a touch, shows the forecast of that moment: a marker on every day's chart, strong on
 * the day under the pointer, and the day, the hour, the temperature and the chance of rain in the
 * corner, in the event's colour when the pointer is on an event.
 */
function watchHover(grid) {
  const markers = grid.charts.map((chart) => chart?.querySelector(".chart-marker") ?? null);
  const clear = () => grid.grid.classList.remove("is-hovering");
  const show = (event) => {
    const index = grid.heads.findIndex((cell) => {
      const box = cell.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX < box.right;
    });
    const forecast = grid.forecasts[index];
    if (index < 0 || forecast === null || forecast === undefined) return clear();
    const cell = grid.heads[index].getBoundingClientRect();
    let hours;
    if (event.target.closest(".grid-head") !== null) {
      hours = ((event.clientX - cell.left) / cell.width) * 24;
      grid.hoverLine.classList.remove("is-on");
    } else if (event.target.closest(".grid-body") !== null) {
      // The columns start below the padding of the body: measure from a column.
      const top = grid.columns[0].getBoundingClientRect().top;
      const y = event.clientY - top;
      hours = grid.range.from + y / grid.hourPx;
      grid.hoverLine.style.setProperty("top", `${String(event.clientY - grid.body.getBoundingClientRect().top)}px`);
      grid.hoverLine.classList.add("is-on");
    } else return clear();
    hours = Math.max(0, Math.min(23.99, hours));
    // Over an event, the weather during it: at its place when it has its own forecast.
    const over = event.target.closest(".event, .all-day-event");
    const during = over === null ? null : (eventOf.get(over) ?? null);
    const own = during === null ? null : placeDay(during, grid.days[index]);
    const weather = weatherAt(own?.day ?? forecast, hours);
    // The marker of the day under the pointer is the strong one.
    markers.forEach((marker, other) => {
      if (marker === null) return;
      marker.setAttribute("x1", String(hours));
      marker.setAttribute("x2", String(hours));
      marker.classList.toggle("is-current", other === index);
    });
    // Over an event, the temperature, the rain and the clouds take its calendar's colour.
    const colour = during === null ? null : (state.calendars.get(during.calendarId) ?? unknownCalendar).color;
    grid.readout.classList.toggle("is-event", during !== null);
    if (colour === null) grid.readout.style.removeProperty("--calendar-colour");
    else grid.readout.style.setProperty("--calendar-colour", colour);
    grid.readout.replaceChildren(
      element("span", "readout-day", dayLabel(grid.days[index])),
      element("span", "readout-hour", clock(hours)),
      // Only the values of the layers that the chart shows.
      ...(state.layers.temperature ? [element("span", "readout-temperature", degrees(weather.temperature))] : []),
      ...(state.layers.rain
        ? [element("span", "readout-rain", typeof weather.rain === "number" ? `${String(weather.rain)}%` : "–")]
        : []),
      ...(state.layers.clouds ? [readoutClouds(weather.clouds)] : []),
    );
    grid.grid.classList.add("is-hovering");
  };
  grid.grid.addEventListener("pointermove", show);
  grid.grid.addEventListener("pointerdown", show);
  grid.grid.addEventListener("pointerleave", clear);
}

/** The cloud cover of the readout, after a cloud: "–" with no cover. */
function readoutClouds(clouds) {
  const node = element("span", "readout-clouds");
  node.title = "Cloud cover";
  node.append(icon("cloud"), typeof clouds === "number" ? `${String(Math.round(clouds))}%` : "–");
  return node;
}

// --- The event's hours in the charts ------------------------------------------------------------

/** The charts of the days that the time grid shows, by day, or null with no grid. */
let shownCharts = null;

const roundHours = (value) => Math.round(value * 1000) / 1000;

/**
 * Draws a box in the event's colour over its hours in the chart of each of its shown days: for an
 * event over midnight, on each day's chart, and for an all-day event, a band over the whole chart.
 * With null, removes the boxes.
 */
function markCharts(event) {
  for (const old of root.querySelectorAll(".chart-event, .chart-event-weather")) old.remove();
  if (event === null || shownCharts === null) return;
  const calendar = state.calendars.get(event.calendarId) ?? unknownCalendar;
  shownCharts.days.forEach((day, index) => {
    const chart = shownCharts.charts[index];
    if (chart === null) return;
    const spans = event.allDay
      ? event.date <= day && event.endDate >= day
        ? [{ from: 0, to: 24 }]
        : []
      : partsOn([event], day).map(({ from, to }) => ({ from, to: Math.min(24, to) }));
    for (const { from, to } of spans) {
      const rect = svg("rect", {
        class: "chart-event",
        x: roundHours(from),
        y: 0,
        width: roundHours(to - from),
        height: 100,
      });
      if (calendar.color !== null) rect.style.setProperty("--calendar-colour", calendar.color);
      // Under the temperature line, so the line stays in view.
      chart.insertBefore(rect, chart.querySelector(".chart-temperature, .chart-now, .chart-marker"));
      chart.insertBefore(
        eventWeatherMark(chart, from, to, calendar, placeDay(event, day)),
        chart.querySelector(".chart-now, .chart-marker"),
      );
    }
  });
}

/**
 * The forecast of a day at the town of an event's place, with the next day for the end of its line:
 * `{ day, next }`, or null when the event has no forecast of its own or none of that day.
 */
function placeDay(event, day) {
  const own = state.weather === "ready" ? state.places.get(event.place) : undefined;
  const weather = own?.forecast.days.get(day);
  if (weather === undefined) return null;
  return { day: weather, next: own.forecast.days.get(addDays(day, 1)) ?? null };
}

/**
 * The rain bars, the clouds and the temperature line of a chart over the event's hours, in its
 * calendar's colour: the weather during the event, at its place when it has its own forecast. A nested svg of
 * those hours cuts them at its edges.
 */
function eventWeatherMark(chart, from, to, calendar, own) {
  const width = roundHours(to - from);
  const during = svg("svg", {
    class: "chart-event-weather",
    x: roundHours(from),
    y: 0,
    width,
    height: 100,
    viewBox: `${String(roundHours(from))} 0 ${String(width)} 100`,
    preserveAspectRatio: "none",
  });
  if (calendar.color !== null) during.style.setProperty("--calendar-colour", calendar.color);
  // At the event's own place, its own forecast; else the marks of the chart, at the person's location.
  if (own !== null) during.append(...weatherMarks(own.day, own.next, shownCharts.scale));
  else
    for (const part of chart.querySelectorAll(
      ":scope > .chart-rain, :scope > .chart-clouds, :scope > .chart-temperature",
    ))
      during.append(part.cloneNode(false));
  return during;
}

/** The boxes follow the event of the open menu, else the event of the details. */
function refreshMarks() {
  const key = menu.key ?? tooltip.key;
  const node = key === null ? null : findKey(key);
  markCharts(node === null ? null : (eventOf.get(node) ?? null));
}

// --- The details of an event ---------------------------------------------------------------------

/**
 * One tooltip shows the details of an event, inverted as Eva's own tooltip: on hover with a mouse
 * and on keyboard focus. A click or a tap opens the event's menu instead (see below); on a touch
 * screen the menu holds the details. The tooltip takes no pointer, so the readout of the chart
 * goes on under it.
 */
const tooltip = { node: null, key: null, pointer: "mouse", dismissed: null, restoring: false };

function tooltipNode() {
  if (tooltip.node === null) {
    tooltip.node = element("div", "tooltip");
    tooltip.node.id = "event-tooltip";
    tooltip.node.setAttribute("role", "tooltip");
    tooltip.node.hidden = true;
    root.append(tooltip.node);
  }
  return tooltip.node;
}

const findKey = (key) => root.querySelector(`[data-key="${CSS.escape(key)}"]`);

/** A line of an event's details: an icon in its own column, then the text. */
function detailRow(className, mark, ...content) {
  const row = element("span", `detail-row ${className}`);
  const text = element("span", "detail-text");
  text.append(...content);
  row.append(mark, text);
  return row;
}

/**
 * The forecast during an event, as one line of its details: the sky, the low and the high, the
 * chance of rain and where the forecast is, or null with no forecast.
 */
function eventWeather(event) {
  const where = forecastOf(event);
  if (where === null) return null;
  const during =
    event.start === undefined
      ? weatherOfDays(where.forecast, event.date, event.endDate)
      : weatherBetween(where.forecast, event.start, event.end);
  if (during === null) return null;
  const parts = [];
  let mark = icon("cloud");
  if (during.code !== null) {
    const { text, icon: kind } = sky(during.code);
    mark = icon(kind);
    parts.push(element("span", "weather-sky", text));
  }
  const low = degrees(during.low);
  const high = degrees(during.high);
  parts.push(element("b", "weather-degrees", low === high ? low : `${low}–${high}`));
  if (during.rain !== null) {
    const rain = element("span", "weather-rain");
    rain.setAttribute("aria-label", `Rain ${String(during.rain)}%`);
    rain.append(lineIcon("rain"), `${String(during.rain)}%`);
    parts.push(rain);
  }
  // The forecast at the town of the event's place, else at the person's location.
  parts.push(element("span", "weather-where", where.name === null ? "At your location" : `At ${where.name}`));
  return detailRow("tooltip-weather", mark, ...parts);
}

/** The line of an event's project: a folder and the project's title. */
function projectLine(className, project) {
  return detailRow(className, lineIcon("project"), project.title);
}

/** The line of an event's calendar, under its title: the calendar's colour and pattern, and its name. */
function calendarLine(event) {
  const calendar = state.calendars.get(event.calendarId) ?? unknownCalendar;
  const name = element("span", "tooltip-calendar");
  const text = (event.task?.listName ?? null) === null ? calendar.name : `${calendar.name} · ${event.task.listName}`;
  name.append(paint(element("span", "legend-swatch"), event.calendarId), text);
  return name;
}

/**
 * The details of an event under its title, one line each with its icon: the time, apart from the
 * day and the length, the place, the forecast during it, the project and the start of its
 * description.
 */
function detailLines(event) {
  const when = whenParts(event);
  const lines = [
    calendarLine(event),
    detailRow(
      "tooltip-when",
      lineIcon(event.task === undefined ? "clock" : event.task.completed ? "taskDone" : "task"),
      element("b", "when-time", when.time),
      element("span", "when-day", when.day),
    ),
  ];
  if (event.place !== null) lines.push(detailRow("tooltip-place", lineIcon("place"), event.place));
  const weather = eventWeather(event);
  if (weather !== null) lines.push(weather);
  if (event.project !== null) lines.push(projectLine("tooltip-project", event.project));
  if (event.description !== null)
    lines.push(
      detailRow("tooltip-description", lineIcon("notes"), element("span", "description-text", event.description)),
    );
  return lines;
}

/** The box of an event, cut to the part that shows in its scroll area. */
function anchorOf(target) {
  const box = target.getBoundingClientRect();
  const area = target.closest(".grid-scroll")?.getBoundingClientRect() ?? root.getBoundingClientRect();
  const top = Math.max(box.top, area.top);
  return { left: box.left, right: box.right, top, bottom: Math.max(top, Math.min(box.bottom, area.bottom)) };
}

function showTooltip(target) {
  const event = eventOf.get(target);
  if (event === undefined || menu.key !== null) return;
  const node = tooltipNode();
  node.replaceChildren(element("b", "tooltip-title", event.title), ...detailLines(event));
  node.hidden = false;
  for (const other of root.querySelectorAll("[aria-describedby='event-tooltip']"))
    other.removeAttribute("aria-describedby");
  target.setAttribute("aria-describedby", "event-tooltip");
  tooltip.key = target.dataset.key;
  const frame = root.getBoundingClientRect();
  const size = node.getBoundingClientRect();
  const place = tooltipPosition(anchorOf(target), { width: size.width, height: size.height }, frame);
  node.style.setProperty("left", `${String(place.left)}px`);
  node.style.setProperty("top", `${String(place.top)}px`);
  node.dataset.side = place.side;
  refreshMarks();
}

function hideTooltip() {
  if (tooltip.node !== null) tooltip.node.hidden = true;
  tooltip.key = null;
  for (const other of root.querySelectorAll("[aria-describedby='event-tooltip']"))
    other.removeAttribute("aria-describedby");
  refreshMarks();
}

const eventTarget = (event) => (event.target instanceof Element ? event.target.closest("[data-key]") : null);
const inMenu = (event) => event.target instanceof Element && event.target.closest(".menu") !== null;

/** Gives the focus back to an event, with its details closed, as after Escape. */
function focusQuietly(target) {
  tooltip.dismissed = target.dataset.key;
  tooltip.restoring = true;
  target.focus({ preventScroll: true });
  tooltip.restoring = false;
}

function watchEvents() {
  root.addEventListener("pointerover", (event) => {
    const target = eventTarget(event);
    if (event.pointerType === "mouse" && target !== null) showTooltip(target);
  });
  root.addEventListener("pointerout", (event) => {
    const target = eventTarget(event);
    if (event.pointerType !== "mouse" || target === null) return;
    if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
    if (document.activeElement === target) return;
    hideTooltip();
  });
  root.addEventListener("pointerdown", (event) => {
    tooltip.pointer = event.pointerType;
    const target = eventTarget(event);
    // A tap or a click anywhere else closes the menu; one on its own event toggles it on click.
    if (menu.key !== null && !inMenu(event) && target?.dataset.key !== menu.key) closeMenu(false);
    if (event.pointerType !== "mouse" && target === null && !inMenu(event)) hideTooltip();
  });
  root.addEventListener("click", (event) => {
    const target = eventTarget(event);
    if (target === null) return;
    if (menu.key === target.dataset.key) {
      closeMenu(false);
      return;
    }
    // A click from the keyboard has no pointer type; a touch or a pen shows the details in the menu.
    const kind = event.pointerType === "" || event.detail === 0 ? "keyboard" : (event.pointerType ?? tooltip.pointer);
    openMenu(target, kind === "touch" || kind === "pen");
  });
  root.addEventListener("focusin", (event) => {
    const target = eventTarget(event);
    if (target === null) return;
    // A redraw gives the focus back; details closed with Escape stay closed.
    if (tooltip.restoring && tooltip.dismissed === target.dataset.key) return;
    tooltip.dismissed = null;
    showTooltip(target);
  });
  root.addEventListener("focusout", (event) => {
    const target = eventTarget(event);
    if (target !== null && tooltip.pointer === "mouse" && !target.matches(":hover")) hideTooltip();
  });
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (menu.key !== null) {
      closeMenu(true);
      return;
    }
    tooltip.dismissed = tooltip.key;
    hideTooltip();
  });
}

// --- The menu of an event -----------------------------------------------------------------------

/**
 * A click or a tap on an event opens its menu: a chat about the event and the event's project,
 * which Eva opens when the person approved these asks, and the event in Google Calendar. On a
 * touch screen the menu also holds the event's details. Enter opens it from the keyboard, the
 * arrows move in it, and Escape closes it and gives the focus back to the event.
 */
const menu = { node: null, key: null, details: false, status: "" };

function menuNode() {
  if (menu.node === null) {
    menu.node = element("div", "menu");
    menu.node.id = "event-menu";
    menu.node.hidden = true;
    menu.node.addEventListener("keydown", menuKeys);
    root.append(menu.node);
  }
  return menu.node;
}

const menuItems = () => [...menuNode().querySelectorAll('[role="menuitem"]')];

function openMenu(target, details) {
  hideTooltip();
  closeMenu(false);
  menu.key = target.dataset.key;
  menu.details = details;
  menu.status = "";
  renderMenu();
}

/** Draws the menu of the event of `menu.key`, places it, and moves the focus to its first entry. */
function renderMenu() {
  const target = findKey(menu.key);
  const event = target === null ? undefined : eventOf.get(target);
  if (event === undefined) {
    closeMenu(false);
    return;
  }
  const node = menuNode();
  const entries = menuEntries(event, state.asks);
  const head = element("div", "menu-head");
  head.append(element("b", "menu-title", event.title));
  // With no entry, the menu still says what the event is.
  if (menu.details || entries.length === 0) head.append(...detailLines(event));
  else if (event.project !== null) head.append(projectLine("menu-project", event.project));
  const list = element("div", "menu-list");
  list.setAttribute("role", "menu");
  list.setAttribute("aria-label", event.title);
  for (const entry of entries) list.append(menuItem(entry, event));
  const status = element("p", "menu-status", menu.status);
  status.setAttribute("role", "status");
  node.replaceChildren(head, ...(entries.length > 0 ? [list] : []), status);
  node.hidden = false;
  target.setAttribute("aria-expanded", "true");
  target.setAttribute("aria-controls", "event-menu");
  placeMenu(target);
  refreshMarks();
  (menuItems()[0] ?? null)?.focus({ preventScroll: true });
}

function menuItem(entry, event) {
  if (entry.href !== undefined) {
    const link = element("a", "menu-item");
    link.append(lineIcon(entry.kind), element("span", "", entry.label));
    link.href = entry.href;
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("role", "menuitem");
    link.tabIndex = -1;
    // Close after the browser follows the link.
    link.addEventListener("click", () => setTimeout(() => closeMenu(false), 0));
    return link;
  }
  const button = element("button", "menu-item");
  button.append(lineIcon(entry.kind), element("span", "", entry.label));
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.tabIndex = -1;
  button.addEventListener("click", () => {
    if (entry.kind === "details") openDetails(menu.key, event);
    else void runAsk(entry.kind, event);
  });
  return button;
}

// --- The details of an event, in full ------------------------------------------------------------

/**
 * The menu's "See details" opens a dialog with the whole event: its calendar, its time, its place,
 * the forecast, its project, its whole description and its link, as text that the person can
 * select and copy. Close, Escape or a tap outside it closes it, and gives the focus back to the
 * event.
 */
const details = { node: null, key: null };

function detailsNode() {
  if (details.node === null) {
    details.node = element("dialog", "details");
    details.node.setAttribute("aria-labelledby", "event-details-title");
    // A tap on the backdrop lands on the dialog itself, never on its content.
    details.node.addEventListener("click", (event) => {
      if (event.target === details.node) details.node.close();
    });
    details.node.addEventListener("close", () => {
      const target = details.key === null ? null : findKey(details.key);
      details.key = null;
      if (target !== null) focusQuietly(target);
    });
    root.append(details.node);
  }
  return details.node;
}

function openDetails(key, event) {
  closeMenu(false);
  hideTooltip();
  const node = detailsNode();
  const title = element("h2", "details-title", event.title);
  title.id = "event-details-title";
  const close = element("button", "details-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.append(lineIcon("close"));
  close.addEventListener("click", () => node.close());
  const head = element("div", "details-head");
  head.append(title, close);
  const body = element("div", "details-body");
  body.append(...detailLines(event));
  if (event.link !== null) {
    const link = element(
      "a",
      "details-link",
      event.task === undefined ? "See in Google Calendar" : "See in Google Tasks",
    );
    link.href = event.link;
    link.target = "_blank";
    link.rel = "noopener";
    body.append(detailRow("details-google", lineIcon("google"), link));
  }
  node.replaceChildren(head, body);
  details.key = key;
  if (!node.open) node.showModal();
  close.focus({ preventScroll: true });
}

const askFailures = {
  "not-allowed": "Eva does not allow this widget to do that.",
  "not-found": "Eva did not find it.",
  "too-long": "The text is too long for Eva.",
};

/**
 * Asks Eva for a chat about the event, or to open its project. The ask leaves at once, with the
 * tap. On success Eva takes over and the menu closes; a refusal shows in the menu, and an ask
 * that is not allowed leaves it.
 */
async function runAsk(kind, event) {
  const calendar = state.calendars.get(event.calendarId) ?? null;
  const message =
    kind === "chat"
      ? { ask: "chat", text: chatText(event, calendar?.name ?? null) }
      : { ask: "open", path: event.project.path };
  const key = menu.key;
  const answer = await ask(message, askWaitMs);
  if (menu.key !== key) return;
  if (answer?.ok === true) {
    closeMenu(false);
    return;
  }
  if (answer?.reason === "not-allowed") state.asks.delete(message.ask);
  menu.status =
    answer === null
      ? "Eva did not answer. Try again."
      : (askFailures[answer.reason] ?? `Eva could not ${kind === "chat" ? "open the chat" : "open it"}. Try again.`);
  renderMenu();
}

/** Places the menu at its event, inside the frame and off the top right corner. */
function placeMenu(target) {
  const node = menuNode();
  node.style.removeProperty("max-height");
  node.style.removeProperty("width");
  node.style.removeProperty("height");
  const frame = root.getBoundingClientRect();
  // A frame too short for a menu under its event, such as the header slot: the menu fills the
  // frame as one row, left of the corner.
  const inline = frame.height < 130;
  node.classList.toggle("is-inline", inline);
  if (inline) {
    node.style.setProperty("left", "4px");
    node.style.setProperty("top", "4px");
    node.style.setProperty("width", `${String(Math.max(120, frame.width - 64))}px`);
    node.style.setProperty("height", `${String(frame.height - 8)}px`);
    node.style.setProperty("max-height", `${String(frame.height - 8)}px`);
    node.dataset.side = "inside";
    return;
  }
  const size = node.getBoundingClientRect();
  const place = menuPosition(anchorOf(target), { width: size.width, height: size.height }, frame);
  node.style.setProperty("left", `${String(place.left)}px`);
  node.style.setProperty("top", `${String(place.top)}px`);
  node.style.setProperty("max-height", `${String(place.maxHeight)}px`);
  node.dataset.side = place.side;
}

function closeMenu(returnFocus) {
  if (menu.key === null) return;
  const target = findKey(menu.key);
  menu.key = null;
  menuNode().hidden = true;
  if (target !== null) {
    target.setAttribute("aria-expanded", "false");
    target.removeAttribute("aria-controls");
    if (returnFocus) focusQuietly(target);
  }
  refreshMarks();
}

function menuKeys(event) {
  const items = menuItems();
  const index = items.indexOf(document.activeElement);
  const move = (to) => {
    event.preventDefault();
    items[(to + items.length) % items.length]?.focus();
  };
  if (event.key === "ArrowDown") move(index + 1);
  else if (event.key === "ArrowUp") move(index < 0 ? -1 : index - 1);
  else if (event.key === "Home") move(0);
  else if (event.key === "End") move(-1);
  else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  } else if (event.key === "Tab") {
    // The focus goes back to the event, and Tab moves on from there.
    closeMenu(true);
  }
}

/** After a redraw, the details and the menu stay on the same event, on its new node, or close. */
function keepOpen(focused) {
  if (menu.key !== null) {
    const target = findKey(menu.key);
    if (target === null) closeMenu(false);
    else {
      target.setAttribute("aria-expanded", "true");
      target.setAttribute("aria-controls", "event-menu");
      placeMenu(target);
    }
  }
  const node =
    focused.key !== null
      ? findKey(focused.key)
      : focused.calendar !== null
        ? root.querySelector(`[data-calendar="${CSS.escape(focused.calendar)}"]`)
        : null;
  if (node !== null) {
    tooltip.restoring = true;
    node.focus({ preventScroll: true });
    tooltip.restoring = false;
    if (focused.key !== null) return;
  }
  const shown = tooltip.key === null ? null : findKey(tooltip.key);
  if (shown === null) hideTooltip();
  else showTooltip(shown);
  refreshMarks();
}

// --- Start ----------------------------------------------------------------------------------------

function draw() {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focused = { key: active?.dataset.key ?? null, calendar: active?.dataset.calendar ?? null };
  shownCharts = null;
  drawView();
  keepOpen(focused);
}

function drawView() {
  const view = part("view");
  root.dataset.state = state.calendar;
  part("message").textContent = state.calendar === "error" ? noCalendar : "";
  part("range").textContent = "";
  part("hidden").textContent = "";
  if (state.calendar !== "ready") {
    view.replaceChildren();
    return;
  }
  state.shown = visibleEvents(state.events, state.hidden, state.hideTitle);
  let legendShown = false;
  if (state.size === "small" || state.size === "header") drawSmall(view);
  else if (state.size === "medium") {
    part("range").textContent = `Today, ${dayLabel(state.today)}`;
    drawMedium(view);
  } else if (state.size === "large" || state.size === "tall") {
    // Large and tall show the next days as a time grid when it fits, else as a list.
    if (root.clientWidth >= 420 && root.clientHeight >= 300) drawGrid(view, "days");
    else {
      part("range").textContent = rangeLabel(state.today, addDays(state.today, windowDays - 1));
      drawList(view);
    }
  } else {
    drawGrid(view, "week");
    legendShown = true;
  }
  // With no legend, the head says that some calendars are hidden: full screen turns them on.
  if (!legendShown && hiddenCount() > 0) part("hidden").textContent = hiddenText();
}

/** After a load: draws, then loads the forecasts at the events' places, which may be new. */
function drawAgain() {
  scheduleDraw();
  refreshPlaces();
}

/** Draws on the next frame, once, however many changes ask for it. */
function scheduleDraw() {
  cancelAnimationFrame(drawFrame);
  drawFrame = requestAnimationFrame(draw);
}

async function start() {
  const size = new URLSearchParams(window.location.search).get("size");
  // Opened alone in a browser, the widget shows its full-screen view.
  state.size = sizes.includes(size) ? size : "full";
  root.dataset.size = state.size;
  watchAnswers();
  const config = (await request("config.json")).body ?? {};
  if (config.unit === "fahrenheit") state.unit = "fahrenheit";
  if (typeof config.firstDayOfWeek === "string") state.firstDayOfWeek = config.firstDayOfWeek;
  state.hideTitle = titleFilter(config.hideTitles);
  state.layers = chartLayers(config);
  await Promise.all([loadCalendar(), loadWeather(), hello()]);
  watchEvents();
  draw();
  refreshPlaces();
  new ResizeObserver(scheduleDraw).observe(root);
  // The now line moves, and at midnight a new day starts.
  setInterval(() => {
    if (dayOf(new Date()) !== state.today) void loadCalendar().then(drawAgain);
    else scheduleDraw();
  }, tickMs);
  setInterval(() => void loadWeather().then(drawAgain), weatherRefreshMs);
  // Tests wait for this flag: every part of the widget has its content now.
  root.dataset.ready = "true";
}

void start();
