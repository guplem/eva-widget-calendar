// The forecast of Open-Meteo, as the widget shows it. This file reads no page and no network, so
// the unit tests of tests/forecast.test.js run it in Node.
//
// Open-Meteo gives each time in the time zone of the place, as `2026-03-10T13:00`, with no offset.
// The widget reads the day and the hour from that text.

import { addDays, dayOf, hoursOf } from "./calendar.js";

export const forecastHost = "https://api.open-meteo.com";
export const airQualityHost = "https://air-quality-api.open-meteo.com";
export const geocodingHost = "https://geocoding-api.open-meteo.com";

/** The sky of each WMO weather code, which Open-Meteo gives as `weather_code`, with its icon. */
const skies = new Map([
  [0, ["Clear", "clear"]],
  [1, ["Mostly clear", "clear"]],
  [2, ["Partly cloudy", "partly"]],
  [3, ["Cloudy", "cloud"]],
  [45, ["Fog", "fog"]],
  [48, ["Icy fog", "fog"]],
  [51, ["Light drizzle", "rain"]],
  [53, ["Drizzle", "rain"]],
  [55, ["Heavy drizzle", "rain"]],
  [56, ["Freezing drizzle", "rain"]],
  [57, ["Freezing drizzle", "rain"]],
  [61, ["Light rain", "rain"]],
  [63, ["Rain", "rain"]],
  [65, ["Heavy rain", "rain"]],
  [66, ["Freezing rain", "rain"]],
  [67, ["Freezing rain", "rain"]],
  [71, ["Light snow", "snow"]],
  [73, ["Snow", "snow"]],
  [75, ["Heavy snow", "snow"]],
  [77, ["Snow grains", "snow"]],
  [80, ["Light showers", "rain"]],
  [81, ["Showers", "rain"]],
  [82, ["Heavy showers", "rain"]],
  [85, ["Snow showers", "snow"]],
  [86, ["Heavy snow showers", "snow"]],
  [95, ["Thunderstorm", "storm"]],
  [96, ["Thunderstorm with hail", "storm"]],
  [99, ["Thunderstorm with hail", "storm"]],
]);

/** The words and the icon of a weather code: `{ text, icon }`. An unknown code reads "Unknown". */
export function sky(code) {
  const [text, icon] = skies.get(code) ?? ["Unknown", "cloud"];
  return { text, icon };
}

/** A point of eva/location.json, or null when the value is not one. */
export function pointOf(value) {
  if (typeof value !== "object" || value === null) return null;
  const { latitude, longitude } = value;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return value;
}

/** The location as it leaves the device: two decimals, about one kilometre. */
function place(point) {
  return { latitude: point.latitude.toFixed(2), longitude: point.longitude.toFixed(2) };
}

/**
 * The address of the forecast of the next 7 days, today first. With no time zone, the forecast of
 * the person's location, in its own time zone and with the weather of now. With a time zone, the
 * forecast at an event's place, in the time zone of the device, so its hours match the events.
 */
export function forecastUrl(point, unit = "celsius", timeZone = null) {
  const query = new URLSearchParams({
    ...place(point),
    ...(timeZone === null ? { current: "temperature_2m,weather_code,is_day" } : {}),
    hourly: "temperature_2m,precipitation_probability,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max",
    timezone: timeZone ?? "auto",
    forecast_days: "7",
    temperature_unit: unit === "fahrenheit" ? "fahrenheit" : "celsius",
  });
  return `${forecastHost}/v1/forecast?${query.toString()}`;
}

/** A postal code before a town's name, as in "08901 L'Hospitalet de Llobregat". */
const postalTown = /^\d{4,6}\s+(\D{3,})$/u;

/**
 * The names of the town of an event's place, the likeliest first, at most two. The place is free
 * text: a town comes after a postal code, as in a Google Maps address, or alone between commas, and
 * the parts near the end come first. The first part of a longer address is its venue and the last
 * its country, and a part with a number is a street: none of them is a town. A place with no comma, such as "Room B", is no address.
 */
export function townNames(place) {
  if (typeof place !== "string" || /^\w+:\/\//u.test(place.trim())) return [];
  const parts = place
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (parts.length < 2) return [];
  const middle = parts.slice(parts.length > 2 ? 1 : 0, -1).reverse();
  const afterCodes = middle.map((part) => postalTown.exec(part)?.[1].trim()).filter((name) => name !== undefined);
  const alone = middle.filter((part) => part.length >= 3 && !/\d/u.test(part));
  return [...new Set([...afterCodes, ...alone])].slice(0, 2);
}

/** The address of the search of a town by its name: only the name leaves the device. */
export function geocodeUrl(name) {
  const query = new URLSearchParams({ name, count: "1", format: "json" });
  return `${geocodingHost}/v1/search?${query.toString()}`;
}

/** The town of a search's answer: `{ name, latitude, longitude }`, or null when it found none. */
export function readPlace(body) {
  const found = Array.isArray(body?.results) ? body.results[0] : null;
  const point = pointOf(found);
  if (point === null || typeof found.name !== "string") return null;
  return { name: found.name, latitude: point.latitude, longitude: point.longitude };
}

/** The address of the air quality now, as the European index. */
export function airQualityUrl(point) {
  const query = new URLSearchParams({ ...place(point), current: "european_aqi", timezone: "auto" });
  return `${airQualityHost}/v1/air-quality?${query.toString()}`;
}

/** The European air quality index of an answer, or null. */
export function airQualityOf(body) {
  const value = body?.current?.european_aqi;
  return typeof value === "number" ? Math.round(value) : null;
}

function list(block, key) {
  return Array.isArray(block?.[key]) ? block[key] : [];
}

/** The hour of a `YYYY-MM-DDTHH:MM` time, as a number: 7.5 for 07:30. Null for no time. */
export function hourOf(time) {
  if (typeof time !== "string" || time.length < 16) return null;
  return Number(time.slice(11, 13)) + Number(time.slice(14, 16)) / 60;
}

/**
 * The forecast of an Open-Meteo answer: `{ now, days }`, or null when it holds no forecast.
 * `now` is `{ temperature, code, isDay }` or null. `days` maps each day to
 * `{ date, code, high, low, sunrise, sunset, uv, hours }`: sunrise and sunset in hours, and
 * `hours` with 24 `{ temperature, rain, code }`, where a missing value is null.
 */
export function readForecast(body) {
  const daily = body?.daily;
  const dates = list(daily, "time");
  if (dates.length === 0) return null;
  const days = new Map();
  dates.forEach((date, index) => {
    days.set(date, {
      date,
      code: list(daily, "weather_code")[index],
      high: number(list(daily, "temperature_2m_max")[index]),
      low: number(list(daily, "temperature_2m_min")[index]),
      sunrise: hourOf(list(daily, "sunrise")[index]),
      sunset: hourOf(list(daily, "sunset")[index]),
      uv: number(list(daily, "uv_index_max")[index]),
      hours: Array.from({ length: 24 }, () => ({ temperature: null, rain: null, code: null })),
    });
  });
  const hourly = body?.hourly;
  const temperatures = list(hourly, "temperature_2m");
  const rain = list(hourly, "precipitation_probability");
  const codes = list(hourly, "weather_code");
  list(hourly, "time").forEach((time, index) => {
    const day = days.get(typeof time === "string" ? time.slice(0, 10) : "");
    const hour = hourOf(time);
    if (day === undefined || hour === null) return;
    day.hours[Math.floor(hour)] = {
      temperature: number(temperatures[index]),
      rain: number(rain[index]),
      code: number(codes[index]),
    };
  });
  const current = body?.current;
  const now =
    typeof current?.temperature_2m === "number"
      ? { temperature: current.temperature_2m, code: current.weather_code, isDay: current.is_day !== 0 }
      : null;
  return { now, days };
}

function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The weather at a time of day, for the readout: `{ temperature, rain }`. Open-Meteo gives one
 * value at the start of each hour; the temperature runs in a line between them.
 */
export function weatherAt(day, hours) {
  const index = Math.max(0, Math.min(23, Math.floor(hours)));
  const here = day.hours[index];
  const next = day.hours[Math.min(23, index + 1)];
  const share = hours - index;
  const temperature =
    typeof here.temperature === "number" && typeof next.temperature === "number"
      ? here.temperature + (next.temperature - here.temperature) * share
      : here.temperature;
  return { temperature, rain: here.rain };
}

/**
 * A summary of values: `{ low, high, rain, code }`, where `code` is the worst sky (the highest WMO
 * code, such as rain over clouds), or null when no temperature is known.
 */
function summary(temperatures, rains, codes) {
  const known = temperatures.filter((value) => typeof value === "number");
  if (known.length === 0) return null;
  const rain = rains.filter((value) => typeof value === "number");
  const code = codes.filter((value) => typeof value === "number");
  return {
    low: Math.min(...known),
    high: Math.max(...known),
    rain: rain.length === 0 ? null : Math.max(...rain),
    code: code.length === 0 ? null : Math.max(...code),
  };
}

/**
 * The weather during a timed event, from `start` to `end`, for its details: the lowest and the
 * highest temperature (at its start, at its end, and at each full hour between), the highest
 * chance of rain and the worst sky of the hours that it touches. A day with no sky for each hour
 * gives its own sky. Null when the forecast has no day of the event.
 */
export function weatherBetween(forecast, start, end) {
  if (forecast === null || forecast === undefined) return null;
  const temperatures = [];
  const rains = [];
  const codes = [];
  const lastDay = dayOf(end);
  for (let day = dayOf(start); day <= lastDay; day = addDays(day, 1)) {
    const weather = forecast.days.get(day);
    if (weather === undefined) continue;
    const from = day === dayOf(start) ? hoursOf(start) : 0;
    const to = day === lastDay ? hoursOf(end) : 24;
    if (to <= from && day !== dayOf(start)) continue;
    const next = forecast.days.get(addDays(day, 1));
    const at = (hours) =>
      hours >= 24
        ? (next?.hours[0]?.temperature ?? weather.hours[23].temperature)
        : weatherAt(weather, hours).temperature;
    temperatures.push(at(from), at(to));
    for (let hour = Math.floor(from) + 1; hour < to && hour < 24; hour += 1)
      temperatures.push(weather.hours[hour].temperature);
    for (let hour = Math.floor(from); hour < Math.max(Math.ceil(to), Math.floor(from) + 1) && hour < 24; hour += 1) {
      rains.push(weather.hours[hour].rain);
      codes.push(weather.hours[hour].code ?? number(weather.code));
    }
  }
  return summary(temperatures, rains, codes);
}

/**
 * The weather of the days of an all-day event, from `first` to `last`: the lowest low, the highest
 * high, the highest chance of rain of their hours, and the worst sky of the days. Null when the
 * forecast has none of these days.
 */
export function weatherOfDays(forecast, first, last) {
  if (forecast === null || forecast === undefined) return null;
  const temperatures = [];
  const rains = [];
  const codes = [];
  for (let day = first; day <= last; day = addDays(day, 1)) {
    const weather = forecast.days.get(day);
    if (weather === undefined) continue;
    temperatures.push(weather.low, weather.high);
    rains.push(...weather.hours.map((hour) => hour.rain));
    codes.push(number(weather.code));
  }
  return summary(temperatures, rains, codes);
}

/**
 * One temperature scale for every shown day, so a height means the same temperature in each chart.
 * The reference lines are the round temperatures inside it: each 10° in Celsius, each 20° in
 * Fahrenheit. Returns `{ low, high, lines }`, or null with no temperature.
 */
export function chartScale(temperatures, unit = "celsius") {
  const values = temperatures.filter((value) => typeof value === "number");
  if (values.length === 0) return null;
  const fahrenheit = unit === "fahrenheit";
  const step = fahrenheit ? 20 : 10;
  const smallestSpan = fahrenheit ? 22 : 12;
  // A margin above and below, so a reference line near the warmest hour keeps room for its label.
  const margin = fahrenheit ? 4 : 2;
  let low = Math.min(...values) - margin;
  let high = Math.max(...values) + margin;
  // A flat week would fill the chart with a tiny change: give it a span to stand in.
  if (high - low < smallestSpan) {
    const middle = (high + low) / 2;
    low = middle - smallestSpan / 2;
    high = middle + smallestSpan / 2;
  }
  const lines = [];
  for (let line = Math.ceil(low / step) * step; line < high; line += step) {
    if (line > low) lines.push(line);
  }
  return { low, high, lines };
}

/*
 * How the sky changes around sunrise, in hours from it, as the share of night and of the warm glow.
 * The sky starts to lighten about an hour and a half before sunrise, through the twilight, and is
 * full day about an hour after it. Sunset is the same, the other way round.
 */
const dawn = [
  { from: -1.5, night: 1, glow: 0 },
  { from: -0.75, night: 0.6, glow: 0.5 },
  { from: 0, night: 0.2, glow: 1 },
  { from: 1, night: 0, glow: 0 },
];

/** The share of night and of glow at an hour, on one side of the day, by its points. */
function sideAt(points, hour, key) {
  if (hour <= points[0].hour) return points[0][key];
  const after = points.findIndex((point) => point.hour >= hour);
  if (after < 0) return points.at(-1)[key];
  const before = points[after - 1];
  const share = (hour - before.hour) / (points[after].hour - before.hour);
  return before[key] + (points[after][key] - before[key]) * share;
}

const rounded = (value) => Math.round(value * 1000) / 1000;

/**
 * The stops of the night of a day's chart, from hour 0 to hour 24: `{ hour, night, glow }`, with
 * `night` and `glow` from 0 to 1. The night fades through dawn and dusk, and a warm glow shows at
 * sunrise and sunset. Empty with no sunrise and no sunset, such as in a polar day.
 */
export function twilight(sunrise, sunset) {
  const sides = [];
  if (typeof sunrise === "number")
    sides.push(dawn.map((point) => ({ hour: sunrise + point.from, night: point.night, glow: point.glow })));
  if (typeof sunset === "number")
    sides.push(dawn.map((point) => ({ hour: sunset - point.from, night: point.night, glow: point.glow })).reverse());
  if (sides.length === 0) return [];
  // Out of its own side, a side gives nothing: day before dusk and after dawn.
  const of = (hour, key) =>
    Math.max(
      ...sides.map((points, index) => {
        const isDawn = typeof sunrise === "number" && index === 0;
        if (isDawn ? hour > points.at(-1).hour : hour < points[0].hour) return 0;
        return sideAt(points, hour, key);
      }),
    );
  const hours = [0, 24, ...sides.flat().map((point) => point.hour)].filter((hour) => hour >= 0 && hour <= 24);
  return [...new Set(hours)]
    .sort((a, b) => a - b)
    .map((hour) => ({ hour: rounded(hour), night: rounded(of(hour, "night")), glow: rounded(of(hour, "glow")) }));
}

/** The height of a temperature in a chart of 100 units, the top at 0. */
export function heightOf(scale, temperature) {
  const share = (temperature - scale.low) / (scale.high - scale.low);
  return 100 - Math.max(0, Math.min(1, share)) * 100;
}

/** A temperature as the widget shows it, such as "12°". */
export function degrees(value) {
  return typeof value === "number" ? `${String(Math.round(value))}°` : "–";
}
